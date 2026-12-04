"""Every pitch thrown at WVU's park since 2025 (games and WVU scrimmages, both teams), for the pitcher video project.

    run(open_ftp, upload=False)   dry run: reads and prints counts; nothing written
    run(open_ftp, upload=True)    writes cv/pitches.json.gz

Player names are never written: pitchers and batters are Trackman ids, or a short hash of the name when the id is blank.
One copy per game (verified beats unverified). Batting practice files are left out.
"""
import hashlib, io, re
from collections import Counter, defaultdict

import pandas as pd

from sync import SINCE, Readers, game_key, put_json, r2, verified, walk

PARK = re.compile(r"^\d{8}-(WestVirginia|MonogaliaCounty)(-Private)?-\d+(_unverified)?\.csv$", re.I)
KEEP = {"PitchUID": "uid", "Date": "date", "GameID": "game", "UTCDateTime": "utc", "Time": "time", "HomeTeam": "home", "AwayTeam": "away",
        "Inning": "inn", "Top/Bottom": "half", "Outs": "outs", "Balls": "balls", "Strikes": "strikes", "PAofInning": "pa", "PitchofPA": "pn",
        "PitchNo": "no", "PitcherThrows": "throws", "PitcherTeam": "pteam", "PitcherSet": "set", "BatterSide": "bside", "BatterTeam": "bteam",
        "TaggedPitchType": "type", "AutoPitchType": "auto", "PitchCall": "call", "KorBB": "korbb", "PlayResult": "result",
        "TaggedHitType": "hit", "OutsOnPlay": "oop", "RunsScored": "runs", "RelSpeed": "velo", "Extension": "ext", "ZoneTime": "ztime",
        "ExitSpeed": "ev", "Angle": "la", "Direction": "dir", "Distance": "dist", "HangTime": "hang"}
NUM = {"inn", "outs", "balls", "strikes", "pa", "pn", "no", "oop", "runs", "velo", "ext", "ztime", "ev", "la", "dir", "dist", "hang"}


def key(idv, name):
    s = str(idv).strip() if pd.notna(idv) else ""
    if s and s.lower() not in ("nan", "none", "0"): return s.split(".")[0]
    n = str(name).strip() if pd.notna(name) else ""
    return "h" + hashlib.sha1(n.lower().encode()).hexdigest()[:10] if n else None


def rows_of(df, fname):
    out = []
    pk = [key(a, b) for a, b in zip(df.get("PitcherId", pd.Series([None] * len(df))), df.get("Pitcher", pd.Series([None] * len(df))))]
    bk = [key(a, b) for a, b in zip(df.get("BatterId", pd.Series([None] * len(df))), df.get("Batter", pd.Series([None] * len(df))))]
    cols = [c for c in KEEP if c in df.columns]
    for j, r in enumerate(df[cols].to_dict("records")):
        if not isinstance(r.get("PitchUID"), str): continue
        o = {"file": fname, "pitcher": pk[j], "batter": bk[j], "private": "-Private-" in fname}
        for c, k in KEEP.items():
            v = r.get(c)
            if v is None or (isinstance(v, float) and pd.isna(v)): continue
            if k in NUM:
                try: v = round(float(v), 4)
                except (TypeError, ValueError): continue
            else:
                v = str(v).strip()
                if not v or v.lower() in ("nan", "none", "undefined"): continue
            o[k] = v
        out.append(o)
    return out


def run(open_ftp, upload=False):
    files = walk(open_ftp())
    csvs = [x for x in files if PARK.match(x[1]) and x[1][:8] >= SINCE]
    by = defaultdict(list)
    for x in csvs: by[game_key(x[1])].append(x)
    chosen = [sorted(xs, key=lambda x: (verified(x[1]), x[0]))[-1] for xs in by.values()]
    print(f"{len(csvs)} files at WVU's park since {SINCE}, {len(chosen)} games/scrimmages")
    rd = Readers(open_ftp, n=8)

    def load(x):
        try: return x, rows_of(pd.read_csv(io.BytesIO(rd.full(x[0])), low_memory=False), x[1])
        except Exception as e: return x, e

    rows, bad = [], []
    for x, res in rd.map(load, chosen):
        if isinstance(res, Exception): bad.append((x[1], type(res).__name__)); continue
        rows += res
    seen, out = set(), []
    for r in rows:
        if r["uid"] in seen: continue
        seen.add(r["uid"]); out.append(r)
    out.sort(key=lambda r: (r.get("date", ""), r.get("game", ""), r.get("utc", "") or r.get("time", ""), r.get("no", 0)))
    if bad: print(f"unreadable: {len(bad)} e.g. {bad[:5]}")
    print(f"{len(out):,} pitches · {len({r.get('game') for r in out})} games · with UTC time {sum('utc' in r for r in out):,} · "
          f"scrimmage {sum(r['private'] for r in out):,} · no pitcher key {sum(r['pitcher'] is None for r in out)}")
    print("by season:", dict(sorted(Counter(r.get("date", "")[:4] + ("F" if r.get("date", "")[5:7] >= "08" else "") for r in out).items())))
    print("pitcher teams:", Counter(r.get("pteam") for r in out).most_common(12))
    if not upload:
        print("DRY RUN: nothing written."); return
    import datetime as dt
    put_json(r2(), "cv/pitches.json.gz", {"generated": dt.datetime.utcnow().strftime("%Y-%m-%dT%H:%MZ"), "n": len(out), "rows": out})
    print(f"wrote cv/pitches.json.gz ({len(out):,} pitches)")
