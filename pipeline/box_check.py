"""Cross-check: outs per WVU pitcher per game from our Trackman rows vs official innings pitched in WVU's box scores.

    run()  print every outing that disagrees and the overall match rate; writes checks/outs.json.gz to R2
Outs from our rows = sum of OutsOnPlay + strikeouts (what the Fatigue tab uses). Official = IP x 3 (5.1 IP = 16 outs).
"""
import re
from collections import defaultdict

import requests
from bs4 import BeautifulSoup

from sync import get_json, put_json, r2
from rosters import UA, key

SCHEDULES = ["https://wvusports.com/sports/baseball/schedule/2026", "https://wvusports.com/sports/baseball/schedule/2025"]


def ip_outs(s):
    m = re.fullmatch(r"\s*(\d+)(?:\.(\d))?\s*", s or "")
    return int(m.group(1)) * 3 + int(m.group(2) or 0) if m else None


def box_links():
    out = []
    for u in SCHEDULES:
        try:
            h = requests.get(u, headers=UA, timeout=30).text
        except Exception as e:
            print("schedule failed", u, type(e).__name__); continue
        for a in BeautifulSoup(h, "html.parser").find_all("a", href=True):
            if "/boxscore/" in a["href"]:
                full = a["href"] if a["href"].startswith("http") else "https://wvusports.com" + a["href"]
                if full not in out: out.append(full)
    return out


def parse_box(url):
    soup = BeautifulSoup(requests.get(url, headers=UA, timeout=30).text, "html.parser")
    date = None
    m = re.search(r"(\d{1,2})/(\d{1,2})/(\d{4})", soup.get_text(" ", strip=True))
    if m: date = f"{m.group(3)}-{int(m.group(1)):02d}-{int(m.group(2)):02d}"
    res = {}
    for t in soup.find_all("table"):
        head = [c.get_text(" ", strip=True).upper() for c in (t.find("thead") or t).find_all("th")]
        if "IP" not in head: continue
        cap = " ".join(x.get_text(" ", strip=True) for x in [t.find("caption")] if x) + " " + " ".join(
            p.get_text(" ", strip=True) for p in t.find_all_previous(["h2", "h3", "h4", "caption"], limit=2))
        if "west virginia" not in cap.lower() and "wvu" not in cap.lower(): continue
        ip_i = head.index("IP")
        for tr in t.find_all("tr"):
            cells = [c.get_text(" ", strip=True) for c in tr.find_all(["th", "td"])]
            if len(cells) <= ip_i or not cells[0] or cells[0].lower().startswith("total"): continue
            name = re.sub(r"\(.*?\)|\b[WLS]\b,?.*$", "", cells[0]).strip(" ,")
            o = ip_outs(cells[ip_i])
            if o is not None and name: res[name] = o
    return date, res


def run():
    s3 = r2()
    idx = get_json(s3, "index.json.gz")
    ours = defaultdict(dict)   # date -> {lastname key: (outs, name)}
    for p in idx["pitchers"]:
        if p.get("team") != "WES_MOU": continue
        d = get_json(s3, f"pitchers/{p['id']}.json.gz", missing_ok=True)
        if not d: continue
        by = defaultdict(list)
        for r in d["pitches"]:
            if not r.get("pen") and not r.get("scrimmage"): by[r["date"]].append(r)
        for date, rs in by.items():
            if any(r.get("orec") is not None for r in rs): outs = sum(max(0, r.get("orec") or 0) for r in rs)
            elif any(r.get("oop") is not None for r in rs): outs = sum(max(0, r.get("oop") or 0) for r in rs) + sum(1 for r in rs if r.get("result") == "K" and not r.get("oop"))
            else: outs = None
            ours[date][key(d["name"].split()[-1])] = (outs, d["name"], len({r["game"] for r in rs}))
    links = box_links()
    print(f"{len(links)} box scores")
    match = miss = nobox = 0
    bad, skipped = [], []
    # Doubleheaders: two box scores on one date, and our rows are grouped by date, so a pitcher's official outs are summed over the day.
    per_day = defaultdict(lambda: defaultdict(int)); src = defaultdict(list)
    for u in links:
        date = box = None
        for attempt in range(3):
            try: date, box = parse_box(u); break
            except Exception as e: err = type(e).__name__
        if box is None: print("box failed", u, err); continue
        if not date or date not in ours: nobox += 1; continue
        src[date].append(u)
        for nm, off in box.items(): per_day[date][nm] += off
    for date, box in per_day.items():
        u = " ".join(src[date])
        for nm, off in box.items():
            k = key(nm.split(",")[0].split()[-1] if "," not in nm else nm.split(",")[0])
            if k not in ours[date]: continue
            o, full, ng = ours[date][k]
            if o is None: continue
            if ng > len(src[date]): skipped.append((date, full, f"{ng} games in our data, {len(src[date])} box score(s) found")); continue
            if o == off: match += 1
            else: miss += 1; bad.append((date, full, o, off, u))
    n = match + miss
    print(f"outings compared: {n} · exact match {match} ({match / n:.1%})" if n else "no outings compared")
    for b in bad[:40]: print("  MISMATCH", b[0], b[1], "ours", b[2], "box", b[3], b[4])
    for sk in skipped: print("  SKIPPED", *sk)
    # what our rows say happened in each mismatched outing
    for b in bad[:20]:
        pid = next((p["id"] for p in idx["pitchers"] if p.get("team") == "WES_MOU" and p["name"] == b[1]), None)
        d = get_json(s3, f"pitchers/{pid}.json.gz", missing_ok=True) if pid else None
        rs = [r for r in (d or {}).get("pitches", []) if r["date"] == b[0] and not r.get("pen")]
        games = sorted({r["game"] for r in rs})
        ev = [(r.get("inning"), r.get("half"), r.get("pa"), r.get("result"), r.get("oop"), r.get("outs")) for r in rs if r.get("result") or r.get("oop")]
        print(f"  DETAIL {b[0]} {b[1]}: {len(rs)} pitches in games {games}; PA ends (inn, half, pa, result, outsOnPlay, outsBefore): {ev}")
    put_json(s3, "checks/outs.json.gz", {"compared": n, "match": match, "skipped": [dict(date=a, name=b, why=c) for a, b, c in skipped], "mismatches": [dict(date=b[0], name=b[1], ours=b[2], box=b[3]) for b in bad]})
