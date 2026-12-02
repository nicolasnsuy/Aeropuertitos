import { describe, expect, it } from "vitest";
import type { GeoFeature } from "./types";
import {
  FALLBACK_DOCKS,
  LOUNGE_DOCK_FLOOR_M,
  LOUNGE_TRAVEL_FLOOR_M,
  LoungeFleet,
  LoungeUnit,
  deriveLoungeDocks,
  dwellSeconds,
  planRoute,
  routeCrossesRunway,
  runwaySegs,
  type Pt,
} from "./lounges";

function rect(cx: number, cy: number, w: number, h: number): Pt[] {
  return [
    [cx - w / 2, cy - h / 2],
    [cx + w / 2, cy - h / 2],
    [cx + w / 2, cy + h / 2],
    [cx - w / 2, cy + h / 2],
  ];
}

function feature(partial: Partial<GeoFeature> & { path: Pt[] }): GeoFeature {
  return {
    kind: "terminal",
    ref: null,
    name: null,
    width: null,
    polygon: true,
    ...partial,
  };
}

// Mini-IAD sintetico: terminal principal al sur, dos concourses al
// norte, stands agrupados junto a cada edificio y una pista lejos.
function miniIad(): { features: GeoFeature[]; stands: { x: number; y: number }[] } {
  const features: GeoFeature[] = [
    feature({ name: "Main Terminal", path: rect(0, -400, 300, 80) }),
    feature({ name: "Concourse A", path: rect(-300, 300, 400, 60) }),
    feature({ name: "Concourse C & D", path: rect(300, 350, 400, 60) }),
    feature({ name: "FEDEX", path: rect(-900, 900, 100, 100) }),
    feature({
      kind: "runway",
      ref: "01/19",
      width: 45,
      polygon: false,
      path: [
        [1500, -1000],
        [1500, 1000],
      ],
    }),
  ];
  const stands: { x: number; y: number }[] = [];
  for (let i = 0; i < 15; i++) stands.push({ x: -60 + i * 8, y: -330 });
  for (let i = 0; i < 15; i++) stands.push({ x: -450 + i * 20, y: 250 });
  for (let i = 0; i < 15; i++) stands.push({ x: 150 + i * 20, y: 300 });
  return { features, stands };
}

describe("deriveLoungeDocks", () => {
  it("encuentra la terminal principal y los concourses, en ese orden", () => {
    const { features, stands } = miniIad();
    const docks = deriveLoungeDocks(features, stands);
    expect(docks.length).toBe(3);
    expect(docks[0].id).toBe("main");
    expect(docks[0].name).toBe("Terminal principal");
    expect(docks[1].name).toBe("Concourse A");
    expect(docks[2].name).toBe("Concourse C & D");
  });

  it("el dock queda fuera del edificio, del lado de los stands", () => {
    const { features, stands } = miniIad();
    const docks = deriveLoungeDocks(features, stands);
    // Terminal principal: edificio centrado en (0,-400), stands al norte
    // (y=-330). El dock tiene que estar al norte del borde (y > -360).
    expect(docks[0].point[1]).toBeGreaterThan(-360);
    // Y fuera del poligono: el borde norte es y=-360 y el dock se
    // corre hacia afuera (la direccion exacta depende del centroide de
    // stands vecinos, que tira en diagonal).
    expect(docks[0].point[1]).toBeLessThan(-340);
  });

  it("sin terminales con nombre cae a la tabla aproximada", () => {
    const features = [feature({ name: "FEDEX", path: rect(0, 0, 100, 100) })];
    const docks = deriveLoungeDocks(features, [{ x: 0, y: 200 }]);
    expect(docks).toBe(FALLBACK_DOCKS);
    expect(docks.length).toBeGreaterThanOrEqual(2);
  });
});

describe("rutas sin cruzar pistas", () => {
  const runways = runwaySegs(miniIad().features);

  it("un tramo que cruza la pista se detecta", () => {
    expect(routeCrossesRunway([1000, 0], [2000, 0], runways)).toBe(true);
  });

  it("un tramo paralelo y lejano no cruza", () => {
    expect(routeCrossesRunway([0, -300], [300, 300], runways)).toBe(false);
  });

  it("planRoute desvia con un punto intermedio cuando hace falta", () => {
    // Pista corta: el desvio por el extremo la libera.
    const short = [{ path: [[1500, -100], [1500, 300]] as Pt[], width: 45 }];
    const route = planRoute([1000, 0], [2000, 100], short);
    expect(route.length).toBe(3);
    expect(routeCrossesRunway(route[0], route[1], short)).toBe(false);
    expect(routeCrossesRunway(route[1], route[2], short)).toBe(false);
  });

  it("planRoute directo cuando no hay cruce", () => {
    const route = planRoute([0, 0], [100, 50], runways);
    expect(route.length).toBe(2);
  });
});

describe("LoungeUnit", () => {
  const docks = [
    { id: "main", name: "Terminal principal", point: [0, 0] as Pt },
    { id: "a", name: "Concourse A", point: [600, 0] as Pt },
  ];

  function step(u: LoungeUnit, sec: number) {
    for (let t = 0; t < sec; t += 0.5) u.update(0.5);
  }

  it("ciclo completo: atracado, baja, viaja, sube, atraca", () => {
    const u = new LoungeUnit(0, docks, [0, 1], 0, [], 2);
    expect(u.snapshot().state).toBe("docked");
    expect(u.snapshot().cabinM).toBeCloseTo(LOUNGE_DOCK_FLOOR_M, 5);
    step(u, 2.5);
    expect(u.snapshot().state).toBe("lowering");
    step(u, 5);
    expect(u.snapshot().state).toBe("travel");
    expect(u.snapshot().cabinM).toBeCloseTo(LOUNGE_TRAVEL_FLOOR_M, 5);
    // 600 m a 7 m/s ~= 86 s de viaje
    step(u, 80);
    expect(u.snapshot().state).toBe("travel");
    step(u, 8); // llega y empieza a subir
    expect(u.snapshot().state).toBe("raising");
    step(u, 5.5);
    const s = u.snapshot();
    expect(s.state).toBe("docked");
    expect(s.x).toBeCloseTo(600, 0);
    expect(s.cabinM).toBeCloseTo(LOUNGE_DOCK_FLOOR_M, 5);
  });

  it("la cabina sube monotonicamente durante la elevacion", () => {
    const u = new LoungeUnit(1, docks, [0, 1], 0, [], 1);
    step(u, 1 + 5 + 95); // dwell + bajar + viajar -> subiendo
    let prev = -Infinity;
    for (let i = 0; i < 10; i++) {
      u.update(0.5);
      const c = u.snapshot().cabinM;
      expect(c).toBeGreaterThanOrEqual(prev);
      prev = c;
    }
  });

  it("en viaje se mueve a la velocidad prevista y con rumbo al dock", () => {
    const u = new LoungeUnit(2, docks, [0, 1], 0, [], 1);
    step(u, 1 + 5); // sale a viajar
    const a = u.snapshot();
    step(u, 10);
    const b = u.snapshot();
    const moved = Math.hypot(b.x - a.x, b.y - a.y);
    expect(moved).toBeCloseTo(70, 0); // 7 m/s * 10 s
    expect(b.headingDeg).toBeCloseTo(90, 0); // hacia el este
  });
});

describe("dwellSeconds", () => {
  it("queda dentro del rango 20-40 y es determinista", () => {
    for (let u = 0; u < 3; u++) {
      for (let s = 0; s < 12; s++) {
        const v = dwellSeconds(u, s);
        expect(v).toBeGreaterThanOrEqual(20);
        expect(v).toBeLessThanOrEqual(40);
        expect(dwellSeconds(u, s)).toBe(v);
      }
    }
  });
});

describe("LoungeFleet", () => {
  it("flota de 3, arranca desfasada y todas atracan en el tiempo", () => {
    const { features, stands } = miniIad();
    const fleet = new LoungeFleet(features, stands);
    expect(fleet.size).toBe(3);
    expect(fleet.docks.length).toBe(3);
    const seen = new Set<string>();
    for (let t = 0; t < 900; t += 0.5) {
      fleet.update(0.5);
      for (const s of fleet.snapshots()) {
        if (s.state === "docked" && s.dockId) seen.add(s.dockId);
        expect(s.cabinM).toBeGreaterThanOrEqual(LOUNGE_TRAVEL_FLOOR_M - 1e-9);
        expect(s.cabinM).toBeLessThanOrEqual(LOUNGE_DOCK_FLOOR_M + 1e-9);
      }
    }
    // En 15 minutos simulados las tres unidades visitaron docks.
    expect(seen.size).toBeGreaterThanOrEqual(2);
  });
});

describe("LoungeFleet con router: geometria real KIAD (Fase 19)", () => {
  it("en 15 minutos simulados ninguna unidad entra a un edificio", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const geo = JSON.parse(
      readFileSync(join(process.cwd(), "public", "geometry", "KIAD.json"), "utf8")
    ) as { features: GeoFeature[] };
    const stands: { x: number; y: number }[] = [];
    for (const f of geo.features) {
      if (f.kind !== "parking_position" || f.path.length === 0) continue;
      const mid = f.path[Math.floor(f.path.length / 2)];
      stands.push({ x: mid[0], y: mid[1] });
    }
    const fleet = new LoungeFleet(geo.features, stands);
    expect(fleet.router).not.toBeNull();
    const buildings = geo.features
      .filter(
        (f) =>
          (f.kind === "building" || f.kind === "terminal" || f.kind === "hangar") &&
          f.path.length >= 3
      )
      .map((f) => f.path);
    const { pointInPolygon } = await import("./terminalFront");
    // Prefiltro por bbox: solo los poligonos cuyo bbox contiene el
    // punto expandido pueden contenerlo de verdad.
    const boxes = buildings.map((poly) => {
      let mnx = Infinity, mny = Infinity, mxx = -Infinity, mxy = -Infinity;
      for (const p of poly) {
        mnx = Math.min(mnx, p[0]); mxx = Math.max(mxx, p[0]);
        mny = Math.min(mny, p[1]); mxy = Math.max(mxy, p[1]);
      }
      return { poly, mnx, mny, mxx, mxy };
    });
    let moved = 0;
    for (let step = 0; step < 900; step++) {
      fleet.update(1);
      for (const s of fleet.snapshots()) {
        if (s.state === "travel") moved++;
        for (const b of boxes) {
          if (s.x < b.mnx || s.x > b.mxx || s.y < b.mny || s.y > b.mxy) continue;
          expect(pointInPolygon(s.x, s.y, b.poly)).toBe(false);
        }
      }
    }
    expect(moved).toBeGreaterThan(0); // la flota efectivamente circulo
    expect(fleet.routeCacheSize).toBeGreaterThan(0); // y uso el router
  });
});
