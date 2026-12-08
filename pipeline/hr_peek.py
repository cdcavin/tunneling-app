import json, sys
from collections import defaultdict
from sync import r2, get_json


def run(team="WES_MOU", who="kelly"):
    s3 = r2()
    rows = get_json(s3, f"hitters/{team}.json.gz")
    rows = rows.get("rows", rows) if isinstance(rows, dict) else rows
    by = defaultdict(list)
    for r in rows: by[r["b"]].append(r)
    print(f"{team}: {len(rows)} pitches, {len(by)} batters")
    for b, rs in sorted(by.items(), key=lambda x: -len(x[1])):
        hr = [r for r in rs if r.get("r") == "HomeRun"]
        fb = [r for r in rs if r.get("la") is not None and r["la"] >= 10]
        fbd = [r for r in fb if r.get("dist") is not None and r.get("dir") is not None and r.get("ev") is not None]
        games = {r.get("g") or r["d"] for r in rs}
        seasons = sorted({r["d"][:4] for r in rs})
        priv = sum(1 for r in rs if "private" in (r.get("g") or "").lower())
        print(f"{b[:3]}.. pitches={len(rs)} games={len(games)} seasons={seasons} HR={len(hr)} HR_with_dist={sum(1 for r in hr if r.get('dist') is not None)} "
              f"HR_la>=10_dist={sum(1 for r in hr if r in fbd)} flys={len(fb)} flys_usable={len(fbd)}")
        if who.lower() in b.lower():
            print("TARGET", b)
            for r in hr: print("  HR", r["d"], r.get("g"), r.get("ev"), r.get("la"), r.get("dir"), r.get("dist"))
            print("DUMP", json.dumps([[r["d"], r.get("g"), r.get("ev"), r.get("la"), r.get("dir"), r.get("dist"), r.get("r"), r.get("ht")] for r in fb]))


def kendrick():
    s3 = r2()
    idx = get_json(s3, "hitters/index.json.gz")
    teams = list((idx.get("teams") or idx).keys())
    out = []
    for t in teams:
        try: rows = get_json(s3, f"hitters/{t}.json.gz")
        except Exception as e: print("skip", t, e); continue
        rows = rows.get("rows", rows) if isinstance(rows, dict) else rows
        for r in rows:
            g = r.get("g") or ""
            if not ("WestVirginia" in g or "MonogaliaCounty" in g): continue
            if r.get("la") is None or r["la"] < 15 or r.get("dist") is None or r.get("dir") is None: continue
            out.append([r["d"], g, r.get("ev"), r["la"], r["dir"], r["dist"], r.get("r"), r.get("ht")])
    print("KENDRICK", len(out))
    for i in range(0, len(out), 60): print("KJSON", json.dumps(out[i:i + 60]))
