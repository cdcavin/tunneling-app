import csv
import json
import os
import re
import ssl
import sys
import tempfile
import time
import urllib.request
from bisect import bisect_right
from collections import defaultdict, deque
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.environ.get("PCV_DATA") or os.path.join(HERE, "data")
INDEX = os.path.join(DATA, "video_index")
OUT = os.path.join(DATA, "sync")
SHEETS = os.path.join(DATA, "sync_sheets")
MODELS = os.environ.get("PCV_MODELS") or os.path.join(HERE, "models")
REVIEW = os.path.join(DATA, "sync_review")
REVIEW_N = int(os.environ.get("PCV_REVIEW", "0"))
MODEL = "yolov8s-pose.pt"
VERSION = 9
CAMS = ["side_rhp", "side_lhp", "cf"]
PROBE = 8
PROBE_WIN = (-2.0, -0.2)
PROBE_STRIDE = 2
PROBE_AGREE = 0.15
SPOT_R = 0.06
START_R = 0.10
STEP_R = 0.06
PER_SEG = 16
WIN = (-0.45, 0.35)
STRIDE = 3
MIN_SEG = 5
REFINE = 0.3
WIDTH = 960
MATCH = 0.08
NEAR = 0.15
AGREE = 0.05
AGREE_SHARE = 0.4
BIAS = {"side_rhp": 0.0, "side_lhp": 0.0, "cf": 0.0}
ARM = ((10, 9), (8, 7))
KP_CONF = 0.2
HAND = {"side_rhp": "Right", "side_lhp": "Left", "cf": None}
THREADS = 8
R_WRIST, L_WRIST = 10, 9

try:
    import certifi
    CTX = ssl.create_default_context(cafile=certifi.where())
except ImportError:
    CTX = ssl.create_default_context()


def fetch(url, timeout=60):
    for t in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "pitcher_cv"})
            with urllib.request.urlopen(req, timeout=timeout, context=CTX) as r:
                return r.read()
        except Exception:
            if t == 2:
                raise
            time.sleep(2 * (t + 1))


def utc(s):
    s = re.sub(r"(\.\d{6})\d+", r"\1", s.strip().replace(" ", "T").rstrip("Z"))
    return datetime.fromisoformat(s).replace(tzinfo=timezone.utc).timestamp()


INITS = {}


def init_bytes(u):
    if u not in INITS:
        INITS[u] = fetch(u)
    return INITS[u]


def grab(item):
    pre, inits, ps, starts, lo, hi = item
    a = bisect_right(starts, lo) - 1
    b = bisect_right(starts, hi) - 1
    if a < 0:
        return []
    out = []
    try:
        for t0, dur, name, ii in ps[a:b + 1]:
            step = dur / max(round(dur * 30), 1)
            with tempfile.NamedTemporaryFile(suffix=".mp4", delete=False) as fh:
                fh.write(init_bytes(inits[ii] if ii is not None else inits[0]))
                fh.write(fetch(pre + name))
                path = fh.name
            try:
                cap = cv2.VideoCapture(path)
                j = 0
                ok, f = cap.read()
                while ok:
                    tt = t0 + j * step
                    if lo <= tt <= hi:
                        h, w = f.shape[:2]
                        out.append((tt, cv2.resize(f, (WIDTH, int(h * WIDTH / w)))))
                    elif tt > hi:
                        break
                    j += 1
                    ok, f = cap.read()
                cap.release()
            finally:
                os.remove(path)
    except Exception:
        return []
    out.sort(key=lambda x: x[0])
    ded = []
    for x in out:
        if not ded or x[0] - ded[-1][0] > 0.005:
            ded.append(x)
    return ded


def segments(doc):
    ps = doc["pieces"]
    cuts = [0]
    for k in range(1, len(ps)):
        a, b = ps[k - 1], ps[k]
        ta, tb = datetime.fromisoformat(a[1]).timestamp(), datetime.fromisoformat(b[1]).timestamp()
        jump = a[0] is not None and b[0] is not None and b[0] != a[0] + 1
        if tb - ta > a[2] + 0.5 or jump or a[4] != b[4]:
            cuts.append(k)
    cuts.append(len(ps))
    out = []
    for x, y in zip(cuts, cuts[1:]):
        t0 = datetime.fromisoformat(ps[x][1]).timestamp()
        t1 = datetime.fromisoformat(ps[y - 1][1]).timestamp() + ps[y - 1][2]
        out.append((t0, t1))
    return out


def detect(model, device, imgs):
    res = []
    for k in range(0, len(imgs), 16):
        for r in model.predict(imgs[k:k + 16], device=device, verbose=False, conf=0.25):
            people = []
            if r.boxes is not None and len(r.boxes) and r.keypoints is not None:
                bx = r.boxes.xyxy.cpu().numpy()
                kp = r.keypoints.data.cpu().numpy()
                for i in range(len(bx)):
                    h = float(bx[i, 3] - bx[i, 1])
                    if h > 8:
                        people.append(((bx[i, 0] + bx[i, 2]) / 2, (bx[i, 1] + bx[i, 3]) / 2, h, kp[i]))
            res.append(people)
    return res


def choose_spot(firsts):
    n = len(firsts)
    cands = [(p[0], p[1]) for ppl in firsts for p in ppl]
    best, score = None, (-1, -1.0)
    for cx, cy in cands:
        hs = []
        for ppl in firsts:
            near = [p for p in ppl if np.hypot(p[0] - cx, p[1] - cy) < SPOT_R * WIDTH]
            if near:
                hs.append(max(p[2] for p in near))
        if len(hs) >= max(3, 0.6 * n):
            sc = (1, float(np.median(hs)))
            if sc > score:
                score, best = sc, (cx, cy)
    if best is None:
        return None
    pts = [min(ppl, key=lambda p: np.hypot(p[0] - best[0], p[1] - best[1])) for ppl in firsts
           if any(np.hypot(p[0] - best[0], p[1] - best[1]) < SPOT_R * WIDTH for p in ppl)]
    return (float(np.median([p[0] for p in pts])), float(np.median([p[1] for p in pts])))


def follow(times, dets, spot):
    cur, path = None, []
    for k, people in enumerate(dets):
        if cur is None:
            near = [p for p in people if np.hypot(p[0] - spot[0], p[1] - spot[1]) < START_R * WIDTH]
            cur = min(near, key=lambda p: np.hypot(p[0] - spot[0], p[1] - spot[1])) if near else None
            path.append(cur)
            continue
        gap = max(1.0, (times[k] - times[k - 1]) * 30) if k else 1.0
        ok = [p for p in people if np.hypot(p[0] - cur[0], p[1] - cur[1]) < STEP_R * WIDTH * gap and 0.6 < p[2] / cur[2] < 1.7]
        if ok:
            cur = min(ok, key=lambda p: np.hypot(p[0] - cur[0], p[1] - cur[1]))
            path.append(cur)
        else:
            path.append(None)
    return path


def arm_motion(times, dets, spot):
    path = follow(times, dets, spot)
    m = np.full(len(dets), np.nan)
    for k in range(1, len(dets)):
        p, q = path[k], path[k - 1]
        if p is None or q is None or times[k] <= times[k - 1]:
            continue
        tot, used = 0.0, 0
        for a, b in ARM:
            A, B, A0, B0 = p[3][a], p[3][b], q[3][a], q[3][b]
            now = [x[:2] for x in (A, B) if x[2] > KP_CONF]
            prev = [x[:2] for x in (A0, B0) if x[2] > KP_CONF]
            if len(now) == 2 and len(prev) == 2:
                d1 = np.linalg.norm(now[0] - prev[0]) + np.linalg.norm(now[1] - prev[1])
                d2 = np.linalg.norm(now[0] - prev[1]) + np.linalg.norm(now[1] - prev[0])
                tot += min(d1, d2)
                used += 2
            elif now and prev:
                tot += 2 * min(np.linalg.norm(x - y) for x in now for y in prev)
                used += 2
        if used:
            m[k] = tot / used * 2 / p[2] / ((times[k] - times[k - 1]) * 30)
    return m


def release(times, dets, spot, lo=None, hi=None):
    m = arm_motion(times, dets, spot)
    if np.sum(np.isfinite(m)) < 6:
        return None, None
    sm = np.full(len(m), np.nan)
    for k in range(len(m)):
        w = [(m[j], c) for j, c in ((k - 1, 1), (k, 2), (k + 1, 1)) if 0 <= j < len(m) and np.isfinite(m[j])]
        if w and np.isfinite(m[k]):
            sm[k] = sum(v * c for v, c in w) / sum(c for _, c in w)
    ok = [k for k in range(len(sm)) if np.isfinite(sm[k]) and (lo is None or lo <= times[k] <= hi)]
    if not ok:
        return None, None
    k = max(ok, key=lambda j: sm[j])
    t = times[k] - 0.5 * (times[k] - times[k - 1])
    if 1 <= k < len(sm) - 1 and np.isfinite(sm[k - 1]) and np.isfinite(sm[k + 1]):
        x, y, z = sm[k - 1], sm[k], sm[k + 1]
        den = x - 2 * y + z
        if den < 0:
            t += float(np.clip(0.5 * (x - z) / den, -0.5, 0.5)) * (times[k] - times[k - 1])
    return t, float(sm[k] / (np.nanmedian(sm) + 1e-6))


def mode_keep(d, width):
    d = np.asarray(d, float)
    best = max(range(len(d)), key=lambda i: (int(np.sum(np.abs(d - d[i]) <= width)), -float(np.sum(np.abs(d - d[i])[np.abs(d - d[i]) <= width]))))
    return d[np.abs(d - d[best]) <= width]


def cluster(d, width):
    d = np.sort(np.asarray(d, float))
    best = max(range(len(d)), key=lambda i: int(np.sum(np.abs(d - d[i]) <= width)))
    keep = d[np.abs(d - d[best]) <= width]
    return d[np.abs(d - np.median(keep)) <= width]


def spread_pick(items, n):
    if len(items) <= n:
        return list(items)
    return [items[round(j * (len(items) - 1) / (n - 1))] for j in range(n)]


def run_pitches(ex, doc, ps, starts, pitches, lo, hi, fn):
    q, it, out = deque(), iter(pitches), []

    def sub(x):
        return ex.submit(grab, (doc["prefix"], doc["inits"], ps, starts, x[0] + lo, x[0] + hi))

    for _ in range(THREADS):
        x = next(it, None)
        if x:
            q.append((x, sub(x)))
    while q:
        x, fut = q.popleft()
        nx = next(it, None)
        if nx:
            q.append((nx, sub(nx)))
        frames = fut.result()
        if len(frames) < 0.6 * (hi - lo) * 30:
            continue
        r = fn(x, frames)
        if r is not None:
            out.append(r)
    return out


def main():
    try:
        from ultralytics import YOLO
        import torch
    except ImportError:
        sys.exit("Needs the pose model library first:  python3 -m pip install ultralytics")
    device = "cuda" if torch.cuda.is_available() else ("mps" if torch.backends.mps.is_available() else "cpu")
    os.makedirs(MODELS, exist_ok=True)
    os.makedirs(OUT, exist_ok=True)
    os.makedirs(SHEETS, exist_ok=True)
    cwd = os.getcwd()
    os.chdir(MODELS)
    model = YOLO(MODEL)
    os.chdir(cwd)
    print(f"pose model on {device}")

    rows = list(csv.DictReader(open(os.path.join(DATA, "pitches.csv"))))
    byg = defaultdict(list)
    for r in rows:
        if r.get("utc") and r.get("throws") in ("Right", "Left"):
            byg[r["game"]].append((utc(r["utc"]), r["uid"], r["throws"]))
    jobs = [(g, c) for g in sorted(byg) for c in CAMS if os.path.exists(os.path.join(INDEX, f"{g}__{c}.json"))]

    def load(j):
        p = os.path.join(OUT, f"{j[0]}__{j[1]}.json")
        try:
            return json.load(open(p)) if os.path.exists(p) else None
        except Exception:
            return None

    def coverage(d):
        segs = d.get("segments", [])
        tot = sum(s["pitches_in_stretch"] for s in segs) or 1
        return sum(s["pitches_in_stretch"] for s in segs if s.get("trusted")) / tot

    def done(j):
        d = load(j)
        if not d:
            return False
        if d.get("v") == VERSION:
            return True
        return False

    test = len(sys.argv) > 1 and sys.argv[1] == "test"
    only = [c for c in os.environ.get("PCV_CAMS", "").split(",") if c]
    todo = [j for j in jobs if not done(j)]
    first = ["20260307-WestVirginia-1", "20260419-WestVirginia-1", "20261017-WestVirginia-Private-1", "20251201-WestVirginia-Private-1"]
    todo.sort(key=lambda j: (first.index(j[0]) if j[0] in first else len(first), j[0], CAMS.index(j[1])))
    if test:
        todo = [j for j in jobs if j[0] in first]
        todo = [j for j in todo if not only or j[1] in only]
        todo.sort(key=lambda j: (first.index(j[0]), CAMS.index(j[1])))
        print("TEST MODE: only the test games, redone even if already done")
    print(f"{len(jobs)} game-camera pairs ({len(jobs) - len(todo)} already done)")
    t_start = time.time()
    with ThreadPoolExecutor(THREADS) as ex:
        for n, (g, cam) in enumerate(todo, 1):
            doc = json.load(open(os.path.join(INDEX, f"{g}__{cam}.json")))
            ps = [(datetime.fromisoformat(p[1]).timestamp(), p[2], p[3], p[4]) for p in doc["pieces"]]
            starts = [p[0] for p in ps]
            pit = sorted(x for x in byg[g] if HAND[cam] is None or x[2] == HAND[cam])
            segs = segments(doc)
            usable = [x for s0, s1 in segs for x in pit if s0 - PROBE_WIN[0] <= x[0] <= s1 - PROBE_WIN[1]]
            prior = None
            if cam == "cf":
                offs = []
                for sc in ("side_rhp", "side_lhp"):
                    d = load((g, sc))
                    if d:
                        offs += [s["offset"] for s in d["segments"] if s.get("trusted")]
                prior = float(np.median(offs)) if offs else None

            def probe(x, frames):
                idx = list(range(0, len(frames), PROBE_STRIDE))
                if prior is not None:
                    idx = [j for j in idx if -0.6 <= frames[j][0] - x[0] - prior <= 0.4]
                if len(idx) < 8:
                    return None
                return (x, [frames[j][0] for j in idx], detect(model, device, [frames[j][1] for j in idx]))

            found = run_pitches(ex, doc, ps, starts, spread_pick(usable, PROBE), PROBE_WIN[0], PROBE_WIN[1], probe) if len(usable) >= 3 else []
            spot = choose_spot([f[2][0] for f in found]) if len(found) >= 3 else None
            ds = []
            if spot is not None:
                for x, times, dets in found:
                    tr, _ = release(times, dets, spot)
                    if tr is not None:
                        ds.append(tr - x[0])
            game = {"probe": [round(d, 3) for d in ds]}
            center = None
            if len(ds) >= 3:
                keep = cluster(ds, PROBE_AGREE)
                if len(keep) >= 3:
                    center = float(np.median(keep))
            if center is None:
                spot = None
            game["center"] = round(center, 3) if center is not None else None
            game["mound"] = [round(float(spot[0]) / WIDTH, 3), round(float(spot[1]) / WIDTH, 3)] if spot else None

            segs_out, sheet, review = [], [], []
            for s0, s1 in segs:
                seg = {"start": datetime.fromtimestamp(s0, timezone.utc).isoformat(), "end": datetime.fromtimestamp(s1, timezone.utc).isoformat(),
                       "pitches_in_stretch": len([x for x in pit if s0 <= x[0] <= s1]), "measured": 0, "trusted": False}
                if spot is None:
                    seg["why"] = "couldn't find where the pitcher throws in this game"
                    segs_out.append(seg)
                    continue
                lo, hi = center + WIN[0], center + WIN[1]
                inside = [x for x in pit if s0 - lo <= x[0] <= s1 - hi]
                if len(inside) < MIN_SEG:
                    seg["why"] = "too few pitches in this stretch"
                    segs_out.append(seg)
                    continue

                def measure(x, frames):
                    t, uid, throws = x
                    ft = [f[0] for f in frames]
                    rt, strength = release(ft, detect(model, device, [f[1] for f in frames]), spot, t + center - 0.3, t + center + 0.3)
                    if rt is None:
                        return None
                    thumb = None
                    if len(sheet) < 4 or len(review) < REVIEW_N:
                        x0, y0 = int(max(0, spot[0] - 220)), int(max(0, spot[1] - 260))
                        thumb = [(fx, f[y0:int(spot[1] + 140), x0:int(spot[0] + 220)].copy()) for fx, f in frames if abs(fx - rt) <= 0.21]
                    return {"uid": uid, "d": round(rt - t, 4), "strength": round(strength or 0, 2), "_t": t, "_rt": rt, "_thumb": thumb}

                res = run_pitches(ex, doc, ps, starts, spread_pick(inside, PER_SEG), lo, hi, measure)
                seg["measured"] = len(res)
                if len(res) >= MIN_SEG:
                    keep = mode_keep([r["d"] for r in res], AGREE)
                    med = float(np.median(keep))
                    seg.update(offset=round(med, 4), spread=round(float(1.4826 * np.median(np.abs(keep - med))) if len(keep) > 2 else AGREE, 4),
                               agree=int(len(keep)), trusted=bool(len(keep) >= MIN_SEG and len(keep) >= AGREE_SHARE * len(res)))
                    if not seg["trusted"]:
                        seg["why"] = "pitches didn't agree"
                    if REVIEW_N:
                        for r in spread_pick([r for r in res if r["_thumb"]], 3):
                            if len(review) < REVIEW_N:
                                review.append({"uid": r["uid"], "t": r["_t"], "rt": r["_rt"], "seg_offset": med, "frames": r["_thumb"]})
                    if seg["trusted"] and len(sheet) < 4:
                        for r in res:
                            if r["_thumb"] and abs(r["d"] - med) <= AGREE and len(sheet) < 4:
                                fr = r["_thumb"]
                                j = int(np.argmin([abs(ft - (r["_t"] + med)) for ft, _ in fr]))
                                im = cv2.resize(fr[j][1], (320, 180))
                                cv2.putText(im, f"{cam} {r['uid'][:8]}", (6, 16), cv2.FONT_HERSHEY_SIMPLEX, 0.45, (255, 255, 255), 1, cv2.LINE_AA)
                                sheet.append(im)
                else:
                    seg["why"] = "too few pitches measured"
                seg["pitches"] = [{k: v for k, v in r.items() if not k.startswith("_")} for r in res]
                segs_out.append(seg)
            allk = [p["d"] for sg in segs_out for p in sg.get("pitches", [])]
            gk = mode_keep(allk, AGREE) if len(allk) >= MIN_SEG else np.array([])
            goff = float(np.median(gk)) if len(gk) >= MIN_SEG and len(gk) >= AGREE_SHARE * len(allk) else None
            for sg in segs_out:
                if not sg["trusted"] and goff is not None:
                    sg.update(offset=round(goff, 4), trusted=True, source="game")
                elif sg["trusted"]:
                    sg["source"] = "stretch"
                if sg.get("offset") is not None:
                    sg["release_offset"] = round(sg["offset"] + BIAS[cam], 4)
            game["game_offset"] = round(goff, 4) if goff is not None else None
            out = {"v": VERSION, "game": g, "camera": cam, "hand": HAND[cam], "side_prior": prior, **game, "segments": segs_out}
            with open(os.path.join(OUT, f"{g}__{cam}.json"), "w") as fh:
                json.dump(out, fh)
            if review:
                os.makedirs(REVIEW, exist_ok=True)
                with open(os.path.join(REVIEW, f"{g}__{cam}.json"), "w") as fh:
                    json.dump([{k: v for k, v in r.items() if k != "frames"} | {"frame_times": [round(fx, 4) for fx, _ in r["frames"]]} for r in review], fh)
                for i, r in enumerate(review):
                    for j, (fx, f) in enumerate(r["frames"]):
                        cv2.imwrite(os.path.join(REVIEW, f"{g}__{cam}__{i:02d}_{j:02d}.jpg"), f, [cv2.IMWRITE_JPEG_QUALITY, 85])
            if sheet:
                while len(sheet) < 4:
                    sheet.append(np.zeros((180, 320, 3), np.uint8))
                cv2.imwrite(os.path.join(SHEETS, f"{g}__{cam}.jpg"), np.hstack(sheet), [cv2.IMWRITE_JPEG_QUALITY, 80])
            tr = [s for s in segs_out if s["trusted"]]
            el = time.time() - t_start
            print(f"  {n}/{len(todo)} {g} {cam}: game offset ~{center:+.2f} s · " if center is not None else f"  {n}/{len(todo)} {g} {cam}: no game offset found · ", end="")
            print(f"{len(tr)}/{len(segs_out)} stretches trusted, covering {coverage(out):.0%} of pitches"
                  + (" · " + ", ".join(f"{s['offset']:+.3f}" for s in tr) if tr else "")
                  + f" · about {el / n * (len(todo) - n) / 60:.0f} min left", flush=True)

    allr = [d for d in (load(j) for j in jobs) if d and done((d["game"], d["camera"]))]
    with open(os.path.join(DATA, "sync.csv"), "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["game", "camera", "start", "end", "pitches_in_stretch", "offset_s", "spread_s", "agree", "measured", "trusted", "why"])
        for r in allr:
            for s in r["segments"]:
                w.writerow([r["game"], r["camera"], s["start"], s["end"], s["pitches_in_stretch"], s.get("offset"), s.get("spread"), s.get("agree"),
                            s["measured"], int(s["trusted"]), s.get("why", "")])
    print("\nCLOCK SYNC (video release from the throwing wrist's peak speed, minus Trackman's pitch time; one offset per stretch between camera restarts)")
    for cam in CAMS:
        rs = [r for r in allr if r["camera"] == cam]
        if not rs:
            continue
        segs = [s for r in rs for s in r["segments"]]
        tr = [s for s in segs if s["trusted"]]
        cov = sum(s["pitches_in_stretch"] for s in tr)
        tot = sum(s["pitches_in_stretch"] for s in segs) or 1
        o = np.array([s["offset"] for s in tr]) if tr else np.array([np.nan])
        print(f"  {cam:9s} {len(rs)} games · pitches in trusted stretches {cov:,} of {tot:,} ({cov / tot:.1%}) · offsets {np.nanmin(o):+.3f} to {np.nanmax(o):+.3f} s")
        why = defaultdict(int)
        for s in segs:
            if not s["trusted"]:
                why[s.get("why") or "pitches didn't agree"] += s["pitches_in_stretch"]
        for k, v in sorted(why.items(), key=lambda kv: -kv[1]):
            print(f"      not trusted, {k}: {v:,} pitches")
    print("\nSaved data/sync.csv (one row per stretch), data/sync/ and data/sync_sheets/ (4 pitches at the predicted release, per game and camera)")


if __name__ == "__main__":
    main()
