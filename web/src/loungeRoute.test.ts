import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildLoungeRouter, LOUNGE_ROUTE, type LoungeRouter } from "./loungeRoute";
import {
  deriveLoungeDocks,
  routeCrossesRunway,
  runwaySegs,
} from "./lounges";
import type { GeoFeature, Geometry } from "./types";
import { pathCrossesAnyBuilding } from "./servicePlan";

const GEO_DIR = join(process.cwd(), "public", "geometry");

function loadGeo(icao: string): Geometry {
  return JSON.parse(readFileSync(join(GEO_DIR, `${icao}.json`), "utf8")) as Geometry;
}

// Stands como los deriva el server: punto medio de la
// parking_position (misma formula que standOrientation).
function standsOf(geo: Geometry): { x: number; y: number }[] {
  const out: { x: number; y: number }[] = [];
  for (const f of geo.features) {
    if (f.kind !== "parking_position" || f.path.length === 0) continue;
    const mid = f.path[Math.floor(f.path.length / 2)];
    out.push({ x: mid[0], y: mid[1] });
  }
  return out;
}

function buildingsOf(geo: Geometry): [number, number][][] {
  return geo.features
    .filter(
      (f) =>
        (f.kind === "building" || f.kind === "terminal" || f.kind === "hangar") &&
        f.path.length >= 3
    )
    .map((f) => f.path);
}

function checkRoutes(
  geo: Geometry,
  router: LoungeRouter,
  points: [number, number][]
) {
  const buildings = buildingsOf(geo);
  const runways = runwaySegs(geo.features);
  let pairs = 0;
  for (const from of points) {
    for (const to of points) {
      if (from === to) continue;
      const route = router.route(from, to);
      expect(route, `sin ruta ${from} -> ${to}`).not.toBeNull();
      const r = route!;
      // Los extremos son los centros de celda mas cercanos (snap
      // de la grilla): quedan a pocos metros del punto pedido.
      expect(Math.hypot(r[0][0] - from[0], r[0][1] - from[1])).toBeLessThanOrEqual(12);
      const last = r[r.length - 1];
      expect(Math.hypot(last[0] - to[0], last[1] - to[1])).toBeLessThanOrEqual(12);
      // Ningun tramo cruza un edificio ni una pista.
      expect(pathCrossesAnyBuilding(r, buildings)).toBe(false);
      for (let i = 1; i < r.length; i++) {
        expect(routeCrossesRunway(r[i - 1], r[i], runways)).toBe(false);
      }
      pairs++;
    }
  }
  expect(pairs).toBeGreaterThan(0);
}

describe("loungeRoute: geometria real", () => {
  it("KIAD: rutas entre todos los docks sin cruzar edificios", () => {
    const geo = loadGeo("KIAD");
    const stands = standsOf(geo);
    const docks = deriveLoungeDocks(geo.features, stands);
    expect(docks.length).toBeGreaterThanOrEqual(3);
    const router = buildLoungeRouter(geo.features);
    expect(router.passableCells).toBeGreaterThan(0);
    checkRoutes(geo, router, docks.map((d) => d.point));
  });

  it("KDCA: rutas entre zonas de stands sin cruzar edificios", () => {
    // KDCA no tiene flota en el producto (solo KIAD), pero el
    // router es generico por placa: los extremos son el stand mas
    // cercano a cada terminal (plataforma pura, lado aire; el
    // frente landside de la Terminal 2 no es destino de lounge y
    // su bolsillo de calles queda desconectado a proposito, tras
    // los edificios).
    const geo = loadGeo("KDCA");
    const stands = standsOf(geo);
    const points: [number, number][] = [];
    for (const f of geo.features) {
      if (f.kind !== "terminal" || f.path.length < 3) continue;
      const cx = f.path.reduce((s, p) => s + p[0], 0) / f.path.length;
      const cy = f.path.reduce((s, p) => s + p[1], 0) / f.path.length;
      let best: { x: number; y: number } | null = null;
      let bd = Infinity;
      for (const s of stands) {
        const d = Math.hypot(s.x - cx, s.y - cy);
        if (d < bd) {
          bd = d;
          best = s;
        }
      }
      if (!best) continue;
      const p: [number, number] = [best.x, best.y];
      if (points.every((q) => Math.hypot(q[0] - p[0], q[1] - p[1]) > 100)) {
        points.push(p);
      }
    }
    expect(points.length).toBeGreaterThanOrEqual(2);
    const router = buildLoungeRouter(geo.features);
    expect(router.passableCells).toBeGreaterThan(0);
    checkRoutes(geo, router, points);
  });
});

describe("loungeRoute: sintetico", () => {
  function apronFeature(w: number, h: number): GeoFeature {
    return {
      kind: "apron",
      ref: null,
      name: null,
      width: null,
      polygon: true,
      path: [
        [-w, -h],
        [w, -h],
        [w, h],
        [-w, h],
      ],
    };
  }

  function wallFeature(x0: number, y0: number, x1: number, y1: number): GeoFeature {
    return {
      kind: "building",
      ref: null,
      name: null,
      width: null,
      polygon: true,
      path: [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
    };
  }

  it("con un muro en el medio, la ruta rodea por el hueco", () => {
    const feats = [
      apronFeature(220, 120),
      wallFeature(-10, -50, 10, 50), // deja paso por arriba y abajo
    ];
    const router = buildLoungeRouter(feats);
    const route = router.route([-150, 0], [150, 0]);
    expect(route).not.toBeNull();
    const buildings = buildingsOf({ features: feats } as unknown as Geometry);
    expect(pathCrossesAnyBuilding(route!, buildings)).toBe(false);
    // El rodeo es mas largo que la recta (300 m): rodea el muro.
    let len = 0;
    for (let i = 1; i < route!.length; i++) {
      len += Math.hypot(
        route![i][0] - route![i - 1][0],
        route![i][1] - route![i - 1][1]
      );
    }
    expect(len).toBeGreaterThan(305);
  });

  it("un avion en tierra obliga a rodear", () => {
    const feats = [apronFeature(220, 160)];
    const router = buildLoungeRouter(feats);
    const clear = router.route([-150, 0], [150, 0]);
    expect(clear).not.toBeNull();
    const blocked = router.route([-150, 0], [150, 0], [{
      x: 0, y: 0, headingDeg: 90, lengthM: 40, spanM: 36, ground: true,
    }]);
    expect(blocked).not.toBeNull();
    let closest = Infinity;
    for (let i = 1; i < blocked!.length; i++) {
      const len = Math.hypot(blocked![i][0] - blocked![i - 1][0], blocked![i][1] - blocked![i - 1][1]);
      for (let d = 0; d <= len; d += 4) {
        const k = len > 0 ? d / len : 0;
        const x = blocked![i - 1][0] + (blocked![i][0] - blocked![i - 1][0]) * k;
        const y = blocked![i - 1][1] + (blocked![i][1] - blocked![i - 1][1]) * k;
        closest = Math.min(closest, Math.hypot(x, y));
      }
    }
    expect(closest).toBeGreaterThan(12);
  });

  it("destino encerrado por edificios: sin ruta (null)", () => {
    const feats = [
      apronFeature(500, 500),
      // Anillo cerrado de muros alrededor de (200, 0).
      wallFeature(60, -140, 80, 140),
      wallFeature(320, -140, 340, 140),
      wallFeature(60, 120, 340, 140),
      wallFeature(60, -140, 340, -120),
    ];
    const router = buildLoungeRouter(feats);
    expect(router.route([-300, 0], [200, 0])).toBeNull();
  });
});

describe("loungeRoute: lejos de las puertas (Fase 32)", () => {
  it("KIAD: fuera de sus docks, el lounge no anda entre mangas y aviones", () => {
    const geo = loadGeo("KIAD");
    const stands = standsOf(geo);
    const docks = deriveLoungeDocks(geo.features, stands).map((d) => d.point);
    const router = buildLoungeRouter(geo.features);
    const { GATE_ZONE_M, GATE_EXIT_M } = LOUNGE_ROUTE;
    let total = 0, inGates = 0;
    for (const from of docks) for (const to of docks) {
      if (from === to) continue;
      const r = router.route(from, to)!;
      for (let i = 1; i < r.length; i++) {
        const len = Math.hypot(r[i][0] - r[i - 1][0], r[i][1] - r[i - 1][1]);
        for (let d = 0; d < len; d += 4) {
          const k = d / len;
          const x = r[i - 1][0] + (r[i][0] - r[i - 1][0]) * k, y = r[i - 1][1] + (r[i][1] - r[i - 1][1]) * k;
          if (Math.hypot(x - from[0], y - from[1]) < GATE_EXIT_M || Math.hypot(x - to[0], y - to[1]) < GATE_EXIT_M) continue;
          total += 4;
          if (stands.some((s) => Math.hypot(s.x - x, s.y - y) < GATE_ZONE_M * 0.8)) inGates += 4;
        }
      }
    }
    expect(total).toBeGreaterThan(1000);
    expect(inGates / total).toBeLessThan(0.15);
  });

  it("KIAD: la ruta no atraviesa la huella de un stand", () => {
    const geo = loadGeo("KIAD");
    const stands = standsOf(geo);
    const docks = deriveLoungeDocks(geo.features, stands).map((d) => d.point);
    const router = buildLoungeRouter(geo.features);
    let samples = 0;
    let hits = 0;
    for (const from of docks) for (const to of docks) {
      if (from === to) continue;
      const r = router.route(from, to);
      expect(r).not.toBeNull();
      for (let i = 1; i < r!.length; i++) {
        const len = Math.hypot(r![i][0] - r![i - 1][0], r![i][1] - r![i - 1][1]);
        for (let d = 0; d <= len; d += 6) {
          const k = len > 0 ? d / len : 0;
          const x = r![i - 1][0] + (r![i][0] - r![i - 1][0]) * k;
          const y = r![i - 1][1] + (r![i][1] - r![i - 1][1]) * k;
          samples++;
          if (stands.some((s) => Math.hypot(s.x - x, s.y - y) < 22)) hits++;
        }
      }
    }
    expect(samples).toBeGreaterThan(100);
    expect(hits).toBe(0);
  });
});
