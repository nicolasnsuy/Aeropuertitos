import { describe, expect, it } from "vitest";
import {
  aircraftSortKey,
  altitudeRaisePx,
  buildingSeedKey,
  buildingSortKey,
  buildingTint,
  compareSortKeys,
  precomputeBuilding,
  precomputeBuildings,
} from "./buildings";
import type { GeoFeature } from "./types";
import type { ViewState } from "./view";

const view: ViewState = { cx: 0, cy: 0, scale: 0.2, tilt: true };
const W = 1600;
const H = 900;

function buildingAt(cy: number): GeoFeature {
  return {
    kind: "terminal",
    ref: null,
    name: null,
    width: null,
    polygon: true,
    height: 16,
    path: [[-50, cy - 20], [50, cy - 20], [50, cy + 20], [-50, cy + 20]],
  };
}

describe("precomputeBuilding", () => {
  it("calcula bbox, centroide, altura y borde sur de un poligono", () => {
    const b = precomputeBuilding(buildingAt(100))!;
    expect(b).not.toBeNull();
    expect(b.minY).toBe(80);
    expect(b.maxY).toBe(120);
    expect(b.cx).toBeCloseTo(0);
    expect(b.cy).toBeCloseTo(100);
    expect(b.heightM).toBe(16);
    expect(b.radius).toBeGreaterThan(50);
  });
  it("usa la altura fallback por tipo si la geometria no trae height", () => {
    const f = buildingAt(0);
    delete f.height;
    expect(precomputeBuilding(f)!.heightM).toBe(16); // terminal
    expect(precomputeBuilding({ ...f, kind: "hangar" })!.heightM).toBe(11);
  });
  it("ignora features que no son edificios poligonales", () => {
    expect(precomputeBuilding({ ...buildingAt(0), kind: "runway" })).toBeNull();
    expect(precomputeBuilding({ ...buildingAt(0), polygon: false })).toBeNull();
    expect(precomputeBuildings([buildingAt(0), { ...buildingAt(5), kind: "road" }])).toHaveLength(1);
  });
});

describe("orden de oclusion (pintor)", () => {
  it("un avion al norte de un edificio se dibuja antes (queda detras)", () => {
    const b = precomputeBuilding(buildingAt(0))!; // borde sur en y=-20
    const bKey = buildingSortKey(b, view, W, H);
    // Avion al norte del edificio: mundo y=+200 -> pantalla mas arriba
    const north = aircraftSortKey((H / 2) - 200 * view.scale * 0.55, 0);
    const south = aircraftSortKey((H / 2) + 200 * view.scale * 0.55, 0);
    expect(compareSortKeys(north, bKey)).toBeLessThan(0);
    expect(compareSortKeys(south, bKey)).toBeGreaterThan(0);
  });

  it("el realce por altitud corre la clave y puede pasar al avion sobre el techo", () => {
    const b = precomputeBuilding(buildingAt(0))!;
    const bKey = buildingSortKey(b, view, W, H);
    // Avion apenas al sur del borde del edificio (10 px de pantalla)
    const groundY = bKey + 10;
    expect(compareSortKeys(aircraftSortKey(groundY, 0), bKey)).toBeGreaterThan(0); // en tierra: delante
    expect(compareSortKeys(aircraftSortKey(groundY, 30), bKey)).toBeLessThan(0); // alto: sobre el techo
  });

  it("altitudeRaisePx: 0 en tierra, crece con la altitud y se capa", () => {
    expect(altitudeRaisePx(30000, true)).toBe(0);
    expect(altitudeRaisePx(0, false)).toBe(0);
    expect(altitudeRaisePx(null, false)).toBe(0);
    expect(altitudeRaisePx(2000, false)).toBeCloseTo(18);
    expect(altitudeRaisePx(40000, false)).toBe(48);
  });
});

describe("buildingTint / buildingSeedKey (Fase 10.1)", () => {
  it("misma clave, mismo tono (determinista); claves distintas varian", () => {
    const a = buildingTint("terminal|A1|100|200");
    const b = buildingTint("terminal|A1|100|200");
    expect(a).toEqual(b);
    const c = buildingTint("hangar|null|-40|900");
    expect(c.wall).not.toEqual(a.wall);
  });

  it("los factores viven en una banda estrecha en torno a 1", () => {
    for (let i = 0; i < 60; i++) {
      const t = buildingTint(`building|x|${i * 37}|${i * 91}`);
      for (const v of [...t.wall, ...t.roof]) {
        expect(v).toBeGreaterThan(0.65);
        expect(v).toBeLessThan(1.12);
      }
      for (const v of t.wall) {
        expect(v).toBeGreaterThan(0.87);
        expect(v).toBeLessThan(1.1);
      }
    }
  });

  it("el techo es siempre mas oscuro y mas frio que la pared", () => {
    for (let i = 0; i < 30; i++) {
      const t = buildingTint(`terminal|t|${i * 13}|${i * 7}`);
      const wallLum = (t.wall[0] + t.wall[1] + t.wall[2]) / 3;
      const roofLum = (t.roof[0] + t.roof[1] + t.roof[2]) / 3;
      expect(roofLum).toBeLessThan(wallLum);
      // Mas frio: el canal azul del techo pesa mas contra el rojo
      // que en la pared.
      expect(t.roof[2] / t.roof[0]).toBeGreaterThan(t.wall[2] / t.wall[0]);
    }
  });

  it("la clave sale del tipo, la ref y el centroide redondeado", () => {
    const b = precomputeBuilding(buildingAt(120))!;
    expect(buildingSeedKey(b)).toBe("terminal||0|120");
    const b2 = precomputeBuilding({ ...buildingAt(120), ref: "A1" })!;
    expect(buildingSeedKey(b2)).toBe("terminal|A1|0|120");
  });
});
