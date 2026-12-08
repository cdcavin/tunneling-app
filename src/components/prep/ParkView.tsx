import { useMemo, useState } from "react";
import type { PitchRow } from "../../lib/types";
import type { Coeffs } from "../../lib/physics";
import { avgCoeffs } from "../../lib/arsenalStats";
import { carryFt, flyPitch, spinForLa } from "../../lib/airsim";
import { LAB_AIR, LAB_RH, LAB_TEMP_F, PARKS } from "../../lib/parks";
import { DIMS, fenceAt, wallAt, type Dims } from "../../lib/parkDims";
import { STANDARD_AIR } from "../../lib/spin";
import { pitchColor } from "../../lib/pitchColors";
import { SCHEDULE, useTeam, type HRow } from "../../lib/hitters";

/**
 * The park drawn from above with today's wind on it, where fly balls land in this air and wind vs the lab
 * (indoors in Morgantown, no wind), and his pitch shapes in this air vs the lab.
 */
export interface Air { rho: number; windMph: number | null; windFromDeg: number | null; label: string; steady?: number | null }
const sg = (v: number, d = 0) => (Number.isFinite(v) ? `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(d)}` : "—");
const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const comp = (deg: number) => COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
const FIELD = (a: number) => (Math.abs(a) < 8 ? "center" : a < -30 ? "left" : a < 0 ? "left-center" : a > 30 ? "right" : "right-center");

/** Tailwind (mph, + = helping) along a ball hit at spray angle `ang` (° from dead center, + = right field). */
function tail(air: Air, bearing: number | null, ang: number) {
  if (air.windMph == null || air.windFromDeg == null || bearing == null) return 0;
  const toward = air.windFromDeg + 180, ball = bearing + ang;
  return air.windMph * Math.cos(((toward - ball) * Math.PI) / 180);
}

export default function ParkView({ park, air, rows, types }: { park: string; air: Air | null; rows: PitchRow[]; types: string[] }) {
  const d = DIMS[park];
  const [mode, setMode] = useState<"generic" | "hitter">("generic");
  const [team, setTeam] = useState("WES_MOU");
  const [hitter, setHitter] = useState("");
  const { rows: hrows } = useTeam(mode === "hitter" ? team : null);
  const hitters = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of hrows ?? []) if (r.la != null && r.la >= 10 && r.ev != null && r.dist != null) m.set(r.b, (m.get(r.b) ?? 0) + 1);
    return [...m.entries()].filter(([, n]) => n >= 5).sort((a, b) => b[1] - a[1]);
  }, [hrows]);
  const hk = hitters.some(([b]) => b === hitter) ? hitter : hitters[0]?.[0] ?? "";
  const balls = useMemo(() => (hrows ?? []).filter((r) => r.b === hk && r.la != null && r.la >= 10 && r.ev != null && r.dist != null && r.dir != null), [hrows, hk]);

  if (!d) return <section className="card"><div className="sec-title">Park</div><p className="hint">No dimensions on file for {PARKS[park]?.name ?? park} yet.</p></section>;
  return (
    <>
      <section className="card">
        <div className="sec-title">Park, wind and carry <span className="ars-sub">{PARKS[park]?.name} · {air?.label ?? "loading conditions"}</span></div>
        <div className="tv-pick">
          <div className="segmented">
            <button type="button" className={mode === "generic" ? "is-on" : ""} onClick={() => setMode("generic")}>Typical fly ball</button>
            <button type="button" className={mode === "hitter" ? "is-on" : ""} onClick={() => setMode("hitter")}>A hitter's fly balls</button>
          </div>
          {mode === "hitter" && <>
            <select value={team} onChange={(e) => { setTeam(e.target.value); setHitter(""); }}>
              <option value="WES_MOU">West Virginia</option>
              {SCHEDULE.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
            </select>
            <select value={hk} onChange={(e) => setHitter(e.target.value)} disabled={!hitters.length}>
              {!hitters.length && <option>{hrows ? "No hitters with 5+ fly balls" : "Loading…"}</option>}
              {hitters.map(([b, n]) => <option key={b} value={b}>{b} · {n}</option>)}
            </select>
          </>}
        </div>
        {air ? <Field d={d} air={air} mode={mode} balls={balls} /> : <p className="hint">Loading conditions…</p>}
      </section>
      {air && types.length > 0 && <ShapeVsLab rows={rows} types={types} air={air} />}
    </>
  );
}

function Field({ d, air, mode, balls }: { d: Dims; air: Air; mode: "generic" | "hitter"; balls: HRow[] }) {
  const S = 520, cx = S / 2, cy = S - 34, k = (S - 140) / 440;
  const P = (dist: number, ang: number) => { const a = (ang * Math.PI) / 180; return [cx + dist * k * Math.sin(a), cy - dist * k * Math.cos(a)] as const; };
  const fence = Array.from({ length: 91 }, (_, i) => -45 + i).map((a) => P(fenceAt(d, a), a));
  const grass = Array.from({ length: 91 }, (_, i) => -45 + i).map((a) => P(95 + 60 * Math.cos((a * Math.PI) / 180) ** 2, a));
  const windOk = air.windMph != null && air.windFromDeg != null;
  const rel = windOk && d.bearing != null ? ((air.windFromDeg! + 180 - d.bearing + 540) % 360) - 180 : null;   // where it blows toward, ° from dead center
  const typ = air.steady != null;
  const pre = typ ? "Typical: " : "";
  const post = typ ? ` (prevailing; the wind points this way ${Math.round(100 * (air.steady ?? 0))}% as much as it blows overall${(air.steady ?? 0) < 0.3 ? ", so it varies a lot day to day" : ""})` : "";
  const windText = !windOk ? "No wind data for these conditions"
    : pre + (air.windMph! < 3 ? `Calm (${Math.round(air.windMph!)} mph)`
    : rel == null ? `${Math.round(air.windMph!)} mph from the ${comp(air.windFromDeg!)} (park orientation not on file, so not drawn on the field)`
    : Math.abs(rel) <= 60 ? `${Math.round(air.windMph!)} mph blowing out to ${FIELD(rel)}`
    : Math.abs(rel) >= 120 ? `${Math.round(air.windMph!)} mph blowing in from ${FIELD(rel > 0 ? rel - 180 : rel + 180)}`
    : `${Math.round(air.windMph!)} mph across, ${rel > 0 ? "left to right" : "right to left"}`) + post;

  const generic = useMemo(() => [-40, -20, 0, 20, 40].map((ang) => {
    const lab = fenceAt(d, ang), here = lab * carryFt(air.rho, 100, 28, spinForLa(28), tail(air, d.bearing, ang)) / carryFt(LAB_AIR, 100, 28, spinForLa(28), 0);
    return { ang, lab, here, fence: fenceAt(d, ang) };
  }), [air, d]);
  const hit = useMemo(() => balls.map((r) => {
    const ang = r.dir!, sp = spinForLa(r.la!);
    const scale = carryFt(air.rho, r.ev!, r.la!, sp, tail(air, d.bearing, ang)) / carryFt(LAB_AIR, r.ev!, r.la!, sp, 0);
    const here = r.dist! * scale, f = fenceAt(d, ang), w = wallAt(d, ang).h;
    const over = (x: number) => x > f + w * 1.2;   // a ball needs roughly its wall height in extra carry to clear it
    return { ang, was: r.dist!, here, over0: over(r.dist!), over1: over(here) };
  }).filter((x) => Math.abs(x.ang) <= 45), [balls, air, d]);
  const hr0 = hit.filter((x) => x.over0).length, hr1 = hit.filter((x) => x.over1).length;

  return (
    <div className="fz-grid2b pv">
      <svg viewBox={`0 0 ${S} ${S}`} className="tv-svg pv-svg" role="img" aria-label="Park from above with wind and fly balls">
        <defs>
          <radialGradient id="pv-g" cx="50%" cy="100%" r="100%"><stop offset="0" stopColor="#2f6b3a" /><stop offset="1" stopColor="#1f4a29" /></radialGradient>
          <pattern id="pv-stripe" width="28" height="28" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="14" height="28" fill="rgba(255,255,255,.035)" /></pattern>
          <clipPath id="pv-clip"><path d={`M${cx},${cy} ${fence.map(([x, y]) => `L${x},${y}`).join(" ")} Z`} /></clipPath>
        </defs>
        <path d={`M${cx},${cy} ${fence.map(([x, y]) => `L${x},${y}`).join(" ")} Z`} fill="url(#pv-g)" />
        <path d={`M${cx},${cy} ${fence.map(([x, y]) => `L${x},${y}`).join(" ")} Z`} fill="url(#pv-stripe)" />
        <path d={fence.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join(" ")} className="pv-track" />
        <path d={`M${cx},${cy} ${grass.map(([x, y]) => `L${x},${y}`).join(" ")} Z`} className="pv-dirt" />
        {(() => { const b = 90 * k / Math.SQRT2, m = 60.5 * k; return <g className="pv-diamond">
          <path d={`M${cx},${cy} L${cx + b},${cy - b} L${cx},${cy - 2 * b} L${cx - b},${cy - b} Z`} className="pv-infgrass" />
          {[[cx + b, cy - b], [cx, cy - 2 * b], [cx - b, cy - b]].map(([x, y], i) => <rect key={i} x={x - 2.5} y={y - 2.5} width={5} height={5} transform={`rotate(45 ${x} ${y})`} fill="#f4f1e8" />)}
          <circle cx={cx} cy={cy - m} r={3.2} className="pv-mound" /><path d={`M${cx - 3},${cy - 1} h6 v-3 l-3,-3 l-3,3 z`} fill="#f4f1e8" /></g>; })()}
        <path d={fence.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join(" ")} className="pv-fence" />
        <line x1={cx} y1={cy} x2={fence[0][0]} y2={fence[0][1]} className="pv-foul" /><line x1={cx} y1={cy} x2={fence[90][0]} y2={fence[90][1]} className="pv-foul" />
        {([[-45, d.lf, "lf"], [-22.5, d.lcf, "lcf"], [0, d.cf, "cf"], [22.5, d.rcf, "rcf"], [45, d.rf, "rf"]] as const).map(([a, v, key]) => {
          if (v == null) return null; const [x, y] = P(v + 26, a); const w = wallAt(d, a);
          return <g key={key}><text x={x} y={y} className="pv-dim" textAnchor="middle">{v}</text>{(key === "lf" || key === "cf" || key === "rf") && w.known && <text x={x} y={y + 11} className="pv-wall" textAnchor="middle">{Math.round(w.h)} ft wall</text>}</g>;
        })}
        {rel != null && air.windMph! >= 3 && <g clipPath="url(#pv-clip)"><WindFlow cx={cx} cy={cy - 220 * k} span={S} rel={rel} mph={air.windMph!} /></g>}
        <defs><marker id="pv-ah2" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#eaaa00" /></marker></defs>
        {mode === "generic" && generic.map((g) => { const dlt = g.here - g.lab, [x1, y1] = P(Math.min(g.here, g.lab + 40), g.ang), [lx, ly] = P(g.lab - 34, g.ang);
          const col = Math.abs(dlt) < 2 ? "#c9d6e8" : dlt > 0 ? "#66bb6a" : "#ef5350";
          return <g key={g.ang}>
            <circle cx={x1} cy={y1} r={3.6} fill={col} stroke="#0b1424" strokeWidth={1} />
            <rect x={lx - 22} y={ly - 9} width={44} height={17} rx={8.5} className="pv-pill" style={{ stroke: col }} />
            <text x={lx} y={ly + 3.5} className="pv-pill-t" textAnchor="middle" style={{ fill: col }}>{sg(dlt)} ft</text></g>; })}
        {mode === "hitter" && hit.map((h, i) => { const [x0, y0] = P(h.was, h.ang), [x1, y1] = P(h.here, h.ang);
          return <g key={i}><circle cx={x0} cy={y0} r={1.8} fill="rgba(255,255,255,.35)" /><line x1={x0} y1={y0} x2={x1} y2={y1} stroke="rgba(234,170,0,.5)" strokeWidth={0.8} />
            <circle cx={x1} cy={y1} r={2.4} fill={h.over1 ? "#ef5350" : "#eaaa00"} /></g>; })}
        {windOk && <WindBadge x={18} y={18} rel={rel} mph={air.windMph!} from={air.windFromDeg!} typical={typ} />}
        <text x={S - 12} y={S - 10} className="pv-faces" textAnchor="end">{d.bearing != null ? `field faces ${comp(d.bearing)}` : "park orientation not on file"}</text>
      </svg>
      <div>
        <div className="sn-tile pv-wind-t"><span>Wind</span><b>{windText}</b></div>
        {mode === "generic" ? (
          <table className="ars-table fz-t"><thead><tr><th>Direction</th><th>Wall</th><th>Same ball here</th><th>Change</th></tr></thead>
            <tbody>{generic.map((g) => <tr key={g.ang}><td>{FIELD(g.ang)}</td><td>{Math.round(g.lab)} ft</td><td>{Math.round(g.here)} ft</td><td className={g.here >= g.lab ? "pos" : "neg"}>{sg(g.here - g.lab)} ft</td></tr>)}</tbody></table>
        ) : (
          <div className="sn-tile"><span>Home runs in his fly balls</span><b>{hr0} → {hr1}</b><em className="dim">{hit.length} fly balls; red = out in this air and wind</em></div>
        )}
        <p className="hint">{mode === "generic" ? "A fly ball that would just reach the wall in the lab, hit to five parts of the park: the tag says how much farther (green) or shorter (red) the same ball goes here, with this air and wind (model fitted to 15,089 D1 fly balls: lands within 18 ft on average)." : "Each fly ball he's hit (10°+ launch, Trackman), from where it actually landed (faint) to where it lands in this air and wind (gold, red = clears the fence). His real distance is scaled by the physics ratio, so it assumes his original game had lab-like air."} Wind is the forecast at 10 m along each ball's line, at about half strength (what the D1 fly balls showed); crosswind is left out. Distances: {d.src}{d.gaps === "official" ? " (all five published)" : d.gaps === "satellite" ? (d.unknown ? "" : "; left- and right-center measured off a satellite image, about ±10 ft") : "; left- and right-center not published, drawn on a curve"}. {d.note ?? ""}{!d.walls ? " Walls drawn at 10 ft (not published)." : d.walls.note ? ` Walls: ${d.walls.note}.` : ""} Lab = indoors in Morgantown, {LAB_TEMP_F}°F, {LAB_RH}% humidity, no wind.</p>
      </div>
    </div>
  );
}

/** Thin streaks drifting across the park the way the wind blows: faster and longer when it's stronger. */
function WindFlow({ cx, cy, span, rel, mph }: { cx: number; cy: number; span: number; rel: number; mph: number }) {
  const n = 34, len = 14 + Math.min(30, mph * 1.6), dur = Math.max(1.6, 9 - mph * 0.35);
  const streaks = useMemo(() => Array.from({ length: n }, (_, i) => {
    const r1 = Math.sin(i * 12.9898) * 43758.5453, r2 = Math.sin(i * 78.233) * 12345.678, r3 = Math.sin(i * 3.7) * 999.1;
    return { x: (r1 - Math.floor(r1) - 0.5) * span * 0.95, y: (r2 - Math.floor(r2) - 0.5) * span * 0.95, delay: -(r3 - Math.floor(r3)) * dur };
  }), [span, dur]);
  return (
    <g transform={`rotate(${rel} ${cx} ${cy})`} className="pv-flow" style={{ ["--pv-travel" as string]: `${-span * 0.35}px` }}>
      {streaks.map((s, i) => <line key={i} x1={cx + s.x} y1={cy + s.y + len / 2} x2={cx + s.x} y2={cy + s.y - len / 2} className="pv-streak" style={{ animationDuration: `${dur}s`, animationDelay: `${s.delay}s` }} />)}
    </g>
  );
}

/** Compact wind dial: arrow points where the wind blows on this field (up = toward center field). */
function WindBadge({ x, y, rel, mph, from, typical }: { x: number; y: number; rel: number | null; mph: number; from: number; typical: boolean }) {
  const r = 22, c = [x + r, y + r] as const;
  const label = mph < 3 ? "CALM" : rel == null ? `FROM ${comp(from)}` : Math.abs(rel) <= 60 ? `OUT TO ${FIELD(rel).toUpperCase()}` : Math.abs(rel) >= 120 ? `IN FROM ${FIELD(rel > 0 ? rel - 180 : rel + 180).toUpperCase()}` : rel > 0 ? "ACROSS, L TO R" : "ACROSS, R TO L";
  const a = rel ?? 0;
  return (
    <g className="pv-badge">
      <rect x={x - 6} y={y - 6} width={150} height={2 * r + 12} rx={10} className="pv-badge-bg" />
      <circle cx={c[0]} cy={c[1]} r={r} className="pv-dial" />
      {mph >= 3 && <g transform={`rotate(${a} ${c[0]} ${c[1]})`}><path d={`M${c[0]},${c[1] - r + 5} l7,12 h-4.5 v${r + 4} h-5 v${-(r + 4)} h-4.5 z`} className="pv-dial-arrow" /></g>}
      <text x={x + 2 * r + 10} y={y + r - 2} className="pv-badge-mph">{Math.round(mph)}<tspan className="pv-badge-unit"> mph</tspan></text>
      <text x={x + 2 * r + 10} y={y + r + 13} className="pv-badge-lbl">{label}{typical ? " · TYPICAL" : ""}</text>
    </g>
  );
}

function ShapeVsLab({ rows, types, air }: { rows: PitchRow[]; types: string[]; air: Air }) {
  const [x5, setX5] = useState(false);
  const pts = useMemo(() => types.map((t) => {
    const c: Coeffs | null = avgCoeffs(rows.filter((r) => r.type === t)); if (!c) return null;
    const lab = flyPitch(c, STANDARD_AIR, LAB_AIR), here = flyPitch(c, STANDARD_AIR, air.rho);
    return lab && here ? { t, lab, here } : null;
  }).filter((x): x is NonNullable<typeof x> => !!x), [rows, types, air]);
  const S = 360, P = 32, lim = 25, X = (v: number) => P + ((v + lim) / (2 * lim)) * (S - 2 * P), Y = (v: number) => S - P - ((v + lim) / (2 * lim)) * (S - 2 * P);
  const m = x5 ? 5 : 1;
  return (
    <section className="card">
      <div className="sec-title">His shapes here vs the lab <span className="ars-sub">average pitch of each type re-flown in {air.label}</span></div>
      <div className="fz-grid2b">
        <figure className="chart">
          <svg viewBox={`0 0 ${S} ${S}`} role="img" aria-label="Movement in these conditions vs the lab">
            <rect className="sp-bg" x={P} y={P} width={S - 2 * P} height={S - 2 * P} />
            {[-20, -15, -10, -5, 5, 10, 15, 20].map((v) => <g key={v}><line className="sp-grid-l" x1={X(v)} x2={X(v)} y1={P} y2={S - P} /><line className="sp-grid-l" x1={P} x2={S - P} y1={Y(v)} y2={Y(v)} /><text className="sp-tick" x={X(v)} y={S - P + 11} textAnchor="middle">{v}</text><text className="sp-tick" x={P - 3} y={Y(v) + 3} textAnchor="end">{v}</text></g>)}
            <line className="sp-axis-l" x1={X(0)} x2={X(0)} y1={P} y2={S - P} /><line className="sp-axis-l" x1={P} x2={S - P} y1={Y(0)} y2={Y(0)} />
            {pts.map(({ t, lab, here }) => { const hx = lab.hbIn + (here.hbIn - lab.hbIn) * m, hy = lab.ivbIn + (here.ivbIn - lab.ivbIn) * m; return <g key={t}>
              <circle cx={X(lab.hbIn)} cy={Y(lab.ivbIn)} r={4.5} fill="none" stroke={pitchColor(t)} strokeWidth={1.6} />
              <line x1={X(lab.hbIn)} y1={Y(lab.ivbIn)} x2={X(hx)} y2={Y(hy)} stroke={pitchColor(t)} strokeWidth={1.2} />
              <circle cx={X(hx)} cy={Y(hy)} r={3.2} fill={pitchColor(t)} /></g>; })}
            <text className="mvmt-side" x={P + 2} y={P - 8}>IVB ▲ · HB → (Trackman sign) · inches</text>
          </svg>
          <div className="sp-key"><span><i style={{ border: "1.5px solid #fff", background: "transparent" }} />Lab</span><span><i style={{ background: "#fff" }} />Here</span>
            <label className="finder-check"><input type="checkbox" checked={x5} onChange={(e) => setX5(e.target.checked)} />Stretch the change ×5 to see it</label></div>
        </figure>
        <table className="ars-table fz-t"><thead><tr><th>Pitch</th><th>IVB</th><th>HB</th><th>Plate velo</th></tr></thead>
          <tbody>{pts.map(({ t, lab, here }) => <tr key={t}><td><i className="cmd-dotkey" style={{ background: pitchColor(t) }} />{t}</td><td>{sg(here.ivbIn - lab.ivbIn, 2)}″</td><td>{sg(here.hbIn - lab.hbIn, 2)}″</td><td>{sg(here.plateMph - lab.plateMph, 1)} mph</td></tr>)}</tbody></table>
      </div>
      <p className="hint">Air only (wind barely moves a pitch over 60 ft). The change is usually under an inch, which is why the ×5 option is there; the table has the real numbers.</p>
    </section>
  );
}
