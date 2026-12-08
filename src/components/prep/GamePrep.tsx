import { useEffect, useMemo, useState } from "react";
import PitcherFinder from "../PitcherFinder";
import FilterPanel from "../FilterPanel";
import { applyFilters, type Filters } from "../../lib/filters";
import { arsenalLines, avgCoeffs } from "../../lib/arsenalStats";
import { flyBallFt, flyPitch } from "../../lib/airsim";
import { HOME_KEY, LAB_AIR, PARKS } from "../../lib/parks";
import { STANDARD_AIR } from "../../lib/spin";
import { pitchColor } from "../../lib/pitchColors";
import { compass, type Weather } from "../SpinCard";
import type { IndexFile, Pitcher } from "../../lib/types";
import WeatherImpact from "../WeatherImpact";
import HitterScout from "./HitterScout";
import ParkView, { type Air } from "./ParkView";
import { DIMS } from "../../lib/parkDims";

/** Typical game-time air by month at each Big 12 park (pipeline/park_climate.py, served at /data/parks_climate.json). */
interface ClimMonth { tempF: number; tempLo?: number; tempHi?: number; rh: number; hPa: number; windMph: number; rho: number; windFromDeg?: number; windSteady?: number; windPrevMph?: number; windP90?: number; gustMph?: number; gustP90?: number; rainPct?: number; dirSpread?: number }
interface Climate { parks: Record<string, { team: string; elevationM?: number; months: Record<string, ClimMonth> }> }
let climP: Promise<Climate> | null = null;
function useClimate() {
  const [c, setC] = useState<Climate | null>(null);
  useEffect(() => {
    climP ??= fetch("/data/parks_climate.json").then((r) => (r.ok ? r.json() : { parks: {} })).catch(() => ({ parks: {} }));
    let alive = true; climP.then((d) => { if (alive) setC(d); }); return () => { alive = false; };
  }, []);
  return c;
}

/** Eastern-time date + "HH:MM" → ISO UTC, using the real New York offset on that date (handles daylight time). */
function easternToUtc(date: string, time: string): string | null {
  const [y, mo, d] = date.split("-").map(Number), [h, mi] = time.split(":").map(Number);
  if (![y, mo, d, h, mi].every(Number.isFinite)) return null;
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(guess)).reduce<Record<string, string>>((a, p) => ((a[p.type] = p.value), a), {});
  const asNy = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
  return new Date(guess + (guess - asNy)).toISOString();
}

const PARK_LIST = Object.entries(PARKS).filter(([k]) => k !== "monogaliacounty").sort((a, b) => a[1].name.localeCompare(b[1].name));
const sg = (v: number, d = 1) => (Number.isFinite(v) ? `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(d)}` : "—");
const today = () => new Date().toISOString().slice(0, 10);

interface Props { data: IndexFile; pitcherId: string; onPitcher: (id: string) => void; pitcher: Pitcher | null; loading: boolean; filters: Filters; onFilters: (f: Filters) => void }

export default function GamePrep({ data, pitcherId, onPitcher, pitcher, loading, filters, onFilters }: Props) {
  const [view, setView] = useState<"hitters" | "weather">("hitters");
  const [park, setPark] = useState(HOME_KEY);
  const [date, setDate] = useState(today);
  const [time, setTime] = useState("18:30");
  const [wx, setWx] = useState<Weather | null>(null);
  const [wxErr, setWxErr] = useState<string | null>(null);
  const [src, setSrc] = useState<"forecast" | "typical" | "past">("forecast");
  const [pastGame, setPastGame] = useState("");
  const clim = useClimate();
  const rows = useMemo(() => (pitcher ? applyFilters(pitcher.pitches, filters) : []), [pitcher, filters]);
  const lines = useMemo(() => arsenalLines(rows), [rows]);
  const month = String(Number(date.slice(5, 7)));

  useEffect(() => {
    const utc = easternToUtc(date, time);
    setWx(null); setWxErr(null);
    if (!utc) return;
    let alive = true;
    fetch(`/api/weather?t=${encodeURIComponent(utc)}&park=${park}`)
      .then(async (r) => { const j = await r.json(); if (!alive) return; if (r.ok) setWx(j as Weather); else setWxErr(j.error ?? `HTTP ${r.status}`); })
      .catch((e: Error) => alive && setWxErr(e.message));
    return () => { alive = false; };
  }, [park, date, time]);

  // Forecast when there is one; otherwise the park's typical air for that month (Big 12 parks only).
  const typical = clim?.parks[park]?.months[month];
  const homeTypical = clim?.parks[HOME_KEY]?.months[month];
  const air = src === "typical" ? typical?.rho ?? null : wx?.airDensity ?? (src === "forecast" ? typical?.rho ?? null : null);
  const baseAir = homeTypical?.rho ?? LAB_AIR;
  const baseLabel = homeTypical ? `a typical ${new Date(2026, Number(month) - 1, 1).toLocaleString("en-US", { month: "long" })} game at Kendrick` : "indoors in the lab";

  const effects = useMemo(() => {
    if (air == null) return [];
    return lines.map((l) => {
      const c = avgCoeffs(rows.filter((r) => r.type === l.type));
      if (!c) return { l, e: null };
      const base = flyPitch(c, STANDARD_AIR, baseAir), here = flyPitch(c, STANDARD_AIR, air);
      if (!base || !here) return { l, e: null };
      return { l, e: { velo: here.plateMph - base.plateMph, vert: (here.ivbIn - base.ivbIn) * Math.sign(l.ivb || 1), horz: (here.hbIn - base.hbIn) * Math.sign(l.hb || 1), flight: (here.flightS - base.flightS) * 1000 } };
    });
  }, [lines, rows, air, baseAir]);
  const fly = air != null ? 400 * (flyBallFt(air) / flyBallFt(baseAir) - 1) : null;
  const pastOuts = useMemo(() => {
    const g = new Map<string, { game: string; date: string; utc: string; park: string; opp: string }>();
    for (const r of pitcher?.pitches ?? []) {
      if (!r.utc || r.pen || g.has(r.game)) continue;
      const k = String(r.game).replace(/^\d{8}-/, "").replace(/-\d+$/, "").replace(/-Private$/i, "").toLowerCase().replace(/[^a-z0-9]/g, "");
      if (PARKS[k]) g.set(r.game, { game: r.game, date: r.date, utc: r.utc, park: k, opp: r.opponent });
    }
    return [...g.values()].sort((a, b) => b.date.localeCompare(a.date));
  }, [pitcher]);
  const pickPast = (game: string) => {
    const o = pastOuts.find((x) => x.game === game); if (!o) return;
    setPastGame(game); setPark(o.park); setDate(o.date);
    const iso = o.utc.trim().replace(" ", "T"); const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : iso + "Z");
    if (Number.isFinite(ms)) setTime(new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "America/New_York" }));
  };
  const airInfo: Air | null = air == null ? null : src === "typical" || !wx
    ? { rho: air, windMph: typical?.windPrevMph ?? null, windFromDeg: typical?.windFromDeg ?? null, steady: typical?.windSteady ?? null,
        gustMph: typical?.gustMph != null && typical.windPrevMph != null ? typical.windPrevMph + (typical.gustMph - typical.windMph) : null, dirSpread: typical?.dirSpread ?? null,
        label: `typical ${new Date(2026, Number(month) - 1, 1).toLocaleString("en-US", { month: "long" })} at this park${typical ? ` (${Math.round(typical.tempF)}°F)` : ""}` }
    : { rho: air, windMph: wx.windMph, windFromDeg: wx.windFromDeg, gustMph: wx.gustMph ?? null, dirSpread: wx.dirSpread ?? null, label: `${src === "past" ? "that game's" : "forecast"} ${Math.round(wx.tempF)}°F, ${Math.round(wx.windMph)} mph ${compass(wx.windFromDeg)}` };

  const gameControls = (
    <>
      <div className="gp-step"><span className="gp-num">1</span><span>Conditions from</span>
        <div className="segmented gp-src" role="radiogroup" aria-label="Conditions">
          {([["forecast", "Forecast"], ["typical", "Typical month"], ["past", "One of his past outings"]] as const).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={src === k} className={src === k ? "is-on" : ""} onClick={() => setSrc(k)}>{l}</button>)}
        </div>
      </div>
      {src === "past" ? (
        <div className="gp-step"><span className="gp-num">2</span>
          <label className="gp-field"><span>His outing (sets the park, date and time)</span>
            <select value={pastGame} onChange={(e) => pickPast(e.target.value)}>
              <option value="">Pick an outing</option>
              {pastOuts.map((o) => <option key={o.game} value={o.game}>{o.date} · {o.opp} · {PARKS[o.park].name}</option>)}
            </select>
          </label>
          {pastGame && <span className="hint">{PARKS[park]?.name} · {date} · {time} ET</span>}
        </div>
      ) : (
        <div className="gp-step"><span className="gp-num">2</span>
          <label className="gp-field"><span>Park</span>
            <select value={park} onChange={(e) => setPark(e.target.value)}>
              <optgroup label="2027 schedule + Big 12 (full park drawing)">{PARK_LIST.filter(([k]) => DIMS[k]).map(([k, p]) => <option key={k} value={k}>{p.name} · {p.city}</option>)}</optgroup>
              <optgroup label="Other parks (weather only)">{PARK_LIST.filter(([k]) => !DIMS[k]).map(([k, p]) => <option key={k} value={k}>{p.name} · {p.city}</option>)}</optgroup>
            </select>
          </label>
          <label className="gp-field"><span>Date</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label>
          {src === "forecast" && <label className="gp-field"><span>First pitch (Eastern)</span><input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>}
          <span className="hint">{src === "forecast" ? "Forecasts reach about 16 days out; past that, the park's typical weather for the month is used." : "10-year average at game time for that month."}</span>
        </div>
      )}
    </>
  );

  return (
    <div className="layout ars-layout">
      <aside className="panel left" aria-label="Pitcher">
        <section>
          <div className="sec-title">Pitcher</div>
          <PitcherFinder pitchers={data.pitchers} value={pitcherId} onChange={onPitcher} />
          {loading && <p className="hint">Loading pitches…</p>}
        </section>
        {pitcher && <section className="dfilter-sec"><FilterPanel all={pitcher.pitches} selected={rows.length} filters={filters} onChange={onFilters} /></section>}
      </aside>
      <main className="ars-main gp-main">
        <div className="tv-tabs" role="tablist" aria-label="Game prep views">
          <button type="button" role="tab" aria-selected={view === "hitters"} className={view === "hitters" ? "is-on" : ""} onClick={() => setView("hitters")}>Opponent hitters</button>
          <button type="button" role="tab" aria-selected={view === "weather"} className={view === "weather" ? "is-on" : ""} onClick={() => setView("weather")}>Weather &amp; park</button>
        </div>
        {view === "hitters" && <HitterScout />}
        {view === "weather" && <>
        <section className="card gp-bar">{gameControls}</section>
        <section className="card gp-wx">
          <div className="sec-title">Weather &amp; park <span className="ars-sub">{PARKS[park]?.name}, {PARKS[park]?.city}{PARKS[park]?.roof && " · retractable roof (assumes open)"}</span></div>
          {src === "typical" && typical ? (
            <div className="gp-wx-row">
              <div><b>{Math.round(typical.tempF)}°F</b><span>{typical.tempLo != null && typical.tempHi != null ? `usually ${Math.round(typical.tempLo)}–${Math.round(typical.tempHi)}°F` : "temperature"}</span></div>
              <div><b>{Math.round(typical.rh)}%</b><span>humidity</span></div>
              <div><b>{Math.round(typical.hPa)} hPa</b><span>pressure</span></div>
              <div><b>{Math.round(typical.windMph)} mph</b><span>{typical.windP90 != null ? `wind; 1 in 10 hours ${Math.round(typical.windP90)}+` : "wind"}</span></div>
              {typical.gustMph != null && <div><b>{Math.round(typical.gustMph)} mph</b><span>{typical.gustP90 != null ? `gusts; 1 in 10 hours ${Math.round(typical.gustP90)}+` : "gusts"}</span></div>}
              {typical.rainPct != null && <div><b>{Math.round(typical.rainPct)}%</b><span>of game hours with rain</span></div>}
              <div><b>{clim?.parks[park]?.elevationM != null ? `${Math.round(clim.parks[park].elevationM! * 3.281).toLocaleString()} ft` : "—"}</b><span>elevation</span></div>
              <div><b>{sg((typical.rho / baseAir - 1) * 100)}%</b><span>air density vs {baseLabel}</span></div>
            </div>
          ) : wx ? (
            <div className="gp-wx-row">
              <div><b>{Math.round(wx.tempF)}°F</b><span>{wx.desc}</span></div>
              <div><b>{Math.round(wx.rh)}%</b><span>humidity</span></div>
              <div><b>{Math.round(wx.pressureHpa)} hPa</b><span>pressure</span></div>
              <div><b>{Math.round(wx.windMph)} mph {compass(wx.windFromDeg)}</b><span>wind (from)</span></div>
              {wx.gustMph != null && <div><b>{Math.round(wx.gustMph)} mph</b><span>gusts{wx.gustMaxMph != null && wx.gustMaxMph > wx.gustMph + 2 ? `, up to ${Math.round(wx.gustMaxMph)} during the game` : ""}</span></div>}
              {wx.dirSpread != null && wx.windMph >= 3 && <div><b>±{wx.dirSpread}°</b><span>direction swing over the game</span></div>}
              <div><b>{wx.elevationM != null ? `${Math.round(wx.elevationM * 3.281).toLocaleString()} ft` : "—"}</b><span>elevation</span></div>
              <div><b>{sg((wx.airDensity / baseAir - 1) * 100)}%</b><span>air density vs {baseLabel}</span></div>
            </div>
          ) : typical ? (
            <p className="hint">{src === "typical" ? "Typical weather." : `No forecast for that date (${wxErr && /400|404/.test(wxErr) ? "forecasts only reach about 16 days out" : wxErr ?? "loading"}).`} Using {PARKS[park]?.name}'s typical game-time air for this month: {Math.round(typical.tempF)}°F, {Math.round(typical.rh)}% humidity, air {sg((typical.rho / baseAir - 1) * 100)}% vs {baseLabel}.</p>
          ) : <p className="hint">{wxErr ? `No forecast for that date (forecasts only reach about 16 days out), and no typical weather on file for this park yet.` : "Loading the forecast…"}</p>}
        </section>

        <ParkView park={park} air={airInfo} rows={rows} types={lines.map((l) => l.type)} />

        {pitcher && air != null && (
          <section className="card">
            <div className="sec-title">What the air does to his pitches <span className="ars-sub">his average pitch of each type, flown in this air vs {baseLabel}</span></div>
            <div className="ars-table-wrap">
              <table className="ars-table">
                <thead><tr>
                  <th>Pitch</th>
                  <th title="Change in speed when it reaches the plate (thinner air = less drag = more velo)">Plate velo</th>
                  <th title="Change in vertical break, in. + = more of the break this pitch already has (more ride on a fastball, more drop on a curveball)">Vert break</th>
                  <th title="Change in horizontal break, in. + = more of the break this pitch already has">Horz break</th>
                  <th title="Change in time from release to the plate, milliseconds">Flight time</th>
                </tr></thead>
                <tbody>
                  {effects.map(({ l, e }) => (
                    <tr key={l.type}>
                      <th scope="row"><i style={{ background: pitchColor(l.type) }} />{l.type}</th>
                      <td>{e ? `${sg(e.velo)} mph` : "—"}</td>
                      <td>{e ? `${sg(e.vert)}″` : "—"}</td>
                      <td>{e ? `${sg(e.horz)}″` : "—"}</td>
                      <td>{e ? `${sg(e.flight, 0)} ms` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {fly != null && <p className="gp-fly">A fly ball that goes 400 ft in {baseLabel} goes about <b>{Math.round(400 + fly)} ft</b> here ({sg(fly, 0)} ft), from the air alone.</p>}
            <p className="hint">Air only: thinner air (heat, humidity, altitude, low pressure) means less drag and less spin-driven break; thicker air the opposite. Spin rate and axis don't change with the weather, only how much movement the spin produces. Wind isn't included in the pitch numbers.</p>
          </section>
        )}
        {pitcher && rows.length > 0 && (
          <section className="card">
            <div className="sec-title">How the weather changed his stuff <span className="ars-sub">each of his past outings, against the lab</span></div>
            <WeatherImpact rows={rows} focusType={lines[0]?.type ?? ""} />
          </section>
        )}
        </>}
      </main>
    </div>
  );
}
