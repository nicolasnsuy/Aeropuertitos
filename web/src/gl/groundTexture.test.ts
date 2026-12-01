import { describe, expect, it } from "vitest";
import type { GeoFeature } from "../types";
import { REGIONAL_BASE_MAX_PX, baseTextureMaxPx, groundExtent, texturePlan } from "./groundTexture";

function feat(kind: string, path: [number, number][]): GeoFeature {
  return { kind, ref: null, name: null, width: null, path, polygon: false };
}

describe("groundExtent", () => {
  it("usa solo los kinds del campo de vuelo y aplica el padding", () => {
    const features = [
      feat("runway", [[-100, -200], [100, 200]]),
      feat("road", [[-9000, -9000], [9000, 9000]]), // fuera: no cuenta
      feat("building", [[-5000, 0], [5000, 0]]), // building no cuenta (van prismas)
    ];
    const ext = groundExtent(features, 250);
    expect(ext).not.toBeNull();
    expect(ext!.minX).toBeCloseTo(-350);
    expect(ext!.maxX).toBeCloseTo(350);
    expect(ext!.minY).toBeCloseTo(-450);
    expect(ext!.maxY).toBeCloseTo(450);
  });

  it("sin features del campo devuelve null", () => {
    expect(groundExtent([feat("road", [[0, 0], [1, 1]])] )).toBeNull();
    expect(groundExtent([])).toBeNull();
  });
});

describe("texturePlan", () => {
  it("capa el lado largo a 4096 px y reporta metros por pixel", () => {
    const plan = texturePlan({ minX: 0, maxX: 8000, minY: 0, maxY: 4000 });
    expect(plan.widthPx).toBe(4096);
    expect(plan.heightPx).toBe(2048);
    expect(plan.metersPerPixel).toBeCloseTo(8000 / 4096);
    expect(plan.centerX).toBeCloseTo(4000);
    expect(plan.centerY).toBeCloseTo(2000);
  });

  it("respeta un maximo custom", () => {
    const plan = texturePlan({ minX: 0, maxX: 1000, minY: 0, maxY: 1000 }, 500);
    expect(plan.widthPx).toBe(500);
    expect(plan.ppm).toBeCloseTo(0.5);
  });
});

describe("baseTextureMaxPx (Fase 11: dos placas residentes)", () => {
  it("con una sola placa manda el tope de calidad, sin cambios", () => {
    expect(baseTextureMaxPx(4096, 1)).toBe(4096);
    expect(baseTextureMaxPx(3072, 1)).toBe(3072);
    expect(baseTextureMaxPx(2048, 1)).toBe(2048);
  });

  it("con dos placas cada base se capa a 2048 (memoria de GPU en la Pi)", () => {
    expect(REGIONAL_BASE_MAX_PX).toBe(2048);
    expect(baseTextureMaxPx(4096, 2)).toBe(2048);
    expect(baseTextureMaxPx(3072, 2)).toBe(2048);
    // Un tope de calidad ya menor (Baja: 2048) no sube nunca.
    expect(baseTextureMaxPx(2048, 2)).toBe(2048);
    expect(baseTextureMaxPx(1024, 2)).toBe(1024);
  });
});
