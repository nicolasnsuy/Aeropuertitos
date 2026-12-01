import { describe, expect, it } from "vitest";
import { AIRLINES } from "./airlines";
import { SPECIAL_LIVERIES, allLiveries, resolveLivery } from "./liveries";

describe("resolveLivery", () => {
  it("resuelve la livery estandar por prefijo del callsign", () => {
    const liv = resolveLivery("UAL123", null);
    expect(liv.id).toBe("UAL");
    expect(liv.airline).toBe("United");
    expect(liv.special).toBe(false);
    expect(liv.spec.tailPattern).toBe("globe-abstract");
  });

  it("la especial por matricula gana sobre la estandar", () => {
    const liv = resolveLivery("SWA123", "N500WR");
    expect(liv.special).toBe(true);
    expect(liv.id).toBe("REG:N500WR");
    expect(liv.name).toBe("Freedom One");
    expect(liv.airline).toBe("Southwest");
    // Y sin matricula especial, el mismo callsign da la estandar
    expect(resolveLivery("SWA123", "N800SA").id).toBe("SWA");
  });

  it("matricula en minusculas tambien matchea la especial", () => {
    expect(resolveLivery("AAL77", "n917nn").name).toBe("AirCal retro");
  });

  it("aerolinea desconocida cae a la generica (cola pizarra, con cheatline)", () => {
    const liv = resolveLivery("XXX999", null);
    expect(liv.id).toBe("PLAIN");
    // Fase 10.1: la generica ya no es blanca pelada.
    expect(liv.spec.tailPrimary).toBe("#5f7080");
    expect(liv.spec.cheatline).toBe("#54626e");
    expect(liv.spec.titlesText).toBe("");
    expect(resolveLivery(null, null).id).toBe("PLAIN");
  });

  it("Frontier varia la cola por matricula y lo etiqueta como cola animal", () => {
    const a = resolveLivery("FFT100", "N301FR");
    const b = resolveLivery("FFT100", "N350FR");
    expect(a.id).toBe("FFT");
    expect(a.name).toContain("cola animal");
    expect(a.spec.tailPrimary).not.toBe(resolveLivery("FFT100", null).spec.tailPrimary);
    expect(a.spec.tailPrimary).not.toBe(b.spec.tailPrimary);
  });

  it("todas las aerolineas de airlines.ts tienen livery y spec completa", () => {
    for (const prefix of Object.keys(AIRLINES)) {
      const liv = resolveLivery(`${prefix}1`, null);
      expect(liv.id).toBe(prefix);
      expect(liv.spec.fuselageTop).toMatch(/^#/);
      expect(liv.spec.tailPrimary).toMatch(/^#/);
      expect(liv.exampleType.length).toBeGreaterThan(2);
    }
  });

  it("la lista de la coleccion suma estandar + especiales sin duplicar ids", () => {
    const all = allLiveries();
    const ids = new Set(all.map((l) => l.id));
    expect(ids.size).toBe(all.length);
    expect(all.length).toBe(Object.keys(AIRLINES).length + SPECIAL_LIVERIES.length);
    expect(all.filter((l) => l.special)).toHaveLength(SPECIAL_LIVERIES.length);
  });
});

describe("operadores regionales (Fase 10.1)", () => {
  it("el callsign del operador hereda la livery de su marca", () => {
    // American Eagle: Envoy, Air Wisconsin y Piedmont emiten con su
    // propio prefijo pero vuelan pintados de American.
    for (const cs of ["ENY3791", "AWI4022", "PDT5110"]) {
      const liv = resolveLivery(cs, null);
      expect(liv.spec.tailMotif).toBe("flag-stripes");
      expect(liv.spec.titlesText).toBe("American");
      expect(liv.airline).toBe("American");
    }
    // United Express: GoJet, Mesa y CommutAir, pintados de United.
    for (const cs of ["GJS4417", "ASH2210", "UCA4932"]) {
      const liv = resolveLivery(cs, null);
      expect(liv.spec.tailMotif).toBe("globe");
      expect(liv.spec.titlesText).toBe("United");
      expect(liv.airline).toBe("United");
    }
    // La id queda en el operador (la coleccion lo cuenta aparte).
    expect(resolveLivery("ENY3791", null).id).toBe("ENY");
    expect(resolveLivery("ENY3791", null).name).toContain("Envoy");
  });

  it("los operadores con spec propia no pasan por el mapa de marcas", () => {
    expect(resolveLivery("RPA4500", null).spec.titlesText).toBe("Republic");
    expect(resolveLivery("JIA3110", null).spec.titlesText).toBe("American");
    expect(resolveLivery("EDV5410", null).spec.tailMotif).toBe("widget");
    expect(resolveLivery("SKW3810", null).spec.titlesText).toBe("SkyWest");
  });
});

// Luminancia relativa simple para el test de "nada blanco pelado".
function lum(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  if (Number.isNaN(n)) return 1;
  return (0.2126 * ((n >> 16) & 255) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255;
}

describe("specs fieles de marca (Fase 10.1)", () => {
  it("toda livery resoluble declara titulos, motivo conocido y paleta", async () => {
    const { TAIL_MOTIF_IDS } = await import("./gl/liveryTexture");
    const all = allLiveries();
    expect(all.length).toBeGreaterThan(40);
    for (const liv of all) {
      expect(liv.spec.titlesText.length, liv.id).toBeGreaterThan(0);
      expect(TAIL_MOTIF_IDS, liv.id).toContain(liv.spec.tailMotif);
      expect(liv.spec.fuselageTop).toMatch(/^#[0-9a-f]{6}$/i);
      expect(liv.spec.tailPrimary).toMatch(/^#[0-9a-f]{6}$/i);
      expect(liv.spec.engine).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it("ninguna livery resoluble es blanca pelada (cola o cheatline la salvan)", () => {
    const nearWhite = (hex: string) => lum(hex) > 0.9;
    const all = [...allLiveries(), resolveLivery(null, null), resolveLivery("ENY1", null)];
    for (const liv of all) {
      const bare =
        nearWhite(liv.spec.tailPrimary) &&
        nearWhite(liv.spec.tailSecondary) &&
        !liv.spec.cheatline;
      expect(bare, liv.id).toBe(false);
    }
  });

  it("las marcas grandes de IAD/DCA llevan su diseno insignia", () => {
    expect(resolveLivery("UAL1", null).spec.tailMotif).toBe("globe");
    expect(resolveLivery("DAL1", null).spec.tailMotif).toBe("widget");
    expect(resolveLivery("AAL1", null).spec.tailMotif).toBe("flag-stripes");
    expect(resolveLivery("SWA1", null).spec.tailMotif).toBe("heart-stripes");
    expect(resolveLivery("SWA1", null).spec.titlesSize).toBe("billboard");
    expect(resolveLivery("JBU1", null).spec.tailMotif).toBe("mosaic");
    expect(resolveLivery("ASA1", null).spec.tailMotif).toBe("native-face");
    expect(resolveLivery("FFT1", null).spec.titlesText).toBe("FRONTIER");
    expect(resolveLivery("NKS1", null).spec.fuselageTop).toBe("#ffe600");
    expect(resolveLivery("NKS1", null).spec.titlesText).toBe("Spirit");
    expect(resolveLivery("BAW1", null).spec.belly).toBe("#0a1e46");
    expect(resolveLivery("EIN1", null).spec.tailMotif).toBe("shamrock");
  });
});
