import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
// @ts-expect-error modulo .mjs sin tipos
import { checkGeometry, taxiGaps } from "../../scripts/check-geometry.mjs";
// @ts-expect-error modulo .mjs sin tipos
import { mergeRunways } from "../../scripts/geometry-extras.mjs";
import { FINE_ENTER_SCALE, FINE_EXIT_SCALE, fineRange, nextFineActive } from "./gl/groundTiles";
import { paintedIslands, runwayEndLabels, standBoxes, taxiRuns } from "./inkGround";
import type { GeoFeature } from "./types";

const feat = (kind: string, path: [number, number][], extra: Partial<GeoFeature> = {}): GeoFeature =>
  ({ kind, ref: null, name: null, width: null, path, polygon: false, ...extra });
const square = (x: number, y: number, s: number): [number, number][] =>
  [[x, y], [x + s, y], [x + s, y + s], [x, y + s], [x, y]];
const load = (f: string) => JSON.parse(readFileSync(new URL(`../public/geometry/${f}.json`, import.meta.url), "utf8"));

describe("datos de suelo", () => {
  for (const icao of ["KIAD", "KDCA"]) {
    it(`${icao}: sin valores imposibles y con todas las cabeceras alcanzables`, () => {
      const geo = load(icao);
      expect(checkGeometry(geo)).toEqual([]);
      const gaps = taxiGaps(geo, load(`${icao}-taxi`));
      expect(gaps.ends).toEqual([]);
      expect(gaps.mainShare).toBeGreaterThan(0.99);
      if (icao === "KIAD") expect(gaps.stands).toEqual([]);
    });
  }
  it("el control detecta una pista corta y una torre duplicada", () => {
    const errors: string[] = checkGeometry({ features: [
      feat("runway", [[0, 0], [60, 0]], { ref: "04/22" }),
      feat("building", square(0, 0, 12), { name: "Torre de control", polygon: true, height: 60 }),
      feat("building", square(5, 5, 12), { name: "Control Tower", polygon: true, height: 60 }),
      feat("hold", [[0, 0], [26, 0]]),
    ] });
    expect(errors).toHaveLength(2);
  });
  it("une los tramos de una misma pista sin importar su sentido", () => {
    const out = mergeRunways([
      feat("runway", [[0, 0], [1000, 0]], { ref: "09/27" }),
      feat("runway", [[1500, 0], [1000, 0]], { ref: "09/27" }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].path).toEqual([[0, 0], [1000, 0], [1500, 0]]);
  });
});

describe("marcas de tinta", () => {
  it("pinta el hueco chico encerrado y deja el grande como pasto", () => {
    expect(paintedIslands([feat("taxiway", square(0, 0, 60))])).toHaveLength(1);
    expect(paintedIslands([feat("taxiway", square(0, 0, 300))])).toHaveLength(0);
  });
  it("corta el rodaje donde entra a la plataforma", () => {
    const tw = feat("taxiway", [[-100, 50], [-10, 50], [50, 50], [90, 50]]);
    const runs = taxiRuns([tw, feat("apron", square(0, 0, 100), { polygon: true })]).get(tw)!;
    expect(runs.map((r) => r.concrete)).toEqual([false, true]);
  });
  it("el designador va en la punta por la que se entra con ese rumbo", () => {
    expect(runwayEndLabels("01R/19L", 0, 1)).toEqual(["01R", "19L"]);
    expect(runwayEndLabels("01R/19L", 0, -1)).toEqual(["19L", "01R"]);
  });
  it("la trompa del puesto queda del lado del edificio", () => {
    const [box] = standBoxes([
      feat("parking_position", [[0, 10], [0, 60]]),
      feat("terminal", square(-20, -30, 30), { polygon: true }),
    ]);
    expect(box.nose).toEqual([0, 10]);
  });
  it("el nivel fino tiene histeresis y cubre cada tile grueso entero", () => {
    expect(nextFineActive(false, FINE_EXIT_SCALE + 0.1)).toBe(false);
    expect(nextFineActive(true, FINE_EXIT_SCALE + 0.1)).toBe(true);
    expect(nextFineActive(false, FINE_ENTER_SCALE + 0.1)).toBe(true);
    expect(fineRange({ i0: -1, i1: 0, j0: 2, j1: 2 })).toEqual({ i0: -4, i1: 3, j0: 8, j1: 11 });
  });
});
