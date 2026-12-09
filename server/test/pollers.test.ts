import { describe, expect, it } from "vitest";
import { isAircraftTarget } from "../src/lib/pollers.js";

const pos = { lat: 38.9445, lon: -77.4558 };

describe("isAircraftTarget (ADS-B vehicle/stale filter)", () => {
  it("keeps normal commercial & GA aircraft", () => {
    expect(isAircraftTarget({ ...pos, category: "A3", t: "B738", seen: 2 })).toBe(true);
    expect(isAircraftTarget({ ...pos, category: "A5", t: "B77W", seen: 10 })).toBe(true);
    expect(isAircraftTarget({ ...pos, category: "A1", t: "C172", seen: 0 })).toBe(true);
    expect(isAircraftTarget({ ...pos, t: "A320", seen: 5 })).toBe(true);
  });

  it("filters out ADS-B surface vehicles and non-aircraft categories (C*, B*)", () => {
    expect(isAircraftTarget({ ...pos, category: "C1", t: "GND", seen: 1 })).toBe(false);
    expect(isAircraftTarget({ ...pos, category: "C2", seen: 1 })).toBe(false);
    expect(isAircraftTarget({ ...pos, category: "C3", seen: 1 })).toBe(false);
    expect(isAircraftTarget({ ...pos, category: "B1", seen: 1 })).toBe(false);
    expect(isAircraftTarget({ ...pos, category: "B6", seen: 1 })).toBe(false);
  });

  it("filters out ground/tower transponders, missing coords, and overly stale fixes", () => {
    expect(isAircraftTarget({ ...pos, t: "GND", seen: 2 })).toBe(false);
    expect(isAircraftTarget({ ...pos, t: "TWR", seen: 2 })).toBe(false);
    expect(isAircraftTarget({ ...pos, t: "SERV", seen: 2 })).toBe(false);
    expect(isAircraftTarget({ ...pos, category: "A3", t: "B738", seen: 60 })).toBe(false);
    expect(isAircraftTarget({ category: "A3", t: "B738", seen: 2 })).toBe(false);
  });
});
