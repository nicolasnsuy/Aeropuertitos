import { describe, expect, it } from "vitest";
import { hitsAircraft, hitsAnyAircraft } from "./vehicleClear";

const plane = {
  x: 0,
  y: 0,
  headingDeg: 0,
  lengthM: 40,
  spanM: 36,
  ground: true,
};

describe("vehicleClear", () => {
  it("detecta un punto sobre el fuselaje y deja libre lo que queda fuera del ala", () => {
    expect(hitsAircraft(0, 0, plane)).toBe(true);
    expect(hitsAircraft(0, 18, plane)).toBe(true);
    expect(hitsAircraft(30, 0, plane)).toBe(false);
    expect(hitsAircraft(0, 24, plane)).toBe(false);
  });

  it("ignora aviones en el aire", () => {
    expect(hitsAnyAircraft(0, 0, [{ ...plane, ground: false }])).toBe(false);
  });
});
