import { describe, expect, it } from "vitest";
import { TIER_PARAMS, fpsGateAllows, nextAutoTier, stepDownTier, stepUpTier } from "./quality";

describe("TIER_PARAMS (mapeo de escalones)", () => {
  it("alta: pixelRatio 2, sombras 4096, 60 fps, textura 4096, MSAA 4", () => {
    const p = TIER_PARAMS.alta;
    expect(p.pixelRatioCap).toBe(2);
    expect(p.shadowMapSize).toBe(4096);
    expect(p.fpsCap).toBe(60);
    expect(p.inkSamples).toBe(4);
    expect(p.inkDprFloor).toBe(2);
    expect(p.groundTextureMaxPx).toBe(4096);
    expect(p.aircraftShadows).toBe(true);
  });
  it("media: pixelRatio 1.5, sombras 1024, 60 fps, textura 3072 (Fase 17)", () => {
    const p = TIER_PARAMS.media;
    expect(p.pixelRatioCap).toBe(1.5);
    expect(p.shadowMapSize).toBe(1024);
    expect(p.fpsCap).toBe(60);
    expect(p.groundTextureMaxPx).toBe(3072);
  });
  it("presupuestos Fase 17: FULL, tiles, cache y lateral por escalon", () => {
    expect(TIER_PARAMS.alta.fullLodCap).toBe(64);
    expect(TIER_PARAMS.media.fullLodCap).toBe(28);
    expect(TIER_PARAMS.baja.fullLodCap).toBe(-1);
    expect(TIER_PARAMS.alta.groundTileCap).toBe(40);
    expect(TIER_PARAMS.media.groundTileCap).toBe(20);
    expect(TIER_PARAMS.baja.groundTileCap).toBe(8);
    expect(TIER_PARAMS.alta.textureCacheMB).toBe(256);
    expect(TIER_PARAMS.media.textureCacheMB).toBe(160);
    expect(TIER_PARAMS.baja.textureCacheMB).toBe(48);
    // 2048 en todo escalon con FULL (Media incluida); Baja no tiene
    // FULL y conserva 1024.
    expect(TIER_PARAMS.alta.liverySideMaxPx).toBe(2048);
    expect(TIER_PARAMS.media.liverySideMaxPx).toBe(2048);
    expect(TIER_PARAMS.baja.liverySideMaxPx).toBe(1024);
    // Fase 21: Alta va a la resolucion nativa de la pantalla.
    expect(TIER_PARAMS.alta.pixelRatioCap).toBe(2);
    expect(TIER_PARAMS.media.pixelRatioCap).toBe(1.5);
    expect(TIER_PARAMS.baja.pixelRatioCap).toBe(1);
  });
  it("baja: pixelRatio 1, sombras APAGADAS, 60 fps, textura 2048, sin autos ni vineta", () => {
    const p = TIER_PARAMS.baja;
    expect(p.pixelRatioCap).toBe(1);
    expect(p.shadowMapSize).toBe(0);
    expect(p.fpsCap).toBe(60);
    expect(p.groundTextureMaxPx).toBe(2048);
    expect(p.aircraftShadows).toBe(false);
    expect(p.cars).toBe(false);
    expect(p.vignette).toBe(false);
  });
});


describe("stepUpTier / stepDownTier", () => {
  it("recorre baja <-> media <-> alta y se capa en los extremos", () => {
    expect(stepUpTier("baja")).toBe("media");
    expect(stepUpTier("media")).toBe("alta");
    expect(stepUpTier("alta")).toBe("alta");
    expect(stepDownTier("alta")).toBe("media");
    expect(stepDownTier("media")).toBe("baja");
    expect(stepDownTier("baja")).toBe("baja");
  });
});

describe("nextAutoTier (histéresis del modo automatico)", () => {
  it("con menos de 25 fps baja un escalon de inmediato", () => {
    expect(nextAutoTier("alta", 20, 0)).toEqual({ tier: "media", goodWindows: 0 });
    expect(nextAutoTier("media", 10, 1)).toEqual({ tier: "baja", goodWindows: 0 });
  });
  it("en baja no baja mas aunque los fps sean malos", () => {
    expect(nextAutoTier("baja", 5, 0).tier).toBe("baja");
  });
  it("una sola ventana buena (>55) NO sube: hacen falta dos seguidas", () => {
    const first = nextAutoTier("media", 58, 0);
    expect(first).toEqual({ tier: "media", goodWindows: 1 });
    const second = nextAutoTier(first.tier, 59, first.goodWindows);
    expect(second).toEqual({ tier: "alta", goodWindows: 0 });
  });
  it("una ventana intermedia reinicia el contador de buenas (sin oscilacion)", () => {
    const good = nextAutoTier("media", 58, 0);
    expect(good.goodWindows).toBe(1);
    const mid = nextAutoTier(good.tier, 40, good.goodWindows);
    expect(mid).toEqual({ tier: "media", goodWindows: 0 });
    // tras el reinicio, otra ventana buena sola tampoco alcanza
    const good2 = nextAutoTier(mid.tier, 58, mid.goodWindows);
    expect(good2.tier).toBe("media");
  });
  it("tras bajar por fps malos, una ventana buena no lo devuelve arriba (sin rebote)", () => {
    const down = nextAutoTier("media", 15, 0);
    expect(down.tier).toBe("baja");
    const good = nextAutoTier(down.tier, 58, down.goodWindows);
    expect(good.tier).toBe("baja");
    expect(good.goodWindows).toBe(1);
  });
  it("en alta con fps buenos se queda en alta", () => {
    const s = nextAutoTier("alta", 60, 1);
    expect(s.tier).toBe("alta");
    expect(s.goodWindows).toBe(0);
  });
  it("fps no finitos no cambian nada", () => {
    expect(nextAutoTier("media", Number.NaN, 1)).toEqual({ tier: "media", goodWindows: 0 });
  });
});



describe("fpsGateAllows (compuerta de FPS, fix Fase 6.1)", () => {
  it("el primer frame siempre dibuja (lastDraw 0), sea cual sea el tope", () => {
    expect(fpsGateAllows(0, 1000, 30)).toBe(true);
    expect(fpsGateAllows(0, 1000, 60)).toBe(true);
    expect(fpsGateAllows(0, 16, 30)).toBe(true);
  });
  it("respeta el tope: antes del intervalo no, al llegar si", () => {
    const t0 = 10_000;
    // 30 fps => intervalo 33,3 ms (con 1 ms de tolerancia)
    expect(fpsGateAllows(t0, t0 + 10, 30)).toBe(false);
    expect(fpsGateAllows(t0, t0 + 32, 30)).toBe(false);
    expect(fpsGateAllows(t0, t0 + 33, 30)).toBe(true);
    expect(fpsGateAllows(t0, t0 + 100, 30)).toBe(true);
    // 60 fps => intervalo 16,7 ms
    expect(fpsGateAllows(t0, t0 + 15, 60)).toBe(false);
    expect(fpsGateAllows(t0, t0 + 16, 60)).toBe(true);
  });
  it("un tope invalido (0 o negativo) nunca cierra la compuerta para siempre", () => {
    expect(fpsGateAllows(5000, 5001, 0)).toBe(true);
    expect(fpsGateAllows(5000, 5001, -30)).toBe(true);
  });
  it("tras una pausa larga (pestana oculta) el primer frame dibuja", () => {
    expect(fpsGateAllows(1000, 1000 + 60_000, 30)).toBe(true);
  });
});

