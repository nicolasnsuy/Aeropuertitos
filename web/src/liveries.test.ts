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

  it("aerolinea desconocida cae a la generica blanca/gris", () => {
    const liv = resolveLivery("XXX999", null);
    expect(liv.id).toBe("PLAIN");
    expect(liv.spec.tailPrimary).toBe("#8a94a0");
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
