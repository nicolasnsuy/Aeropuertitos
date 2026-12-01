import { describe, expect, it } from "vitest";
import { isWebGLAvailable } from "./webgl";

// Camino de fallback (Fase 5): sin WebGL la app usa el motor 2D. La
// deteccion es inyectable para testearla sin navegador.
describe("isWebGLAvailable", () => {
  it("true si el canvas devuelve un contexto webgl2", () => {
    const fake = {
      getContext: (type: string) =>
        type === "webgl2" ? { getExtension: () => null } : null,
    } as unknown as HTMLCanvasElement;
    expect(isWebGLAvailable(() => fake)).toBe(true);
  });

  it("true si solo hay webgl1", () => {
    const fake = {
      getContext: (type: string) =>
        type === "webgl" ? { getExtension: () => null } : null,
    } as unknown as HTMLCanvasElement;
    expect(isWebGLAvailable(() => fake)).toBe(true);
  });

  it("false si no hay ningun contexto", () => {
    const fake = { getContext: () => null } as unknown as HTMLCanvasElement;
    expect(isWebGLAvailable(() => fake)).toBe(false);
  });

  it("false si la fabrica devuelve null o lanza", () => {
    expect(isWebGLAvailable(() => null)).toBe(false);
    expect(
      isWebGLAvailable(() => {
        throw new Error("sin DOM");
      })
    ).toBe(false);
  });

  it("false en entorno node sin document (default)", () => {
    expect(isWebGLAvailable()).toBe(false);
  });
});
