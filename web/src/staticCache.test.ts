import { describe, expect, it } from "vitest";
import { planStatic, type StaticCacheEntry } from "./staticCache";
import type { ViewState } from "./view";

const W = 1600;
const H = 900;
const TILT_F = 0.55;
const KEY = "escena|noche";
const baseView: ViewState = { cx: 0, cy: 0, scale: 0.2, tilt: true };

function cacheOf(view: ViewState): StaticCacheEntry {
  return { key: KEY, view: { ...view } };
}

describe("planStatic (fix de smearing de la Fase 3)", () => {
  it("sin cache o con clave distinta re-renderiza", () => {
    expect(planStatic(null, baseView, KEY, false, W, H, TILT_F).mode).toBe("render");
    expect(planStatic({ key: "otra", view: baseView }, baseView, KEY, false, W, H, TILT_F).mode).toBe("render");
  });

  it("vista identica pega 1:1 sin transformacion", () => {
    const p = planStatic(cacheOf(baseView), baseView, KEY, false, W, H, TILT_F);
    expect(p).toEqual({ mode: "blit", tx: 0, ty: 0, ratio: 1 });
  });

  it("pan puro (misma escala) pega trasladado", () => {
    const moved: ViewState = { ...baseView, cx: 300, cy: -120 };
    const p = planStatic(cacheOf(baseView), moved, KEY, false, W, H, TILT_F);
    expect(p.mode).toBe("blit");
    if (p.mode === "blit") {
      expect(p.ratio).toBe(1);
      expect(p.tx).toBeCloseTo(-300 * 0.2);
      expect(p.ty).toBeCloseTo(-(-120) * 0.2 * TILT_F * -1);
    }
  });

  it("zoom moderado durante la interaccion pega escalado (con fondo fresco debajo)", () => {
    const zoomed: ViewState = { ...baseView, scale: 0.26 };
    const p = planStatic(cacheOf(baseView), zoomed, KEY, false, W, H, TILT_F);
    expect(p.mode).toBe("blit");
    if (p.mode === "blit") expect(p.ratio).toBeCloseTo(1.3);
  });

  it("zoom extremo re-renderiza en vez de estirar la imagen", () => {
    const zoomedOut: ViewState = { ...baseView, scale: 0.08 }; // ratio 0.4
    expect(planStatic(cacheOf(baseView), zoomedOut, KEY, false, W, H, TILT_F).mode).toBe("render");
    const zoomedIn: ViewState = { ...baseView, scale: 0.5 }; // ratio 2.5
    expect(planStatic(cacheOf(baseView), zoomedIn, KEY, false, W, H, TILT_F).mode).toBe("render");
  });

  it("pan mayor al 45% del viewport re-renderiza", () => {
    const far: ViewState = { ...baseView, cx: 5000 }; // 1000 px de desplazamiento
    expect(planStatic(cacheOf(baseView), far, KEY, false, W, H, TILT_F).mode).toBe("render");
  });

  it("con la vista asentada re-renderiza para nitidez exacta", () => {
    const zoomed: ViewState = { ...baseView, scale: 0.26 };
    expect(planStatic(cacheOf(baseView), zoomed, KEY, true, W, H, TILT_F).mode).toBe("render");
  });
});
