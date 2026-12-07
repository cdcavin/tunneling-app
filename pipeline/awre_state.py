"""Runners on base and windup/stretch for every WVU game pitch at WVU's park, from AWRE (through the live worker).

    run(upload=False)  fetch what's missing, measure how well runners can be inferred from PA results, print
    run(upload=True)   also write awre_state.json.gz to R2: {uid: [on1, on2, on3, set, outsBefore, awreTimestamp, pitchTimeS, time]} (set: "W"/"S"/None)

AWRE only has video and tags at WVU's park, from Aug 28, 2025 on. Pitches AWRE doesn't know are stored as 0 so they
aren't asked again.
"""
import concurrent.futures as cf
import time
from collections import Counter, defaultdict

import requests

from sync import get_json, put_json, r2

LIVE = "https://wvu-tunneling.cdc00053.workers.dev/api/awre/pitch/"
START = "2025-08-28"


def fetch(uid):
    for k in range(3):
        try:
            r = requests.get(LIVE + uid, timeout=40)
            if r.status_code == 404: return uid, 0
            if r.ok:
                p = r.json().get("pitch") or {}
                s = str(p.get("pitcherset") or "").lower()
                return uid, [int(bool(p.get("man_on_first"))), int(bool(p.get("man_on_second"))), int(bool(p.get("man_on_third"))),
                             "W" if s.startswith("w") else "S" if s.startswith("s") else None, p.get("outs_before"),
                             p.get("timestamp"), p.get("pitch_time_s"), p.get("time")]
        except Exception:
            pass
        time.sleep(2 + 3 * k)
    return uid, None


def infer(rows):
    """Bases from PA results alone, per half-inning in pitch order: {uid: (on1, on2, on3)}."""
    out = {}
    by = defaultdict(list)
    for r in rows: by[(r["game"], r.get("inning"), r.get("half"))].append(r)
    for rs in by.values():
        rs.sort(key=lambda r: ((r.get("pa") or 0), (r.get("pitchNo") or 0)))
        b = [0, 0, 0]
        for r in rs:
            out[str(r["id"])] = tuple(b)
            res = r.get("result")
            if not res: continue
            if res in ("BB", "IBB", "HBP"):
                if b[0] and b[1]: b[2] = 1
                if b[0]: b[1] = 1
                b[0] = 1
            elif res == "Single": b = [1, b[0], b[1]]
            elif res == "Double": b = [0, 1, b[0]]
            elif res == "Triple": b = [0, 0, 1]
            elif res == "HomeRun": b = [0, 0, 0]
            elif res == "Out" and (r.get("oop") or 0) >= 2: b = [0, 0, 0] if (r.get("oop") or 0) >= 3 else [0, b[0] and b[1], b[2]]
    return out


def run(upload=False):
    s3 = r2()
    idx = get_json(s3, "index.json.gz")
    wvu = [p["id"] for p in idx["pitchers"] if p.get("team") == "WES_MOU"]
    rows = []
    with cf.ThreadPoolExecutor(16) as ex:
        for d in ex.map(lambda pid: get_json(s3, f"pitchers/{pid}.json.gz", missing_ok=True), wvu):
            if d: rows += [r for r in d["pitches"] if r.get("home") and not r.get("pen") and (r.get("date") or "") >= START]
    have = get_json(s3, "awre_state.json.gz", missing_ok=True) or {}
    todo = [str(r["id"]) for r in rows if str(r["id"]) not in have]
    print(f"{len(rows):,} WVU home game pitches since {START}; {len(have):,} already stored; fetching {len(todo):,}")
    got, fail = 0, 0
    with cf.ThreadPoolExecutor(8) as ex:
        for i, (u, v) in enumerate(ex.map(fetch, todo)):
            if v is None: fail += 1; continue
            have[u] = v; got += 1
            if (i + 1) % 1000 == 0: print(f"  {i + 1}/{len(todo)} ({fail} failed)", flush=True)
            if upload and (i + 1) % 5000 == 0: put_json(s3, "awre_state.json.gz", have)
    known = {u: v for u, v in have.items() if v}
    print(f"fetched {got:,}, failed {fail:,}; AWRE knows {len(known):,} of {len(have):,}")

    inf = infer(rows)
    c, cb, sets = Counter(), Counter(), Counter()
    for u, v in known.items():
        if u not in inf: continue
        a, g = tuple(v[:3]), inf[u]
        c[(any(a), any(g))] += 1
        cb["exact" if a == g else "wrong"] += 1
        sets[(v[3], "on" if any(a) else "empty")] += 1
    n = sum(c.values())
    if n:
        ok = c[(True, True)] + c[(False, False)]
        print(f"inferred empty vs runners on: right {ok / n:.1%} of {n:,} pitches · "
              f"said empty but runners on {c[(True, False)] / n:.1%} · said runners on but empty {c[(False, True)] / n:.1%}")
        print(f"exact bases (which bags): right {cb['exact'] / n:.1%}")
        print("windup/stretch vs bases (AWRE):", dict(sets))
    if upload:
        put_json(s3, "awre_state.json.gz", have)
        print("wrote awre_state.json.gz")
    else:
        print("DRY RUN: nothing written.")
