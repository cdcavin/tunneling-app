import { useEffect, useState } from "react";
import { ZONE } from "./grid";

/** One pitch a hitter saw (pipeline/hitters.py). Short keys keep the team files small. */
export interface HRow {
  u: string; d: string; g?: string; t: string; b: string; bi?: string; bs?: "L" | "R" | "S"; pt?: "L" | "R"; pk?: string;
  ty?: string; v?: number; ivb?: number; hb?: number; sp?: number; x?: number; z?: number; vaa?: number; haa?: number;
  c?: string; pc?: string; r?: string; inn?: number; pa?: number; pn?: number;
  ev?: number; la?: number; dir?: number; dist?: number; ht?: string; cx?: number; cy?: number; cz?: number;
  bat?: { spd?: number; vaa?: number; haa?: number; path?: { t: number[]; bar: number[][]; grip: number[][] } };
}
export interface TeamMeta { n: number; hitters: number; bat: number; first: string; last: string }

/** WVU's 2027 opponents (wvusports.com, Aug 2026), with each team's Trackman code (checked against every 2025–26 game file). */
export const SCHEDULE: { name: string; code: string; when: string }[] = [
  { name: "College of Charleston", code: "COL_CHA", when: "Feb 19–21 · away" },
  { name: "St. John's", code: "STJ_RED", when: "Feb 25 & 27 · Orlando" },
  { name: "Indiana State", code: "IND_SYC", when: "Feb 26 · Orlando" },
  { name: "Michigan", code: "MIC_WOL", when: "Feb 28 · Orlando" },
  { name: "Ohio", code: "OHI_BOB", when: "Mar 2 · home" },
  { name: "Coastal Carolina", code: "COA_CHA", when: "Mar 5–7 · away" },
  { name: "USC Upstate", code: "USC_UPS", when: "Mar 9–10 · away" },
  { name: "Kennesaw State", code: "KEN_OWL", when: "Mar 12–14 · home" },
  { name: "Maryland", code: "MAR_TER", when: "Mar 16 · away" },
  { name: "Houston", code: "HOU_COU", when: "Mar 19–21 · away" },
  { name: "Kansas", code: "KAN_JAY", when: "Mar 25–27 · home" },
  { name: "Penn State", code: "PEN_NIT", when: "Mar 30 home · Apr 13 away" },
  { name: "UCF", code: "UCF_KNI", when: "Apr 2–4 · away" },
  { name: "Marshall", code: "MAR_THU", when: "Apr 7 away · Apr 28 home · May 4 Charleston" },
  { name: "Arizona State", code: "ARI_SUN", when: "Apr 9–11 · home" },
  { name: "Baylor", code: "BAY_BEA", when: "Apr 16–18 · home" },
  { name: "Pitt", code: "PIT_PAN", when: "Apr 20 · away" },
  { name: "BYU", code: "BYU_COU", when: "Apr 22–24 · away" },
  { name: "Cincinnati", code: "CIN_BEA", when: "Apr 30–May 2 · home" },
  { name: "Arizona", code: "ARI_WIL", when: "May 7–9 · away" },
  { name: "Oklahoma State", code: "OKL_COW", when: "May 14–16 · home" },
  { name: "TCU", code: "TCU_HFG", when: "May 20–22 · away" },
  { name: "Virginia", code: "VIR_CAV", when: "Hagerstown, MD · date TBA" },
];
export interface TeamInfo { g: number; conf: string; park: string | null }
let teamsP: Promise<Record<string, TeamInfo>> | null = null;
export function useTeamInfo() {
  const [t, setT] = useState<Record<string, TeamInfo>>({});
  useEffect(() => {
    teamsP ??= fetch("/data/teams_d1.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
    let alive = true; teamsP.then((x) => alive && setT(x)); return () => { alive = false; };
  }, []);
  return t;
}

const cache = new Map<string, Promise<HRow[]>>();
export function useTeam(code: string | null) {
  const [rows, setRows] = useState<HRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setRows(null); setErr(null);
    if (!code) return;
    if (!cache.has(code)) cache.set(code, fetch(`/data/hitters/${encodeURIComponent(code)}.json`).then(async (r) => {
      if (!r.ok) throw new Error(r.status === 404 ? "No hitter file for this team yet" : `HTTP ${r.status}`);
      return ((await r.json()) as { rows: HRow[] }).rows ?? [];
    }));
    let alive = true;
    cache.get(code)!.then((d) => alive && setRows(d)).catch((e: Error) => { cache.delete(code); if (alive) setErr(e.message); });
    return () => { alive = false; };
  }, [code]);
  return { rows, err };
}
let idxP: Promise<Record<string, TeamMeta>> | null = null;
export function useTeamIndex() {
  const [t, setT] = useState<Record<string, TeamMeta> | null>(null);
  useEffect(() => {
    idxP ??= fetch("/data/hitters/index.json").then((r) => (r.ok ? r.json() : { teams: {} })).then((j) => j.teams ?? {}).catch(() => ({}));
    let alive = true; idxP.then((x) => alive && setT(x)); return () => { alive = false; };
  }, []);
  return t;
}

const norm = (c?: string) => (c ?? "").toLowerCase().replace(/\s+/g, "");
export const isSwing = (r: HRow) => { const c = norm(r.pc); return c === "strikeswinging" || c === "inplay" || c.startsWith("foulball") || c === "foul"; };
export const isWhiff = (r: HRow) => norm(r.pc) === "strikeswinging";
export const isInPlay = (r: HRow) => norm(r.pc) === "inplay";
export const inZone = (r: HRow) => r.x != null && r.z != null && Math.abs(r.x) <= ZONE.halfWidth && r.z >= ZONE.bottom && r.z <= ZONE.top;
export const hasLoc = (r: HRow) => r.x != null && r.z != null;
export const GROUP: Record<string, "Hard" | "Breaking" | "Offspeed"> = { Fastball: "Hard", Sinker: "Hard", Cutter: "Hard", Slider: "Breaking", Sweeper: "Breaking", Curveball: "Breaking", Changeup: "Offspeed", Splitter: "Offspeed", Knuckleball: "Offspeed" };
const TB: Record<string, number> = { Single: 1, Double: 2, Triple: 3, HomeRun: 4 };

const div = (a: number, b: number) => (b ? a / b : null);
export interface Line {
  pitches: number; pa: number; ab: number; h: number; tb: number; k: number; bb: number; hbp: number;
  swing: number | null; chase: number | null; zswing: number | null; whiff: number | null; zcontact: number | null; firstSwing: number | null;
  ev: number | null; ev90: number | null; hard: number | null; sweet: number | null; la: number | null; bip: number;
  avg: number | null; obp: number | null; slg: number | null; kPct: number | null; bbPct: number | null;
  gb: number | null; ld: number | null; fb: number | null; pullAir: number | null;
}
/** Everything a hitter card shows, from a set of pitches. Zone = 17 in wide, 1.5–3.5 ft (same as the rest of the app). */
export function line(rs: HRow[]): Line {
  let sw = 0, wh = 0, oz = 0, ch = 0, iz = 0, zsw = 0, zwh = 0, pa = 0, ab = 0, h = 0, tb = 0, k = 0, bb = 0, hbp = 0, fp = 0, fps = 0;
  const evs: number[] = [], las: number[] = []; let gb = 0, ld = 0, fbn = 0, typed = 0, air = 0, pull = 0;
  for (const r of rs) {
    const s = isSwing(r), w = isWhiff(r);
    if (s) sw++; if (w) wh++;
    if (hasLoc(r)) { if (inZone(r)) { iz++; if (s) { zsw++; if (w) zwh++; } } else { oz++; if (s) ch++; } }
    if (r.c === "0-0") { fp++; if (s) fps++; }
    if (isInPlay(r)) {
      if (r.ev != null) evs.push(r.ev);
      if (r.la != null) las.push(r.la);
      const ht = norm(r.ht);
      if (ht) { typed++; if (ht.includes("ground")) gb++; else if (ht.includes("line")) ld++; else if (ht.includes("fly") || ht.includes("popup")) fbn++; }
      if (r.la != null && r.la >= 10 && r.dir != null && (r.bs === "L" || r.bs === "R")) { air++; if ((r.bs === "R" && r.dir < -15) || (r.bs === "L" && r.dir > 15)) pull++; }
    }
    if (r.r && r.r !== "IBB") {
      pa++;
      if (r.r === "BB") bb++; else if (r.r === "HBP") hbp++;
      else { ab++; if (r.r === "K") k++; if (r.r in TB) { h++; tb += TB[r.r]; } }
    }
  }
  const s = [...evs].sort((a, b) => a - b);
  return {
    pitches: rs.length, pa, ab, h, tb, k, bb, hbp, bip: evs.length,
    swing: div(sw, rs.length), chase: div(ch, oz), zswing: div(zsw, iz), whiff: div(wh, sw), zcontact: zsw ? 1 - zwh / zsw : null, firstSwing: div(fps, fp),
    ev: evs.length ? evs.reduce((a, b) => a + b, 0) / evs.length : null, ev90: s.length >= 5 ? s[Math.floor(0.9 * (s.length - 1))] : null,
    hard: div(evs.filter((e) => e >= 95).length, evs.length), sweet: div(las.filter((a) => a >= 8 && a <= 32).length, las.length),
    la: las.length ? las.reduce((a, b) => a + b, 0) / las.length : null,
    avg: div(h, ab), obp: div(h + bb + hbp, pa), slg: div(tb, ab), kPct: div(k, pa), bbPct: div(bb, pa),
    gb: div(gb, typed), ld: div(ld, typed), fb: div(fbn, typed), pullAir: div(pull, air),
  };
}

/** Today's roster from the school's athletics site (pipeline/rosters.py), each player matched to Trackman hitter rows. */
export interface RosterPlayer { name: string; pos?: string | null; bt?: string | null; cls?: string | null; transfer?: boolean; ambiguous?: string[];
  /** Profile bits from the roster card, when the page has them. */
  num?: string | null; ht?: string | null; wt?: string | null; home?: string | null; prev?: string | null; hs?: string | null; photo?: string | null;
  data?: { team: string; bi?: string; trackman: string; n: number; last: string } }
export interface Roster { team: string; url: string; season: string; players: RosterPlayer[] }
const rosterCache = new Map<string, Promise<Roster | null>>();
export function useRoster(code: string | null) {
  const [r, setR] = useState<Roster | null | undefined>(undefined);
  useEffect(() => {
    setR(undefined);
    if (!code) return;
    if (!rosterCache.has(code)) rosterCache.set(code, fetch(`/data/rosters/${encodeURIComponent(code)}.json`).then((x) => (x.ok ? x.json() : null)).catch(() => null));
    let alive = true; rosterCache.get(code)!.then((x) => alive && setR(x && x.players?.length ? x : null)); return () => { alive = false; };
  }, [code]);
  return r;
}
/** Rows from several team files at once (a roster's transfers bring their old team's data). */
export function useTeams(codes: string[]) {
  const [rows, setRows] = useState<Record<string, HRow[]>>({});
  const k = [...new Set(codes)].sort().join(",");
  useEffect(() => {
    let alive = true;
    const list = k ? k.split(",") : [];
    Promise.all(list.map((c) => {
      if (!cache.has(c)) cache.set(c, fetch(`/data/hitters/${encodeURIComponent(c)}.json`).then(async (r) => (r.ok ? (((await r.json()) as { rows: HRow[] }).rows ?? []) : [])));
      return cache.get(c)!.then((rs) => [c, rs] as const).catch(() => [c, [] as HRow[]] as const);
    })).then((xs) => alive && setRows(Object.fromEntries(xs)));
    return () => { alive = false; };
  }, [k]);
  return rows;
}


/** Name match key, as pipeline/rosters.py key(): letters only, suffixes dropped. */
export const nameKey = (n: string) => n.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, "").replace(/[^a-z]/g, "");
const lastKey = (n: string) => nameKey(n.trim().split(/\s+/).slice(1).join(" "));
/** This pitcher's card on his team's roster page: exact name first, then same last name and first initial (Jake / Jacob). */
export function useRosterPlayer(team: string | null | undefined, name: string | null | undefined): RosterPlayer | null {
  const r = useRoster(team ?? null);
  if (!r || !name) return null;
  const k = nameKey(name);
  const exact = r.players.find((p) => nameKey(p.name) === k);
  if (exact) return exact;
  const l = lastKey(name), f = nameKey(name)[0];
  const near = r.players.filter((p) => lastKey(p.name) === l && nameKey(p.name)[0] === f);
  return near.length === 1 ? near[0] : null;
}

export interface OfficialLine { name: string; g: number | null; ab: number | null; h: number | null; hr: number | null; bb: number | null; so: number | null }
type Official = Record<string, Record<string, Record<string, OfficialLine>>>;
let offP: Promise<Official> | null = null;
/** Official season hitting lines from each school's stats page (hitters/official.json): team → season → name key → line. */
export function useOfficial() {
  const [o, setO] = useState<Official | null>(null);
  useEffect(() => {
    offP ??= fetch("/data/hitters/official.json").then((r) => (r.ok ? r.json() : {})).then((j: Record<string, unknown>) => (j && !("rows" in j) ? (j as Official) : {})).catch(() => ({}));
    let alive = true; offP.then((x) => alive && setO(x)); return () => { alive = false; };
  }, []);
  return o;
}
export function officialLine(o: Official | null, team: string, season: string, name: string): OfficialLine | null {
  const t = o?.[team]?.[season]; if (!t) return null;
  const k = nameKey(name); if (t[k]) return t[k];
  const parts = name.trim().split(/\s+/), l = nameKey(parts.slice(1).join(" ")), f = nameKey(parts[0] ?? "")[0];
  const near = Object.values(t).filter((p) => { const q = p.name.trim().split(/\s+/); return nameKey(q.slice(1).join(" ")) === l && nameKey(q[0] ?? "")[0] === f; });
  return near.length === 1 ? near[0] : null;
}
/** Fall ball, scrimmages and private sessions: not in official stats. */
export const isScrimRow = (r: HRow) => /private/i.test(r.g ?? "") || Number(r.d.slice(5, 7)) >= 8;
export const parkOfGame = (g?: string) => (g ?? "").replace(/^\d{8}-/, "").replace(/-\d+$/, "").replace(/-Private$/i, "");
