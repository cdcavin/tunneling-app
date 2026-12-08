"""Official season hitting stats from each school's athletics site (Sidearm stats page), to cross-check Trackman.

    peek()             print what the stats page looks like for WVU
    run(upload=False)  parse every team in rosters.ROSTERS for SEASONS and print
    run(upload=True)   also write hitters/official.json.gz: {team: {season: {name_key: {name, g, ab, h, hr, ...}}}}
"""
import re
import requests
from bs4 import BeautifulSoup

from rosters import ROSTERS, UA, key, rendered
from sync import put_json, r2

SEASONS = ["2025", "2026"]
NUM = re.compile(r"^-?\d+(\.\d+)?$")


def tables(html):
    soup = BeautifulSoup(html, "html.parser")
    out = []
    for t in soup.find_all("table"):
        heads = [th.get_text(" ", strip=True) for th in (t.find("thead") or t).find_all("th")]
        cap = t.find("caption").get_text(" ", strip=True) if t.find("caption") else ""
        body = t.find("tbody") or t
        rows = [[c.get_text(" ", strip=True) for c in tr.find_all(["td", "th"])] for tr in body.find_all("tr")]
        out.append((t.get("id") or "", cap, heads, rows))
    return out


def hitting(html):
    for tid, cap, heads, rows in tables(html):
        hs = [h.upper() for h in heads]
        if "HR" in hs and "AB" in hs and ("AVG" in hs or "BA" in hs) and "ERA" not in hs:
            idx = {h: i for i, h in enumerate(hs)}
            out = {}
            for r in rows:
                if len(r) < len(hs) - 2: continue
                name_i = next((i for i, h in enumerate(hs) if h in ("PLAYER", "NAME")), 1)
                if name_i >= len(r): continue
                nm = re.sub(r"\s+\d+$", "", r[name_i]).strip()
                if not nm or nm.lower() in ("totals", "total", "opponents", "team"): continue
                if "," in nm: last, first = [x.strip() for x in nm.split(",", 1)]; nm = f"{first} {last}"
                nm = re.sub(r"\s+", " ", nm)
                def g(h):
                    i = idx.get(h)
                    if i is None or i >= len(r): return None
                    v = r[i].split("-")[0].strip() if h == "GP-GS" else r[i].strip()
                    return float(v) if NUM.match(v) else None
                gp = g("GP-GS") if "GP-GS" in idx else g("GP") if "GP" in idx else g("G")
                out[key(nm)] = {"name": nm, "g": gp, "ab": g("AB"), "h": g("H"), "2b": g("2B"), "3b": g("3B"), "hr": g("HR"), "bb": g("BB"), "so": g("SO") if "SO" in idx else g("K")}
            if out: return out, tid or cap
    return {}, None


def fetch(url):
    try:
        r = requests.get(url, headers=UA, timeout=40)
        if r.ok:
            h, src = hitting(r.text)
            if h: return h, src, "static"
    except Exception as e:
        print("  static failed", e)
    try:
        html = rendered(url)
        h, src = hitting(html)
        return h, src, "rendered"
    except Exception as e:
        print("  rendered failed", e); return {}, None, "none"


def peek(team="WES_MOU"):
    for s in SEASONS:
        u = ROSTERS[team].replace("/roster", f"/stats/{s}")
        h, src, how = fetch(u)
        print(u, how, src, len(h))
        for v in sorted(h.values(), key=lambda x: -(x["hr"] or 0))[:8]: print("  ", v)


def run(upload=False):
    doc = {}
    for team, ru in ROSTERS.items():
        doc[team] = {}
        for s in SEASONS:
            h, src, how = fetch(ru.replace("/roster", f"/stats/{s}"))
            doc[team][s] = h
            print(team, s, how, len(h), "players", sum((v["hr"] or 0) for v in h.values()), "HR")
    if upload:
        put_json(r2(), "hitters/official.json.gz", doc); print("uploaded hitters/official.json.gz")
    return doc
