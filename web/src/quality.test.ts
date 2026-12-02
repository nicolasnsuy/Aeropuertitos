import { describe, expect, it } from "vitest";
import {
  AIRCRAFT_SIZE_FACTORS,
  AIRCRAFT_SIZE_KEY,
  DEFAULT_AIRCRAFT_SIZE,
  DEFAULT_GROUND,
  GROUND_KEY,
  TIER_PARAMS,
  aircraftSizeFactor,
  fpsGateAllows,
  loadAircraftSize,
  loadGroundSetting,
  saveGroundSetting,
  loadMotor,
  loadQualitySetting,
  loadTimeMode,
  saveTimeMode,
  TIME_MODE_KEY,
  DEFAULT_TIME_MODE,
  nextAutoTier,
  resolveEngine,
  resolveTier,
  saveAircraftSize,
  saveMotor,
  saveQualitySetting,
  stepDownTier,
  stepUpTier,
  type StorageLike,
} from "./quality";

function fakeStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe("TIER_PARAMS (mapeo de escalones)", () => {
  it("alta: pixelRatio nativo, sombras 4096, 120 fps, textura 4096 (Fase 17)", () => {
    const p = TIER_PARAMS.alta;
    expect(p.pixelRatioCap).toBe(4);
    expect(p.shadowMapSize).toBe(4096);
    expect(p.fpsCap).toBe(120);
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
    expect(TIER_PARAMS.alta.fullLodCap).toBe(48);
    expect(TIER_PARAMS.media.fullLodCap).toBe(12);
    expect(TIER_PARAMS.baja.fullLodCap).toBe(-1);
    expect(TIER_PARAMS.alta.groundTileCap).toBe(40);
    expect(TIER_PARAMS.media.groundTileCap).toBe(20);
    expect(TIER_PARAMS.baja.groundTileCap).toBe(0);
    expect(TIER_PARAMS.alta.textureCacheMB).toBe(256);
    expect(TIER_PARAMS.media.textureCacheMB).toBe(160);
    expect(TIER_PARAMS.baja.textureCacheMB).toBe(48);
    // 2048 en todo escalon con FULL (Media incluida); Baja no tiene
    // FULL y conserva 1024.
    expect(TIER_PARAMS.alta.liverySideMaxPx).toBe(2048);
    expect(TIER_PARAMS.media.liverySideMaxPx).toBe(2048);
    expect(TIER_PARAMS.baja.liverySideMaxPx).toBe(1024);
    // Fase 21: Alta va a la resolucion nativa de la pantalla.
    expect(TIER_PARAMS.alta.pixelRatioCap).toBe(4);
    expect(TIER_PARAMS.media.pixelRatioCap).toBe(1.5);
    expect(TIER_PARAMS.baja.pixelRatioCap).toBe(1);
  });
  it("baja: pixelRatio 1, sombras APAGADAS, 30 fps, textura 2048, sin autos ni vineta", () => {
    const p = TIER_PARAMS.baja;
    expect(p.pixelRatioCap).toBe(1);
    expect(p.shadowMapSize).toBe(0);
    expect(p.fpsCap).toBe(30);
    expect(p.groundTextureMaxPx).toBe(2048);
    expect(p.aircraftShadows).toBe(false);
    expect(p.cars).toBe(false);
    expect(p.vignette).toBe(false);
  });
});

describe("resolveTier", () => {
  it("un escalon fijo manda sobre el automatico", () => {
    expect(resolveTier("alta", "baja")).toBe("alta");
    expect(resolveTier("baja", "alta")).toBe("baja");
  });
  it("auto usa el escalon del modo automatico", () => {
    expect(resolveTier("auto", "media")).toBe("media");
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

describe("resolveEngine (selector de motor)", () => {
  it("auto: WebGL si esta disponible, clasico si no", () => {
    expect(resolveEngine("auto", true)).toBe("gl");
    expect(resolveEngine("auto", false)).toBe("2d");
  });
  it("gl forzado: WebGL si se puede; si no, cae al clasico", () => {
    expect(resolveEngine("gl", true)).toBe("gl");
    expect(resolveEngine("gl", false)).toBe("2d");
  });
  it("2d forzado: siempre clasico, WebGL ni se intenta", () => {
    expect(resolveEngine("2d", true)).toBe("2d");
    expect(resolveEngine("2d", false)).toBe("2d");
  });
});

describe("persistencia de selectores", () => {
  it("calidad: default auto, roundtrip de cada valor, basura cae a auto", () => {
    const s = fakeStorage();
    expect(loadQualitySetting(s)).toBe("auto");
    saveQualitySetting("baja", s);
    expect(loadQualitySetting(s)).toBe("baja");
    s.map.set("aeropuertitos-calidad", "ultra");
    expect(loadQualitySetting(s)).toBe("auto");
  });
  it("motor: default auto, roundtrip, basura cae a auto", () => {
    const s = fakeStorage();
    expect(loadMotor(s)).toBe("auto");
    saveMotor("2d", s);
    expect(loadMotor(s)).toBe("2d");
    s.map.set("aeropuertitos-motor", "webgpu");
    expect(loadMotor(s)).toBe("auto");
  });
  it("sin storage no rompe", () => {
    expect(loadQualitySetting(null)).toBe("auto");
    expect(loadMotor(null)).toBe("auto");
    expect(() => saveQualitySetting("alta", null)).not.toThrow();
    expect(() => saveMotor("gl", null)).not.toThrow();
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

describe("tamano de aviones (Fase 8.3)", () => {
  it("factores: Real 1,0 / Grande 1,35 / Extra 1,7", () => {
    expect(AIRCRAFT_SIZE_FACTORS).toEqual({ real: 1.0, grande: 1.35, extra: 1.7 });
    expect(aircraftSizeFactor("real")).toBe(1.0);
    expect(aircraftSizeFactor("grande")).toBe(1.35);
    expect(aircraftSizeFactor("extra")).toBe(1.7);
  });

  it("el default es Grande (lo pidio el usuario)", () => {
    expect(DEFAULT_AIRCRAFT_SIZE).toBe("grande");
    expect(loadAircraftSize(fakeStorage())).toBe("grande");
  });

  it("roundtrip de persistencia en la clave aeropuertitos-aviones", () => {
    const st = fakeStorage();
    saveAircraftSize("extra", st);
    expect(st.map.get(AIRCRAFT_SIZE_KEY)).toBe("extra");
    expect(loadAircraftSize(st)).toBe("extra");
    saveAircraftSize("real", st);
    expect(loadAircraftSize(st)).toBe("real");
  });

  it("un valor guardado invalido cae al default sin romper", () => {
    const st = fakeStorage();
    st.map.set(AIRCRAFT_SIZE_KEY, "enorme");
    expect(loadAircraftSize(st)).toBe("grande");
    expect(loadAircraftSize(null)).toBe("grande");
    expect(() => saveAircraftSize("grande", null)).not.toThrow();
  });

  it("suelo (Fase 12): default Detallado y roundtrip en aeropuertitos-suelo", () => {
    expect(DEFAULT_GROUND).toBe("detallado");
    expect(loadGroundSetting(fakeStorage())).toBe("detallado");
    const st = fakeStorage();
    saveGroundSetting("satelital", st);
    expect(st.map.get(GROUND_KEY)).toBe("satelital");
    expect(loadGroundSetting(st)).toBe("satelital");
    saveGroundSetting("detallado", st);
    expect(loadGroundSetting(st)).toBe("detallado");
    const bad = fakeStorage();
    bad.map.set(GROUND_KEY, "lunar");
    expect(loadGroundSetting(bad)).toBe("detallado");
    expect(loadGroundSetting(null)).toBe("detallado");
    expect(() => saveGroundSetting("satelital", null)).not.toThrow();
  });

  it("tiempo de reproduccion (Fase 15): default real y roundtrip en aeropuertitos-tiempo", () => {
    expect(DEFAULT_TIME_MODE).toBe("real");
    expect(loadTimeMode(fakeStorage())).toBe("real");
    const st = fakeStorage();
    saveTimeMode("retraso", st);
    expect(st.map.get(TIME_MODE_KEY)).toBe("retraso");
    expect(loadTimeMode(st)).toBe("retraso");
    saveTimeMode("real", st);
    expect(loadTimeMode(st)).toBe("real");
    const bad = fakeStorage();
    bad.map.set(TIME_MODE_KEY, "ayer");
    expect(loadTimeMode(bad)).toBe("real");
    expect(loadTimeMode(null)).toBe("real");
    expect(() => saveTimeMode("retraso", null)).not.toThrow();
  });

  it("gating de la Fase 8.3: sets de servicio y elevacion de lounges", () => {
    expect(TIER_PARAMS.alta.serviceCap).toBe(24);
    expect(TIER_PARAMS.media.serviceCap).toBe(12);
    expect(TIER_PARAMS.baja.serviceCap).toBe(0);
    expect(TIER_PARAMS.alta.loungeRaise).toBe(true);
    expect(TIER_PARAMS.media.loungeRaise).toBe(true);
    expect(TIER_PARAMS.baja.loungeRaise).toBe(false);
  });
});
