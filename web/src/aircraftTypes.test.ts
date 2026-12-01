import { describe, expect, it } from "vitest";
import { GENERIC_SIZE, aircraftSize } from "./aircraftTypes";

// Fase 4: AircraftSize suma tailHeight (altura de cola real) para la deriva
// vertical del modelo pseudo 3D; por eso las expectativas la incluyen.
describe("aircraftSize", () => {
  it("devuelve el tamano real de tipos conocidos", () => {
    expect(aircraftSize("B789", "A5")).toEqual({ length: 63.0, span: 60.1, tailHeight: 17.0 });
    expect(aircraftSize("A388", null)).toEqual({ length: 72.7, span: 79.8, tailHeight: 24.1 });
    expect(aircraftSize("E75L", "A3")).toEqual({ length: 31.7, span: 26.0, tailHeight: 9.9 });
    expect(aircraftSize("b738", "A3")).toEqual({ length: 39.5, span: 35.9, tailHeight: 12.5 });
  });

  it("cae al default de la categoria cuando el tipo no esta", () => {
    expect(aircraftSize("ZZZZ", "A5")).toEqual({ length: 64, span: 60, tailHeight: 17 });
    expect(aircraftSize(null, "A3")).toEqual({ length: 32, span: 28, tailHeight: 9 });
  });

  it("sin tipo ni categoria usa el generico", () => {
    expect(aircraftSize(null, null)).toBe(GENERIC_SIZE);
    expect(aircraftSize(undefined, undefined)).toBe(GENERIC_SIZE);
  });

  it("todo tipo de la tabla tiene altura de cola positiva y menor que el largo", () => {
    for (const code of ["A388", "B744", "B789", "A321", "CRJ9", "AT76", "A339"]) {
      const s = aircraftSize(code, null);
      expect(s.tailHeight).toBeGreaterThan(0);
      expect(s.tailHeight).toBeLessThan(s.length);
    }
  });
});
