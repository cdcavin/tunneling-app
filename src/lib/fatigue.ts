import type { PitchRow } from "./types";
import { releaseOf } from "./arsenalStats";
import { spinProfile } from "./spin";
import { missInches, targetBox, type Call } from "./calls";

/** Pitch order inside an outing. */
export const orderKey = (r: PitchRow) => (r.inning ?? 0) * 1e6 + (r.half === "Bottom" ? 5e5 : 0) + (r.pa ?? 0) * 1e3 + (r.pitchNo ?? 0);
export const inOrder = (rs: PitchRow[]) => rs.slice().sort((a, b) => (a.utc && b.utc ? a.utc.localeCompare(b.utc) : 0) || orderKey(a) - orderKey(b));
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : NaN);
const median = (v: number[]) => { if (!v.length) return NaN; const s = v.slice().sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const quant = (v: number[], q: number) => { if (!v.length) return NaN; const s = v.slice().sort((a, b) => a - b); const i = (s.length - 1) * q, lo = Math.floor(i); return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo); };
export { mean, median };

// ---------- drift monitors (Mahalanobis inside the outing) ----------

export const FRESH = 25;   // "fresh" = his first 25 pitches of an outing
export const BIN = 15;     // the outing is read in stretches of 15 pitches
export type DriftKind = "shape" | "delivery";
/**
 * floor: the smallest change that matters on the field. A difference smaller than this counts as no change at all, however
 * many pitches back it up, so normal wobble never flags. Anything bigger is judged by the part beyond the floor.
 */
export interface Feat { key: string; label: string; unit: string; dp: number; get: (r: PitchRow) => number | null; circ?: boolean; floor: number }
/** A type needs this many pitches in a stretch to be read at all (2-3 pitches is one mis-tag away from nonsense). */
export const MIN_TYPE = 4;
const axisOf = (r: PitchRow) => spinProfile(r.coeffs, r.spin)?.axisDeg ?? null;
export const FEATS: Record<DriftKind, Feat[]> = {
  shape: [
    { key: "ivb", label: "IVB", unit: "in", dp: 1, get: (r) => r.ivb, floor: 2 },
    { key: "hb", label: "HB", unit: "in", dp: 1, get: (r) => r.hb, floor: 2 },
    { key: "axis", label: "Spin axis", unit: "°", dp: 0, get: axisOf, circ: true, floor: 15 },
  ],
  delivery: [
    { key: "velo", label: "Velo", unit: "mph", dp: 1, get: (r) => r.velo, floor: 1 },
    { key: "relH", label: "Rel. height", unit: "ft", dp: 2, get: (r) => releaseOf(r).height, floor: 0.15 },
    { key: "relS", label: "Rel. side", unit: "ft", dp: 2, get: (r) => releaseOf(r).side, floor: 0.15 },
    { key: "ext", label: "Extension", unit: "ft", dp: 2, get: (r) => releaseOf(r).extension, floor: 0.2 },
    { key: "spin", label: "Spin", unit: "rpm", dp: 0, get: (r) => r.spin, floor: 100 },
  ],
};
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;
function circMean(v: number[]) { const s = v.reduce((a, d) => a + Math.sin((d * Math.PI) / 180), 0), c = v.reduce((a, d) => a + Math.cos((d * Math.PI) / 180), 0); return ((Math.atan2(s, c) * 180) / Math.PI + 360) % 360; }

function vecs(rs: PitchRow[], fs: Feat[]): number[][] {
  const out: number[][] = [];
  for (const r of rs) { const v = fs.map((f) => f.get(r)); if (v.every((x) => x != null && Number.isFinite(x))) out.push(v as number[]); }
  return out;
}
function centerOf(vs: number[][], fs: Feat[]) { return fs.map((f, j) => (f.circ ? circMean(vs.map((v) => v[j])) : mean(vs.map((v) => v[j])))); }
const diff = (a: number[], b: number[], fs: Feat[]) => a.map((x, j) => (fs[j].circ ? wrap(x - b[j]) : x - b[j]));

function inv(m: number[][]): number[][] | null {
  const n = m.length, a = m.map((r, i) => [...r, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-12) return null;
    [a[c], a[p]] = [a[p], a[c]];
    const d = a[c][c]; for (let j = 0; j < 2 * n; j++) a[c][j] /= d;
    for (let r = 0; r < n; r++) if (r !== c) { const f = a[r][c]; for (let j = 0; j < 2 * n; j++) a[r][j] -= f * a[c][j]; }
  }
  return a.map((r) => r.slice(n));
}
/** Pitch-level covariance around a center; correlations kept only at half strength until there are 50+ pitches. */
function cov(vs: number[][], c: number[], fs: Feat[]) {
  const k = fs.length, S = Array.from({ length: k }, () => Array(k).fill(0));
  for (const v of vs) { const d = diff(v, c, fs); for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) S[i][j] += d[i] * d[j]; }
  const n = Math.max(1, vs.length - 1);
  const w = vs.length >= 50 ? 1 : 0.5;
  for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) S[i][j] = i === j ? S[i][j] / n : (w * S[i][j]) / n;
  for (let i = 0; i < k; i++) S[i][i] = Math.max(S[i][i], 1e-6);
  return S;
}
/** Wilson–Hilferty: a χ² value with df degrees of freedom as a standard-normal z, so stretches with different pitch mixes compare. */
export function chiZ(x: number, df: number) { if (df <= 0) return 0; const a = 2 / (9 * df); return (Math.cbrt(x / df) - (1 - a)) / Math.sqrt(a); }
export const Z975 = 1.96;

export interface DriftPart { type: string; n: number; d: number[]; z: number[] }
export interface DriftBin { zRaw?: number; b: number; from: number; to: number; z: number; n: number; driver: { key: string; label: string; unit: string; dp: number; d: number; type: string } | null; parts: DriftPart[] }
export interface DriftOuting { bins: DriftBin[]; onset: number | null; maxZ: number; types: string[] }

interface Base { c: number[]; S: number[][]; Si: number[][]; sd: number[]; n: number; B: number[][] }
/** His usual fresh numbers per pitch type: first FRESH pitches of every game outing except the one being read. */
export function freshBase(outRows: PitchRow[][], t: string, kind: DriftKind, skip?: PitchRow[]): Base | null {
  const fs = FEATS[kind];
  const per = outRows.filter((rs) => rs !== skip).map((rs) => vecs(inOrder(rs).slice(0, FRESH).filter((r) => r.type === t), fs));
  const vs = per.flat();
  if (vs.length < 8) return null;
  const c = centerOf(vs, fs), S = cov(vs, c, fs), Si = inv(S);
  // How much his fresh averages move from one outing to the next (beyond pitch-to-pitch noise): a stretch is judged
  // against that too, so an ordinary day-to-day difference isn't called drift.
  const k = fs.length, B = Array.from({ length: k }, () => Array(k).fill(0));
  const ms = per.filter((v) => v.length >= 3).map((v) => ({ m: centerOf(v, fs), n: v.length }));
  if (ms.length >= 4) {
    for (const { m } of ms) { const d = diff(m, c, fs); for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) B[i][j] += d[i] * d[j]; }
    const nbar = mean(ms.map((x) => x.n));
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) B[i][j] = B[i][j] / (ms.length - 1) - (i === j ? S[i][j] / nbar : 0);
    for (let i = 0; i < k; i++) { B[i][i] = Math.max(0, B[i][i]); for (let j = 0; j < k; j++) if (i !== j) B[i][j] *= 0.5; }
  }
  return Si ? { c, S, Si, sd: S.map((r, i) => Math.sqrt(r[i])), n: vs.length, B } : null;
}

/** One outing read in stretches of BIN pitches: how far each stretch's average sits from fresh, over all his pitch types. */
export function driftOuting(rs: PitchRow[], all: PitchRow[][], kind: DriftKind, ref: "usual" | "today", nullScores?: number[]): DriftOuting {
  const fs = FEATS[kind], seq = inOrder(rs);
  const types = [...new Set(seq.map((r) => r.type))];
  const bases = new Map<string, Base>();
  for (const t of types) {
    const b = freshBase(all, t, kind, rs);
    if (!b) continue;
    if (ref === "today") {
      const v = vecs(seq.slice(0, FRESH).filter((r) => r.type === t), fs);
      if (v.length >= 3) b.c = centerOf(v, fs);
    }
    bases.set(t, b);
  }
  const nb = Math.ceil(seq.length / BIN), bins: DriftBin[] = [];
  for (let b = 0; b < nb; b++) {
    const part = seq.slice(b * BIN, (b + 1) * BIN);
    let D = 0, df = 0, n = 0, best: DriftBin["driver"] = null, bestAbs = 0;
    const parts: DriftPart[] = [];
    for (const [t, base] of bases) {
      const v = vecs(part.filter((r) => r.type === t), fs);
      if (v.length < MIN_TYPE) continue;
      // trimmed: with 6+ pitches, the single pitch furthest from his usual is left out (a mis-tag or one yanked pitch)
      let vv = v;
      if (v.length >= 6) {
        const far = v.map((x) => diff(x, base.c, fs).reduce((a, y, j) => a + (y / base.sd[j]) ** 2, 0));
        const drop = far.indexOf(Math.max(...far)); vv = v.filter((_, i) => i !== drop);
      }
      const m = centerOf(vv, fs), raw = diff(m, base.c, fs);
      const d = raw.map((x, j) => Math.sign(x) * Math.max(0, Math.abs(x) - fs[j].floor));
      const M = base.S.map((row, i) => row.map((x, j) => x / vv.length + (ref === "usual" ? base.B[i][j] : 0)));
      const Mi = inv(M);
      if (!Mi) continue;
      let q = 0; for (let i = 0; i < fs.length; i++) for (let j = 0; j < fs.length; j++) q += d[i] * Mi[i][j] * d[j];
      D += q; df += fs.length; n += v.length;
      parts.push({ type: t, n: vv.length, d: raw, z: d.map((x, j) => x / Math.sqrt(M[j][j])) });
      d.forEach((x, j) => { const s = Math.abs(x) / Math.sqrt(M[j][j]); if (s > bestAbs) { bestAbs = s; best = { key: fs[j].key, label: fs[j].label, unit: fs[j].unit, dp: fs[j].dp, d: raw[j], type: t }; } });
    }
    if (df) bins.push({ b, from: b * BIN + 1, to: Math.min(seq.length, (b + 1) * BIN), z: chiZ(D, df), n, driver: best, parts });
  }
  if (nullScores && nullScores.length >= MIN_NULL) for (const b of bins) { b.zRaw = b.z; b.z = calibrate(b.z, nullScores); }
  let onset: number | null = null;
  for (let i = 0; i + 1 < bins.length; i++) if (bins[i].z > Z975 && bins[i + 1].z > Z975) { onset = bins[i].from; break; }
  if (onset == null && bins.length && bins[bins.length - 1].z > Z975 && bins.length >= 2) onset = bins[bins.length - 1].from;
  return { bins, onset, maxZ: bins.reduce((a, x) => Math.max(a, x.z), -Infinity), types: [...bases.keys()] };
}

// ---------- calibration against his own fresh stretches ----------

/**
 * The raw score assumes his numbers are normally distributed and that his usual is a fixed target; real outings have
 * heavier tails (tagging slips, starts vs relief, a season of development). So each stretch is placed against his own
 * fresh stretches instead: the first two stretches (pitches 1–30) of every other outing, read the same way. A stretch
 * past 97.5% of those is past 97.5% of his real fresh stretches, whatever the shape of the distribution.
 */
export const MIN_NULL = 20;
export function freshScores(all: PitchRow[][], kind: DriftKind, ref: "usual" | "today"): number[][] {
  return all.map((rs) => driftOuting(rs, all, kind, ref).bins.slice(0, 2).map((b) => b.z));
}
/** His own fresh stretches when he has enough (40+); otherwise topped up with the rest of the staff's. */
export const pickNull = (own: number[], staff: number[]) => (own.length >= 40 ? own : own.concat(staff));
/** Game outings (20+ pitches) for each pitcher, in date order. */
export function gameOutings(pitches: PitchRow[]) {
  const g = new Map<string, PitchRow[]>();
  for (const r of pitches) { if (r.pen) continue; const k = `${r.date}|${r.opponent}`; const a = g.get(k); if (a) a.push(r); else g.set(k, [r]); }
  return [...g.values()].filter((rs) => rs.length >= 20).sort((a, b) => a[0].date.localeCompare(b[0].date));
}

/** Normal quantile (Acklam's approximation). */
export function phiInv(p: number) {
  const a = [-39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716, 2.506628277459239];
  const b = [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572];
  const c = [-0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416];
  const q = Math.min(Math.max(p, 1e-6), 1 - 1e-6), pl = 0.02425;
  if (q < pl) { const r = Math.sqrt(-2 * Math.log(q)); return (((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1); }
  if (q > 1 - pl) { const r = Math.sqrt(-2 * Math.log(1 - q)); return -(((((c[0] * r + c[1]) * r + c[2]) * r + c[3]) * r + c[4]) * r + c[5]) / ((((d[0] * r + d[1]) * r + d[2]) * r + d[3]) * r + 1); }
  const r = q - 0.5, t = r * r;
  return (((((a[0] * t + a[1]) * t + a[2]) * t + a[3]) * t + a[4]) * t + a[5]) * r / (((((b[0] * t + b[1]) * t + b[2]) * t + b[3]) * t + b[4]) * t + 1);
}
/** A raw score as its percentile among his fresh stretches, on the z scale (97.5% = 1.96). Past the largest fresh score, the tail is stretched by the raw distance beyond it. */
export function calibrate(z: number, null_: number[]): number {
  const s = null_.slice().sort((a, b) => a - b), n = s.length;
  const below = s.filter((x) => x < z).length;
  if (below === n) return phiInv(n / (n + 1)) + Math.max(0, z - s[n - 1]) * 0.5;
  return phiInv((below + 0.5) / (n + 1));
}

// ---------- decline onset (changepoint on fastball velo) ----------

export const primaryFb = (rows: PitchRow[]) => {
  const c = new Map<string, number>();
  for (const r of rows) if (/fastball|four|sinker/i.test(r.type)) c.set(r.type, (c.get(r.type) ?? 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
};
export interface Decline { at: number | null; before: number; after: number; drop: number; t: number; pts: { pc: number; v: number }[] }
/** Best single mean-shift in his fastball velo through the outing; counted as a decline when it drops 0.8+ mph with t ≥ 3. */
export function declineOnset(rs: PitchRow[], fb: string): Decline | null {
  const seq = inOrder(rs), pts = seq.map((r, i) => ({ pc: i + 1, r })).filter((x) => x.r.type === fb && Number.isFinite(x.r.velo)).map((x) => ({ pc: x.pc, v: x.r.velo }));
  if (pts.length < 14) return null;
  let best = { s: -1, sse: Infinity };
  const v = pts.map((p) => p.v);
  for (let s = 7; s <= v.length - 6; s++) {
    const a = v.slice(0, s), b = v.slice(s), ma = mean(a), mb = mean(b);
    const sse = a.reduce((x, y) => x + (y - ma) ** 2, 0) + b.reduce((x, y) => x + (y - mb) ** 2, 0);
    if (sse < best.sse) best = { s, sse };
  }
  const a = v.slice(0, best.s), b = v.slice(best.s), ma = mean(a), mb = mean(b);
  const va = a.reduce((x, y) => x + (y - ma) ** 2, 0) / (a.length - 1), vb = b.reduce((x, y) => x + (y - mb) ** 2, 0) / (b.length - 1);
  const t = (ma - mb) / Math.sqrt(va / a.length + vb / b.length || 1e-9);
  const ok = ma - mb >= 0.8 && t >= 3;
  return { at: ok ? pts[best.s].pc : null, before: ma, after: mb, drop: ma - mb, t, pts };
}

// ---------- pace ----------

export interface State { on: boolean; set: "W" | "S" | null }
export type StateMap = Record<string, [number, number, number, "W" | "S" | null, number | null, ...unknown[]] | 0>;
export interface PacePt { pc: number; s: number; on: boolean | null; set: "W" | "S" | null }
/** Seconds since the previous pitch in the same PA; first pitch of each PA and gaps over 60 s left out. */
export function paceOf(rs: PitchRow[], st?: StateMap): PacePt[] {
  const seq = inOrder(rs), out: PacePt[] = [];
  for (let i = 1; i < seq.length; i++) {
    const a = seq[i - 1], b = seq[i];
    if (!a.utc || !b.utc || a.inning !== b.inning || a.half !== b.half || a.pa !== b.pa) continue;
    const s = (Date.parse(b.utc) - Date.parse(a.utc)) / 1000;
    if (!(s > 0 && s <= 60)) continue;
    const x = st?.[String(b.id)];
    out.push({ pc: i + 1, s, on: x ? !!(x[0] || x[1] || x[2]) : null, set: x ? x[3] : null });
  }
  return out;
}

// ---------- efficiency ----------

export interface Eff { pitches: number; outs: number; outsExact: boolean; ppo: number | null; ppk: number | null; ks: number; pas: number; quick: number | null; strike: number | null; bb: number | null }
const isStrike = (c: string) => /^(strikecalled|strikeswinging|foul|foulball|foulballnotfieldable|foulballfieldable|inplay)$/.test(c.toLowerCase().replace(/\s+/g, ""));
export function efficiency(rs: PitchRow[]): Eff {
  const pa = new Map<string, PitchRow[]>();
  for (const r of rs) { const k = `${r.inning}|${r.half}|${r.pa}`; const a = pa.get(k); if (a) a.push(r); else pa.set(k, [r]); }
  const ended = [...pa.values()].filter((p) => p.some((r) => r.result));
  const resOf = (p: PitchRow[]) => p.find((r) => r.result)?.result ?? null;
  const ks = ended.filter((p) => resOf(p) === "K");
  const rec = rs.some((r) => r.orec != null), exact = rec || rs.some((r) => r.oop != null);
  const outs = rec ? rs.reduce((a, r) => a + Math.max(0, r.orec ?? 0), 0)
    : exact ? rs.reduce((a, r) => a + Math.max(0, r.oop ?? 0), 0) + ks.filter((p) => !p.some((r) => (r.oop ?? 0) > 0 && r.result === "K")).length
    : ended.filter((p) => resOf(p) === "Out").length + ks.length;
  const strikes = rs.filter((r) => isStrike(r.call ?? "")).length;
  return {
    pitches: rs.length, outs, outsExact: exact, ppo: outs ? rs.length / outs : null,
    ppk: ks.length ? ks.reduce((a, p) => a + p.length, 0) / ks.length : null, ks: ks.length, pas: ended.length,
    quick: ended.length ? ended.filter((p) => p.length <= 3).length / ended.length : null,
    strike: rs.length ? strikes / rs.length : null,
    bb: ended.length ? ended.filter((p) => resOf(p) === "BB").length / ended.length : null,
  };
}

// ---------- misses from the called spot ----------

export interface Miss { r: PitchRow; din: number; dz: number; inch: number; pc: number }
/** Each charted pitch's miss: inches from the called box (0 = in it), and its direction relative to the hitter (din + = in on him, dz + = up). */
export function missesOf(rs: PitchRow[], calls: Record<string, Call>): Miss[] {
  const seq = inOrder(rs), out: Miss[] = [];
  seq.forEach((r, i) => {
    const c = calls[String(r.id)];
    const inch = missInches(r, c);
    const box = c ? targetBox(c.loc, r.batterSide) : null;
    if (inch == null || !box) return;
    const dx = r.side < box.x0 ? r.side - box.x0 : r.side > box.x1 ? r.side - box.x1 : 0;
    const dz = r.height < box.y0 ? r.height - box.y0 : r.height > box.y1 ? r.height - box.y1 : 0;
    const toward = r.batterSide === "Right" ? 1 : -1;   // same convention as targetBox: a righty stands on the + side
    out.push({ r, din: dx * 12 * toward, dz: dz * 12, inch, pc: i + 1 });
  });
  return out;
}

/** Standard normal CDF (Abramowitz–Stegun 7.1.26), for turning a z into "more unusual than X% of fresh stretches". */
export function phi(z: number) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2), y = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}
