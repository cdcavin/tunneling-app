"""Check the fly-ball model against real D1 fly balls, and re-fit it if it's off.

    run(upload=False)  print the check
    run(upload=True)   also write checks/carry.json.gz to R2 (results + fitted parameters the app uses)

Data: every D1 ball in play since 2025 in the hitter files (exit velo, launch angle, direction, Trackman's distance),
at parks whose location is on file (src/lib/parks.ts). Weather: Open-Meteo hourly archive at the park that day, averaged
over noon-8 pm local (the rows carry no time of day), so wind is the day's typical game-time wind, not the exact minute.
Fly balls: launch 20-45 deg, exit velo 85+ mph, distance 200+ ft.

Model: Nathan's batted-ball model (as in src/lib/airsim.ts): drag C_D = 0.3008 + 0.0292 S, lift C_L = 1.12 S / (0.583 + 2.333 S),
spin decaying with a 25 s time constant, backspin estimated from launch angle. Fitted: a drag multiplier and the spin-vs-launch
line, chosen to minimise mean absolute error on half the balls and scored on the other half.
"""
import json, math, re, time
import datetime as dt
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests

from sync import get_json, put_json, r2

G, R_BALL, AREA, MASS = 32.174, 0.1210, math.pi * 0.1210 ** 2, 0.3203


def parks_ts():
    src = open("src/lib/parks.ts").read()
    out = {k: (float(a), float(b)) for k, a, b in re.findall(r"\n  (\w+): \{[^\n]*?lat: (-?[\d.]+), lon: (-?[\d.]+)", src)}
    dims = open("src/lib/parkDims.ts").read()
    bear = {k: (None if b == "null" else float(b)) for k, b in re.findall(r"\n  (\w+): \{[^\n]*?bearing: (null|[\d.]+)", dims)}
    bear["monogaliacounty"] = bear.get("westvirginia")
    return out, bear


def park_key(game):
    s = re.sub(r"^\d{8}-", "", str(game)); s = re.sub(r"-\d+$", "", s); s = re.sub(r"-Private$", "", s, flags=re.I)
    return re.sub(r"[^a-z0-9]", "", s.lower())


def density(tf, rh, hpa):
    tc = (tf - 32) * 5 / 9; tk = tc + 273.15
    pv = rh / 100 * 6.1078 * 10 ** (7.5 * tc / (tc + 237.3))
    return ((hpa - pv) * 100 / (287.058 * tk) + pv * 100 / (461.495 * tk)) * 0.062428


def weather(lat, lon, d0, d1):
    url = (f"https://archive-api.open-meteo.com/v1/archive?latitude={lat}&longitude={lon}&start_date={d0}&end_date={d1}&timezone=auto"
           "&temperature_unit=fahrenheit&wind_speed_unit=mph&hourly=temperature_2m,relative_humidity_2m,surface_pressure,wind_speed_10m,wind_direction_10m")
    for k in range(5):
        try:
            r = requests.get(url, timeout=120)
            if r.ok: break
        except Exception: pass
        time.sleep(15 * (k + 1))
    else:
        return {}
    h = r.json()["hourly"]; day = defaultdict(list)
    for t, tf, rh, p, w, wd in zip(h["time"], h["temperature_2m"], h["relative_humidity_2m"], h["surface_pressure"], h["wind_speed_10m"], h["wind_direction_10m"]):
        if None in (tf, rh, p, w, wd): continue
        if 12 <= int(t[11:13]) <= 20: day[t[:10]].append((density(tf, rh, p), w * math.sin(math.radians(wd)), w * math.cos(math.radians(wd))))
    out = {}
    for d, xs in day.items():
        a = np.array(xs); out[d] = (float(a[:, 0].mean()), float(a[:, 1].mean()), float(a[:, 2].mean()))   # rho, wind-from vector (east, north) mph
    return out


def carry(rho, ev, la, spin, tail, drag=1.0):
    """Vectorised Nathan model: arrays in, landing distance (ft) out."""
    K = 0.5 * rho * AREA / MASS
    v0 = ev * 1.46667; a = np.radians(la)
    x = np.zeros_like(v0); y = np.full_like(v0, 3.0); vx = v0 * np.cos(a); vy = v0 * np.sin(a)
    w = spin * 2 * math.pi / 60; wind = tail * 1.46667; dt_ = 0.005
    land = np.full_like(v0, np.nan)
    for _ in range(3000):
        rx = vx - wind; sp = np.hypot(rx, vy); S = R_BALL * w / sp
        cd = (0.3008 + 0.0292 * S) * drag; cl = 1.12 * S / (0.583 + 2.333 * S)
        ax = -K * cd * sp * rx - K * cl * sp * vy
        ay = -K * cd * sp * vy + K * cl * sp * rx - G
        nx, ny = x + vx * dt_, y + vy * dt_
        hit = np.isnan(land) & (ny <= 0) & (vy < 0)
        land[hit] = (x + (nx - x) * (y / (y - ny)))[hit]
        if not np.isnan(land).any(): break
        x, y = nx, ny; vx, vy = vx + ax * dt_, vy + ay * dt_; w = w * math.exp(-dt_ / 25)
    return land


def stats(err):
    e = err[np.isfinite(err)]
    return {"n": int(len(e)), "bias": round(float(e.mean()), 1), "mae": round(float(np.abs(e).mean()), 1), "rmse": round(float(np.sqrt((e ** 2).mean())), 1),
            "within10": round(float((np.abs(e) <= 10).mean()), 3), "within20": round(float((np.abs(e) <= 20).mean()), 3)}


def run(upload=False):
    s3 = r2()
    coords, bear = parks_ts()
    idx = get_json(s3, "hitters/index.json.gz")
    teams = list(idx["teams"])
    balls = []
    def load(t):
        d = get_json(s3, f"hitters/{t}.json.gz", missing_ok=True) or {}
        out = []
        for r in d.get("rows", []):
            ev, la, di, ds, g = r.get("ev"), r.get("la"), r.get("dir"), r.get("dist"), r.get("g")
            if None in (ev, la, di, ds, g) or ev < 85 or not 20 <= la <= 45 or ds < 200 or abs(di) > 45: continue
            k = park_key(g)
            if k in coords and int(r["d"][5:7]) in (2, 3, 4, 5, 6): out.append((k, r["d"], ev, la, di, ds, r["u"]))
        return out
    with ThreadPoolExecutor(24) as ex:
        for out in ex.map(load, teams): balls += out
    seen, uniq = set(), []
    for b in balls:
        if b[6] in seen: continue
        seen.add(b[6]); uniq.append(b)
    balls = uniq
    print(f"{len(balls):,} fly balls at {len({b[0] for b in balls})} parks with a location on file")
    wx = {}
    for k in sorted({b[0] for b in balls}):
        ds = sorted({b[1] for b in balls if b[0] == k})
        wx[k] = weather(*coords[k], ds[0], ds[-1])
        print(f"  {k}: {len(ds)} game days, weather for {len(wx[k])}", flush=True)
        time.sleep(2)
    rows = [b for b in balls if b[1] in wx.get(b[0], {})]
    P = np.array([b[0] for b in rows]); rho = np.array([wx[b[0]][b[1]][0] for b in rows])
    we = np.array([wx[b[0]][b[1]][1] for b in rows]); wn = np.array([wx[b[0]][b[1]][2] for b in rows])
    ev = np.array([b[2] for b in rows], float); la = np.array([b[3] for b in rows], float); di = np.array([b[4] for b in rows], float); ds = np.array([b[5] for b in rows], float)
    br = np.array([bear.get(b[0]) if bear.get(b[0]) is not None else np.nan for b in rows], float)
    has_b = np.isfinite(br)

    def tailwind(sign):
        ball = np.radians(br + sign * di)
        # wind blows TOWARD (from + 180): tail = - (from vector) . (ball unit)
        return np.where(has_b, -(we * np.sin(ball) + wn * np.cos(ball)), 0.0)
    spin0 = np.clip(1000 + 53 * (la - 10), 800, 3000)
    res = {"n": int(len(rows)), "parks": int(len(set(P))), "withBearing": int(has_b.sum())}
    base_air = carry(rho, ev, la, spin0, np.zeros_like(ev))
    res["model_air_only"] = stats(base_air - ds)
    print("air only, textbook model:", res["model_air_only"], flush=True)
    m = has_b
    for sign, name in ((1, "plus"), (-1, "minus")):
        e = carry(rho[m], ev[m], la[m], spin0[m], tailwind(sign)[m]) - ds[m]
        res[f"wind_{name}"] = stats(e)
        print(f"air + wind (direction sign {name}), parks with a bearing:", res[f"wind_{name}"], flush=True)
    sign = 1 if res["wind_plus"]["mae"] <= res["wind_minus"]["mae"] else -1
    res["directionSign"] = sign
    tw = tailwind(sign)
    # fit on even rows, score on odd rows
    rng = np.random.default_rng(7); fit = rng.random(len(rows)) < 0.5
    sub = np.where(fit)[0]; sub = sub[rng.permutation(len(sub))[:20000]]
    best = None
    for drag in np.arange(0.85, 1.61, 0.05):
        for s0 in (600, 800, 1000, 1200):
            for s1 in (20, 35, 53, 70):
                sp = np.clip(s0 + s1 * (la[sub] - 10), 500, 3200)
                e = carry(rho[sub], ev[sub], la[sub], sp, tw[sub], drag) - ds[sub]
                mae = float(np.nanmean(np.abs(e)))
                if not best or mae < best[0]: best = (mae, float(drag), s0, s1)
    _, drag, s0, s1 = best
    test = ~fit
    sp = np.clip(s0 + s1 * (la - 10), 500, 3200)
    e_fit = carry(rho[test], ev[test], la[test], sp[test], tw[test], drag) - ds[test]
    e_old = carry(rho[test], ev[test], la[test], spin0[test], tw[test]) - ds[test]
    res["fitted"] = {"drag": round(drag, 2), "spin0": s0, "spinPerDeg": s1}
    res["test_textbook"] = stats(e_old); res["test_fitted"] = stats(e_fit)
    by = {}
    for lo in (85, 95, 105):
        mm = test & (ev >= lo) & (ev < lo + 10)
        if mm.sum() > 100:
            by[f"{lo}-{lo + 10} mph"] = stats(carry(rho[mm], ev[mm], la[mm], sp[mm], tw[mm], drag) - ds[mm])
    res["test_by_ev"] = by
    # does weather matter in the data? distance residual (after EV/LA) vs air density, and vs tailwind
    resid = ds - carry(np.full_like(rho, 0.0745), ev, la, sp, np.zeros_like(ev), drag)
    A = np.vstack([np.ones_like(rho), (rho / 0.0745 - 1) * 100, tw]).T
    coef = np.linalg.lstsq(A[np.isfinite(resid)], resid[np.isfinite(resid)], rcond=None)[0]
    pred = carry(np.full_like(rho, 0.0745), 100 + 0 * ev, 28 + 0 * la, np.clip(s0 + s1 * 18, 500, 3200) + 0 * ev, 0 * ev, drag)
    res["data_per_1pct_air"] = round(float(coef[1]), 2); res["data_per_mph_tail"] = round(float(coef[2]), 2)
    print("held-out, textbook:", res["test_textbook"])
    print("held-out, fitted:", res["test_fitted"], "params", res["fitted"])
    print("by exit velo:", by)
    print(f"in the data: {coef[1]:+.2f} ft per 1% denser air, {coef[2]:+.2f} ft per mph of tailwind")
    res["generated"] = dt.date.today().isoformat()
    if upload:
        put_json(s3, "checks/carry.json.gz", res); print("wrote checks/carry.json.gz")
