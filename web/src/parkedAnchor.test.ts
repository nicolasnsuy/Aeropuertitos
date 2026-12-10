import { describe, expect, it } from "vitest";
import {
  NOSE_GEAR_FROM_NOSE_FRAC,
  noseGearPoint,
  noseTipPoint,
  parkedAnchorTransform,
  shouldKeepStandLock,
} from "./parkedAnchor";

// Avion tipo regional (E175): 31,7 m. Factor Grande: 1,35.
const L = 31.7;
const F = 1.35;

describe("parkedAnchorTransform (Fase 10.1)", () => {
  it("en el aire no toca la posicion", () => {
    const r = parkedAnchorTransform({
      x: 100, y: 200, headingDeg: 90, ground: false,
      lengthM: L, sizeF: F, stand: { x: 100, y: 200 },
    });
    expect(r).toEqual({ x: 100, y: 200, snapped: false });
  });

  it("sin rumbo o con datos rotos devuelve el punto tal cual", () => {
    const base = { x: 5, y: 6, ground: true, lengthM: L, sizeF: F, stand: null };
    expect(parkedAnchorTransform({ ...base, headingDeg: null })).toEqual({ x: 5, y: 6, snapped: false });
    expect(parkedAnchorTransform({ ...base, headingDeg: NaN })).toEqual({ x: 5, y: 6, snapped: false });
    expect(parkedAnchorTransform({ ...base, headingDeg: 0, lengthM: 0 })).toEqual({ x: 5, y: 6, snapped: false });
  });

  it("con stand: el tren de morro queda EXACTO en el punto del stand", () => {
    const stand = { x: 1000, y: -500 };
    for (const headingDeg of [0, 45, 90, 183, 270]) {
      const r = parkedAnchorTransform({
        x: 990, y: -480, headingDeg, ground: true,
        lengthM: L, sizeF: F, stand,
      });
      expect(r.snapped).toBe(true);
      const [gx, gy] = noseGearPoint(r.x, r.y, headingDeg, L, F);
      expect(gx).toBeCloseTo(stand.x, 6);
      expect(gy).toBeCloseTo(stand.y, 6);
    }
  });

  it("con stand: el morro sobresale del punto solo la distancia fisica morro-tren", () => {
    // Regresion de la captura: antes el centro iba en el punto y el
    // morro sobresalia MEDIO avion dibujado (0,5 * L * F = 21,4 m).
    // Ahora sobresale 0,14 * L * F = 6,0 m: el tren manda.
    const stand = { x: 0, y: 0 };
    const r = parkedAnchorTransform({
      x: 3, y: 2, headingDeg: 0, ground: true, lengthM: L, sizeF: F, stand,
    });
    const [tx, ty] = noseTipPoint(r.x, r.y, 0, L, F);
    const overshoot = Math.hypot(tx - stand.x, ty - stand.y);
    expect(overshoot).toBeCloseTo(NOSE_GEAR_FROM_NOSE_FRAC * L * F, 6);
    expect(overshoot).toBeLessThan(0.5 * L * F * 0.4);
  });

  it("el factor de tamano no mueve el tren: crece hacia atras", () => {
    const stand = { x: 100, y: 100 };
    for (const sizeF of [1, 1.35, 1.7]) {
      const r = parkedAnchorTransform({
        x: 90, y: 90, headingDeg: 90, ground: true, lengthM: L, sizeF, stand,
      });
      const [gx, gy] = noseGearPoint(r.x, r.y, 90, L, sizeF);
      expect(gx).toBeCloseTo(stand.x, 6);
      expect(gy).toBeCloseTo(stand.y, 6);
    }
    // Y el centro SI se corre hacia atras al crecer el factor
    // (rumbo 90 = este: el centro queda al oeste del stand).
    const big = parkedAnchorTransform({
      x: 90, y: 90, headingDeg: 90, ground: true, lengthM: L, sizeF: 1.7, stand,
    });
    const small = parkedAnchorTransform({
      x: 90, y: 90, headingDeg: 90, ground: true, lengthM: L, sizeF: 1, stand,
    });
    expect(big.x).toBeLessThan(small.x);
  });

  it("sin stand: el punto reportado se trata como el tren de morro", () => {
    const r = parkedAnchorTransform({
      x: 200, y: 300, headingDeg: 180, ground: true,
      lengthM: L, sizeF: 1, stand: null,
    });
    expect(r.snapped).toBe(false);
    const [gx, gy] = noseGearPoint(r.x, r.y, 180, L, 1);
    expect(gx).toBeCloseTo(200, 6);
    expect(gy).toBeCloseTo(300, 6);
    // Rumbo 180 (sur): el centro queda al NORTE del punto reportado.
    expect(r.y).toBeGreaterThan(300);
  });

  it("rumbo norte: el centro queda al sur del stand (el avion mira al norte)", () => {
    const r = parkedAnchorTransform({
      x: 0, y: 0, headingDeg: 0, ground: true, lengthM: L, sizeF: 1,
      stand: { x: 50, y: 50 },
    });
    expect(r.x).toBeCloseTo(50, 6);
    expect(r.y).toBeLessThan(50);
  });

  it("shouldKeepStandLock: mantiene el anclaje ante picos de jitter y suelta al salir", () => {
    expect(shouldKeepStandLock(55, 50, 3, 50, 50)).toBe(true); // jitter 3 kt, 5 m
    expect(shouldKeepStandLock(55, 50, 4.5, 50, 50)).toBe(false); // saliendo (>= 4 kt)
    expect(shouldKeepStandLock(110, 50, 1, 50, 50)).toBe(false); // lejos (> 45 m)
  });
});
