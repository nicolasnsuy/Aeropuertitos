import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { demoLive } from "../mode";
import { INK_DAY, INK_NIGHT } from "../palette";
import { inkStrength, surface } from "./ink";

describe("vista de tinta", () => {
  it("el contorno se apaga de lejos y nunca pasa de opaco", () => {
    let prev = 0;
    for (const s of [0.01, 0.1, 0.3, 0.6, 1, 2, 8]) {
      const k = inkStrength(s);
      expect(k.line).toBeGreaterThanOrEqual(prev);
      expect(k.line).toBeLessThanOrEqual(1);
      prev = k.line;
    }
    expect(inkStrength(0.1).crease).toBe(0);
  });
  it("fuera del navegador las superficies siguen siendo las clasicas", () => {
    expect(surface({ color: "#fff" })).toBeInstanceOf(THREE.MeshStandardMaterial);
  });
  it("la noche oscurece cada color del dia", () => {
    const lum = (c: string) => parseInt(c.slice(1, 3), 16) + parseInt(c.slice(3, 5), 16) + parseInt(c.slice(5, 7), 16);
    for (const k of ["grass", "apron", "taxiway", "runway", "roof"] as const) {
      expect(lum(INK_NIGHT[k])).toBeLessThan(lum(INK_DAY[k]));
    }
  });
  it("la demo es reproducible y sus aviones de puerta quedan ligados al stand", async () => {
    const a = await demoLive();
    expect(await demoLive()).toEqual(a);
    const demo = a.aircraft.filter((x) => x.hex.startsWith("demo"));
    expect(demo.length).toBeGreaterThan(20);
    for (const d of demo) expect(a.stands!.list.some((s) => s.hex === d.hex)).toBe(true);
  });
});
