import { useMemo, useState } from "react";
import { ZONE } from "../../lib/grid";
import { GROUP, hasLoc, isInPlay, isSwing, isWhiff, line, SCHEDULE, useRoster, useTeam, useTeamIndex, useTeamInfo, useTeams, type HRow, type Line } from "../../lib/hitters";

const pc = (v: number | null | undefined) => (v == null ? "—" : `${(v * 100).toFixed(0)}%`);
const r3 = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(3).replace(/^0/, ""));
const n1 = (v: number | null | undefined) => (v == null ? "—" : v.toFixed(1));
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}/${d.slice(2, 4)}`;
const seasonOf = (d: string) => (Number(d.slice(5, 7)) >= 8 ? `Fall ${d.slice(0, 4)}` : d.slice(0, 4));
const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 86400000).toISOString().slice(0, 10);

type Hand = "all" | "R" | "L";
const COUNT_G: [string, string, (b: number, s: number) => boolean][] = [["first", "0-0", (b, s) => b === 0 && s === 0], ["ahead", "Hitter ahead", (b, s) => b > s],
  ["even", "Even", (b, s) => b === s && !(b === 0 && s === 0)], ["behind", "Hitter behind", (b, s) => s > b], ["two", "2 strikes", (_b, s) => s === 2]];
const cnt = (r: HRow) => { const m = (r.c ?? "").match(/^(\d)-(\d)$/); return m ? [+m[1], +m[2]] as const : null; };

/** Game prep: pick a team, then one hitter or a lineup. Every number is from Trackman; bat path only where bat tracking exists. */
export default function HitterScout() {
  const idx = useTeamIndex();
  const info = useTeamInfo();
  const [team, setTeam] = useState<string | null>(SCHEDULE[0]?.code ?? null);
  const [q, setQ] = useState("");
  const { rows, err } = useTeam(team);
  const [hand, setHand] = useState<Hand>("all");
  const [range, setRange] = useState<{ key: string; from?: string; to?: string }>({ key: "all" });
  const [sel, setSel] = useState<string | null>(null);
  const [lineup, setLineup] = useState<string[]>([]);
  const [mode, setMode] = useState<"hitter" | "lineup">("hitter");
  const rosterDoc = useRoster(team);
  const [who, setWho] = useState<"roster" | "all">("roster");
  const useRosterView = who === "roster" && !!rosterDoc;
  const extraTeams = useMemo(() => (rosterDoc?.players ?? []).map((p) => p.data?.team).filter((t): t is string => !!t && t !== team), [rosterDoc, team]);
  const extra = useTeams(useRosterView ? extraTeams : []);
  const teamName = (c: string) => SCHEDULE.find((s) => s.code === c)?.name ?? (info[c]?.park ? `${c} (${info[c].park})` : c);

  const dates = useMemo(() => [...new Set((rows ?? []).map((r) => r.d))].sort(), [rows]);
  const last = dates[dates.length - 1] ?? "", first = dates[0] ?? "";
  const seasons = useMemo(() => [...new Set(dates.map(seasonOf))], [dates]);
  const win = useMemo(() => {
    if (range.key === "all") return null;
    if (range.key.startsWith("last")) return { from: addDays(last, 1 - Number(range.key.slice(4))), to: last };
    if (range.key === "custom") return { from: range.from ?? first, to: range.to ?? last };
    const ds = dates.filter((d) => seasonOf(d) === range.key); return ds.length ? { from: ds[0], to: ds[ds.length - 1] } : null;
  }, [range, dates, first, last]);
  const vis = useMemo(() => (rows ?? []).filter((r) => (!win || (r.d >= win.from && r.d <= win.to)) && (hand === "all" || r.pt === hand)), [rows, win, hand]);
  const inWin = (r: HRow) => (!win || (r.d >= win.from && r.d <= win.to)) && (hand === "all" || r.pt === hand);
  const roster = useMemo(() => {
    const side = (rs: HRow[]) => [...new Set(rs.map((r) => r.bs).filter(Boolean))].join("/");
    if (useRosterView) {
      return rosterDoc!.players.filter((p) => !(p.pos && /^(RHP|LHP|P)$/.test(p.pos))).map((p) => {
        const src = !p.data ? [] : p.data.team === team ? rows ?? [] : extra[p.data.team] ?? [];
        const rs = !p.data ? [] : src.filter((r) => (p.data!.bi ? r.bi === p.data!.bi : r.b === p.data!.trackman) && inWin(r));
        return { b: p.name, rs, l: line(rs), side: side(rs) || (p.bt ? p.bt.split("/")[0] : ""), bat: rs.some((r) => r.bat), pos: p.pos ?? "", cls: p.cls ?? "",
          from: p.transfer && p.data ? teamName(p.data.team) : null, none: !p.data, loading: !!p.data && p.data.team !== team && !extra[p.data.team] };
      }).sort((a, b) => Number(a.none) - Number(b.none) || b.l.pa - a.l.pa);
    }
    const m = new Map<string, HRow[]>();
    for (const r of vis) { const a = m.get(r.b); if (a) a.push(r); else m.set(r.b, [r]); }
    return [...m.entries()].map(([b, rs]) => ({ b, rs, l: line(rs), side: side(rs), bat: rs.some((r) => r.bat), pos: "", cls: "", from: null as string | null, none: false, loading: false }))
      .sort((a, b) => b.l.pa - a.l.pa);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vis, useRosterView, rosterDoc, rows, extra, win, hand, team]);
  const cur = roster.find((h) => h.b === sel) ?? roster[0] ?? null;
  const teams = useMemo(() => {
    const ql = q.toLowerCase().replace(/\s+/g, "");
    return Object.entries(idx ?? {}).filter(([c]) => info[c] && (c.toLowerCase().includes(ql) || (info[c].park ?? "").toLowerCase().replace(/\s+/g, "").includes(ql) || info[c].conf.toLowerCase() === ql))
      .sort((a, b) => b[1].n - a[1].n).slice(0, 40);
  }, [idx, q, info]);
  const sched = SCHEDULE.find((s) => s.code === team);

  return (
    <div className="hs">
      <section className="card hs-top">
        <div className="hs-teams">
          <label className="gp-field"><span>2027 opponents</span>
            <select value={SCHEDULE.some((s) => s.code === team) ? team ?? "" : ""} onChange={(e) => { if (e.target.value) { setTeam(e.target.value); setSel(null); setLineup([]); } }}>
              <option value="">—</option>
              {SCHEDULE.map((s) => <option key={s.code} value={s.code}>{s.name} · {s.when}</option>)}
            </select>
          </label>
          <label className="gp-field"><span>Any D1 team (code, home park or conference)</span><input type="text" value={q} placeholder="e.g. Olsen, TEX_AGG, SEC" onChange={(e) => setQ(e.target.value)} /></label>
          {q && <div className="hs-search">{teams.map(([c, m]) => <button key={c} type="button" onClick={() => { setTeam(c); setQ(""); setSel(null); setLineup([]); }}>{c} <small>{info[c]?.park ?? ""} · {info[c]?.conf} · {m.hitters} hitters</small></button>)}{!teams.length && <span className="hint">No match.</span>}</div>}
        </div>
        <div className="hs-filters">
          <div className="segmented">
            <button type="button" className={range.key === "all" ? "is-on" : ""} onClick={() => setRange({ key: "all" })}>All</button>
            {seasons.map((s) => <button key={s} type="button" className={range.key === s ? "is-on" : ""} onClick={() => setRange({ key: s })}>{s}</button>)}
            {[30, 60].map((n) => <button key={n} type="button" className={range.key === `last${n}` ? "is-on" : ""} onClick={() => setRange({ key: `last${n}` })}>Last {n} d</button>)}
          </div>
          <label className="gp-field"><span>From</span><input type="date" value={win?.from ?? first} onChange={(e) => e.target.value && setRange({ key: "custom", from: e.target.value, to: win?.to ?? last })} /></label>
          <label className="gp-field"><span>To</span><input type="date" value={win?.to ?? last} onChange={(e) => e.target.value && setRange({ key: "custom", from: win?.from ?? first, to: e.target.value })} /></label>
          <div className="segmented">{(["all", "R", "L"] as Hand[]).map((h) => <button key={h} type="button" className={hand === h ? "is-on" : ""} onClick={() => setHand(h)}>{h === "all" ? "All pitchers" : h === "R" ? "vs RHP" : "vs LHP"}</button>)}</div>
        </div>
        <p className="hint">{team ? `${sched?.name ?? team}${!sched && info[team] ? ` (${info[team].park ?? ""}, ${info[team].conf})` : ""}` : "Pick a team"}{rows && ` · ${vis.length.toLocaleString()} pitches seen · ${roster.length} hitters · ${md(first)}–${md(last)}`}{err && ` · ${err}`}</p>
        {rosterDoc && (
          <div className="hs-who">
            <div className="segmented"><button type="button" className={who === "roster" ? "is-on" : ""} onClick={() => setWho("roster")}>{rosterDoc.season} roster</button><button type="button" className={who === "all" ? "is-on" : ""} onClick={() => setWho("all")}>Everyone who batted for them</button></div>
            <span className="hint">{rosterDoc.season === "2027" ? "Today's roster" : "2027 roster not posted yet; using 2026"} from the school's site · position players only · transfers use their old team's data</span>
          </div>
        )}
        {rosterDoc === null && team && <p className="hint">No roster on file for this team, so the list is everyone who batted for them in the data.</p>}
      </section>

      {(rows || useRosterView) && roster.length > 0 && (
        <div className="hs-body">
          <section className="card hs-roster">
            <div className="segmented"><button type="button" className={mode === "hitter" ? "is-on" : ""} onClick={() => setMode("hitter")}>One hitter</button><button type="button" className={mode === "lineup" ? "is-on" : ""} onClick={() => setMode("lineup")}>Lineup ({lineup.length})</button></div>
            <table className="ars-table hs-rt">
              <thead><tr><th>Hitter</th><th>PA</th><th /></tr></thead>
              <tbody>
                {roster.map((h) => (
                  <tr key={h.b} className={cur?.b === h.b && mode === "hitter" ? "is-on" : ""} onClick={() => { setSel(h.b); setMode("hitter"); }}>
                    <td>{h.b} <small className="dim">{[h.pos, h.side].filter(Boolean).join(" · ")}</small>{h.bat && <span className="hs-bat" title="Has bat tracking">bat</span>}
                      {h.from && <small className="hs-from">with {h.from}</small>}{h.none && <small className="hs-from dim">no Trackman data</small>}</td>
                    <td>{h.loading ? "…" : h.none ? "—" : h.l.pa}</td>
                    <td><button type="button" className="ghost hs-add" onClick={(e) => { e.stopPropagation(); setLineup((l) => (l.includes(h.b) ? l.filter((x) => x !== h.b) : l.length >= 9 ? l : [...l, h.b])); }}>{lineup.includes(h.b) ? `#${lineup.indexOf(h.b) + 1} ✕` : "+"}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <div className="hs-main">
            {mode === "hitter" && cur && (cur.none ? <section className="card hs-card"><div className="hs-head"><h3>{cur.b}</h3><span>{[cur.pos, cur.cls].filter(Boolean).join(" · ")}</span></div><p className="hint">No tracked plate appearances in 2025–26 (freshman, new to D1, or hasn't hit in a Trackman game).</p></section>
              : <HitterCard name={cur.b} rs={cur.rs} side={cur.side} note={[cur.pos, cur.cls, cur.from && `data from his time with ${cur.from}`].filter(Boolean).join(" · ")} />)}
            {mode === "lineup" && <LineupView lineup={lineup} roster={roster} onMove={(i, d) => setLineup((l) => { const n = [...l]; const j = i + d; if (j < 0 || j >= n.length) return l; [n[i], n[j]] = [n[j], n[i]]; return n; })} teamName={sched?.name ?? team ?? ""} />}
          </div>
        </div>
      )}
    </div>
  );
}

function Tile({ k, v, t }: { k: string; v: string; t?: string }) { return <div className="hs-tile" title={t}><span>{k}</span><b>{v}</b></div>; }

function HitterCard({ name, rs, side, note }: { name: string; rs: HRow[]; side: string; note?: string }) {
  const l = line(rs);
  const groups = (["Hard", "Breaking", "Offspeed"] as const).map((g) => ({ g, l: line(rs.filter((r) => r.ty && GROUP[r.ty] === g)) }));
  const counts = COUNT_G.map(([k, lab, f]) => ({ k, lab, l: line(rs.filter((r) => { const c = cnt(r); return !!c && f(c[0], c[1]); })) }));
  const bat = rs.filter((r) => r.bat);
  return (
    <section className="card hs-card">
      <div className="hs-head"><h3>{name}</h3><span>{side ? `Bats ${side}` : ""} · {l.pa} PA · {l.pitches} pitches{note ? ` · ${note}` : ""}</span></div>
      <div className="hs-sub">Snapshot</div>
      <div className="hs-tiles">
        <Tile k="AVG / OBP / SLG" v={`${r3(l.avg)} / ${r3(l.obp)} / ${r3(l.slg)}`} />
        <Tile k="K%" v={pc(l.kPct)} /><Tile k="BB%" v={pc(l.bbPct)} />
        <Tile k="Swing%" v={pc(l.swing)} t="Swings ÷ pitches" /><Tile k="Chase%" v={pc(l.chase)} t="Swings at pitches out of the zone ÷ pitches out of the zone" />
        <Tile k="Zone swing%" v={pc(l.zswing)} t="Swings at pitches in the zone ÷ pitches in the zone" /><Tile k="Whiff%" v={pc(l.whiff)} t="Misses ÷ swings" />
        <Tile k="Zone contact%" v={pc(l.zcontact)} t="Contact ÷ swings, pitches in the zone" /><Tile k="1st-pitch swing%" v={pc(l.firstSwing)} />
        <Tile k="Avg EV" v={n1(l.ev)} t="Exit velo on balls in play, mph" /><Tile k="90th pct EV" v={n1(l.ev90)} t="His top-end exit velo: 90% of his balls in play are below this" />
        <Tile k="Hard-hit%" v={pc(l.hard)} t="Balls in play 95+ mph" /><Tile k="Sweet-spot%" v={pc(l.sweet)} t="Launch angle 8–32°" /><Tile k="Avg LA" v={l.la == null ? "—" : `${l.la.toFixed(0)}°`} />
        <Tile k="GB / LD / FB" v={`${pc(l.gb)} / ${pc(l.ld)} / ${pc(l.fb)}`} t="Ground ball / line drive / fly ball (incl. popups), share of tagged balls in play" />
        <Tile k="Pull% in air" v={pc(l.pullAir)} t="Balls in the air (LA 10°+) hit to his pull side (more than 15° off center)" />
      </div>

      <div className="hs-sub">By pitch group</div>
      <table className="ars-table hs-t">
        <thead><tr><th /><th>Pitches</th><th>Swing%</th><th>Chase%</th><th>Whiff%</th><th>Zone contact%</th><th>Avg EV</th><th>Hard-hit%</th><th>SLG</th></tr></thead>
        <tbody>{groups.map(({ g, l: x }) => <tr key={g}><th scope="row">{g}</th><td>{x.pitches}</td><td>{pc(x.swing)}</td><td>{pc(x.chase)}</td><td>{pc(x.whiff)}</td><td>{pc(x.zcontact)}</td><td>{n1(x.ev)}</td><td>{pc(x.hard)}</td><td>{r3(x.slg)}</td></tr>)}</tbody>
      </table>

      <div className="hs-sub">Zone <span className="ars-sub">catcher's view · numbers are the rate in each box · red = high, blue = low</span></div>
      <div className="hs-zones">
        <Zone rs={rs} title="Swing%" of={(g) => { const s = g.filter(isSwing).length; return g.length >= 5 ? s / g.length : null; }} />
        <Zone rs={rs} title="Whiff%" of={(g) => { const s = g.filter(isSwing); return s.length >= 4 ? s.filter(isWhiff).length / s.length : null; }} />
        <Zone rs={rs} title="Avg EV" of={(g) => { const e = g.filter((r) => isInPlay(r) && r.ev != null).map((r) => r.ev!); return e.length >= 3 ? e.reduce((a, b) => a + b, 0) / e.length : null; }} lo={75} hi={95} fmt={(v) => v.toFixed(0)} />
        <Zone rs={rs} title="Seen" of={(g) => g.length} lo={0} fmt={(v) => String(v)} count />
      </div>

      <div className="hs-row2">
        <div><div className="hs-sub">Spray chart <span className="ars-sub">balls in play · color = exit velo</span></div><Spray rs={rs} /></div>
        <div>
          <div className="hs-sub">By count</div>
          <table className="ars-table hs-t">
            <thead><tr><th /><th>Pitches</th><th>Swing%</th><th>Chase%</th><th>Whiff%</th><th>Avg EV</th></tr></thead>
            <tbody>{counts.map(({ k, lab, l: x }) => <tr key={k}><th scope="row">{lab}</th><td>{x.pitches}</td><td>{pc(x.swing)}</td><td>{pc(x.chase)}</td><td>{pc(x.whiff)}</td><td>{n1(x.ev)}</td></tr>)}</tbody>
          </table>
          <div className="hs-sub">Bat path & timing</div>
          {bat.length ? (() => {
            const m = (f: (r: HRow) => number | undefined) => { const v = bat.map(f).filter((x): x is number => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
            const mx = Math.max(...bat.map((r) => r.bat!.spd ?? 0));
            const cz = rs.filter((r) => r.cx != null).map((r) => r.cx!);
            return <div className="hs-tiles">
              <Tile k="Swings tracked" v={String(bat.length)} /><Tile k="Avg bat speed" v={n1(m((r) => r.bat!.spd))} t="mph" /><Tile k="Max bat speed" v={mx ? mx.toFixed(1) : "—"} />
              <Tile k="Attack angle" v={m((r) => r.bat!.vaa) == null ? "—" : `${m((r) => r.bat!.vaa)!.toFixed(1)}°`} t="Vertical angle of the barrel at contact (+ = uphill)" />
              <Tile k="Attack direction" v={m((r) => r.bat!.haa) == null ? "—" : `${m((r) => r.bat!.haa)!.toFixed(1)}°`} t="Horizontal angle of the barrel at contact (Trackman sign)" />
              {cz.length > 0 && <Tile k="Contact depth" v={`${(cz.reduce((a, b) => a + b, 0) / cz.length * 12).toFixed(1)} in`} t="Average Trackman contact position, front-to-back (ContactPositionX), balls in play" />}
            </div>;
          })() : <p className="hint">No bat tracking for him (only swings at WVU's park are tracked).</p>}
        </div>
      </div>
    </section>
  );
}

const ZX = [-1.25, -0.83, -0.28, 0.28, 0.83, 1.25], ZY = [1.1, 1.5, 2.17, 2.83, 3.5, 3.9];
function Zone({ rs, title, of, lo = 0, hi = 1, fmt = (v) => `${(v * 100).toFixed(0)}`, count = false }: { rs: HRow[]; title: string; of: (g: HRow[]) => number | null; lo?: number; hi?: number; fmt?: (v: number) => string; count?: boolean }) {
  const W = 150, H = 170, P = 8, sx = (x: number) => P + ((ZX[ZX.length - 1] - x) / (ZX[ZX.length - 1] - ZX[0])) * (W - 2 * P), sy = (y: number) => P + ((ZY[ZY.length - 1] - y) / (ZY[ZY.length - 1] - ZY[0])) * (H - 2 * P - 14);
  const loc = rs.filter(hasLoc);
  const cells: { x0: number; x1: number; y0: number; y1: number; v: number | null }[] = [];
  for (let i = 0; i < ZX.length - 1; i++) for (let j = 0; j < ZY.length - 1; j++) {
    const g = loc.filter((r) => r.x! >= ZX[i] && r.x! < ZX[i + 1] && r.z! >= ZY[j] && r.z! < ZY[j + 1]);
    cells.push({ x0: ZX[i], x1: ZX[i + 1], y0: ZY[j], y1: ZY[j + 1], v: of(g) });
  }
  const top = count ? Math.max(1, ...cells.map((c) => c.v ?? 0)) : hi;
  const col = (v: number) => { const t = Math.max(0, Math.min(1, (v - lo) / ((count ? top : hi) - lo))); return t >= 0.5 ? `rgba(229,83,75,${((t - 0.5) * 1.6).toFixed(2)})` : `rgba(66,133,244,${((0.5 - t) * 1.6).toFixed(2)})`; };
  return (
    <figure className="hs-zone"><figcaption>{title}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`}>
        {cells.map((c, k) => { const x = sx(c.x1), y = sy(c.y1), w = sx(c.x0) - x, h = sy(c.y0) - y; return <g key={k}><rect x={x} y={y} width={w} height={h} fill={c.v == null ? "transparent" : col(c.v)} stroke="rgba(238,242,248,0.08)" />{c.v != null && <text x={x + w / 2} y={y + h / 2 + 4} textAnchor="middle" className="hs-zt">{fmt(c.v)}</text>}</g>; })}
        <rect x={sx(ZONE.halfWidth)} y={sy(ZONE.top)} width={sx(-ZONE.halfWidth) - sx(ZONE.halfWidth)} height={sy(ZONE.bottom) - sy(ZONE.top)} fill="none" stroke="#eef2f8" strokeWidth={1.4} />
        <path d={`M${sx(0.71)},${H - 12} L${sx(-0.71)},${H - 12} L${sx(-0.71)},${H - 9} L${sx(0)},${H - 5} L${sx(0.71)},${H - 9} Z`} fill="none" stroke="rgba(238,242,248,0.6)" />
      </svg>
    </figure>
  );
}

function Spray({ rs }: { rs: HRow[] }) {
  const b = rs.filter((r) => isInPlay(r) && r.dir != null && r.dist != null && r.dist > 0);
  const W = 300, H = 270, cx = W / 2, cy = H - 14, k = (H - 30) / 400;
  const pt = (dir: number, dist: number) => [cx + Math.sin((dir * Math.PI) / 180) * dist * k, cy - Math.cos((dir * Math.PI) / 180) * dist * k];
  const arc = (r: number) => { const [x0, y0] = pt(-45, r), [x1, y1] = pt(45, r); return `M${x0},${y0} A${r * k},${r * k} 0 0 1 ${x1},${y1}`; };
  const col = (ev?: number) => (ev == null ? "#8798b4" : ev >= 95 ? "#e5534b" : ev >= 85 ? "#eaaa00" : "#5b8def");
  const [fl, fr] = [pt(-45, 330), pt(45, 330)];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="hs-spray">
      <path d={`M${cx},${cy} L${fl[0]},${fl[1]}`} stroke="rgba(238,242,248,0.35)" /><path d={`M${cx},${cy} L${fr[0]},${fr[1]}`} stroke="rgba(238,242,248,0.35)" />
      <path d={arc(330)} fill="none" stroke="rgba(238,242,248,0.35)" /><path d={arc(130)} fill="none" stroke="rgba(238,242,248,0.15)" />
      {b.map((r) => { const [x, y] = pt(r.dir!, Math.min(r.dist!, 420)); return <circle key={r.u} cx={x} cy={y} r={3.2} fill={col(r.ev)} opacity={0.85}><title>{`${md(r.d)} · ${r.ht ?? ""} · ${r.ev?.toFixed(0) ?? "?"} mph · ${r.dist?.toFixed(0)} ft`}</title></circle>; })}
      <g className="hs-sk"><circle cx={14} cy={14} r={4} fill="#e5534b" /><text x={22} y={18}>95+ mph</text><circle cx={84} cy={14} r={4} fill="#eaaa00" /><text x={92} y={18}>85–95</text><circle cx={144} cy={14} r={4} fill="#5b8def" /><text x={152} y={18}>under 85</text></g>
      {!b.length && <text x={cx} y={H / 2} textAnchor="middle" className="hs-sk">No balls in play</text>}
    </svg>
  );
}

function LineupView({ lineup, roster, onMove, teamName }: { lineup: string[]; roster: { b: string; rs: HRow[]; l: Line; side: string }[]; onMove: (i: number, d: -1 | 1) => void; teamName: string }) {
  const hs = lineup.map((b) => roster.find((h) => h.b === b)).filter((h): h is NonNullable<typeof h> => !!h);
  if (!hs.length) return <section className="card"><p className="hint">Add hitters with + in the roster to build a lineup (up to 9).</p></section>;
  const worst = (h: (typeof hs)[number]) => {
    const g = (["Hard", "Breaking", "Offspeed"] as const).map((x) => ({ x, l: line(h.rs.filter((r) => r.ty && GROUP[r.ty] === x)) })).filter((y) => y.l.pitches >= 30 && y.l.whiff != null);
    return g.sort((a, b) => (b.l.whiff ?? 0) - (a.l.whiff ?? 0))[0]?.x ?? "—";
  };
  return (
    <section className="card hs-lineup">
      <div className="hs-head"><h3>{teamName} lineup</h3><button type="button" className="ghost" onClick={() => window.print()}>Print</button></div>
      <table className="ars-table hs-t">
        <thead><tr><th>#</th><th>Hitter</th><th>B</th><th>PA</th><th>AVG/OBP/SLG</th><th>K%</th><th>BB%</th><th>Chase%</th><th>Whiff%</th><th>Avg EV</th><th>Hard-hit%</th><th>GB%</th><th>Pull% air</th><th title="Pitch group he whiffs on most (30+ seen)">Most whiffs</th><th /></tr></thead>
        <tbody>
          {hs.map((h, i) => (
            <tr key={h.b}>
              <td>{i + 1}</td><th scope="row">{h.b}</th><td>{h.side}</td><td>{h.l.pa}</td><td>{r3(h.l.avg)}/{r3(h.l.obp)}/{r3(h.l.slg)}</td><td>{pc(h.l.kPct)}</td><td>{pc(h.l.bbPct)}</td>
              <td>{pc(h.l.chase)}</td><td>{pc(h.l.whiff)}</td><td>{n1(h.l.ev)}</td><td>{pc(h.l.hard)}</td><td>{pc(h.l.gb)}</td><td>{pc(h.l.pullAir)}</td><td>{worst(h)}</td>
              <td className="hs-mv"><button type="button" className="ghost" onClick={() => onMove(i, -1)}>▲</button><button type="button" className="ghost" onClick={() => onMove(i, 1)}>▼</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="hs-print-zones">{hs.map((h) => <div key={h.b}><b>{h.b}</b><Zone rs={h.rs} title="Whiff%" of={(g) => { const s = g.filter(isSwing); return s.length >= 4 ? s.filter(isWhiff).length / s.length : null; }} /></div>)}</div>
    </section>
  );
}

