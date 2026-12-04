import { useEffect, useMemo, useState } from "react";
import { pitchColor } from "../../lib/pitchColors";
import { countOutcomes } from "../../lib/outcomes";
import { tally } from "../../lib/sequencing";
import { cell, flagsAt, METS, releaseRead, shapeRead, type Flag } from "../../lib/monitor";
import { releaseOf } from "../../lib/arsenalStats";
import { pinColor, pinLabel, shortDate, type Axis, type Outing, type Pin } from "../../lib/trends";
import type { PitchRow } from "../../lib/types";
import TrendChart from "./TrendChart";

export const outKey = (r: PitchRow) => (r.pen ? r.game : `${r.date}|${r.opponent}`);
export const BASES: [number | null, string][] = [[5, "Last 5"], [10, "Last 10"], [20, "Last 20"], [null, "All before"]];
const LEVEL: Record<Flag["level"], [string, string]> = { watch: ["Watch", "p-red"], check: ["Check", "p-amb"], up: ["Up", "p-grn"] };
const ARROW = { Normal: "●", Up: "▲", Down: "▼", "Well up": "▲", "Well down": "▼" } as const;

interface Rates { whiff: number | null; csw: number | null; chase: number | null; zone: number | null; hard: number | null; k: number | null; bb: number | null; usage?: number | null }
function rates(rs: PitchRow[]): Rates {
  const t = tally(rs), o = countOutcomes(rs), r = (a: number, b: number) => (b ? a / b : null);
  return { whiff: r(t.whiffs, t.swings), csw: r(t.called + t.whiffs, t.n), chase: r(t.chases, t.ooz), zone: r(t.zone, t.n), hard: r(t.hard, t.evN), k: r(o.k, o.pa), bb: r(o.bb, o.pa) };
}
const RT: [keyof Rates, string, 1 | -1, string][] = [["whiff", "Whiff%", 1, "Misses ÷ swings"], ["csw", "CSW%", 1, "Called strikes + whiffs ÷ pitches"], ["chase", "Chase%", 1, "Swings out of the zone ÷ pitches out of the zone"],
  ["zone", "Zone%", 1, "Pitches in the zone ÷ pitches"], ["hard", "Hard-hit%", -1, "Balls in play 95+ mph ÷ balls in play"], ["k", "K%", 1, "Strikeouts ÷ plate appearances"], ["bb", "BB%", -1, "Walks ÷ plate appearances"]];
const pc = (v: number | null | undefined) => (v == null ? "—" : `${(v * 100).toFixed(0)}%`);

/** One outing judged against his own earlier outings of the same kind: flags, the pitch shape monitor, and results. */
export function SnapshotBody({ outs, i, types, rowsBy, n, pins, picked, onPick, axis, onJump, chartOuts, throws }: {
  outs: Outing[]; i: number; types: string[]; rowsBy: Map<string, PitchRow[]>; n: number | null; pins: Pin[];
  picked?: string | null; onPick?: (t: string | null) => void; axis?: Axis; onJump?: (t: string) => void; chartOuts?: Outing[]; throws?: "Right" | "Left";
}) {
  const o = outs[i];
  const flags = useMemo(() => flagsAt(outs, i, types, n), [outs, i, types, n]);
  const [showAll, setShowAll] = useState(false);
  const rs = rowsBy.get(o.game) ?? [];
  const here = types.filter((t) => o.byType[t] && o.byType[t].n >= 3);
  const prev = outs.slice(n == null ? 0 : Math.max(0, i - n), i);
  const cur = rates(rs);
  const base = useMemo(() => {
    const per = prev.map((p) => rates(rowsBy.get(p.game) ?? []));
    const m = (k: keyof Rates) => { const v = per.map((x) => x[k]).filter((x): x is number => x != null); return v.length >= 3 ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    return Object.fromEntries(RT.map(([k]) => [k, m(k)])) as Record<keyof Rates, number | null>;
  }, [prev, rowsBy]);
  const judged = types.some((t) => METS.some((m) => cell(outs, i, t, m.key, n)?.z != null));
  const near = pins.filter((p) => Math.abs(Date.parse(p.date) - Date.parse(o.date)) <= 14 * 86400000);
  return (
    <div className="sn">
      <div className="sn-sub">Flags</div>
      {flags.length ? flags.slice(0, showAll ? undefined : 5).map((f, k) => (
        <button key={k} type="button" className="sn-flag" onClick={() => onJump?.(f.type)}>
          <span className={`sn-pill ${LEVEL[f.level][1]}`}>{LEVEL[f.level][0]}</span>
          <span className="sn-ft"><b><i style={{ background: pitchColor(f.type) }} />{f.title}</b><em>{f.value}</em><small>{f.detail}</small></span>
          <span className="sn-m">{f.method}</span>
          <span className="sn-d">{f.kind === "shift" || f.kind === "drift" ? `since ${shortDate(f.date)}` : shortDate(f.date)}</span>
        </button>
      )).concat(flags.length > 5 ? [<button key="more" type="button" className="ghost sn-more" onClick={() => setShowAll(!showAll)}>{showAll ? "Show fewer" : `Show all ${flags.length} flags`}</button>] : []) : <p className="hint">{judged ? `Nothing outside his normal on this ${o.pen ? "bullpen" : "outing"}.` : `Needs 4+ earlier ${o.pen ? "bullpens" : "outings"} before this one to judge.`}</p>}
      {near.length > 0 && <p className="sn-pins">{near.map((p) => <span key={p.id}><i style={{ background: pinColor(p.kind) }} />{pinLabel(p.kind)} · {shortDate(p.date)}{p.pitch && ` · ${p.pitch}`}{p.note && ` · ${p.note}`}</span>)}</p>}

      <div className="sn-sub">Pitch shape monitor <span className="ars-sub">vs his {n == null ? "earlier" : `last ${n}`} {o.pen ? "bullpens" : "outings"} before this one{onPick ? " · click a pitch for its results over time" : ""}</span></div>
      <div className="sn-cards">
        {here.map((t) => {
          const sh = shapeRead(outs, i, t, n), rl = releaseRead(outs, i, t, n);
          return (
            <div key={t} role={onPick ? "button" : undefined} tabIndex={onPick ? 0 : undefined} className={`sn-card${picked === t ? " is-on" : ""}${onPick ? " can" : ""}`} style={{ borderTopColor: pitchColor(t) }}
              onClick={() => onPick?.(picked === t ? null : t)} onKeyDown={(e) => { if (onPick && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onPick(picked === t ? null : t); } }}>
              <h4>{t}<small>{o.byType[t].n} pitches · {pc(o.byType[t].n / o.n)}</small></h4>
              {METS.map((m) => {
                const c = cell(outs, i, t, m.key, n);
                if (!c) return null;
                const cls = !c.read ? "dim" : c.read === "Normal" ? "dim" : c.read.startsWith("Well") ? "bad" : "";
                return (
                  <div key={m.key} className="sn-row" title={c.base != null ? `His average: ${c.base.toFixed(m.dp)} ${m.unit}` : "Not enough earlier outings to judge"}>
                    <span className="l">{m.label}</span>
                    <span className={`r ${cls}`}>{c.read ? <>{ARROW[c.read]} {c.read}</> : "—"}{c.d != null && <small> ({c.d >= 0 ? "+" : "−"}{Math.abs(c.d).toFixed(m.dp)})</small>}</span>
                    <b>{m.key === "spin" ? Math.round(c.v).toLocaleString() : c.v.toFixed(m.dp)}</b>
                  </div>
                );
              })}
              <div className="sn-shape">Overall shape: {sh ? <b className={sh.unusual ? "bad" : "ok"}>{sh.unusual ? "Unusual" : "Normal"}</b> : <span className="dim">needs more {o.pen ? "bullpens" : "outings"}</span>}</div>
              <div className="sn-shape">Release point: {rl ? <b className={rl.unusual ? "bad" : "ok"}>{rl.unusual ? "Moved" : "Normal"}</b> : <span className="dim">needs more {o.pen ? "bullpens" : "outings"}</span>}</div>
            </div>
          );
        })}
      </div>

      {!o.pen && (
        <>
          <div className="sn-sub">Results <span className="ars-sub">this outing · change vs the average of his {n == null ? "earlier" : `last ${n}`} outings</span></div>
          <div className="sn-tiles">
            {RT.map(([k, l, good, tip]) => {
              const v = cur[k], b = base[k], d = v != null && b != null ? v - b : null;
              return <div key={k} className="sn-tile" title={tip}><span>{l}</span><b>{pc(v)}</b>{d != null ? <em className={Math.abs(d) < 0.005 ? "dim" : d * good > 0 ? "ok" : "bad"}>{d >= 0 ? "+" : "−"}{Math.abs(d * 100).toFixed(0)} vs normal</em> : <em className="dim">—</em>}</div>;
            })}
          </div>
        </>
      )}
      {picked && onPick && <ShapePlots t={picked} outs={outs} i={i} n={n} rowsBy={rowsBy} types={here} throws={throws ?? "Right"} unusual={!!shapeRead(outs, i, picked, n)?.unusual} moved={!!releaseRead(outs, i, picked, n)?.unusual} onClose={() => onPick(null)} />}
      {picked && axis && onPick && !o.pen && <PitchResults t={picked} outs={chartOuts ?? outs} rowsBy={rowsBy} axis={axis} />}
    </div>
  );
}

/** One pitch's results by outing. */
function PitchResults({ t, outs, rowsBy, axis }: { t: string; outs: Outing[]; rowsBy: Map<string, PitchRow[]>; axis: Axis }) {
  const g = outs.filter((o) => !o.pen);
  const per = g.map((o) => { const rs = (rowsBy.get(o.game) ?? []).filter((r) => r.type === t); return rs.length >= 3 ? { ...rates(rs), usage: rs.length / o.n } : null; });
  const s = (k: keyof Rates, name: string, color: string) => [{ name, color, values: per.map((p) => (p ? p[k] ?? null : null)) }];
  const noop = () => {};
  const f = (v: number) => `${(v * 100).toFixed(0)}%`;
  return (
    <div className="sn-pr" style={{ borderTopColor: pitchColor(t) }}>
      <div className="sn-pr-head"><div className="sec-title">{t} results by outing</div></div>
      {g.length < 2 ? <p className="hint">Needs 2+ game outings in this range.</p> : (
        <div className="tr-grid tr-grid-3">
          <TrendChart title="Usage" series={s("usage", "Usage", pitchColor(t))} fmt={f} outs={g} axis={axis} pins={[]} selPin={null} onPin={noop} />
          <TrendChart title="Whiff%" series={s("whiff", "Whiff%", "#ef5350")} fmt={f} outs={g} axis={axis} pins={[]} selPin={null} onPin={noop} />
          <TrendChart title="CSW%" series={s("csw", "CSW%", "#66bb6a")} fmt={f} outs={g} axis={axis} pins={[]} selPin={null} onPin={noop} />
          <TrendChart title="Chase%" series={s("chase", "Chase%", "#ab47bc")} fmt={f} outs={g} axis={axis} pins={[]} selPin={null} onPin={noop} />
          <TrendChart title="Zone%" series={s("zone", "Zone%", "#4fc3f7")} fmt={f} outs={g} axis={axis} pins={[]} selPin={null} onPin={noop} />
          <TrendChart title="Hard-hit%" series={s("hard", "Hard-hit%", "#ffa726")} fmt={f} outs={g} axis={axis} pins={[]} selPin={null} onPin={noop} />
        </div>
      )}
      <p className="hint">Outings where he threw fewer than 3 of this pitch are left out.</p>
    </div>
  );
}

type Pt = { x: number; y: number };
const avg = (ps: Pt[]) => ({ x: ps.reduce((a, p) => a + p.x, 0) / ps.length, y: ps.reduce((a, p) => a + p.y, 0) / ps.length });
/** Oval holding about 90% of the points (2-D normal, chi-square 4.61), as an SVG path in data units. */
function oval(ps: Pt[]): { c: Pt; a: number; b: number; ang: number } | null {
  if (ps.length < 5) return null;
  const c = avg(ps), n = ps.length - 1;
  const sxx = ps.reduce((a, p) => a + (p.x - c.x) ** 2, 0) / n, syy = ps.reduce((a, p) => a + (p.y - c.y) ** 2, 0) / n, sxy = ps.reduce((a, p) => a + (p.x - c.x) * (p.y - c.y), 0) / n;
  const tr = sxx + syy, det = sxx * syy - sxy * sxy, d = Math.sqrt(Math.max(0, tr * tr / 4 - det));
  const l1 = tr / 2 + d, l2 = Math.max(tr / 2 - d, 1e-6), ang = Math.atan2(l1 - sxx, sxy || 1e-9);
  return { c, a: Math.sqrt(4.61 * l1), b: Math.sqrt(4.61 * l2), ang };
}

/** Normal vs now for one pitch: movement and release point, his other pitches faint behind. */
function ShapePlots({ t, outs, i, n, rowsBy, types, throws, unusual, moved, onClose }: {
  t: string; outs: Outing[]; i: number; n: number | null; rowsBy: Map<string, PitchRow[]>; types: string[]; throws: "Right" | "Left"; unusual: boolean; moved: boolean; onClose: () => void;
}) {
  const o = outs[i];
  const base: PitchRow[] = [];
  let used = 0;
  for (let j = i - 1; j >= 0 && (n == null || used < n); j--) {
    const rs = rowsBy.get(outs[j].game) ?? [];
    if (rs.filter((r) => r.type === t).length >= 3) { base.push(...rs); used++; }
  }
  const now = (rowsBy.get(o.game) ?? []).filter((r) => r.type === t);
  const kind = o.pen ? "bullpens" : "outings";
  return (
    <div className="sn-pr" style={{ borderTopColor: pitchColor(t) }}>
      <div className="sn-pr-head"><div className="sec-title">{t}: normal vs this {o.pen ? "bullpen" : "outing"} <span className="ars-sub">normal = his {used} {kind} before this one{n != null ? ` (last ${n})` : ""}</span></div><button type="button" className="ghost" onClick={onClose}>Close</button></div>
      {used < 3 || now.length < 3 ? <p className="hint">Needs 3+ earlier {kind} with this pitch to draw his normal.</p> : (
        <div className="sp-grid">
          <Scatter title="Movement" sub="pitcher's view · inches" t={t} types={types} base={base} now={now} flag={unusual} flagText="Shape unusual"
            pt={(r) => ({ x: r.hb, y: r.ivb })} unit="″" dp={1} xl={throws === "Right" ? ["◀ Glove side", "Arm side ▶"] : ["◀ Arm side", "Glove side ▶"]} yl="IVB" xName="HB" yName="IVB" fixed={27} />
          <Scatter title="Release point" sub="pitcher's view · feet" t={t} types={types} base={base} now={now} flag={moved} flagText="Release moved"
            pt={(r) => { const q = releaseOf(r); return { x: q.side, y: q.height }; }} unit=" ft" dp={2} xl={["◀ 1B side", "3B side ▶"]} yl="Height" xName="side" yName="height" />
        </div>
      )}
      <p className="hint">Faint dots = his pitches before this one (the oval holds about 90% of this pitch's). Solid dots = this {o.pen ? "bullpen" : "outing"}. The arrow runs from his normal average to today's.</p>
    </div>
  );
}

function Scatter({ title, sub, t, types, base, now, flag, flagText, pt, unit, dp, xl, yl, xName, yName, fixed }: {
  title: string; sub: string; t: string; types: string[]; base: PitchRow[]; now: PitchRow[]; flag: boolean; flagText: string;
  pt: (r: PitchRow) => Pt; unit: string; dp: number; xl: [string, string]; yl: string; xName: string; yName: string; fixed?: number;
}) {
  const ok = (p: Pt) => Number.isFinite(p.x) && Number.isFinite(p.y);
  const bAll = base.map((r) => ({ r, p: pt(r) })).filter((x) => ok(x.p));
  const bT = bAll.filter((x) => x.r.type === t).map((x) => x.p), nT = now.map(pt).filter(ok);
  const others = bAll.filter((x) => x.r.type !== t && types.includes(x.r.type));
  const ov = oval(bT), mB = avg(bT), mN = avg(nT);
  const S = 300, P = 26;
  let x0: number, x1: number, y0: number, y1: number;
  if (fixed) { x0 = -fixed; x1 = fixed; y0 = -fixed; y1 = fixed; }
  else {
    const all = [...bAll.map((x) => x.p), ...nT];
    const xs = all.map((p) => p.x).sort((a, b) => a - b), ys = all.map((p) => p.y).sort((a, b) => a - b);
    const q = (v: number[], f: number) => v[Math.min(v.length - 1, Math.max(0, Math.round(f * (v.length - 1))))];
    const cx = (q(xs, 0.01) + q(xs, 0.99)) / 2, cy = (q(ys, 0.01) + q(ys, 0.99)) / 2;
    const half = Math.max(q(xs, 0.99) - q(xs, 0.01), q(ys, 0.99) - q(ys, 0.01), 0.5) / 2 + 0.25;
    x0 = cx - half; x1 = cx + half; y0 = cy - half; y1 = cy + half;
  }
  const X = (v: number) => P + ((v - x0) / (x1 - x0)) * (S - 2 * P), Y = (v: number) => S - P - ((v - y0) / (y1 - y0)) * (S - 2 * P);
  const k = (S - 2 * P) / (x1 - x0);
  const col = pitchColor(t), hot = flag ? "#ffb300" : col;
  const dx = mN.x - mB.x, dy = mN.y - mB.y, far = Math.hypot(dx * k, dy * k) > 6;
  const sg = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(dp)}${unit}`;
  const id = `sp-ah-${title.replace(/\W/g, "")}-${t.replace(/\W/g, "")}`;
  return (
    <figure className="chart sp-fig">
      <div className="sp-t"><b>{title}</b><span className="ars-sub">{sub}</span>{flag && <span className="sn-pill p-amb">{flagText}</span>}</div>
      <svg viewBox={`0 0 ${S} ${S + 14}`} role="img" aria-label={`${title}: ${t}, his normal vs this outing`}>
        <defs><marker id={id} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill={hot} /></marker></defs>
        <rect className="sp-bg" x={P} y={P} width={S - 2 * P} height={S - 2 * P} />
        {fixed ? <><line className="mvmt-axis" x1={X(0)} x2={X(0)} y1={P} y2={S - P} /><line className="mvmt-axis" x1={P} x2={S - P} y1={Y(0)} y2={Y(0)} /></> : null}
        <text className="mvmt-side" x={P} y={S - 6}>{xl[0]}</text>
        <text className="mvmt-side" x={S - P} y={S - 6} textAnchor="end">{xl[1]}</text>
        <text className="mvmt-side" x={P + 2} y={P - 8}>{yl} ▲</text>
        {others.map((x, j) => <circle key={`o${j}`} cx={X(x.p.x)} cy={Y(x.p.y)} r={2} fill={pitchColor(x.r.type)} opacity={0.12} />)}
        {bT.map((p, j) => <circle key={`b${j}`} cx={X(p.x)} cy={Y(p.y)} r={2.6} fill={col} opacity={0.3} />)}
        {ov && <ellipse cx={X(ov.c.x)} cy={Y(ov.c.y)} rx={ov.a * k} ry={ov.b * k} transform={`rotate(${(-ov.ang * 180) / Math.PI} ${X(ov.c.x)} ${Y(ov.c.y)})`} className="sp-oval" stroke={hot} />}
        {nT.map((p, j) => <circle key={`n${j}`} cx={X(p.x)} cy={Y(p.y)} r={3.4} fill={col} stroke="#ffffff" strokeWidth={0.8} />)}
        <circle cx={X(mB.x)} cy={Y(mB.y)} r={6} fill="none" stroke="#ffffff" strokeWidth={2} />
        {far && <line x1={X(mB.x)} y1={Y(mB.y)} x2={X(mN.x)} y2={Y(mN.y)} stroke={hot} strokeWidth={2.5} markerEnd={`url(#${id})`} />}
        <circle cx={X(mN.x)} cy={Y(mN.y)} r={6} fill={hot} stroke="#ffffff" strokeWidth={2} />
      </svg>
      <p className="sp-cap">Normal {mB.x.toFixed(dp)}{unit} {xName}, {mB.y.toFixed(dp)}{unit} {yName} → now {mN.x.toFixed(dp)}{unit}, {mN.y.toFixed(dp)}{unit} · <b>{sg(dy)} {yName}, {sg(dx)} {xName}</b></p>
    </figure>
  );
}

/** The box that opens when you click an outing or bullpen on the workload chart. */
export function OutingModal({ outs, i, types, rowsBy, n, onN, pins, rest, kind, onStep, onClose }: {
  outs: Outing[]; i: number; types: string[]; rowsBy: Map<string, PitchRow[]>; n: number | null; onN: (n: number | null) => void; pins: Pin[];
  rest: number | null; kind: string; onStep: (d: -1 | 1) => void; onClose: () => void;
}) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); if (e.key === "ArrowLeft" && i > 0) onStep(-1); if (e.key === "ArrowRight" && i < outs.length - 1) onStep(1); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [i, outs.length, onClose, onStep]);
  const o = outs[i];
  return (
    <div className="sn-modal" role="dialog" aria-modal="true" aria-label="Outing snapshot" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <section className="card sn-box">
        <div className="sn-head">
          <button type="button" className="ghost" disabled={i === 0} onClick={() => onStep(-1)} aria-label="Previous">◀</button>
          <div>
            <h3>{shortDate(o.date)}, {o.date.slice(0, 4)} · {kind}{!o.pen && o.opp ? ` vs ${o.opp}` : ""}</h3>
            <p>{o.n} pitches{rest != null ? ` · ${rest} days since the last ${o.pen ? "bullpen" : "outing"}` : ""} · {i + 1} of {outs.length} {o.pen ? "bullpens" : "outings"}</p>
          </div>
          <button type="button" className="ghost" disabled={i === outs.length - 1} onClick={() => onStep(1)} aria-label="Next">▶</button>
          <div className="segmented sn-base" role="radiogroup" aria-label="Compare with">
            {BASES.map(([v, l]) => <button key={l} type="button" role="radio" aria-checked={n === v} className={n === v ? "is-on" : ""} onClick={() => onN(v)}>{l}</button>)}
          </div>
          <button type="button" className="ghost sn-x" onClick={onClose}>Close</button>
        </div>
        <SnapshotBody outs={outs} i={i} types={types} rowsBy={rowsBy} n={n} pins={pins} />
      </section>
    </div>
  );
}
