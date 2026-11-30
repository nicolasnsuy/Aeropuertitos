import { describe, it, expect } from "vitest";
import { project, unproject } from "../src/lib/projection.js";

const LAT = 38.9531;
const LON = -77.4565;

describe("project", () => {
  it("el origen es 0,0", () => {
    expect(project(LAT, LON, LAT, LON)).toEqual([0, 0]);
  });
  it("1 grado de latitud son ~111.19 km al norte", () => {
    const [x, y] = project(LAT + 1, LON, LAT, LON);
    expect(x).toBe(0);
    expect(y).toBeGreaterThan(111000);
    expect(y).toBeLessThan(111400);
  });
  it("longitud se achica con el coseno de la latitud", () => {
    const [x] = project(LAT, LON + 1, LAT, LON);
    expect(x).toBeGreaterThan(86000);
    expect(x).toBeLessThan(87000);
  });
  it("ida y vuelta", () => {
    const [x, y] = project(38.96, -77.44, LAT, LON);
    const [lat, lon] = unproject(x, y, LAT, LON);
    expect(lat).toBeCloseTo(38.96, 4);
    expect(lon).toBeCloseTo(-77.44, 4);
  });
});
