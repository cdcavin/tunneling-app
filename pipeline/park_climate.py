"""Typical game-time weather by month at every Big 12 park and every 2027 schedule park, saved to R2 as parks_climate.json.gz for the app.

Source: Open-Meteo historical archive (ERA5), hourly, at each park's coordinates (src/lib/parks.ts), 2016-2025.
Game time = noon to 8 pm local, the same window the lab's pressure baseline uses. Months Feb-Jun.
Per park and month: medians of temperature, humidity, surface pressure, wind, gusts; % of game hours with rain (>=0.1 mm);
median direction spread over 4-hour game windows (speed-weighted circular SD, same as the app's forecast); the 10th/90th percentile temperature;
and the median air density of the individual hours (lb/ft^3, same formula as airDensityLb in parks.ts).
"""
import json, math, os, statistics as st, sys, time, urllib.request
import datetime as dt

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

# key in src/lib/parks.ts -> (team, lat, lon). Keep in step with BIG12 there.
PARKS = {
    "westvirginia": ("West Virginia", 39.6442, -79.9964),
    "uarizona": ("Arizona", 32.2133, -110.9192),
    "phoenixmunicipal": ("Arizona State", 33.4489, -111.9556),
    "baylor": ("Baylor", 31.5508, -97.1078),
    "brighamyoung": ("BYU", 40.255, -111.6525),
    "ucincinnati": ("Cincinnati", 39.1301, -84.5137),
    "uofhouston": ("Houston", 29.7267, -95.3452),
    "kansasuniversity": ("Kansas", 38.953, -95.2529),
    "kansasstate": ("Kansas State", 39.19917, -96.59708),
    "okstate": ("Oklahoma State", 36.131, -97.0688),
    "tcu": ("TCU", 32.70314, -97.37247),
    "danlawfield": ("Texas Tech", 33.5886, -101.8767),
    "johneulianopark": ("UCF", 28.6094, -81.1961),
    "utah": ("Utah", 40.7531, -111.8444),
    # 2027 non-conference schedule parks
    "cofc": ("College of Charleston", 32.795308, -79.902159),
    "espnwws": ("Orlando Baseball Classic", 28.3378, -81.5567),
    "coastal": ("Coastal Carolina", 33.7935, -79.0152),
    "uscupstate": ("USC Upstate", 35.003968, -81.970142),
    "maryland": ("Maryland", 38.98917, -76.94417),
    "jackcookfield": ("Marshall", 38.428118, -82.42018),
    "gomart": ("Marshall (Charleston, WV)", 38.349028, -81.625111),
    "charlescost": ("Pitt", 40.4452, -79.9662),
    "lubranopark": ("Penn State", 40.81194, -77.85083),
    "hagerstownballpark": ("Virginia (Hagerstown)", 39.6406, -77.7239),
}
YEARS = (2016, 2025)
MONTHS = (2, 3, 4, 5, 6)
HOURS = range(12, 21)          # noon through the 8 pm hour, local


def density(temp_f, rh, hpa):
    tc = (temp_f - 32) * 5 / 9; tk = tc + 273.15
    pv = rh / 100 * 6.1078 * 10 ** (7.5 * tc / (tc + 237.3))
    return ((hpa - pv) * 100 / (287.058 * tk) + pv * 100 / (461.495 * tk)) * 0.062428


def fetch(lat, lon):
    q = (f"latitude={lat}&longitude={lon}&start_date={YEARS[0]}-01-01&end_date={YEARS[1]}-12-31&timezone=auto"
         "&temperature_unit=fahrenheit&wind_speed_unit=mph"
         "&hourly=temperature_2m,relative_humidity_2m,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation")
    url = "https://archive-api.open-meteo.com/v1/archive?" + q
    for attempt in range(5):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "wvu-tunneling park climate"}), timeout=120) as r:
                return json.load(r)
        except Exception as e:
            print(f"  retry {attempt + 1}: {e}"); time.sleep(20 * (attempt + 1))
    raise SystemExit("Open-Meteo archive unreachable")


def pct(xs, p):
    xs = sorted(xs); k = (len(xs) - 1) * p; f = math.floor(k)
    return xs[f] + (xs[min(f + 1, len(xs) - 1)] - xs[f]) * (k - f)


def run(upload=True):
    out = {}
    for key, (team, lat, lon) in PARKS.items():
        print(f"{team} ({key})")
        d = fetch(lat, lon); h = d["hourly"]
        by = {m: [] for m in MONTHS}
        days = {}
        gu = h.get("wind_gusts_10m") or [None] * len(h["time"]); pr = h.get("precipitation") or [None] * len(h["time"])
        for t, tf, rh, p, w, wd, g, rn in zip(h["time"], h["temperature_2m"], h["relative_humidity_2m"], h["surface_pressure"], h["wind_speed_10m"], h["wind_direction_10m"], gu, pr):
            if None in (tf, rh, p): continue
            ts = dt.datetime.fromisoformat(t)
            if ts.month in by and ts.hour in HOURS:
                by[ts.month].append((tf, rh, p, w if w is not None else float("nan"), density(tf, rh, p), wd if wd is not None else float("nan"),
                                     g if g is not None else float("nan"), rn if rn is not None else float("nan")))
                if w is not None and wd is not None: days.setdefault((ts.month, ts.date()), []).append((ts.hour, w, wd))
        spreads = {m: [] for m in MONTHS}
        for (m, _), hs in days.items():
            hs.sort()
            for k in range(len(hs) - 3):
                win = hs[k:k + 4]
                if win[-1][0] - win[0][0] != 3: continue
                sw = sum(v for _, v, _ in win)
                if sw <= 0: continue
                ux = sum(v * math.sin(math.radians(d_)) for _, v, d_ in win); uy = sum(v * math.cos(math.radians(d_)) for _, v, d_ in win)
                R = min(1.0, math.hypot(ux, uy) / sw)
                spreads[m].append(math.degrees(math.sqrt(-2 * math.log(max(R, 1e-6)))))
        months = {}
        for m, xs in by.items():
            if not xs: continue
            col = lambda i: [x[i] for x in xs if not math.isnan(x[i])]
            months[str(m)] = {"tempF": round(st.median(col(0)), 1), "tempLo": round(pct(col(0), 0.1), 1), "tempHi": round(pct(col(0), 0.9), 1),
                              "rh": round(st.median(col(1)), 1), "hPa": round(st.median(col(2)), 1), "windMph": round(st.median(col(3)), 1),
                              "rho": round(st.median(col(4)), 6), "n": len(xs)}
            if col(3): months[str(m)]["windP90"] = round(pct(col(3), 0.9), 1)
            if col(6): months[str(m)].update(gustMph=round(st.median(col(6)), 1), gustP90=round(pct(col(6), 0.9), 1))
            if col(7): months[str(m)]["rainPct"] = round(100 * sum(1 for v in col(7) if v >= 0.1) / len(col(7)), 1)
            if spreads[m]: months[str(m)]["dirSpread"] = round(st.median(spreads[m]))
            # prevailing wind: average of the wind as arrows (speed x direction); steadiness = how much of the wind points that way
            ws = [(x[3], x[5]) for x in xs if not math.isnan(x[3]) and not math.isnan(x[5])]
            if ws:
                ux = sum(v * math.sin(math.radians(d_)) for v, d_ in ws) / len(ws); uy = sum(v * math.cos(math.radians(d_)) for v, d_ in ws) / len(ws)
                mean_sp = sum(v for v, _ in ws) / len(ws)
                months[str(m)].update(windFromDeg=round((math.degrees(math.atan2(ux, uy)) + 360) % 360), windSteady=round(math.hypot(ux, uy) / mean_sp, 2) if mean_sp else 0,
                                      windPrevMph=round(math.hypot(ux, uy), 1))
            print(f"  {m}: {months[str(m)]}")
        out[key] = {"team": team, "elevationM": d.get("elevation"), "tz": d.get("timezone"), "months": months}
        time.sleep(3)
    doc = {"generated": dt.datetime.utcnow().isoformat(timespec="seconds") + "Z", "years": list(YEARS),
           "hours": [HOURS.start, HOURS.stop - 1], "parks": out}
    if upload:
        from sync import r2, put_json
        put_json(r2(), "parks_climate.json.gz", doc)
        print(f"uploaded parks_climate.json.gz ({len(out)} parks)")
    else:
        print(json.dumps(doc)[:2000])


if __name__ == "__main__":
    run(upload=os.environ.get("MODE") == "climate")
