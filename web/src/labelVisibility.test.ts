import { describe, expect, it } from "vitest";
import { LABEL_OVERVIEW_SCALE, shouldDrawAircraftLabel } from "./labelVisibility";

describe("etiquetas en el encuadre por defecto", () => {
  it("el seleccionado y el trafico en movimiento se rotulan aunque la escala sea baja", () => {
    expect(shouldDrawAircraftLabel(0.12, "a", "a", false)).toBe(true);
    expect(shouldDrawAircraftLabel(0.12, "b", "a", true)).toBe(true);
  });
  it("un estacionado en overview KIAD (~0.12) se rotula; bajo el piso no", () => {
    expect(shouldDrawAircraftLabel(0.12, "p", null, false)).toBe(true);
    expect(shouldDrawAircraftLabel(LABEL_OVERVIEW_SCALE - 0.01, "p", null, false)).toBe(false);
  });
});
