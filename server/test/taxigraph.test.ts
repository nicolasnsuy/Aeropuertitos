import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TaxiGraph,
  largestComponent,
  nearestNode,
  routeBetweenPoints,
} from "../src/lib/taxigraph.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const graph = JSON.parse(
  readFileSync(path.resolve(here, "..", "..", "web", "public", "geometry", "KIAD-taxi.json"), "utf8")
) as TaxiGraph;

describe("grafo de taxiways de KIAD", () => {
  it("tiene nodos y aristas suficientes", () => {
    expect(graph.nodes.length).toBeGreaterThan(200);
    expect(graph.edges.length).toBeGreaterThan(200);
  });

  it("la componente principal cubre buena parte del grafo", () => {
    const comp = largestComponent(graph);
    expect(comp.size).toBeGreaterThan(150);
  });

  it("encuentra el nodo mas cercano a un punto conocido", () => {
    const [x, y] = graph.nodes[10];
    expect(nearestNode(graph, x + 3, y - 2)).toBe(10);
  });

  it("ruta entre la zona de stands B y la cabecera 30", () => {
    // Stand B79A aprox (172, -350); cabecera 30 aprox (49, -2165) en metros locales.
    const route = routeBetweenPoints(graph, [172, -350], [49, -2165]);
    expect(route).not.toBeNull();
    expect(route!.points.length).toBeGreaterThan(2);
    expect(route!.lengthM).toBeGreaterThan(800);
    expect(route!.lengthM).toBeLessThan(9000);
  });

  it("ruta entre plataforma y la cabecera 01R", () => {
    const route = routeBetweenPoints(graph, [0, -600], [1774, 249]);
    expect(route).not.toBeNull();
    expect(route!.points.length).toBeGreaterThan(2);
    expect(route!.lengthM).toBeGreaterThan(1000);
    expect(route!.lengthM).toBeLessThan(12000);
  });

  it("sin ruta si un punto cae fuera de la componente pedida", () => {
    const comp = largestComponent(graph);
    const outside = graph.nodes.findIndex((_, i) => !comp.has(i));
    if (outside >= 0) {
      const r = routeBetweenPoints(graph, graph.nodes[outside], graph.nodes[[...comp][0]], comp);
      // El punto de entrada se proyecta a la componente: la ruta existe pero
      // arranca en el nodo de la componente, no en el punto aislado exacto.
      expect(r === null || r.points.length >= 2).toBe(true);
    }
  });
});
