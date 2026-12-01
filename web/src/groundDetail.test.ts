import { describe, expect, it } from "vitest";
import {
  DETAIL_GATES,
  FLOODLIGHT,
  RUBBER_LEN_M,
  SLAB_STEP_M,
  floodlightRadiusM,
  hash01,
  rubberProfile,
  rubberWidth,
  runwayUsage,
  slabIndexRange,
  slabTone,
  standStain,
  valueNoise,
} from "./groundDetail";

describe("hash01", () => {
  it("es determinista y queda en [0, 1)", () => {
    for (const [x, y] of [[0, 0], [100.4, -50.2], [-999, 12345]] as const) {
      const v = hash01(x, y, 3);
      expect(v).toBe(hash01(x, y, 3));
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
  it("distintas semillas dan valores distintos en general", () => {
    expect(hash01(10, 10, 1)).not.toBe(hash01(10, 10, 2));
  });
});

describe("rubberProfile", () => {
  it("es 0 fuera de la zona y en el umbral mismo", () => {
    expect(rubberProfile(0)).toBe(0);
    expect(rubberProfile(-5)).toBe(0);
    expect(rubberProfile(RUBBER_LEN_M)).toBe(0);
    expect(rubberProfile(RUBBER_LEN_M + 100)).toBe(0);
  });
  it("sube, mesetea y cae con el maximo en la zona de frenado", () => {
    expect(rubberProfile(300)).toBe(1);
    expect(rubberProfile(100)).toBeGreaterThan(rubberProfile(30));
    expect(rubberProfile(100)).toBeLessThan(1);
    expect(rubberProfile(800)).toBeGreaterThan(0);
    expect(rubberProfile(800)).toBeLessThan(rubberProfile(500));
  });
  it("es monotona creciente entre 40 y 160 m", () => {
    let prev = -1;
    for (let d = 40; d <= 160; d += 10) {
      const v = rubberProfile(d);
      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
});

describe("rubberWidth y runwayUsage", () => {
  it("el ancho queda en rangos de huella reales", () => {
    for (let d = 0; d <= 900; d += 50) {
      const w = rubberWidth(d);
      expect(w).toBeGreaterThanOrEqual(5);
      expect(w).toBeLessThanOrEqual(13);
    }
  });
  it("el uso por pista es determinista y queda en [0.55, 1]", () => {
    for (const ref of ["01R/19L", "12/30", "01/19", null]) {
      const u = runwayUsage(ref);
      expect(u).toBe(runwayUsage(ref));
      expect(u).toBeGreaterThanOrEqual(0.55);
      expect(u).toBeLessThanOrEqual(1);
    }
  });
});

describe("losas", () => {
  it("slabIndexRange cubre el rango con el paso dado", () => {
    const [i0, i1] = slabIndexRange(-10, 20);
    expect(i0 * SLAB_STEP_M).toBeLessThanOrEqual(-10);
    expect((i1 + 1) * SLAB_STEP_M).toBeGreaterThanOrEqual(20);
  });
  it("slabTone es determinista y queda en [-1, 1]", () => {
    for (let i = -5; i < 5; i++) {
      const t = slabTone(i, 3, 11);
      expect(t).toBe(slabTone(i, 3, 11));
      expect(Math.abs(t)).toBeLessThanOrEqual(1);
    }
  });
});

describe("valueNoise", () => {
  it("queda en [0, 1) y es continua entre celdas vecinas", () => {
    for (let x = -500; x <= 500; x += 37) {
      const v = valueNoise(x, 120);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
    const a = valueNoise(100, 100);
    const b = valueNoise(101, 100);
    expect(Math.abs(a - b)).toBeLessThan(0.05);
  });
});

describe("standStain y compuertas", () => {
  it("la mancha es determinista y sobria", () => {
    const s = standStain(172, -306);
    expect(s).toEqual(standStain(172, -306));
    expect(s.r).toBeGreaterThanOrEqual(6);
    expect(s.r).toBeLessThanOrEqual(11);
    expect(s.alpha).toBeGreaterThanOrEqual(0.14);
    expect(s.alpha).toBeLessThanOrEqual(0.26);
  });
  it("las compuertas estan ordenadas de amplio a cercano", () => {
    expect(DETAIL_GATES.GRASS_PATCH).toBeLessThan(DETAIL_GATES.RUBBER);
    expect(DETAIL_GATES.RUBBER).toBeLessThan(DETAIL_GATES.PATCH);
    expect(DETAIL_GATES.STAIN).toBeLessThan(DETAIL_GATES.JOINT);
    expect(DETAIL_GATES.JOINT).toBeLessThan(DETAIL_GATES.LEADIN);
  });
});

describe("floodlight nocturno (Fase 12)", () => {
  it("los alfas son sobrios (luz que se lee sin tapar marcas)", () => {
    expect(FLOODLIGHT.STAND_ALPHA).toBeGreaterThan(0.1);
    expect(FLOODLIGHT.STAND_ALPHA).toBeLessThan(0.25);
    expect(FLOODLIGHT.TERMINAL_ALPHA).toBeGreaterThan(FLOODLIGHT.STAND_ALPHA);
    expect(FLOODLIGHT.TERMINAL_ALPHA).toBeLessThan(0.3);
    expect(FLOODLIGHT.STAND_RADIUS_M).toBeGreaterThanOrEqual(35);
    expect(FLOODLIGHT.STAND_RADIUS_M).toBeLessThanOrEqual(60);
  });
  it("el radio de terminal crece con el area y queda acotado", () => {
    expect(floodlightRadiusM(0)).toBe(FLOODLIGHT.TERMINAL_RADIUS_MIN_M);
    expect(floodlightRadiusM(3600)).toBeCloseTo(55, 0);
    expect(floodlightRadiusM(10000)).toBeCloseTo(90, 0);
    expect(floodlightRadiusM(100000)).toBe(FLOODLIGHT.TERMINAL_RADIUS_MAX_M);
    expect(floodlightRadiusM(-50)).toBe(FLOODLIGHT.TERMINAL_RADIUS_MIN_M);
  });
});
