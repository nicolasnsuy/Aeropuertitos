import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  FOX_EVERY_S, SHUTTLE_ALT_M, SHUTTLE_AT_S, SHUTTLE_EVERY_S, foxAt, planEggs, shuttleAt, softGround,
} from "./easterEggs";
import type { GeoFeature } from "./types";

const iad: GeoFeature[] = JSON.parse(
  readFileSync(new URL("../public/geometry/KIAD.json", import.meta.url), "utf8"),
).features;
const plan = planEggs(iad);

describe("sorpresas de IAD (Fase 26)", () => {
  it("el transbordador pasa una vez cada dos horas, bajo y de sur a norte", () => {
    const base = 1_800_000_000 - (1_800_000_000 % SHUTTLE_EVERY_S) + SHUTTLE_AT_S;
    expect(shuttleAt(plan, base - 1)).toBeNull();
    const a = shuttleAt(plan, base + 10)!, b = shuttleAt(plan, base + 40)!;
    expect(a.z).toBe(SHUTTLE_ALT_M);
    expect(b.y).toBeGreaterThan(a.y);
    expect(shuttleAt(plan, base + 600)).toBeNull();
    let seen = 0;
    for (let t = base; t < base + SHUTTLE_EVERY_S; t += 5) if (shuttleAt(plan, t)) seen++;
    expect(seen * 5).toBeLessThan(120);
  });

  it("el zorro sale solo de noche, salvo forzado", () => {
    const t = 1_800_000_000 - (1_800_000_000 % FOX_EVERY_S) + 30;
    expect(foxAt(plan, t, false)).toBeNull();
    expect(foxAt(plan, t, true)).not.toBeNull();
    expect(foxAt(plan, t, false, true)).not.toBeNull();
  });

  it("el zorro pisa pasto todo el camino", () => {
    expect(plan.fox).not.toBeNull();
    const soft = softGround(iad);
    const t0 = 1_800_000_000 - (1_800_000_000 % FOX_EVERY_S);
    for (let s = 0; s < 300; s += 10) {
      const p = foxAt(plan, t0 + s, true);
      if (p) expect(soft([p.x, p.y])).toBe(true);
    }
  });
});
