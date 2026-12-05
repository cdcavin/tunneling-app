import type { Outing } from "./trends";

/**
 * Pitch shape monitoring. Each outing's per-pitch averages are compared with his own earlier outings of the same kind
 * (games against games, bullpens against bullpens).
 *  - Jump: one outing far from his baseline (z-score: change ÷ his outing-to-outing spread).
 *  - Drift: EWMA and CUSUM, which catch small changes in one direction that add up over several outings.
 *  - Level shift: changepoint, the date where his average stepped to a new level and stayed.
 *  - Shape: Mahalanobis distance on velo, spin, IVB and HB together, so a combination he doesn't throw is caught
 *    even when each number alone looks normal.
 */
export type MetKey = "velo" | "spin" | "ivb" | "hb" | "ext" | "relH" | "relS";
export const METS: { key: MetKey; label: string; unit: string; dp: number }[] = [
  { key: "velo", label: "Velo", unit: "mph", dp: 1 }, { key: "spin", label: "Spin", unit: "rpm", dp: 0 },
  { key: "ivb", label: "IVB", unit: "in", dp: 1 }, { key: "hb", label: "HB", unit: "in", dp: 1 },
  { key: "ext", label: "Extension", unit: "ft", dp: 2 }, { key: "relH", label: "Rel. height", unit: "ft", dp: 2 },
  { key: "relS", label: "Rel. side", unit: "ft", dp: 2 },
];
const SHAPE: MetKey[] = ["velo", "spin", "ivb", "hb"];
const RELEASE: MetKey[] = ["relH", "relS"];
const MIN_N = 3;      // pitches of a type in an outing to count it
const MIN_BASE = 4;   // outings in the baseline to judge anything

export type Read = "Normal" | "Up" | "Down" | "Well up" | "Well down";
export interface Cell { v: number; base: number | null; d: number | null; z: number | null; read: Read | null }
export interface ShapeRead { d2: number; unusual: boolean; driver: MetKey | null; n: number }
export interface Flag { level: "watch" | "check" | "up"; kind: "jump" | "drift" | "shift" | "shape" | "release"; type: string; metric: MetKey | null; title: string; value: string; detail: string; method: string; date: string }

const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
const sd = (v: number[]) => { const m = mean(v); return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, v.length - 1)); };
const val = (o: Outing, t: string, k: MetKey) => { const x = o.byType[t]; if (!x || x.n < MIN_N) return null; const v = x[k]; return v == null || !Number.isFinite(v) ? null : v; };
const fmt = (v: number, dp: number) => `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(dp)}`;
const metOf = (k: MetKey) => METS.find((m) => m.key === k)!;
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

export function readOf(z: number): Read { const a = Math.abs(z); return a < 1 ? "Normal" : a < 2 ? (z > 0 ? "Up" : "Down") : z > 0 ? "Well up" : "Well down"; }

/** Outings before index i that had this pitch, newest last, capped at n (null = all). */
function baseVals(outs: Outing[], i: number, t: string, k: MetKey, n: number | null) {
  const v: number[] = [];
  for (let j = i - 1; j >= 0 && (n == null || v.length < n); j--) { const x = val(outs[j], t, k); if (x != null) v.unshift(x); }
  return v;
}

export function cell(outs: Outing[], i: number, t: string, k: MetKey, n: number | null): Cell | null {
  const v = val(outs[i], t, k);
  if (v == null) return null;
  const b = baseVals(outs, i, t, k, n);
  if (b.length < MIN_BASE) return { v, base: b.length ? mean(b) : null, d: b.length ? v - mean(b) : null, z: null, read: null };
  const m = mean(b), s = Math.max(sd(b), floor(k)), z = (v - m) / s;
  return { v, base: m, d: v - m, z, read: readOf(z) };
}
/** Smallest spread we trust, so a run of identical outings can't make a tiny change look huge. */
const floor = (k: MetKey) => ({ velo: 0.25, spin: 15, ivb: 0.3, hb: 0.3, ext: 0.03, relH: 0.03, relS: 0.03 })[k];

function inv(a: number[][]): number[][] | null {
  const n = a.length, m = a.map((r, i) => [...r, ...r.map((_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    if (Math.abs(m[p][c]) < 1e-9) return null;
    [m[c], m[p]] = [m[p], m[c]];
    const d = m[c][c]; for (let j = 0; j < 2 * n; j++) m[c][j] /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const f = m[r][c]; for (let j = 0; j < 2 * n; j++) m[r][j] -= f * m[c][j]; }
  }
  return m.map((r) => r.slice(n));
}
const CHI975: Record<number, number> = { 2: 7.38, 3: 9.35, 4: 11.14 };

/** Mahalanobis distance of this outing's pitch shape from his baseline, with the correlation matrix shrunk halfway to identity (few outings). */
export function shapeRead(outs: Outing[], i: number, t: string, n: number | null): ShapeRead | null { return mahal(outs, i, t, n, SHAPE); }
/** Same test on release height and side together: did his release point move for this pitch. */
export function releaseRead(outs: Outing[], i: number, t: string, n: number | null): ShapeRead | null { return mahal(outs, i, t, n, RELEASE); }
function mahal(outs: Outing[], i: number, t: string, n: number | null, use: MetKey[]): ShapeRead | null {
  const keys = use.filter((k) => val(outs[i], t, k) != null);
  if (keys.length < 2) return null;
  const rows: number[][] = [];
  for (let j = i - 1; j >= 0 && (n == null || rows.length < n); j--) { const r = keys.map((k) => val(outs[j], t, k)); if (r.every((x) => x != null)) rows.unshift(r as number[]); }
  if (rows.length < MIN_BASE) return null;
  const corr = rows.length >= keys.length + 2;
  const mu = keys.map((_, c) => mean(rows.map((r) => r[c]))), s = keys.map((k, c) => Math.max(sd(rows.map((r) => r[c])), floor(k)));
  const zs = rows.map((r) => r.map((x, c) => (x - mu[c]) / s[c]));
  const R = keys.map((_, a) => keys.map((_, b) => (a === b ? 1 : corr ? 0.5 * (zs.reduce((acc, r) => acc + r[a] * r[b], 0) / (zs.length - 1)) : 0)));
  const Ri = inv(R); if (!Ri) return null;
  const z = keys.map((k, c) => (val(outs[i], t, k)! - mu[c]) / s[c]);
  const d2 = z.reduce((acc, zi, a) => acc + zi * z.reduce((x, zj, b) => x + Ri[a][b] * zj, 0), 0);
  let drv = 0; z.forEach((v, c) => { if (Math.abs(v) > Math.abs(z[drv])) drv = c; });
  return { d2, unusual: d2 > CHI975[keys.length], driver: keys[drv], n: rows.length };
}

/** The series for one pitch and metric up to and including outing i: [outing index, value]. */
function series(outs: Outing[], i: number, t: string, k: MetKey) {
  const s: [number, number][] = [];
  for (let j = 0; j <= i; j++) { const v = val(outs[j], t, k); if (v != null) s.push([j, v]); }
  return s;
}

/** Longer-term flags still active at outing i: level shift (changepoint) first, else drift (EWMA / CUSUM). */
function longFlag(outs: Outing[], i: number, t: string, k: MetKey): Flag | null {
  const s = series(outs, i, t, k);
  if (s.length < 8 || s[s.length - 1][0] !== i) return null;
  const v = s.map((x) => x[1]), m = metOf(k);
  let best = { at: -1, stat: 0 };
  for (let c = 3; c <= v.length - 3; c++) {
    const a = v.slice(0, c), b = v.slice(c), ps = Math.sqrt(((a.length - 1) * sd(a) ** 2 + (b.length - 1) * sd(b) ** 2) / (v.length - 2));
    const stat = Math.abs(mean(b) - mean(a)) / Math.max(ps, floor(k));
    if (stat > best.stat) best = { at: c, stat };
  }
  if (best.at > 0 && best.stat >= 2) {
    const a = v.slice(0, best.at), b = v.slice(best.at), d = mean(b) - mean(a), date = outs[s[best.at][0]].date;
    return { level: lvl(k, d), kind: "shift", type: t, metric: k, title: `${t} ${m.label.toLowerCase()}`, value: `${fmt(d, m.dp)} ${m.unit}`,
      detail: `New level since ${md(date)}: ${mean(b).toFixed(m.dp)} over ${b.length} outings vs ${mean(a).toFixed(m.dp)} over ${a.length} before`, method: "Level shift", date };
  }
  const nb = Math.min(6, Math.floor(v.length / 2)), b0 = v.slice(0, nb), mu = mean(b0), s0 = Math.max(sd(b0), floor(k));
  let hi = 0, lo = 0, hiStart = 0, loStart = 0, e = mu;
  const lam = 0.3, lim = 3 * s0 * Math.sqrt(lam / (2 - lam));
  for (let j = nb; j < v.length; j++) {
    const z = (v[j] - mu) / s0;
    if (hi === 0) hiStart = j; if (lo === 0) loStart = j;
    hi = Math.max(0, hi + z - 0.5); lo = Math.max(0, lo - z - 0.5);
    e = lam * v[j] + (1 - lam) * e;
  }
  const cus = hi > 4 ? 1 : lo > 4 ? -1 : 0, ew = e - mu > lim ? 1 : mu - e > lim ? -1 : 0;
  const dir = cus || ew;
  if (!dir) return null;
  const st = cus > 0 ? hiStart : cus < 0 ? loStart : nb, date = outs[s[st][0]].date;
  return { level: lvl(k, dir), kind: "drift", type: t, metric: k, title: `${t} ${m.label.toLowerCase()}`, value: `${fmt(e - mu, m.dp)} ${m.unit}`,
    detail: `Moving ${dir > 0 ? "up" : "down"} a little at a time since about ${md(date)} (recent average ${e.toFixed(m.dp)} vs ${mu.toFixed(m.dp)} early in this range)`,
    method: cus && ew ? "Slow drift · EWMA + CUSUM" : cus ? "Slow drift · CUSUM" : "Slow drift · EWMA", date };
}
const lvl = (k: MetKey, d: number): Flag["level"] => (k === "velo" || k === "ext" ? (d < 0 ? "watch" : "up") : "check");

/** Every flag for outing i. Jumps and shape are about that outing; level shifts and drifts are ones still active then. */
export function flagsAt(outs: Outing[], i: number, types: string[], n: number | null): Flag[] {
  const out: Flag[] = [], o = outs[i];
  if (!o) return out;
  for (const t of types) {
    if (!o.byType[t] || o.byType[t].n < MIN_N) continue;
    for (const m of METS) {
      const c = cell(outs, i, t, m.key, n);
      if (c?.z != null && Math.abs(c.z) >= 2) {
        const all = baseVals(outs, i, t, m.key, n), steps = all.slice(1).map((x, j) => Math.abs(x - all[j])), bigger = steps.filter((x) => x < Math.abs(c.d!)).length;
        out.push({ level: lvl(m.key, c.d!), kind: "jump", type: t, metric: m.key, title: `${t} ${m.label.toLowerCase()}`, value: `${fmt(c.d!, m.dp)} ${m.unit}`,
          detail: `${c.v.toFixed(m.dp)} vs his ${c.base!.toFixed(m.dp)} average · ${Math.abs(c.z).toFixed(1)}× his usual outing-to-outing spread${steps.length ? ` · bigger than ${bigger} of his last ${steps.length} changes` : ""}`,
          method: "One-outing jump", date: o.date });
      } else {
        const f = longFlag(outs, i, t, m.key);
        if (f) out.push(f);
      }
    }
    const sh = shapeRead(outs, i, t, n);
    if (sh?.unusual && sh.driver) {
      const c = cell(outs, i, t, sh.driver, n), m = metOf(sh.driver);
      out.push({ level: "check", kind: "shape", type: t, metric: null, title: `${t} shape`, value: "Unusual",
        detail: `Velo, spin, IVB and HB together sit outside 97.5% of what's normal for him · most from ${m.label}${c?.d != null ? ` (${fmt(c.d, m.dp)} ${m.unit})` : ""}`,
        method: "Shape change · Mahalanobis", date: o.date });
    }
    const rl = releaseRead(outs, i, t, n);
    if (rl?.unusual) {
      const h = cell(outs, i, t, "relH", n), sd2 = cell(outs, i, t, "relS", n);
      out.push({ level: "check", kind: "release", type: t, metric: null, title: `${t} release point`, value: "Moved",
        detail: `Release height and side together sit outside 97.5% of what's normal for him${h?.d != null ? ` · height ${fmt(h.d, 2)} ft` : ""}${sd2?.d != null ? ` · side ${fmt(sd2.d, 2)} ft` : ""}`,
        method: "Release change · Mahalanobis", date: o.date });
    }
  }
  const rank = { watch: 0, check: 1, up: 2 };
  return out.sort((a, b) => rank[a.level] - rank[b.level] || b.date.localeCompare(a.date));
}
