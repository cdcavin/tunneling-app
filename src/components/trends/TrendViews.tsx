import { useMemo, useState, type ReactNode } from "react";
import { pitchColor } from "../../lib/pitchColors";
import { countOutcomes } from "../../lib/outcomes";
import { tally } from "../../lib/sequencing";
import { releaseOf } from "../../lib/arsenalStats";
import { METS, type MetKey } from "../../lib/monitor";
import { pinColor, pinLabel, shortDate, type Axis, type Outing, type Pin } from "../../lib/trends";
import type { PitchRow } from "../../lib/types";
import TrendChart, { type Series } from "./TrendChart";

const pc = (v: number | null | undefined, d = 0) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(d)}%`);
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const sdv = (v: number[]) => { const m = mean(v); return m == null || v.length < 2 ? null : Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1)); };
const order = (r: PitchRow) => (r.inning ?? 0) * 1e6 + (r.pa ?? 0) * 1e3 + (r.pitchNo ?? 0);
const r01 = (a: number, b: number) => (b ? a / b : null);

export interface Res { whiff: number | null; csw: number | null; chase: number | null; zone: number | null; hard: number | null; strike: number | null; k: number | null; bb: number | null }
export function resOf(rs: PitchRow[]): Res {
  const t = tally(rs), o = countOutcomes(rs);
  const strikes = rs.filter((r) => /^(strikecalled|strikeswinging|foul|foulball|foulballnotfieldable|foulballfieldable|inplay)$/.test((r.call ?? "").toLowerCase().replace(/\s+/g, ""))).length;
  return { whiff: r01(t.whiffs, t.swings), csw: r01(t.called + t.whiffs, t.n), chase: r01(t.chases, t.ooz), zone: r01(t.zone, t.n), hard: r01(t.hard, t.evN), strike: r01(strikes, t.n), k: r01(o.k, o.pa), bb: r01(o.bb, o.pa) };
}
const RES: [keyof Res, string, string][] = [["strike", "Strike%", "#66bb6a"], ["csw", "CSW%", "#26a69a"], ["whiff", "Whiff%", "#ef5350"], ["chase", "Chase%", "#ab47bc"], ["zone", "Zone%", "#4fc3f7"], ["hard", "Hard-hit%", "#ffa726"], ["k", "K%", "#eaaa00"], ["bb", "BB%", "#8d9bb5"]];

interface Common { outs: Outing[]; axis: Axis; pins: Pin[]; selPin: string | null; onPin: (id: string) => void }

/** Results by outing, overall and by pitch. Games only. */
export function ResultsView({ gameOuts, rowsBy, types, common }: { gameOuts: Outing[]; rowsBy: Map<string, PitchRow[]>; types: string[]; common: Common }) {
  const per = useMemo(() => gameOuts.map((o) => resOf(rowsBy.get(o.game) ?? [])), [gameOuts, rowsBy]);
  const [m, setM] = useState<keyof Res>("whiff");
  const byType: Series[] = types.map((t) => ({ name: t, color: pitchColor(t), values: gameOuts.map((o) => { const rs = (rowsBy.get(o.game) ?? []).filter((r) => r.type === t); return rs.length >= 5 ? resOf(rs)[m] : null; }) }));
  if (gameOuts.length < 2) return <p className="hint ars-empty">Results need 2+ game outings in this range.</p>;
  return (
    <>
      <section className="card tr-sec"><div className="sec-title">Results by outing <span className="ars-sub">games only · shaded band = his normal range</span></div>
        <div className="tr-grid tr-grid-4">
          {RES.map(([k, l, c]) => {
            const values = per.map((p) => p[k]), v = values.filter((x): x is number => x != null), mu = mean(v), s = sdv(v);
            return <TrendChart key={k} title={l} series={[{ name: l, color: c, values, band: mu != null && s != null && v.length >= 4 ? [mu - s, mu + s] : null }]} fmt={(x) => pc(x)} {...common} outs={gameOuts} />;
          })}
        </div>
      </section>
      <section className="card tr-sec">
        <div className="tv-head"><div className="sec-title">By pitch</div>
          <div className="segmented">{RES.filter(([k]) => k !== "k" && k !== "bb").map(([k, l]) => <button key={k} type="button" className={m === k ? "is-on" : ""} onClick={() => setM(k)}>{l}</button>)}</div>
        </div>
        <TrendChart title={RES.find(([k]) => k === m)![1]} unit="by pitch type" series={byType} fmt={(x) => pc(x)} legend {...common} outs={gameOuts} />
        <p className="hint">An outing needs 5+ of a pitch to count for that pitch.</p>
      </section>
    </>
  );
}

const CB: [string, string, (b: number, s: number) => boolean][] = [["all", "All counts", () => true], ["first", "0-0", (b, s) => b === 0 && s === 0], ["ahead", "Ahead", (b, s) => s > b],
  ["even", "Even", (b, s) => s === b], ["behind", "Behind", (b, s) => b > s], ["two", "2 strikes", (_b, s) => s === 2]];

/** Usage by outing, and how he mixes by count and hitter side. */
export function PitchMixView({ outs, rows, types, common }: { outs: Outing[]; rows: PitchRow[]; types: string[]; common: Common }) {
  const [hand, setHand] = useState<"all" | "Left" | "Right">("all");
  const series: Series[] = types.map((t) => ({ name: t, color: pitchColor(t), values: outs.map((o) => (o.byType[t] ? o.byType[t].n / o.n : 0)) }));
  const g = rows.filter((r) => !r.pen && (hand === "all" || r.batterSide === hand));
  const recentKeys = new Set(outs.filter((o) => !o.pen).slice(-3).map((o) => o.game));
  const key = (r: PitchRow) => `${r.date}|${r.opponent}`;
  const cells = CB.map(([k, , f]) => {
    const rs = g.filter((r) => { const m = (r.count ?? "").match(/^(\d)-(\d)$/); return k === "all" ? true : !!m && f(+m[1], +m[2]); });
    return { k, n: rs.length, by: Object.fromEntries(types.map((t) => [t, rs.length ? rs.filter((r) => r.type === t).length / rs.length : null])) as Record<string, number | null> };
  });
  const rec = g.filter((r) => recentKeys.has(key(r))), old = g.filter((r) => !recentKeys.has(key(r)));
  return (
    <>
      <section className="card tr-sec"><div className="sec-title">Usage by outing <span className="ars-sub">share of his pitches in each outing</span></div>
        <TrendChart title="Usage" unit="% of pitches" series={series} fmt={(x) => pc(x)} zero legend {...common} />
      </section>
      <section className="card tr-sec">
        <div className="tv-head"><div className="sec-title">Mix by count <span className="ars-sub">games in this range · each column adds to 100%</span></div>
          <div className="segmented">{(["all", "Left", "Right"] as const).map((h) => <button key={h} type="button" className={hand === h ? "is-on" : ""} onClick={() => setHand(h)}>{h === "all" ? "All hitters" : h === "Left" ? "vs LHH" : "vs RHH"}</button>)}</div>
        </div>
        {!g.length ? <p className="hint">No game pitches here.</p> : (
          <div className="ars-table-wrap">
            <table className="ars-table tv-mix">
              <thead><tr><th>Pitch</th>{CB.map(([k, l]) => <th key={k}>{l}</th>)}<th title="His last 3 game outings in this range">Last 3 outings</th><th>Change</th></tr></thead>
              <tbody>
                {types.map((t) => {
                  const a = old.length ? old.filter((r) => r.type === t).length / old.length : null, b = rec.length ? rec.filter((r) => r.type === t).length / rec.length : null;
                  const d = a != null && b != null ? b - a : null;
                  return (
                    <tr key={t}>
                      <th scope="row"><i style={{ background: pitchColor(t) }} />{t}</th>
                      {cells.map((c) => { const v = c.by[t], base = cells[0].by[t], d = v != null && base != null && c.k !== "all" && c.n >= 10 ? v - base : 0, a = Math.min(0.55, Math.abs(d) * 2.2);
                        return <td key={c.k} style={{ background: a > 0.04 ? (d > 0 ? `rgba(229,83,75,${a.toFixed(2)})` : `rgba(66,133,244,${a.toFixed(2)})`) : undefined }}>{pc(v)}</td>; })}
                      <td>{pc(b)}</td>
                      <td className={d == null || Math.abs(d) < 0.03 ? "dim" : d > 0 ? "up" : "dn"}>{d == null ? "—" : `${d >= 0 ? "+" : "−"}${Math.abs(d * 100).toFixed(0)}`}</td>
                    </tr>
                  );
                })}
                <tr className="tv-n"><th scope="row">Pitches</th>{cells.map((c) => <td key={c.k}>{c.n}</td>)}<td>{rec.length}</td><td /></tr>
              </tbody>
            </table>
          </div>
        )}
        <p className="hint">Change = last 3 outings vs his earlier outings in this range, in percentage points. Red = he throws it more in that count than his overall rate, blue = less; darker = bigger difference. Columns with under 10 pitches aren't shaded.</p>
      </section>
    </>
  );
}

const FM: [MetKey, string, number][] = [["velo", "Velo", 1], ["spin", "Spin", 0], ["ivb", "IVB", 1], ["hb", "HB", 1], ["ext", "Extension", 2]];
const BIN = 15;

/** Within-outing fatigue: how a pitch's numbers change as his pitch count climbs, outing by outing. */
export function FatigueView({ gameOuts, rowsBy, types }: { gameOuts: Outing[]; rowsBy: Map<string, PitchRow[]>; types: string[] }) {
  const fb = types.find((t) => /fastball|sinker/i.test(t)) ?? types[0];
  const [t, setT] = useState(fb);
  const [k, setK] = useState<MetKey>("velo");
  const tt = types.includes(t) ? t : fb;
  const dp = FM.find(([x]) => x === k)![2];
  const curves = useMemo(() => gameOuts.map((o) => {
    const rs = (rowsBy.get(o.game) ?? []).slice().sort((a, b) => order(a) - order(b));
    const bins = new Map<number, number[]>();
    rs.forEach((r, i) => {
      if (r.type !== tt) return;
      const v = k === "ext" ? releaseOf(r).extension : k === "relH" ? releaseOf(r).height : k === "relS" ? releaseOf(r).side : k === "spin" ? r.spin : r[k];
      if (v == null || !Number.isFinite(v)) return;
      const b = Math.floor(i / BIN); const a = bins.get(b); if (a) a.push(v); else bins.set(b, [v]);
    });
    const pts = [...bins.entries()].filter(([, v]) => v.length >= 2).map(([b, v]) => ({ b, v: mean(v)!, n: v.length })).sort((a, c) => a.b - c.b);
    return { o, pts, total: rs.length };
  }).filter((c) => c.pts.length >= 2), [gameOuts, rowsBy, tt, k]);
  const [hov, setHov] = useState<number | null>(null);
  if (!curves.length) return <section className="card tr-sec"><div className="sec-title">Fatigue</div><Pick types={types} t={tt} setT={setT} k={k} setK={setK} /><p className="hint">No game outing in this range has {tt} spread over 2+ stretches of {BIN} pitches.</p></section>;
  const W = 760, H = 300, L = 52, R = 16, T = 16, B = 34;
  const maxB = Math.max(...curves.flatMap((c) => c.pts.map((p) => p.b)));
  const vs = curves.flatMap((c) => c.pts.map((p) => p.v)); let lo = Math.min(...vs), hi = Math.max(...vs); const pad = (hi - lo) * 0.1 || 1; lo -= pad; hi += pad;
  const x = (b: number) => L + (maxB ? b / maxB : 0.5) * (W - L - R), y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const avgPts = Array.from({ length: maxB + 1 }, (_, b) => { const v = curves.map((c) => c.pts.find((p) => p.b === b)?.v).filter((z): z is number => z != null); return v.length >= 2 ? { b, v: mean(v)! } : null; }).filter(Boolean) as { b: number; v: number }[];
  const N = curves.length;
  const col = (i: number) => (i === N - 1 ? "#eaaa00" : `rgba(143,177,217,${(0.18 + 0.55 * (i / Math.max(1, N - 1))).toFixed(2)})`);
  const drop = (c: (typeof curves)[number]) => c.pts[c.pts.length - 1].v - c.pts[0].v;
  const fmt = (v: number) => v.toFixed(dp);
  return (
    <section className="card tr-sec">
      <div className="tv-head"><div className="sec-title">Fatigue <span className="ars-sub">{tt} {FM.find(([x0]) => x0 === k)![1].toLowerCase()} by pitch count inside each outing · averaged over every {BIN} pitches he threw</span></div></div>
      <Pick types={types} t={tt} setT={setT} k={k} setK={setK} />
      <div className="tv-fat">
        <svg viewBox={`0 0 ${W} ${H}`} className="tv-svg" role="img" aria-label="Within-outing curves">
          {[0, 0.25, 0.5, 0.75, 1].map((f) => { const v = lo + f * (hi - lo); return <g key={f}><line className="tc-grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text className="tc-tick" x={L - 6} y={y(v) + 4} textAnchor="end">{fmt(v)}</text></g>; })}
          {Array.from({ length: maxB + 1 }, (_, b) => <text key={b} className="tc-tick" x={x(b)} y={H - 12} textAnchor="middle">{b * BIN + 1}–{(b + 1) * BIN}</text>)}
          <text className="tc-tick" x={(L + W - R) / 2} y={H - 0} textAnchor="middle">pitch count in the outing</text>
          {curves.map((c, i) => (
            <g key={c.o.game} onMouseEnter={() => setHov(i)} onMouseLeave={() => setHov(null)} opacity={hov == null || hov === i ? 1 : 0.25}>
              <path d={c.pts.map((p, j) => `${j ? "L" : "M"}${x(p.b)},${y(p.v)}`).join("")} fill="none" stroke={col(i)} strokeWidth={i === N - 1 || hov === i ? 2.6 : 1.4} />
              {c.pts.map((p) => <circle key={p.b} cx={x(p.b)} cy={y(p.v)} r={i === N - 1 ? 3.5 : 2.4} fill={col(i)} />)}
            </g>
          ))}
          {avgPts.length >= 2 && <path d={avgPts.map((p, j) => `${j ? "L" : "M"}${x(p.b)},${y(p.v)}`).join("")} fill="none" stroke="#fff" strokeWidth={2} strokeDasharray="5 4" />}
        </svg>
        <div className="tv-fat-side">
          <div className="tv-legend">
            <span><svg width="26" height="10"><line x1="1" x2="25" y1="5" y2="5" stroke="#eaaa00" strokeWidth="2.6" /><circle cx="13" cy="5" r="3.2" fill="#eaaa00" /></svg>Most recent outing</span>
            <span><svg width="26" height="10"><line x1="1" x2="25" y1="5" y2="5" stroke="rgba(143,177,217,0.7)" strokeWidth="1.6" /></svg>Older outings (fainter = older)</span>
            <span><svg width="26" height="10"><line x1="1" x2="25" y1="5" y2="5" stroke="#fff" strokeWidth="2" strokeDasharray="5 4" /></svg>Average of all these outings</span>
            <span className="hint">Hover a line or a row to pick out one outing.</span>
          </div>
          <table className="ars-table tv-fat-t">
            <thead><tr><th>Outing</th><th>Pitches</th><th>First {BIN}</th><th>Last stretch</th><th>Change</th></tr></thead>
            <tbody>
              {curves.slice().reverse().map((c, j) => { const i = N - 1 - j, d = drop(c); return (
                <tr key={c.o.game} className={hov === i ? "is-on" : ""} onMouseEnter={() => setHov(i)} onMouseLeave={() => setHov(null)}>
                  <td>{shortDate(c.o.date)}</td><td>{c.total}</td><td>{fmt(c.pts[0].v)}</td><td>{fmt(c.pts[c.pts.length - 1].v)}</td>
                  <td className={Math.abs(d) < (k === "velo" ? 0.5 : k === "spin" ? 30 : 0.5) ? "dim" : d < 0 ? "dn" : "up"}>{d >= 0 ? "+" : "−"}{Math.abs(d).toFixed(dp)}</td>
                </tr>); })}
            </tbody>
          </table>
          {(() => { const d = curves.map(drop), early = mean(d.slice(0, Math.ceil(d.length / 2))), late = mean(d.slice(Math.ceil(d.length / 2))); return d.length >= 4 && early != null && late != null
            ? <p className="hint">Average change from first {BIN} to his last stretch: {early >= 0 ? "+" : "−"}{Math.abs(early).toFixed(dp)} in his earlier outings vs {late >= 0 ? "+" : "−"}{Math.abs(late).toFixed(dp)} in his more recent ones.</p> : null; })()}
        </div>
      </div>
    </section>
  );
}
function Pick({ types, t, setT, k, setK }: { types: string[]; t: string; setT: (t: string) => void; k: MetKey; setK: (k: MetKey) => void }) {
  return (
    <div className="tv-pick">
      <div className="segmented">{types.map((x) => <button key={x} type="button" className={t === x ? "is-on" : ""} onClick={() => setT(x)}><i className="cmd-dotkey" style={{ background: pitchColor(x) }} />{x}</button>)}</div>
      <div className="segmented">{FM.map(([x, l]) => <button key={x} type="button" className={k === x ? "is-on" : ""} onClick={() => setK(x)}>{l}</button>)}</div>
    </div>
  );
}

interface Var { id: string; label: string; group: string; get: (o: Outing, rs: PitchRow[]) => number | null }
function vars(types: string[]): Var[] {
  const v: Var[] = [
    { id: "n", label: "Pitches in the outing", group: "Workload", get: (o) => o.n },
    { id: "rest", label: "Days since last outing", group: "Workload", get: (o) => o.rest },
    { id: "r7", label: "Pitches, last 7 days", group: "Workload", get: (o) => o.roll7 },
    { id: "r28", label: "Pitches, last 28 days", group: "Workload", get: (o) => o.roll28 },
  ];
  for (const t of types) for (const m of METS) v.push({ id: `${t}|${m.key}`, label: `${t} ${m.label.toLowerCase()}`, group: t, get: (o) => { const x = o.byType[t]; return x && x.n >= 3 && x[m.key] != null ? (x[m.key] as number) : null; } });
  for (const [k, l] of RES) v.push({ id: `res|${k}`, label: l, group: "Results", get: (_o, rs) => (rs.length ? resOf(rs)[k] : null) });
  return v;
}
function corr(xs: number[], ys: number[]) {
  const n = xs.length, mx = mean(xs)!, my = mean(ys)!;
  let sxy = 0, sxx = 0, syy = 0; for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}
const strength = (r: number) => { const a = Math.abs(r); return a >= 0.7 ? "strong" : a >= 0.4 ? "moderate" : a >= 0.2 ? "weak" : "no real"; };

/** Any two outing-level numbers against each other, and the strongest pairs. */
export function CorrelationsView({ gameOuts, rowsBy, types }: { gameOuts: Outing[]; rowsBy: Map<string, PitchRow[]>; types: string[] }) {
  const V = useMemo(() => vars(types), [types]);
  const fbv = V.find((v) => /fastball|sinker/i.test(v.group) && v.id.endsWith("|velo"))?.id ?? V[4]?.id;
  const [xi, setX] = useState("rest"), [yi, setY] = useState(fbv ?? "n");
  const vals = useMemo(() => Object.fromEntries(V.map((v) => [v.id, gameOuts.map((o) => v.get(o, rowsBy.get(o.game) ?? []))])), [V, gameOuts, rowsBy]);
  const pair = (a: string, b: string) => { const xs: number[] = [], ys: number[] = [], idx: number[] = []; vals[a]?.forEach((x, i) => { const y = vals[b]?.[i]; if (x != null && y != null && Number.isFinite(x) && Number.isFinite(y)) { xs.push(x); ys.push(y); idx.push(i); } }); return { xs, ys, idx }; };
  const top = useMemo(() => {
    const out: { a: string; b: string; r: number; n: number }[] = [];
    for (let i = 0; i < V.length; i++) for (let j = i + 1; j < V.length; j++) {
      const a = V[i], b = V[j];
      if (a.group === b.group || (a.group === "Workload" && b.group === "Workload")) continue;
      const p = pair(a.id, b.id); if (p.xs.length < 8) continue;
      const r = corr(p.xs, p.ys); if (r != null) out.push({ a: a.id, b: b.id, r, n: p.xs.length });
    }
    return out.sort((p, q) => Math.abs(q.r) - Math.abs(p.r)).slice(0, 8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [V, vals]);
  const p = pair(xi, yi), r = p.xs.length >= 3 ? corr(p.xs, p.ys) : null;
  const lab = (id: string) => V.find((v) => v.id === id)?.label ?? id;
  const W = 560, H = 340, L = 56, R = 14, T = 14, B = 40;
  const lim = (a: number[]) => { if (!a.length) return [0, 1]; let lo = Math.min(...a), hi = Math.max(...a); const pad = (hi - lo) * 0.1 || 1; return [lo - pad, hi + pad]; };
  const [x0, x1] = lim(p.xs), [y0, y1] = lim(p.ys);
  const X = (v: number) => L + ((v - x0) / (x1 - x0)) * (W - L - R), Y = (v: number) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
  const isPct = (id: string) => id.startsWith("res|");
  const f = (id: string, v: number) => (isPct(id) ? pc(v) : Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(Math.abs(v) < 10 ? 2 : 1));
  const fit = (() => { if (p.xs.length < 3) return null; const mx = mean(p.xs)!, my = mean(p.ys)!; let sxy = 0, sxx = 0; p.xs.forEach((x, i) => { sxy += (x - mx) * (p.ys[i] - my); sxx += (x - mx) ** 2; }); if (!sxx) return null; const b = sxy / sxx; return (x: number) => my + b * (x - mx); })();
  const groups = [...new Set(V.map((v) => v.group))];
  const sel = (val: string, on: (v: string) => void) => <select value={val} onChange={(e) => on(e.target.value)}>{groups.map((g) => <optgroup key={g} label={g}>{V.filter((v) => v.group === g).map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}</optgroup>)}</select>;
  return (
    <div className="tv-corr">
      <section className="card tr-sec">
        <div className="sec-title">Compare any two <span className="ars-sub">one dot per game outing in this range</span></div>
        <div className="tv-xy"><label className="gp-field"><span>Across (x)</span>{sel(xi, setX)}</label><label className="gp-field"><span>Up (y)</span>{sel(yi, setY)}</label></div>
        {p.xs.length < 3 ? <p className="hint">Needs 3+ outings with both numbers.</p> : (
          <>
            <svg viewBox={`0 0 ${W} ${H}`} className="tv-svg" role="img" aria-label="Scatter">
              {[0, 0.5, 1].map((t) => <g key={t}><line className="tc-grid" x1={L} x2={W - R} y1={Y(y0 + t * (y1 - y0))} y2={Y(y0 + t * (y1 - y0))} /><text className="tc-tick" x={L - 6} y={Y(y0 + t * (y1 - y0)) + 4} textAnchor="end">{f(yi, y0 + t * (y1 - y0))}</text>
                <text className="tc-tick" x={X(x0 + t * (x1 - x0))} y={H - 20} textAnchor="middle">{f(xi, x0 + t * (x1 - x0))}</text></g>)}
              <text className="tc-tick" x={(L + W - R) / 2} y={H - 4} textAnchor="middle">{lab(xi)}</text>
              {fit && <line x1={X(x0)} x2={X(x1)} y1={Y(fit(x0))} y2={Y(fit(x1))} stroke="#eaaa00" strokeWidth={1.6} strokeDasharray="5 4" />}
              {p.xs.map((x, i) => <circle key={i} cx={X(x)} cy={Y(p.ys[i])} r={4.5} fill="#8fb1d9" stroke="#0b1526"><title>{`${gameOuts[p.idx[i]].date} vs ${gameOuts[p.idx[i]].opp}: ${f(xi, x)}, ${f(yi, p.ys[i])}`}</title></circle>)}
            </svg>
            {r != null && <p className="tv-r"><b>r = {r.toFixed(2)}</b> · {strength(r)} {Math.abs(r) >= 0.2 ? (r > 0 ? "positive" : "negative") : ""} relationship over {p.xs.length} outings{Math.abs(r) >= 0.2 && <> · when {lab(xi).toLowerCase()} goes up, {lab(yi).toLowerCase()} tends to go {r > 0 ? "up" : "down"}</>}</p>}
            {p.xs.length < 10 && <p className="hint tv-warn">Only {p.xs.length} outings, so this can swing a lot with one more outing. Don't lean on it yet.</p>}
          </>
        )}
        <p className="hint">r runs from −1 to 1: how tightly the two move together. It shows they move together, not that one causes the other.</p>
      </section>
      <section className="card tr-sec">
        <div className="sec-title">Strongest pairs <span className="ars-sub">8+ outings · click to plot</span></div>
        {!top.length ? <p className="hint">Needs 8+ game outings in this range.</p> : (
          <ul className="tv-top">{top.map((q) => <li key={q.a + q.b}><button type="button" onClick={() => { setX(q.a); setY(q.b); }}><b className={q.r > 0 ? "up" : "dn"}>{q.r >= 0 ? "+" : "−"}{Math.abs(q.r).toFixed(2)}</b><span>{lab(q.a)} <em>vs</em> {lab(q.b)}</span><small>{q.n} outings</small></button></li>)}</ul>
        )}
        <p className="hint">With this many pairs checked, a few will look strong by chance. Treat these as things to look into, not findings.</p>
      </section>
    </div>
  );
}

/** Pins: every metric before vs since a pin, judged against his normal outing-to-outing spread. */
export function PinsView({ pins, selPin, onSel, outs, rowsBy, types, children }: { pins: Pin[]; selPin: string | null; onSel: (id: string | null) => void; outs: Outing[]; rowsBy: Map<string, PitchRow[]>; types: string[]; children?: ReactNode }) {
  const pin = pins.find((p) => p.id === selPin) ?? null;
  const [nB, setNB] = useState<number | null>(10);
  if (!pins.length) return <section className="card tr-sec"><div className="sec-title">Pins</div><p className="hint">No pins yet. Add one in the side panel (grip change, mechanics change, health, other) and it shows here with every metric before vs since.</p></section>;
  const games = outs.filter((o) => !o.pen);
  const before = pin ? games.filter((o) => o.date < pin.date) : [], since = pin ? games.filter((o) => o.date >= pin.date) : [];
  const bWin = nB == null ? before : before.slice(-nB);
  const list = pin?.pitch ? [pin.pitch] : types;
  const tag = (e: number | null) => (e == null ? ["—", "dim"] : Math.abs(e) < 1 ? ["Within normal", "dim"] : Math.abs(e) < 2 ? ["Notable", "amb"] : ["Big change", "red"]);
  const Spark = ({ vals, cut }: { vals: (number | null)[]; cut: number }) => {
    const v = vals.map((x, i) => [i, x] as const).filter((p): p is readonly [number, number] => p[1] != null); if (v.length < 2) return null;
    const lo = Math.min(...v.map((p) => p[1])), hi = Math.max(...v.map((p) => p[1])), sp = hi - lo || 1, w = 110, h = 26, X = (i: number) => 2 + (i / Math.max(1, vals.length - 1)) * (w - 4), Y = (y: number) => h - 3 - ((y - lo) / sp) * (h - 6);
    return <svg width={w} height={h} className="tv-spark"><line x1={X(cut - 0.5)} x2={X(cut - 0.5)} y1={0} y2={h} stroke={pin ? pinColor(pin.kind) : "#eaaa00"} strokeDasharray="2 2" /><path d={v.map(([i, y], k) => `${k ? "L" : "M"}${X(i)},${Y(y)}`).join("")} fill="none" stroke="#8fb1d9" strokeWidth={1.4} />{v.map(([i, y]) => <circle key={i} cx={X(i)} cy={Y(y)} r={1.8} fill={i >= cut ? "#eaaa00" : "#8fb1d9"} />)}</svg>;
  };
  const seq = [...bWin, ...since];
  return (
    <>
      <section className="card tr-sec tv-pins">
        <div className="tv-pinlist">
          {pins.slice().reverse().map((p) => (
            <button key={p.id} type="button" className={pin?.id === p.id ? "is-on" : ""} style={{ borderLeftColor: pinColor(p.kind) }} onClick={() => onSel(p.id)}>
              <b>{pinLabel(p.kind)}</b><span>{shortDate(p.date)}, {p.date.slice(0, 4)}{p.pitch && ` · ${p.pitch}`}</span>{p.note && <small>{p.note}</small>}
            </button>
          ))}
        </div>
        {pin && (
          <div className="tv-pincard" style={{ borderTopColor: pinColor(pin.kind) }}>
            <div className="tv-head">
              <div className="sec-title">Since {pinLabel(pin.kind).toLowerCase()} · {shortDate(pin.date)}, {pin.date.slice(0, 4)}{pin.pitch && ` · ${pin.pitch}`} <span className="ars-sub">{pin.note}</span></div>
              <div className="segmented"><span className="sn-lab">Before =</span>{([[5, "Last 5"], [10, "Last 10"], [null, "All"]] as [number | null, string][]).map(([v, l]) => <button key={l} type="button" className={nB === v ? "is-on" : ""} onClick={() => setNB(v)}>{l}</button>)}</div>
            </div>
            <p className="hint">{since.length} game outing{since.length === 1 ? "" : "s"} since · compared with {bWin.length} before{since.length < 3 && " · fewer than 3 outings since, so treat changes as early reads"}</p>
            {!since.length ? <p className="hint">No outings since this pin yet.</p> : (
              <div className="ars-table-wrap">
                <table className="ars-table tv-pint">
                  <thead><tr><th>Pitch</th><th>Metric</th><th>Before</th><th>Since</th><th>Change</th><th title="Change ÷ his outing-to-outing spread before the pin">Size</th><th>Read</th><th>By outing</th></tr></thead>
                  <tbody>
                    {list.flatMap((t) => {
                      const mets = METS.map((m) => {
                        const g = (o: Outing) => { const x = o.byType[t]; return x && x.n >= 3 && x[m.key] != null ? (x[m.key] as number) : null; };
                        const b = bWin.map(g).filter((x): x is number => x != null), a = since.map(g).filter((x): x is number => x != null);
                        const mb = mean(b), ma = mean(a), s = sdv(b), d = mb != null && ma != null ? ma - mb : null, e = d != null && s ? d / s : null;
                        return { m, mb, ma, d, e, vals: seq.map(g) };
                      }).filter((r) => r.ma != null).sort((p, q) => Math.abs(q.e ?? 0) - Math.abs(p.e ?? 0));
                      const rs = (os: Outing[]) => os.flatMap((o) => (rowsBy.get(o.game) ?? []).filter((r) => r.type === t));
                      const rb = resOf(rs(bWin)), ra = resOf(rs(since));
                      const ub = bWin.length ? mean(bWin.map((o) => (o.byType[t]?.n ?? 0) / o.n)) : null, ua = mean(since.map((o) => (o.byType[t]?.n ?? 0) / o.n));
                      const resRows: [string, number | null, number | null, 1 | -1][] = [["Usage", ub, ua, 1], ["Whiff%", rb.whiff, ra.whiff, 1], ["CSW%", rb.csw, ra.csw, 1], ["Chase%", rb.chase, ra.chase, 1], ["Hard-hit%", rb.hard, ra.hard, -1]];
                      return [
                        ...mets.map((r, k) => { const [w, c] = tag(r.e); return (
                          <tr key={t + r.m.key}>
                            {k === 0 ? <th scope="row" rowSpan={mets.length + resRows.length}><i style={{ background: pitchColor(t) }} />{t}</th> : null}
                            <td>{r.m.label} <span className="dim">{r.m.unit}</span></td>
                            <td>{r.mb == null ? "—" : r.m.key === "spin" ? Math.round(r.mb).toLocaleString() : r.mb.toFixed(r.m.dp)}</td>
                            <td><b>{r.m.key === "spin" ? Math.round(r.ma!).toLocaleString() : r.ma!.toFixed(r.m.dp)}</b></td>
                            <td>{r.d == null ? "—" : `${r.d >= 0 ? "+" : "−"}${Math.abs(r.d).toFixed(r.m.dp)}`}</td>
                            <td>{r.e == null ? "—" : `${Math.abs(r.e).toFixed(1)}×`}</td>
                            <td><span className={`tv-tag ${c}`}>{w}</span></td>
                            <td><Spark vals={r.vals} cut={bWin.length} /></td>
                          </tr>); }),
                        ...resRows.map(([l, b, a, good], k) => { const d = b != null && a != null ? a - b : null; return (
                          <tr key={t + l} className={k === 0 ? "tv-res1" : ""}>
                            {mets.length === 0 && k === 0 ? <th scope="row" rowSpan={resRows.length}><i style={{ background: pitchColor(t) }} />{t}</th> : null}
                            <td>{l}</td><td>{pc(b)}</td><td><b>{pc(a)}</b></td>
                            <td className={d == null || Math.abs(d) < 0.02 ? "dim" : d * good > 0 ? "up" : "dn"}>{d == null ? "—" : `${d >= 0 ? "+" : "−"}${Math.abs(d * 100).toFixed(0)}`}</td>
                            <td colSpan={3} className="dim">{k === 0 ? "results: percentage-point change" : ""}</td>
                          </tr>); }),
                      ];
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <p className="hint">Size = the change ÷ how much that number normally moves from outing to outing before the pin. Within normal under 1×, Notable 1–2×, Big change 2× or more. Sorted biggest first within each pitch.</p>
          </div>
        )}
      </section>
      {children}
    </>
  );
}
