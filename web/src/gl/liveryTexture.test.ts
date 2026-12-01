import { describe, expect, it } from "vitest";
import { resolveLivery } from "../liveries";
import { litWindowPattern, liveryTextureKey, windowsAcross } from "./liveryTexture";

describe("liveryTextureKey", () => {
  it("la livery estandar comparte textura entre matriculas", () => {
    const ual = resolveLivery("UAL123", "N12345");
    const ual2 = resolveLivery("UAL999", "N99999");
    expect(liveryTextureKey(ual, { reg: "N12345", cargo: false })).toBe(
      liveryTextureKey(ual2, { reg: "N99999", cargo: false })
    );
  });

  it("una especial por matricula tiene clave propia", () => {
    const freedom = resolveLivery("SWA1", "N500WR");
    const swa = resolveLivery("SWA1", "N800SA");
    expect(freedom.special).toBe(true);
    expect(liveryTextureKey(freedom, { reg: "N500WR", cargo: false })).not.toBe(
      liveryTextureKey(swa, { reg: "N800SA", cargo: false })
    );
  });

  it("Frontier varia por matricula (cola animal)", () => {
    const a = resolveLivery("FFT1", "N301FR");
    const b = resolveLivery("FFT2", "N999FR");
    expect(liveryTextureKey(a, { reg: "N301FR", cargo: false })).not.toBe(
      liveryTextureKey(b, { reg: "N999FR", cargo: false })
    );
  });

  it("cargo y pasajeros no comparten textura", () => {
    const fdx = resolveLivery("FDX1", "N111FD");
    expect(liveryTextureKey(fdx, { reg: "N111FD", cargo: true })).not.toBe(
      liveryTextureKey(fdx, { reg: "N111FD", cargo: false })
    );
  });
});

describe("windowsAcross", () => {
  it("crece con el largo y queda dentro de limites sanos", () => {
    expect(windowsAcross(27)).toBeGreaterThanOrEqual(8);
    expect(windowsAcross(40)).toBeGreaterThan(windowsAcross(27));
    expect(windowsAcross(73)).toBeLessThanOrEqual(90);
    expect(windowsAcross(73)).toBeGreaterThan(windowsAcross(40));
  });

  it("el paso del perfil cambia la cuenta (787 mas espaciado que A320)", () => {
    expect(windowsAcross(60, 0.81)).toBeLessThan(windowsAcross(60, 0.76));
    expect(windowsAcross(60, 0.66)).toBeGreaterThan(windowsAcross(60, 0.76));
  });
});

describe("litWindowPattern (Fase 10)", () => {
  it("determinista: misma matricula, mismo patron", () => {
    expect(litWindowPattern("N12345", 60)).toEqual(litWindowPattern("N12345", 60));
    expect(litWindowPattern("n12345", 60)).toEqual(litWindowPattern("N12345", 60));
  });

  it("parcial: ni todas encendidas ni todas apagadas, fraccion realista", () => {
    for (const seed of ["N12345", "N99999", "N500WR", "D-AIXA", "ual-default"]) {
      const pat = litWindowPattern(seed, 60);
      const lit = pat.filter(Boolean).length;
      expect(lit).toBeGreaterThan(0);
      expect(lit).toBeLessThan(60);
      expect(lit / 60).toBeGreaterThanOrEqual(0.15);
      expect(lit / 60).toBeLessThanOrEqual(0.9);
    }
  });

  it("matriculas distintas dan patrones distintos", () => {
    expect(litWindowPattern("N12345", 60)).not.toEqual(litWindowPattern("N99999", 60));
  });

  it("casos borde: cero o pocas ventanillas no rompen", () => {
    expect(litWindowPattern("N1", 0)).toEqual([]);
    expect(litWindowPattern("N1", 3).length).toBe(3);
  });
});

describe("liveryTextureKey con LOD y perfil (Fase 8.1)", () => {
  it("la clave incluye el LOD: FULL y SIMPLE no comparten textura", () => {
    const ual = resolveLivery("UAL123", "N12345");
    const base = { reg: "N12345", cargo: false };
    expect(liveryTextureKey(ual, { ...base, lod: "full" })).not.toBe(
      liveryTextureKey(ual, { ...base, lod: "simple" })
    );
    // Sin lod explicito, la clave es la SIMPLE historica.
    expect(liveryTextureKey(ual, base)).toBe(liveryTextureKey(ual, { ...base, lod: "simple" }));
  });

  it("la firma del perfil separa tipos de la misma aerolinea", () => {
    const ual = resolveLivery("UAL123", "N12345");
    const nb = { reg: null, cargo: false, lod: "full" as const, cockpit: "angular" as const, deckRows: 1, doorFracs: [0.1, 0.86] };
    const wb = { reg: null, cargo: false, lod: "full" as const, cockpit: "raked" as const, deckRows: 1, doorFracs: [0.08, 0.36, 0.62, 0.88] };
    expect(liveryTextureKey(ual, nb)).not.toBe(liveryTextureKey(ual, wb));
    const a380 = { ...wb, deckRows: 2, doorFracs: [0.07, 0.29, 0.51, 0.71, 0.9] };
    expect(liveryTextureKey(ual, a380)).not.toBe(liveryTextureKey(ual, wb));
  });
});

describe("tailMotifFor (Fase 10.1)", () => {
  it("un motivo del registro pasa tal cual; uno desconocido cae a two-tone", async () => {
    const { tailMotifFor, TAIL_MOTIF_IDS } = await import("./liveryTexture");
    const ual = resolveLivery("UAL123", null);
    expect(tailMotifFor(ual.spec)).toBe("globe");
    expect(TAIL_MOTIF_IDS).toContain("globe");
    const roto = { ...ual.spec, tailMotif: "no-existe" as never };
    expect(tailMotifFor(roto)).toBe("two-tone");
  });

  it("jetBlue varia la textura por matricula (mosaico por avion)", () => {
    const a = resolveLivery("JBU1", "N1001");
    const b = resolveLivery("JBU2", "N2002");
    expect(liveryTextureKey(a, { reg: "N1001", cargo: false })).not.toBe(
      liveryTextureKey(b, { reg: "N2002", cargo: false })
    );
  });
});
