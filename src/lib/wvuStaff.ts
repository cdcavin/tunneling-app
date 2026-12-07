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
