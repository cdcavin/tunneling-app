import { PLATE_X, posAtTime, timeAtDist, type Coeffs, type Point } from "./physics";
import { ZONE } from "./grid";

/** Ball radius, ft: a 2.9 in diameter ball (rulebook circumference 9–9.25 in → 2.86–2.94 in across). */
export const BALL_R = 1.45 / 12;
const PH = 8.5 / 12;
const STEP = 0.00002;   // 0.02 ms

/** Home plate from above, in (side, ft from the back tip): front edge, straight sides, then the point. */
export const PLATE: [number, number][] = [[-PH, PLATE_X], [PH, PLATE_X], [PH, PH], [0, 0], [-PH, PH]];
const EDGE: Face[] = ["front", "3B side", "3B back edge", "1B back edge", "1B side"];

export type Face = "front" | "back" | "top" | "bottom" | "1B side" | "3B side" | "1B back edge" | "3B back edge";

function insidePlate(s: number, d: number): boolean {
  let inside = false;
  for (let i = 0, j = PLATE.length - 1; i < PLATE.length; j = i++) {
    const [xi, zi] = PLATE[i], [xj, zj] = PLATE[j];
    if ((zi > d) !== (zj > d) && s < ((xj - xi) * (d - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Distance from a point (above view) to the plate outline, and which edge is nearest. 0 when over the plate. */
function planGap(s: number, d: number): { gap: number; edge: Face } {
  let best = Infinity, edge: Face = "front";
  for (let i = 0; i < PLATE.length; i++) {
    const [x1, z1] = PLATE[i], [x2, z2] = PLATE[(i + 1) % PLATE.length];
    const dx = x2 - x1, dz = z2 - z1, t = Math.max(0, Math.min(1, ((s - x1) * dx + (d - z1) * dz) / (dx * dx + dz * dz)));
    const g = Math.hypot(s - (x1 + t * dx), d - (z1 + t * dz));
    if (g < best) { best = g; edge = EDGE[i]; }
  }
  return { gap: insidePlate(s, d) ? 0 : best, edge };
}

/**
 * Rulebook test: is any part of the ball inside the strike zone? The zone is the space over the 5-sided plate between the
 * bottom and top of the zone. The ball (a sphere of radius BALL_R) touches it when the distance from the ball's center
 * to that 3D shape is at most the radius.
 */
export function ballInZone(p: Point): { ok: boolean; why: Face } {
  const pl = planGap(p.side, p.dist);
  const v = p.height > ZONE.top ? p.height - ZONE.top : p.height < ZONE.bottom ? ZONE.bottom - p.height : 0;
  const ok = Math.hypot(pl.gap, v) <= BALL_R;
  const why: Face = v > pl.gap ? (p.height > ZONE.top ? "top" : "bottom") : p.dist < 0 ? "back" : pl.gap > 0 ? pl.edge : "front";
  return { ok, why };
}

export interface ZonePass {
  inMs: number;                 // time any part of the ball is in the zone, ms (0 = never)
  enter: { t: number; face: Face; p: Point } | null;
  exit: { t: number; face: Face; p: Point } | null;
  closestIn: number;            // closest the ball's surface got to the zone, inches (negative = how deep inside)
  closest: { t: number; p: Point };
  tFront: number;               // s after release, ball center at the plate's front edge
  tBack: number;                // s after release, ball center over the back tip
  crossMs: number;              // ball center from the front edge to the back tip, ms
  plateMph: number;
  releaseMph: number;
  vaa: number; haa: number;     // degrees at the front edge
}

export function zonePass(c: Coeffs): ZonePass | null {
  const tFront = timeAtDist(c, PLATE_X), tBack = timeAtDist(c, 0);
  const t0 = timeAtDist(c, PLATE_X + BALL_R + 0.1), t1 = timeAtDist(c, -BALL_R - 0.1);
  if (tFront == null || tBack == null || t0 == null || t1 == null) return null;
  let n = 0, prev = ballInZone(posAtTime(c, t0)), closest = Infinity, cT = t0;
  let enter: ZonePass["enter"] = null, exit: ZonePass["exit"] = null;
  for (let t = t0 + STEP; t <= t1; t += STEP) {
    const p = posAtTime(c, t), s = ballInZone(p);
    const pl = planGap(p.side, p.dist).gap, v = p.height > ZONE.top ? p.height - ZONE.top : p.height < ZONE.bottom ? ZONE.bottom - p.height : 0;
    const gap = Math.hypot(pl, v) - BALL_R;
    if (gap < closest) { closest = gap; cT = t; }
    if (s.ok) n++;
    if (s.ok && !prev.ok && !enter) enter = { t, face: prev.why, p };
    if (!s.ok && prev.ok) exit = { t, face: s.why, p };
    prev = s;
  }
  const vel = (t: number) => ({ x: c.Xc1 + 2 * c.Xc2 * t, y: c.Yc1 + 2 * c.Yc2 * t, z: c.Zc1 + 2 * c.Zc2 * t });
  const v = vel(tFront), v0 = vel(0);
  const mph = (u: { x: number; y: number; z: number }) => Math.hypot(u.x, u.y, u.z) * 3600 / 5280;
  const deg = (r: number) => (r * 180) / Math.PI;
  return {
    inMs: n * STEP * 1000, enter, exit, closestIn: closest * 12, closest: { t: cT, p: posAtTime(c, cT) }, tFront, tBack, crossMs: (tBack - tFront) * 1000,
    plateMph: mph(v), releaseMph: mph(v0), vaa: deg(Math.atan2(v.y, -v.x)), haa: deg(Math.atan2(-v.z, -v.x)),
  };
}
