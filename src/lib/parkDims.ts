/**
 * Fence distances (ft) and wall heights (ft) for the 2027 schedule parks and every Big 12 park, plus which way the
 * field faces (compass bearing from home plate to dead center, degrees clockwise from north).
 *
 * Distances: the park's Wikipedia infobox or school facility page (Dec 2026). Where only the lines and center are
 * published, the gaps are drawn on a smooth curve between them and marked `gapsEst`. Wall heights are rarely
 * published: where none is, the drawing uses 10 ft and says so. Bearing: OpenStreetMap field outlines
 * (pipeline/park_geo.py); null where the map didn't have a usable outline.
 */
export interface Dims {
  lf: number; lcf: number | null; cf: number; rcf: number | null; rf: number;
  walls: { lf: number; cf: number; rf: number; note?: string } | null;
  bearing: number | null;
  src: string; note?: string; unknown?: boolean;
}

export const DIMS: Record<string, Dims> = {
  westvirginia: { lf: 325, lcf: 375, cf: 400, rcf: 375, rf: 325, walls: { lf: 8, cf: 8, rf: 8, note: "16 ft along the stretch in front of the ticket office in left, taller again at the left-field pole" }, bearing: null, src: "wvusports.com; walls: baseballparks.com" },
  cofc: { lf: 300, lcf: 375, cf: 400, rcf: 375, rf: 330, walls: null, bearing: null, src: "Wikipedia" },
  espnwws: { lf: 335, lcf: 385, cf: 400, rcf: 385, rf: 335, walls: null, bearing: null, src: "Wikipedia" },
  coastal: { lf: 330, lcf: null, cf: 400, rcf: null, rf: 330, walls: null, bearing: null, src: "not published", unknown: true, note: "Springs Brooks Stadium's dimensions aren't published; drawn as a generic 330 / 400 / 330 park" },
  uscupstate: { lf: 325, lcf: 383, cf: 402, rcf: 383, rf: 325, walls: null, bearing: null, src: "Wikipedia" },
  maryland: { lf: 320, lcf: null, cf: 417, rcf: null, rf: 325, walls: null, bearing: null, src: "Wikipedia", note: "Center field moves back to 417 ft for 2027; new line distances not announced, so the 2026 lines are used" },
  uofhouston: { lf: 330, lcf: null, cf: 400, rcf: null, rf: 330, walls: null, bearing: null, src: "Wikipedia" },
  johneulianopark: { lf: 320, lcf: 360, cf: 390, rcf: 360, rf: 320, walls: null, bearing: null, src: "Wikipedia" },
  jackcookfield: { lf: 300, lcf: 375, cf: 400, rcf: 365, rf: 300, walls: null, bearing: null, src: "Wikipedia" },
  gomart: { lf: 330, lcf: null, cf: 400, rcf: null, rf: 320, walls: null, bearing: null, src: "Wikipedia" },
  charlescost: { lf: 300, lcf: 375, cf: 405, rcf: 375, rf: 300, walls: null, bearing: null, src: "Wikipedia" },
  brighamyoung: { lf: 347, lcf: null, cf: 402, rcf: null, rf: 343, walls: null, bearing: null, src: "In the Ballparks" },
  uarizona: { lf: 366, lcf: 410, cf: 392, rcf: 405, rf: 349, walls: null, bearing: null, src: "Wikipedia" },
  tcu: { lf: 330, lcf: 389, cf: 400, rcf: 382, rf: 330, walls: null, bearing: null, src: "Wikipedia" },
  lubranopark: { lf: 325, lcf: 410, cf: 399, rcf: 378, rf: 320, walls: { lf: 10, cf: 10, rf: 18.55, note: "only the right-field wall (18.55 ft) is published" }, bearing: null, src: "Wikipedia" },
  hagerstownballpark: { lf: 346, lcf: 387, cf: 400, rcf: 360, rf: 325, walls: { lf: 8, cf: 36, rf: 16 }, bearing: null, src: "baseballparks.com" },
  phoenixmunicipal: { lf: 345, lcf: null, cf: 410, rcf: null, rf: 345, walls: null, bearing: null, src: "Wikipedia" },
  baylor: { lf: 330, lcf: null, cf: 400, rcf: null, rf: 330, walls: null, bearing: null, src: "Wikipedia" },
  ucincinnati: { lf: 325, lcf: 370, cf: 400, rcf: 370, rf: 325, walls: null, bearing: null, src: "Wikipedia" },
  kansasuniversity: { lf: 330, lcf: null, cf: 400, rcf: null, rf: 330, walls: null, bearing: null, src: "Wikipedia" },
  kansasstate: { lf: 340, lcf: 375, cf: 400, rcf: 375, rf: 325, walls: null, bearing: null, src: "Wikipedia" },
  okstate: { lf: 331, lcf: null, cf: 402, rcf: null, rf: 325, walls: null, bearing: null, src: "Wikipedia" },
  danlawfield: { lf: 330, lcf: null, cf: 404, rcf: null, rf: 330, walls: null, bearing: null, src: "Wikipedia" },
  utah: { lf: 340, lcf: null, cf: 400, rcf: null, rf: 340, walls: null, bearing: null, src: "Wikipedia" },
};
DIMS.monogaliacounty = DIMS.westvirginia;

export const DEFAULT_WALL = 10;
/** Fence distance at a spray angle (degrees, − = left field, 0 = dead center, + = right field), smooth through the published points. */
export function fenceAt(d: Dims, ang: number): number {
  const a = Math.max(-45, Math.min(45, ang));
  const lcf = d.lcf ?? (d.lf + d.cf) / 2 + 0.17 * (d.cf - d.lf);
  const rcf = d.rcf ?? (d.rf + d.cf) / 2 + 0.17 * (d.cf - d.rf);
  const xs = [-45, -22.5, 0, 22.5, 45], ys = [d.lf, lcf, d.cf, rcf, d.rf];
  let i = 0; while (i < 3 && a > xs[i + 1]) i++;
  const t = (a - xs[i]) / (xs[i + 1] - xs[i]);
  // Catmull-Rom through the five points
  const p0 = ys[Math.max(0, i - 1)], p1 = ys[i], p2 = ys[i + 1], p3 = ys[Math.min(4, i + 2)];
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
}
export function wallAt(d: Dims, ang: number): { h: number; known: boolean } {
  if (!d.walls) return { h: DEFAULT_WALL, known: false };
  const w = d.walls, a = Math.max(-45, Math.min(45, ang));
  return { h: a < 0 ? w.cf + (w.lf - w.cf) * (-a / 45) : w.cf + (w.rf - w.cf) * (a / 45), known: true };
}
