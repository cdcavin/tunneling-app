/**
 * Fence distances (ft) and wall heights (ft) for the 2027 schedule parks and every Big 12 park, plus which way the
 * field faces (compass bearing from home plate to dead center, degrees clockwise from north).
 *
 * Distances: the park's Wikipedia infobox or school facility page (Dec 2026). Where only the lines and center are
 * published, the gaps are drawn on a smooth curve between them and marked `gapsEst`. Wall heights are rarely
 * published: where none is, the drawing uses 10 ft and says so. Bearing: read off Esri satellite images
 * (pipeline/park_tiles.py) from home plate through the mound and checked against the bisector of the foul lines,
 * Dec 2026; about ±5°. Jack Cook (pre-turf image), Utah (construction image) and TCU are ±10°.
 */
export interface Dims {
  lf: number; lcf: number | null; cf: number; rcf: number | null; rf: number;
  walls: { lf: number; cf: number; rf: number; note?: string } | null;
  bearing: number | null;
  src: string; note?: string; unknown?: boolean;
  /** Where the gap distances (LCF/RCF) come from: the school/official listing, measured off a satellite image, or drawn on a curve. */
  gaps?: "official" | "satellite" | "estimated";
  /** Fence distance every 5° from the left-field line (−45°) to the right-field line (+45°), measured off a satellite image
   * (outfield grass edge plus the park's own warning-track offset, anchored to the published lines and center). */
  profile?: number[];
  /** Trackman distance a fly ball needs to be a home run, every 5° like `profile` (null = not enough home runs there),
   * fitted to every tracked fly ball at the park so the count of balls past the line matches the real home run count. */
  hrCut?: (number | null)[];
  hrCutNote?: string;
}

export const DIMS: Record<string, Dims> = {
  westvirginia: { lf: 325, lcf: 375, cf: 400, rcf: 375, rf: 325, walls: { lf: 8, cf: 8, rf: 8, note: "16 ft along the stretch in front of the ticket office in left, taller again at the left-field pole" }, bearing: 135, src: "wvusports.com; walls: baseballparks.com", gaps: "official",
    profile: [325, 321, 331, 339, 350, 364, 381, 388, 395, 403, 399, 399, 393, 385, 367, 351, 337, 327, 324],
    hrCut: [null, 340, 343, 348, 355, 366, 378, 392, 404, 410, 410, 405, 391, 372, 356, 345, 342, null, null],
    hrCutNote: "home run line fitted to 2,951 tracked fly balls at Kendrick (189 home runs, 2025-26); fitted on one season and tested on the other it counted 103 of 106 and 83 of 83 home runs and called 96-98% of fly balls right" },
  cofc: { lf: 300, lcf: 375, cf: 400, rcf: 375, rf: 330, walls: null, bearing: 33, src: "Wikipedia", gaps: "official" },
  espnwws: { lf: 335, lcf: 385, cf: 400, rcf: 385, rf: 335, walls: null, bearing: 150, src: "Wikipedia", gaps: "official" },
  coastal: { lf: 340, lcf: 385, cf: 400, rcf: 370, rf: 325, walls: null, bearing: 130, src: "satellite image (no published dimensions)", gaps: "satellite", note: "Springs Brooks Stadium has no published dimensions; all five are measured off a satellite image, about ±15 ft" },
  uscupstate: { lf: 325, lcf: 383, cf: 402, rcf: 383, rf: 325, walls: null, bearing: 16, src: "Wikipedia", gaps: "official" },
  maryland: { lf: 320, lcf: null, cf: 417, rcf: null, rf: 325, walls: null, bearing: 16, src: "Wikipedia", note: "2027: center field moves back to 417 ft and the right-field fence is pushed back (new distance not announced, so 325 is still drawn); left-center and right-center not announced", gaps: "estimated" },
  uofhouston: { lf: 330, lcf: 366, cf: 400, rcf: 370, rf: 330, walls: null, bearing: 72, src: "Wikipedia", gaps: "satellite", profile: [331, 339, 343, 349, 360, 372, 386, 401, 400, 399, 399, 403, 391, 376, 365, 354, 343, 341, 330] },
  johneulianopark: { lf: 320, lcf: 360, cf: 390, rcf: 360, rf: 320, walls: null, bearing: 56, src: "Wikipedia", gaps: "official" },
  jackcookfield: { lf: 300, lcf: 375, cf: 400, rcf: 365, rf: 300, walls: null, bearing: 40, src: "Wikipedia", gaps: "official" },
  gomart: { lf: 330, lcf: null, cf: 400, rcf: null, rf: 320, walls: null, bearing: 98, src: "Wikipedia", gaps: "estimated" },
  charlescost: { lf: 300, lcf: 375, cf: 405, rcf: 375, rf: 300, walls: null, bearing: 5, src: "Wikipedia", gaps: "official" },
  brighamyoung: { lf: 347, lcf: 380, cf: 402, rcf: 383, rf: 343, walls: null, bearing: 110, src: "In the Ballparks", gaps: "satellite", profile: [348, 355, 366, 371, 376, 384, 388, 393, 398, 398, 398, 397, 392, 387, 379, 373, 365, 353, 345] },
  uarizona: { lf: 366, lcf: 410, cf: 392, rcf: 405, rf: 349, walls: null, bearing: 225, src: "Wikipedia", gaps: "official" },
  tcu: { lf: 330, lcf: 389, cf: 400, rcf: 382, rf: 330, walls: null, bearing: 140, src: "Wikipedia", gaps: "official" },
  lubranopark: { lf: 325, lcf: 410, cf: 399, rcf: 378, rf: 320, walls: { lf: 10, cf: 10, rf: 18.55, note: "only the right-field wall (18.55 ft) is published" }, bearing: 89, src: "Wikipedia", gaps: "official" },
  hagerstownballpark: { lf: 346, lcf: 387, cf: 400, rcf: 360, rf: 325, walls: { lf: 8, cf: 36, rf: 16 }, bearing: 67, src: "baseballparks.com", gaps: "official" },
  phoenixmunicipal: { lf: 345, lcf: 384, cf: 410, rcf: 388, rf: 345, walls: null, bearing: 59, src: "Wikipedia", gaps: "satellite", profile: [352, 352, 360, 369, 377, 390, 395, 401, 404, 406, 404, 400, 395, 389, 386, 373, 362, 355, 341] },
  baylor: { lf: 330, lcf: 372, cf: 400, rcf: 368, rf: 330, walls: null, bearing: 345, src: "Wikipedia", gaps: "satellite", profile: [332, 332, 344, 355, 367, 377, 383, 387, 394, 397, 392, 387, 382, 374, 363, 354, 342, 332, 332] },
  ucincinnati: { lf: 325, lcf: 370, cf: 400, rcf: 370, rf: 325, walls: null, bearing: 320, src: "Wikipedia", gaps: "official" },
  kansasuniversity: { lf: 330, lcf: 375, cf: 400, rcf: 375, rf: 330, walls: null, bearing: 135, src: "kuathletics.com", gaps: "official" },
  kansasstate: { lf: 340, lcf: 375, cf: 400, rcf: 375, rf: 325, walls: null, bearing: 46, src: "Wikipedia", gaps: "official" },
  okstate: { lf: 331, lcf: 373, cf: 402, rcf: 362, rf: 325, walls: null, bearing: 47, src: "Wikipedia", gaps: "satellite", profile: [332, 338, 344, 353, 365, 380, 387, 397, 401, 399, 400, 391, 383, 369, 355, 342, 334, 326, 326] },
  danlawfield: { lf: 330, lcf: null, cf: 404, rcf: null, rf: 330, walls: null, bearing: 134, src: "Wikipedia", gaps: "estimated" },
  utah: { lf: 340, lcf: null, cf: 400, rcf: null, rf: 340, walls: null, bearing: 134, src: "Wikipedia", gaps: "estimated" },
};
DIMS.monogaliacounty = DIMS.westvirginia;

export const DEFAULT_WALL = 10;
/** Fence distance at a spray angle (degrees, − = left field, 0 = dead center, + = right field), smooth through the published points. */
export function fenceAt(d: Dims, ang: number): number {
  const a = Math.max(-45, Math.min(45, ang));
  if (d.profile && d.profile.length === 19) {
    // measured shape, nudged so the lines and center land exactly on the published numbers
    const at = (x: number) => { const i = Math.min(17, Math.floor((x + 45) / 5)), t = (x + 45) / 5 - i; return d.profile![i] * (1 - t) + d.profile![i + 1] * t; };
    const cL = d.lf - at(-45), cC = d.cf - at(0), cR = d.rf - at(45);
    return at(a) + (a < 0 ? cC + (cL - cC) * (-a / 45) : cC + (cR - cC) * (a / 45));
  }
  const lcf = d.lcf ?? (d.lf + d.cf) / 2 + 0.17 * (d.cf - d.lf);
  const rcf = d.rcf ?? (d.rf + d.cf) / 2 + 0.17 * (d.cf - d.rf);
  const xs = [-45, -22.5, 0, 22.5, 45], ys = [d.lf, lcf, d.cf, rcf, d.rf];
  let i = 0; while (i < 3 && a > xs[i + 1]) i++;
  const t = (a - xs[i]) / (xs[i + 1] - xs[i]);
  // Catmull-Rom through the five points
  const p0 = ys[Math.max(0, i - 1)], p1 = ys[i], p2 = ys[i + 1], p3 = ys[Math.min(4, i + 2)];
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
}
/** Trackman distance needed for a home run at this spray angle: the park's fitted line when it has one, else fence + 1.2 × wall height. */
export function hrLine(d: Dims, ang: number): number {
  const a = Math.max(-45, Math.min(45, ang));
  if (d.hrCut) {
    const i = Math.min(17, Math.floor((a + 45) / 5)), t = (a + 45) / 5 - i, l = d.hrCut[i], r = d.hrCut[i + 1];
    if (l != null && r != null) return l * (1 - t) + r * t;
    if (l != null && t < 0.5) return l;
    if (r != null && t >= 0.5) return r;
  }
  return fenceAt(d, a) + 1.2 * wallAt(d, a).h;
}
export function wallAt(d: Dims, ang: number): { h: number; known: boolean } {
  if (!d.walls) return { h: DEFAULT_WALL, known: false };
  const w = d.walls, a = Math.max(-45, Math.min(45, ang));
  return { h: a < 0 ? w.cf + (w.lf - w.cf) * (-a / 45) : w.cf + (w.rf - w.cf) * (a / 45), known: true };
}
