import { describe, expect, it } from "vitest";
import { GENERIC_SIZE, aircraftSize } from "./aircraftTypes";

describe("aircraftSize", () => {
  it("devuelve el tamano real de tipos conocidos", () => {
    expect(aircraftSize("B789", "A5")).toEqual({ length: 63.0, span: 60.1 });
    expect(aircraftSize("A388", null)).toEqual({ length: 72.7, span: 79.8 });
    expect(aircraftSize("E75L", "A3")).toEqual({ length: 31.7, span: 26.0 });
    expect(aircraftSize("b738", "A3")).toEqual({ length: 39.5, span: 35.9 });
  });

  it("cae al default de la categoria cuando el tipo no esta", () => {
    expect(aircraftSize("ZZZZ", "A5")).toEqual({ length: 64, span: 60 });
    expect(aircraftSize(null, "A3")).toEqual({ length: 32, span: 28 });
  });

  it("sin tipo ni categoria usa el generico", () => {
    expect(aircraftSize(null, null)).toBe(GENERIC_SIZE);
    expect(aircraftSize(undefined, undefined)).toBe(GENERIC_SIZE);
  });
});
