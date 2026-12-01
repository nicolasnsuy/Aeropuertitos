import { describe, expect, it } from "vitest";
import {
  isSmallCoarseViewport,
  loadMenuHidden,
  loadMenuHiddenSaved,
  resolveInitialMenuHidden,
  saveMenuHidden,
  toggleMenuHidden,
} from "./prefs";
import type { StorageLike } from "./quality";

function fakeStorage(): StorageLike & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

describe("menu lateral persistido", () => {
  it("default: visible (no oculto)", () => {
    expect(loadMenuHidden(fakeStorage())).toBe(false);
    expect(loadMenuHidden(null)).toBe(false);
  });
  it("roundtrip: guardar oculto y volver a leer", () => {
    const s = fakeStorage();
    saveMenuHidden(true, s);
    expect(s.map.get("aeropuertitos-menu")).toBe("1");
    expect(loadMenuHidden(s)).toBe(true);
    saveMenuHidden(false, s);
    expect(loadMenuHidden(s)).toBe(false);
  });
  it("toggle es su propia inversa", () => {
    expect(toggleMenuHidden(false)).toBe(true);
    expect(toggleMenuHidden(true)).toBe(false);
    expect(toggleMenuHidden(toggleMenuHidden(true))).toBe(true);
  });
  it("storage que lanza no rompe", () => {
    const bad: StorageLike = {
      getItem: () => { throw new Error("bloqueado"); },
      setItem: () => { throw new Error("bloqueado"); },
      removeItem: () => {},
    };
    expect(loadMenuHidden(bad)).toBe(false);
    expect(() => saveMenuHidden(true, bad)).not.toThrow();
  });
});

describe("defaults moviles del menu (Fase 7)", () => {
  it("loadMenuHiddenSaved distingue 'nunca elegido' de la eleccion", () => {
    const s = fakeStorage();
    expect(loadMenuHiddenSaved(s)).toBeNull();
    saveMenuHidden(true, s);
    expect(loadMenuHiddenSaved(s)).toBe(true);
    saveMenuHidden(false, s);
    expect(loadMenuHiddenSaved(s)).toBe(false);
    expect(loadMenuHiddenSaved(null)).toBeNull();
  });
  it("viewport chico y tactil se detecta; escritorio o mouse, no", () => {
    expect(isSmallCoarseViewport(390, true)).toBe(true);
    expect(isSmallCoarseViewport(760, true)).toBe(true);
    expect(isSmallCoarseViewport(761, true)).toBe(false);
    expect(isSmallCoarseViewport(390, false)).toBe(false);
    expect(isSmallCoarseViewport(1280, true)).toBe(false);
    expect(isSmallCoarseViewport(0, true)).toBe(false);
  });
  it("sin preferencia: movil arranca oculto, escritorio visible", () => {
    expect(resolveInitialMenuHidden(null, 390, true)).toBe(true);
    expect(resolveInitialMenuHidden(null, 1440, false)).toBe(false);
  });
  it("con preferencia guardada manda ella en cualquier pantalla", () => {
    expect(resolveInitialMenuHidden(false, 390, true)).toBe(false);
    expect(resolveInitialMenuHidden(true, 1440, false)).toBe(true);
  });
});
