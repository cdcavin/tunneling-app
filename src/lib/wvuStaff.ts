import { readJson } from "./json";
import type { Pitcher, PitcherSummary } from "./types";

/** Every WVU pitcher's full file, loaded once and shared (Leaderboard, Fatigue staff comparison). */
let cache: Promise<Pitcher[]> | null = null;
export function loadWvu(list: PitcherSummary[]) {
  if (!cache) cache = Promise.all(list.map((p) =>
    fetch(`${import.meta.env.BASE_URL}data/pitcher/${encodeURIComponent(p.id)}.json`).then((r) => (r.ok ? readJson<Pitcher>(r) : null)).catch(() => null),
  )).then((xs) => xs.filter((x): x is Pitcher => !!x));
  return cache;
}

import { freshScores, gameOutings, type DriftKind } from "./fatigue";
/** Every WVU pitcher's fresh-stretch scores (pitches 1–30 of each game outing), by pitcher id, cached per kind and reference. */
const fresh = new Map<string, Promise<Map<string, number[]>>>();
export function staffFresh(list: PitcherSummary[], kind: DriftKind, ref: "usual" | "today") {
  const k = `${kind}|${ref}`;
  if (!fresh.has(k)) fresh.set(k, loadWvu(list).then((all) => new Map(all.map((p) => [p.id, freshScores(gameOutings(p.pitches), kind, ref).flat()]))));
  return fresh.get(k)!;
}
