// Fase 18: las derivaciones del frente de terminal (calle de
// servicio y marquesina) sobre escenas sinteticas con la respuesta
// conocida, y sobre la geometria real de ambos aeropuertos (la
// terminal principal termina con altura >= 12 m y clase terminal;
// la calle queda sobre la plataforma y fuera de los edificios; la
// marquesina existe y es larga).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { GeoFeature } from "./types";
import { precomputeBuildings } from "./buildings";
import { effectiveHeightM, facadeKindFor } from "./buildingStyle";
import {
  SERVICE_ROAD_OFFSET_M,
  distToPolygon,
  pointInPolygon,
  serviceRoadSegments,
  terminalLoopCanopy,
  type Pt,
} from "./terminalFront";

function feat(partial: Partial<GeoFeature> & { kind: string; path: Pt[] }): GeoFeature {
  return {
    ref: null, name: null, width: null, polygon: false, height: null,
    ...partial,
  } as GeoFeature;
}

function rectPath(cx: number, cy: number, w: number, d: number): Pt[] {
  return [
    [cx - w / 2, cy - d / 2], [cx + w / 2, cy - d / 2],
    [cx + w / 2, cy + d / 2], [cx - w / 2, cy + d / 2],
  ];
}

// Escena sintetica: terminal de 300 x 50 con su frente de plataforma
// al sur (-y), plataforma amplia y stands en fila; loop de tierra al
// norte (+y) y una calle larga del lado aire que NO debe ganar.
function syntheticScene() {
  const features: GeoFeature[] = [
    feat({ kind: "apron", polygon: true, path: rectPath(0, -125, 500, 210) }),
    feat({ kind: "terminal", polygon: true, height: 6.4, path: rectPath(0, 0, 300, 50) }),
    feat({ kind: "road", width: 11, name: "Loop - Departures", path: [[-160, 42], [160, 42]] }),
    feat({ kind: "road", width: 11, name: "Airside Service Rd", path: [[-200, -95], [200, -95]] }),
  ];
  const stands: Pt[] = [];
  for (let x = -120; x <= 120; x += 40) stands.push([x, -110]);
  return { features, stands };
}

describe("calle de servicio (sintetico)", () => {
  it("corre paralela al frente, corrida hacia la plataforma, sobre la plataforma", () => {
    const { features, stands } = syntheticScene();
    const runs = serviceRoadSegments(features, stands);
    expect(runs.length).toBeGreaterThanOrEqual(1);
    const total = runs.reduce((s, r) => s + Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]), 0);
    expect(total).toBeGreaterThan(200);
    const apron = features[0];
    const building = features[1];
    for (const r of runs) {
      // Paralela al frente sur (y = -25): corrida SERVICE_ROAD_OFFSET_M.
      expect(Math.abs(r.a[1] - (-25 - SERVICE_ROAD_OFFSET_M))).toBeLessThan(0.01);
      expect(Math.abs(r.b[1] - r.a[1])).toBeLessThan(0.01);
      for (const p of [r.a, r.b]) {
        expect(distToPolygon(p, apron.path)).toBeLessThanOrEqual(2.5);
        expect(pointInPolygon(p[0], p[1], building.path)).toBe(false);
      }
    }
  });

  it("sin stands de un lado, no hay calle de ese lado", () => {
    const { features, stands } = syntheticScene();
    const runs = serviceRoadSegments(features, stands);
    for (const r of runs) {
      expect(r.a[1]).toBeLessThan(0); // nada del lado tierra (+y)
    }
  });
});

describe("marquesina del loop (sintetico)", () => {
  it("elige la calle del lado tierra aunque la del lado aire sea mas larga", () => {
    const { features, stands } = syntheticScene();
    const canopy = terminalLoopCanopy(features, stands);
    expect(canopy).not.toBeNull();
    expect(canopy!.name).toBe("Loop - Departures");
    expect(canopy!.lengthM).toBeCloseTo(320, 0);
  });

  it("sin calle de tierra no hay marquesina", () => {
    const { features, stands } = syntheticScene();
    const noLoop = features.filter((f) => f.name !== "Loop - Departures");
    expect(terminalLoopCanopy(noLoop, stands)).toBeNull();
  });
});

function loadReal(icao: string): { features: GeoFeature[]; stands: Pt[] } {
  const url = new URL(`../public/geometry/${icao}.json`, import.meta.url);
  const geo = JSON.parse(readFileSync(fileURLToPath(url), "utf8")) as { features: GeoFeature[] };
  const stands = geo.features
    .filter((f) => f.kind === "parking_position" && f.path.length)
    .map((f) => f.path[Math.floor(f.path.length / 2)] as Pt);
  return { features: geo.features, stands };
}

describe.each(["KIAD", "KDCA"])("geometria real %s", (icao) => {
  it("la terminal principal termina con clase terminal y altura >= 12 m", () => {
    const { features, stands } = loadReal(icao);
    const buildings = precomputeBuildings(features);
    const nearest = (cx: number, cy: number): number | null => {
      let best: number | null = null;
      for (const s of stands) {
        const d = Math.hypot(s[0] - cx, s[1] - cy);
        if (best === null || d < best) best = d;
      }
      return best;
    };
    // La terminal principal: el feature kind "terminal" mas grande.
    let mainArea = 0;
    let main: (typeof buildings)[number] | null = null;
    for (const b of buildings) {
      if (b.feature.kind !== "terminal") continue;
      const area = Math.abs(
        b.feature.path.reduce((s, p, i, arr) => {
          const q = arr[(i + 1) % arr.length];
          return s + p[0] * q[1] - q[0] * p[1];
        }, 0) / 2
      );
      if (area > mainArea) { mainArea = area; main = b; }
    }
    expect(main).not.toBeNull();
    const kind = facadeKindFor(main!, nearest(main!.cx, main!.cy));
    expect(kind).toBe("terminal");
    expect(effectiveHeightM(main!, kind)).toBeGreaterThanOrEqual(12);
  });

  it("la calle de servicio existe y queda sobre plataforma, fuera de edificios", () => {
    const { features, stands } = loadReal(icao);
    const runs = serviceRoadSegments(features, stands);
    expect(runs.length).toBeGreaterThanOrEqual(1);
    const total = runs.reduce((s, r) => s + Math.hypot(r.b[0] - r.a[0], r.b[1] - r.a[1]), 0);
    expect(total).toBeGreaterThanOrEqual(100);
    const aprons = features.filter((f) => f.kind === "apron" && f.polygon);
    const buildings = features.filter(
      (f) => f.polygon && (f.kind === "building" || f.kind === "terminal" || f.kind === "hangar")
    );
    for (const r of runs) {
      for (const p of [r.a, r.b]) {
        expect(aprons.some((a) => distToPolygon(p, a.path) <= 2.5)).toBe(true);
        expect(buildings.some((b) => pointInPolygon(p[0], p[1], b.path))).toBe(false);
      }
    }
  });

  it("la marquesina del loop existe y es larga", () => {
    const { features, stands } = loadReal(icao);
    const canopy = terminalLoopCanopy(features, stands);
    expect(canopy).not.toBeNull();
    expect(canopy!.lengthM).toBeGreaterThanOrEqual(100);
  });
});
