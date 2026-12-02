import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  SAT_ZOOM_MAX,
  SAT_ZOOM_MIN,
  esriTileUrl,
  satCacheKey,
  satTilePath,
  selectPurgeVictims,
  type CacheEntry,
} from "../src/lib/sat";

describe("satTilePath", () => {
  it("arma la ruta z/x/y.jpg dentro de la cache", () => {
    expect(satTilePath("/data/sat", 16, 18667, 25057)).toBe(path.join("/data/sat", "16", "18667", "25057.jpg"));
  });
  it("rechaza zooms fuera de rango", () => {
    expect(satTilePath("/d", SAT_ZOOM_MIN - 1, 0, 0)).toBeNull();
    expect(satTilePath("/d", SAT_ZOOM_MAX + 1, 0, 0)).toBeNull();
  });
  it("rechaza indices imposibles para el zoom", () => {
    expect(satTilePath("/d", 12, 4096, 0)).toBeNull(); // 2^12 = 4096 columnas: 0..4095
    expect(satTilePath("/d", 12, 4095, 4095)).not.toBeNull();
    expect(satTilePath("/d", 12, -1, 0)).toBeNull();
    expect(satTilePath("/d", 12, 0, -1)).toBeNull();
  });
  it("rechaza no enteros (nada de path traversal por parametros raros)", () => {
    expect(satTilePath("/d", 16.5, 1, 1)).toBeNull();
    expect(satTilePath("/d", 16, Number.NaN, 1)).toBeNull();
  });
});

describe("esriTileUrl y clave de cache", () => {
  it("Esri ordena z/y/x en la URL", () => {
    expect(esriTileUrl(16, 18667, 25057)).toContain("/tile/16/25057/18667");
  });
  it("la clave es z/x/y estable", () => {
    expect(satCacheKey(18, 1, 2)).toBe("18/1/2");
  });
});

describe("selectPurgeVictims", () => {
  const e = (name: string, size: number, mtimeMs: number): CacheEntry => ({ path: name, size, mtimeMs });
  it("no borra nada bajo el tope", () => {
    expect(selectPurgeVictims([e("a", 10, 1)], 10, 100)).toEqual([]);
  });
  it("borra las mas viejas hasta volver bajo el tope", () => {
    const entries = [e("nueva", 50, 300), e("vieja", 50, 100), e("media", 50, 200)];
    expect(selectPurgeVictims(entries, 150, 100)).toEqual(["vieja"]);
    expect(selectPurgeVictims(entries, 150, 40)).toEqual(["vieja", "media", "nueva"]);
  });
  it("no muta la lista de entrada", () => {
    const entries = [e("b", 50, 200), e("a", 50, 100)];
    selectPurgeVictims(entries, 100, 10);
    expect(entries.map((x) => x.path)).toEqual(["b", "a"]);
  });
});
