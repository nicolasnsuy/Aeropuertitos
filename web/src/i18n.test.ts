// Fase 37: idioma de la interfaz. Completitud del diccionario,
// persistencia, cambio en caliente y la garantia de la Fase 35 de
// que el cache de parseo ACARS no sirve textos del idioma anterior.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import {
  ACARS_LABELS,
  ACARS_LABELS_EN,
  KIND_LABEL,
  KIND_LABEL_EN,
  parseAcarsMessage,
} from "./acarsParse";
import type { AcarsMessage } from "./acars";
import {
  DICT_EN,
  DICT_ES,
  LANG_KEY,
  getLang,
  defaultLangFromNavigator,
  loadLang,
  saveLang,
  setLang,
  t,
  translate,
} from "./i18n";
import type { StorageLike } from "./quality";

function fakeStorage(initial: Record<string, string> = {}): StorageLike & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      data.set(k, v);
    },
  } as StorageLike & { data: Map<string, string> };
}

afterEach(() => {
  setLang("es");
});

describe("diccionario completo", () => {
  it("toda clave existe en es y en en, con el mismo tipo de valor", () => {
    const esKeys = Object.keys(DICT_ES).sort();
    const enKeys = Object.keys(DICT_EN).sort();
    expect(enKeys).toEqual(esKeys);
    for (const k of esKeys) {
      expect(typeof DICT_EN[k], k).toBe(typeof DICT_ES[k]);
    }
    expect(esKeys.length).toBeGreaterThan(80);
  });

  it("el diccionario de etiquetas ACARS en ingles cubre el espanol, mismos kinds", () => {
    expect(Object.keys(ACARS_LABELS_EN).sort()).toEqual(Object.keys(ACARS_LABELS).sort());
    for (const [label, info] of Object.entries(ACARS_LABELS)) {
      expect(ACARS_LABELS_EN[label].kind, label).toBe(info.kind);
      expect(ACARS_LABELS_EN[label].name, label).not.toBe(info.name);
    }
  });

  it("los nombres de tipo ACARS existen en los dos idiomas", () => {
    expect(Object.keys(KIND_LABEL_EN).sort()).toEqual(Object.keys(KIND_LABEL).sort());
  });

  it("el espanol es byte-identico a los textos de siempre", () => {
    expect(translate("es", "home.realtime")).toBe("En tiempo real.");
    expect(translate("es", "home.delayed", { n: 42 })).toBe("Se ve lo que pasó hace 42 s.");
    expect(translate("es", "acars.state.budget")).toBe(
      "Presupuesto diario de Airframes alcanzado por hoy."
    );
    expect(translate("es", "detail.windValue", { dir: 270, kt: 12, gust: 20 })).toBe(
      "270° a 12 kt, ráfagas 20"
    );
    expect(translate("es", "collection.resetConfirm")).toBe(
      "¿Reiniciar la colección? Se borra todo lo visto."
    );
  });

  it("el ingles es ingles de aviacion, no traduccion literal", () => {
    expect(translate("en", "acars.view")).toBe("View ACARS");
    expect(translate("en", "card.stand")).toBe("Stand");
    expect(translate("en", "card.taxiing")).toBe("taxiing");
    expect(translate("en", "detail.windValue", { dir: 270, kt: 12, gust: 20 })).toBe(
      "270° at 12 kt, gusts 20"
    );
    expect(translate("en", "age.secAgo", { n: 30 })).toBe("30 s ago");
  });
});

describe("persistencia", () => {
  it("respeta el idioma guardado; sin guardar usa navigator.language", () => {
    expect(loadLang(fakeStorage({ [LANG_KEY]: "en" }))).toBe("en");
    expect(loadLang(fakeStorage({ [LANG_KEY]: "es" }))).toBe("es");
    expect(loadLang(fakeStorage({ [LANG_KEY]: "fr" }))).toBe("es");
    expect(loadLang(null)).toBe("es");
    expect(defaultLangFromNavigator("en-US")).toBe("en");
    expect(defaultLangFromNavigator("es-AR")).toBe("es");
  });

  it("saveLang escribe la clave aeropuertitos-idioma", () => {
    const s = fakeStorage();
    saveLang("en", s);
    expect(s.data.get(LANG_KEY)).toBe("en");
    saveLang("es", s);
    expect(s.data.get(LANG_KEY)).toBe("es");
  });
});

describe("cambio de idioma en caliente", () => {
  it("t() sigue al idioma activo sin recargar nada", () => {
    expect(getLang()).toBe("es");
    expect(t("nav.collection")).toBe("Colección");
    setLang("en");
    expect(getLang()).toBe("en");
    expect(t("nav.collection")).toBe("Collection");
    setLang("es");
    expect(t("nav.collection")).toBe("Colección");
  });
});

describe("cache de parseo ACARS por idioma (regresion Fase 35/37)", () => {
  const msg = (over: Partial<AcarsMessage>): AcarsMessage => ({
    id: 1,
    timestamp: "2026-12-21T15:00:00.000Z",
    label: null,
    text: null,
    decodedText: null,
    station: null,
    tail: "N123UA",
    flightNumber: null,
    ...over,
  });

  it("el mismo objeto mensaje parsea en el idioma pedido y no mezcla caches", () => {
    const m = msg({ label: "ZZ", text: "HOLA QUE TAL" });
    const es = parseAcarsMessage(m, "es");
    expect(es.title).toBe("Etiqueta ZZ (sin decodificar)");
    const en = parseAcarsMessage(m, "en");
    expect(en.title).toBe("Label ZZ (not decoded)");
    expect(en).not.toBe(es);
    // La cache por idioma conserva la identidad dentro de cada una.
    expect(parseAcarsMessage(m, "es")).toBe(es);
    expect(parseAcarsMessage(m, "en")).toBe(en);
  });

  it("el nombre del tipo tambien cambia de idioma", () => {
    const m = msg({ label: "Q0", text: "" });
    expect(parseAcarsMessage(m, "es").kindName).toBe("Enlace");
    expect(parseAcarsMessage(m, "en").kindName).toBe("Link");
    expect(parseAcarsMessage(m, "en").title).toBe("Link test");
  });
});

// Chequeo real de strings hardcodeados: los componentes de UI que
// esta fase toco no pueden tener caracteres propios del espanol
// (acentos, ñ, ¿, ¡) fuera de comentarios: todo texto visible sale
// del diccionario. Alcance: App.tsx, ui/Panel.tsx y acars.ts (los
// textos del parser viven en acarsParse.ts como tablas bilingues a
// proposito y los del server son codigos).
describe("sin strings en espanol hardcodeados en la UI", () => {
  const stripComments = (src: string): string =>
    src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");

  // Allowlist: los nombres de los idiomas en el selector se muestran
  // en su propio idioma (nombre propio, como en cualquier selector
  // de idioma); no es texto de UI traducible.
  const ALLOW = [/"Español"/];

  for (const rel of ["./App.tsx", "./ui/Panel.tsx", "./acars.ts"]) {
    it(`${rel} no tiene texto en espanol fuera de comentarios`, () => {
      const src = readFileSync(new URL(rel, import.meta.url), "utf8");
      const code = stripComments(src);
      const hits = code
        .split("\n")
        .filter((l) => /[áéíóúñ¿¡]/.test(l) && !ALLOW.some((re) => re.test(l)));
      expect(hits).toEqual([]);
    });
  }
});
