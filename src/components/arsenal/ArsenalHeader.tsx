import { useEffect, useMemo, useRef, useState } from "react";
import { NO_FILTERS, type Filters } from "../../lib/filters";
import type { Source } from "../../lib/pens";
import { seasonsOf } from "../../lib/types";
import { countOutcomes } from "../../lib/outcomes";
import { outings, shortDate, workEvents } from "../../lib/trends";
import { pitchColor } from "../../lib/pitchColors";
import type { Pitcher, PitchRow } from "../../lib/types";
import { PARKS } from "../../lib/parks";

const FB = ["Fastball", "Sinker"];
const pct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : (v * 100).toFixed(1));
const slg = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(3).replace(/^0/, ""));
const range = (rows: PitchRow[]) => {
  const d = rows.map((r) => r.date).sort();
  if (!d.length) return "";
  const y0 = d[0].slice(0, 4), y1 = d[d.length - 1].slice(0, 4);
  return `${shortDate(d[0])}${y0 !== y1 ? `, ${y0}` : ""} – ${shortDate(d[d.length - 1])}, ${y1}`;
};

interface SparkPt { date: string; v: number; pen: boolean; opp: string; n: number; nFb: number; ids: string[] }

const gameLabel = (id: string) => {
  const k = id.replace(/^\d{8}-/, "").replace(/-\d+$/, "").replace(/-Private$/i, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const num = id.match(/-(\d+)$/)?.[1];
  return `${PARKS[k]?.name ?? id}${/-Private-/i.test(id) ? " (scrimmage)" : ""}${num && num !== "1" ? `, game ${num}` : ""}`;
};

function Spark({ pts, fb }: { pts: SparkPt[]; fb: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(260);
  const [hov, setHov] = useState<number | null>(null);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(120, Math.round(e.contentRect.width))));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const H = 54, P = 6;
  if (pts.length < 2) return <p className="hint">Needs 2+ outings.</p>;
  const vs = pts.map((p) => p.v), lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
  const x = (i: number) => P + (i / (pts.length - 1)) * (W - 2 * P);
  const y = (v: number) => P + (1 - (v - lo) / span) * (H - 2 * P);
  const games = pts.map((p, i) => ({ ...p, i })).filter((p) => !p.pen);
  const h = hov != null ? pts[hov] : null;
  return (
    <div ref={box} className="ah-spark-box" onMouseLeave={() => setHov(null)}>
      <svg className="ah-spark" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Fastball velo by outing">
        {games.length > 1 && <polyline points={games.map((p) => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ")} />}
        {pts.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.v)} r={hov === i ? 4 : 2.4} className={p.pen ? "pen" : ""} />)}
        {pts.map((p, i) => <circle key={`h${i}`} cx={x(i)} cy={y(p.v)} r={9} className="ah-hit" onMouseEnter={() => setHov(i)} onClick={() => setHov(hov === i ? null : i)} />)}
      </svg>
      {h && hov != null && (
        <div className={`ah-tip ${y(h.v) > H / 2 ? "up" : "down"}`} style={{ left: Math.min(Math.max(x(hov), 90), W - 90), top: y(h.v) > H / 2 ? y(h.v) - 10 : y(h.v) + 10 }}>
          <b>{shortDate(h.date)}{h.pen ? " · bullpen" : ` · vs ${h.opp}`}</b>
          {!h.pen && <span>{h.ids.map(gameLabel).join(" + ")}</span>}
          <span>{h.n} pitches · {h.nFb} {fb.toLowerCase()}s</span>
          <span>{fb} avg <b>{h.v.toFixed(1)} mph</b></span>
        </div>
      )}
    </div>
  );
}

const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);
const SOURCES: [Source, string][] = [["games", "Games"], ["pens", "Bullpens"], ["both", "Both"]];

/** The date chip: pick all dates, a season, the last 30/60/90 days of his data, or any range. Writes the same filters the side panel uses. */
function DatePick({ all, filters, onFilters, label }: { all: PitchRow[]; filters: Filters; onFilters: (f: Filters) => void; label: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", off);
    return () => document.removeEventListener("mousedown", off);
  }, [open]);
  const dates = all.map((r) => r.date).sort();
  const last = dates[dates.length - 1] ?? "", first = dates[0] ?? "";
  const seasons = seasonsOf(all);
  const set = (f: Partial<Filters>) => { onFilters({ ...filters, seasons: [], games: [], from: null, to: null, ...f }); setOpen(false); };
  const isAll = !filters.from && !filters.to && !filters.seasons.length && !filters.games.length;
  return (
    <div className="ah-pick" ref={box}>
      <button type="button" className="ah-chip" aria-expanded={open} onClick={() => setOpen(!open)}>{label} <span aria-hidden>▾</span></button>
      {open && (
        <div className="ah-menu" role="menu">
          <button type="button" className={isAll ? "is-on" : ""} onClick={() => set({})}>All dates</button>
          {seasons.map((se) => <button key={se} type="button" className={filters.seasons.length === 1 && filters.seasons[0] === se ? "is-on" : ""} onClick={() => set({ seasons: [se] })}>{se}</button>)}
          <div className="ah-menu-row">
            {[30, 60, 90].map((n) => <button key={n} type="button" className={filters.to === last && filters.from === addDays(last, 1 - n) ? "is-on" : ""} onClick={() => set({ from: addDays(last, 1 - n), to: last })}>Last {n} d</button>)}
          </div>
          <div className="ah-menu-dates">
            <label>From<input type="date" min={first} max={last} value={filters.from ?? first} onChange={(e) => onFilters({ ...filters, seasons: [], games: [], from: e.target.value || null })} /></label>
            <label>To<input type="date" min={first} max={last} value={filters.to ?? last} onChange={(e) => onFilters({ ...filters, seasons: [], games: [], to: e.target.value || null })} /></label>
          </div>
          <p className="hint">"Last N days" counts back from his last outing. Outings, opponents and pitch filters are in the side panel.</p>
        </div>
      )}
    </div>
  );
}

/** Top of Arsenal: who, the window you're looking at, and his line over it. Follows the date / outing / games-pens filters, not the count or result filters. */
export default function ArsenalHeader({ pitcher, rows, filters, onFilters, source, onSource }: {
  pitcher: Pitcher; rows: PitchRow[]; filters: Filters; onFilters: (f: Filters) => void; source: Source; onSource: (s: Source) => void;
}) {
  const s = useMemo(() => {
    const games = rows.filter((r) => !r.pen), pens = rows.filter((r) => r.pen);
    const o = countOutcomes(games);
    const ev = workEvents(games, []);
    const starts = ev.filter((e) => e.kind === "start").length, relief = ev.filter((e) => e.kind === "relief").length;
    const role = starts + relief === 0 ? null : starts / (starts + relief) >= 0.6 ? "Starter" : starts / (starts + relief) <= 0.2 ? "Reliever" : "Starter / reliever";
    const counts = new Map<string, number>();
    for (const r of rows) if (FB.includes(r.type)) counts.set(r.type, (counts.get(r.type) ?? 0) + 1);
    const fb = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
    const fbRows = fb ? rows.filter((r) => r.type === fb) : [];
    const outs = outings(rows);
    const spark: SparkPt[] = fb ? outs.filter((x) => x.byType[fb]).map((x) => ({ date: x.date, v: x.byType[fb].velo, pen: x.pen, opp: x.opp, n: x.n, nFb: x.byType[fb].n, ids: x.ids ?? [] })) : [];
    const kbb = o.pa ? (o.k - o.bb) / o.pa : null;
    return {
      role, fb, games: games.length, pens: pens.length, nOut: outs.filter((x) => !x.pen).length, nPen: outs.filter((x) => x.pen).length,
      kPct: o.pa ? o.k / o.pa : null, bbPct: o.pa ? o.bb / o.pa : null, kbb, whiff: o.whiffPct, chase: o.chasePct, slg: o.slg, pa: o.pa,
      fbMax: fbRows.length ? Math.max(...fbRows.map((r) => r.velo)) : null, fbAvg: fbRows.length ? fbRows.reduce((a, r) => a + r.velo, 0) / fbRows.length : null, spark,
    };
  }, [rows]);
  const tiles: [string, string, string][] = [
    ["Pitches", rows.length.toLocaleString(), `${s.games.toLocaleString()} in games${s.pens ? `, ${s.pens.toLocaleString()} in bullpens` : ""}`],
    ["Outings", String(s.nOut), s.nPen ? `plus ${s.nPen} bullpens` : "games and scrimmages"],
    ["K%", pct(s.kPct), `Strikeouts ÷ plate appearances (${s.pa} PA)`],
    ["BB%", pct(s.bbPct), "Walks ÷ plate appearances"],
    ["Whiff%", pct(s.whiff), "Misses ÷ swings"],
    ["Chase%", pct(s.chase), "Swings at pitches out of the zone ÷ pitches out of the zone"],
    ["Opp SLG", slg(s.slg), "Total bases ÷ at-bats against him"],
  ];
  return (
    <header className="card ah">
      <div className="ah-who">
        <h1>{pitcher.name}</h1>
        <p>{pitcher.throws === "Left" ? "LHP" : "RHP"}{s.role && ` · ${s.role}`}</p>
        <div className="ah-range">
          <DatePick all={pitcher.pitches} filters={filters} onFilters={onFilters} label={range(rows) || "No pitches"} />
          <div className="segmented ah-src" role="radiogroup" aria-label="Games or bullpens">
            {SOURCES.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={source === k} className={source === k ? "is-on" : ""} onClick={() => onSource(k)}>{l}</button>)}
          </div>
          {JSON.stringify({ ...filters, from: null, to: null, seasons: [], games: [] }) !== JSON.stringify({ ...NO_FILTERS }) && <span className="ah-note" title="Set in the side panel">+ side-panel filters</span>}
        </div>
      </div>
      <div className="ah-big" title="Strikeout rate minus walk rate, per plate appearance">
        <span>K − BB%</span><b className={s.kbb == null ? "na" : "gold"}>{pct(s.kbb)}</b>
      </div>
      {s.fb && (
        <div className="ah-big" title={`${s.fb} release speed, mph`}>
          <span><i style={{ background: pitchColor(s.fb) }} />{s.fb} velo · max</span>
          <b>{s.fbMax!.toFixed(1)} <small>avg {s.fbAvg!.toFixed(1)}</small></b>
        </div>
      )}
      {s.fb && (
        <div className="ah-trend">
          <span>{s.fb} velo by outing{s.nPen ? " · hollow = bullpen" : ""}{s.spark.length > 1 && <em> {Math.min(...s.spark.map((p) => p.v)).toFixed(1)}–{Math.max(...s.spark.map((p) => p.v)).toFixed(1)} mph</em>}</span>
          <Spark pts={s.spark} fb={s.fb} />
        </div>
      )}
      <div className="ah-tiles">
        {tiles.map(([k, v, t]) => <div key={k} className="ah-tile" title={t}><span>{k}</span><b>{v}</b></div>)}
      </div>
    </header>
  );
}
