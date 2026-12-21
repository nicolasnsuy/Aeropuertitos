// Fase 38: tests del pack de clima (helpers puros de wx.ts y las
// preferencias de capa de wxPrefs.ts). Sin red ni DOM de la app:
// storage falso en memoria y fixtures con las formas del server.
import { describe, expect, it } from "vitest";
import {
  HAZARD_COLORS,
  buildWxScene,
  formatTafVisib,
  formatWxAltitude,
  formatWxBand,
  mergeWxPireps,
  mergeWxSigmets,
  pirepId,
  pirepSeverity,
  splitWxString,
} from "./wx";
import { loadWxLayers, saveWxLayers } from "./wxPrefs";
import type { StorageLike } from "./quality";
import type { WxData, WxHazardKind, WxPirep, WxSigmet } from "./types";

const SIG = (over: Partial<WxSigmet> = {}): WxSigmet => ({
  id: "s1",
  source: "sigmet",
  kind: "turbulence",
  hazard: "TURB",
  label: "TURB",
  baseFt: 24000,
  topFt: 40000,
  from: 1_700_000_000_000,
  to: 1_700_014_400_000,
  coords: [
    [-77.5, 39.0],
    [-77.0, 39.0],
    [-77.0, 38.6],
    [-77.5, 38.6],
  ],
  raw: "",
  ...over,
});

const PIR = (over: Partial<WxPirep> = {}): WxPirep => ({
  lat: 38.9,
  lon: -77.4,
  at: 1_700_000_000_000,
  acType: "E75L",
  fltLvlFt: 33000,
  tbInt: "MOD",
  tbType: "CHOP",
  icgInt: null,
  icgType: null,
  tempC: -41,
  windDir: 270,
  windKt: 85,
  raw: "IAD UA /OV ...",
  ...over,
});

describe("colores por familia de peligro", () => {
  it("las cinco familias tienen color propio y valido", () => {
    const kinds: WxHazardKind[] = ["convective", "turbulence", "icing", "ifr", "other"];
    for (const k of kinds) expect(HAZARD_COLORS[k]).toMatch(/^#[0-9a-f]{6}$/i);
    expect(new Set(Object.values(HAZARD_COLORS)).size).toBe(5);
  });
});

describe("fusion de la escena", () => {
  it("mergeWxSigmets no repite ids entre aeropuertos", () => {
    const a = SIG({ id: "x" });
    const b = SIG({ id: "y" });
    expect(mergeWxSigmets([[a, b], [a]]).map((s) => s.id)).toEqual(["x", "y"]);
  });

  it("mergeWxPireps deduplica por id y ordena por hora desc", () => {
    const p1 = PIR({ at: 1000 });
    const p2 = PIR({ at: 2000, lat: 39.1 });
    const merged = mergeWxPireps([[p1], [p1, p2]]);
    expect(merged.map((p) => p.at)).toEqual([2000, 1000]);
  });

  it("pirepId es estable para el mismo reporte", () => {
    expect(pirepId(PIR())).toBe(pirepId(PIR()));
    expect(pirepId(PIR())).not.toBe(pirepId(PIR({ at: 5 })));
  });
});

describe("severidad del PIREP", () => {
  it("SEV/HVY vale 2, MOD vale 1, el resto 0", () => {
    expect(pirepSeverity(PIR({ tbInt: "SEV", icgInt: null }))).toBe(2);
    expect(pirepSeverity(PIR({ tbInt: null, icgInt: "MOD-SEV" }))).toBe(2);
    expect(pirepSeverity(PIR({ tbInt: "MOD" }))).toBe(1);
    expect(pirepSeverity(PIR({ tbInt: "LGT", icgInt: null }))).toBe(0);
    expect(pirepSeverity(PIR({ tbInt: null, icgInt: null }))).toBe(0);
  });
});

describe("splitWxString", () => {
  it("separa intensidad, descriptores y fenomenos", () => {
    expect(splitWxString("+TSRA")).toEqual([{ intensity: "+", tokens: ["TS", "RA"] }]);
    expect(splitWxString("-SHRA")).toEqual([{ intensity: "-", tokens: ["SH", "RA"] }]);
    expect(splitWxString("BR")).toEqual([{ intensity: "", tokens: ["BR"] }]);
    expect(splitWxString("VCSH")).toEqual([{ intensity: "VC", tokens: ["SH"] }]);
    expect(splitWxString("FZFG")).toEqual([{ intensity: "", tokens: ["FZ", "FG"] }]);
    expect(splitWxString("TSGR")).toEqual([{ intensity: "", tokens: ["TS", "GR"] }]);
    expect(splitWxString("-SN BR")).toHaveLength(2);
  });
});

describe("formatos", () => {
  it("visibilidad del TAF con unidad SM", () => {
    expect(formatTafVisib("6+")).toBe("6+ SM");
    expect(formatTafVisib(null)).toBeNull();
  });
  it("altitudes: SFC, FL y pies", () => {
    expect(formatWxAltitude(0)).toBe("SFC");
    expect(formatWxAltitude(35000)).toBe("FL350");
    expect(formatWxAltitude(4500)).toBe("4500 ft");
    expect(formatWxAltitude(null)).toBeNull();
    expect(formatWxBand(24000, 40000)).toBe("FL240 – FL400");
    expect(formatWxBand(null, 18000)).toBe("≤ FL180");
    expect(formatWxBand(null, null)).toBeNull();
  });
});

describe("preferencias de capa", () => {
  function fakeStorage(): StorageLike & { map: Map<string, string> } {
    const map = new Map<string, string>();
    return {
      map,
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, v),
      removeItem: (k) => void map.delete(k),
    };
  }

  it("sin preferencia guardada, ambas capas visibles", () => {
    expect(loadWxLayers(fakeStorage())).toEqual({ sigmet: true, pirep: true });
  });

  it("guardar y recargar conserva los toggles", () => {
    const st = fakeStorage();
    saveWxLayers({ sigmet: false, pirep: true }, st);
    expect(loadWxLayers(st)).toEqual({ sigmet: false, pirep: true });
    saveWxLayers({ sigmet: true, pirep: false }, st);
    expect(loadWxLayers(st)).toEqual({ sigmet: true, pirep: false });
  });

  it("storage roto no rompe la carga", () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
      removeItem: () => {},
    };
    expect(loadWxLayers(broken)).toEqual({ sigmet: true, pirep: true });
    expect(() => saveWxLayers({ sigmet: false, pirep: false }, broken)).not.toThrow();
  });
});

describe("buildWxScene", () => {
  const frame = { lat: 38.9531, lon: -77.4565 }; // KIAD
  const wxData = (over: Partial<WxData> = {}): WxData => ({
    now: 0,
    airport: {} as WxData["airport"],
    taf: null,
    sigmets: [],
    pireps: [],
    winds: null,
    nas: { applicable: true, updateTime: null, events: [] },
    feeds: {},
    ...over,
  });

  it("proyecta el poligono al marco comun de la escena", () => {
    // El poligono del fixture rodea KDCA visto desde KIAD: queda al
    // este (x > 0) y al sur (y < 0) del origen.
    const scene = buildWxScene([wxData({ sigmets: [SIG()] })], frame, {
      sigmet: true,
      pirep: true,
    });
    expect(scene.sigmet).toHaveLength(1);
    expect(scene.sigmet[0].id).toBe("s1");
    expect(scene.sigmet[0].ring[0][0]).toBeLessThan(0); // esquina NO al oeste
    expect(scene.sigmet[0].ring[1][0]).toBeGreaterThan(0); // esquina NE al este
    expect(scene.sigmet[0].ring[0][1]).toBeGreaterThan(0); // borde norte
  });

  it("con la capa apagada no entra nada a la escena", () => {
    const scene = buildWxScene(
      [wxData({ sigmets: [SIG()], pireps: [PIR()] })],
      frame,
      { sigmet: false, pirep: false }
    );
    expect(scene.sigmet).toEqual([]);
    expect(scene.pireps).toEqual([]);
  });

  it("el PIREP se proyecta con su severidad", () => {
    const scene = buildWxScene([wxData({ pireps: [PIR()] })], frame, {
      sigmet: true,
      pirep: true,
    });
    expect(scene.pireps).toHaveLength(1);
    expect(scene.pireps[0].level).toBe(1);
    expect(scene.pireps[0].id).toBe(pirepId(PIR()));
  });

  it("sin datos (null) la escena sale vacia", () => {
    expect(buildWxScene([null, undefined], frame, { sigmet: true, pirep: true })).toEqual({
      sigmet: [],
      pireps: [],
    });
  });
});
