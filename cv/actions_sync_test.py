import csv, gzip, io, json, os, subprocess, sys, tarfile, time, urllib.request
from collections import defaultdict
from urllib.parse import quote

HERE = os.path.dirname(os.path.abspath(__file__))
WORK = "/tmp/pcv"
DATA = os.path.join(WORK, "data")
AWRE = "https://wvu-tunneling.cdc00053.workers.dev"
GAMES = [g for g in os.environ.get("PCV_GAMES", "20260307-WestVirginia-1,20260419-WestVirginia-1").split(",") if g]


def get(u):
    with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "pitcher_cv"}), timeout=60) as r:
        return json.loads(r.read())


def prep():
    os.makedirs(DATA, exist_ok=True)
    rows = list(csv.DictReader(io.TextIOWrapper(gzip.open(os.path.join(HERE, "test_pitches_sync.csv.gz")), "utf-8")))
    rows = [r for r in rows if r["game"] in GAMES]
    with open(os.path.join(DATA, "pitches.csv"), "w", newline="") as fh:
        w = csv.DictWriter(fh, ["uid", "game", "utc", "throws"]); w.writeheader(); w.writerows(rows)
    by = defaultdict(list)
    for r in rows: by[r["game"]].append(r["uid"])
    with open(os.path.join(DATA, "awre_cache.jsonl"), "w") as fh:
        for g, us in by.items():
            got = 0
            for u in us[:: max(1, len(us) // 12)]:
                try:
                    d = get(f"{AWRE}/api/awre/pitch/{quote(u, safe='')}")
                except Exception as e:
                    print("lookup failed", g, e); continue
                clips = [{"perspective": c.get("perspective"), "url": c.get("video_url")} for c in d.get("clips") or []]
                if clips:
                    fh.write(json.dumps({"uid": u, "found": True, "clips": clips}) + "\n"); got += 1
            print(g, "AWRE lookups with clips:", got)


def index():
    sys.path.insert(0, HERE)
    import video_index as vi
    vi.DATA = DATA; vi.OUT = os.path.join(DATA, "video_index")
    vi.main()


def sync():
    env = dict(os.environ, PCV_DATA=DATA, PCV_MODELS=os.path.join(WORK, "models"))
    subprocess.run([sys.executable, os.path.join(HERE, "clock_sync.py"), "test"], env=env, check=True)


def pack():
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    buf = io.BytesIO()
    with tarfile.open(fileobj=buf, mode="w:gz") as tf:
        for sub in ("sync", "sync_review", "sync_sheets"):
            p = os.path.join(DATA, sub)
            if os.path.isdir(p): tf.add(p, arcname=sub)
        p = os.path.join(DATA, "sync.csv")
        if os.path.exists(p): tf.add(p, arcname="sync.csv")
    key, nonce = AESGCM.generate_key(bit_length=256), os.urandom(12)
    pub = serialization.load_pem_public_key(open(os.path.join(HERE, "review_key.pub.pem"), "rb").read())
    ek = pub.encrypt(key, padding.OAEP(mgf=padding.MGF1(hashes.SHA256()), algorithm=hashes.SHA256(), label=None))
    blob = len(ek).to_bytes(2, "big") + ek + nonce + AESGCM(key).encrypt(nonce, buf.getvalue(), None)
    os.makedirs("/tmp/cvout", exist_ok=True)
    open("/tmp/cvout/review.bin", "wb").write(blob)
    print("packed", len(blob), "bytes")


if __name__ == "__main__":
    t = time.time(); prep(); index(); sync(); pack(); print(f"done in {(time.time() - t) / 60:.1f} min")
