import { useMemo, useState } from "react";
import type { PitchRow } from "../lib/types";
import { bestPairs } from "../lib/bestPairs";
import { countOutcomes, type Outcomes } from "../lib/outcomes";
import { comboKey, tighterThan, useReference, type BinCounts, type ComboRef } from "../lib/reference";

/** All his back-to-back pairs, every combo: tunneled vs not, what happened on the second pitch, and how results move with separation. */
type Stat = { key: string; label: string; title: string; better: 1 | -1; his: (o: Outcomes) => [number, number]; ref: (s: BinCounts) => [number, number] };
const STATS: Stat[] = [
  { key: "whiff", label: "Whiff%", title: "Whiffs ÷ swings", better: 1, his: (o) => [o.whiffs, o.swings], ref: (s) => [s.whiffs ?? 0, s.swings ?? 0] },
  { key: "swstr", label: "Swinging strike%", title: "Whiffs ÷ pitches", better: 1, his: (o) => [o.whiffs, o.pitches], ref: (s) => [s.whiffs ?? 0, s.n ?? 0] },
  { key: "csw", label: "CSW%", title: "(Called strikes + whiffs) ÷ pitches", better: 1, his: (o) => [o.calledStrikes + o.whiffs, o.pitches], ref: (s) => [(s.calledStrikes ?? 0) + (s.whiffs ?? 0), s.n ?? 0] },
  { key: "chase", label: "Chase%", title: "Swings at pitches outside the zone ÷ pitches outside the zone", better: 1, his: (o) => [o.chases, o.outOfZone], ref: (s) => [s.chases ?? 0, s.outOfZone ?? 0] },
  { key: "hard", label: "Hard-hit%", title: "Balls in play at 95+ mph ÷ balls in play with exit velo", better: -1, his: (o) => [o.hardHit, o.evN], ref: (s) => [s.hard ?? 0, s.evN ?? 0] },
];
const QUINT = ["Elite", "Good", "Average", "Below avg", "Bad"];
const rate = ([a, b]: [number, number]) => (b ? a / b : null);
const pc = (v: number | null) => (v == null ? "—" : `${(v * 100).toFixed(1)}%`);
function z2(a: [number, number], b: [number, number]) {
  const [x1, n1] = a, [x2, n2] = b;
  if (!n1 || !n2) return null;
  const p = (x1 + x2) / (n1 + n2), se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  return se > 0 ? (x1 / n1 - x2 / n2) / se : null;
}
const add = (a: BinCounts, b: BinCounts) => { const o: BinCounts = { ...a }; for (const [k, v] of Object.entries(b)) o[k] = (o[k] ?? 0) + v; return o; };

export default function TunnelOverall({ rows }: { rows: PitchRow[] }) {
  const ref = useReference();
  const [pool, setPool] = useState<"P4" | "BIG12">("P4");
  const [stat, setStat] = useState("whiff");
  const res = useMemo(() => {
    if (!ref) return null;
    const comp = ref.competitive, refs = ref.pools[pool] ?? {};
    const pairs = bestPairs(rows, { mode: "consecutive", limit: Number.POSITIVE_INFINITY, minPlateIn: ref.minPlateIn, sameType: true })
      .filter((p) => !comp || (Math.abs(p.next.side) <= comp.side && p.next.height >= comp.low && p.next.height <= comp.high));
    const T: PitchRow[] = [], N: PitchRow[] = [], Q: PitchRow[][] = [[], [], [], [], []];
    const combos = new Map<string, { c: ComboRef; t: PitchRow[]; n: PitchRow[]; label: string }>();
    for (const p of pairs) {
      const k = comboKey(p.anchor.type, p.next.type), c = refs[k];
      if (!c) continue;
      const e = combos.get(k) ?? combos.set(k, { c, t: [], n: [], label: `${p.anchor.type} → ${p.next.type}` }).get(k)!;
      const pctile = 100 - tighterThan(c, p.decisionSep);
      Q[Math.min(4, Math.max(0, Math.floor(pctile / 20)))].push(p.next);
      if (p.decisionSep <= c.pct[7]) { T.push(p.next); e.t.push(p.next); } else if (p.decisionSep >= c.pct[11]) { N.push(p.next); e.n.push(p.next); }
    }
    // reference: the same combos he throws, summed
    let rT: BinCounts = {}, rN: BinCounts = {};
    const rQ: BinCounts[] = [{}, {}, {}, {}, {}];
    for (const { c } of combos.values()) {
      if (c.groups) { rT = add(rT, c.groups.tunneled); rN = add(rN, c.groups.notTunneled); }
      for (const [b, v] of Object.entries(c.bins)) { const q = Math.min(4, Math.max(0, Math.floor((100 - tighterThan(c, Number(b) + 0.5)) / 20))); rQ[q] = add(rQ[q], v); }
    }
    return { n: pairs.length, used: T.length + N.length + Q[2].length, T: countOutcomes(T), N: countOutcomes(N), Q: Q.map((q) => countOutcomes(q)), rT, rN, rQ,
      combos: [...combos.values()].map((x) => ({ ...x, oT: countOutcomes(x.t), oN: countOutcomes(x.n) })).sort((a, b) => b.t.length + b.n.length - (a.t.length + a.n.length)) };
  }, [rows, ref, pool]);

  const poolName = pool === "P4" ? "P4" : "Big 12";
  const S = STATS.find((s) => s.key === stat)!;
  return (
    <section className="sepref tvo" aria-label="Tunneled vs not, all pairs">
      <div className="sepref-head">
        <div>
          <div className="sec-title">Tunneled vs not · all his pairs</div>
          <div className="sepref-sub">Every back-to-back pair he threw in this selection, graded against {poolName} pairs of the same combo. Results are on the second pitch.</div>
        </div>
        <div className="segmented" role="radiogroup" aria-label="Reference pool">
          {(["P4", "BIG12"] as const).map((p) => <button key={p} type="button" role="radio" aria-checked={pool === p} className={pool === p ? "is-on" : ""} onClick={() => setPool(p)}>{p === "P4" ? "P4" : "Big 12"}</button>)}
        </div>
      </div>
      {!ref ? <p className="hint">Loading the reference…</p> : !res || res.T.pitches + res.N.pitches < 10 ? <p className="hint">Not enough back-to-back pairs in this selection.</p> : (
        <>
          <div className="ars-table-wrap">
            <table className="ars-table tvo-t">
              <thead><tr><th /><th>Tunneled</th><th>Not tunneled</th><th>Diff</th><th title="Is the gap bigger than chance at these sample sizes?">Real?</th><th>{poolName}: tunneled</th><th>{poolName}: not</th></tr></thead>
              <tbody>
                <tr className="tvo-n"><td>Pairs</td><td>{res.T.pitches}</td><td>{res.N.pitches}</td><td /><td /><td>{(res.rT.n ?? 0).toLocaleString()}</td><td>{(res.rN.n ?? 0).toLocaleString()}</td></tr>
                {STATS.map((s) => {
                  const a = s.his(res.T), b = s.his(res.N), ra = rate(a), rb = rate(b), z = z2(a, b), d = ra != null && rb != null ? ra - rb : null;
                  const real = z == null ? "—" : Math.abs(z) >= 1.96 ? "Yes (95%+)" : Math.abs(z) >= 1.64 ? "Maybe (90%)" : "Not yet";
                  const tone = d == null || z == null || Math.abs(z) < 1.96 ? "" : d * s.better > 0 ? "good" : "bad";
                  return <tr key={s.key}><td title={s.title}>{s.label}</td><td>{pc(ra)} <span className="dim">({a[1]})</span></td><td>{pc(rb)} <span className="dim">({b[1]})</span></td>
                    <td className={`tvn-diff ${tone}`}>{d == null ? "—" : `${d >= 0 ? "+" : "−"}${Math.abs(d * 100).toFixed(1)}`}</td><td>{real}</td>
                    <td>{pc(rate(s.ref(res.rT)))}</td><td>{pc(rate(s.ref(res.rN)))}</td></tr>;
                })}
              </tbody>
            </table>
          </div>
          <p className="hint">Numbers in brackets = what each rate is based on (pairs, swings, pitches out of the zone, balls in play). Tunneled = Elite or Good for that combo, not tunneled = Below avg or Bad; Average pairs ({res.Q[2].pitches}) sit out of this table. {poolName} columns sum the same combos he throws.</p>

          <div className="tvo-corr">
            <div className="sp-bar">
              <div className="sec-title">Results by how tight the tunnel was</div>
              <div className="segmented">{STATS.map((s) => <button key={s.key} type="button" className={stat === s.key ? "is-on" : ""} onClick={() => setStat(s.key)} title={s.title}>{s.label}</button>)}</div>
            </div>
            <Corr his={res.Q.map((o) => S.his(o))} refQ={res.rQ.map((b) => S.ref(b))} poolName={poolName} label={S.label} />
          </div>

          <div className="ars-table-wrap">
            <table className="ars-table tvo-t">
              <thead><tr><th>Combo</th><th>Pairs (T / not)</th><th>Whiff% T</th><th>Whiff% not</th><th>CSW% T</th><th>CSW% not</th></tr></thead>
              <tbody>{res.combos.filter((c) => c.t.length + c.n.length >= 5).map((c) => <tr key={c.label}><td>{c.label}</td><td>{c.t.length} / {c.n.length}</td>
                <td>{pc(rate(STATS[0].his(c.oT)))}</td><td>{pc(rate(STATS[0].his(c.oN)))}</td><td>{pc(rate(STATS[2].his(c.oT)))}</td><td>{pc(rate(STATS[2].his(c.oN)))}</td></tr>)}</tbody>
            </table>
          </div>
          <details className="howto"><summary>How to read this</summary><p className="hint">Pairs = back-to-back pitches in the same PA that finished at least {ref.minPlateIn} in apart, second pitch within 6 in of the zone (same rule as the {poolName} reference). Each pair is graded by its separation at 23.8 ft against {poolName} pairs of the same combo. Count, hitter and location aren't controlled, so a gap here is a correlation, not proof the tunnel caused it. "Real?" uses a two-proportion test.</p></details>
        </>
      )}
    </section>
  );
}

function Corr({ his, refQ, poolName, label }: { his: [number, number][]; refQ: [number, number][]; poolName: string; label: string }) {
  const W = 620, H = 220, L = 46, R = 12, T = 12, B = 40;
  const vals = [...his, ...refQ].map(rate).filter((v): v is number => v != null);
  if (!vals.length) return <p className="hint">No data.</p>;
  const hi = Math.max(...vals) * 1.15 + 0.01, lo = Math.max(0, Math.min(...vals) * 0.8 - 0.01);
  const x = (i: number) => L + ((i + 0.5) / 5) * (W - L - R), y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const ticks = Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4);
  const rp = refQ.map(rate);
  return (
    <figure className="chart">
      <svg viewBox={`0 0 ${W} ${H}`} className="tv-svg" role="img" aria-label={`${label} by tunnel grade`}>
        {ticks.map((v) => <g key={v}><line className="tc-grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text className="tc-tick" x={L - 5} y={y(v) + 3} textAnchor="end">{(v * 100).toFixed(0)}%</text></g>)}
        <path d={rp.map((v, i) => (v == null ? "" : `${i && rp[i - 1] != null ? "L" : "M"}${x(i)},${y(v)}`)).join("")} fill="none" stroke="#8fb1d9" strokeWidth={2} />
        {rp.map((v, i) => v != null && <circle key={`r${i}`} cx={x(i)} cy={y(v)} r={3} fill="#8fb1d9" />)}
        {his.map((h, i) => { const v = rate(h); return v != null && h[1] >= 10 && <g key={`h${i}`}><circle cx={x(i)} cy={y(v)} r={5} fill="#eaaa00" stroke="#fff" strokeWidth={0.8} /></g>; })}
        {QUINT.map((q, i) => <g key={q}><text className="tc-tick" x={x(i)} y={H - 22} textAnchor="middle">{q}</text><text className="tc-tick dim" x={x(i)} y={H - 9} textAnchor="middle">his n={his[i][1]}</text></g>)}
      </svg>
      <div className="sp-key"><span><i style={{ background: "#eaaa00" }} />His pairs (shown at 10+)</span><span><i style={{ background: "#8fb1d9" }} />{poolName}, same combos</span><span className="dim">tighter tunnel ← → looser tunnel</span></div>
    </figure>
  );
}
