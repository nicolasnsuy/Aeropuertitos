import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
// @ts-expect-error modulo .mjs sin tipos
import { joinRing } from "../../../scripts/geometry-extras.mjs";
import { JetBridgeLayer } from "../gl/jetBridgeLayer";
import type { GeoFeature } from "../types";
import { buildHeroes, heroKind } from "./index";
import { Frame, HeroKit, type P2 } from "./kit";
import { metroStation } from "./models";
import { inkRoof } from "./roofs";

const geo = (icao: string): GeoFeature[] =>
  JSON.parse(readFileSync(new URL(`../../public/geometry/${icao}.json`, import.meta.url), "utf8")).features;
const square = (s: number): P2[] => [[0, 0], [s, 0], [s, s], [0, s], [0, 0]];
const finite = (g: THREE.BufferGeometry) =>
  [...(g.getAttribute("position").array as Float32Array)].every(Number.isFinite);

describe("modelos de IAD", () => {
  const features = geo("KIAD");
  const { kit, replaced } = buildHeroes(features);
  const names = [...replaced].map((f) => f.name);

  it("reemplaza terminal, concourses, garages y torres", () => {
    for (const n of [
      "Washington-Dulles International Airport, Main Terminal", "Concourse A", "Concourse A & B",
      "Concourses C & D", "Concourse E", "Z Gates", "International Arrivals Building", "Garage 1", "Garage 2",
      "IAD Air Traffic Control Tower", "IAD Historic Air Traffic Control Tower", "Dulles Airport Ramp Tower",
      "United Airlines Hangar",
    ]) expect(names, n).toContain(n);
    expect(names).not.toContain("FEDEX");
  });

  it("sin coordenadas imposibles y con solidos y vidrio", () => {
    expect(kit.solid.length).toBeGreaterThan(100);
    expect(kit.glass.length).toBeGreaterThan(20);
    expect([...kit.solid, ...kit.glass].every(finite)).toBe(true);
  });

  it("cada modelo reclama una sola huella de terminal principal", () => {
    expect(features.filter((f) => heroKind(f) === "main")).toHaveLength(1);
  });
});

it("KDCA arma sus modelos sin coordenadas imposibles", () => {
  const { kit } = buildHeroes(geo("KDCA"));
  expect([...kit.solid, ...kit.glass].every(finite)).toBe(true);
});

it("la boveda de la estacion mira hacia afuera", () => {
  const kit = new HeroKit();
  metroStation(kit, new Frame([0, 0], 1, 0), 180);
  // Los quads de la boveda son los unicos de 6 vertices por encima del muro.
  let up = 0, down = 0;
  for (const g of kit.solid) {
    const p = g.getAttribute("position"), n = g.getAttribute("normal");
    if (p.count !== 6 || p.getY(0) < 10.4) continue;
    if (n.getY(0) > 0) up++; else down++;
  }
  expect(up).toBeGreaterThan(0);
  expect(down).toBe(0);
});

describe("azoteas", () => {
  it("un techo chico no lleva nada; uno grande lleva equipos, siempre iguales", () => {
    const a = new HeroKit(), b = new HeroKit(), c = new HeroKit();
    inkRoof(a, square(8), 6, "lowrise");
    inkRoof(b, square(60), 6, "lowrise");
    inkRoof(c, square(60), 6, "lowrise");
    expect(a.solid).toHaveLength(0);
    expect(b.solid.length).toBeGreaterThan(5);
    expect(c.solid.length).toBe(b.solid.length);
  });
});

it("joinRing cierra vias sueltas aunque vengan al reves", () => {
  const r = joinRing([[1, 2, 3], [5, 4, 3], [5, 6, 1]]);
  expect(r[0]).toBe(r.at(-1));
  expect(new Set(r)).toEqual(new Set([1, 2, 3, 4, 5, 6]));
});

it("el puente llega a la puerta y respeta el largo minimo", () => {
  const scene = new THREE.Scene();
  const layer = new JetBridgeLayer(scene, 1, new THREE.MeshBasicMaterial());
  layer.set(0, [0, 0], [20, 0], 2);
  layer.commit();
  const maxX = () => {
    const m = new THREE.Matrix4(), v = new THREE.Vector3();
    let best = -Infinity;
    scene.traverse((o) => {
      if (!(o instanceof THREE.InstancedMesh)) return;
      o.getMatrixAt(0, m);
      const p = o.geometry.getAttribute("position");
      for (let i = 0; i < p.count; i++) best = Math.max(best, v.fromBufferAttribute(p, i).applyMatrix4(m).x);
    });
    return best;
  };
  expect(maxX()).toBeGreaterThan(19.5);
  expect(maxX()).toBeLessThan(22.5);
  layer.set(0, [0, 0], [2, 0], 13);
  expect(maxX()).toBeGreaterThan(13);
  layer.dispose();
  expect(scene.children).toHaveLength(0);
});
