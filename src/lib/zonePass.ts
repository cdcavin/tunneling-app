import { PLATE_X, posAtTime, timeAtDist, type Coeffs, type Point } from "./physics";
import { ZONE } from "./grid";

/** Ball radius, ft (official: 9–9.25 in around). A ball counts as in the zone when any part of it is over the plate inside the zone's heights. */
export const BALL_R = 1.45 / 12;
const PLATE_HALF = 8.5 / 12;
const STEP = 0.00005;   // 0.05 ms

/** Half-width of the plate at this depth (ft from the back tip): straight sides for the front 8.5 in, then the 45° point. */
export const plateHalf = (d: number) => (d >= PLATE_HALF ? PLATE_HALF : Math.max(0, d));

export type Face = "front" | "back" | "top" | "bottom" | "1B side" | "3B side" | "1B back edge" | "3B back edge";

/**
 * The 3D strike zone: the space above the 5-sided plate, from the bottom to the top of the zone.
 * A pitch is "in" when the ball (not just its center) is over the plate and its center is between the zone's heights,
 * the same heights the zone % uses.
 */
function check(p: Point): { ok: boolean; why: Face | null } {
  if (p.dist > PLATE_X + BALL_R) return { ok: false, why: "front" };
  if (p.dist < 0) return { ok: false, why: "back" };
  if (p.height > ZONE.top) return { ok: false, why: "top" };
  if (p.height < ZONE.bottom) return { ok: false, why: "bottom" };
  const half = plateHalf(Math.min(p.dist, PLATE_X)) + BALL_R;
  if (Math.abs(p.side) > half) {
    const back = p.dist < PLATE_HALF;
    return { ok: false, why: p.side > 0 ? (back ? "3B back edge" : "3B side") : (back ? "1B back edge" : "1B side") };
  }
  return { ok: true, why: null };
}

export interface ZonePass {
  inMs: number;                 // time the ball spends in the 3D zone, ms (0 = never in it)
  enter: { t: number; face: Face; p: Point } | null;
  exit: { t: number; face: Face; p: Point } | null;
  tFront: number;               // s after release, ball center at the plate's front edge
  tBack: number;                // s after release, ball center over the back tip
  crossMs: number;              // time to cross the plate front edge → back tip, ms
  plateMph: number;             // speed at the front edge
  releaseMph: number;
  vaa: number; haa: number;     // degrees at the front edge
}

export function zonePass(c: Coeffs): ZonePass | null {
  const tFront = timeAtDist(c, PLATE_X), tBack = timeAtDist(c, 0), t0 = timeAtDist(c, PLATE_X + BALL_R + 0.05);
  if (tFront == null || tBack == null || t0 == null) return null;
  let inside = 0, prev = check(posAtTime(c, t0));
  let enter: ZonePass["enter"] = null, exit: ZonePass["exit"] = null;
  for (let t = t0 + STEP; t <= tBack + STEP; t += STEP) {
    const p = posAtTime(c, t), s = check(p);
    if (s.ok) inside++;
    if (s.ok && !prev.ok && !enter) enter = { t, face: prev.why!, p };
    if (!s.ok && prev.ok) exit = { t, face: s.why!, p };
    prev = s;
  }
  if (enter && !exit) { const p = posAtTime(c, tBack); exit = { t: tBack, face: "back", p }; }
  const vel = (t: number) => ({ x: c.Xc1 + 2 * c.Xc2 * t, y: c.Yc1 + 2 * c.Yc2 * t, z: c.Zc1 + 2 * c.Zc2 * t });
  const v = vel(tFront), v0 = vel(0);
  const mph = (u: { x: number; y: number; z: number }) => Math.hypot(u.x, u.y, u.z) * 3600 / 5280;
  const deg = (r: number) => (r * 180) / Math.PI;
  return {
    inMs: inside * STEP * 1000, enter, exit, tFront, tBack, crossMs: (tBack - tFront) * 1000,
    plateMph: mph(v), releaseMph: mph(v0),
    vaa: deg(Math.atan2(v.y, -v.x)), haa: deg(Math.atan2(-v.z, -v.x)),
  };
}
