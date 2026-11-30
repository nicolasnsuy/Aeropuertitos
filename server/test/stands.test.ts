import { describe, it, expect } from "vitest";
import { computeOccupancy } from "../src/lib/stands.js";

const stands = [
  { ref: "A1", x: 0, y: 0 },
  { ref: "A2", x: 100, y: 0 },
  { ref: "A3", x: 200, y: 0 },
];

describe("ocupacion de stands", () => {
  it("marca ocupado el stand con un avion en tierra a menos de 40 m", () => {
    const { list, occupied, byHex } = computeOccupancy(stands, [{ hex: "abc", x: 15, y: 10 }]);
    expect(occupied).toBe(1);
    expect(list[0].occupied).toBe(true);
    expect(list[0].hex).toBe("abc");
    expect(byHex.get("abc")).toBe("A1");
  });

  it("un avion lejos no ocupa ningun stand", () => {
    const { occupied, byHex } = computeOccupancy(stands, [{ hex: "xyz", x: 500, y: 500 }]);
    expect(occupied).toBe(0);
    expect(byHex.has("xyz")).toBe(false);
  });

  it("dos aviones ocupan dos stands distintos", () => {
    const { occupied } = computeOccupancy(stands, [
      { hex: "a", x: 0, y: 5 },
      { hex: "b", x: 205, y: 0 },
    ]);
    expect(occupied).toBe(2);
  });
});
