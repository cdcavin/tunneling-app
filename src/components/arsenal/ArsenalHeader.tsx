import { useMemo } from "react";
import { countOutcomes } from "../../lib/outcomes";
import { outings, shortDate, workEvents } from "../../lib/trends";
import { pitchColor } from "../../lib/pitchColors";
import type { Pitcher, PitchRow } from "../../lib/types";

const FB = ["Fastball", "Sinker"];
const pct = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : (v * 100).toFixed(1));
const slg = (v: number | null | undefined) => (v == null || !Number.isFinite(v) ? "—" : v.toFixed(3).replace(/^0/, ""));
const range = (rows: PitchRow[]) => {
  const d = rows.map((r) => r.date).sort();
  if (!d.length) return "";
  const y0 = d[0].slice(0, 4), y1 = d[d.length - 1].slice(0, 4);
  return `${shortDate(d[0])}${y0 !== y1 ? `, ${y0}` : ""} – ${shortDate(d[d.length - 1])}, ${y1}`;
};

function Spark({ pts }: { pts: { date: string; v: number; pen: boolean }[] }) {
  const W = 260, H = 54, P = 5;
  if (pts.length < 2) return <p className="hint">Needs 2+ outings.</p>;
  const vs = pts.map((p) => p.v), lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
  const x = (i: number) => P + (i / (pts.length - 1)) * (W - 2 * P);
  const y = (v: number) => P + (1 - (v - lo) / span) * (H - 2 * P);
  const games = pts.map((p, i) => ({ ...p, i })).filter((p) => !p.pen);
  return (
    <svg className="ah-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Fastball velo by outing">
      {games.length > 1 && <polyline points={games.map((p) => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(" ")} />}
      {pts.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.v)} r={2.4} className={p.pen ? "pen" : ""}><title>{`${shortDate(p.date)}${p.pen ? " · bullpen" : ""} · ${p.v.toFixed(1)} mph`}</title></circle>)}
    </svg>
  );
}

/** Top of Arsenal: who, the window you're looking at, and his line over it. Follows the date / outing / games-pens filters, not the count or result filters. */
export default function ArsenalHeader({ pitcher, rows }: { pitcher: Pitcher; rows: PitchRow[] }) {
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
    const spark = fb ? outs.filter((x) => x.byType[fb]).map((x) => ({ date: x.date, v: x.byType[fb].velo, pen: x.pen })) : [];
    const kbb = o.pa ? (o.k - o.bb) / o.pa : null;
    return {
      role, fb, games: games.length, pens: pens.length, nOut: outs.filter((x) => !x.pen).length, nPen: outs.filter((x) => x.pen).length,
      kPct: o.pa ? o.k / o.pa : null, bbPct: o.pa ? o.bb / o.pa : null, kbb, whiff: o.whiffPct, chase: o.chasePct, slg: o.slg, pa: o.pa,
      fbMax: fbRows.length ? Math.max(...fbRows.map((r) => r.velo)) : null, fbAvg: fbRows.length ? fbRows.reduce((a, r) => a + r.velo, 0) / fbRows.length : null, spark,
    };
  }, [rows]);
  const src = s.games && s.pens ? "games + bullpens" : s.pens ? "bullpens" : "games";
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
        <p className="ah-range"><span>{range(rows)}</span><span>{src}</span></p>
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
          <Spark pts={s.spark} />
        </div>
      )}
      <div className="ah-tiles">
        {tiles.map(([k, v, t]) => <div key={k} className="ah-tile" title={t}><span>{k}</span><b>{v}</b></div>)}
      </div>
    </header>
  );
}
