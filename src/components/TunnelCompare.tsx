import { useMemo, useState } from "react";
import type { PitchRow } from "../lib/types";
import { bestPairs, type ScoredPair } from "../lib/bestPairs";
import { pitchColorOnDark } from "../lib/pitchColors";

/**
 * Tunneling across time, from his real back-to-back pairs (same at-bat, one pitch after the other, different types).
 *   Before → after: two date ranges, one row per pair type with a dot for each period and an arrow, biggest change first.
 *   Trend: each pair type's score over his outings, every point pooling his last 5 outings so one game can't swing it.
 * Score = inches apart at the plate ÷ inches apart at 23.8 ft (same as Best tunnels). Medians throughout.
 */
interface Props { all: PitchRow[]; hiddenTypes: string[] }

const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const key = (p: ScoredPair) => `${p.anchor.type} → ${p.next.type}`;
const MIN_PAIRS = 3;        // per period, before → after
const WINDOW = 5;           // outings pooled per trend point
const MIN_WINDOW = 4;       // pairs needed in a window for a trend point

interface Stat { n: number; score: number; dec: number; plate: number }
const stat = (ps: ScoredPair[]): Stat => ({ n: ps.length, score: median(ps.map((p) => p.ratio)), dec: median(ps.map((p) => p.decisionSep)), plate: median(ps.map((p) => p.plateSep)) });

export default function TunnelCompare({ all, hiddenTypes }: Props) {
  const rows = useMemo(() => all.filter((r) => !hiddenTypes.includes(r.type)), [all, hiddenTypes]);
  const pairs = useMemo(() => bestPairs(rows, { mode: "consecutive", limit: Number.MAX_SAFE_INTEGER }), [rows]);
  const dates = useMemo(() => [...new Set(rows.map((r) => r.date))].sort(), [rows]);
  const first = dates[0] ?? "", last = dates[dates.length - 1] ?? "", mid = dates[Math.floor(dates.length / 2)] ?? "";
  const dayBefore = (d: string) => { const t = new Date(`${d}T12:00:00Z`); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); };

  const [view, setView] = useState<"ab" | "trend">("ab");
  const [a, setA] = useState<{ from: string; to: string } | null>(null);
  const [b, setB] = useState<{ from: string; to: string } | null>(null);
  const A = a ?? { from: first, to: mid ? dayBefore(mid) : last }, B = b ?? { from: mid, to: last };

  // ---- Before → after
  const inR = (p: ScoredPair, r: { from: string; to: string }) => p.next.date >= r.from && p.next.date <= r.to;
  const ab = useMemo(() => {
    const g = new Map<string, { a: ScoredPair[]; b: ScoredPair[]; t: [string, string] }>();
    for (const p of pairs) {
      const k = key(p); const e = g.get(k) ?? { a: [], b: [], t: [p.anchor.type, p.next.type] as [string, string] };
      if (inR(p, A)) e.a.push(p);
      if (inR(p, B)) e.b.push(p);
      g.set(k, e);
    }
    const list = [...g.entries()].map(([k, e]) => ({ k, t: e.t, a: stat(e.a), b: stat(e.b) }));
    const both = list.filter((r) => r.a.n >= MIN_PAIRS && r.b.n >= MIN_PAIRS).sort((x, y) => Math.abs(y.b.score - y.a.score) - Math.abs(x.b.score - x.a.score));
    const one = list.filter((r) => (r.a.n >= MIN_PAIRS) !== (r.b.n >= MIN_PAIRS));
    return { both, one };
  }, [pairs, A.from, A.to, B.from, B.to]);   // eslint-disable-line react-hooks/exhaustive-deps

  const say = (r: (typeof ab.both)[number]) => {
    const d = r.b.score - r.a.score, better = d >= 0;
    const why = Math.abs(r.b.dec - r.a.dec) >= Math.abs(r.b.plate - r.a.plate) / 3
      ? `${r.a.dec.toFixed(1)} → ${r.b.dec.toFixed(1)} in apart at 23.8 ft`
      : `${r.a.plate.toFixed(0)} → ${r.b.plate.toFixed(0)} in apart at the plate`;
    return { better, text: `${r.t[0]} → ${r.t[1]} tunnels ${better ? "better" : "worse"} in B (${r.a.score.toFixed(1)}× → ${r.b.score.toFixed(1)}×): ${why}.` };
  };
  const up = ab.both.filter((r) => r.b.score - r.a.score >= 0.2).sort((x, y) => (y.b.score - y.a.score) - (x.b.score - x.a.score))[0];
  const down = ab.both.filter((r) => r.b.score - r.a.score <= -0.2).sort((x, y) => (x.b.score - x.a.score) - (y.b.score - y.a.score))[0];

  // ---- Trend (rolling 5 outings)
  const trendTypes = useMemo(() => {
    const n = new Map<string, number>(); pairs.forEach((p) => n.set(key(p), (n.get(key(p)) ?? 0) + 1));
    return [...n].filter(([, c]) => c >= 8).sort((x, y) => y[1] - x[1]).map(([k]) => k);
  }, [pairs]);
  const outings = useMemo(() => {
    const g = new Map<string, { date: string; season: string; byType: Map<string, number[]> }>();
    for (const r of rows) if (!g.has(r.game)) g.set(r.game, { date: r.date, season: r.season ?? "", byType: new Map() });
    for (const p of pairs) {
      const e = g.get(p.next.game); if (!e) continue;
      const l = e.byType.get(key(p)) ?? []; l.push(p.ratio); e.byType.set(key(p), l);
    }
    return [...g.values()].sort((x, y) => x.date.localeCompare(y.date));
  }, [rows, pairs]);

  if (!pairs.length) return <section className="card tc"><div className="sec-title">Tunneling over time</div><p className="hint">No back-to-back pairs in his pitches.</p></section>;

  const dateIn = (v: string, set: (x: string) => void, lo: string, hi: string, label: string) => (
    <input type="date" aria-label={label} value={v} min={lo} max={hi} onChange={(e) => e.target.value && set(e.target.value)} />
  );
  const f = (v: number, d = 1) => (Number.isFinite(v) ? v.toFixed(d) : "—");

  return (
    <section className="card tc">
      <div className="tc-head">
        <div className="sec-title" style={{ margin: 0 }}>Tunneling over time</div>
        <div className="segmented" role="radiogroup" aria-label="View" style={{ margin: 0 }}>
          <button type="button" role="radio" aria-checked={view === "ab"} className={view === "ab" ? "is-on" : ""} onClick={() => setView("ab")}>Before → after</button>
          <button type="button" role="radio" aria-checked={view === "trend"} className={view === "trend" ? "is-on" : ""} onClick={() => setView("trend")}>Trend</button>
        </div>
      </div>

      {view === "ab" ? (
        <>
          <div className="tc-ranges">
            <div className="tc-range"><b className="tc-a">A</b>{dateIn(A.from, (x) => setA({ ...A, from: x }), first, A.to, "Period A start")}<span>to</span>{dateIn(A.to, (x) => setA({ ...A, to: x }), A.from, last, "Period A end")}</div>
            <div className="tc-range"><b className="tc-b">B</b>{dateIn(B.from, (x) => setB({ ...B, from: x }), first, B.to, "Period B start")}<span>to</span>{dateIn(B.to, (x) => setB({ ...B, to: x }), B.from, last, "Period B end")}</div>
          </div>

          {(up || down) && (
            <div className="tc-say">
              {up && <p className="pos">▲ {say(up).text}</p>}
              {down && <p className="neg">▼ {say(down).text}</p>}
            </div>
          )}

          {ab.both.length === 0 ? <p className="hint">No pair type has {MIN_PAIRS}+ back-to-back pairs in both periods.</p> : (
            <div className="wxi-scroll">
              <table className="wxi-table tc-table tc-simple">
                <thead>
                  <tr><th>Pair</th><th>Read</th><th title="Tunnel score in period A">A score</th><th title="Tunnel score in period B">B score</th><th>Change</th>
                    <th title="Inches apart at 23.8 ft (the decision point), A → B. Smaller = harder to tell apart">Apart at 23.8 ft</th><th title="Inches apart at the plate, A → B. Bigger = more separation where it counts">Apart at plate</th><th>Pairs (A · B)</th></tr>
                </thead>
                <tbody>
                  {ab.both.map((r) => {
                    const d = r.b.score - r.a.score, tone = Math.abs(d) < 0.2 ? "flat" : d > 0 ? "up" : "down";
                    return (
                      <tr key={r.k}>
                        <td><span className="tc-pair"><i style={{ background: pitchColorOnDark(r.t[0]) }} />{r.t[0]}<em>→</em><i style={{ background: pitchColorOnDark(r.t[1]) }} />{r.t[1]}</span></td>
                        <td><span className={`tc-read ${tone}`}>{tone === "flat" ? "About the same" : tone === "up" ? "Tunnels better" : "Tunnels worse"}</span></td>
                        <td className="num">{f(r.a.score)}×</td>
                        <td className="num"><b>{f(r.b.score)}×</b></td>
                        <td className={`num tc-d ${tone}`}>{Math.abs(d) < 0.05 ? "—" : `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}×`}</td>
                        <td className="num">{f(r.a.dec)} → {f(r.b.dec)} in</td>
                        <td className="num">{f(r.a.plate, 0)} → {f(r.b.plate, 0)} in</td>
                        <td className="num dim">{r.a.n} · {r.b.n}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {ab.one.length > 0 && <p className="hint">Only in one period (not compared): {ab.one.map((r) => `${r.t[0]} → ${r.t[1]}`).join(", ")}.</p>}
          <p className="hint">Score = inches apart at the plate ÷ inches apart at 23.8 ft, median of his back-to-back pairs. Higher = looks the same longer, then splits more. A pair needs {MIN_PAIRS}+ in each period.</p>
        </>
      ) : (
        <>
          {trendTypes.length === 0 || outings.length < WINDOW ? <p className="hint">Needs {WINDOW}+ outings and a pair type with 8+ back-to-back pairs.</p> : (
            <div className="wxi-scroll">
              <table className="wxi-table tc-table tc-simple">
                <thead><tr><th>Pair</th><th>Read</th><th title={`His first ${WINDOW} outings with this pair`}>Early</th><th title={`The ${WINDOW} outings before his last ${WINDOW}`}>Before that</th><th title={`His last ${WINDOW} outings`}>Now</th><th>Change vs before</th><th>Path</th></tr></thead>
                <tbody>
                  {trendTypes.map((k) => {
                    const p = outings.map((_, i) => {
                      if (i < WINDOW - 1) return null;
                      const win = outings.slice(i - WINDOW + 1, i + 1).flatMap((o) => o.byType.get(k) ?? []);
                      return win.length >= MIN_WINDOW ? median(win) : null;
                    });
                    const pts = p.map((v, i) => ({ v, i })).filter((x): x is { v: number; i: number } => x.v != null);
                    if (!pts.length) return null;
                    const now = p[outings.length - 1], prev = outings.length >= 2 * WINDOW ? p[outings.length - 1 - WINDOW] : null, early = pts[0].v;
                    const d = now != null && prev != null ? now - prev : null, tone = d == null || Math.abs(d) < 0.2 ? "flat" : d > 0 ? "up" : "down";
                    const lo = Math.min(...pts.map((x) => x.v)), hi = Math.max(...pts.map((x) => x.v)), sp = hi - lo || 1;
                    const sx = (i: number) => 2 + (i / Math.max(1, outings.length - 1)) * 106, sy = (v: number) => 22 - ((v - lo) / sp) * 18;
                    const [t0, t1] = k.split(" → ");
                    return (
                      <tr key={k}>
                        <td><span className="tc-pair"><i style={{ background: pitchColorOnDark(t0) }} />{t0}<em>→</em><i style={{ background: pitchColorOnDark(t1) }} />{t1}</span></td>
                        <td><span className={`tc-read ${tone}`}>{d == null ? "Not enough yet" : tone === "flat" ? "Holding steady" : tone === "up" ? "Getting better" : "Getting worse"}</span></td>
                        <td className="num">{f(early)}×</td>
                        <td className="num">{prev != null ? `${f(prev)}×` : "—"}</td>
                        <td className="num"><b>{now != null ? `${f(now)}×` : "—"}</b></td>
                        <td className={`num tc-d ${tone}`}>{d == null || Math.abs(d) < 0.05 ? "—" : `${d > 0 ? "+" : "−"}${Math.abs(d).toFixed(1)}×`}</td>
                        <td><svg width="110" height="24" className="tc-spark"><path d={pts.map((x, j) => `${j ? "L" : "M"}${sx(x.i).toFixed(1)},${sy(x.v).toFixed(1)}`).join("")} fill="none" stroke="#8fb1d9" strokeWidth="1.5" /><circle cx={sx(pts[pts.length - 1].i)} cy={sy(pts[pts.length - 1].v)} r="2.6" fill="#eaaa00" /></svg></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="hint">Each number pools {WINDOW} outings (median of those back-to-back pairs, {MIN_WINDOW}+ needed), so one game can't swing it. Higher score = better tunnel. Path = how the score has moved, gold dot = now.</p>
        </>
      )}
    </section>
  );
}
