import { describe, expect, it } from "vitest";
import { chiZ, declineOnset, driftOuting, efficiency, paceOf } from "./fatigue";
import type { PitchRow } from "./types";

const noise = (i: number) => Math.sin(i * 12.9898) * 0.5;
function outing(g: number, n: number, velo: (i: number) => number): PitchRow[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `${g}-${i}`, date: `2026-03-${String(g + 1).padStart(2, "0")}`, game: `g${g}`, opponent: "X", season: "2026",
    utc: new Date(Date.UTC(2026, 2, g + 1, 18, 0, i * 20)).toISOString(), inning: 1 + Math.floor(i / 15), half: "Top", pa: 1 + Math.floor((i % 15) / 4), pitchNo: 1 + (i % 4),
    type: "Fastball", velo: velo(i), ivb: 16 + noise(i + g), hb: 9 + noise(i * 3 + g), spin: 2300 + 30 * noise(i * 7 + g), side: 0, height: 2.5,
    call: i % 4 === 3 ? "StrikeSwinging" : "BallCalled", result: i % 4 === 3 ? "K" : null,
    coeffs: { Xc0: 54.5, Xc1: -130, Xc2: 12, Yc0: 5.8 + 0.05 * noise(i), Yc1: -3, Yc2: -8, Zc0: -1.5 + 0.05 * noise(i + 1), Zc1: 3, Zc2: -4 },
  }) as unknown as PitchRow);
}

describe("fatigue", () => {
  it("chiZ is about 0 at the median and 1.96 near the 97.5th percentile", () => {
    expect(Math.abs(chiZ(4.35, 5))).toBeLessThan(0.1);
    expect(chiZ(12.83, 5)).toBeGreaterThan(1.85);
    expect(chiZ(12.83, 5)).toBeLessThan(2.05);
  });
  it("finds a velo drop and where it starts", () => {
    const d = declineOnset(outing(0, 80, (i) => (i < 50 ? 92 : 89.5) + noise(i)), "Fastball");
    expect(d?.at).toBeGreaterThanOrEqual(45);
    expect(d?.at).toBeLessThanOrEqual(56);
  });
  it("stays quiet with no drop", () => {
    expect(declineOnset(outing(0, 80, (i) => 92 + noise(i)), "Fastball")?.at).toBeNull();
  });
  it("delivery drift rises late when velo falls", () => {
    const all = Array.from({ length: 6 }, (_, g) => outing(g, 75, (i) => 92 + noise(i + g)));
    const today = outing(9, 75, (i) => (i < 45 ? 92 : 89) + noise(i));
    const d = driftOuting(today, [...all, today], "delivery", "usual");
    expect(d.bins[0].z).toBeLessThan(1.96);
    expect(d.bins[d.bins.length - 1].z).toBeGreaterThan(1.96);
    expect(d.onset).not.toBeNull();
  });
  it("pace skips the first pitch of each PA; efficiency counts Ks", () => {
    const o = outing(0, 16, () => 92);
    const p = paceOf(o);
    expect(p.every((x) => x.s === 20)).toBe(true);
    expect(p.length).toBe(11);
    const e = efficiency(o);
    expect(e.ks).toBe(4);
    expect(e.ppk).toBe(3.25);
  });
});
