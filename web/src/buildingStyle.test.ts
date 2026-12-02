import { describe, expect, it } from "vitest";
import { precomputeBuilding } from "./buildings";
import {
  ROOF_RIMS_CAP,
  ROOF_UNITS_CAP,
  buildingAreaM2,
  effectiveHeightM,
  facadeKindFor,
  maxHeightForFootprintM,
  roofFittingsPlan,
  roofUnitsFor,
} from "./buildingStyle";
import type { GeoFeature } from "./types";

function rect(kind: string, cx: number, cy: number, w: number, d: number, height: number | null = null): GeoFeature {
  return {
    kind, ref: null, name: null, width: null, polygon: true, height,
    path: [
      [cx - w / 2, cy - d / 2], [cx + w / 2, cy - d / 2],
      [cx + w / 2, cy + d / 2], [cx - w / 2, cy + d / 2],
    ],
  };
}

describe("facadeKindFor", () => {
  it("el kind manda: terminal y hangar conservan su tratamiento", () => {
    expect(facadeKindFor(precomputeBuilding(rect("terminal", 0, 0, 40, 20))!, null)).toBe("terminal");
    expect(facadeKindFor(precomputeBuilding(rect("hangar", 0, 0, 40, 20))!, null)).toBe("hangar");
  });

  it("edificio grande pegado a un stand es terminal (muro cortina)", () => {
    const b = precomputeBuilding(rect("building", 0, 0, 100, 40))!; // 4000 m2
    expect(facadeKindFor(b, 60)).toBe("terminal");
    expect(facadeKindFor(b, 400)).toBe("hangar"); // lejos de stands: nave
  });

  it("edificio alto es office; el resto, lowrise", () => {
    const tall = precomputeBuilding(rect("building", 0, 0, 20, 20, 24))!;
    expect(facadeKindFor(tall, null)).toBe("office");
    const low = precomputeBuilding(rect("building", 0, 0, 15, 10))!;
    expect(facadeKindFor(low, null)).toBe("lowrise");
  });
});

describe("alturas saneadas por huella", () => {
  it("la terminal de huella enorme con height 60 queda en 16", () => {
    const b = precomputeBuilding(rect("terminal", 0, 0, 300, 150, 60))!;
    expect(buildingAreaM2(b)).toBe(45000);
    expect(maxHeightForFootprintM(45000)).toBe(16);
    expect(effectiveHeightM(b)).toBe(16);
  });

  it("la torre de huella chica conserva su altura", () => {
    const b = precomputeBuilding(rect("building", 0, 0, 18, 18, 55))!;
    expect(effectiveHeightM(b)).toBe(55);
  });

  it("nunca baja del piso de 3 m", () => {
    const b = precomputeBuilding(rect("building", 0, 0, 10, 10, 1))!;
    expect(effectiveHeightM(b)).toBe(3);
  });
});

describe("roofFittingsPlan", () => {
  it("es determinista y respeta los topes duros", () => {
    const feats: GeoFeature[] = [];
    for (let i = 0; i < 400; i++) {
      feats.push(rect("building", i * 200, 0, 60, 50)); // 3000 m2 c/u
    }
    const buildings = feats.map((f) => precomputeBuilding(f)!).filter(Boolean);
    const p1 = roofFittingsPlan(buildings);
    const p2 = roofFittingsPlan(buildings);
    expect(p1.totalUnits).toBe(p2.totalUnits);
    expect(p1.totalUnits).toBeLessThanOrEqual(ROOF_UNITS_CAP);
    expect(p1.withRims).toBeLessThanOrEqual(ROOF_RIMS_CAP);
    expect(p1.largeRoofs).toBe(400);
    expect(p1.withUnits).toBeGreaterThan(0);
  });

  it("los techos chicos no reciben unidades ni parapeto", () => {
    const b = precomputeBuilding(rect("building", 0, 0, 12, 9))!;
    expect(roofUnitsFor(b)).toEqual([]);
    const plan = roofFittingsPlan([b]);
    expect(plan.withUnits).toBe(0);
    expect(plan.withRims).toBe(0);
  });

  it("las unidades caen dentro del poligono en una huella en L", () => {
    const lShape: GeoFeature = {
      kind: "building", ref: null, name: null, width: null, polygon: true, height: 10,
      path: [[0, 0], [90, 0], [90, 30], [30, 30], [30, 90], [0, 90]],
    };
    const b = precomputeBuilding(lShape)!;
    const units = roofUnitsFor(b);
    expect(units.length).toBeGreaterThan(0);
    for (const u of units) {
      const inBar = u.x >= 0 && u.x <= 90 && u.y >= 0 && u.y <= 30;
      const inLeg = u.x >= 0 && u.x <= 30 && u.y >= 30 && u.y <= 90;
      expect(inBar || inLeg).toBe(true);
    }
  });
});
