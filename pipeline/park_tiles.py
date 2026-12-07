"""Satellite images of every park (Esri World Imagery), north up, with a pixel grid, so home plate and center field
can be read off and the field's facing measured. Writes park_tiles/<key>.png; the diagnostics workflow uploads them."""
import io
import math
import os

import requests
from PIL import Image, ImageDraw

from park_geo import PARKS

Z, N = 18, 5
URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"


def tile_xy(lat, lon, z):
    n = 2 ** z
    x = (lon + 180) / 360 * n
    y = (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n
    return x, y


def run():
    os.makedirs("park_tiles", exist_ok=True)
    for key, (lat, lon) in PARKS.items():
        fx, fy = tile_xy(lat, lon, Z)
        x0, y0 = int(fx) - N // 2, int(fy) - N // 2
        img = Image.new("RGB", (256 * N, 256 * N))
        ok = 0
        for i in range(N):
            for j in range(N):
                try:
                    r = requests.get(URL.format(z=Z, x=x0 + i, y=y0 + j), timeout=30, headers={"User-Agent": "wvu-tunneling-app/1.0"})
                    if r.ok: img.paste(Image.open(io.BytesIO(r.content)).convert("RGB"), (256 * i, 256 * j)); ok += 1
                except Exception:
                    pass
        d = ImageDraw.Draw(img)
        W = 256 * N
        for g in range(0, W, 100):
            d.line([(g, 0), (g, W)], fill=(255, 255, 0), width=1)
            d.line([(0, g), (W, g)], fill=(255, 255, 0), width=1)
            d.text((g + 2, 2), str(g), fill=(255, 255, 0)); d.text((2, g + 2), str(g), fill=(255, 255, 0))
        cx, cy = (fx - x0) * 256, (fy - y0) * 256
        d.ellipse([cx - 6, cy - 6, cx + 6, cy + 6], outline=(255, 0, 0), width=2)
        mpp = 156543.03 * math.cos(math.radians(lat)) / 2 ** Z
        d.text((10, W - 20), f"{key}  north up  {mpp:.2f} m/px  center ({cx:.0f},{cy:.0f})", fill=(255, 255, 0))
        img.save(f"park_tiles/{key}.png")
        print(f"{key:20s} {ok}/{N * N} tiles · {mpp:.2f} m/px", flush=True)
