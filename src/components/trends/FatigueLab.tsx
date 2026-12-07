import { useEffect, useMemo, useState } from "react";
import type { PitchRow } from "../../lib/types";
import { shortDate, type Outing } from "../../lib/trends";
import { pitchColor } from "../../lib/pitchColors";
import { useCalls } from "../../lib/calls";
import { WVU_CODES } from "../../lib/pairs";
import { loadWvu, staffFresh } from "../../lib/wvuStaff";
import FatigueChecks from "./FatigueChecks";
import type { Pitcher, PitcherSummary } from "../../lib/types";
import {
  BIN, FEATS, FRESH, MIN_TYPE, Z975, type Feat, declineOnset, driftOuting, efficiency, freshScores, mean, phi, pickNull, median, missesOf, paceOf, primaryFb, quant,
  type DriftKind, type DriftOuting, type Miss, type StateMap,
} from "../../lib/fatigue";

type Q = { n: number; p25: number; med: number; p75: number } | null;
type PaceRef = { years: Record<string, Record<"SP" | "RP" | "all", { pace: Q; ppo: Q; spo: Q }>> };
function useJson<T>(url: string) {
  const [v, setV] = useState<T | null>(null);
  useEffect(() => { let alive = true; fetch(url).then((r) => (r.ok ? r.json() : null)).then((x) => alive && setV(x)).catch(() => {}); return () => { alive = false; }; }, [url]);
  return v;
}
const f1 = (v: number | null | undefined, dp = 1) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(dp));
const pct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : `${(v * 100).toFixed(0)}%`);
const ord = (v: number) => { const n = Math.round(v), t = n % 100, u = n % 10; return `${n}${t >= 11 && t <= 13 ? "th" : u === 1 ? "st" : u === 2 ? "nd" : u === 3 ? "rd" : "th"}`; };
const sgn = (v: number, dp = 1) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(dp)}`;

interface Props { gameOuts: Outing[]; rowsBy: Map<string, PitchRow[]>; throws?: string; staff: PitcherSummary[]; pid: string; range: { from: string; to: string } | null }

/** Each WVU pitcher's pace (median seconds between pitches) and pitches per out over the date range, from game outings. */
function useStaffPace(staff: PitcherSummary[], range: { from: string; to: string } | null, st: StateMap | null) {
  const wvu = useMemo(() => staff.filter((p) => p.team && WVU_CODES.has(p.team)), [staff]);
  const [all, setAll] = useState<Pitcher[] | null>(null);
  useEffect(() => { let alive = true; loadWvu(wvu).then((x) => alive && setAll(x)); return () => { alive = false; }; }, [wvu]);
  return useMemo(() => (all ?? []).map((p) => {
    const g = new Map<string, PitchRow[]>();
    for (const r of p.pitches) { if (r.pen || (range && (r.date < range.from || r.date > range.to))) continue; const k = `${r.date}|${r.opponent}`; const a = g.get(k); if (a) a.push(r); else g.set(k, [r]); }
    const outs = [...g.values()].filter((rs) => rs.length >= 10);
    const gaps = outs.flatMap((rs) => paceOf(rs, st ?? undefined).map((q) => q.s));
    const e = outs.map(efficiency), o = e.reduce((a, x) => a + x.outs, 0), n = e.reduce((a, x) => a + x.pitches, 0);
    return { id: p.id, name: p.name, outings: outs.length, pace: gaps.length >= 50 ? median(gaps) : null, ppo: o >= 9 ? n / o : null };
  }).filter((x) => x.pace != null && x.ppo != null), [all, range, st]);
}

export default function FatigueLab({ gameOuts, rowsBy, staff, pid, range }: Props) {
  const outs = useMemo(() => gameOuts.filter((o) => (rowsBy.get(o.game) ?? []).length >= 10), [gameOuts, rowsBy]);
  const [sel, setSel] = useState<string | null>(null);
  const cur = outs.find((o) => o.game === sel) ?? outs[outs.length - 1];
  const [ref, setRef] = useState<"usual" | "today">("usual");
  const allRows = useMemo(() => outs.map((o) => rowsBy.get(o.game) ?? []), [outs, rowsBy]);
  const st = useJson<StateMap>("/data/awre_state.json");
  const paceRef = useJson<PaceRef>("/data/pace_ref.json");
  const calls = useCalls();
  const team = useStaffPace(staff, range, st);

  const rows = cur ? rowsBy.get(cur.game) ?? [] : [];
  const nullOf = useMemo(() => {
    const m = {} as Record<"shape" | "delivery", number[][]>;
    for (const k of ["shape", "delivery"] as const) m[k] = freshScores(allRows, k, ref);
    return m;
  }, [allRows, ref]);
  const [staffNull, setStaffNull] = useState<Record<string, number[]>>({});
  useEffect(() => {
    let alive = true;
    const wvu = staff.filter((p) => p.team && WVU_CODES.has(p.team));
    Promise.all((["shape", "delivery"] as const).flatMap((k) => (["usual", "today"] as const).map((r) => staffFresh(wvu, k, r).then((m) => [`${k}|${r}`, [...m.entries()].filter(([id]) => id !== pid).flatMap(([, v]) => v)] as const))))
      .then((xs) => alive && setStaffNull(Object.fromEntries(xs)));
    return () => { alive = false; };
  }, [staff, pid]);
  const nullOthers = (k: "shape" | "delivery", r: "usual" | "today" = ref) => pickNull((r === ref ? nullOf[k] : []).filter((_, i) => allRows[i] !== rows).flat(), staffNull[`${k}|${r}`] ?? []);
  const shape = useMemo(() => (cur ? driftOuting(rows, allRows, "shape", ref, nullOthers("shape")) : null), [cur, rows, allRows, ref, nullOf, staffNull]);   // eslint-disable-line react-hooks/exhaustive-deps
  const deliv = useMemo(() => (cur ? driftOuting(rows, allRows, "delivery", ref, nullOthers("delivery")) : null), [cur, rows, allRows, ref, nullOf, staffNull]);   // eslint-disable-line react-hooks/exhaustive-deps
  const fb = useMemo(() => primaryFb(rows) ?? primaryFb(allRows.flat()), [rows, allRows]);
  const dec = useMemo(() => (cur && fb ? declineOnset(rows, fb) : null), [cur, rows, fb]);
  const per = useMemo(() => outs.map((o, i) => {
    const rs = allRows[i], pace = paceOf(rs, st ?? undefined), e = efficiency(rs);
    const ps = pace.map((p) => p.s), med = ps.length >= 5 ? median(ps) : null;
    return { o, pace, ps, med, e, spo: med != null && e.ppo != null ? med * e.ppo : null };
  }), [outs, allRows, st]);
  const nullU = useMemo(() => ({ shape: freshScores(allRows, "shape", "usual"), delivery: freshScores(allRows, "delivery", "usual") }), [allRows]);
  const onsets = useMemo(() => outs.map((o, i) => ({ o, shape: driftOuting(allRows[i], allRows, "shape", "usual", pickNull(nullU.shape.filter((_, j) => j !== i).flat(), staffNull["shape|usual"] ?? [])).onset, deliv: driftOuting(allRows[i], allRows, "delivery", "usual", pickNull(nullU.delivery.filter((_, j) => j !== i).flat(), staffNull["delivery|usual"] ?? [])).onset, velo: (() => { const f = primaryFb(allRows[i]); return f ? declineOnset(allRows[i], f)?.at ?? null : null; })() })), [outs, allRows, fb, staffNull]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (!cur) return <section className="card tr-sec"><div className="sec-title">Fatigue</div><p className="hint">No game outings with 10+ pitches in this range.</p></section>;
  const ci = outs.indexOf(cur), pc = per[ci];
  const typical = median(per.map((p) => p.e.pitches));
  const role: "SP" | "RP" = typical >= 50 ? "SP" : "RP";
  const yr = (() => { const ys = Object.keys(paceRef?.years ?? {}).sort(); const y = cur.date.slice(0, 4); return ys.includes(y) && Number(cur.date.slice(5, 7)) <= 7 ? y : ys.filter((x) => x <= y).pop() ?? ys[ys.length - 1]; })();
  const d1 = yr ? paceRef?.years[yr]?.[role] : undefined;
  const others = per.filter((_, i) => i !== ci);
  const hisMed = (k: (p: (typeof per)[number]) => number | null) => { const v = others.map(k).filter((x): x is number => x != null && Number.isFinite(x)); return v.length >= 3 ? median(v) : null; };

  return (
    <>
      <section className="card tr-sec fz-top">
        <div className="tv-head"><div className="sec-title">Fatigue <span className="ars-sub">one outing read pitch by pitch against his fresh self · not an injury predictor</span></div></div>
        <div className="fz-pick">
          <label>Outing <select value={cur.game} onChange={(e) => setSel(e.target.value)}>
            {outs.slice().reverse().map((o) => <option key={o.game} value={o.game}>{shortDate(o.date)} {o.date.slice(0, 4)} · {o.opp} · {o.n} pitches</option>)}
          </select></label>
          <div className="segmented" role="radiogroup" aria-label="Compare to">
            <button type="button" className={ref === "usual" ? "is-on" : ""} onClick={() => setRef("usual")} title={`His first ${FRESH} pitches in every other outing in this range`}>vs his usual fresh</button>
            <button type="button" className={ref === "today" ? "is-on" : ""} onClick={() => setRef("today")} title={`His first ${FRESH} pitches of this outing`}>vs today's first {FRESH}</button>
          </div>
        </div>
        <FlagStrip shape={shape} deliv={deliv} dec={dec} pace={pc} paceMed={hisMed((p) => p.med)} ppoMed={hisMed((p) => p.e.ppo)} d1={d1} />
      </section>

      <div className="fz-stack">
        <DriftCard title="Shape drift" sub="IVB, HB, spin axis" d={shape} kind="shape" n={rows.length} />
        <DriftCard title="Delivery drift" sub="velo, release height and side, extension, spin" d={deliv} kind="delivery" n={rows.length} />
      </div>

      <DeclineCard dec={dec} fb={fb} onsets={onsets} cur={cur} />

      <PaceCard per={per} ci={ci} hasState={!!st} />

      <EffCard per={per} ci={ci} d1={d1} role={role} yr={yr} />

      <QuadCard per={per} ci={ci} d1={d1} role={role} yr={yr} team={team} pid={pid} />

      <MissCard outs={outs} allRows={allRows} ci={ci} calls={calls} />

      <FatigueChecks staff={staff} st={st} />
    </>
  );
}

// ---------- flag strip ----------
function FlagStrip({ shape, deliv, dec, pace, paceMed, ppoMed, d1 }: {
  shape: DriftOuting | null; deliv: DriftOuting | null; dec: ReturnType<typeof declineOnset>; pace: { med: number | null; e: ReturnType<typeof efficiency> };
  paceMed: number | null; ppoMed: number | null; d1?: { pace: Q; ppo: Q; spo: Q };
}) {
  const chips: { lvl: "red" | "amb" | "ok"; t: string; d: string }[] = [];
  const drv = (x: DriftOuting | null) => { const b = x?.bins.find((y) => y.from === x.onset); return b?.driver ? `${b.driver.type} ${b.driver.label.toLowerCase()} ${sgn(b.driver.d, b.driver.dp)}${b.driver.unit === "°" ? "°" : ` ${b.driver.unit}`}` : ""; };
  const from1 = (x: DriftOuting | null) => x?.onset === 1;
  chips.push(shape?.onset != null ? { lvl: from1(shape) ? "amb" : "red", t: from1(shape) ? "Shape off his usual from pitch 1" : `Shape drifted from pitch ${shape.onset}`, d: drv(shape) } : { lvl: "ok", t: "Shape held", d: shape?.bins.length ? `most unusual stretch: ${ord(phi(shape.maxZ) * 100)} percentile (line: 97.5th)` : "not enough pitches" });
  chips.push(deliv?.onset != null ? { lvl: from1(deliv) ? "amb" : "red", t: from1(deliv) ? "Delivery off his usual from pitch 1" : `Delivery drifted from pitch ${deliv.onset}`, d: drv(deliv) } : { lvl: "ok", t: "Delivery held", d: deliv?.bins.length ? `most unusual stretch: ${ord(phi(deliv.maxZ) * 100)} percentile (line: 97.5th)` : "not enough pitches" });
  if (dec) chips.push(dec.at != null ? { lvl: "red", t: `Velo dropped at pitch ${dec.at}`, d: `${f1(dec.before)} → ${f1(dec.after)} mph` } : { lvl: "ok", t: "No velo drop", d: `${f1(dec.before)} → ${f1(dec.after)} mph at its biggest split` });
  if (pace.med != null && paceMed != null) { const d = pace.med - paceMed; chips.push({ lvl: d > 3 ? "red" : d > 1.5 ? "amb" : "ok", t: `Pace ${f1(pace.med)} s`, d: `${sgn(d)} s vs his median${d1?.pace ? ` · D1 ${f1(d1.pace.med)} s` : ""}` }); }
  if (pace.e.ppo != null && ppoMed != null) { const d = pace.e.ppo - ppoMed; chips.push({ lvl: d > 1 ? "red" : d > 0.5 ? "amb" : "ok", t: `${f1(pace.e.ppo)} pitches/out`, d: `${sgn(d)} vs his median${d1?.ppo ? ` · D1 ${f1(d1.ppo.med)}` : ""}` }); }
  return <div className="fz-strip">{chips.map((c, i) => <div key={i} className={`fz-chip ${c.lvl}`}><b>{c.t}</b><span>{c.d}</span></div>)}</div>;
}

// ---------- drift chart ----------
function DriftCard({ title, sub, d, kind, n }: { title: string; sub: string; d: DriftOuting | null; kind: DriftKind; n: number }) {
  const [hov, setHov] = useState<number | null>(null);
  if (!d || d.bins.length < 2) return <section className="card tr-sec"><div className="sec-title">{title}</div><p className="hint">Needs 2+ stretches of {BIN} pitches and 8+ fresh pitches of a type in his other outings.</p></section>;
  const W = 760, H = 220, L = 70, R = 10, T = 12, B = 34;
  const zs = d.bins.map((b) => b.z), hi = Math.max(3.6, ...zs) + 0.3, lo = Math.min(-0.6, ...zs) - 0.2;
  const x = (i: number) => L + ((i + 0.5) / d.bins.length) * (W - L - R), y = (z: number) => T + (1 - (z - lo) / (hi - lo)) * (H - T - B);
  const h = hov != null ? d.bins[hov] : null;
  const fs = FEATS[kind];
  const types = [...new Set(d.bins.flatMap((b) => b.parts.map((p) => p.type)))];
  const TICKS: [number, string][] = [[0, "50th"], [1.28, "90th"], [Z975, "97.5th"], [3.09, "99.9th"]];
  return (
    <section className="card tr-sec">
      <div className="sec-title">{title} <span className="ars-sub">{sub} · every {BIN} pitches</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} className="tv-svg" role="img" aria-label={`${title} by pitch count`}>
        <rect x={L} y={T} width={W - L - R} height={Math.max(0, y(Z975) - T)} className="fz-hot" />
        {TICKS.filter(([v]) => v >= lo && v <= hi).map(([v, l]) => <g key={l}><line className="tc-grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text className="tc-tick" x={L - 5} y={y(v) + 3} textAnchor="end">{l}</text></g>)}
        <line x1={L} x2={W - R} y1={y(Z975)} y2={y(Z975)} className="fz-line97" />
        <text className="tc-tick" x={W - R} y={y(Z975) - 4} textAnchor="end">unusual: past 97.5% of his fresh stretches</text>
        <text className="tc-tick" x={12} y={(T + H - B) / 2} transform={`rotate(-90 12 ${(T + H - B) / 2})`} textAnchor="middle">percentile vs fresh</text>
        <path d={d.bins.map((b, i) => `${i ? "L" : "M"}${x(i)},${y(b.z)}`).join("")} fill="none" stroke="#8fb1d9" strokeWidth={2} />
        {d.bins.map((b, i) => <g key={i} onMouseEnter={() => setHov(i)} onMouseLeave={() => setHov(null)}>
          <rect x={x(i) - 20} y={T} width={40} height={H - T - B} fill="transparent" />
          <circle cx={x(i)} cy={y(b.z)} r={hov === i ? 5 : 3.5} fill={b.z > Z975 ? "#ef5350" : "#8fb1d9"} />
          <text className="tc-tick" x={x(i)} y={H - 18} textAnchor="middle">{b.from}–{b.to}</text>
        </g>)}
        {d.onset != null && <line x1={x(d.bins.findIndex((b) => b.from === d.onset))} x2={x(d.bins.findIndex((b) => b.from === d.onset))} y1={T} y2={H - B} className="fz-onset" />}
        <text className="tc-tick" x={(L + W - R) / 2} y={H - 3} textAnchor="middle">pitch count ({n} total)</text>
      </svg>
      <p className="hint fz-read">{h ? <>Pitches {h.from}–{h.to}: more unusual than {(phi(h.z) * 100).toFixed(phi(h.z) > 0.99 ? 1 : 0)}% of his fresh stretches ({h.n} pitches).</> : "Hover a point for its percentile."}</p>
      <WhatMoved d={d} fs={fs} types={types} />
      <div className="sp-key">{types.map((t) => <span key={t}><i style={{ background: pitchColor(t) }} />{t}</span>)}<span className="dim">band = smallest change that counts</span></div>
      <div className="fz-mini-grid">
        {fs.map((f, j) => <MiniTrend key={f.key} f={f} j={j} d={d} types={types} hov={hov} />)}
      </div>
      <p className="hint">A change counts only if it's past both lines: bigger than his normal wobble for that many pitches, and bigger than {fs.map((f) => `${f.floor}${f.unit === "°" ? "°" : ` ${f.unit}`} ${f.label.toLowerCase()}`).join(", ")}. A pitch type needs {MIN_TYPE}+ pitches in a stretch to be read, and with 6+ its single strangest pitch is left out.</p>
      <p className="hint">Top: how unusual each stretch is overall, as a percentile of his fresh stretches (pitches 1–30 of every other outing in this range, read the same way) (all pitch types at once, allowing for how much {kind === "shape" ? "IVB, HB and spin axis" : "velo, release, extension and spin"} normally move together and from one outing to the next). Small charts: each number's change from fresh by stretch, in its own units, one line per pitch type; inside the band is too small to matter. Drifting = two stretches in a row past the 97.5th percentile. Past it from pitch 1 means the day started off his usual; switch to "vs today's first 25" to read fatigue alone.</p>
    </section>
  );
}

/** The few biggest, clearest changes in the outing, in words. */
function WhatMoved({ d, fs, types }: { d: DriftOuting; fs: Feat[]; types: string[] }) {
  const items: { t: string; f: Feat; v: number; z: number; from: number; to: number }[] = [];
  for (const b of d.bins.slice(1)) for (const p of b.parts) fs.forEach((f, j) => { if (Math.abs(p.z[j]) >= 2 && Math.abs(p.d[j]) > f.floor) items.push({ t: p.type, f, v: p.d[j], z: p.z[j], from: b.from, to: b.to }); });
  // keep the strongest stretch per pitch x stat
  const best = new Map<string, (typeof items)[number]>();
  for (const it of items) { const k = `${it.t}|${it.f.key}`; const o = best.get(k); if (!o || Math.abs(it.z) > Math.abs(o.z)) best.set(k, it); }
  const top = [...best.values()].sort((a, b) => Math.abs(b.z) - Math.abs(a.z)).slice(0, 4);
  void types;
  return (
    <div className="fz-moved">
      <b>What moved most</b>
      {top.length ? <ul>{top.map((it) => <li key={`${it.t}${it.f.key}`}><i className="cmd-dotkey" style={{ background: pitchColor(it.t) }} />{it.t} {it.f.label.toLowerCase()} {sgn(it.v, it.f.dp)}{it.f.unit === "°" ? "°" : ` ${it.f.unit}`} vs fresh in pitches {it.from}–{it.to} <span className="dim">({Math.abs(it.z) >= 3 ? "big" : "clear"} change)</span></li>)}</ul>
        : <p className="hint">Nothing moved past both his normal wobble and the smallest change that matters (below) after the first 15 pitches.</p>}
    </div>
  );
}

function MiniTrend({ f, j, d, types, hov }: { f: Feat; j: number; d: DriftOuting; types: string[]; hov: number | null }) {
  const W = 240, H = 120, L = 34, R = 6, T = 16, B = 18;
  const pts = types.map((t) => ({ t, v: d.bins.map((b) => { const p = b.parts.find((q) => q.type === t); return p ? p.d[j] : null; }) }));
  const main = types.map((t) => ({ t, n: d.bins.reduce((a, b) => a + (b.parts.find((q) => q.type === t)?.n ?? 0), 0) })).sort((a, b) => b.n - a.n)[0]?.t;
  void main;
  const band = f.floor;
  const vals = pts.flatMap((p) => p.v.filter((x): x is number => x != null));
  const m = Math.max(band * 1.3, ...vals.map(Math.abs), 1e-3) * 1.1;
  const x = (i: number) => L + ((i + 0.5) / d.bins.length) * (W - L - R), y = (v: number) => T + (1 - (v + m) / (2 * m)) * (H - T - B);
  return (
    <figure className="fz-mini">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${f.label} change by stretch`}>
        <text x={L} y={11} className="fz-mini-t">{f.label} <tspan className="dim">({f.unit === "°" ? "°" : f.unit} vs fresh)</tspan></text>
        {band > 0 && <rect x={L} y={y(band)} width={W - L - R} height={y(-band) - y(band)} className="fz-band" />}
        <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="sp-axis-l" />
        {[m * 0.8, -m * 0.8].map((v) => <text key={v} x={L - 3} y={y(v) + 3} className="tc-tick" textAnchor="end">{sgn(v, f.dp)}</text>)}
        {hov != null && <line x1={x(hov)} x2={x(hov)} y1={T} y2={H - B} className="fz-mid" />}
        {pts.map(({ t, v }) => <path key={t} d={v.map((q, i) => (q == null ? "" : `${i && v[i - 1] != null ? "L" : "M"}${x(i)},${y(q)}`)).join("")} fill="none" stroke={pitchColor(t)} strokeWidth={1.8} />)}
        {pts.map(({ t, v }) => v.map((q, i) => q != null && <circle key={`${t}${i}`} cx={x(i)} cy={y(q)} r={2} fill={pitchColor(t)} />))}
        {d.bins.map((b, i) => (d.bins.length <= 5 || i % 2 === 0 || i === d.bins.length - 1) && <text key={i} x={x(i)} y={H - 5} className="tc-tick" textAnchor="middle">{b.from}–{b.to}</text>)}
      </svg>
    </figure>
  );
}

// ---------- decline onset ----------
function DeclineCard({ dec, fb, onsets, cur }: { dec: ReturnType<typeof declineOnset>; fb: string | null; onsets: { o: Outing; shape: number | null; deliv: number | null; velo: number | null }[]; cur: Outing }) {
  const W = 760, H = 200, L = 44, R = 10, T = 10, B = 30;
  return (
    <section className="card tr-sec">
      <div className="sec-title">Where he starts to decline <span className="ars-sub">{fb ?? "fastball"} velo through the outing · best single break point</span></div>
      <div className="fz-grid2b">
        {!dec ? <p className="hint">Needs 14+ {fb ?? "fastballs"} in the outing.</p> : (() => {
          const vs = dec.pts.map((p) => p.v), lo = Math.min(...vs) - 0.5, hi = Math.max(...vs) + 0.5, maxPc = Math.max(...dec.pts.map((p) => p.pc));
          const x = (pc: number) => L + (pc / maxPc) * (W - L - R), y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
                    return (
            <svg viewBox={`0 0 ${W} ${H}`} className="tv-svg" role="img" aria-label="Fastball velo by pitch count">
              {Array.from({ length: 5 }, (_, i) => lo + ((hi - lo) * i) / 4).map((v) => <g key={v}><line className="tc-grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text className="tc-tick" x={L - 5} y={y(v) + 3} textAnchor="end">{v.toFixed(1)}</text></g>)}
              {dec.pts.map((p, i) => <circle key={i} cx={x(p.pc)} cy={y(p.v)} r={2.6} fill={pitchColor(fb ?? "Fastball")} opacity={0.8} />)}
              {dec.at != null && <>
                <line x1={x(dec.pts[0].pc)} x2={x(dec.at)} y1={y(dec.before)} y2={y(dec.before)} stroke="#fff" strokeWidth={1.6} />
                <line x1={x(dec.at)} x2={x(dec.pts[dec.pts.length - 1].pc)} y1={y(dec.after)} y2={y(dec.after)} stroke="#ef5350" strokeWidth={1.6} />
                <line x1={x(dec.at)} x2={x(dec.at)} y1={T} y2={H - B} className="fz-onset" />
                <text className="tc-tick" x={x(dec.at) + 4} y={T + 10}>pitch {dec.at}</text>
              </>}
              {dec.at == null && <line x1={x(dec.pts[0].pc)} x2={x(dec.pts[dec.pts.length - 1].pc)} y1={y(mean(vs))} y2={y(mean(vs))} stroke="#fff" strokeWidth={1.2} strokeDasharray="4 4" />}
              <text className="tc-tick" x={(L + W - R) / 2} y={H - 4} textAnchor="middle">pitch count in the outing</text>
            </svg>
          );
        })()}
        <table className="ars-table fz-t">
          <thead><tr><th>Outing</th><th title="First pitch of two straight unusual stretches">Shape</th><th>Delivery</th><th title="Velo break point">Velo</th></tr></thead>
          <tbody>{onsets.slice().reverse().slice(0, 12).map((x) => <tr key={x.o.game} className={x.o.game === cur.game ? "is-on" : ""}><td>{shortDate(x.o.date)}</td><td>{x.shape ?? "—"}</td><td>{x.deliv ?? "—"}</td><td>{x.velo ?? "—"}</td></tr>)}</tbody>
        </table>
      </div>
      <p className="hint">Break point = where splitting his {fb?.toLowerCase() ?? "fastball"}s into before and after fits best. It counts as a decline only when velo drops 0.8+ mph and the drop is clear of pitch-to-pitch noise (t ≥ 3). The table lists the pitch count where each signal started, by outing (— = it never did).{(() => { const v = onsets.map((x) => x.velo).filter((z): z is number => z != null); return v.length >= 3 ? ` Median velo break point: pitch ${Math.round(median(v))} (${v.length} of ${onsets.length} outings had one).` : ""; })()}</p>
    </section>
  );
}

// ---------- pace ----------
function PaceCard({ per, ci, hasState }: { per: { o: Outing; pace: ReturnType<typeof paceOf>; ps: number[]; med: number | null }[]; ci: number; hasState: boolean }) {
  const p = per[ci], pts = p.pace;
  const known = pts.some((x) => x.on != null);
  const W = 760, H = 220, L = 40, R = 10, T = 10, B = 30;
  const maxPc = Math.max(10, ...pts.map((x) => x.pc)), hi = Math.max(30, ...pts.map((x) => x.s)) + 2;
  const x = (pc: number) => L + (pc / maxPc) * (W - L - R), y = (s: number) => T + (1 - s / hi) * (H - T - B);
  const smooth = pts.map((_, i) => median(pts.slice(Math.max(0, i - 4), i + 5).map((q) => q.s)));
  const col = (q: (typeof pts)[number]) => (q.on == null ? "#8fb1d9" : q.on ? "#eaaa00" : "#4fc3f7");
  const box = per.filter((q) => q.ps.length >= 5);
  const BW = 760, BH = 200, bx = (i: number) => L + ((i + 0.5) / box.length) * (BW - L - R), bhi = Math.max(30, ...box.map((q) => quant(q.ps, 0.9))) + 2, by = (s: number) => T + (1 - s / bhi) * (BH - T - B);
  return (
    <section className="card tr-sec">
      <div className="sec-title">Pace <span className="ars-sub">seconds between pitches inside a PA</span></div>
      {pts.length < 5 ? <p className="hint">No pitch times for this outing.</p> : (
        <svg viewBox={`0 0 ${W} ${H}`} className="tv-svg" role="img" aria-label="Seconds between pitches by pitch count">
          {[0, 10, 20, 30, 40, 50, 60].filter((v) => v <= hi).map((v) => <g key={v}><line className="tc-grid" x1={L} x2={W - R} y1={y(v)} y2={y(v)} /><text className="tc-tick" x={L - 5} y={y(v) + 3} textAnchor="end">{v}</text></g>)}
          {pts.map((q, i) => q.set === "W" ? <circle key={i} cx={x(q.pc)} cy={y(q.s)} r={2.8} fill={col(q)} opacity={0.85} /> : q.set === "S" ? <rect key={i} x={x(q.pc) - 2.5} y={y(q.s) - 2.5} width={5} height={5} fill={col(q)} opacity={0.85} /> : <circle key={i} cx={x(q.pc)} cy={y(q.s)} r={2.6} fill={col(q)} opacity={0.85} />)}
          <path d={pts.map((q, i) => `${i ? "L" : "M"}${x(q.pc)},${y(smooth[i])}`).join("")} fill="none" stroke="#fff" strokeWidth={2} />
          <text className="tc-tick" x={(L + W - R) / 2} y={H - 4} textAnchor="middle">pitch count in the outing</text>
        </svg>
      )}
      <div className="sp-key">
        {known ? <><span><i style={{ background: "#4fc3f7" }} />Bases empty</span><span><i style={{ background: "#eaaa00" }} />Runners on</span><span>● windup · ■ stretch</span></> : <span><i style={{ background: "#8fb1d9" }} />{hasState ? "No AWRE runner data for this outing (away game, or before Aug 28, 2025)" : "Runner data not built yet"}</span>}
        <span><i style={{ background: "#fff", borderRadius: 0, height: 2 }} />Rolling median (9 pitches)</span>
      </div>
      {box.length >= 2 && (
        <svg viewBox={`0 0 ${BW} ${BH}`} className="tv-svg" role="img" aria-label="Pace by outing">
          {[0, 10, 20, 30, 40].filter((v) => v <= bhi).map((v) => <g key={v}><line className="tc-grid" x1={L} x2={BW - R} y1={by(v)} y2={by(v)} /><text className="tc-tick" x={L - 5} y={by(v) + 3} textAnchor="end">{v}</text></g>)}
          {box.map((q, i) => { const a = quant(q.ps, 0.1), b = quant(q.ps, 0.25), m = median(q.ps), c = quant(q.ps, 0.75), d = quant(q.ps, 0.9), w = Math.min(18, (BW - L - R) / box.length * 0.6), on = q.o.game === per[ci].o.game;
            return <g key={q.o.game}>
              <line x1={bx(i)} x2={bx(i)} y1={by(a)} y2={by(d)} stroke={on ? "#eaaa00" : "#8fb1d9"} />
              <rect x={bx(i) - w / 2} y={by(c)} width={w} height={Math.max(1, by(b) - by(c))} fill={on ? "rgba(234,170,0,.35)" : "rgba(143,177,217,.25)"} stroke={on ? "#eaaa00" : "#8fb1d9"} />
              <line x1={bx(i) - w / 2} x2={bx(i) + w / 2} y1={by(m)} y2={by(m)} stroke="#fff" strokeWidth={1.6} />
              {(box.length <= 16 || i % Math.ceil(box.length / 16) === 0) && <text className="tc-tick" x={bx(i)} y={BH - 14} textAnchor="middle">{shortDate(q.o.date)}</text>}
            </g>; })}
          <text className="tc-tick" x={(L + BW - R) / 2} y={BH - 2} textAnchor="middle">box = middle half of his gaps, line = median, whiskers = 10th–90th percentile</text>
        </svg>
      )}
      <p className="hint">First pitch of each PA and gaps over 60 s are left out (mound visits, injuries, long pickoff sequences). Trackman doesn't log pickoffs, so a pitch right after a throw over can read slow.</p>
    </section>
  );
}

// ---------- efficiency ----------
function EffCard({ per, ci, d1, role, yr }: { per: { o: Outing; e: ReturnType<typeof efficiency>; med: number | null; spo: number | null }[]; ci: number; d1?: { pace: Q; ppo: Q; spo: Q }; role: string; yr?: string }) {
  const p = per[ci], others = per.filter((_, i) => i !== ci);
  const med = (k: (e: ReturnType<typeof efficiency>) => number | null) => { const v = others.map((q) => k(q.e)).filter((x): x is number => x != null && Number.isFinite(x)); return v.length >= 3 ? median(v) : null; };
  const T: [string, number | null, number | null, (v: number | null) => string, -1 | 1, string][] = [
    ["Pitches per out", p.e.ppo, med((e) => e.ppo), (v) => f1(v), -1, `D1 ${role} ${yr ?? ""}: ${f1(d1?.ppo?.med)}`],
    ["Pitches per strikeout", p.e.ppk, med((e) => e.ppk), (v) => f1(v), -1, "pitches in PAs that ended in a K ÷ Ks"],
    ["PAs done in ≤3 pitches", p.e.quick, med((e) => e.quick), pct, 1, `${p.e.pas} PAs`],
    ["Strike%", p.e.strike, med((e) => e.strike), pct, 1, `${p.e.pitches} pitches`],
    ["BB%", p.e.bb, med((e) => e.bb), pct, -1, "walks ÷ PAs (HBP not counted)"],
  ];
  return (
    <section className="card tr-sec">
      <div className="sec-title">Efficiency <span className="ars-sub">this outing vs his median outing in this range</span></div>
      <div className="sn-tiles">
        {T.map(([l, v, m, fmt, good, note]) => { const d = v != null && m != null ? v - m : null; const isPct = fmt === pct;
          return <div key={l} className="sn-tile" title={note}><span>{l}</span><b>{fmt(v)}</b>{d != null ? <em className={Math.abs(d) < (isPct ? 0.02 : 0.2) ? "dim" : d * good > 0 ? "ok" : "bad"}>{isPct ? `${sgn(d * 100, 0)} pts` : sgn(d)} vs his {fmt(m)}</em> : <em className="dim">—</em>}<small className="dim">{note}</small></div>; })}
      </div>
      {!p.e.outsExact && <p className="hint">Outs here count outs and strikeouts by PA result, so a double play counts as one out. The exact outs on each play come with the next full data rebuild.</p>}
    </section>
  );
}

// ---------- pace × efficiency quadrant ----------
function QuadCard({ per, ci, d1, role, yr, team, pid }: { per: { o: Outing; med: number | null; e: ReturnType<typeof efficiency>; spo: number | null }[]; ci: number; d1?: { pace: Q; ppo: Q; spo: Q }; role: string; yr?: string;
  team: { id: string; name: string; outings: number; pace: number | null; ppo: number | null }[]; pid: string }) {
  const [hov, setHov] = useState<string | null>(null);
  const mine = per.filter((p) => p.med != null && p.e.ppo != null && p.e.outs >= 3);
  const me = team.find((t) => t.id === pid);
  const p = per[ci];
  const xs = [...team.map((t) => t.pace!), ...mine.map((q) => q.med!)], ys = [...team.map((t) => t.ppo!), ...mine.map((q) => q.e.ppo!)];
  if (xs.length < 2) return <section className="card tr-sec"><div className="sec-title">Pace × efficiency</div><p className="hint">Loading the staff…</p></section>;
  const xm = d1?.pace?.med ?? median(team.map((t) => t.pace!)), ym = d1?.ppo?.med ?? median(team.map((t) => t.ppo!));
  const x0 = Math.min(...xs, xm) - 1, x1 = Math.max(...xs, xm) + 1, y0 = Math.min(...ys, ym) - 0.3, y1 = Math.min(Math.max(...ys, ym) + 0.3, 9);
  const W = 620, H = 400, L = 50, R = 14, T = 14, B = 42;
  const X = (v: number) => L + ((v - x0) / (x1 - x0)) * (W - L - R), Y = (v: number) => T + (1 - (Math.min(v, y1) - y0) / (y1 - y0)) * (H - T - B);
  const hovT = team.find((t) => t.id === hov);
  const tx = (lo: number, hi: number, st: number) => { const o: number[] = []; for (let v = Math.ceil(lo / st) * st; v <= hi; v += st) o.push(+v.toFixed(2)); return o; };
  return (
    <section className="card tr-sec">
      <div className="sec-title">Pace × efficiency <span className="ars-sub">every WVU pitcher in this date range · {d1?.pace ? `lines = D1 ${role === "SP" ? "starter" : "reliever"} medians (${yr})` : "lines = WVU staff medians (D1 not built yet)"}</span></div>
      <div className="fz-grid2b">
        <svg viewBox={`0 0 ${W} ${H}`} className="tv-svg" role="img" aria-label="Pace versus pitches per out, WVU staff">
          {tx(x0, x1, 2).map((v) => <g key={`x${v}`}><line className="tc-grid" x1={X(v)} x2={X(v)} y1={T} y2={H - B} /><text className="tc-tick" x={X(v)} y={H - B + 13} textAnchor="middle">{v}</text></g>)}
          {tx(y0, y1, 0.5).map((v) => <g key={`y${v}`}><line className="tc-grid" x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} /><text className="tc-tick" x={L - 5} y={Y(v) + 3} textAnchor="end">{v.toFixed(1)}</text></g>)}
          <line x1={X(xm)} x2={X(xm)} y1={T} y2={H - B} className="fz-mid" /><line x1={L} x2={W - R} y1={Y(ym)} y2={Y(ym)} className="fz-mid" />
          <text className="fz-q" x={L + 6} y={H - B - 6}>Quick + efficient</text>
          <text className="fz-q" x={W - R - 6} y={H - B - 6} textAnchor="end">Slow but efficient</text>
          <text className="fz-q" x={L + 6} y={T + 12}>Quick but inefficient</text>
          <text className="fz-q" x={W - R - 6} y={T + 12} textAnchor="end">Slow + inefficient</text>
          {mine.map((q) => { const on = q.o.game === p.o.game; return <circle key={q.o.game} cx={X(q.med!)} cy={Y(q.e.ppo!)} r={on ? 5 : 3} fill={on ? "#eaaa00" : "rgba(234,170,0,.35)"} stroke={on ? "#fff" : "none"}><title>{shortDate(q.o.date)} · {f1(q.med)} s · {f1(q.e.ppo)} pitches/out</title></circle>; })}
          {team.filter((t) => t.id !== pid).map((t) => <circle key={t.id} cx={X(t.pace!)} cy={Y(t.ppo!)} r={hov === t.id ? 7 : 5.5} fill="#5f8fc6" stroke="#0b1424" strokeWidth={1} onMouseEnter={() => setHov(t.id)} onMouseLeave={() => setHov(null)} />)}
          {me && <circle cx={X(me.pace!)} cy={Y(me.ppo!)} r={8} fill="#eaaa00" stroke="#fff" strokeWidth={1.6} />}
          {(() => {
            // a name beside every dot: try right, left, above, below; skip a spot that would overlap a name already placed
            const placed: [number, number, number, number][] = [];
            const order = [...team].sort((a, b) => (a.id === pid ? -1 : b.id === pid ? 1 : 0));
            return order.map((t) => {
              const nm = t.name.split(" ").slice(-1)[0], w = nm.length * 6.4 + 4, h = 12, cx = X(t.pace!), cy = Y(t.ppo!);
              const spots: [number, number, "start" | "end" | "middle"][] = [[cx + 9, cy + 4, "start"], [cx - 9, cy + 4, "end"], [cx, cy - 10, "middle"], [cx, cy + 18, "middle"]];
              for (const [x, y, anc] of spots) {
                const x0 = anc === "start" ? x : anc === "end" ? x - w : x - w / 2, box: [number, number, number, number] = [x0, y - h + 2, x0 + w, y + 2];
                if (box[0] < L || box[2] > W - R || box[1] < T) continue;
                if (placed.some((p) => !(box[2] < p[0] || box[0] > p[2] || box[3] < p[1] || box[1] > p[3]))) continue;
                placed.push(box);
                return <text key={t.id} x={x} y={y} textAnchor={anc} className={`fz-name${t.id === pid ? " me" : ""}`}>{nm}</text>;
              }
              return null;
            });
          })()}
          {hovT && <text x={X(hovT.pace!) + 9} y={Y(hovT.ppo!) - 12} className="pv-lbl">{hovT.name} · {f1(hovT.pace)} s · {f1(hovT.ppo)}/out · {hovT.outings} outings</text>}
          <text className="tc-tick" x={(L + W - R) / 2} y={H - 8} textAnchor="middle">median seconds between pitches (faster ←  → slower)</text>
          <text className="tc-tick" x={12} y={(T + H - B) / 2} transform={`rotate(-90 12 ${(T + H - B) / 2})`} textAnchor="middle">pitches per out (fewer = more efficient)</text>
        </svg>
        <div className="fz-spo">
          <div className="sp-key fz-key-col"><span><i style={{ background: "#eaaa00", border: "1.5px solid #fff" }} />Him, whole range</span><span><i style={{ background: "rgba(234,170,0,.45)" }} />His single outings (bright = selected)</span><span><i style={{ background: "#5f8fc6" }} />Other WVU pitchers (hover for name)</span></div>
          <div className="sn-tile"><span>Seconds per out, this outing</span><b>{f1(p.spo, 0)}</b><em className="dim">{me ? `his range ${f1((me.pace ?? 0) * (me.ppo ?? 0), 0)}` : ""}{d1?.spo ? ` · D1 ${f1(d1.spo.med, 0)}` : ""}</em></div>
          <p className="hint">Seconds per out = pitches per out × seconds per pitch: how long it takes him to get an out. Lower-left is best. Pitchers need 50+ timed pitches and 9+ outs in the range to show.</p>
        </div>
      </div>
    </section>
  );
}

// ---------- misses from the called spot ----------
type Scale = "outing" | "week" | "month" | "season";
function MissCard({ outs, allRows, ci, calls }: { outs: Outing[]; allRows: PitchRow[][]; ci: number; calls: Record<string, import("../../lib/calls").Call> }) {
  const [scale, setScale] = useState<Scale>("outing");
  const [side, setSide] = useState<"all" | "Right" | "Left">("all");
  const all = useMemo(() => outs.flatMap((o, i) => missesOf(allRows[i], calls).map((m) => ({ ...m, o }))), [outs, allRows, calls]);
  const types = useMemo(() => [...new Set(all.map((m) => m.r.type))].sort((a, b) => all.filter((m) => m.r.type === b).length - all.filter((m) => m.r.type === a).length), [all]);
  const [t, setT] = useState<string>("all");
  const use = all.filter((m) => (t === "all" || m.r.type === t) && (side === "all" || m.r.batterSide === side));
  const cur = outs[ci];
  if (!all.length) return <section className="card tr-sec"><div className="sec-title">Misses</div><p className="hint">No charted pitch calls for this pitcher in this range. Misses are measured from the called spot, so they only show for outings whose call sheets are loaded.</p></section>;
  const key = (m: Miss & { o: Outing }): string => {
    if (scale === "outing") { const n = (allRows[outs.indexOf(m.o)] ?? []).length; return m.pc <= n / 3 ? "Early" : m.pc <= (2 * n) / 3 ? "Middle" : "Late"; }
    const d = m.o.date;
    if (scale === "month") return d.slice(0, 7);
    if (scale === "season") return Number(d.slice(5, 7)) >= 8 ? `Fall ${d.slice(0, 4)}` : d.slice(0, 4);
    const dt = new Date(`${d}T12:00:00Z`), mon = new Date(dt.getTime() - ((dt.getUTCDay() + 6) % 7) * 86400000);
    return mon.toISOString().slice(0, 10);
  };
  const pool = scale === "outing" ? use.filter((m) => m.o.game === cur.game) : use;
  const groups = new Map<string, (Miss & { o: Outing })[]>();
  for (const m of pool) { const k = key(m); const a = groups.get(k); if (a) a.push(m); else groups.set(k, [m]); }
  const order = scale === "outing" ? ["Early", "Middle", "Late"].filter((k) => groups.has(k)) : [...groups.keys()].sort();
  const label = (k: string) => (scale === "week" ? `wk of ${shortDate(k)}` : scale === "month" ? `${shortDate(`${k}-01`).split(" ")[0]} ${k.slice(0, 4)}` : k);
  const stats = order.map((k) => { const g = groups.get(k)!; return { k, n: g.length, avg: mean(g.map((m) => m.inch)), hit: g.filter((m) => m.inch === 0).length / g.length, cin: mean(g.map((m) => m.din)), cz: mean(g.map((m) => m.dz)) }; });
  const normal = use.filter((m) => scale !== "outing" || m.o.game !== cur.game);
  const nAvg = normal.length ? mean(normal.map((m) => m.inch)) : null;
  const sdN = normal.length > 2 ? Math.sqrt(normal.reduce((a, m) => a + (m.inch - nAvg!) ** 2, 0) / (normal.length - 1)) : null;
  const last = order[order.length - 1], lastG = last ? groups.get(last)! : [];
  const lastAvg = lastG.length ? mean(lastG.map((m) => m.inch)) : null;
  const tStat = nAvg != null && sdN && lastG.length >= 5 ? (lastAvg! - nAvg) / (sdN / Math.sqrt(lastG.length)) : null;
  const S = 300, P = 28, lim = 24, Xs = (v: number) => P + ((v + lim) / (2 * lim)) * (S - 2 * P), Ys = (v: number) => S - P - ((v + lim) / (2 * lim)) * (S - 2 * P), cl = (v: number) => Math.max(-lim, Math.min(lim, v));
  const W = 420, H = 200, L = 40, R = 10, T = 10, B = 40, hiY = Math.max(6, ...stats.map((s) => s.avg)) + 1;
  const lx = (i: number) => L + ((i + 0.5) / Math.max(1, stats.length)) * (W - L - R), ly = (v: number) => T + (1 - v / hiY) * (H - T - B);
  return (
    <section className="card tr-sec">
      <div className="tv-head"><div className="sec-title">Misses <span className="ars-sub">inches from the called spot · charted outings only</span></div></div>
      <div className="tv-pick">
        <div className="segmented">{(["outing", "week", "month", "season"] as Scale[]).map((s) => <button key={s} type="button" className={scale === s ? "is-on" : ""} onClick={() => setScale(s)}>{s === "outing" ? "Within outing" : s[0].toUpperCase() + s.slice(1)}</button>)}</div>
        <div className="segmented">{([["all", "All hitters"], ["Right", "vs RHH"], ["Left", "vs LHH"]] as const).map(([k, l]) => <button key={k} type="button" className={side === k ? "is-on" : ""} onClick={() => setSide(k)}>{l}</button>)}</div>
        <div className="segmented"><button type="button" className={t === "all" ? "is-on" : ""} onClick={() => setT("all")}>All pitches</button>{types.map((x) => <button key={x} type="button" className={t === x ? "is-on" : ""} onClick={() => setT(x)}><i className="cmd-dotkey" style={{ background: pitchColor(x) }} />{x}</button>)}</div>
      </div>
      {scale === "outing" && !groups.size ? <p className="hint">The {shortDate(cur.date)} outing has no charted calls. Pick a charted outing above, or switch to week, month or season.</p> : (
        <div className="fz-grid2b">
          <figure className="chart">
            <svg viewBox={`0 0 ${S} ${S + 12}`} role="img" aria-label="Miss direction from the called spot">
              <rect className="sp-bg" x={P} y={P} width={S - 2 * P} height={S - 2 * P} />
              {[-18, -12, -6, 6, 12, 18].map((v) => <g key={v}><line className="sp-grid-l" x1={Xs(v)} x2={Xs(v)} y1={P} y2={S - P} /><line className="sp-grid-l" x1={P} x2={S - P} y1={Ys(v)} y2={Ys(v)} /></g>)}
              <line className="sp-axis-l" x1={Xs(0)} x2={Xs(0)} y1={P} y2={S - P} /><line className="sp-axis-l" x1={P} x2={S - P} y1={Ys(0)} y2={Ys(0)} />
              {normal.map((m, i) => <circle key={`n${i}`} cx={Xs(cl(m.din))} cy={Ys(cl(m.dz))} r={1.7} fill="#5f7fa6" opacity={0.45} />)}
              {lastG.map((m, i) => <circle key={`c${i}`} cx={Xs(cl(m.din))} cy={Ys(cl(m.dz))} r={2.1} fill="#eaaa00" />)}
              {normal.length > 0 && <circle cx={Xs(cl(mean(normal.map((m) => m.din))))} cy={Ys(cl(mean(normal.map((m) => m.dz))))} r={3.2} fill="#5f7fa6" stroke="#fff" strokeWidth={0.9} />}
              {lastG.length > 0 && <circle cx={Xs(cl(mean(lastG.map((m) => m.din))))} cy={Ys(cl(mean(lastG.map((m) => m.dz))))} r={3.2} fill="#eaaa00" stroke="#fff" strokeWidth={0.9} />}
              <text className="mvmt-side" x={P} y={S + 8}>◀ away from hitter</text><text className="mvmt-side" x={S - P} y={S + 8} textAnchor="end">in on hitter ▶</text>
              <text className="mvmt-side" x={P + 2} y={P - 8}>up ▲ (inches past the box; 0,0 = in the box)</text>
            </svg>
            <div className="sp-key"><span><i style={{ background: "#5f7fa6" }} />His normal{scale === "outing" ? " (other charted outings)" : " (all charted)"} · {normal.length}</span><span><i style={{ background: "#eaaa00" }} />{last ? label(last) : ""} · {lastG.length}</span></div>
          </figure>
          <div>
            <svg viewBox={`0 0 ${W} ${H}`} className="tv-svg" role="img" aria-label="Average miss by period">
              {[0, 2, 4, 6, 8, 10, 12].filter((v) => v <= hiY).map((v) => <g key={v}><line className="tc-grid" x1={L} x2={W - R} y1={ly(v)} y2={ly(v)} /><text className="tc-tick" x={L - 5} y={ly(v) + 3} textAnchor="end">{v}</text></g>)}
              {nAvg != null && <line x1={L} x2={W - R} y1={ly(nAvg)} y2={ly(nAvg)} className="fz-mid" />}
              <path d={stats.map((s, i) => `${i ? "L" : "M"}${lx(i)},${ly(s.avg)}`).join("")} fill="none" stroke="#eaaa00" strokeWidth={2} />
              {stats.map((s, i) => <g key={s.k}><circle cx={lx(i)} cy={ly(s.avg)} r={3.5} fill="#eaaa00" /><text className="tc-tick" x={lx(i)} y={H - 24} textAnchor="middle">{label(s.k)}</text><text className="tc-tick dim" x={lx(i)} y={H - 12} textAnchor="middle">n={s.n}</text></g>)}
            </svg>
            <table className="ars-table fz-t">
              <thead><tr><th>{scale === "outing" ? "Part" : "Period"}</th><th>Pitches</th><th>Avg miss</th><th>In the box</th><th>Leans</th></tr></thead>
              <tbody>{stats.map((s) => <tr key={s.k}><td>{label(s.k)}</td><td>{s.n}</td><td>{f1(s.avg)}″</td><td>{pct(s.hit)}</td><td>{Math.abs(s.cin) < 0.5 && Math.abs(s.cz) < 0.5 ? "centered" : `${Math.abs(s.cin) >= 0.5 ? `${f1(Math.abs(s.cin))}″ ${s.cin > 0 ? "in" : "away"}` : ""}${Math.abs(s.cin) >= 0.5 && Math.abs(s.cz) >= 0.5 ? ", " : ""}${Math.abs(s.cz) >= 0.5 ? `${f1(Math.abs(s.cz))}″ ${s.cz > 0 ? "up" : "down"}` : ""}`}</td></tr>)}</tbody>
            </table>
            <p className={`fz-verdict ${tStat != null && tStat >= 2 ? "bad" : tStat != null && tStat <= -2 ? "ok" : "dim"}`}>
              {tStat == null ? `Need 5+ charted pitches in ${last ? label(last) : "the latest period"} to compare with his normal (${nAvg != null ? `${f1(nAvg)}″` : "—"}).`
                : tStat >= 2 ? `Missing by more: ${f1(lastAvg)}″ in ${label(last!)} vs his normal ${f1(nAvg)}″ (${lastG.length} pitches).`
                : tStat <= -2 ? `Missing by less: ${f1(lastAvg)}″ in ${label(last!)} vs his normal ${f1(nAvg)}″ (${lastG.length} pitches).`
                : `Not clearly different: ${f1(lastAvg)}″ in ${label(last!)} vs his normal ${f1(nAvg)}″ (${lastG.length} pitches).`}
            </p>
          </div>
        </div>
      )}
      <p className="hint">Miss = inches from where the ball crossed to the nearest edge of the called box (0 = it hit the box), direction relative to the hitter. "Missing by more" means the latest period's average is above his normal by more than chance would explain (t ≥ 2). The dashed line is his normal.</p>
    </section>
  );
}

