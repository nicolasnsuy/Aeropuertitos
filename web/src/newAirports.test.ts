// Aeropuertos nuevos de la rama aeropuertos-bog-mvd: SKBO (Bogota El
// Dorado) y SUMU (Montevideo Carrasco) se enchufan a los mismos
// sistemas que KIAD/KDCA. Estos tests corren contra la geometria REAL
// generada (web/public/geometry), el perfil de iluminacion declarado
// (lightingProfiles.ts, el camino sin NASR) y el grafo de rodaje.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildAirfieldLights, type AirfieldLight } from "./airfieldLights";
import { lightingProfileFor } from "./lightingProfiles";
import { deriveStandOrientations } from "./standOrientation";
import { deriveLoungeDocks } from "./lounges";
import type { GeoFeature } from "./types";

const load = (f: string) =>
  JSON.parse(readFileSync(new URL(`../public/geometry/${f}.json`, import.meta.url), "utf8"));
const featuresOf = (icao: string): GeoFeature[] => load(icao).features;
const graphOf = (icao: string) => load(`${icao}-taxi`);

const NEW_AIRPORTS = ["SKBO", "SUMU"] as const;

describe("geometria real SKBO/SUMU: la misma vara estructural que KIAD/KDCA", () => {
  for (const icao of NEW_AIRPORTS) {
    it(`${icao}: pistas con designadores, stands mapeados, terminales y holds`, () => {
      const features = featuresOf(icao);
      const runways = features.filter((f) => f.kind === "runway");
      expect(runways.length).toBe(2);
      for (const r of runways) expect(r.ref).toMatch(/^\d{2}[LRC]?\/\d{2}[LRC]?$/);
      // Stands reales de OSM (nada derivado): SKBO 135, SUMU 51 al generar.
      expect(features.filter((f) => f.kind === "parking_position").length).toBeGreaterThan(40);
      expect(features.filter((f) => f.kind === "terminal").length).toBeGreaterThanOrEqual(1);
      expect(features.filter((f) => f.kind === "hold").length).toBeGreaterThanOrEqual(1);
      expect(features.filter((f) => f.kind === "taxiway").length).toBeGreaterThan(40);
    });

    it(`${icao}: el grafo de rodaje cubre las plataformas (componente principal)`, () => {
      const features = featuresOf(icao);
      const graph = graphOf(icao);
      // Componente conexa mas grande, misma cuenta que check-geometry.
      const adj = new Map<number, number[]>();
      for (const [a, b] of graph.edges as [number, number, number][]) {
        adj.set(a, [...(adj.get(a) ?? []), b]);
        adj.set(b, [...(adj.get(b) ?? []), a]);
      }
      const seen = new Set<number>();
      let main = new Set<number>();
      for (let i = 0; i < graph.nodes.length; i++) {
        if (seen.has(i) || !adj.has(i)) continue;
        const comp = new Set<number>([i]);
        const stack = [i];
        seen.add(i);
        while (stack.length) {
          const n = stack.pop()!;
          for (const m of adj.get(n) ?? []) {
            if (!comp.has(m)) {
              comp.add(m);
              seen.add(m);
              stack.push(m);
            }
          }
        }
        if (comp.size > main.size) main = comp;
      }
      expect(main.size / graph.nodes.length).toBeGreaterThanOrEqual(0.85);
      // Todo stand a menos de 200 m de un nodo de la componente principal.
      const mainNodes = [...main].map((i) => graph.nodes[i] as [number, number]);
      const stands = features.filter((f) => f.kind === "parking_position");
      for (const s of stands) {
        const [sx, sy] = s.path[Math.floor(s.path.length / 2)];
        const d = Math.min(...mainNodes.map(([nx, ny]) => Math.hypot(nx - sx, ny - sy)));
        expect(d, `${icao} stand ${s.ref ?? ""}`).toBeLessThanOrEqual(200);
      }
    });

    it(`${icao}: la orientacion de stands se deriva sin romper (taxiway o edificio)`, () => {
      const features = featuresOf(icao);
      const stands = features.filter((f) => f.kind === "parking_position").length;
      const res = deriveStandOrientations(features);
      expect(res.total).toBe(stands);
      // La mayoria resuelve por centerline cercana o por edificio.
      expect(res.taxiway + res.flipped + res.building).toBeGreaterThan(stands * 0.5);
    });

    it(`${icao}: las rutas de lounges se saltean limpio (la flota es solo de KIAD)`, () => {
      const features = featuresOf(icao);
      const stands = features
        .filter((f) => f.kind === "parking_position")
        .map((f) => ({ x: f.path[0][0], y: f.path[0][1] }));
      // Sin "Main Terminal"/"Concourse ..." cae a la tabla de respaldo,
      // sin lanzar: el llamador (App/renderer) ademas solo crea la
      // flota cuando la escena es KIAD.
      const docks = deriveLoungeDocks(features, stands);
      expect(Array.isArray(docks)).toBe(true);
      expect(docks.length).toBeGreaterThanOrEqual(1);
    });
  }
});

describe("perfil de iluminacion declarado (camino sin NASR)", () => {
  it("KIAD/KDCA no tienen perfil: van por su archivo NASR", () => {
    expect(lightingProfileFor("KIAD")).toBeNull();
    expect(lightingProfileFor("KDCA")).toBeNull();
    expect(lightingProfileFor(null)).toBeNull();
    expect(lightingProfileFor("XXXX")).toBeNull();
  });

  for (const icao of NEW_AIRPORTS) {
    it(`${icao}: las pistas del perfil son exactamente las de la geometria`, () => {
      const profile = lightingProfileFor(icao);
      expect(profile).not.toBeNull();
      const geoRefs = featuresOf(icao)
        .filter((f) => f.kind === "runway")
        .map((f) => f.ref)
        .sort();
      expect(profile!.runways.map((r) => r.id).sort()).toEqual(geoRefs);
      // El perfil se declara como tal: la procedencia queda en `source`.
      expect(profile!.source).toContain("Perfil declarado");
    });
  }

  it("SKBO: luces completas con ALS y TDZ donde la fuente los respalda", () => {
    const lights = buildAirfieldLights(featuresOf("SKBO"), lightingProfileFor("SKBO"), [0, 0]);
    const count = (k: AirfieldLight["kind"]) => lights.filter((l) => l.kind === k).length;
    expect(lights.length).toBeGreaterThan(800);
    expect(count("edge")).toBeGreaterThan(250);
    expect(count("centerline")).toBeGreaterThan(400);
    expect(count("tdz")).toBeGreaterThan(0);
    expect(count("als")).toBeGreaterThan(100);
    expect(count("flasher")).toBeGreaterThan(0);
    expect(count("papi")).toBe(16); // 4 cabeceras x 4 unidades
  });

  it("SUMU: perfil estandar conservador, sin ALS ni TDZ inventados", () => {
    const lights = buildAirfieldLights(featuresOf("SUMU"), lightingProfileFor("SUMU"), [0, 0]);
    const count = (k: AirfieldLight["kind"]) => lights.filter((l) => l.kind === k).length;
    expect(lights.length).toBeGreaterThan(350);
    expect(count("edge")).toBeGreaterThan(150);
    expect(count("centerline")).toBeGreaterThan(150); // solo la 07/25
    expect(count("als")).toBe(0);
    expect(count("flasher")).toBe(0);
    expect(count("tdz")).toBe(0);
    expect(count("papi")).toBe(16);
  });

  it("sin perfil ni NASR no hay luces (el comportamiento de siempre)", () => {
    expect(buildAirfieldLights(featuresOf("SUMU"), null, [0, 0])).toEqual([]);
  });
});
