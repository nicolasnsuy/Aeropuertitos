import { describe, expect, it } from "vitest";
import {
  FAR_ENTER_PX,
  FAR_EXIT_PX,
  wantFar,
  FULL_ENTER_PX,
  FULL_EXIT_PX,
  desiredLod,
  resolveLods,
  type LodItem,
} from "./lod";

const item = (hex: string, px: number, current: LodItem["current"] = "simple", selected = false): LodItem => ({
  hex,
  px,
  current,
  selected,
});

describe("desiredLod (histeresis)", () => {
  it("un SIMPLE entra a FULL recien en el umbral de entrada", () => {
    expect(desiredLod(item("A", FULL_ENTER_PX - 1))).toBe("simple");
    expect(desiredLod(item("A", FULL_ENTER_PX))).toBe("full");
    expect(desiredLod(item("A", FULL_ENTER_PX + 40))).toBe("full");
  });

  it("un FULL se mantiene hasta el umbral de salida (mas bajo)", () => {
    expect(FULL_EXIT_PX).toBeLessThan(FULL_ENTER_PX);
    expect(desiredLod(item("A", FULL_EXIT_PX + 5, "full"))).toBe("full");
    expect(desiredLod(item("A", FULL_ENTER_PX - 5, "full"))).toBe("full");
    expect(desiredLod(item("A", FULL_EXIT_PX - 1, "full"))).toBe("simple");
  });

  it("en la banda intermedia el LOD no cambia (sin parpadeo)", () => {
    const mid = (FULL_ENTER_PX + FULL_EXIT_PX) / 2;
    expect(desiredLod(item("A", mid, "simple"))).toBe("simple");
    expect(desiredLod(item("A", mid, "full"))).toBe("full");
  });

  it("el seleccionado es siempre FULL", () => {
    expect(desiredLod(item("A", 5, "simple", true))).toBe("full");
  });
});

describe("resolveLods (tope por calidad)", () => {
  it("cap 0: nadie en FULL salvo el seleccionado", () => {
    const out = resolveLods([item("A", 500), item("B", 400), item("S", 10, "simple", true)], 0);
    expect(out.get("A")).toBe("simple");
    expect(out.get("B")).toBe("simple");
    expect(out.get("S")).toBe("full");
  });

  it("cap negativo (Baja): SIMPLE para todos, ni el seleccionado", () => {
    const out = resolveLods([item("A", 500), item("S", 10, "simple", true)], -1);
    expect(out.get("A")).toBe("simple");
    expect(out.get("S")).toBe("simple");
  });

  it("con tope, quedan en FULL los mas grandes en pantalla", () => {
    const items = [item("A", 120), item("B", 300), item("C", 200), item("D", 95)];
    const out = resolveLods(items, 2);
    expect(out.get("B")).toBe("full");
    expect(out.get("C")).toBe("full");
    expect(out.get("A")).toBe("simple");
    expect(out.get("D")).toBe("simple");
  });

  it("sin tope efectivo, respeta la histeresis individual", () => {
    const items = [item("A", 80, "full"), item("B", 80, "simple")];
    const out = resolveLods(items, 25);
    expect(out.get("A")).toBe("full");
    expect(out.get("B")).toBe("simple");
  });
});

describe("wantFar (Fase 28)", () => {
  it("entra por debajo de FAR_ENTER_PX y sale recien sobre FAR_EXIT_PX", () => {
    expect(wantFar(FAR_ENTER_PX - 1, false, false)).toBe(true);
    expect(wantFar(FAR_ENTER_PX + 1, false, false)).toBe(false);
    expect(wantFar(FAR_ENTER_PX + 1, true, false)).toBe(true);
    expect(wantFar(FAR_EXIT_PX + 1, true, false)).toBe(false);
  });
  it("el seleccionado nunca va lejano", () => {
    expect(wantFar(5, true, true)).toBe(false);
  });
});
