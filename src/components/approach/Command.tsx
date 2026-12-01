import { useEffect, useMemo, useState } from "react";
import { ZONE } from "../../lib/grid";
import type { PitchRow } from "../../lib/types";
import { pitchAbbr, pitchColor } from "../../lib/pitchColors";
import { callLabel, missInches, targetBox, useCalls, type Call } from "../../lib/calls";
import OutingReplay from "./OutingReplay";
import { shortDate } from "../../lib/trends";

/** Called-spot codes (paper charts), relative to the hitter. Placed on the plate with targetBox once the hitter side is known. */
const SPOTS: { code: string[]; label: string }[] = [
  { code: ["4"], label: "Up away" }, { code: ["M", "MK"], label: "Up middle" }, { code: ["1"], label: "Up in" },
  { code: ["3"], label: "Down away" }, { code: ["G", "GL"], label: "Down middle" }, { code: ["2"], label: "Down in" },
  { code: ["7"], label: "Above the zone" }, { code: ["6"], label: "Below the zone" }, { code: ["5"], label: "Off the away edge" },
];
const spotOf = (loc: string) => { const k = loc.toUpperCase().replace(/[CD?]+$/, "").trim(); return SPOTS.find((s) => s.code.includes(k)); };
const MIN_SPOT = 3;

/** Plain-words lean: which way he misses on average, from the center of the called spot. */
function lean(arm: number | null, up: number | null) {
  const parts: string[] = [];
  if (arm != null && Math.abs(arm) >= 1) parts.push(`${Math.abs(arm).toFixed(1)}″ ${arm > 0 ? "arm side" : "glove side"}`);
  if (up != null && Math.abs(up) >= 1) parts.push(`${Math.abs(up).toFixed(1)}″ ${up > 0 ? "up" : "down"}`);
  return parts.length ? `Usual miss direction: ${parts.join(" and ")}` : "No usual miss direction: misses spread evenly";
}

/** Average miss from the called spot, binned so a color always means the same distance. */
const BINS: [number, string, string][] = [[3, "#3fa66b", "≤ 3″"], [6, "#b9c94a", "3–6″"], [10, "#e8a33d", "6–10″"], [Infinity, "#d9534f", "10″+"]];
const binOf = (v: number) => BINS.find(([hi]) => v <= hi)!;

/**
 * One strike zone per pitch (catcher's view) for one hitter side. Each called spot shows how far off he was on average
 * (number colored by distance) and an arrow from the spot's center to where those pitches landed on average.
 * Click a spot to see every pitch called there.
 */
function Tendencies({ misses, types, hand }: { misses: Miss[]; types: string[]; hand: "Left" | "Right" }) {
  const SIDE = 1.9, TOP = 4.6, BOT = 0.4;
  const W = 250, PX = W / (2 * SIDE), H = (TOP - BOT) * PX;
  const x = (side: number) => (SIDE - side) * PX, y = (h: number) => (TOP - h) * PX;
  const cx = (side: number) => Math.min(W - 3, Math.max(3, x(side))), cy = (h: number) => Math.min(H - 3, Math.max(3, y(h)));
  const zx = x(ZONE.halfWidth), zw = x(-ZONE.halfWidth) - zx, zy = y(ZONE.top), zh = y(ZONE.bottom) - zy;
  const [sel, setSel] = useState<Record<string, string | null>>({});
  return (
    <div className="tend-grid">
      {types.map((t) => {
        const g = misses.filter((m) => m.r.type === t && m.r.batterSide === hand);
        const mk = `tend-ah-${t.replace(/\W/g, "")}`;
        if (!g.length) return (
          <div key={t} className="tend"><div className="tend-head"><i style={{ background: pitchColor(t) }} /><b>{t}</b><span>none charted vs {hand === "Left" ? "LHH" : "RHH"}</span></div></div>
        );
        const all = avg(g.map((m) => m.miss)) ?? 0;
        const a = avg(g.map((m) => m.arm)), u = avg(g.map((m) => m.up));
        const cells = SPOTS.map((sp) => {
          const h = g.filter((m) => spotOf(m.c.loc) === sp);
          return { sp, box: targetBox(sp.code[0], hand), h, n: h.length, miss: avg(h.map((m) => m.miss)), hit: h.filter((m) => m.miss === 0).length,
            ms: avg(h.map((m) => m.r.side)), mh: avg(h.map((m) => m.r.height)) };
        });
        const ranked = cells.filter((c) => c.n >= MIN_SPOT && c.miss != null).sort((p, q) => p.miss! - q.miss!);
        const on = cells.find((c) => c.sp.label === sel[t] && c.n > 0) ?? null;
        const pick = (l: string) => setSel((s) => ({ ...s, [t]: s[t] === l ? null : l }));
        return (
          <div key={t} className="tend">
            <div className="tend-head"><i style={{ background: pitchColor(t) }} /><b>{t}</b><span>{g.length} charted · avg miss {all.toFixed(1)}″</span></div>
            <div className="tend-body">
              <svg className="tend-map" viewBox={`0 0 ${W} ${H + 16}`} role="img" aria-label={`${t} vs ${hand === "Left" ? "LHH" : "RHH"}: average miss at each called spot, catcher's view`}>
                <defs><marker id={mk} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="#ff8a4c" /></marker></defs>
                <rect className="ars-zone-bg" width={W} height={H} rx={4} />
                {cells.map(({ sp, box, n, miss, hit }) => {
                  if (!box) return null;
                  const bx = x(box.x1), by = y(box.y1), bw = x(box.x0) - bx, bh = y(box.y0) - by;
                  const has = n >= MIN_SPOT && miss != null, isOn = on?.sp.label === sp.label;
                  return (
                    <g key={sp.label} className={`tend-spot${n ? " can" : ""}${isOn ? " is-on" : ""}${on && !isOn ? " dim" : ""}`} onClick={() => n && pick(sp.label)}>
                      <rect x={bx} y={by} width={bw} height={bh} className={`tend-cell${has ? "" : " empty"}`}>
                        <title>{`Called ${sp.label.toLowerCase()}: ${n} pitch${n === 1 ? "" : "es"}${miss != null ? `, avg miss ${miss.toFixed(1)}″, hit the spot ${hit} of ${n}` : ""}${n > 0 && n < MIN_SPOT ? ` (needs ${MIN_SPOT}+ to grade)` : ""}${n ? " · click to see each pitch" : ""}`}</title>
                      </rect>
                      {has && <text className="tend-v" x={bx + 4} y={by + 13} style={{ fill: binOf(miss!)[1] }}>{miss!.toFixed(1)}″</text>}
                    </g>
                  );
                })}
                <rect className="ars-zone-box" x={zx} y={zy} width={zw} height={zh} pointerEvents="none" />
                {on && on.box && on.h.map((m) => {
                  const tx = x((on.box!.x0 + on.box!.x1) / 2), ty = y((on.box!.y0 + on.box!.y1) / 2);
                  return (
                    <g key={m.r.id} pointerEvents="none">
                      <line className="tend-ray" x1={tx} y1={ty} x2={cx(m.r.side)} y2={cy(m.r.height)} />
                      <circle className="tend-dot" cx={cx(m.r.side)} cy={cy(m.r.height)} r={3.6} style={{ fill: binOf(m.miss)[1] }} />
                    </g>
                  );
                })}
                {cells.map(({ sp, box, n, ms, mh }) => {
                  if (!box || n < MIN_SPOT || ms == null || mh == null || (on && on.sp.label !== sp.label)) return null;
                  const tx = x((box.x0 + box.x1) / 2), ty = y((box.y0 + box.y1) / 2), ex = cx(ms), ey = cy(mh);
                  const long = Math.hypot(ex - tx, ey - ty) > 4;
                  return (
                    <g key={sp.label} pointerEvents="none">
                      {long && <line className="tend-arrow" x1={tx} y1={ty} x2={ex} y2={ey} markerEnd={`url(#${mk})`} />}
                      <circle className="tend-tgt" cx={tx} cy={ty} r={2.6} />
                    </g>
                  );
                })}
                <path className="ars-plate" d={`M${zx},${H + 3} L${zx + zw},${H + 3} L${zx + zw},${H + 7} L${zx + zw / 2},${H + 13} L${zx},${H + 7} Z`} />
              </svg>
              <div className="tend-side">
                {on ? (
                  <>
                    <p className="tend-sel">Called {on.sp.label.toLowerCase()} · {on.n} pitch{on.n === 1 ? "" : "es"}<button type="button" className="tend-x" onClick={() => pick(on.sp.label)}>back to all spots</button></p>
                    <p>{on.miss != null && <>Avg {on.miss.toFixed(1)}″ off · </>}in the box {on.hit} of {on.n}{on.n < MIN_SPOT && <span className="dim"> · under {MIN_SPOT}, not graded</span>}</p>
                    <ul className="tend-list">
                      {on.h.slice().sort((p, q) => p.miss - q.miss).map((m) => (
                        <li key={m.r.id}><i style={{ background: binOf(m.miss)[1] }} />{shortDate(m.r.date)}{m.r.count ? ` · ${m.r.count}` : ""}<b>{m.miss === 0 ? "in the box" : `${m.miss.toFixed(1)}″`}</b></li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <>
                    {ranked.length >= 2 ? (
                      <>
                        <p><span className="tend-good">Closest to his spot:</span> {ranked[0].sp.label.toLowerCase()}, {ranked[0].miss!.toFixed(1)}″ off on average</p>
                        <p><span className="tend-bad">Farthest from his spot:</span> {ranked[ranked.length - 1].sp.label.toLowerCase()}, {ranked[ranked.length - 1].miss!.toFixed(1)}″ off</p>
                      </>
                    ) : ranked.length === 1 ? (
                      <p>Only one called spot has {MIN_SPOT}+ pitches: {ranked[0].sp.label.toLowerCase()}, {ranked[0].miss!.toFixed(1)}″ off on average.</p>
                    ) : <p className="hint">No called spot has {MIN_SPOT}+ pitches yet, so nothing is graded.</p>}
                    <p className="tend-dir">{lean(a, u)}.</p>
                    <p className="hint">Click a spot to see each pitch called there.</p>
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** One card per pitch: how far off the called spot he is on average, how often he hits it, and which way he misses (arm side to the right). */
function ByPitch({ misses, types }: { misses: Miss[]; types: string[] }) {
  const S = 150, c0 = S / 2, R = 18, k = (S / 2 - 6) / R;
  const px = (v: number) => c0 + Math.max(-R, Math.min(R, v)) * k, py = (v: number) => c0 - Math.max(-R, Math.min(R, v)) * k;
  return (
    <div className="bp-grid">
      {types.map((t) => {
        const g = misses.filter((m) => m.r.type === t), ms = g.map((m) => m.miss);
        const am = avg(ms) ?? 0, a = avg(g.map((m) => m.arm)) ?? 0, u = avg(g.map((m) => m.up)) ?? 0;
        const col = pitchColor(t), mk = `bp-ah-${t.replace(/\W/g, "")}`;
        return (
          <div key={t} className="bp">
            <div className="bp-head"><i style={{ background: col }} /><b>{t}</b><span>{g.length} charted</span></div>
            <div className="bp-body">
              <svg className="bp-tgt" viewBox={`0 0 ${S} ${S}`} role="img" aria-label={`${t}: average miss ${a.toFixed(1)} in arm side, ${u.toFixed(1)} in up`}>
                <defs><marker id={mk} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="3.5" markerHeight="3.5" orient="auto"><path d="M0,0 L10,5 L0,10 z" fill="#ff8a4c" /></marker></defs>
                {[18, 12, 6].map((r) => <circle key={r} cx={c0} cy={c0} r={r * k} className={`bp-ring r${r}`} />)}
                <line x1={c0} x2={c0} y1={4} y2={S - 4} className="bp-ax" /><line y1={c0} y2={c0} x1={4} x2={S - 4} className="bp-ax" />
                {g.map((m) => <circle key={m.r.id} cx={px(m.arm)} cy={py(m.up)} r={2.2} className="bp-pt" style={{ fill: col }} />)}
                {Math.hypot(a, u) >= 0.75 && <line x1={c0} y1={c0} x2={px(a)} y2={py(u)} className="bp-arrow" markerEnd={`url(#${mk})`} />}
                <circle cx={c0} cy={c0} r={2.6} className="tend-tgt" />
                <text x={c0 + 6 * k * 0.71 + 2} y={c0 - 6 * k * 0.71 - 2} className="bp-rl">6″</text><text x={c0 + 12 * k * 0.71 + 2} y={c0 - 12 * k * 0.71 - 2} className="bp-rl">12″</text>
                <text x={S - 4} y={S - 4} textAnchor="end" className="bp-rl">arm →</text>
              </svg>
              <div className="bp-stats">
                <div className="bp-big"><span>Avg miss</span><b style={{ color: binOf(am)[1] }}>{am.toFixed(1)}<small>″</small></b></div>
                <div className="bp-kv">
                  <span>Hit the spot</span><b>{pct(ms.filter((m) => m === 0).length, ms.length)}</b>
                  <span>Within 6″</span><b>{pct(ms.filter((m) => m <= 6).length, ms.length)}</b>
                  <span>Over 12″ off</span><b>{pct(ms.filter((m) => m > 12).length, ms.length)}</b>
                </div>
                <p className="bp-dir">{lean(a, u).replace("Usual miss direction: ", "Misses ").replace("No usual miss direction: misses spread evenly", "No one direction")}</p>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** One charted pitch: miss to the target box (the paper-chart definition) plus its offset from the box's center. */
interface Miss { r: PitchRow; c: Call; miss: number; arm: number; up: number }

const COUNTS: [string, string, string][] = [["all", "All counts", "Every count"], ["first", "0-0", "First pitch"], ["ahead", "Ahead", "More strikes than balls"],
  ["even", "Even", "Same balls and strikes, 0-0 included"], ["behind", "Behind", "More balls than strikes"], ["two", "2 strikes", "Any count with 2 strikes"]];
function countOk(count: string | undefined, f: string): boolean {
  if (f === "all") return true;
  const m = (count ?? "").match(/^(\d)-(\d)$/);
  if (!m) return false;
  const b = +m[1], s = +m[2];
  return f === "first" ? b === 0 && s === 0 : f === "ahead" ? s > b : f === "even" ? s === b : f === "behind" ? b > s : s === 2;
}
const avg = (xs: number[]) => (xs.length ? xs.reduce((p, q) => p + q, 0) / xs.length : null);
const median = (xs: number[]) => { if (!xs.length) return null; const s = [...xs].sort((p, q) => p - q); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const pct = (p: number, q: number) => (q ? `${((p / q) * 100).toFixed(0)}%` : "—");
const signed = (v: number | null, unit = "") => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)}${unit}`);

export default function Command({ rows, throws }: { rows: PitchRow[]; throws: "Right" | "Left" }) {
  const calls = useCalls();
  const [pick, setPick] = useState<Miss | null>(null);
  const [hand, setHand] = useState<"Left" | "Right">("Right");
  const [pType, setPType] = useState<string>("all");
  const [pCount, setPCount] = useState<string>("all");
  const arm = throws === "Left" ? -1 : 1;   // PlateLocSide + = third-base side = a righty's arm side
  const misses = useMemo(() => {
    const out: Miss[] = [];
    for (const r of rows) {
      const c = calls[r.id];
      const m = missInches(r, c);
      const box = c && targetBox(c.loc, r.batterSide);
      if (m == null || !box) continue;
      out.push({ r, c: c!, miss: m, arm: (r.side - (box.x0 + box.x1) / 2) * 12 * arm, up: (r.height - (box.y0 + box.y1) / 2) * 12 });
    }
    return out;
  }, [rows, calls, arm]);

  useEffect(() => {
    const l = misses.filter((m) => m.r.batterSide === "Left").length, r = misses.filter((m) => m.r.batterSide === "Right").length;
    setHand(l > r ? "Left" : "Right");
  }, [misses.length > 0 && misses[0].r.id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const types = useMemo(() => {
    const n = new Map<string, number>();
    for (const m of misses) n.set(m.r.type, (n.get(m.r.type) ?? 0) + 1);
    return [...n.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
  }, [misses]);

  if (!misses.length) {
    return (
      <section className="ap-sec" id="command">
        <header className="ap-head"><h2>Command</h2></header>
        <div className="card cmd-none">
          <p><b>No paper charts for this pitcher.</b></p>
          <p className="hint">Command compares each pitch to the catcher's called spot, which only exists for WVU outings that were charted. Other pitchers, and uncharted outings, can't be measured here.</p>
        </div>
      </section>
    );
  }

  const shown = misses.filter((m) => (pType === "all" || m.r.type === pType) && countOk(m.r.count, pCount));
  const R = 30;                      // plot reaches ±30 in from the target's center
  const S = 340, c0 = S / 2, k = (S / 2 - 16) / R;
  const line = (label: string, g: Miss[], color?: string) => {
    const ms = g.map((m) => m.miss);
    return (
      <tr key={label}>
        <th scope="row">{color && <i style={{ background: color }} />}{label}</th>
        <td>{g.length}</td>
        <td>{pct(ms.filter((m) => m === 0).length, ms.length)}</td>
        <td>{avg(ms)?.toFixed(1) ?? "—"}</td>
        <td>{median(ms)?.toFixed(1) ?? "—"}</td>
        <td>{pct(ms.filter((m) => m <= 6).length, ms.length)}</td>
        <td>{pct(ms.filter((m) => m > 12).length, ms.length)}</td>
        <td>{signed(avg(g.map((m) => m.arm)), "″")}</td>
        <td>{signed(avg(g.map((m) => m.up)), "″")}</td>
      </tr>
    );
  };

  return (
    <section className="ap-sec" id="command">
      <header className="ap-head">
        <h2>Command</h2>
        <span className="hint">Every charted pitch vs the catcher's called spot. {misses.length} of {rows.length} pitches in these filters have a call.</span>
      </header>
      <div className="card">
        <div className="sec-title">Command by pitch <span className="ars-sub">every charted pitch, both hitter sides · dots = each pitch from the center of its called spot · arrow = his average miss · arm side to the right</span></div>
        <ByPitch misses={misses} types={types} />
      </div>
      <OutingReplay rows={rows} calls={calls} />
      <div className="card">
        <div className="tend-top">
          <div className="sec-title">How close he gets to each called spot <span className="ars-sub">catcher's view · each box is a spot the catcher called · number = how far off he was on average · arrow = which way</span></div>
          <div className="segmented" role="radiogroup" aria-label="Hitter side">
            {(["Left", "Right"] as const).map((h) => <button key={h} type="button" role="radio" aria-checked={hand === h} className={hand === h ? "is-on" : ""} onClick={() => setHand(h)}>{h === "Left" ? "vs LHH" : "vs RHH"}</button>)}
          </div>
        </div>
        <Tendencies misses={misses} types={types} hand={hand} />
        <p className="hint pk-key">Number = avg miss from the called spot: {BINS.map(([, c, l]) => <span key={l} className="tend-key"><i style={{ background: c }} />{l}</span>)} · <span className="tend-key"><i className="tend-key-ar" />arrow = from the spot's center to where those pitches landed on average</span> · dashed box = fewer than {MIN_SPOT} pitches called there, not graded · 0″ = landed in the box.</p>
      </div>
      <div className="ap-row cmd-row">
        <div className="card cmd-plot">
          <div className="sec-title">Where misses go <span className="ars-sub">arm side always to the right · from the center of the called spot · {shown.length} of {misses.length} shown</span></div>
          <div className="cmd-filters">
            <div className="segmented" role="radiogroup" aria-label="Pitch type">
              <button type="button" role="radio" aria-checked={pType === "all"} className={pType === "all" ? "is-on" : ""} onClick={() => setPType("all")}>All</button>
              {types.map((t) => <button key={t} type="button" role="radio" aria-checked={pType === t} className={pType === t ? "is-on" : ""} onClick={() => setPType(t)}><i className="cmd-dotkey" style={{ background: pitchColor(t) }} />{pitchAbbr(t)}</button>)}
            </div>
            <div className="segmented" role="radiogroup" aria-label="Count">
              {COUNTS.map(([k, l, t]) => <button key={k} type="button" role="radio" aria-checked={pCount === k} className={pCount === k ? "is-on" : ""} title={t} onClick={() => setPCount(k)}>{l}</button>)}
            </div>
          </div>
          <svg viewBox={`0 0 ${S} ${S}`} role="img" aria-label="Miss plot: each pitch's offset from its target">
            {[6, 12, 18, 24].map((r) => <circle key={r} cx={c0} cy={c0} r={r * k} className="cmd-ring" />)}
            {[6, 12, 18, 24].map((r) => <text key={r} className="cmd-ringlabel" x={c0 + 3} y={c0 - r * k - 2}>{r}″</text>)}
            <line className="cmd-axis" x1={8} x2={S - 8} y1={c0} y2={c0} />
            <line className="cmd-axis" x1={c0} x2={c0} y1={8} y2={S - 8} />
            <text className="cmd-side" x={10} y={S - 8}>◀ Glove side</text>
            <text className="cmd-side" x={S - 10} y={S - 8} textAnchor="end">Arm side ▶</text>
            <text className="cmd-side" x={c0 + 6} y={18}>High ▲</text>
            {shown.length === 0 && <text className="cmd-side" x={c0} y={c0 - 10} textAnchor="middle">No charted pitches match</text>}
            {shown.map((m) => {
              const x = c0 + Math.max(-R, Math.min(R, m.arm)) * k, y = c0 - Math.max(-R, Math.min(R, m.up)) * k;
              return <circle key={m.r.id} cx={x} cy={y} r={pick?.r.id === m.r.id ? 6 : 3.6} fill={pitchColor(m.r.type)} className={`cmd-dot${m.miss === 0 ? " hit" : ""}`} onClick={() => setPick(m)} />;
            })}
          </svg>
          {pick ? (
            <p className="hint cmd-pick">
              <b>{pick.r.date} · {pick.r.count ?? ""} · {pick.r.type}</b> · called <b>{callLabel(pick.c)}</b> · {pick.r.call} · miss {pick.miss.toFixed(1)}″
              ({signed(pick.arm)}″ arm side, {signed(pick.up)}″ up)
            </p>
          ) : <p className="hint">Click a dot for that pitch's call. Pitches past 30″ sit on the edge.</p>}
        </div>
        <div className="card cmd-table-card">
          <div className="sec-title">Misses by pitch</div>
          <div className="ars-table-wrap">
            <table className="ars-table">
              <thead>
                <tr>
                  <th>Pitch</th>
                  <th title="Charted pitches (had a called spot)">Charted</th>
                  <th title="Share that landed inside the called box">Hit spot</th>
                  <th title="Average distance from the called box, inches (0 = hit it)">Avg miss</th>
                  <th title="Median distance from the called box, inches">Med miss</th>
                  <th title="Share within 6 inches of the called box">≤ 6″</th>
                  <th title="Share more than 12 inches off the called box">&gt; 12″</th>
                  <th title="Average left-right miss from the center of the spot: + = arm side, − = glove side">Arm/glove</th>
                  <th title="Average up-down miss from the center of the spot: + = high, − = low">Up/down</th>
                </tr>
              </thead>
              <tbody>
                {types.map((t) => line(pitchAbbr(t), misses.filter((m) => m.r.type === t), pitchColor(t)))}
                {line("All", misses)}
              </tbody>
            </table>
          </div>
          <div className="sec-title cmd-log-title">By count</div>
          <div className="ars-table-wrap">
            <table className="ars-table">
              <thead><tr><th>Count</th><th>Charted</th><th>Hit spot</th><th>Avg miss</th><th>Med miss</th><th>≤ 6″</th><th>&gt; 12″</th><th>Arm/glove</th><th>Up/down</th></tr></thead>
              <tbody>
                {([["Ahead", (b: number, s: number) => s > b], ["Even", (b: number, s: number) => s === b], ["Behind", (b: number, s: number) => b > s], ["2 strikes", (_b: number, s: number) => s === 2]] as [string, (b: number, s: number) => boolean][])
                  .map(([label, f]) => line(label, misses.filter((m) => { const x = (m.r.count ?? "").match(/^(\d)-(\d)$/); return !!x && f(+x[1], +x[2]); })))}
              </tbody>
            </table>
          </div>
          <p className="hint">Miss = inches from where the ball crossed to the nearest edge of the called box (paper-chart codes). Arm/glove and up/down are measured from the box's center, so they show the direction he misses.</p>
        </div>
      </div>
    </section>
  );
}
