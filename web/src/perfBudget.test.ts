import { describe, expect, it } from "vitest";
import {
  applyRelief,
  effectiveShadowMapSize,
  effectiveTierParams,
  initialAutoPerf,
  initialAutoTier,
  MAX_RELIEF_LEVEL,
  nextAutoPerf,
  perfOverlayEnabled,
  textureBytes,
  TextureByteLedger,
} from "./perfBudget";
import { TIER_PARAMS } from "./quality";

describe("nextAutoPerf: bajada por la escalera antes que el escalon", () => {
  it("una ventana mala sube el nivel de alivio, no baja el escalon", () => {
    const s = nextAutoPerf(initialAutoPerf("media"), 12, 10000);
    expect(s).toMatchObject({ tier: "media", level: 1, goodStreak: 0 });
  });

  it("agotada la escalera, la siguiente ventana mala baja el escalon y reinicia", () => {
    let s = { ...initialAutoPerf("media"), level: MAX_RELIEF_LEVEL, lastChangeMs: 0 };
    s = nextAutoPerf(s, 10, 20000);
    expect(s).toMatchObject({ tier: "baja", level: 0 });
  });

  it("en Baja y con la escalera agotada no baja mas", () => {
    const s0 = { ...initialAutoPerf("baja"), level: MAX_RELIEF_LEVEL, lastChangeMs: 0 };
    const s = nextAutoPerf(s0, 5, 20000);
    expect(s.tier).toBe("baja");
    expect(s.level).toBe(MAX_RELIEF_LEVEL);
  });

  it("respeta la permanencia minima: dos ventanas malas seguidas no bajan dos pasos", () => {
    let s = nextAutoPerf(initialAutoPerf("media"), 10, 10000);
    expect(s.level).toBe(1);
    // 1 s despues (dentro del dwell de 5 s): sin cambio aunque siga mal.
    s = nextAutoPerf(s, 10, 11000);
    expect(s.level).toBe(1);
    // Pasado el dwell, el proximo paso si entra.
    s = nextAutoPerf(s, 10, 16000);
    expect(s.level).toBe(2);
  });

  it("nunca oscila: tras bajar, una ventana buena no alcanza para subir", () => {
    let s = nextAutoPerf(initialAutoPerf("media"), 10, 10000);
    s = nextAutoPerf(s, 55, 20000);
    expect(s.level).toBe(1);
    expect(s.goodStreak).toBe(1);
    s = nextAutoPerf(s, 55, 24000);
    // Con dos buenas seguidas y dwell de subida baja el alivio.
    expect(s.level).toBe(0);
  });

  it("sin alivio y con racha buena sostenida sube el escalon, sin pasar de Alta", () => {
    let s = initialAutoPerf("media");
    s = nextAutoPerf(s, 55, 10000);
    s = nextAutoPerf(s, 55, 14000);
    expect(s.tier).toBe("alta");
    let a = initialAutoPerf("alta");
    a = nextAutoPerf(a, 55, 10000);
    a = nextAutoPerf(a, 55, 14000);
    expect(a.tier).toBe("alta");
  });

  it("en Baja puede recuperarse hasta Media (no queda atrapado)", () => {
    let s = initialAutoPerf("baja");
    s = nextAutoPerf(s, 55, 10000);
    expect(s.goodStreak).toBe(1);
    s = nextAutoPerf(s, 55, 14000);
    expect(s.tier).toBe("media");
  });

  it("la zona media (45-51) corta la racha y no cambia nada", () => {
    let s = { ...initialAutoPerf("media"), level: 2, goodStreak: 1, lastChangeMs: 0 };
    s = nextAutoPerf(s, 48, 50000);
    expect(s).toMatchObject({ tier: "media", level: 2, goodStreak: 0 });
  });

  it("Fase 17+: el alivio apunta a 60 (entra bajo 45, sube desde 52)", () => {
    // 44 fps ya es ventana mala: aplica un paso de alivio.
    const bad = nextAutoPerf(initialAutoPerf("alta"), 44, 10000);
    expect(bad).toMatchObject({ tier: "alta", level: 1 });
    // 48 fps es zona muerta: ni alivio ni racha.
    const mid = nextAutoPerf(
      { ...initialAutoPerf("alta"), goodStreak: 1 },
      48,
      10000
    );
    expect(mid).toMatchObject({ tier: "alta", level: 0, goodStreak: 0 });
    // 51 tampoco suma racha: subir exige >= 52.
    const almost = nextAutoPerf(initialAutoPerf("alta"), 51, 10000);
    expect(almost.goodStreak).toBe(0);
    // 52 si suma.
    const good = nextAutoPerf(initialAutoPerf("alta"), 52, 10000);
    expect(good.goodStreak).toBe(1);
  });

  it("fps invalido no cambia el estado (solo corta la racha)", () => {
    const s = nextAutoPerf({ ...initialAutoPerf("media"), goodStreak: 2 }, Number.NaN, 1000);
    expect(s).toMatchObject({ tier: "media", level: 0, goodStreak: 0 });
  });
});

describe("applyRelief", () => {
  it("nivel 0 devuelve los parametros del escalon sin tocar", () => {
    expect(applyRelief(TIER_PARAMS.alta, 0)).toBe(TIER_PARAMS.alta);
    expect(effectiveTierParams("media", 0)).toBe(TIER_PARAMS.media);
  });

  it("cada paso solo reduce gasto, en el orden de la escalera", () => {
    const alta = TIER_PARAMS.alta;
    const l1 = applyRelief(alta, 1);
    expect(l1.pixelRatioCap).toBe(1.25);
    expect(l1.shadowMapSize).toBe(alta.shadowMapSize);
    const l2 = applyRelief(alta, 2);
    expect(l2.shadowMapSize).toBe(1024);
    expect(l2.groundTileCap).toBe(alta.groundTileCap);
    const l3 = applyRelief(alta, 3);
    expect(l3.groundTileCap).toBe(Math.ceil(alta.groundTileCap / 2));
    const l4 = applyRelief(alta, 4);
    expect(l4.fullLodCap).toBe(16);
    const l5 = applyRelief(alta, 5);
    expect(l5.shadowMapSize).toBe(0);
    expect(l5.aircraftShadows).toBe(false);
    expect(l5.pixelRatioCap).toBe(1);
    expect(l5.lightPointScale).toBe(0.8);
  });

  it("no aumenta un escalon que ya viene mas bajo que el paso", () => {
    const baja = applyRelief(TIER_PARAMS.baja, 5);
    expect(baja.pixelRatioCap).toBe(TIER_PARAMS.baja.pixelRatioCap);
    expect(baja.fullLodCap).toBe(-1); // Baja: FULL apagado, el paso 4 no lo revive
    expect(baja.groundTileCap).toBe(8);
  });

  it("niveles fuera de rango se clamplean", () => {
    expect(applyRelief(TIER_PARAMS.alta, 99).lightPointScale).toBe(0.8);
    expect(applyRelief(TIER_PARAMS.alta, -3)).toBe(TIER_PARAMS.alta);
  });
});

describe("initialAutoTier", () => {
  it("dispositivo claramente debil arranca en Baja", () => {
    expect(initialAutoTier({ cores: 2 })).toBe("baja");
    expect(initialAutoTier({ memoryGB: 1 })).toBe("baja");
    expect(initialAutoTier({ cores: 2, memoryGB: 8 })).toBe("baja");
    // La debilidad manda sobre la pantalla chica.
    expect(initialAutoTier({ cores: 2, smallScreen: true })).toBe("baja");
  });

  it("Fase 17: iPad/PC (4+ nucleos) y la senal desconocida arrancan en Alta", () => {
    // Un iPad expone 4+ nucleos en Safari; una PC, mas.
    expect(initialAutoTier({ cores: 4, memoryGB: 4 })).toBe("alta");
    expect(initialAutoTier({ cores: 8 })).toBe("alta");
    expect(initialAutoTier({ cores: 16, memoryGB: 16 })).toBe("alta");
    expect(initialAutoTier({})).toBe("alta");
    expect(initialAutoTier({ cores: null, memoryGB: null })).toBe("alta");
  });

  it("Fase 17: un telefono de pantalla chica arranca en Media", () => {
    expect(initialAutoTier({ cores: 8, smallScreen: true })).toBe("media");
    expect(initialAutoTier({ smallScreen: true })).toBe("media");
    expect(initialAutoTier({ cores: 8, smallScreen: false })).toBe("alta");
  });
});

describe("textureBytes", () => {
  it("RGBA8 con mipmaps cuesta w*h*4*4/3", () => {
    expect(textureBytes(2048, 512)).toBe(Math.ceil(2048 * 512 * 4 * (4 / 3)));
    expect(textureBytes(1024, 1024)).toBe(Math.ceil(1024 * 1024 * 4 * (4 / 3)));
  });

  it("dimensiones invalidas cuestan 0", () => {
    expect(textureBytes(0, 512)).toBe(0);
    expect(textureBytes(512, -1)).toBe(0);
  });
});

describe("TextureByteLedger", () => {
  const MB = 1024 * 1024;

  it("desaloja las mas viejas (LRU) hasta entrar en el presupuesto", () => {
    const led = new TextureByteLedger();
    led.setCapMB(10);
    expect(led.add("a", 4 * MB)).toEqual([]);
    expect(led.add("b", 4 * MB)).toEqual([]);
    const evicted = led.add("c", 4 * MB);
    expect(evicted).toEqual(["a"]);
    expect(led.totalBytes).toBe(8 * MB);
    expect(led.has("a")).toBe(false);
  });

  it("touch() protege de la expulsion a la usada hace poco", () => {
    const led = new TextureByteLedger();
    led.setCapMB(10);
    led.add("a", 4 * MB);
    led.add("b", 4 * MB);
    led.touch("a");
    expect(led.add("c", 4 * MB)).toEqual(["b"]);
  });

  it("la recien agregada nunca se desaloja a si misma", () => {
    const led = new TextureByteLedger();
    led.setCapMB(2);
    const evicted = led.add("grande", 5 * MB);
    expect(evicted).toEqual([]);
    expect(led.has("grande")).toBe(true);
    expect(led.totalBytes).toBe(5 * MB);
  });

  it("re-agregar una clave reemplaza sus bytes sin duplicar", () => {
    const led = new TextureByteLedger();
    led.add("a", 3 * MB);
    led.add("a", 5 * MB);
    expect(led.totalBytes).toBe(5 * MB);
    expect(led.size).toBe(1);
  });

  it("bajar el tope desaloja de inmediato; sin tope no desaloja nunca", () => {
    const led = new TextureByteLedger();
    led.add("a", 4 * MB);
    led.add("b", 4 * MB);
    expect(led.setCapMB(5)).toEqual(["a"]);
    const libre = new TextureByteLedger();
    libre.add("x", 500 * MB);
    expect(libre.totalBytes).toBe(500 * MB);
  });

  it("remove y clear descuentan los bytes", () => {
    const led = new TextureByteLedger();
    led.add("a", 4 * MB);
    led.remove("a");
    expect(led.totalBytes).toBe(0);
    led.add("b", 4 * MB);
    led.clear();
    expect(led.totalBytes).toBe(0);
    expect(led.size).toBe(0);
  });
});

describe("perfOverlayEnabled", () => {
  it("solo ?perf=1 lo activa", () => {
    expect(perfOverlayEnabled("?perf=1")).toBe(true);
    expect(perfOverlayEnabled("?perf=0")).toBe(false);
    expect(perfOverlayEnabled("")).toBe(false);
    expect(perfOverlayEnabled("?otra=1")).toBe(false);
  });
});

describe("effectiveShadowMapSize (Fase 20: sin sombras en cenital)", () => {
  it("en cenital el shadow map es 0 sea cual sea el escalon", () => {
    for (const size of [512, 1024, 2048, 4096]) {
      expect(effectiveShadowMapSize(size, true)).toBe(0);
    }
  });

  it("en inclinada manda el escalon, incluido el 0 de Baja", () => {
    expect(effectiveShadowMapSize(4096, false)).toBe(4096);
    expect(effectiveShadowMapSize(2048, false)).toBe(2048);
    expect(effectiveShadowMapSize(0, false)).toBe(0);
  });
});
