"""Trackman FTP sync.

explore: connect and print the folder layout (names and counts only).
peek:    walk all of /v3, summarise the game files, and open a few sample files to print their columns
         and team / league / pitch-type values.
dry:     the full sync (pipeline/sync.py) without uploading: prints what would change.
sync:    the full sync, uploading to R2.
reference: rebuild only the P4 / Big 12 reference from what's in R2 and upload it (reference-dry: print only).
compare: build WVU rows from the WVU-park files and compare them field by field with what's live.
Never prints player names, the host, user or password.
"""
import ftplib, io, os, re, sys

HOST, USER, PASS = os.environ.get("TM_FTP_HOST", ""), os.environ.get("TM_FTP_USER", ""), os.environ.get("TM_FTP_PASS", "")
PROTO = (os.environ.get("TM_FTP_PROTOCOL") or "auto").lower()
MODE = os.environ.get("MODE", "explore")
for v in (HOST, USER, PASS):
    if v: print(f"::add-mask::{v}")
if not (HOST and USER and PASS):
    sys.exit("Missing secrets: add TM_FTP_HOST, TM_FTP_USER and TM_FTP_PASS under Settings > Secrets and variables > Actions.")


class FTP:
    """Same three calls over FTPS, FTP or SFTP."""
    def __init__(self, quiet=False):
        self.kind, self.c = None, None
        errors = []
        order = [PROTO] if PROTO in ("sftp", "ftps", "ftp") else ["sftp", "ftps", "ftp"]
        for kind in order:
            try:
                if kind == "sftp":
                    import paramiko
                    t = paramiko.Transport((HOST, 22)); t.banner_timeout = 20
                    t.connect(username=USER, password=PASS)
                    self.c = paramiko.SFTPClient.from_transport(t)
                elif kind == "ftps":
                    c = ftplib.FTP_TLS(HOST, timeout=30); c.login(USER, PASS); c.prot_p(); self.c = c
                else:
                    c = ftplib.FTP(HOST, timeout=30); c.login(USER, PASS); self.c = c
                self.kind = kind
                if not quiet: print(f"connected over {kind.upper()}")
                return
            except Exception as e:
                errors.append(f"{kind}: {type(e).__name__}")
        sys.exit("Could not connect (" + "; ".join(errors) + "). Check the secrets, or set TM_FTP_PROTOCOL to sftp, ftps or ftp.")

    def ls_attr(self, path):
        """[(name, is_dir, size, mtime)] for one folder (SFTP only; that's what this server uses)."""
        import stat
        return [(a.filename, stat.S_ISDIR(a.st_mode), a.st_size, a.st_mtime) for a in self.c.listdir_attr(path)]

    def read(self, path) -> bytes:
        if self.kind == "sftp":
            with self.c.open(path, "rb") as fh: return fh.read()
        buf = io.BytesIO(); self.c.retrbinary(f"RETR {path}", buf.write); return buf.getvalue()

    def ls(self, path):
        """[(name, is_dir)] for one folder."""
        if self.kind == "sftp":
            import stat
            return [(a.filename, stat.S_ISDIR(a.st_mode)) for a in self.c.listdir_attr(path)]
        out = []
        try:
            for name, facts in self.c.mlsd(path):
                if name not in (".", ".."): out.append((name, facts.get("type") == "dir"))
            return out
        except ftplib.error_perm:
            names = [n.rsplit("/", 1)[-1] for n in self.c.nlst(path)]
            for n in names:
                p = f"{path.rstrip('/')}/{n}"
                try: self.c.cwd(p); self.c.cwd("/"); out.append((n, True))
                except ftplib.error_perm: out.append((n, False))
            return out


def explore(f: FTP, path="/", depth=0, max_depth=5):
    """Print a compact tree: up to 6 folders per level, plus counts and sample file names."""
    try:
        items = sorted(f.ls(path))
    except Exception as e:
        print("  " * depth + f"(can't list: {type(e).__name__})"); return
    dirs = [n for n, d in items if d]; files = [n for n, d in items if not d]
    exts = {}
    for n in files: exts[n.rsplit(".", 1)[-1].lower() if "." in n else "(none)"] = exts.get(n.rsplit(".", 1)[-1].lower() if "." in n else "(none)", 0) + 1
    print("  " * depth + f"{path}  [{len(dirs)} folders, {len(files)} files {exts if files else ''}]")
    for n in files[:3]: print("  " * (depth + 1) + f"- {n}")
    if depth >= max_depth: return
    # Show the first two and last four folders at each level (latest dates usually sort last).
    shown = dirs if len(dirs) <= 6 else dirs[:2] + dirs[-4:]
    if len(dirs) > 6: print("  " * (depth + 1) + f"... ({len(dirs) - 6} more folders, e.g. {dirs[2]} … {dirs[-5]})")
    for n in shown: explore(f, f"{path.rstrip('/')}/{n}", depth + 1, max_depth)


# ---------- peek ----------
SKIP = re.compile(r"_(playerpositioning|battracking|playertracking|playevents)", re.I)
WVU_NAME = re.compile(r"monogalia|westvirginia|west ?virginia|wvu|morgantown|mylan", re.I)
NAME_COLS = {"Pitcher", "Batter", "Catcher", "PitcherId", "BatterId", "CatcherId"}  # never printed


def walk_v3(f: FTP):
    """Every file under /v3/YYYY/MM/DD/CSV: (path, name, size, mtime)."""
    out = []
    for y, yd, *_ in f.ls_attr("/v3"):
        if not (yd and y.isdigit()): continue
        for m, md, *_ in f.ls_attr(f"/v3/{y}"):
            if not md: continue
            for d, dd, *_ in f.ls_attr(f"/v3/{y}/{m}"):
                if not dd: continue
                base = f"/v3/{y}/{m}/{d}/CSV"
                try: items = f.ls_attr(base)
                except Exception: continue
                out += [(f"{base}/{n}", n, sz, mt) for n, isdir, sz, mt in items if not isdir]
    return out


def stem(name):
    """'20260109-WestVirginia-Private-1_unverified.csv' -> 'WestVirginia-Private'."""
    m = re.match(r"\d{8}-(.+?)-\d+(_.*)?\.csv$", name)
    return m.group(1) if m else name


def describe(f: FTP, path, label):
    import pandas as pd
    raw = f.read(path)
    df = pd.read_csv(io.BytesIO(raw), low_memory=False)
    print(f"\n===== {label}: {path.rsplit('/', 1)[-1]}  ({len(raw)/1e6:.2f} MB, {len(df)} rows, {df.shape[1]} cols)")
    print("columns:", ", ".join(c for c in df.columns))
    for c in ["PitcherTeam", "BatterTeam", "HomeTeam", "AwayTeam", "League", "Level", "Stadium",
              "TaggedPitchType", "AutoPitchType", "PitchCall", "PlayResult", "KorBB", "TaggedHitType"]:
        if c in df.columns:
            vc = df[c].astype(str).value_counts(dropna=False).head(12)
            print(f"  {c}: " + ", ".join(f"{k}={v}" for k, v in vc.items()))
    for c in ["PitchUID", "UTCDateTime", "Date", "Time", "x0", "pfxx", "ax0", "RelSpeed", "SpinRate", "ExitSpeed"]:
        if c in df.columns:
            print(f"  {c}: {df[c].notna().mean():.0%} filled, e.g. {df[c].dropna().astype(str).iloc[0] if df[c].notna().any() else '-'}")
        else:
            print(f"  {c}: MISSING")
    if "PitchUID" in df.columns:
        print(f"  PitchUID unique: {df['PitchUID'].nunique()} of {len(df)}")
    return df


def peek(f: FTP):
    files = walk_v3(f)
    csvs = [x for x in files if x[1].lower().endswith(".csv") and not SKIP.search(x[1])]
    print(f"/v3: {len(files)} files, {len(csvs)} pitch CSVs (positioning/tracking files excluded)")
    print(f"total pitch-CSV size: {sum(x[2] for x in csvs)/1e9:.2f} GB")
    by_year = {}
    for p, n, sz, mt in csvs:
        gy = n[:4]; v = "unverified" if "_unverified" in n else "verified"
        by_year.setdefault(gy, {"verified": 0, "unverified": 0}); by_year[gy][v] += 1
    print("pitch CSVs by game year (from the file name):", {k: by_year[k] for k in sorted(by_year)})

    wvu = [x for x in csvs if WVU_NAME.search(x[1])]
    stems = {}
    for p, n, sz, mt in wvu: stems[(n[:4], stem(n))] = stems.get((n[:4], stem(n)), 0) + 1
    print("\nWVU-park file names (game year, stadium part of name): count")
    for k in sorted(stems): print(f"  {k[0]}  {k[1]}: {stems[k]}")

    # Games with both a verified and an unverified copy: how often, and does the verified one come later?
    names = {}
    for p, n, sz, mt in csvs: names.setdefault(n.replace("_unverified", ""), []).append((p, n, sz, mt))
    both = [v for v in names.values() if len({("_unverified" in n) for _, n, _, _ in v}) == 2]
    only_unv = sum(1 for v in names.values() if all("_unverified" in n for _, n, _, _ in v))
    print(f"\ngames with both copies: {len(both)}; only unverified: {only_unv}; same name delivered more than once: "
          f"{sum(1 for v in names.values() if len([1 for _, n, _, _ in v if '_unverified' not in n]) > 1)}")

    # Sample files: newest WVU scrimmage, newest WVU-park spring game, one D1 game from the Feb 2026 batch,
    # and one verified/unverified pair.
    newest = lambda xs: max(xs, key=lambda x: x[1]) if xs else None
    picks = [
        ("WVU fall scrimmage", newest([x for x in wvu if "Private" in x[1]])),
        ("WVU-park spring game", newest([x for x in wvu if "Private" not in x[1] and "BP" not in x[1] and x[1][4:6] in ("02", "03", "04", "05", "06")])),
        ("D1 game (Feb 2026 batch)", next((x for x in csvs if x[0].startswith("/v3/2026/02/27/") and not WVU_NAME.search(x[1]) and "_unverified" not in x[1] and "Private" not in x[1]), None)),
    ]
    pair = next((v for v in both if v[0][1][:4] == "2026"), both[0] if both else None)
    for label, x in picks:
        if x: describe(f, x[0], label)
        else: print(f"\n===== {label}: none found")
    if pair:
        ver = next(x for x in pair if "_unverified" not in x[1]); unv = next(x for x in pair if "_unverified" in x[1])
        a = describe(f, ver[0], "pair, verified"); b = describe(f, unv[0], "pair, unverified")
        print(f"\npair: verified {len(a)} rows vs unverified {len(b)} rows; columns only in one: "
              f"{sorted(set(a.columns) ^ set(b.columns))}")
        if "PitchUID" in a.columns and "PitchUID" in b.columns:
            m = a.merge(b, on="PitchUID", suffixes=("_v", "_u"))
            diff = [c for c in a.columns if c in b.columns and c != "PitchUID" and c not in NAME_COLS
                    and (m[f"{c}_v"].astype(str) != m[f"{c}_u"].astype(str)).mean() > 0.01]
            print(f"  {len(m)} pitches in both; columns that differ on >1% of them: {diff}")


# ---------- dry run ----------
def pick_files(csvs, since="20250101"):
    """WVU-park game/scrimmage/BP files from `since` on: one per game, verified copy if it exists, newest delivery."""
    best = {}
    for p, n, sz, mt in csvs:
        if not WVU_NAME.search(n) or n[:8] < since: continue
        key = n.replace("_unverified", "")
        rank = (0 if "_unverified" in n else 1, p)            # verified beats unverified, then latest folder
        if key not in best or rank > best[key][0]: best[key] = (rank, p, n)
    return [(p, n) for _, p, n in best.values()]


def kind(n):
    return "BP" if "-BP-" in n else ("Private" if "-Private-" in n else "game")


def r2_client():
    k, sec = os.environ.get("R2_KEY", "").strip(), os.environ.get("R2_SECRET", "").strip()
    if not (k and sec): return None
    for v in (k, sec): print(f"::add-mask::{v}")
    import boto3
    from botocore.config import Config
    return boto3.client("s3", endpoint_url="https://7e54275932eb85e9ef346c9e2d731750.r2.cloudflarestorage.com",
                        aws_access_key_id=k, aws_secret_access_key=sec, region_name="auto", config=Config(retries={"max_attempts": 8}))


def r2_json(s3, key):
    import gzip, json
    body = s3.get_object(Bucket="tunneling-data", Key=key)["Body"].read()
    try: body = gzip.decompress(body)
    except OSError: pass
    return json.loads(body)


def WVU_ID(name):
    return "WES_MOU__" + re.sub(r"[^a-z0-9]+", "-", re.sub(r"\s+", " ", str(name).strip()).lower()).strip("-")


def dry(f: FTP):
    import pandas as pd
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import rows as R

    files = walk_v3(f)
    csvs = [x for x in files if x[1].lower().endswith(".csv") and not SKIP.search(x[1])]
    picked = pick_files(csvs)
    kinds = {}
    for _, n in picked: kinds[kind(n)] = kinds.get(kind(n), 0) + 1
    print(f"WVU-park files since 2025 (one per game, verified preferred): {len(picked)} {kinds}; "
          f"unverified-only: {sum(1 for _, n in picked if '_unverified' in n)}")

    frames, empty, bad = [], 0, []
    for p, n in sorted(picked, key=lambda x: x[1]):
        try:
            df = pd.read_csv(io.BytesIO(f.read(p)), low_memory=False)
        except Exception as e:
            bad.append((n, type(e).__name__)); continue
        if df.empty: empty += 1; continue
        df["_kind"] = kind(n); df["_file"] = n
        frames.append(df)
    raw = pd.concat(frames, ignore_index=True)
    print(f"read {len(frames)} files, {len(raw)} rows; empty files: {empty}; unreadable: {bad[:5]}")
    missing = [c for c in R.TRAJ + ["Top/Bottom", "TaggedPitchType", "UTCDateTime", "PlayResult", "KorBB", "ExitSpeed"] if c not in raw.columns]
    print("needed columns missing:", missing or "none")
    if missing: sys.exit("Stopping: the files don't have every column the app needs.")
    print("PitcherTeam values (top):", raw.PitcherTeam.astype(str).value_counts().head(6).to_dict())

    # Which team codes are WVU? Break the WVU-looking codes down by season, file kind and park, and check
    # whether the same pitchers (by name, never printed) also show up under WES_MOU.
    d = pd.to_datetime(raw.Date, errors="coerce")
    raw["_season"] = (d.dt.month >= 8).map({True: "Fall ", False: ""}) + d.dt.year.astype("Int64").astype(str)
    nk = raw.Pitcher.astype(str).str.strip().str.replace(r"\s+", " ", regex=True).str.lower()
    wes = set(nk[raw.PitcherTeam == "WES_MOU"])
    col = lambda c: raw[c].astype(str) if c in raw.columns else pd.Series("-", index=raw.index)
    codes = [c for c in raw.PitcherTeam.astype(str).unique() if re.search(r"WES_|WVN|WVU|West Virginia", c)]
    print("\nWVU-looking team codes:", codes)
    for c in codes:
        m = raw.PitcherTeam.astype(str) == c
        names = set(nk[m])
        print(f"  {c}: {m.sum()} pitches, {len(names)} pitchers, {len(names & wes)} of them also pitch as WES_MOU")
        print(f"    by season/kind: {raw[m].groupby(['_season', '_kind']).size().to_dict()}")
        print(f"    HomeTeam: {col("HomeTeam")[m].value_counts().head(4).to_dict()} | AwayTeam: {col("AwayTeam")[m].value_counts().head(4).to_dict()}")
        print(f"    BatterTeam: {col("BatterTeam")[m].value_counts().head(4).to_dict()} | Stadium: {col("Stadium")[m].value_counts().head(3).to_dict()} | League: {col("League")[m].value_counts().head(3).to_dict()}")

    # Same verified/unverified game: how do the date/time fields differ? (video sync uses UTCDateTime)
    pair = next(((p, n) for p, n in picked if "_unverified" not in n and any(x[1] == n.replace(".csv", "_unverified.csv") for x in csvs)), None)
    if pair:
        unv = next(x for x in csvs if x[1] == pair[1].replace(".csv", "_unverified.csv"))
        a = pd.read_csv(io.BytesIO(f.read(pair[0])), low_memory=False); b = pd.read_csv(io.BytesIO(f.read(unv[0])), low_memory=False)
        m = a.merge(b, on="PitchUID", suffixes=("_v", "_u"))
        print(f"\nverified vs unverified ({kind(pair[1])}, {len(m)} shared pitches):")
        for c in ["UTCDateTime", "Date", "Time", "PitcherThrows", "PitchCall"]:
            d = m[m[f"{c}_v"].astype(str) != m[f"{c}_u"].astype(str)]
            ex = f" e.g. verified {d[f'{c}_v'].iloc[0]!r} vs unverified {d[f'{c}_u'].iloc[0]!r}" if len(d) else ""
            print(f"  {c}: {len(d)} differ{ex}")

    wv = R.prep_wvu(raw[raw._kind != "BP"])
    unmapped = wv[wv.type.isna()].TaggedPitchType.astype(str).value_counts().to_dict()
    built = R.finish(R.match_away_types(wv))
    print(f"\nbuilt {len(built)} WVU pitches from {built.id.nunique()} pitchers (BP files left out)")
    print("  by season:", built.seasonLabel.value_counts().sort_index().to_dict())
    print("  by type:", built.type.value_counts().to_dict())
    print("  tags not mapped to a type (dropped):", unmapped)
    print(f"  dropped for missing trajectory/location: {len(wv) - len(built) - sum(unmapped.values())} (approx)")

    s3 = r2_client()
    if not s3:
        print("\nR2_KEY / R2_SECRET not set: skipping the comparison with the live data."); return
    try:
        idx = r2_json(s3, "index.json.gz")
    except Exception as e:
        code = getattr(e, "response", {}).get("Error", {}).get("Code", type(e).__name__)
        sys.exit(f"\nR2 refused the keys ({code}). SignatureDoesNotMatch = R2_SECRET is wrong; InvalidAccessKeyId = R2_KEY is wrong. "
                 "Re-paste the values from Colab into the GitHub secrets.")
    live = [p for p in idx["pitchers"] if p.get("team") == R.WVU]
    ids_live, ids_built = {p["id"] for p in live}, set(built.id)
    print(f"\nlive app: {len(live)} WVU pitchers, data through {idx.get('dataThrough')}")
    print(f"  pitcher ids: {len(ids_live & ids_built)} match, {len(ids_built - ids_live)} only in FTP files, {len(ids_live - ids_built)} only in app")

    # Which kind of file each live pitch came from (by PitchUID), and how well rebuilt rows agree with live rows.
    src = dict(zip(raw.PitchUID.astype(str), raw._kind))
    new_rows = {r["id"]: r for pid, g in built.groupby("id") for r in R.rows(g)}
    from collections import Counter
    origin, agree, seen = Counter(), Counter(), set()
    fields = ["type", "utc", "call", "velo", "side", "height", "season", "home", "result", "ev", "count", "opponent"]
    live_by_season = Counter()
    # Mismatch details (no player names: names are shown only as their letter pattern, e.g. "Aa, Aa").
    bname = dict(zip(built.PitchUID.astype(str), built.Pitcher))
    shape = lambda nm: re.sub(r"a+", "a", re.sub(r"A+", "A", re.sub(r"[a-z]", "a", re.sub(r"[A-Z]", "A", str(nm)))))
    flip = lambda nm: (lambda parts: f"{parts[-1]}, {' '.join(parts[:-1])}")(str(nm).split()) if " " in str(nm) else str(nm)
    name_pat, id_map, opp, typ, utc_ex, loc = Counter(), {}, Counter(), Counter(), [], []
    for p in live:
        doc = r2_json(s3, f"pitchers/{p['id']}.json.gz")
        for r in doc["pitches"]:
            b = new_rows.get(r["id"])
            if b:
                bn = bname[str(r["id"])]
                id_map.setdefault(p["id"], set()).add(WVU_ID(bn))
                name_pat[(shape(doc.get("name", "")), shape(bn), "same slug" if WVU_ID(doc.get("name", "")) == WVU_ID(bn) else
                          ("same once first/last order is swapped" if WVU_ID(doc.get("name", "")) in (WVU_ID(flip(bn)), WVU_ID(flip(flip(bn)))) or WVU_ID(flip(doc.get("name", ""))) == WVU_ID(bn) else "different"))] += 1
                if r.get("opponent") != b.get("opponent"): opp[(r.get("opponent"), b.get("opponent"))] += 1
                if r.get("type") != b.get("type"): typ[(r.get("type"), b.get("type"))] += 1
                if r.get("utc") != b.get("utc") and len(utc_ex) < 6: utc_ex.append((r.get("utc"), b.get("utc"), r.get("home"), r.get("season")))
                loc.append((r["side"], b["side"], r["height"], b["height"]))
            live_by_season[r["season"]] += 1
            origin[(r["season"], src.get(str(r["id"]), "not in WVU-park files (away)"))] += 1
            b = new_rows.get(r["id"])
            if not b: continue
            seen.add(r["id"]); agree["_n"] += 1
            for k in fields:
                if r.get(k) == b.get(k): agree[k] += 1
            if all(abs((r["coeffs"].get(k) or 0) - (b["coeffs"].get(k) or 0)) < 1e-4 for k in b["coeffs"]): agree["coeffs"] += 1
    print("  live WVU pitches by season:", dict(sorted(live_by_season.items())))
    print("  where they came from:")
    for (season, k), v in sorted(origin.items()): print(f"    {season:10s} {k}: {v}")
    n = agree.pop("_n", 0)
    print(f"  {n} live pitches rebuilt from FTP files; fields that match:", {k: f"{v / n:.1%}" for k, v in agree.items()} if n else "-")
    print("\n  name patterns (live app, FTP, does the id match?):")
    for k, v in name_pat.most_common(8): print(f"    {k}: {v} pitches")
    print(f"  live pitchers whose pitches map to exactly one FTP pitcher: {sum(1 for v in id_map.values() if len(v) == 1)} of {len(id_map)}")
    print("  opponent (live, FTP), top:", opp.most_common(10))
    print("  type (live, FTP), top:", typ.most_common(8))
    print("  utc examples (live, FTP, home, season):", utc_ex)
    if loc:
        import numpy as np
        L = np.array(loc, dtype=float)
        for j, nm in [(0, "side"), (2, "height")]:
            a, b = L[:, j], L[:, j + 1]
            print(f"  {nm}: corr {np.corrcoef(a, b)[0, 1]:.4f}, median live-FTP {np.median(a - b):+.4f} ft, "
                  f"median |live-FTP| {np.median(np.abs(a - b)):.4f}, live == -FTP: {np.mean(np.abs(a + b) < 0.002):.1%}, "
                  f"slope {np.polyfit(b, a, 1)[0]:.4f}")
        print("  location examples (live side, FTP side, live height, FTP height):", [tuple(round(x, 3) for x in t) for t in loc[:6]])
    new = built[~built.PitchUID.astype(str).isin(seen)]
    print(f"  pitches in FTP files but not in the app (would be added): {len(new)} by season {new.seasonLabel.value_counts().sort_index().to_dict()}")


def spincols(f: FTP):
    """Which spin / axis / tilt / efficiency columns the files carry, as GitHub annotations (readable through the API)."""
    import pandas as pd
    files = walk_v3(f)
    csvs = [x for x in files if x[1].lower().endswith(".csv") and not SKIP.search(x[1])]
    wvu = sorted([x for x in csvs if WVU_NAME.search(x[1])], key=lambda x: x[1])
    d1 = sorted([x for x in csvs if not WVU_NAME.search(x[1]) and x[1].startswith("2026")], key=lambda x: x[1])
    pat = re.compile(r"spin|axis|tilt|gyro|eff|bauer", re.I)
    for label, x in (("WVU newest", wvu[-1] if wvu else None), ("D1 2026", d1[len(d1) // 2] if d1 else None)):
        if not x: continue
        df = pd.read_csv(io.BytesIO(f.read(x[0])), low_memory=False)
        cols = [c for c in df.columns if pat.search(c) and c not in NAME_COLS]
        parts = []
        for c in cols:
            v = pd.to_numeric(df[c], errors="coerce")
            parts.append(f"{c} {v.notna().mean():.0%} [{v.min():.1f}..{v.max():.1f}]" if v.notna().any() else f"{c} 0%")
        print(f"::notice title=spin columns {label} ({x[1][:8]})::" + " | ".join(parts))


def spincheck(f: FTP):
    """Tilt and efficiency computed from the trajectory fit (same math as src/lib/spin.ts) vs Trackman's SpinAxis."""
    import pandas as pd, numpy as np
    files = walk_v3(f)
    csvs = sorted([x for x in files if x[1].lower().endswith(".csv") and not SKIP.search(x[1]) and WVU_NAME.search(x[1])], key=lambda x: x[1])
    df = pd.concat([pd.read_csv(io.BytesIO(f.read(x[0])), low_memory=False) for x in csvs[-4:]], ignore_index=True)
    T = lambda k: pd.to_numeric(df[f"PitchTrajectory{k}"], errors="coerce").to_numpy()
    Xc0, Xc1, Xc2, Yc1, Yc2, Zc1, Zc2 = (T(k) for k in ("Xc0", "Xc1", "Xc2", "Yc1", "Yc2", "Zc1", "Zc2"))
    d = 17 / 12
    disc = Xc1 ** 2 - 4 * Xc2 * (Xc0 - d)
    r = np.sqrt(np.where(disc > 0, disc, np.nan))
    t1, t2 = (-Xc1 - r) / (2 * Xc2), (-Xc1 + r) / (2 * Xc2)
    tp = np.where((np.minimum(t1, t2) >= 0), np.minimum(t1, t2), np.maximum(t1, t2))
    tm = tp / 2
    v = np.stack([Xc1 + 2 * Xc2 * tm, Yc1 + 2 * Yc2 * tm, Zc1 + 2 * Zc2 * tm])
    a = np.stack([2 * Xc2, 2 * Yc2 + 32.174, 2 * Zc2])
    vv = np.sqrt((v ** 2).sum(0)); along = (a * v).sum(0) / vv ** 2
    m = a - along * v
    tilt = np.arctan2(-m[2], m[1])
    axis = (180 + np.degrees(tilt)) % 360
    tm_axis = pd.to_numeric(df["SpinAxis"], errors="coerce").to_numpy()
    diff = (axis - tm_axis + 180) % 360 - 180
    ok = ~np.isnan(diff)
    K = 0.5 * 0.0745 * np.pi * 0.1210 ** 2 / 0.3203          # standard air (src/lib/spin.ts STANDARD_AIR)
    cl = np.sqrt((m ** 2).sum(0)) / (K * vv ** 2)
    wT = np.where(cl < 0.336, vv / (0.1210 * 6.041) * np.log(0.336 / np.clip(0.336 - cl, 1e-9, None)), np.inf)
    rpmT = wT * 60 / (2 * np.pi)
    eff = np.clip(rpmT / pd.to_numeric(df["SpinRate"], errors="coerce").to_numpy(), 0, 1)
    print(f"::notice title=spincheck tilt vs Trackman SpinAxis (n={ok.sum()})::median abs diff {np.nanmedian(np.abs(diff)):.1f} deg, 90th pct {np.nanpercentile(np.abs(diff), 90):.1f}, 99th {np.nanpercentile(np.abs(diff), 99):.1f}; mean signed {np.nanmean(diff):.1f}")
    pt = df.get("TaggedPitchType", pd.Series(["?"] * len(df))).astype(str)
    parts = []
    for t in pt.value_counts().index[:8]:
        sel = (pt == t).to_numpy() & ~np.isnan(eff)
        if sel.sum() >= 10:
            parts.append(f"{t} n={sel.sum()} eff med {np.nanmedian(eff[sel]):.0%} (capped at 100%: {np.mean(eff[sel] >= 0.999):.0%}) [p10 {np.nanpercentile(eff[sel], 10):.0%}, p90 {np.nanpercentile(eff[sel], 90):.0%}] axis med {np.nanmedian(axis[sel]):.0f} vs TM {np.nanmedian(tm_axis[sel]):.0f}")
    print("::notice title=spincheck efficiency by pitch type::" + " | ".join(parts))


if MODE == "tunnelstudy":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import spin_study
    spin_study.run_tunnel(); sys.exit(0)

if MODE == "spinstudy":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import spin_study
    spin_study.run(); sys.exit(0)

if MODE in ("spintest", "spintest-plate"):
    os.environ["HOLD_PLATE"] = "1" if MODE == "spintest-plate" else "0"
    sys.path.insert(0, os.path.dirname(__file__)); import sync
    sync.spin_test(); sys.exit(0)

if MODE in ("climate", "climate-dry"):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import park_climate
    park_climate.run(upload=(MODE == "climate"))
    sys.exit(0)

if MODE in ("calls", "calls-dry"):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import calls_match
    calls_match.run(upload=(MODE == "calls"))
    sys.exit(0)

if MODE == "datefind":
    import pandas as pd
    f = FTP(quiet=True)
    days = os.environ.get("DAYS", "2026/09/24,2026/09/25,2026/09/26,2026/09/27,2026/09/28").split(",")
    for day in days:
        base = f"/v3/{day}/CSV"
        try: items = f.ls_attr(base)
        except Exception as e:
            print(f"{day}: no folder ({e})"); continue
        csvs = [(n, sz) for n, isdir, sz, mt in items if not isdir and n.lower().endswith(".csv") and not SKIP.search(n)]
        print(f"{day}: {len(csvs)} pitch CSVs")
        for n, sz in csvs:
            try:
                df = pd.read_csv(io.BytesIO(f.read(f"{base}/{n}")), low_memory=False, usecols=lambda c: c in ("PitcherTeam", "BatterTeam", "Stadium", "Date"))
            except Exception as e:
                print(f"   {n}: unreadable ({e})"); continue
            wv = df["PitcherTeam"].astype(str).str.contains("WES_|West Virginia", regex=True).sum() if "PitcherTeam" in df else -1
            st = df["Stadium"].astype(str).iloc[0] if "Stadium" in df and len(df) else "-"
            dt = df["Date"].astype(str).iloc[0] if "Date" in df and len(df) else "-"
            if wv or WVU_NAME.search(n):
                print(f"   {n}: {len(df)} rows, WVU-pitcher rows {wv}, stadium {st}, date {dt}")
    sys.exit(0)

if MODE in ("awrestate", "awrestate-dry"):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import awre_state
    awre_state.run(upload=(MODE == "awrestate")); sys.exit(0)

if MODE in ("paceref", "paceref-dry"):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import pace_ref
    pace_ref.run(lambda quiet=False: FTP(quiet), upload=(MODE == "paceref")); sys.exit(0)

if MODE in ("carrycheck", "carrycheck-dry"):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import carry_check
    carry_check.run(upload=(MODE == "carrycheck")); sys.exit(0)

if MODE == "boxcheck":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import box_check
    box_check.run(); sys.exit(0)

if MODE == "parktiles":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import park_tiles
    park_tiles.run(); sys.exit(0)

if MODE == "parkgeo":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import park_geo
    park_geo.run(); sys.exit(0)

if MODE in ("statspeek", "official", "official-dry"):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import official_stats
    if MODE == "statspeek": official_stats.peek()
    else: official_stats.run(upload=(MODE == "official"))
    sys.exit(0)

if MODE == "wxpeek":
    import urllib.request, datetime as _dt
    for t, pk in [((_dt.datetime.utcnow() + _dt.timedelta(days=2)).strftime("%Y-%m-%dT22:00:00Z"), "westvirginia"), ("2026-04-11T19:00:00Z", "danlawfield"), ("2026-05-08T23:00:00Z", "kansasuniversity")]:
        u = f"https://expand-wvu-tunneling.cdc00053.workers.dev/api/weather?t={t}&park={pk}"
        try: print(t, pk, urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "diag"}), timeout=60).read().decode()[:900])
        except Exception as e: print(t, pk, "ERR", e, getattr(e, "read", lambda: b"")()[:300])
    sys.exit(0)

if MODE == "hrpeek":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import hr_peek
    hr_peek.run(); sys.exit(0)

if MODE == "kendrickbb":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import hr_peek
    hr_peek.kendrick(); sys.exit(0)

if MODE == "headpeek":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import rosters
    rosters.peek(); rosters.peek("https://pittsburghpanthers.com/sports/baseball/roster"); sys.exit(0)

if MODE in ("rosters", "rosters-dry"):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import rosters
    rosters.run(upload=(MODE == "rosters")); sys.exit(0)

if MODE in ("hitters", "hitters-dry"):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import hitters
    hitters.run(lambda quiet=False: FTP(quiet), upload=(MODE == "hitters")); sys.exit(0)

if MODE == "teamcodes":
    import csv as C
    from collections import Counter, defaultdict
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import sync as S
    f = FTP(quiet=True)
    files = [x for x in walk_v3(f) if x[1].lower().endswith(".csv") and not SKIP.search(x[1]) and x[1][:4] in ("2025", "2026") and "Private" not in x[1]]
    rd = S.Readers(lambda quiet=False: FTP(quiet), n=8)
    def info(x):
        try: head = rd.head(x[0], 12000)
        except Exception: return None
        lines = head.decode("utf-8", "ignore").splitlines()[:4]
        if len(lines) < 2: return None
        r = list(C.reader(lines)); h = r[0]
        for row in r[1:]:
            if len(row) >= len(h) - 1:
                d = dict(zip(h, row)); return (d.get("HomeTeam", ""), d.get("AwayTeam", ""), d.get("Stadium", ""), d.get("League", ""), d.get("Level", ""))
        return None
    got = [g for g in rd.map(info, files) if g]
    games, stad, league = Counter(), defaultdict(Counter), defaultdict(Counter)
    for h, a, st, lg, lv in got:
        for t in (h, a):
            if t: games[t] += 1; league[t][f"{lg}/{lv}"] += 1
        if h and st: stad[h][st] += 1
    print(f"{len(got)} game files read; {len(games)} team codes")
    for t, n in sorted(games.items()):
        print(f"{t}\t{n}\t{league[t].most_common(1)[0][0]}\t{stad[t].most_common(1)[0][0] if stad[t] else '-'}")
    sys.exit(0)

if MODE == "v3folders":
    from collections import Counter
    f = FTP(quiet=True)
    sub, ext, bat_where = Counter(), Counter(), Counter()
    days = 0
    for y, yd, *_ in f.ls_attr("/v3"):
        if not (yd and y.isdigit()) or y < "2025": continue
        for m, md, *_ in f.ls_attr(f"/v3/{y}"):
            if not md: continue
            for d, dd, *_ in f.ls_attr(f"/v3/{y}/{m}"):
                if not dd: continue
                days += 1
                for n, isdir, *_ in f.ls_attr(f"/v3/{y}/{m}/{d}"):
                    if isdir:
                        sub[n] += 1
                        if n != "CSV":
                            for fn, fd, *_ in f.ls_attr(f"/v3/{y}/{m}/{d}/{n}"):
                                if not fd:
                                    ext[(n, fn.rsplit(".", 1)[-1].lower(), bool(re.search("bat", fn, re.I)))] += 1
                                    if re.search("bat", fn, re.I): bat_where[(n, WVU_NAME.search(fn) is not None)] += 1
                    else: sub["(files directly in day folder)"] += 1
    print(f"{days} day folders since 2025")
    print("subfolders under each day:", sub.most_common())
    print("files in non-CSV subfolders (folder, ext, has 'bat'):", ext.most_common(30))
    print("bat files outside CSV (folder, at WVU park):", bat_where.most_common())
    sys.exit(0)

if MODE == "batpeek2":
    from collections import Counter
    f = FTP(quiet=True)
    print("FTP root:", [(n, d) for n, d in sorted(f.ls("/"))])
    allp = []
    for y, yd, *_ in f.ls_attr("/practice"):
        if not yd: continue
        for m, md, *_ in f.ls_attr(f"/practice/{y}"):
            if not md: continue
            for d, dd, *_ in f.ls_attr(f"/practice/{y}/{m}"):
                if not dd: continue
                base = f"/practice/{y}/{m}/{d}"
                def rec(path, depth=0):
                    for n, isdir, sz, mt in f.ls_attr(path):
                        if isdir and depth < 2: rec(f"{path}/{n}", depth + 1)
                        elif not isdir: allp.append((f"{path}/{n}", n, sz))
                rec(base)
    kinds = Counter(re.sub(r"[_-]?\d.*$", "", n.split("/")[-1]) + "." + n.rsplit(".", 1)[-1].lower() for _, n, _ in allp)
    print(f"/practice: {len(allp)} files; kinds: {kinds.most_common(20)}")
    bats = [x for x in allp if re.search(r"bat|hit|swing", x[1], re.I)]
    print(f"practice files that look like hitting/bat tracking: {len(bats)}")
    print("by year-month:", dict(sorted(Counter(x[0].split('/')[2] + x[0].split('/')[3] for x in bats).items())))
    for x in bats[:8]: print("  ", x[0], f"{x[2]/1e3:.0f} KB")
    if bats:
        import json as J
        big = max(bats, key=lambda x: x[2]); raw = f.read(big[0])
        print("largest:", big[0])
        if big[1].lower().endswith(".json"):
            j = J.loads(raw); print("keys:", list(j)[:20]); pl = j.get("Plays") or []
            print("plays:", len(pl), "first keys:", list(pl[0])[:20] if pl else None)
        else:
            import pandas as pd
            df = pd.read_csv(io.BytesIO(raw), low_memory=False); print("rows", len(df), "cols:", ", ".join(c for c in df.columns if not re.search(r"name|batter$|pitcher$", c, re.I)))
    sys.exit(0)

if MODE == "batpeek":
    import pandas as pd
    from collections import Counter
    f = FTP(quiet=True)
    files = walk_v3(f)
    bat = [x for x in files if re.search(r"_battracking", x[1], re.I)]
    games = [x for x in files if x[1].lower().endswith(".csv") and not SKIP.search(x[1])]
    print(f"/v3: {len(files)} files · {len(games)} game CSVs · {len(bat)} bat tracking files")
    print("bat tracking by year-month:", dict(sorted(Counter(n[:6] for _, n, _, _ in bat).items())))
    print("bat tracking extensions:", dict(Counter(n.rsplit('.', 1)[-1].lower() for _, n, _, _ in bat)))
    print("bat tracking total size: %.2f GB" % (sum(x[2] for x in bat) / 1e9))
    print("game CSVs by year:", dict(sorted(Counter(n[:4] for _, n, _, _ in games).items())))
    gstem = Counter(stem(n) for _, n, _, _ in games if n[:4] == "2026")
    print(f"2026 game files at {len(gstem)} different parks (by file name)")
    bstem = Counter(stem(n.replace("_battracking", "")) for _, n, _, _ in bat)
    print(f"bat tracking at {len(bstem)} parks; top: {bstem.most_common(15)}")
    have_game = {n.replace("_unverified", "").lower() for _, n, _, _ in games}
    linked = sum(1 for _, n, _, _ in bat if re.sub(r"_battracking", "", n, flags=re.I).replace("_unverified", "").lower().rsplit(".", 1)[0] + ".csv" in have_game)
    print(f"bat files whose game CSV (same name without _battracking) exists: {linked} of {len(bat)}")
    print(f"bat files at WVU park: {sum(1 for x in bat if WVU_NAME.search(x[1]))} · elsewhere: {sum(1 for x in bat if not WVU_NAME.search(x[1]))}")
    import json as J0
    counts = []
    for p0, n, sz, mt in bat:
        try: counts.append((len(J0.loads(f.read(p0)).get("Plays") or []), n, p0, sz))
        except Exception: counts.append((-1, n, p0, sz))
    nz = [c for c in counts if c[0] > 0]
    print(f"files with plays: {len(nz)} of {len(counts)} · total plays {sum(c[0] for c in nz)}")
    pm = Counter()
    for c in nz: pm[c[1][:6]] += c[0]
    print("plays by year-month:", dict(sorted(pm.items())))
    samples = [("most plays", max(nz, key=lambda c: c[0]))[0:2]] if nz else []
    samples = [(lab, (c[2], c[1], c[3], 0)) for lab, c in samples]
    NAMEISH = re.compile(r"name|batter$|pitcher$|catcher$", re.I)
    for label, (p0, n, sz, mt) in samples:
        raw = f.read(p0)
        print(f"\n===== {label}: {n} ({sz/1e6:.2f} MB)")
        head = raw[:400].decode("utf-8", "replace")
        if n.lower().endswith(".csv"):
            df = pd.read_csv(io.BytesIO(raw), low_memory=False)
            print(f"rows {len(df)} · cols {df.shape[1]}")
            print("columns:", ", ".join(df.columns))
            for c in df.columns:
                if NAMEISH.search(c): print(f"  {c}: (hidden)"); continue
                v = df[c].dropna()
                print(f"  {c}: {df[c].notna().mean():.0%} filled · e.g. {str(v.iloc[0])[:80] if len(v) else '-'}")
            for k in ("PitchUID", "PlayID", "PitchId", "PitchID"):
                if k in df.columns: print(f"  link key {k}: {df[k].nunique()} unique")
        else:
            try:
                import json as J
                j = J.loads(raw)
                def shape(o, d=0, k="root"):
                    pad = "  " * d
                    if d > 6: return
                    if isinstance(o, dict):
                        print(f"{pad}{k}: dict({len(o)}) keys={list(o)[:25]}")
                        for kk, vv in list(o.items())[:40]:
                            if NAMEISH.search(kk): print(f"{pad}  {kk}: (hidden)"); continue
                            shape(vv, d + 1, kk)
                    elif isinstance(o, list):
                        print(f"{pad}{k}: list({len(o)})")
                        if o: shape(o[0], d + 1, f"{k}[0]")
                    else:
                        print(f"{pad}{k}: {type(o).__name__} e.g. {str(o)[:60]}")
                shape(j)
            except Exception as e:
                print(f"not JSON ({type(e).__name__}); first bytes: {head!r}")
    sys.exit(0)

if MODE == "cvcompare":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    from collections import Counter, defaultdict
    from sync import get_json, r2
    s3 = r2()
    cv = get_json(s3, "cv/pitches.json.gz")["rows"]
    cvu = {r["uid"] for r in cv}
    cvt = {(r.get("date"), str(r.get("utc", ""))[:19]): r["uid"] for r in cv}
    idx = get_json(s3, "index.json.gz")
    ids = [p["id"] for p in idx["pitchers"] if str(p["id"]).startswith("WES_MOU__")]
    app = []
    for i in ids:
        d = get_json(s3, f"pitchers/{i}.json.gz", missing_ok=True) or {}
        app += [r for r in d.get("pitches", []) if r.get("home")]
    print(f"app WVU home pitches: {len(app):,} from {len(ids)} pitchers · cv list {len(cv):,}")
    by = defaultdict(Counter)
    ex = []
    for r in app:
        m = str(r.get("date", ""))[:7]; b = by[m]; b["app"] += 1
        if str(r["id"]) in cvu: b["same_uid"] += 1; continue
        t = cvt.get((r.get("date"), str(r.get("utc", "")).replace("T", " ")[:19])) or cvt.get((r.get("date"), str(r.get("utc", ""))[:19]))
        if t: b["same_time_diff_uid"] += 1; len(ex) < 6 and ex.append((r.get("date"), str(r["id"]), t))
        else: b["not_in_cv"] += 1
    print("month: app pitches / same uid in cv list / same time but different uid / not found")
    for m in sorted(by): print(f"  {m}: {by[m]['app']} / {by[m]['same_uid']} / {by[m]['same_time_diff_uid']} / {by[m]['not_in_cv']}")
    print("examples (date, app uid, cv uid):", ex)
    print("utc format app vs cv:", repr(app[0].get("utc")) if app else None, repr(cv[0].get("utc")))
    sys.exit(0)

if MODE in ("cvpitches", "cvpitches-dry"):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import cv_pitches
    cv_pitches.run(lambda quiet=False: FTP(quiet), upload=(MODE == "cvpitches")); sys.exit(0)

if MODE in ("pens", "pens-dry"):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import pens
    pens.run(lambda quiet=False: FTP(quiet), upload=(MODE == "pens")); sys.exit(0)

if MODE == "penscan":
    """Find where WVU bullpen sessions land on the FTP: top-level folders, WVU-park file-name kinds, and a look inside
    the newest file of each non-game kind (no batter + one pitcher at a time = a pen)."""
    import pandas as pd
    f = FTP(quiet=True)
    print("top-level folders:", [n for n, isdir, *_ in f.ls_attr("/") if isdir])
    def tree(path, depth=0, acc=None):
        acc = [] if acc is None else acc
        try: items = f.ls_attr(path)
        except Exception as e: print(f"  {path}: can't list ({e})"); return acc
        dirs = [n for n, isdir, *_ in items if isdir]
        fl = [(f"{path}/{n}".replace("//", "/"), n, sz) for n, isdir, sz, *_ in items if not isdir]
        if depth <= 2 or fl: print(f"  {'  ' * depth}{path}: {len(dirs)} folders, {len(fl)} files{(' e.g. ' + ', '.join(n for _, n, _ in fl[:3])) if fl else ''}")
        acc += fl
        for d in (sorted(dirs)[-4:] if depth >= 1 else sorted(dirs)):
            if depth < 5: tree(f"{path}/{d}".replace("//", "/"), depth + 1, acc)
        return acc
    print("\n/practice (newest 4 folders at each level below the top):")
    pf = [x for x in tree("/practice") if x[1].lower().endswith(".csv")]
    for p_, n, sz in sorted(pf, key=lambda x: x[0])[-3:]:
        try: df = pd.read_csv(io.BytesIO(f.read(p_)), low_memory=False)
        except Exception as e: print(f"\n{p_}: unreadable ({e})"); continue
        print(f"\n===== {p_}: {len(df)} rows, {df.shape[1]} cols")
        print("  columns:", ", ".join(df.columns[:60]))
        for c in ("PitcherTeam", "Level", "League", "PitchCall", "TaggedPitchType", "Date", "SessionType", "Session", "Type", "Tag"):
            if c in df: print(f"  {c}:", df[c].astype(str).value_counts().head(6).to_dict())
        if "Pitcher" in df: print("  pitchers:", df["Pitcher"].nunique(), "· pitches each:", sorted(df["Pitcher"].value_counts().values.tolist(), reverse=True)[:8])
        if "RelSpeed" in df: print(f"  RelSpeed filled {df['RelSpeed'].notna().mean():.0%}, median {pd.to_numeric(df['RelSpeed'], errors='coerce').median():.1f}")
    sys.exit(0)
    files = walk_v3(f)
    csvs = [x for x in files if x[1].lower().endswith(".csv") and not SKIP.search(x[1]) and x[1][:4] >= "2025"]
    wvu = [x for x in csvs if WVU_NAME.search(x[1])]
    kinds = {}
    for x in wvu: kinds.setdefault(stem(x[1]), []).append(x)
    print("\nWVU-park files since 2025 by name kind: count, newest")
    for k in sorted(kinds): print(f"  {k}: {len(kinds[k])}, newest {max(n for _, n, *_ in kinds[k])}")
    other = [x for x in csvs if re.search(r"pen|bull|prac|train|lab|indoor", x[1], re.I) and x not in wvu]
    print(f"\nother files with pen/bullpen/practice/lab/indoor in the name: {len(other)}", [n for _, n, *_ in other[:15]])
    looks = [max(v, key=lambda x: x[1]) for k, v in kinds.items() if not re.fullmatch(r"(WestVirginia|MonogaliaCounty)", k)] + other[:3]
    for p_, n, *_ in looks:
        try: df = pd.read_csv(io.BytesIO(f.read(p_)), low_memory=False)
        except Exception as e: print(f"\n{n}: unreadable ({e})"); continue
        col = lambda c: df[c].astype(str) if c in df else pd.Series([], dtype=str)
        has_bat = (col("Batter").str.strip().replace({"nan": ""}) != "").mean() if "Batter" in df else 0
        print(f"\n===== {n}: {len(df)} rows")
        print("  pitcher teams:", col("PitcherTeam").value_counts().head(4).to_dict(), "· pitchers:", col("Pitcher").nunique(), "· batter filled:", f"{has_bat:.0%}")
        print("  per pitcher:", col("Pitcher").value_counts().head(6).to_dict() and {f"pitcher{i + 1}": int(v) for i, v in enumerate(col("Pitcher").value_counts().head(6).values)})
        for c in ("PitchCall", "TaggedPitchType", "Date", "Time", "Level", "League"):
            if c in df: print(f"  {c}:", col(c).value_counts().head(6).to_dict())
        if "RelSpeed" in df: print(f"  RelSpeed filled {df['RelSpeed'].notna().mean():.0%}, median {pd.to_numeric(df['RelSpeed'], errors='coerce').median():.1f}")
    sys.exit(0)

if MODE == "spincheck":
    spincheck(FTP(quiet=True)); sys.exit(0)

if MODE == "spincols":
    spincols(FTP(quiet=True)); sys.exit(0)

if MODE == "models":
    import runpy
    runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), "fetch_models.py"), run_name="__main__")
    sys.exit(0)
if MODE in ("reference", "reference-dry"):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import sync
    sync.reference_only(upload=(MODE == "reference"))
    sys.exit(0)
if MODE == "sync-full":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import sync
    sync.run(lambda quiet=False: FTP(quiet), upload=True, full=True); sys.exit(0)

if MODE in ("dry", "sync"):
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import sync
    sync.run(lambda quiet=False: FTP(quiet), upload=(MODE == "sync"))
    try:
        import pens
        print("\n========== bullpens ==========")
        pens.run(lambda quiet=False: FTP(quiet), upload=(MODE == "sync"))
    except Exception as e:
        print(f"bullpens step failed ({type(e).__name__}: {e}); games were synced anyway")
    if MODE == "sync":
        try:
            import hitters
            print("\n========== opponent hitters ==========")
            hitters.run(lambda quiet=False: FTP(quiet), upload=True)
        except Exception as e:
            print(f"hitters step failed ({type(e).__name__}: {e}); games were synced anyway")
        try:
            import rosters
            print("\n========== rosters ==========")
            rosters.run(upload=True)
        except Exception as e:
            print(f"rosters step failed ({type(e).__name__}: {e}); games were synced anyway")
        try:
            import cv_pitches
            print("\n========== pitches at WVU's park (video project) ==========")
            cv_pitches.run(lambda quiet=False: FTP(quiet), upload=True)
        except Exception as e:
            print(f"video pitch list failed ({type(e).__name__}: {e}); games were synced anyway")
    sys.exit(0)
f = FTP()
if MODE == "compare":
    dry(f)
elif MODE == "explore":
    explore(f)
elif MODE == "peek":
    peek(f)
