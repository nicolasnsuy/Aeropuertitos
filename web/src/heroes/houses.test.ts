import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildHeroes } from "./index";
import { isHouse } from "./models";
import type { GeoFeature } from "../types";

describe("casas de barrio (Fase 30)", () => {
  const g = JSON.parse(readFileSync("public/geometry/SUMU.json", "utf8")) as { features: GeoFeature[] };
  it("las casas derivadas de SUMU son casas y salen en una malla", () => {
    const homes = g.features.filter(isHouse);
    expect(homes.length).toBeGreaterThan(20000);
    const { kit, replaced } = buildHeroes(g.features);
    for (const f of homes.slice(0, 50)) expect(replaced.has(f)).toBe(true);
    // Una malla por sector de 600 m (el renderer recorta por sector).
    const raws = kit.solid.filter((s) => s.getAttribute("position").count > 300);
    expect(raws.length).toBeGreaterThan(20);
    for (const s of raws) {
      s.computeBoundingBox();
      const b = s.boundingBox!;
      expect(b.max.x - b.min.x).toBeLessThan(700);
    }
    expect(Object.keys(raws[0].attributes).sort()).toEqual(Object.keys(kit.solid[0].attributes).sort());
  });
});
