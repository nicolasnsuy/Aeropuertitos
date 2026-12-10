import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { modelParams } from "./gl/modelParams";
import {
  PUSHBACK_SEC,
  PushbackTracker,
  SERVICE_BASE_SEC,
  SERVICE_STAGGER_MAX_SEC,
  isOnRunway,
  pathCrossesAnyBuilding,
  placementsFor,
  roadPosition,
  segmentCrossesPolygon,
  selectServiceRoads,
  selectServiceSets,
  serviceKindVisible,
  serviceKindsFor,
  sizeClass,
  staggerSec,
  vehiclePlacement,
} from "./servicePlan";
import type { GeoFeature, Geometry } from "./types";

const wide = modelParams("B789", "A5", "UAL");
const narrow = modelParams("B738", "A3", "AAL");
const regional = modelParams("E75L", "A2", "RPA");
const turbo = modelParams("AT76", "A2", "FDX");

describe("composicion del set por tamanio", () => {
  it("widebody: equipaje, catering, combustible y cinta", () => {
    expect(sizeClass(wide)).toBe("wide");
    expect(serviceKindsFor(wide)).toEqual(["baggage", "catering", "fuel", "belt"]);
  });

  it("narrowbody: set completo tambien", () => {
    expect(sizeClass(narrow)).toBe("narrow");
    expect(serviceKindsFor(narrow)).toEqual(["baggage", "catering", "fuel", "belt"]);
  });

  it("regional: sin catering ni combustible", () => {
    expect(sizeClass(regional)).toBe("regional");
    expect(serviceKindsFor(regional)).toEqual(["baggage", "belt"]);
  });

  it("turbohelice: solo el tren de equipaje", () => {
    expect(sizeClass(turbo)).toBe("turboprop");
    expect(serviceKindsFor(turbo)).toEqual(["baggage"]);
  });
});

describe("ubicaciones relativas al avion", () => {
  // Avion apuntando al norte (rumbo 0): derecha = este (+x).
  const ac = { x: 100, y: 200, headingDeg: 0 };

  it("catering y equipaje van del lado derecho, combustible del izquierdo", () => {
    const cat = vehiclePlacement("catering", ac, wide);
    const bag = vehiclePlacement("baggage", ac, wide);
    const fuel = vehiclePlacement("fuel", ac, wide);
    expect(cat.x).toBeGreaterThan(ac.x);
    expect(bag.x).toBeGreaterThan(ac.x);
    expect(fuel.x).toBeLessThan(ac.x);
  });

  it("catering va trasero y la cinta delantera", () => {
    const cat = vehiclePlacement("catering", ac, wide);
    const belt = vehiclePlacement("belt", ac, wide);
    expect(cat.y).toBeLessThan(ac.y); // rumbo norte: trasero = -y
    expect(belt.y).toBeGreaterThan(ac.y);
  });

  it("con rumbo este (90) los lados rotan con el avion", () => {
    const east = { x: 0, y: 0, headingDeg: 90 };
    const cat = vehiclePlacement("catering", east, wide);
    const fuel = vehiclePlacement("fuel", east, wide);
    // Rumbo este: derecha = sur (-y), izquierda = norte (+y).
    expect(cat.y).toBeLessThan(0);
    expect(fuel.y).toBeGreaterThan(0);
  });

  it("placementsFor devuelve una ubicacion por tipo del set", () => {
    const ps = placementsFor(ac, regional);
    expect(ps.map((p) => p.kind)).toEqual(["baggage", "belt"]);
  });
});

describe("aparicion escalonada", () => {
  it("el escalon es determinista y queda entre 0 y el maximo", () => {
    for (const ref of ["A1", "B64", "D14", "C7"]) {
      for (const kind of ["baggage", "catering", "fuel", "belt"] as const) {
        const s = staggerSec(ref, kind);
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(SERVICE_STAGGER_MAX_SEC);
        expect(staggerSec(ref, kind)).toBe(s);
      }
    }
  });

  it("nada es visible antes de la base de 15 s", () => {
    expect(serviceKindVisible(SERVICE_BASE_SEC - 1, "A1", "baggage")).toBe(false);
    expect(serviceKindVisible(SERVICE_BASE_SEC + SERVICE_STAGGER_MAX_SEC, "A1", "baggage")).toBe(true);
    expect(serviceKindVisible(SERVICE_BASE_SEC + SERVICE_STAGGER_MAX_SEC, "D14", "fuel")).toBe(true);
  });
});

describe("tope de sets simultaneos", () => {
  it("ganan los mas cercanos al centro de la vista", () => {
    const cands = [
      { key: "lejos", distM: 900 },
      { key: "cerca", distM: 50 },
      { key: "medio", distM: 300 },
    ];
    expect([...selectServiceSets(cands, 2)].sort()).toEqual(["cerca", "medio"]);
  });

  it("tope 0 = ningun set (calidad Baja)", () => {
    expect(selectServiceSets([{ key: "x", distM: 1 }], 0).size).toBe(0);
  });
});

describe("PushbackTracker", () => {
  it("sin set previo no hay remolcador", () => {
    const t = new PushbackTracker();
    expect(t.update(false, true, 1000)).toBe(false);
  });

  it("con set, al moverse aparece y se suelta a los PUSHBACK_SEC", () => {
    const t = new PushbackTracker();
    expect(t.update(true, false, 0)).toBe(false); // estacionado: se arma
    expect(t.update(false, true, 1000)).toBe(true); // empieza a moverse
    expect(t.update(false, true, 1000 + PUSHBACK_SEC * 1000 - 1)).toBe(true);
    expect(t.update(false, true, 1000 + PUSHBACK_SEC * 1000 + 1)).toBe(false);
  });

  it("si el avion se detiene el remolcador se suelta", () => {
    const t = new PushbackTracker();
    t.update(true, false, 0);
    expect(t.update(false, true, 1000)).toBe(true);
    expect(t.update(false, false, 2000)).toBe(false);
  });
});

describe("selectServiceRoads", () => {
  function road(path: [number, number][]): GeoFeature {
    return { kind: "road", ref: null, name: null, width: null, path, polygon: false };
  }

  it("elige rutas largas junto a los stands y descarta las lejanas", () => {
    const stands = [
      { x: 0, y: 0 },
      { x: 500, y: 100 },
    ];
    const features: GeoFeature[] = [
      road([
        [0, 50],
        [400, 50],
      ]), // 400 m, punto medio junto a stands
      road([
        [5000, 5000],
        [5600, 5000],
      ]), // larga pero lejana
      road([
        [0, 60],
        [100, 60],
      ]), // corta (<250 m)
    ];
    const roads = selectServiceRoads(features, stands);
    expect(roads.length).toBe(1);
    expect(roads[0].len).toBeCloseTo(400, 0);
  });

  it("roadPosition interpola y da el rumbo del tramo", () => {
    const [r] = selectServiceRoads(
      [
        road([
          [0, 0],
          [0, 150],
          [0, 300],
        ]),
      ],
      [{ x: 0, y: 150 }]
    );
    const pos = roadPosition(r, 150);
    expect(pos.x).toBeCloseTo(0, 5);
    expect(pos.y).toBeCloseTo(150, 5);
    expect(pos.headingDeg).toBeCloseTo(0, 5); // hacia el norte
  });
});

describe("selectServiceRoads: geometria real (Fase 19)", () => {
  // Las camionetas comparten el defecto de los lounges si su calle
  // cruza un edificio: en la geometria real de ambos aeropuertos
  // habia calles asi (KIAD 2 tramos, KDCA 3). La seleccion ahora
  // descarta toda calle que cruce un poligono de edificio.
  function load(icao: string): Geometry {
    return JSON.parse(
      readFileSync(join(process.cwd(), "public", "geometry", `${icao}.json`), "utf8")
    ) as Geometry;
  }

  for (const icao of ["KIAD", "KDCA"]) {
    it(`${icao}: ninguna calle de servicio elegida cruza un edificio`, () => {
      const geo = load(icao);
      const stands: { x: number; y: number }[] = [];
      for (const f of geo.features) {
        if (f.kind !== "parking_position" || f.path.length === 0) continue;
        const mid = f.path[Math.floor(f.path.length / 2)];
        stands.push({ x: mid[0], y: mid[1] });
      }
      const roads = selectServiceRoads(geo.features, stands);
      expect(roads.length).toBeGreaterThan(0);
      const buildings = geo.features
        .filter(
          (f) =>
            (f.kind === "building" || f.kind === "terminal" || f.kind === "hangar") &&
            f.path.length >= 3
        )
        .map((f) => f.path);
      for (const r of roads) {
        expect(pathCrossesAnyBuilding(r.path, buildings)).toBe(false);
      }
    });
  }

  it("segmentCrossesPolygon: cruzar, tocar por fuera y contener", () => {
    const poly: [number, number][] = [
      [0, 0],
      [10, 0],
      [10, 10],
      [0, 10],
    ];
    expect(segmentCrossesPolygon([-5, 5], [15, 5], poly)).toBe(true);
    expect(segmentCrossesPolygon([-5, -5], [-1, -1], poly)).toBe(false);
    expect(segmentCrossesPolygon([2, 2], [3, 3], poly)).toBe(true); // dentro
    expect(segmentCrossesPolygon([20, 2], [30, 3], poly)).toBe(false);
  });

  it("isOnRunway: bloquea servicio sobre la pista y permite stands remotos en plataforma", () => {
    const rw = {
      kind: "runway",
      width: 45,
      polygon: false,
      path: [
        [0, 0],
        [1000, 0],
      ] as [number, number][],
    };
    expect(isOnRunway(500, 0, [rw])).toBe(true); // eje de pista
    expect(isOnRunway(500, 30, [rw])).toBe(true); // franja de seguridad (22.5 + 12 = 34.5 m)
    expect(isOnRunway(500, 120, [rw])).toBe(false); // posicion remota en plataforma
  });
});
