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
const FACE_TXT: Record<string, string> = { front: "the front", back: "the back tip", top: "the top", bottom: "the bottom", "1B side": "the 1B side", "3B side": "the 3B side",
  "1B back edge": "the angled back edge on the 1B side", "3B back edge": "the angled back edge on the 3B side" };
const CALLS: Record<string, string> = { strikecalled: "Called strike", ballcalled: "Ball", balliintentional: "Int. ball", strikeswinging: "Whiff", foulball: "Foul", foulballnotfieldable: "Foul", foulballfieldable: "Foul", inplay: "In play", hitbypitch: "HBP" };
const callTxt = (r: PitchRow) => r.result ?? (r.call ? CALLS[r.call.toLowerCase().replace(/\s+/g, "")] ?? r.call.replace(/([a-z])([A-Z])/g, "$1 $2") : "");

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
export default function ZonePassCard({ rows, pensLoaded }: { rows: PitchRow[]; pensLoaded: boolean }) {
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
              <button key={k} type="button" role="radio" aria-checked={useSrc === k} className={useSrc === k ? "is-on" : ""} disabled={!have.has(k)}
                title={!have.has(k) ? (k === "pen" && !pensLoaded ? "Turn on Bullpens or Both at the top to pick bullpen pitches" : `No ${l.toLowerCase()} in these filters`) : undefined}
                onClick={() => { setSrc(k); setOutK(null); setPid(null); }}>{l}</button>
            ))}
          </div>
          {!pensLoaded && <p className="hint">Bullpens: switch the top toggle to Bullpens or Both.</p>}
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
                {!r.pen && <span className="res">{callTxt(r)}</span>}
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
              <div className="zp-big"><span>Time in the zone</span>
                <b className={pass.inMs > 0 ? "gold" : "na"}>{pass.inMs > 0 ? <>{pass.inMs.toFixed(1)} <small>ms</small></> : "Never in it"}</b>
                {pass.enter && pass.exit && <em>in through {FACE_TXT[pass.enter.face]}, out {FACE_TXT[pass.exit.face]}</em>}
                {!pass.enter && <em>It crossed {pass.crossMs.toFixed(1)} ms over the plate without being in the zone.</em>}
              </div>
              <dl className="zp-dl">
                <dt title="Release to the plate's front edge">Flight time</dt><dd>{(pass.tFront * 1000).toFixed(0)} ms</dd>
                <dt title="Front edge of the plate to the back tip">Over the plate</dt><dd>{pass.crossMs.toFixed(1)} ms</dd>
                <dt>Velo</dt><dd>{pitch.velo.toFixed(1)} <small>release</small> · {pass.plateMph.toFixed(1)} <small>at plate</small></dd>
                <dt title="Vertical / horizontal approach angle at the front of the plate">VAA / HAA</dt><dd>{f(pass.vaa)}° / {f(pass.haa)}°</dd>
                <dt title="Induced vertical / horizontal break">IVB / HB</dt><dd>{f(pitch.ivb)} / {f(pitch.hb)} in</dd>
                <dt>Spin</dt><dd>{pitch.spin != null ? `${Math.round(pitch.spin).toLocaleString()} rpm` : "—"}</dd>
                <dt title="Pitcher's view: + = third-base side">Location</dt><dd>{f(pitch.side * 12, 1)} in side · {pitch.height.toFixed(2)} ft high</dd>
                {!pitch.pen && <><dt>Situation</dt><dd>{[pitch.count, pitch.batterSide && `vs ${pitch.batterSide === "Left" ? "LHH" : "RHH"}`, callTxt(pitch)].filter(Boolean).join(" · ")}</dd></>}
                <dt>Weather</dt>
                <dd>{pitch.pen ? "Bullpen: the pen file doesn't say lab or outside, so no weather."
                  : typeof wx === "string" ? wx
                  : wx ? `${Math.round(wx.tempF)}°F · ${Math.round(wx.rh)}% humidity · wind ${Math.round(wx.windMph)} mph from the ${COMPASS[Math.round(wx.windFromDeg / 22.5) % 16]} · ${wx.desc}`
                  : "Loading…"}</dd>
                {wx && typeof wx !== "string" && !pitch.pen && <><dt title="Thinner air = less drag and less movement">Air density</dt><dd>{wx.airDensity.toFixed(4)} lb/ft³ <small>{parkOf(pitch.game)?.name}</small></dd></>}
              </dl>
            </>
          ) : <p className="hint">{outs.length ? "Pick a pitch." : "No pitches here in these filters."}</p>}
        </div>
      </div>
    </section>
  );
}
