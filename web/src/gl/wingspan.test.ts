import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildAircraft } from "./aircraftModel";
import { modelParams } from "./modelParams";

// La envergadura dibujada tiene que ser la del tipo (Fase 28: la punta
// raked del 787 quedaba afuera y el avion media ~70 m en vez de 60).
// Sin navegador: las luces piden un canvas para su halo; alcanza uno mudo.
const ctx = new Proxy({}, { get: () => () => ({ addColorStop() {} }) });
(globalThis as unknown as { document: unknown }).document ??= {
  createElement: () => ({ width: 0, height: 0, getContext: () => ctx }),
};
const m = new THREE.MeshBasicMaterial();
const mats = { fuselage: m, decal: m, decalFlip: m, tail: m, engine: m, winglet: m };

function drawnSpan(type: string): number {
  const p = modelParams(type, "A5", null);
  const { group, lights } = buildAircraft(p, mats as never, "full");
  group.remove(lights.group);
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  return box.max.z - box.min.z;
}

describe("envergadura dibujada (Fase 28)", () => {
  for (const [type, span] of [["B789", 60.1], ["B78X", 60.1], ["A320", 35.8], ["B738", 35.8]] as const) {
    it(`${type} mide su envergadura real`, () => {
      const d = drawnSpan(type);
      expect(d).toBeGreaterThan(span * 0.95);
      expect(d).toBeLessThan(span * 1.04);
    });
  }
});
