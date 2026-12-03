import { useEffect, useMemo, useState } from "react";
import { pitchColor } from "../../lib/pitchColors";
import { countOutcomes } from "../../lib/outcomes";
import { tally } from "../../lib/sequencing";
import { cell, flagsAt, METS, shapeRead, type Flag } from "../../lib/monitor";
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
export function SnapshotBody({ outs, i, types, rowsBy, n, pins, picked, onPick, axis, onJump, chartOuts }: {
  outs: Outing[]; i: number; types: string[]; rowsBy: Map<string, PitchRow[]>; n: number | null; pins: Pin[];
  picked?: string | null; onPick?: (t: string | null) => void; axis?: Axis; onJump?: (t: string) => void; chartOuts?: Outing[];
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
          const sh = shapeRead(outs, i, t, n);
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
      {picked && axis && onPick && <PitchResults t={picked} outs={chartOuts ?? outs} rowsBy={rowsBy} axis={axis} onClose={() => onPick(null)} />}
    </div>
  );
}

/** One pitch's results by outing. */
function PitchResults({ t, outs, rowsBy, axis, onClose }: { t: string; outs: Outing[]; rowsBy: Map<string, PitchRow[]>; axis: Axis; onClose: () => void }) {
  const g = outs.filter((o) => !o.pen);
  const per = g.map((o) => { const rs = (rowsBy.get(o.game) ?? []).filter((r) => r.type === t); return rs.length >= 3 ? { ...rates(rs), usage: rs.length / o.n } : null; });
  const s = (k: keyof Rates, name: string, color: string) => [{ name, color, values: per.map((p) => (p ? p[k] ?? null : null)) }];
  const noop = () => {};
  const f = (v: number) => `${(v * 100).toFixed(0)}%`;
  return (
    <div className="sn-pr" style={{ borderTopColor: pitchColor(t) }}>
      <div className="sn-pr-head"><div className="sec-title">{t} results by outing</div><button type="button" className="ghost" onClick={onClose}>Close</button></div>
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
