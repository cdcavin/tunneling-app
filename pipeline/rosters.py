"""Current rosters for Game prep, from each school's official athletics-site baseball roster page.

    run(upload=False)  fetch + parse + match, print what it found
    run(upload=True)   also write rosters/<CODE>.json.gz and rosters/index.json.gz to R2

Each roster player is matched to Trackman hitter rows: first on his current team's hitters (name), then across every
team's hitters (a transfer), where the most recent team with his name wins. Players with no Trackman rows are kept
(freshmen, pitchers, players who haven't hit in a tracked game).
"""
import json, re, unicodedata
from collections import defaultdict

import requests
from bs4 import BeautifulSoup

from sync import get_json, put_json, r2

ROSTERS = {
    "WES_MOU": "https://wvusports.com/sports/baseball/roster",
    "COL_CHA": "https://cofcsports.com/sports/baseball/roster",
    "STJ_RED": "https://redstormsports.com/sports/baseball/roster",
    "IND_SYC": "https://gosycamores.com/sports/baseball/roster",
    "MIC_WOL": "https://mgoblue.com/sports/baseball/roster",
    "OHI_BOB": "https://ohiobobcats.com/sports/baseball/roster",
    "COA_CHA": "https://goccusports.com/sports/baseball/roster",
    "USC_UPS": "https://upstatespartans.com/sports/baseball/roster",
    "KEN_OWL": "https://ksuowls.com/sports/baseball/roster",
    "MAR_TER": "https://umterps.com/sports/baseball/roster",
    "HOU_COU": "https://uhcougars.com/sports/baseball/roster",
    "KAN_JAY": "https://kuathletics.com/sports/baseball/roster",
    "PEN_NIT": "https://gopsusports.com/sports/baseball/roster",
    "UCF_KNI": "https://ucfknights.com/sports/baseball/roster",
    "MAR_THU": "https://herdzone.com/sports/baseball/roster",
    "ARI_SUN": "https://thesundevils.com/sports/baseball/roster",
    "BAY_BEA": "https://baylorbears.com/sports/baseball/roster",
    "PIT_PAN": "https://pittsburghpanthers.com/sports/baseball/roster",
    "BYU_COU": "https://byucougars.com/sports/baseball/roster",
    "CIN_BEA": "https://gobearcats.com/sports/baseball/roster",
    "ARI_WIL": "https://arizonawildcats.com/sports/baseball/roster",
    "OKL_COW": "https://okstate.com/sports/baseball/roster",
    "TCU_HFG": "https://gofrogs.com/sports/baseball/roster",
    "VIR_CAV": "https://virginiasports.com/sports/baseball/roster",
}
UA = {"User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15",
      "Accept": "text/html,application/xhtml+xml"}
POS = re.compile(r"\b(Right-Handed Pitcher|Left-Handed Pitcher|Pitcher|Catcher|Infielder|Outfielder|Utility|RHP|LHP|P|C|INF|IF|OF|UTL|UT|1B|2B|3B|SS|DH|LF|CF|RF|C/INF|INF/OF|OF/INF|C/OF|RHP/INF|INF/RHP|OF/RHP|LHP/OF|OF/LHP|RHP/OF)\b")
BT = re.compile(r"\b([RLS])\s*/\s*([RL])\b")
CLS = re.compile(r"\b(R-)?(Fr|So|Jr|Sr|Gr|Freshman|Sophomore|Junior|Senior|Graduate)\.?\b", re.I)


PLAYER = re.compile(r"/sports/baseball/roster/(?!coaches/|staff/|coach/|season/|print)[^?#]+")
LONG = {"right-handed pitcher": "RHP", "left-handed pitcher": "LHP", "pitcher": "P", "catcher": "C", "infielder": "INF", "outfielder": "OF", "utility": "UTL"}


def key(name: str) -> str:
    n = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    n = re.sub(r"\b(jr|sr|ii|iii|iv)\b\.?", "", n)
    return re.sub(r"[^a-z]", "", n)


def parse(html: str, url: str) -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")
    out, seen = [], set()
    for a in soup.find_all("a", href=True):
        h = a["href"]
        m0 = re.search(r"/sports/baseball/roster/([^?#]+?)/?(?:[?#].*)?$", h)
        if not m0: continue
        segs = [x for x in m0.group(1).split("/") if x]
        if not segs or len(segs) > 3 or segs[0] in ("staff", "coaches", "coach", "season", "print") or re.fullmatch(r"\d{4}", segs[0]) and len(segs) == 1: continue
        name = " ".join(a.get_text(" ", strip=True).split())
        name = re.sub(r"\s*Jersey Number\s*\d+\s*", " ", name).strip()
        if not name or not re.search(r"[A-Za-z]{2,}\s+[A-Za-z]", name) or len(name) < 4 or len(name) > 40 or any(w in name.lower() for w in ("full bio", "view", "roster", "bio")): continue
        if key(name) in seen: continue
        box = a
        for _ in range(8):
            par = box.parent
            if par is None: break
            links = {re.sub(r"[?#].*$", "", x["href"]).rstrip("/") for x in par.find_all("a", href=True) if PLAYER.search(x["href"])}
            if len(links) > 1: break
            box = par
        t = box.get_text(" ", strip=True).replace(name, " ")
        pos = POS.search(t); bt = BT.search(t); cl = CLS.search(t)
        seen.add(key(name))
        card = box
        for _ in range(3):   # the headshot sits in a sibling of the name block; climb while the card still holds one player
            par = card.parent
            if par is None: break
            links = {re.sub(r"[?#].*$", "", x["href"]).rstrip("/") for x in par.find_all("a", href=True) if PLAYER.search(x["href"])}
            if len(links) > 1: break
            card = par
        ct = " ".join(card.get_text(" ", strip=True).split())
        out.append({"name": name, "pos": (LONG.get(pos.group(1).lower(), pos.group(1)) if pos else None), "bt": f"{bt.group(1)}/{bt.group(2)}" if bt else None,
                    "cls": (cl.group(0) if cl else None), "photo": photo_of(card), **details(card, ct)})
    return out


from urllib.parse import urlparse, parse_qs, quote

HT = re.compile(r"\b([4-7])\s*['’′]\s*(\d{1,2})\s*(?:''|\"|”|″)?")
WT = re.compile(r"\b(\d{3})\s*(?:lbs?\.?|pounds)", re.I)


def photo_of(box):
    """The roster card's headshot as a portrait crop on Sidearm's image service (logos and banners skipped)."""
    for im in box.find_all(["img", "source"]):
        for attr in ("src", "data-src", "srcset", "data-srcset"):
            v = im.get(attr)
            if not v: continue
            v = v.split(",")[0].strip().split(" ")[0]
            orig = v
            if "sidearmdev.com/crop" in v:
                q = parse_qs(urlparse(v).query).get("url")
                if q: orig = q[0]
            low = orig.lower()
            if any(w in low for w in ("logo", "banner", ".svg", "wordmark", "sponsor")) or not re.search(r"\.(jpe?g|png|webp)", low): continue
            if orig.startswith("/"): continue
            return f"https://images.sidearmdev.com/crop?url={quote(orig, safe='')}&width=300&height=375&type=webp"
    return None


def details(box, card_text):
    """Jersey number, height, weight, hometown and last school from a Sidearm roster card."""
    d = {}
    lab = box.find(attrs={"aria-label": re.compile(r"jersey number", re.I)})
    m = re.search(r"jersey number\s*(\d{1,2})", lab["aria-label"], re.I) if lab else None
    if m: d["num"] = m.group(1)
    h = HT.search(card_text); w = WT.search(card_text)
    if h: d["ht"] = f"{h.group(1)}'{h.group(2)}\""
    if w: d["wt"] = w.group(1)
    for el in box.find_all(attrs={"data-test-id": True}):
        t = el.get("data-test-id", "").lower(); txt = " ".join(el.get_text(" ", strip=True).split())
        if not txt or len(txt) > 80: continue
        txt = re.sub(r"^(Hometown|High School|Previous School|Last School|Former School)\s*:?\s*", "", txt, flags=re.I)
        if "hometown" in t and "home" not in d: d["home"] = txt
        elif ("previous" in t or "last-school" in t) and "prev" not in d: d["prev"] = txt          # a college he transferred from
        elif ("highschool" in t or "high-school" in t) and "hs" not in d: d["hs"] = txt
    return d


NICK = [("jacob", "jake"), ("joshua", "josh"), ("matthew", "matt"), ("michael", "mike"), ("cameron", "cam"), ("gregory", "greg"), ("christopher", "chris"),
        ("nicholas", "nick"), ("anthony", "tony"), ("william", "will"), ("benjamin", "ben"), ("alexander", "alex"), ("daniel", "danny"), ("zachary", "zach"),
        ("samuel", "sam"), ("thomas", "tom"), ("robert", "rob"), ("joseph", "joe"), ("andrew", "drew"), ("jonathan", "jon"), ("timothy", "tim"),
        ("nathaniel", "nate"), ("nathan", "nate"), ("dominic", "dom"), ("edward", "eddie"), ("charles", "charlie"), ("frederick", "fred")]


def parts(name):
    n = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    n = re.sub(r'"[^"]*"|\([^)]*\)', " ", n)
    n = re.sub(r"\b(jr|sr|ii|iii|iv)\b\.?", " ", n)
    w = [re.sub(r"[^a-z]", "", x) for x in n.split()]
    w = [x for x in w if x]
    return (w[0], "".join(w[1:])) if len(w) >= 2 else (None, None)


def same_first(a, b):
    if a == b or a.startswith(b) or b.startswith(a): return True
    return any({a, b} <= {x, y} for x, y in NICK)


def fuzzy(name, code, by_team):
    f, l = parts(name)
    if not f: return []
    for pool in (by_team.get(code, []),):
        hit = [c for c in pool if parts(c["b"])[1] == l and same_first(f, parts(c["b"])[0])]
        if hit: return hit
    return []


_browser = None
def rendered(url):
    """The page after its scripts run (some athletics sites build the roster in the browser)."""
    global _browser
    from playwright.sync_api import sync_playwright
    if _browser is None:
        pw = sync_playwright().start(); _browser = pw.chromium.launch()
    pg = _browser.new_page(user_agent=UA["User-Agent"])
    try:
        pg.goto(url, wait_until="domcontentloaded", timeout=60000)
        pg.wait_for_timeout(6000)
        return pg.content()
    finally:
        pg.close()


def is_pitcher_only(pos):
    return bool(pos) and pos in ("RHP", "LHP", "P")


DEBUG = False


def run(upload=False):
    global DEBUG
    DEBUG = not upload
    s3 = r2()
    idx = get_json(s3, "hitters/index.json.gz")
    teams = list(idx["teams"])
    print(f"reading {len(teams)} hitter files to index names…")
    from concurrent.futures import ThreadPoolExecutor
    names = defaultdict(list)
    def load(t):
        d = get_json(s3, f"hitters/{t}.json.gz", missing_ok=True) or {}
        agg = {}
        for r in d.get("rows", []):
            k = key(r["b"]); a = agg.setdefault((k, r.get("bi")), {"b": r["b"], "bi": r.get("bi"), "bs": r.get("bs"), "n": 0, "last": r["d"]})
            a["n"] += 1; a["last"] = max(a["last"], r["d"])
        return t, agg
    with ThreadPoolExecutor(24) as ex:
        for t, agg in ex.map(load, teams):
            for (k, _), a in agg.items(): names[k].append({**a, "team": t})
    by_team = defaultdict(list)
    for k, cs in names.items():
        for c in cs: by_team[c["team"]].append(c)
    out_idx = {}
    for code, url in ROSTERS.items():
        players, status, used = [], None, url
        for u in (url, url + "?view=2", url + "/print", url.replace("/roster", "/roster?print=true")):
            try:
                r = requests.get(u, headers=UA, timeout=30)
                ps = parse(r.text, u) if r.ok else []
                status = r.status_code
            except Exception as e:
                ps, status = [], type(e).__name__
            if len(ps) >= 15:
                players, used = ps, u; break
        season = "2027"
        if len(players) < 15:
            for u in (url + "/2026", url + "/2026?view=2"):
                try:
                    r = requests.get(u, headers=UA, timeout=30); ps = parse(r.text, u) if r.ok else []
                except Exception:
                    ps = []
                if len(ps) >= 15:
                    players, used, season, status = ps, u, "2026", r.status_code; break
        if len(players) < 15:
            try:
                html = rendered(url)
                ps = parse(html, url)
                if len(ps) > len(players): players, used, status = ps, url + " (rendered)", 200
            except Exception as e:
                print(f"   render failed: {type(e).__name__}: {str(e)[:120]}")
        own = matched = transfers = 0
        for p in players:
            cands = names.get(key(p["name"]), []) or fuzzy(p["name"], code, by_team)
            here = [c for c in cands if c["team"] == code]
            bats = (p.get("bt") or "")[:1] or None
            def side_ok(c): return not bats or not c.get("bs") or bats == "S" or c["bs"] == "S" or c["bs"] == bats
            if here:
                pick = max(here, key=lambda c: (c["last"], c["n"]))
            else:
                other = [c for c in cands if side_ok(c) and c["last"] >= "2025-06-01"]
                pick = max(other, key=lambda c: (c["last"], c["n"])) if len({c["team"] for c in other}) == 1 else None
                if len({c["team"] for c in other}) > 1: p["ambiguous"] = sorted({c["team"] for c in other})
            if pick:
                p["data"] = {"team": pick["team"], "bi": pick["bi"], "trackman": pick["b"], "n": pick["n"], "last": pick["last"]}
                p["transfer"] = pick["team"] != code
                matched += 1; transfers += p["transfer"]; own += not p["transfer"]
        hitters = [p for p in players if not is_pitcher_only(p.get("pos"))]
        print(f"{code:8s} {season} HTTP {status} · {len(players)} players ({len(hitters)} not pitcher-only) · matched {matched} ({own} own team, {transfers} transfers)"
              + ("" if players else f" · {url}"))
        if DEBUG:
            if players:
                print("   parsed:", [(p["name"], p.get("pos"), p.get("bt"), p.get("cls")) for p in players[:12]])
                print("   unmatched non-pitchers:", [p["name"] for p in hitters if "data" not in p][:12])
                own_names = sorted({c["b"] for k2, cs in names.items() for c in cs if c["team"] == code and c["last"] >= "2026-01-01"})
                print("   trackman 2026 hitters on this team:", own_names[:25])
            else:
                html = r.text if 'r' in dir() and hasattr(r, "text") else ""
                hs = [a["href"] for a in BeautifulSoup(html, "html.parser").find_all("a", href=True) if "/roster/" in a["href"]][:8]
                print("   sample roster hrefs:", hs)
                print("   len", len(html), "nuxt", "__NUXT" in html, "sidearm", "sidearm" in html.lower(), "roster links", len(re.findall(r"/sports/baseball/roster/", html)),
                      "json-ld", html.count("application/ld+json"), "title", (re.search(r"<title>(.*?)</title>", html, re.S) or [None, ""])[1][:80])
        if players:
            out_idx[code] = {"url": used, "n": len(players), "matched": matched, "season": season}
            if upload: put_json(s3, f"rosters/{code}.json.gz", {"team": code, "url": used, "season": season, "players": players})
    if upload:
        import datetime as dt
        put_json(s3, "rosters/index.json.gz", {"generated": dt.datetime.utcnow().strftime("%Y-%m-%d"), "teams": out_idx})
        print(f"wrote {len(out_idx)} rosters")
    else:
        print("DRY RUN: nothing written.")


def peek(url="https://wvusports.com/sports/baseball/roster"):
    """Diagnostics: how a roster page carries headshots (img tags, JSON blobs) so parse() can read them."""
    r = requests.get(url, headers=UA, timeout=30)
    html = r.text
    print("HTTP", r.status_code, "len", len(html))
    soup = BeautifulSoup(html, "html.parser")
    imgs = soup.find_all("img")
    print("img tags:", len(imgs))
    for im in imgs[:40]:
        print("  IMG", {k: (v if isinstance(v, str) else " ".join(v))[:160] for k, v in im.attrs.items() if k in ("src", "data-src", "srcset", "data-srcset", "alt", "class")})
    a = next((a for a in soup.find_all("a", href=True) if PLAYER.search(a["href"])), None)
    if a:
        box = a
        for _ in range(6):
            if box.parent is None: break
            box = box.parent
            if box.find("img"): break
        print("FIRST CARD HTML:\n", str(box)[:3000])
    ps = parse(html, url)
    print("PARSED", len(ps), "with photo", sum(1 for p in ps if p.get("photo")), "num", sum(1 for p in ps if p.get("num")),
          "ht", sum(1 for p in ps if p.get("ht")), "home", sum(1 for p in ps if p.get("home")), "prev", sum(1 for p in ps if p.get("prev")))
    for p in ps[:4]: print("  ", p)
    if a:
        card = a
        for _ in range(10):
            if card.parent is None: break
            card = card.parent
            if len({x["href"] for x in card.find_all("a", href=True) if PLAYER.search(x["href"])}) > 2: break
        print("TEST-IDS:", sorted({e.get("data-test-id") for e in card.find_all(attrs={"data-test-id": True})})[:60])
        print("CARD TEXT:", " ".join(card.get_text(" ", strip=True).split())[:600])
    for pat in (r'"image"\s*:\s*\{[^}]{0,300}\}', r'headshot[^"]{0,40}"\s*:\s*"[^"]{0,200}"', r'https?://[^"\s]+?\.(?:jpg|jpeg|png|webp)[^"\s]{0,60}'):
        hits = re.findall(pat, html)
        print("PATTERN", pat[:30], len(hits), hits[:5])
    for m in re.finditer(r'<script[^>]*>(.{0,200})', html):
        if "roster" in m.group(1).lower() or "player" in m.group(1).lower(): print("SCRIPT", m.group(1)[:200])
