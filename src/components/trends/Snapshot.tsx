import { useEffect, useMemo, useState } from "react";
import { pitchColor } from "../../lib/pitchColors";
import { countOutcomes } from "../../lib/outcomes";
import { tally } from "../../lib/sequencing";
import { inZone } from "../../lib/outcomes";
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
              {sh && <div className="sn-shape">Overall shape: <b className={sh.unusual ? "bad" : "ok"}>{sh.unusual ? "Unusual" : "Normal"}</b></div>}
              {rl && <div className="sn-shape">Release point: <b className={rl.unusual ? "bad" : "ok"}>{rl.unusual ? "Moved" : "Normal"}</b></div>}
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
      {picked && onPick && <BeforeAfter t={picked} outs={outs} i={i} n={n} rowsBy={rowsBy} />}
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
/** Same hue, darker (f < 0, toward black) or lighter (f > 0, toward white). */
function shade(hex: string, f: number) {
  const h = hex.replace("#", ""), n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(f < 0 ? c * (1 + f) : c + (255 - c) * f));
  return `#${ch.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}
const avg = (ps: Pt[]) => ({ x: ps.reduce((a, p) => a + p.x, 0) / ps.length, y: ps.reduce((a, p) => a + p.y, 0) / ps.length });
const ROWS: { key: "velo" | "spin" | "ivb" | "hb" | "relH" | "relS" | "ext"; label: string; unit: string; dp: number }[] = [
  { key: "velo", label: "Velo", unit: "mph", dp: 1 }, { key: "spin", label: "Spin", unit: "rpm", dp: 0 }, { key: "ivb", label: "IVB", unit: "in", dp: 1 },
  { key: "hb", label: "HB", unit: "in", dp: 1 }, { key: "relH", label: "Rel. height", unit: "ft", dp: 2 }, { key: "relS", label: "Rel. side", unit: "ft", dp: 2 },
  { key: "ext", label: "Extension", unit: "ft", dp: 2 },
];
const sizeTag = (z: number | null) => (z == null ? ["—", "dim"] : Math.abs(z) < 1 ? ["Within normal", "dim"] : Math.abs(z) < 2 ? ["Notable", "amb"] : ["Big change", "red"]);
const fmtV = (v: number | null | undefined, dp: number) => (v == null ? "—" : dp === 0 ? Math.round(v).toLocaleString() : v.toFixed(dp));
const fmtD = (v: number | null | undefined, dp: number) => (v == null ? "—" : `${v >= 0 ? "+" : "−"}${dp === 0 ? Math.round(Math.abs(v)).toLocaleString() : Math.abs(v).toFixed(dp)}`);

/** Normal vs now for one pitch: change table, then movement and release zoomed to this pitch. */
function ShapePlots({ t, outs, i, n, rowsBy, types, throws, unusual, moved, onClose }: {
  t: string; outs: Outing[]; i: number; n: number | null; rowsBy: Map<string, PitchRow[]>; types: string[]; throws: "Right" | "Left"; unusual: boolean; moved: boolean; onClose: () => void;
}) {
  const [others, setOthers] = useState(false);
  const o = outs[i];
  const base: PitchRow[] = [];
  let used = 0;
  for (let j = i - 1; j >= 0 && (n == null || used < n); j--) {
    const rs = rowsBy.get(outs[j].game) ?? [];
    if (rs.filter((r) => r.type === t).length >= 3) { base.push(...rs); used++; }
  }
  const now = (rowsBy.get(o.game) ?? []).filter((r) => r.type === t);
  const kind = o.pen ? "bullpens" : "outings";
  const one = o.pen ? "bullpen" : "outing";
  return (
    <div className="sn-pr" style={{ borderTopColor: pitchColor(t) }}>
      <div className="sn-pr-head"><div className="sec-title">{t}: normal vs this {one} <span className="ars-sub">normal = his {used} {kind} before this one{n != null ? ` (last ${n})` : ""}</span></div><button type="button" className="ghost" onClick={onClose}>Close</button></div>
      <div className="ars-table-wrap">
        <table className="ars-table sp-table">
          <thead><tr><th>Metric</th><th>Normal</th><th>This {one}</th><th>Change</th><th title="Change ÷ his outing-to-outing spread">Size</th><th>Read</th></tr></thead>
          <tbody>
            {ROWS.map((r) => {
              const c = cell(outs, i, t, r.key, n);
              if (!c) return null;
              const [w, cl] = sizeTag(c.z);
              return (
                <tr key={r.key} className={cl === "dim" ? "" : `sp-hot sp-${cl}`}>
                  <td>{r.label} <span className="dim">{r.unit}</span></td>
                  <td>{fmtV(c.base, r.dp)}</td>
                  <td><b>{fmtV(c.v, r.dp)}</b></td>
                  <td>{fmtD(c.d, r.dp)}</td>
                  <td>{c.z == null ? "—" : `${Math.abs(c.z).toFixed(1)}×`}</td>
                  <td><span className={`tv-tag ${cl}`}>{w}</span></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {used < 3 || now.length < 3 ? <p className="hint">Plots need 3+ earlier {kind} with this pitch.</p> : (
        <>
          <div className="sp-bar"><label className="sp-tog"><input type="checkbox" checked={others} onChange={(e) => setOthers(e.target.checked)} /> Show his other pitches</label></div>
          <div className="sp-grid">
            <Scatter title="Movement" sub="pitcher's view · inches" t={t} types={types} base={base} now={now} flag={unusual} flagText="Shape unusual" others={others}
              pt={(r) => ({ x: r.hb, y: r.ivb })} unit="″" dp={1} xl={throws === "Right" ? ["◀ Glove side", "Arm side ▶"] : ["◀ Arm side", "Glove side ▶"]} yl="IVB" xName="HB" yName="IVB" dom={[-25, 25, -25, 25]} step={5} />
            <Scatter title="Release point" sub="pitcher's view · feet" t={t} types={types} base={base} now={now} flag={moved} flagText="Release moved" others={others}
              pt={(r) => { const q = releaseOf(r); return { x: q.side, y: q.height }; }} unit=" ft" dp={2} xl={["◀ 1B side", "3B side ▶"]} yl="Height" xName="side" yName="height" dom={[-4, 4, 0, 8]} step={1} />
          </div>
          <p className="hint">Movement is a standard plot centered on 0,0; release is centered on the rubber. Dark dots = his normal; light dots = this {one}. Bigger white-outlined dots = the averages (dark = normal, light = this {one}); arrow = the change.</p>
        </>
      )}
    </div>
  );
}

function Scatter({ title, sub, t, types, base, now, flag, flagText, others, pt, unit, dp, xl, yl, xName, yName, dom, step }: {
  title: string; sub: string; t: string; types: string[]; base: PitchRow[]; now: PitchRow[]; flag: boolean; flagText: string; others: boolean;
  pt: (r: PitchRow) => Pt; unit: string; dp: number; xl: [string, string]; yl: string; xName: string; yName: string;
  dom: [number, number, number, number]; step: number;
}) {
  const ok = (p: Pt) => Number.isFinite(p.x) && Number.isFinite(p.y);
  const bAll = base.map((r) => ({ r, p: pt(r) })).filter((x) => ok(x.p));
  const bT = bAll.filter((x) => x.r.type === t).map((x) => x.p), nT = now.map(pt).filter(ok);
  const oth = others ? bAll.filter((x) => x.r.type !== t && types.includes(x.r.type)) : [];
  const mB = avg(bT), mN = avg(nT);
  const S = 300, P = 30;
  const mine = [...bT, ...nT, ...oth.map((x) => x.p)];
  let [x0, x1, y0, y1] = dom;
  const grow = (lo: number, hi: number, vs: number[]) => [Math.min(lo, Math.floor(Math.min(...vs, lo) / step) * step), Math.max(hi, Math.ceil(Math.max(...vs, hi) / step) * step)];
  [x0, x1] = grow(x0, x1, mine.map((p) => p.x)); [y0, y1] = grow(y0, y1, mine.map((p) => p.y));
  const span = Math.max(x1 - x0, y1 - y0);
  const cxD = (x0 + x1) / 2, cyD = (y0 + y1) / 2;
  x0 = cxD - span / 2; x1 = cxD + span / 2; y0 = cyD - span / 2; y1 = cyD + span / 2;
  const X = (v: number) => P + ((v - x0) / (x1 - x0)) * (S - 2 * P), Y = (v: number) => S - P - ((v - y0) / (y1 - y0)) * (S - 2 * P);
  const tk = (lo: number, hi: number) => { const out: number[] = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(+v.toFixed(6)); return out; };
  const ticks = tk(x0, x1), yt = tk(y0, y1);
  const lab = (v: number) => (Math.abs(v) < 1e-9 ? "0" : String(+v.toFixed(1)));
  const inb = (p: Pt) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
  const k = (S - 2 * P) / (x1 - x0);
  const col = pitchColor(t), hot = flag ? "#ffb300" : col;
  const oldC = shade(col, -0.2), newC = shade(col, 0.6);
  const dx = mN.x - mB.x, dy = mN.y - mB.y, far = Math.hypot(dx * k, dy * k) > 6;
  const sg = (v: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(dp)}${unit}`;
  const id = `sp-ah-${title.replace(/\W/g, "")}-${t.replace(/\W/g, "")}`;
  return (
    <figure className="chart sp-fig">
      <div className="sp-t"><b>{title}</b><span className="ars-sub">{sub}</span>{flag && <span className="sn-pill p-amb">{flagText}</span>}</div>
      <svg viewBox={`0 0 ${S} ${S + 14}`} role="img" aria-label={`${title}: ${t}, his normal vs this outing`}>
        <defs><marker id={id} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill={hot} /></marker></defs>
        <rect className="sp-bg" x={P} y={P} width={S - 2 * P} height={S - 2 * P} />
        {ticks.map((v, j) => <g key={`x${j}`}><line className={Math.abs(v) < 1e-9 ? "sp-axis-l" : "sp-grid-l"} x1={X(v)} x2={X(v)} y1={P} y2={S - P} /><text className="sp-tick" x={X(v)} y={S - P + 11} textAnchor="middle">{lab(v)}</text></g>)}
        {yt.map((v, j) => <g key={`y${j}`}><line className={Math.abs(v) < 1e-9 ? "sp-axis-l" : "sp-grid-l"} x1={P} x2={S - P} y1={Y(v)} y2={Y(v)} /><text className="sp-tick" x={P - 3} y={Y(v) + 3} textAnchor="end">{lab(v)}</text></g>)}
        <text className="mvmt-side" x={P} y={S + 10}>{xl[0]}</text>
        <text className="mvmt-side" x={S - P} y={S + 10} textAnchor="end">{xl[1]}</text>
        <text className="mvmt-side" x={P + 2} y={P - 8}>{yl} ▲</text>
        {oth.filter((x) => inb(x.p)).map((x, j) => <circle key={`o${j}`} cx={X(x.p.x)} cy={Y(x.p.y)} r={2} fill={pitchColor(x.r.type)} opacity={0.35} />)}
        {bT.filter(inb).map((p, j) => <circle key={`b${j}`} cx={X(p.x)} cy={Y(p.y)} r={2.6} fill={oldC} opacity={0.75} />)}
        {nT.filter(inb).map((p, j) => <circle key={`n${j}`} cx={X(p.x)} cy={Y(p.y)} r={2.8} fill={newC} stroke="#0b1424" strokeWidth={0.6} />)}
        <circle cx={X(mB.x)} cy={Y(mB.y)} r={5} fill={oldC} stroke="#ffffff" strokeWidth={1.4} />
        {far && <line x1={X(mB.x)} y1={Y(mB.y)} x2={X(mN.x)} y2={Y(mN.y)} stroke={hot} strokeWidth={2.2} markerEnd={`url(#${id})`} />}
        <circle cx={X(mN.x)} cy={Y(mN.y)} r={5} fill={newC} stroke="#ffffff" strokeWidth={1.4} />
      </svg>
      <div className="sp-key"><span><i style={{ background: oldC }} />Before (his normal)</span><span><i style={{ background: newC }} />Now</span></div>
      <p className="sp-cap">Normal {mB.x.toFixed(dp)}{unit} {xName}, {mB.y.toFixed(dp)}{unit} {yName} → now {mN.x.toFixed(dp)}{unit}, {mN.y.toFixed(dp)}{unit} · <b>{sg(dy)} {yName}, {sg(dx)} {xName}</b></p>
    </figure>
  );
}

const flagged = (outs: Outing[], j: number, t: string, n: number | null) => !!(shapeRead(outs, j, t, n)?.unusual || releaseRead(outs, j, t, n)?.unusual);
/** The outing where the latest run of flags for this pitch started, at or before outing i. */
function flagStart(outs: Outing[], i: number, t: string, n: number | null): number | null {
  let j = i;
  while (j >= 0 && !flagged(outs, j, t, n)) j--;
  if (j < 0) return null;
  while (j - 1 >= 0 && flagged(outs, j - 1, t, n)) j--;
  return j;
}
const pc1 = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(1)}%`);
function z2(a: number, na: number, b: number, nb: number) {
  if (!na || !nb) return null;
  const p = (a * na + b * nb) / (na + nb), se = Math.sqrt(p * (1 - p) * (1 / na + 1 / nb));
  return se > 0 ? (b - a) / se : null;
}
type Split = "all" | "R" | "L" | "ahead" | "even" | "behind" | "zone" | "ooz";
const SPLITS: [Split, string][] = [["all", "Overall"], ["R", "vs RHH"], ["L", "vs LHH"], ["ahead", "Ahead"], ["even", "Even"], ["behind", "Behind"], ["zone", "In zone"], ["ooz", "Out of zone"]];
function inSplit(r: PitchRow, s: Split) {
  if (s === "all") return true;
  if (s === "R" || s === "L") return (r.batterSide ?? "").startsWith(s);
  if (s === "zone") return inZone(r);
  if (s === "ooz") return !inZone(r);
  const m = /^(\d)-(\d)$/.exec(r.count ?? "");
  if (!m) return false;
  const b = +m[1], k = +m[2];
  return s === "ahead" ? k > b : s === "behind" ? b > k : b === k;
}

/** Before vs after the latest flag on this pitch: shape (games and bullpens) and results (games only), with a verdict. */
function BeforeAfter({ t, outs, i, n, rowsBy }: { t: string; outs: Outing[]; i: number; n: number | null; rowsBy: Map<string, PitchRow[]> }) {
  const [split, setSplit] = useState<Split>("all");
  const s = flagStart(outs, i, t, n);
  if (s == null) return (
    <div className="sn-pr ba" style={{ borderTopColor: "#5f6f86" }}>
      <div className="sn-pr-head"><div className="sec-title">{t}: before vs after a shape change</div></div>
      <p className="hint">No shape or release flag for his {t.toLowerCase()} up to this outing, so there's no change to compare. When one is flagged, this shows shape and results before vs after it, by split.</p>
    </div>
  );
  const before = outs.slice(0, s).filter((o) => (o.byType[t]?.n ?? 0) >= 3);
  const bWin = n == null ? before : before.slice(-n);
  const after = outs.slice(s).filter((o) => (o.byType[t]?.n ?? 0) >= 3);
  const pen = outs[i].pen;
  const avgOf = (os: Outing[], k: (typeof ROWS)[number]["key"]) => { const v = os.map((o) => o.byType[t]?.[k]).filter((x): x is number => x != null && Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const sdOf = (os: Outing[], k: (typeof ROWS)[number]["key"]) => { const v = os.map((o) => o.byType[t]?.[k]).filter((x): x is number => x != null && Number.isFinite(x)); if (v.length < 2) return null; const m = v.reduce((a, b) => a + b, 0) / v.length; return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)); };
  const rows = (os: Outing[]) => os.flatMap((o) => (rowsBy.get(o.game) ?? []).filter((r) => r.type === t && inSplit(r, split)));
  const rb = rows(bWin), ra = rows(after);
  const tb = tally(rb), ta = tally(ra);
  const RM: [string, (x: ReturnType<typeof tally>) => [number, number], 1 | -1][] = [
    ["CSW%", (x) => [x.called + x.whiffs, x.n], 1], ["Whiff%", (x) => [x.whiffs, x.swings], 1], ["Chase%", (x) => [x.chases, x.ooz], 1],
    ["Zone%", (x) => [x.zone, x.n], 1], ["Hard-hit%", (x) => [x.hard, x.evN], -1],
  ];
  const res = RM.map(([l, f, good]) => {
    const [a1, n1] = f(tb), [a2, n2] = f(ta);
    const p1 = n1 ? a1 / n1 : null, p2 = n2 ? a2 / n2 : null;
    const z = p1 != null && p2 != null ? z2(p1, n1, p2, n2) : null;
    return { l, p1, p2, n1, n2, z, good };
  });
  const sig = res.filter((r) => r.z != null && Math.abs(r.z) >= 1.96 && (r.l === "CSW%" || r.l === "Whiff%" || r.l === "Hard-hit%"));
  const better = sig.filter((r) => Math.sign(r.z!) === r.good).length, worse = sig.filter((r) => Math.sign(r.z!) === -r.good).length;
  const csw = res[0];
  let need: number | null = null;
  if (csw.p1 != null && csw.p2 != null && Math.abs(csw.p2 - csw.p1) > 0.005) {
    const p = (csw.p1 + csw.p2) / 2, nn = (2 * 1.96 ** 2 * p * (1 - p)) / (csw.p2 - csw.p1) ** 2;
    need = Math.max(0, Math.ceil(nn - csw.n2));
  }
  const verdict = pen ? null : better && !worse ? ["Better", "ok"] : worse && !better ? ["Worse", "bad"] : better && worse ? ["Mixed", "amb"] : ["Too early to tell", "dim"];
  return (
    <div className="sn-pr ba" style={{ borderTopColor: "#ffb300" }}>
      <div className="sn-pr-head"><div className="sec-title">{t}: before vs after the flag <span className="ars-sub">flag started {shortDate(outs[s].date)}, {outs[s].date.slice(0, 4)} · before = {bWin.length} {pen ? "bullpens" : "outings"}{n != null ? ` (last ${n})` : ""} · after = {after.length}</span></div></div>
      <div className="ars-table-wrap">
        <table className="ars-table sp-table">
          <thead><tr><th>Shape</th><th>Before</th><th>After</th><th>Change</th><th>Size</th><th>Read</th></tr></thead>
          <tbody>
            {ROWS.map((r) => {
              const b = avgOf(bWin, r.key), a = avgOf(after, r.key), sd0 = sdOf(bWin, r.key);
              if (b == null || a == null) return null;
              const z = sd0 ? (a - b) / sd0 : null, [w, cl] = sizeTag(z);
              return <tr key={r.key} className={cl === "dim" ? "" : `sp-hot sp-${cl}`}><td>{r.label} <span className="dim">{r.unit}</span></td><td>{fmtV(b, r.dp)}</td><td><b>{fmtV(a, r.dp)}</b></td><td>{fmtD(a - b, r.dp)}</td><td>{z == null ? "—" : `${Math.abs(z).toFixed(1)}×`}</td><td><span className={`tv-tag ${cl}`}>{w}</span></td></tr>;
            })}
          </tbody>
        </table>
      </div>
      {pen ? <p className="hint">Bullpens have no results, so this compares shape only.</p> : (
        <>
          <div className="sp-bar">
            <div className="segmented">{SPLITS.map(([k, l]) => <button key={k} type="button" className={split === k ? "is-on" : ""} onClick={() => setSplit(k)}>{l}</button>)}</div>
            {verdict && <span className={`ba-verdict ${verdict[1]}`}>{verdict[0]}</span>}
          </div>
          <div className="ars-table-wrap">
            <table className="ars-table sp-table">
              <thead><tr><th>Result</th><th>Before</th><th>After</th><th>Change</th><th title="How sure: 95%+ means the change is bigger than random variation at these sample sizes">Real?</th></tr></thead>
              <tbody>
                {res.map((r) => {
                  const d = r.p1 != null && r.p2 != null ? r.p2 - r.p1 : null;
                  const real = r.z == null ? "—" : Math.abs(r.z) >= 1.96 ? "Yes (95%+)" : Math.abs(r.z) >= 1.64 ? "Maybe (90%)" : "Not yet";
                  const good = d != null && Math.abs(r.z ?? 0) >= 1.96 ? (Math.sign(d) === r.good ? "sp-up" : "sp-down") : "";
                  return <tr key={r.l} className={good}><td>{r.l}</td><td>{pc1(r.p1)} <span className="dim">({r.n1})</span></td><td><b>{pc1(r.p2)}</b> <span className="dim">({r.n2})</span></td><td>{d == null ? "—" : `${d >= 0 ? "+" : "−"}${Math.abs(d * 100).toFixed(1)}`}</td><td>{real}</td></tr>;
                })}
              </tbody>
            </table>
          </div>
          {(() => {
            const thin = res[0].n2 < 100 || res[1].n2 < 40 || after.length < 3;
            return thin ? <p className="ba-caveat">Small sample: {res[0].n2} {t.toLowerCase()}s{split === "all" ? "" : ` in this split`}, {res[1].n2} swings, {after.length} outing{after.length === 1 ? "" : "s"} since the flag. Rates this thin swing a lot from chance; treat the After column as early.</p> : null;
          })()}
          <p className="hint">Better or Worse only when CSW%, whiff% or hard-hit% moved by more than random variation would at these sample sizes (95%). {verdict?.[0] === "Too early to tell" && need != null ? `At this rate, about ${need.toLocaleString()} more ${t.toLowerCase()}s after the flag would settle CSW%.` : ""} Numbers in brackets are the pitches (or swings, balls in play) each rate is based on.</p>
        </>
      )}
    </div>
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
