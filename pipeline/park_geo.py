"""Which way each park faces (compass bearing from home plate to center field), from OpenStreetMap field outlines.

    run()  query Overpass around each park, print bearing, method and a check value; nothing is written

Methods, best first:
  lines    the field outline has two straight foul lines (70 m+) meeting at ~90 degrees: home = that corner,
           bearing = the line halfway between them, into the field
  diamond  a small infield polygon (the diamond or skinned infield) inside a larger field outline: home = the
           diamond corner farthest from the field's center, bearing = from home through the diamond's center
"""
import math
import time

import requests

PARKS = {
    "westvirginia": (39.6442, -79.9964), "cofc": (32.795308, -79.902159), "espnwws": (28.3378, -81.5567),
    "coastal": (33.7935, -79.0152), "uscupstate": (35.003968, -81.970142), "maryland": (38.98917, -76.94417),
    "uofhouston": (29.7267, -95.3452), "johneulianopark": (28.609435, -81.196105), "jackcookfield": (38.428118, -82.42018),
    "gomart": (38.349028, -81.625111), "charlescost": (40.4452, -79.9662), "brighamyoung": (40.255, -111.6525),
    "uarizona": (32.2133, -110.9192), "tcu": (32.70314, -97.37247), "lubranopark": (40.81194, -77.85083),
    "hagerstownballpark": (39.6406, -77.7239), "phoenixmunicipal": (33.44889, -111.95556), "baylor": (31.5508, -97.1078),
    "ucincinnati": (39.130102, -84.513644), "kansasuniversity": (38.952955, -95.252938), "kansasstate": (39.19917, -96.59708),
    "okstate": (36.130975, -97.068777), "danlawfield": (33.5886, -101.8767), "utah": (40.753111, -111.844361),
}
OVERPASS = ["https://overpass-api.de/api/interpreter", "https://overpass.kumi.systems/api/interpreter"]


def local(pts, lat0, lon0):
    k = math.cos(math.radians(lat0))
    return [((lon - lon0) * 111320 * k, (lat - lat0) * 110540) for lat, lon in pts]


def area(p):
    return abs(sum(p[i][0] * p[i - 1][1] - p[i - 1][0] * p[i][1] for i in range(len(p)))) / 2


def centroid(p):
    return (sum(x for x, _ in p) / len(p), sum(y for _, y in p) / len(p))


def bearing(dx, dy):
    return (math.degrees(math.atan2(dx, dy)) + 360) % 360


def by_lines(p):
    """Foul lines = two long straight edges at ~90 degrees; home = where their lines meet; bearing = halfway between, into the field."""
    n, c = len(p), centroid(p)
    edges = sorted(((math.dist(p[i - 1], p[i]), p[i - 1], p[i]) for i in range(n)), key=lambda e: -e[0])[:8]
    best = None
    for i in range(len(edges)):
        for j in range(i + 1, len(edges)):
            (la, a0, a1), (lb, b0, b1) = edges[i], edges[j]
            if la < 50 or lb < 50: continue
            u = ((a1[0] - a0[0]) / la, (a1[1] - a0[1]) / la); v = ((b1[0] - b0[0]) / lb, (b1[1] - b0[1]) / lb)
            cr = u[0] * v[1] - u[1] * v[0]
            if abs(cr) < 0.97: continue                       # not within ~14 degrees of perpendicular
            t = ((b0[0] - a0[0]) * v[1] - (b0[1] - a0[1]) * v[0]) / cr
            h = (a0[0] + t * u[0], a0[1] + t * u[1])
            # each line points away from home toward its far end
            da = a1 if math.dist(a1, h) > math.dist(a0, h) else a0
            db = b1 if math.dist(b1, h) > math.dist(b0, h) else b0
            ua = ((da[0] - h[0]), (da[1] - h[1])); ub = ((db[0] - h[0]), (db[1] - h[1]))
            na, nb = math.hypot(*ua), math.hypot(*ub)
            if na < 60 or nb < 60 or na > 160 or nb > 160: continue   # foul poles sit 90-125 m from home
            bis = (ua[0] / na + ub[0] / nb, ua[1] / na + ub[1] / nb)
            if bis[0] * (c[0] - h[0]) + bis[1] * (c[1] - h[1]) < 0: continue
            ang = math.degrees(math.acos(max(-1, min(1, (ua[0] * ub[0] + ua[1] * ub[1]) / (na * nb)))))
            score = la + lb
            if not best or score > best[0]: best = (score, bearing(*bis), ang, na, nb)
    return best


def by_diamond(small, big):
    cb = centroid(big); cs = centroid(small)
    home = max(small, key=lambda q: math.dist(q, cb))
    return bearing(cs[0] - home[0], cs[1] - home[1])


def run():
    for key, (lat, lon) in PARKS.items():
        dlat, dlon = 0.004, 0.004 / math.cos(math.radians(lat))
        js, why = None, []
        for k in range(3):
            try:
                r = requests.get(f"https://api.openstreetmap.org/api/0.6/map.json?bbox={lon - dlon},{lat - dlat},{lon + dlon},{lat + dlat}",
                                 timeout=60, headers={"User-Agent": "wvu-tunneling-app/1.0 (park orientation)"})
                if r.ok: js = r.json(); break
                why.append(f"HTTP {r.status_code}")
            except Exception as e:
                why.append(type(e).__name__)
            time.sleep(3)
        if js is None: print(f"{key:20s} query failed: {why}", flush=True); continue
        nodes = {e["id"]: (e["lat"], e["lon"]) for e in js.get("elements", []) if e["type"] == "node"}
        for e in js.get("elements", []):
            if e["type"] == "way" and all(n in nodes for n in e.get("nodes", [])):
                e["geometry"] = [{"lat": nodes[n][0], "lon": nodes[n][1]} for n in e["nodes"]]
            else:
                e["geometry"] = None
        polys = []
        for e in js.get("elements", []):
            g = e.get("geometry")
            if not g: continue
            pts = local([(x["lat"], x["lon"]) for x in g], lat, lon)
            if len(pts) > 3 and pts[0] == pts[-1]: pts = pts[:-1]
            if len(pts) < 3: continue
            polys.append((area(pts), pts, e.get("tags", {})))
        bb = [x for x in polys if "baseball" in x[2].get("sport", "") and x[2].get("leisure") in ("pitch", "stadium", None)]
        if not bb: bb = [x for x in polys if x[2].get("leisure") == "stadium" or x[2].get("sport") == "baseball"]
        out = []
        for ar, pts, tg in sorted(bb, key=lambda x: -x[0]):
            r = by_lines(pts)
            if r: out.append(("lines", round(r[1]), f"angle {r[2]:.0f}°, lines {r[3]:.0f} m / {r[4]:.0f} m, area {ar:.0f} m²"))
        big = [x for x in bb if x[0] > 8000]
        small = [x for x in bb if 300 < x[0] < 3000]
        if big and small:
            b = max(big, key=lambda x: x[0]); s = min(small, key=lambda x: math.dist(centroid(x[1]), centroid(b[1])))
            out.append(("diamond", round(by_diamond(s[1], b[1])), f"field {b[0]:.0f} m², infield {s[0]:.0f} m²"))
        shapes = ", ".join(f"{len(p_)}pts/{a_:.0f}m²" for a_, p_, _ in sorted(bb, key=lambda x: -x[0])[:3])
        print(f"{key:20s} {len(bb)} baseball outlines [{shapes}] · " + (" | ".join(f"{m} {d}° ({why})" for m, d, why in out) if out else "no bearing found"), flush=True)
        time.sleep(2)
