import csv
import json
import os
import re
import ssl
import sys
import time
import urllib.error
import urllib.request
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, quote, unquote, urlencode, urlparse

AWRE = "https://wvu-tunneling.cdc00053.workers.dev"
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
OUT = os.path.join(DATA, "video_index")
CAMS = {"Behind Center Field": "cf", "Left Handed Pitcher": "side_lhp", "Right Handed Pitcher": "side_rhp", "Behind Homeplate": "home"}
PAD = 120
WINDOW = timedelta(hours=2)
THREADS = 4

try:
    import certifi
    CTX = ssl.create_default_context(cafile=certifi.where())
except ImportError:
    CTX = ssl.create_default_context()


def fetch(url, timeout=90):
    for t in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "pitcher_cv"})
            with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code in (400, 403, 404):
                raise
            time.sleep(3 * (t + 1))
        except Exception:
            time.sleep(3 * (t + 1))
    raise RuntimeError("no answer after 3 tries")


def proxied(u):
    return f"{AWRE}/api/awre/stream?u={quote(u, safe='')}"


def unwrap(u):
    return unquote(parse_qs(urlparse(u).query)["u"][0]) if "u=" in u else u


def utc(s):
    s = re.sub(r"(\.\d{6})\d+", r"\1", s.strip().replace(" ", "T").rstrip("Z"))
    return datetime.fromisoformat(s).replace(tzinfo=timezone.utc)


SEG = re.compile(r"^(.*/video/)(\d{4})/(\d\d)/(\d\d)/(\d\d)/(\d\d)_(\d\d)_(\d{6})_(\d+)(?:_(\d+))?\.m4s$")


def window(base, a, b):
    q = urlencode({"start": a.strftime("%Y-%m-%dT%H:%M:%S.%f"), "stop": b.strftime("%Y-%m-%dT%H:%M:%S.%f")})
    master = fetch(proxied(f"{base}?{q}")).decode()
    lines = [l.strip() for l in master.splitlines() if l.strip()]
    if any(l.startswith("#EXT-X-STREAM-INF") for l in lines):
        v = [l for l in lines if not l.startswith("#")][0]
        text = fetch(v if v.startswith("http") else proxied(v)).decode()
    else:
        text = master
    init, pieces, pdt, inits = None, [], None, []
    for l in text.splitlines():
        l = l.strip()
        if l.startswith("#EXT-X-MAP"):
            init = unwrap(re.search(r'URI="([^"]+)"', l).group(1))
            if init not in inits:
                inits.append(init)
        elif l.startswith("#EXT-X-PROGRAM-DATE-TIME:"):
            pdt = datetime.fromisoformat(l.split(":", 1)[1].replace("Z", "+00:00"))
        elif l and not l.startswith("#"):
            u = unwrap(l)
            m = SEG.match(u)
            if m:
                pre, y, mo, d, h, mi, s, us, dur, idx = m.groups()
                t0 = pdt or datetime(int(y), int(mo), int(d), int(h), int(mi), int(s), int(us), tzinfo=timezone.utc)
                pieces.append((int(idx) if idx else None, t0, int(dur) / 1e6, pre, u[len(pre):], init))
            pdt = None
    return init, pieces


def build(job):
    game, cam, base, times = job
    path = os.path.join(OUT, f"{game}__{cam}.json")
    if os.path.exists(path):
        doc = json.load(open(path))
        if "inits" in doc:
            return game, cam, doc["summary"], None
    a, b = times[0] - timedelta(seconds=PAD), times[-1] + timedelta(seconds=PAD)
    seen = {}
    try:
        t = a
        while t < b:
            e = min(t + WINDOW, b)
            _, ps = window(base, t, e)
            for p in ps:
                seen[p[4]] = p
            t = e
    except Exception as ex:
        return game, cam, None, f"{type(ex).__name__}: {str(ex)[:80]}"
    ps = sorted(seen.values(), key=lambda p: p[1])
    if not ps:
        return game, cam, None, "no video pieces in the window"
    pre = ps[0][3]
    gaps = [(x[1] + timedelta(seconds=x[2]), y[1]) for x, y in zip(ps, ps[1:]) if (y[1] - x[1]).total_seconds() > x[2] + 0.5]
    resets = sum(1 for x, y in zip(ps, ps[1:]) if x[0] is not None and y[0] is not None and y[0] != x[0] + 1)
    inits = []
    for p in ps:
        if p[5] and p[5] not in inits:
            inits.append(p[5])
    covered = 0
    j = 0
    for t in times:
        while j < len(ps) and ps[j][1] + timedelta(seconds=ps[j][2]) <= t:
            j += 1
        if j < len(ps) and ps[j][1] <= t:
            covered += 1
    summary = {"piece_seconds": round(ps[0][2], 3), "pieces": len(ps), "minutes": round(sum(p[2] for p in ps) / 60, 1), "first": ps[0][1].isoformat(), "last": ps[-1][1].isoformat(),
               "gaps": len(gaps), "gap_seconds": round(sum((g[1] - g[0]).total_seconds() for g in gaps), 1), "counter_jumps": resets,
               "pitches": len(times), "pitches_covered": covered}
    doc = {"game": game, "camera": cam, "clip_address": base, "inits": inits, "prefix": pre, "summary": summary,
           "gaps": [[g[0].isoformat(), g[1].isoformat()] for g in gaps],
           "pieces": [[p[0], p[1].isoformat(), p[2], p[4], inits.index(p[5]) if p[5] in inits else None] for p in ps]}
    tmp = path + ".part"
    with open(tmp, "w") as fh:
        json.dump(doc, fh, separators=(",", ":"))
    os.replace(tmp, path)
    return game, cam, summary, None


def main():
    os.makedirs(OUT, exist_ok=True)
    rows = list(csv.DictReader(open(os.path.join(DATA, "pitches.csv"))))
    cache = {}
    for line in open(os.path.join(DATA, "awre_cache.jsonl")):
        try:
            r = json.loads(line)
        except Exception:
            continue
        if r.get("found"):
            cache[r["uid"]] = r
    times, bases = defaultdict(list), defaultdict(dict)
    for r in rows:
        if r.get("utc"):
            times[r["game"]].append(utc(r["utc"]))
        a = cache.get(r["uid"])
        if a:
            for c in a.get("clips") or []:
                cam = CAMS.get(c.get("perspective"))
                if cam and c.get("url"):
                    u = urlparse(c["url"])
                    bases[r["game"]][cam] = f"{u.scheme}://{u.netloc}{u.path}"
    jobs = [(g, cam, base, sorted(times[g])) for g in sorted(bases) for cam, base in sorted(bases[g].items()) if times[g]]
    print(f"{len(bases)} games with AWRE video, {len(jobs)} game-camera indexes ({sum(os.path.exists(os.path.join(OUT, f'{g}__{c}.json')) for g, c, _, _ in jobs)} already done)")
    t0 = time.time()
    done, fails, per = 0, [], defaultdict(lambda: defaultdict(float))
    with ThreadPoolExecutor(THREADS) as ex:
        for game, cam, s, err in ex.map(build, jobs):
            done += 1
            if err:
                fails.append((game, cam, err))
            else:
                p = per[cam]
                p["games"] += 1
                p["hours"] += s["minutes"] / 60
                p["pitches"] += s["pitches"]
                p["covered"] += s["pitches_covered"]
                p["gaps"] += s["gaps"]
                p["gap_min"] += s["gap_seconds"] / 60
                p["jumps"] += s["counter_jumps"]
            if done % 20 == 0 or done == len(jobs):
                print(f"  {done}/{len(jobs)} · {(time.time() - t0) / 60:.1f} min · failed {len(fails)}", flush=True)
    print("\nVIDEO INDEX")
    for cam in ("cf", "side_lhp", "side_rhp", "home"):
        p = per.get(cam)
        if not p:
            continue
        print(f"  {cam:9s} {int(p['games'])} games, {p['hours']:.0f} hours, pitches inside the video {int(p['covered']):,} of {int(p['pitches']):,} "
              f"({p['covered'] / max(p['pitches'], 1):.1%}), gaps {int(p['gaps'])} totalling {p['gap_min']:.1f} min, counter jumps {int(p['jumps'])}")
    if fails:
        print(f"\n  failed ({len(fails)}), run again to retry:")
        for g, c, e in fails[:15]:
            print(f"    {g} {c}: {e}")
    print(f"\nSaved one file per game and camera in data/video_index/")


if __name__ == "__main__":
    main()
