import { useEffect, useMemo, useState } from "react";
import { pitchColor, pitchColorOnDark } from "../../lib/pitchColors";
import { parkKey, parkOf } from "../../lib/parks";
import { shortDate } from "../../lib/trends";
import { zonePass } from "../../lib/zonePass";
import type { PitchRow } from "../../lib/types";
import ZoneScene, { ZONE_CAMS, type ZoneCam } from "./ZoneScene";

type Src = "game" | "scrimmage" | "pen";
const SRC: [Src, string][] = [["game", "Games"], ["scrimmage", "Scrimmages"], ["pen", "Bullpens"]];
const srcOf = (r: PitchRow): Src => (r.pen ? "pen" : r.scrimmage ? "scrimmage" : "game");
const outingKey = (r: PitchRow) => (r.pen ? r.game : `${r.date}|${r.opponent}`);
const order = (r: PitchRow) => (r.inning ?? 0) * 1e6 + (r.pa ?? 0) * 1e3 + (r.pitchNo ?? 0);
const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];
const FACE: Record<string, string> = { front: "front", back: "back tip", top: "top", bottom: "bottom", "1B side": "1B side", "3B side": "3B side", "1B back edge": "1B back corner", "3B back edge": "3B back corner" };
const RESULT: Record<string, string> = { K: "Strikeout", BB: "Walk", HBP: "Hit by pitch", IBB: "Intentional walk", HomeRun: "Home run", Out: "Out", Single: "Single", Double: "Double", Triple: "Triple" };
const CALLS: Record<string, string> = { strikecalled: "Called strike", ballcalled: "Ball", balliintentional: "Int. ball", strikeswinging: "Whiff", foulball: "Foul", foulballnotfieldable: "Foul", foulballfieldable: "Foul", inplay: "In play", hitbypitch: "HBP" };
const callOf = (r: PitchRow) => (r.call ? CALLS[r.call.toLowerCase().replace(/\s+/g, "")] ?? r.call.replace(/([a-z])([A-Z])/g, "$1 $2") : "");

interface Weather { tempF: number; rh: number; windMph: number; windFromDeg: number; desc: string; airDensity: number; hour: string }
const WX = new Map<string, Weather | string>();

function useGameWeather(r: PitchRow | null) {
  const [wx, setWx] = useState<Weather | string | null>(null);
  const key = r && !r.pen && r.utc ? `${parkKey(r.game)}|${r.utc.slice(0, 13)}` : null;
  useEffect(() => {
    if (!r || r.pen) { setWx(null); return; }
    if (!r.utc) { setWx("No pitch time in the Trackman file, so no weather."); return; }
    const park = parkKey(r.game);
    if (!park || !parkOf(r.game)) { setWx("Park not on file, so no weather."); return; }
    if (WX.has(key!)) { setWx(WX.get(key!)!); return; }
    let alive = true; setWx(null);
    fetch(`/api/weather?t=${encodeURIComponent(r.utc)}&park=${park}`)
      .then(async (res) => { const j = await res.json(); const v = res.ok ? (j as Weather) : (j.error ?? `Weather lookup failed (HTTP ${res.status}).`); WX.set(key!, v); if (alive) setWx(v); })
      .catch((e: Error) => alive && setWx(e.message));
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, r?.pen]);
  return wx;
}

/** Pick any pitch from a game, scrimmage or bullpen and see it go through the 3D strike zone, with how long it was in it. */
export default function ZonePassCard({ rows, pensLoaded, onLoadPens }: { rows: PitchRow[]; pensLoaded: boolean; onLoadPens?: () => void }) {
  const have = useMemo(() => new Set(rows.map(srcOf)), [rows]);
  const [src, setSrc] = useState<Src>("game");
  const useSrc: Src = have.has(src) ? src : (SRC.find(([k]) => have.has(k))?.[0] ?? "game");
  const outs = useMemo(() => {
    const m = new Map<string, PitchRow[]>();
    for (const r of rows) if (srcOf(r) === useSrc) { const k = outingKey(r); const a = m.get(k); if (a) a.push(r); else m.set(k, [r]); }
    return [...m.entries()].map(([k, rs]) => ({ k, rs: rs.slice().sort((a, b) => order(a) - order(b) || a.id.localeCompare(b.id)) }))
      .sort((a, b) => b.rs[0].date.localeCompare(a.rs[0].date) || b.k.localeCompare(a.k));
  }, [rows, useSrc]);
  const [outK, setOutK] = useState<string | null>(null);
  const out = outs.find((o) => o.k === outK) ?? outs[0] ?? null;
  const [pid, setPid] = useState<string | null>(null);
  const pitch = out?.rs.find((r) => r.id === pid) ?? out?.rs[0] ?? null;
  const [cam, setCam] = useState<ZoneCam>("pitcher");
  const pass = useMemo(() => (pitch ? zonePass(pitch.coeffs) : null), [pitch]);
  const wx = useGameWeather(pitch);
  const label = (o: { k: string; rs: PitchRow[] }) => {
    const r = o.rs[0];
    return r.pen ? `${shortDate(r.date)} · bullpen ${o.k.slice(13, 15)}:${o.k.slice(15, 17)} (${o.rs.length})` : `${shortDate(r.date)}, ${r.date.slice(0, 4)} · vs ${r.opponent} (${o.rs.length})`;
  };
  const f = (v: number, d = 1) => v.toFixed(d).replace(/^-/, "−");

  return (
    <section className="card zp">
      <div className="sec-title">Through the zone <span className="ars-sub">pick any pitch · the gold stretch is the time it spends inside the 3D strike zone</span></div>
      <div className="zp-grid">
        <div className="zp-pick">
          <div className="segmented" role="radiogroup" aria-label="Source">
            {SRC.map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={useSrc === k} className={useSrc === k ? "is-on" : ""} disabled={!have.has(k) && !(k === "pen" && !pensLoaded && onLoadPens)}
                title={!have.has(k) ? (k === "pen" && !pensLoaded ? "Loads his bullpens too (the Games/Bullpens/Both toggle switches to Both)" : `No ${l.toLowerCase()} in these filters`) : undefined}
                onClick={() => { if (k === "pen" && !pensLoaded) onLoadPens?.(); setSrc(k); setOutK(null); setPid(null); }}>{l}</button>
            ))}
          </div>
          <label className="gp-field"><span>Outing</span>
            <select value={out?.k ?? ""} onChange={(e) => { setOutK(e.target.value); setPid(null); }}>
              {outs.map((o) => <option key={o.k} value={o.k}>{label(o)}</option>)}
            </select>
          </label>
          <div className="zp-list" role="listbox" aria-label="Pitches">
            {out?.rs.map((r, i) => (
              <button key={r.id} type="button" role="option" aria-selected={r.id === pitch?.id} className={`zp-row${r.id === pitch?.id ? " is-on" : ""}`} onClick={() => setPid(r.id)}>
                <span className="n">{i + 1}</span>
                {!r.pen && <span className="inn">{r.inning != null ? `${r.half === "Bottom" ? "B" : "T"}${r.inning}` : ""}</span>}
                {!r.pen && <span className="cnt">{r.count ?? ""}</span>}
                <span className="ty"><i style={{ background: pitchColor(r.type) }} />{r.type}</span>
                <span className="v">{r.velo.toFixed(1)}</span>
                {!r.pen && <span className="res">{callOf(r)}</span>}
              </button>
            ))}
          </div>
        </div>
        <div className="zp-3d">
          <div className="segmented zp-cams" role="radiogroup" aria-label="View">
            {(Object.keys(ZONE_CAMS) as ZoneCam[]).map((k) => <button key={k} type="button" role="radio" aria-checked={cam === k} className={cam === k ? "is-on" : ""} onClick={() => setCam(k)}>{ZONE_CAMS[k].label}</button>)}
          </div>
          <ZoneScene coeffs={pitch?.coeffs ?? null} color={pitch ? pitchColorOnDark(pitch.type) : "#ffffff"} pass={pass} cam={cam} />
          <p className="hint zp-key"><i className="g" />inside the zone <i className="in" />enters <i className="out" />leaves <i className="fr" />front edge of the plate · one ghost ball every 2 ms · drag to turn, scroll to zoom</p>
        </div>
        <div className="zp-read">
          {pitch && pass ? (
            <>
              <div className={`zp-hero${pass.inMs > 0 ? "" : " miss"}`}>
                <span>Time in the zone</span>
                <b>{pass.inMs.toFixed(1)}<small> ms</small></b>
                <p>{pass.enter && pass.exit ? <>in <em>{FACE[pass.enter.face]}</em> · out <em>{FACE[pass.exit.face]}</em></>
                  : <>missed it by <em>{pass.closestIn.toFixed(1)} in</em></>}</p>
              </div>
              {!pitch.pen && (
                <div className="zp-sec">
                  <h4>Pitch</h4>
                  <div className="zp-kv">
                    <span>Call</span><b>{callOf(pitch) || "—"}</b>
                    <span>Result</span><b className={pitch.result ? "" : "dim"}>{pitch.result ? RESULT[pitch.result] ?? pitch.result : "PA went on"}</b>
                    <span>Situation</span><b>{[pitch.inning != null && `${pitch.half === "Bottom" ? "B" : "T"}${pitch.inning}`, pitch.count, pitch.batterSide && (pitch.batterSide === "Left" ? "LHH" : "RHH")].filter(Boolean).join(" · ") || "—"}</b>
                  </div>
                </div>
              )}
              <div className="zp-sec">
                <h4>Flight</h4>
                <div className="zp-tiles">
                  <div className="w2"><span>Velo · release → plate</span><b>{pitch.velo.toFixed(1)} <i>→</i> {pass.plateMph.toFixed(1)}</b></div>
                  <div><span>Flight time</span><b>{(pass.tFront * 1000).toFixed(0)}<small> ms</small></b></div>
                  <div><span>Over plate</span><b>{pass.crossMs.toFixed(1)}<small> ms</small></b></div>
                  <div><span>VAA</span><b>{f(pass.vaa)}°</b></div>
                  <div><span>HAA</span><b>{f(pass.haa)}°</b></div>
                                    <div><span>IVB</span><b>{f(pitch.ivb)}″</b></div>
                  <div><span>HB</span><b>{f(pitch.hb)}″</b></div>
                  <div><span>Spin</span><b>{pitch.spin != null ? Math.round(pitch.spin).toLocaleString() : "—"}</b></div>
                  <div className="w3" title="Pitcher's view: + = third-base side"><span>Location · side, height</span><b>{f(pitch.side * 12)}″ side · {pitch.height.toFixed(2)}′ high</b></div>
                </div>
              </div>
              <div className="zp-sec">
                <h4>Conditions</h4>
                {pitch.pen ? <p className="zp-cond dim">Bullpen · lab or outside isn't recorded</p>
                  : typeof wx === "string" ? <p className="zp-cond dim">{wx}</p>
                  : wx ? <>
                      <p className="zp-cond">{Math.round(wx.tempF)}°F · {Math.round(wx.rh)}% RH · {Math.round(wx.windMph)} mph from {COMPASS[Math.round(wx.windFromDeg / 22.5) % 16]} · {wx.desc}</p>
                      <p className="zp-cond dim">{parkOf(pitch.game)?.name} · air {wx.airDensity.toFixed(4)} lb/ft³</p>
                    </>
                  : <p className="zp-cond dim">Loading…</p>}
              </div>
            </>
          ) : <p className="hint">{outs.length ? "Pick a pitch." : "No pitches here in these filters."}</p>}
        </div>
      </div>
    </section>
  );
}
