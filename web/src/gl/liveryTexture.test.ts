import { describe, expect, it } from "vitest";
import { resolveLivery } from "../liveries";
import { liveryTextureKey, windowsAcross } from "./liveryTexture";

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
});
