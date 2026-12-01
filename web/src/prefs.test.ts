import { describe, expect, it } from "vitest";
import { loadMenuHidden, saveMenuHidden, toggleMenuHidden } from "./prefs";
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
