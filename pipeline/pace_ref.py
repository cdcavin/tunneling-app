"""D1 pace and efficiency reference for the Fatigue tab: every pitcher outing in every D1 game file since 2025.

    run(upload=False)  read + summarize, print
    run(upload=True)   also write pace_ref.json.gz to R2

Per outing (pitcher x game, games only, scrimmages and private sessions left out):
  pace      median seconds between pitches inside a PA (first pitch of each PA left out, gaps over 60 s left out)
  ppo       pitches per out (outs = OutsOnPlay + strikeouts)
Reference per year and role (starter = 50+ pitches): median and quartiles of each, and of seconds per out.
"""
import io
from collections import defaultdict

import numpy as np
import pandas as pd

from sync import SINCE, SKIP, Readers, game_key, put_json, r2, verified, walk

COLS = ["Date", "GameID", "PitcherId", "Pitcher", "Inning", "Top/Bottom", "PAofInning", "PitchofPA", "UTCDateTime", "OutsOnPlay", "KorBB", "League"]
SKIP_FILE = r"-BP-|_battracking|WVU_DUM|-Private-"


def outings_of(df):
    df = df.rename(columns={"Top/Bottom": "TB"})
    if "League" in df and (df.League.astype(str) == "Team").all(): return []
    df["t"] = pd.to_datetime(df.UTCDateTime, errors="coerce", utc=True)
    df = df[df.t.notna() & df.PitcherId.notna()].copy()
    out = []
    for (pid, g), d in df.groupby(["PitcherId", "GameID"]):
        d = d.sort_values("t")
        pa = d.Inning.astype(str) + "|" + d.TB.astype(str) + "|" + d.PAofInning.astype(str)
        gap = d.t.diff().dt.total_seconds()
        same = pa.eq(pa.shift())
        p = gap[same & (gap > 0) & (gap <= 60)]
        outs = pd.to_numeric(d.OutsOnPlay, errors="coerce").fillna(0).clip(lower=0).sum() + (d.KorBB.astype(str).str.lower() == "strikeout").sum()
        day = pd.to_datetime(d.Date.iloc[0], errors="coerce")
        if pd.isna(day): continue
        out.append({"year": str(day.year), "month": int(day.month), "n": len(d), "pace": float(p.median()) if len(p) >= 5 else None,
                    "outs": int(outs)})
    return out


def q(v):
    v = np.asarray([x for x in v if x is not None and np.isfinite(x)])
    if len(v) < 30: return None
    return {"n": int(len(v)), "p25": round(float(np.percentile(v, 25)), 2), "med": round(float(np.median(v)), 2), "p75": round(float(np.percentile(v, 75)), 2)}


def run(open_ftp, upload=False):
    import re
    skip_file = re.compile(SKIP_FILE, re.I)
    f0 = open_ftp()
    files = walk(f0)
    csvs = [x for x in files if x[1].lower().endswith(".csv") and not SKIP.search(x[1]) and x[1][:8] >= SINCE and not skip_file.search(x[1])]
    by_game = defaultdict(list)
    for x in csvs: by_game[game_key(x[1])].append(x)
    chosen = []
    for xs in by_game.values():
        xs.sort(key=lambda x: (verified(x[1]), x[0])); chosen.append(xs[-1])
    print(f"{len(chosen)} games to read since {SINCE}")
    rd = Readers(open_ftp, n=8)
    rows, bad = [], 0
    def load(x):
        try: return outings_of(pd.read_csv(io.BytesIO(rd.full(x[0])), low_memory=False, usecols=lambda c: c in COLS))
        except Exception: return None
    for i, res in enumerate(rd.map(load, chosen)):
        if res is None: bad += 1; continue
        rows += res
        if (i + 1) % 2000 == 0: print(f"  read {i + 1}/{len(chosen)}", flush=True)
    df = pd.DataFrame(rows)
    df = df[(df.month >= 2) & (df.month <= 6)]
    df["ppo"] = np.where(df.outs > 0, df.n / df.outs.replace(0, np.nan), np.nan)
    df["spo"] = df.ppo * df.pace
    df["role"] = np.where(df.n >= 50, "SP", "RP")
    print(f"{len(df):,} spring outings ({bad} unreadable files)")
    ref = {}
    for yr, g in df.groupby("year"):
        ref[yr] = {}
        for role, h in list(g.groupby("role")) + [("all", g)]:
            ref[yr][role] = {"pace": q(h.pace), "ppo": q(h.ppo[h.outs >= 3]), "spo": q(h.spo[h.outs >= 3])}
        print(yr, {k: (v["pace"] or {}).get("med") for k, v in ref[yr].items()}, {k: (v["ppo"] or {}).get("med") for k, v in ref[yr].items()})
    if upload:
        import datetime as dt
        put_json(r2(), "pace_ref.json.gz", {"generated": dt.datetime.utcnow().strftime("%Y-%m-%d"), "years": ref})
        print("wrote pace_ref.json.gz")
    else:
        print("DRY RUN: nothing written.")
