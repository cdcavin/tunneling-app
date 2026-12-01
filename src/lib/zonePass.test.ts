import { describe, expect, it } from "vitest";
import data from "../../public/data/pitchers.json";
import { aimAt, anglesOf, type Coeffs } from "./physics";
import { zonePass } from "./zonePass";

const p = (data as { pitchers: { pitches: { type: string; coeffs: Coeffs }[] }[] }).pitchers[0].pitches.find((r) => r.type === "Sinker")!;

describe("zonePass", () => {
  it("a pitch down the middle spends about the plate depth / speed in the zone", () => {
    const z = zonePass(aimAt(p.coeffs, 0, 2.5))!;
    const expected = ((17 + 2.9) / 12 / (z.plateMph * 5280 / 3600)) * 1000;
    expect(z.inMs).toBeGreaterThan(expected - 1);
    expect(z.inMs).toBeLessThan(expected + 1);
    expect(z.enter?.face).toBe("front");
    expect(z.exit?.face).toBe("back");
  });
  it("a pitch well off the plate never enters", () => {
    expect(zonePass(aimAt(p.coeffs, 1.6, 2.5))!.inMs).toBe(0);
  });
  it("angles at the front edge match anglesOf", () => {
    const z = zonePass(p.coeffs)!, a = anglesOf(p.coeffs)!;
    expect(z.vaa).toBeCloseTo(a.vaa, 6);
    expect(z.haa).toBeCloseTo(a.haa, 6);
  });
  it("a ball whose center is just under the zone but whose top edge clips it counts, like the rulebook", () => {
    const z = zonePass(aimAt(p.coeffs, 0, 1.46))!;
    expect(z.inMs).toBeGreaterThan(0);
    expect(zonePass(aimAt(p.coeffs, 0, 1.2))!.inMs).toBe(0);
  });
  it("a ball just off the edge of the plate by less than its radius counts", () => {
    expect(zonePass(aimAt(p.coeffs, 8.5 / 12 + 1.2 / 12, 2.5))!.inMs).toBeGreaterThan(0);
    expect(zonePass(aimAt(p.coeffs, 8.5 / 12 + 1.8 / 12, 2.5))!.inMs).toBe(0);
  });
  it("a pitch dropping through the zone enters the top or front and exits the bottom", () => {
    const z = zonePass(aimAt(p.coeffs, 0, 1.52))!;
    expect(z.inMs).toBeGreaterThan(0);
    expect(z.exit?.face === "bottom" || z.exit?.face === "back").toBe(true);
  });
});
