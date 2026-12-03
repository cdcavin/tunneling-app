import { describe, expect, it } from "vitest";
import { flagsAt, shapeRead } from "./monitor";
import type { Outing } from "./trends";

const mk = (vals: { velo: number; spin?: number; ivb?: number; hb?: number }[]): Outing[] => vals.map((v, i) => ({
  game: `g${i}`, date: `2026-03-${String(i + 1).padStart(2, "0")}`, opp: "X", n: 20, rest: null, roll7: 0, roll28: 0, pen: false,
  byType: { Fastball: { n: 20, velo: v.velo, ivb: v.ivb ?? 16, hb: v.hb ?? 9, spin: v.spin ?? 2300, relH: 5.7, relS: 1.5, ext: 6.2 } },
  strike: null, whiff: null, chase: null, hard: null,
}));
const wob = (i: number) => [0.2, -0.3, 0.1, -0.1, 0.3, -0.2, 0, 0.15, -0.15, 0.25][i % 10];

describe("monitor", () => {
  it("flags a one-outing velo drop as watch", () => {
    const o = mk([...Array.from({ length: 10 }, (_, i) => ({ velo: 91 + wob(i) })), { velo: 89 }]);
    const f = flagsAt(o, 10, ["Fastball"], 10).find((x) => x.metric === "velo");
    expect(f?.kind).toBe("jump");
    expect(f?.level).toBe("watch");
  });
  it("finds a level shift and its date", () => {
    const o = mk([...Array.from({ length: 6 }, (_, i) => ({ velo: 91, spin: 2300 + 10 * wob(i) * 10 })), ...Array.from({ length: 6 }, (_, i) => ({ velo: 91, spin: 2400 + 10 * wob(i + 3) * 10 }))]);
    const f = flagsAt(o, 11, ["Fastball"], 10).find((x) => x.metric === "spin");
    expect(f?.kind).toBe("shift");
    expect(f?.date).toBe("2026-03-07");
  });
  it("stays quiet on normal outings", () => {
    const o = mk(Array.from({ length: 12 }, (_, i) => ({ velo: 91 + wob(i), spin: 2300 + 20 * wob(i + 1), ivb: 16 + wob(i + 2), hb: 9 + wob(i + 4) })));
    expect(flagsAt(o, 11, ["Fastball"], 10)).toHaveLength(0);
    expect(shapeRead(o, 11, "Fastball", 10)?.unusual).toBe(false);
  });
});
