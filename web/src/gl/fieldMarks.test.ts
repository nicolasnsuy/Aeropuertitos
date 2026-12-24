import { describe, expect, it } from "vitest";
import { cloudClearRing, cloudRectDist, insideCloudClear } from "./fieldMarks";

const extent = { minX: -400, maxX: 400, minY: -300, maxY: 300 };

describe("insideCloudClear", () => {
  it("deja el centro libre y corta el borde que tapan las nubes", () => {
    expect(insideCloudClear(extent, 0, 0)).toBe(true);
    expect(insideCloudClear(extent, 390, 0)).toBe(false);
    expect(insideCloudClear(extent, 0, 290)).toBe(false);
    expect(cloudRectDist(extent, 0, 0)).toBeLessThan(-100);
  });

  it("el contorno del hueco queda dentro del corte", () => {
    const ring = cloudClearRing(extent);
    expect(ring.length).toBeGreaterThan(8);
    for (const [x, y] of ring) {
      expect(cloudRectDist(extent, x, y)).toBeLessThan(-48);
      expect(cloudRectDist(extent, x, y)).toBeGreaterThan(-60);
    }
  });
});
