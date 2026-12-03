import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error modulo .mjs sin tipos
import { clipRing, dropLooseWater, joinRings } from "../../scripts/geometry-extras.mjs";
// @ts-expect-error modulo .mjs sin tipos
import { buildTaxiGraph } from "../../scripts/build-taxi-graph.mjs";
// @ts-expect-error modulo .mjs sin tipos
import { taxiGaps } from "../../scripts/check-geometry.mjs";
import { stationOf } from "./heroes";
import { HeroKit, type P2 } from "./heroes/kit";
import { terminalDomes, towerFromParts } from "./heroes/models";
import { joinLines, planLife } from "./life";
import { pointInPolygon } from "./terminalFront";
import type { GeoFeature } from "./types";

const geo = (icao: string): GeoFeature[] =>
  JSON.parse(readFileSync(new URL(`../public/geometry/${icao}.json`, import.meta.url), "utf8")).features;
const feat = (kind: string, path: P2[], extra: Partial<GeoFeature> = {}): GeoFeature =>
  ({ kind, ref: null, name: null, width: null, path, polygon: true, ...extra });

describe("agua (Fase 24)", () => {
  it("clipRing recorta al cuadrado y deja lo de adentro igual", () => {
    expect(clipRing([[-1, -1], [1, -1], [1, 1], [-1, 1]], 5)).toHaveLength(4);
    const cut = clipRing([[-20, -1], [20, -1], [20, 1], [-20, 1]], 5) as P2[];
    expect(Math.max(...cut.map((p) => p[0]))).toBe(5);
    expect(Math.min(...cut.map((p) => p[0]))).toBe(-5);
  });

  it("joinRings arma un anillo por cuerpo y descarta lo abierto", () => {
    const rings = joinRings([[1, 2, 3], [3, 4, 1], [10, 11, 12, 10], [20, 21, 22]]) as number[][];
    expect(rings).toHaveLength(2);
    expect(rings.every((r) => r[0] === r.at(-1))).toBe(true);
  });

  it("dropLooseWater saca lineas sueltas e islas repetidas", () => {
    const isle: P2[] = [[0, 0], [1, 0], [1, 1], [0, 0]];
    const pond: P2[] = [[9, 9], [8, 9], [8, 8], [9, 9]];
    const base = [feat("water", isle), feat("water", pond), feat("water", [[0, 0], [5, 5]], { polygon: false }), feat("grass", isle)];
    const left = dropLooseWater(base, [feat("land", isle)]) as GeoFeature[];
    expect(left.map((f) => f.kind)).toEqual(["water", "grass"]);
    expect(left[0].path).toBe(pond);
  });

  it("el Potomac rodea al aeropuerto y no tapa las pistas", () => {
    const dca = geo("KDCA");
    const water = dca.filter((f) => f.kind === "water" && f.polygon);
    const wet = (x: number, y: number) => water.some((f) => pointInPolygon(x, y, f.path));
    expect(wet(1300, 0)).toBe(true);
    for (const r of dca.filter((f) => f.kind === "runway")) for (const p of r.path) expect(wet(p[0], p[1])).toBe(false);
  });

  it("los arboles crecen en la isla y no en el agua", () => {
    const sq = (a: number, b: number): P2[] => [[a, a], [b, a], [b, b], [a, b], [a, a]];
    const { trees } = planLife([
      feat("apron", sq(-300, 300)), feat("water", sq(-200, 200)), feat("land", sq(-60, 60)), feat("forest", sq(-150, 150)),
    ]);
    // La plataforma de prueba tapa todo: sin ella no hay extension del mapa.
    expect(trees).toHaveLength(0);
    const open = planLife([
      feat("apron", sq(400, 420)), feat("apron", sq(-420, -400)), feat("water", sq(-200, 200)),
      feat("land", sq(-60, 60)), feat("forest", sq(-150, 150)),
    ]).trees;
    expect(open.length).toBeGreaterThan(20);
    expect(open.every((t) => Math.abs(t.x) < 62 && Math.abs(t.y) < 62)).toBe(true);
  });
});

describe("modelos de DCA (Fase 24)", () => {
  it("las cupulas van sobre la espina de la Terminal 2", () => {
    const paths = geo("KDCA").filter((f) => f.kind === "terminal" && f.name === "Terminal 2").map((f) => f.path);
    expect(paths).toHaveLength(2);
    const n = terminalDomes(new HeroKit(), paths, 16);
    expect(n).toBeGreaterThan(36);
    expect(n).toBeLessThan(100);
  });

  it("un fuste que llega arriba no es todo vidrio", () => {
    const kit = new HeroKit();
    towerFromParts(kit, [feat("part", [[0, 0], [8, 0], [8, 8], [0, 8], [0, 0]], { height: 54, minHeight: 0 })]);
    const tall = kit.solid.map((g) => { g.computeBoundingBox(); return g.boundingBox!; });
    expect(tall.some((b) => b.min.y === 0 && b.max.y === 45)).toBe(true);
  });

  it("la estacion usa los andenes elevados: dos en DCA, uno en IAD", () => {
    expect(stationOf(geo("KDCA"))?.offs).toHaveLength(2);
    expect(stationOf(geo("KIAD"))?.offs).toEqual([0]);
  });

  it("joinLines une lo que sigue derecho y no el desvio", () => {
    expect(joinLines([[[0, 0], [10, 0]], [[20, 0], [10, 0]], [[10, 0], [10, 10]]])).toHaveLength(2);
  });

  it("todos los stands de DCA llegan al rodaje (Fase 26)", () => {
    const geometry = JSON.parse(readFileSync(new URL("../public/geometry/KDCA.json", import.meta.url), "utf8"));
    const graph = buildTaxiGraph(geometry);
    expect(graph.standLinks).toBeGreaterThan(50);
    const gaps = taxiGaps(geometry, graph);
    expect(gaps.components).toBe(1);
    expect(gaps.stands).toEqual([]);
    // El archivo servido es el mismo que arma el script.
    const served = JSON.parse(readFileSync(new URL("../public/geometry/KDCA-taxi.json", import.meta.url), "utf8"));
    expect(served.edges.length).toBe(graph.edges.length);
  });

  it("el metro de DCA corre", () => {
    const { trains } = planLife(geo("KDCA"));
    expect(trains.length).toBeGreaterThan(0);
    expect(trains.some((t) => t.stop !== null)).toBe(true);
  });
});
