"""Hitter files for Game prep: every D1 hitter's pitches seen, one file per team, from every Trackman game since 2025.

    run(open_ftp, upload=False)   dry run: reads, builds and prints sizes; nothing written
    run(open_ftp, upload=True)    writes hitters/<TEAM>.json.gz, hitters/index.json.gz and hitters/state.json.gz

One copy per game (verified beats unverified, same rule as the WVU sync). Scrimmages are left out except WVU's own (where the bat tracking is). Later runs only read new or changed files and
merge by PitchUID. Bat tracking (WVU's park only, *_battracking.json) is attached to the swing it belongs to by PitchUID:
bat speed, vertical and horizontal attack angle, and the pre-impact barrel and top-hand path.
Pitch type: the operator tag when there is one, else Trackman's auto type.
"""
import gzip, io, json, re
from collections import Counter, defaultdict

import numpy as np
import pandas as pd

import rows as R
from sync import BUCKET, SINCE, SKIP, Readers, game_key, get_json, put_json, r2, verified, walk

AUTO = {"Four-Seam": "Fastball", "FourSeamFastBall": "Fastball", "Fastball": "Fastball", "Sinker": "Sinker", "TwoSeamFastBall": "Sinker",
        "Cutter": "Cutter", "Slider": "Slider", "Sweeper": "Sweeper", "Curveball": "Curveball", "ChangeUp": "Changeup", "Changeup": "Changeup",
        "Splitter": "Splitter", "Knuckleball": "Knuckleball"}
COLS = ["PitchUID", "Date", "GameID", "HomeTeam", "AwayTeam", "Stadium", "Level", "League", "Batter", "BatterId", "BatterSide", "BatterTeam",
        "PitcherThrows", "PitcherTeam", "TaggedPitchType", "AutoPitchType", "RelSpeed", "InducedVertBreak", "HorzBreak", "SpinRate",
        "PlateLocSide", "PlateLocHeight", "VertApprAngle", "HorzApprAngle", "Balls", "Strikes", "PitchCall", "KorBB", "PlayResult",
        "TaggedHitType", "AutoHitType", "ExitSpeed", "Angle", "Direction", "Distance", "ContactPositionX", "ContactPositionY", "ContactPositionZ",
        "Inning", "Top/Bottom", "PAofInning", "PitchofPA"]
SKIP_FILE = re.compile(r"-BP-|_battracking|WVU_DUM", re.I)
PRIVATE = re.compile(r"-Private-", re.I)
WVU_PRIVATE = re.compile(r"^\d{8}-(WestVirginia|MonogaliaCounty)-Private-", re.I)


def f(v, d=1):
    try:
        x = float(v)
        return None if not np.isfinite(x) else round(x, d)
    except (TypeError, ValueError):
        return None


def i(v):
    try: return int(float(v))
    except (TypeError, ValueError): return None


def s(v):
    v = R.txt(v)
    return v.strip() if v else None


def rows_of(df: pd.DataFrame) -> list[dict]:
    df = df[[c for c in COLS if c in df.columns]].copy()
    df = df[df.get("BatterTeam").notna() & df.get("Batter").notna() & df.get("PitchUID").notna()]
    if df.empty: return []
    dt = pd.to_datetime(df.Date, errors="coerce")
    df = df[dt.notna()]; dt = dt[dt.notna()]
    df["Date"] = dt.dt.strftime("%Y-%m-%d")
    out = []
    for r in df.to_dict("records"):
        ty = R.TAGMAP.get(str(r.get("TaggedPitchType"))) or AUTO.get(str(r.get("AutoPitchType")))
        call = s(r.get("PitchCall"))
        inplay = (call or "").lower().replace(" ", "") == "inplay"
        ev = R.event(r.get("PitchCall"), r.get("PlayResult"), r.get("KorBB"))
        row = dict(u=str(r["PitchUID"]), d=r["Date"], g=s(r.get("GameID")), t=s(r.get("BatterTeam")), b=R.flip_name(r["Batter"]), bi=(str(i(r.get("BatterId"))) if i(r.get("BatterId")) is not None else s(r.get("BatterId"))),
                   bs=(s(r.get("BatterSide")) or "")[:1] or None, pt=(s(r.get("PitcherThrows")) or "")[:1] or None, pk=s(r.get("PitcherTeam")),
                   ty=ty, v=f(r.get("RelSpeed")), ivb=f(r.get("InducedVertBreak")), hb=f(r.get("HorzBreak")), sp=i(r.get("SpinRate")),
                   x=f(r.get("PlateLocSide"), 3), z=f(r.get("PlateLocHeight"), 3), vaa=f(r.get("VertApprAngle"), 2), haa=f(r.get("HorzApprAngle"), 2),
                   c=f"{i(r.get('Balls'))}-{i(r.get('Strikes'))}" if i(r.get("Balls")) is not None and i(r.get("Strikes")) is not None else None,
                   pc=call, r=ev, inn=i(r.get("Inning")), pa=i(r.get("PAofInning")), pn=i(r.get("PitchofPA")))
        if inplay:
            row.update(ev=f(r.get("ExitSpeed")), la=f(r.get("Angle")), dir=f(r.get("Direction")), dist=f(r.get("Distance"), 0),
                       ht=s(r.get("TaggedHitType")) if s(r.get("TaggedHitType")) not in (None, "Undefined") else s(r.get("AutoHitType")),
                       cx=f(r.get("ContactPositionX"), 3), cy=f(r.get("ContactPositionY"), 3), cz=f(r.get("ContactPositionZ"), 3))
        out.append({k: v for k, v in row.items() if v is not None})
    return out


def bat_of(raw: bytes) -> dict:
    """PitchUID -> bat tracking for that swing."""
    try: j = json.loads(raw)
    except Exception: return {}
    out = {}
    for p in j.get("Plays") or []:
        u = p.get("PitchUID")
        if not u: continue
        sw = ((p.get("BatPath") or {}).get("PreImpactSwing") or {})
        bar, grip = ((sw.get("Barrel") or {}).get("Position") or {}), ((sw.get("UpperGrip") or {}).get("Position") or {})
        rec = dict(spd=f(p.get("BatSpeed")), vaa=f(p.get("VerticalAttackAngle"), 2), haa=f(p.get("HorizontalAttackAngle"), 2))
        tt = sw.get("Time") or []
        if tt and all(len(bar.get(k) or []) == len(tt) for k in "XYZ") and all(len(grip.get(k) or []) == len(tt) for k in "XYZ"):
            rec["path"] = dict(t=[round(x, 4) for x in tt], bar=[[round(v, 3) for v in bar[k]] for k in "XYZ"], grip=[[round(v, 3) for v in grip[k]] for k in "XYZ"])
        out[str(u)] = {k: v for k, v in rec.items() if v is not None}
    return out


def run(open_ftp, upload=False):
    s3 = r2()
    f0 = open_ftp()
    state = get_json(s3, "hitters/state.json.gz", missing_ok=True) or {}
    seen, done = state.get("seen", {}), state.get("games", {})
    first = not seen
    files = walk(f0)
    csvs = [x for x in files if x[1].lower().endswith(".csv") and not SKIP.search(x[1]) and x[1][:8] >= SINCE and not SKIP_FILE.search(x[1]) and (not PRIVATE.search(x[1]) or WVU_PRIVATE.match(x[1]))]
    bats = [x for x in files if x[1].lower().endswith("_battracking.json") and x[1][:8] >= SINCE]
    fresh = [x for x in csvs if seen.get(x[0]) != [x[2], x[3]]]
    fresh_bat = [x for x in bats if seen.get(x[0]) != [x[2], x[3]]]
    by_game = defaultdict(list)
    for x in fresh: by_game[game_key(x[1])].append(x)
    chosen = []
    for k, xs in by_game.items():
        xs.sort(key=lambda x: (verified(x[1]), x[0])); best = xs[-1]
        if not verified(best[1]) and done.get(k) == 1: continue
        chosen.append((k, best))
    print(f"{'FIRST RUN' if first else 'incremental'} · {len(csvs)} game files since {SINCE}, {len(chosen)} games to read · {len(fresh_bat)} new bat files · upload={'yes' if upload else 'NO'}")

    rd = Readers(open_ftp, n=8)
    import os, tempfile, threading
    tmp = tempfile.mkdtemp(prefix="hitters_")
    lock, handles, counts, bad = threading.Lock(), {}, Counter(), []
    def sink(rs):
        with lock:
            for r in rs:
                t = re.sub(r"[^A-Za-z0-9_]", "_", r["t"])
                fh = handles.get(t) or handles.setdefault(t, open(os.path.join(tmp, t + ".jsonl"), "a"))
                fh.write(json.dumps(r, separators=(",", ":")) + "\n"); counts[t] += 1
    def load(kx):
        k, x = kx
        try: rs = rows_of(pd.read_csv(io.BytesIO(rd.full(x[0])), low_memory=False, usecols=lambda c: c in COLS))
        except Exception as e: return k, x, e
        sink(rs); return k, x, len(rs)
    for n0, (k, x, res) in enumerate(rd.map(load, chosen)):
        if isinstance(res, Exception): bad.append((x[1], type(res).__name__)); continue
        done[k] = 1 if verified(x[1]) else 0
        if (n0 + 1) % 2000 == 0: print(f"  read {n0 + 1}/{len(chosen)}", flush=True)
    for fh in handles.values(): fh.close()
    if bad: print(f"unreadable: {len(bad)} e.g. {bad[:5]}")
    bat = (get_json(s3, "hitters/bat.json.gz", missing_ok=True) or {}) if not first else {}
    nb0 = len(bat)
    for x, raw in zip(fresh_bat, rd.map(lambda x: rd.full(x[0]), fresh_bat)): bat.update(bat_of(raw))
    print(f"{sum(counts.values()):,} new pitch rows for {len(counts)} teams · bat tracking: {len(bat):,} swings ({len(bat) - nb0:+,} new)")

    idx = get_json(s3, "hitters/index.json.gz", missing_ok=True) if not first else None
    idx = idx or {"teams": {}}
    stats = {}
    def merge(t):
        old = get_json(s3, f"hitters/{t}.json.gz", missing_ok=True) if not first and t in idx["teams"] else None
        cur = {r["u"]: r for r in (old or {}).get("rows", [])}
        path = os.path.join(tmp, t + ".jsonl")
        if os.path.exists(path):
            with open(path) as fh:
                for line in fh:
                    r = json.loads(line); cur[r["u"]] = {**cur.get(r["u"], {}), **r}
        for u, r in cur.items():
            if u in bat: r["bat"] = bat[u]
        rs = sorted(cur.values(), key=lambda r: (r["d"], r.get("g") or "", r.get("inn") or 0, r.get("pa") or 0, r.get("pn") or 0))
        doc = {"team": t, "rows": rs, "v": 1}
        m = dict(n=len(rs), hitters=len({r["b"] for r in rs}), bat=sum(1 for r in rs if "bat" in r), first=rs[0]["d"], last=rs[-1]["d"]) if rs else None
        if upload and rs: put_json(s3, f"hitters/{t}.json.gz", doc)
        return t, m, (len(gzip.compress(json.dumps(doc, separators=(",", ":")).encode())) if rs and len(stats) < 1 else 0)
    bat_teams = {t for t, m in idx["teams"].items() if m.get("bat")} if len(bat) > nb0 else set()
    todo = sorted(set(counts) | bat_teams | ({t for t in idx["teams"]} if len(bat) > nb0 else set()))
    sizes = []
    for t, m, sz in rd.map(merge, todo, r2=True):
        if m: stats[t] = m
        if sz: sizes.append(sz)
    big = sorted(stats.items(), key=lambda kv: -kv[1]["n"])[:5]
    print(f"{len(stats)} team files {'written' if upload else 'built'}; biggest: " + ", ".join(f"{t} {m['n']:,} pitches / {m['hitters']} hitters" for t, m in big))
    if sizes: print(f"sample gzipped team file: {sizes[0] / 1e6:.2f} MB")
    for t, m in stats.items(): idx["teams"][t] = m
    if not upload:
        print("DRY RUN: nothing written."); return
    import datetime as dt
    idx["generated"] = dt.datetime.utcnow().strftime("%Y-%m-%d")
    put_json(s3, "hitters/bat.json.gz", bat)
    put_json(s3, "hitters/index.json.gz", idx)
    for x in fresh + fresh_bat: seen[x[0]] = [x[2], x[3]]
    put_json(s3, "hitters/state.json.gz", {"seen": seen, "games": done})
    print(f"wrote hitters/index.json.gz ({len(idx['teams'])} teams), bat store and state")
