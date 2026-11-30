// Grafo de taxiways (generado por scripts/build-taxi-graph.mjs) y ruteo por
// Dijkstra. Todo en metros locales con origen en el centro del aeropuerto.
export interface TaxiGraph {
  icao: string;
  origin: { lat: number; lon: number };
  snapM: number;
  nodes: [number, number][];
  edges: [number, number, number][]; // [nodoA, nodoB, largoM]
}

export interface TaxiRoute {
  points: [number, number][];
  lengthM: number;
  fromNode: number;
  toNode: number;
}

export function buildAdjacency(graph: TaxiGraph): Map<number, [number, number][]> {
  const adj = new Map<number, [number, number][]>();
  const push = (a: number, b: number, w: number) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a)!.push([b, w]);
  };
  for (const [a, b, w] of graph.edges) {
    push(a, b, w);
    push(b, a, w);
  }
  return adj;
}

// Componente conexa mas grande: el ruteo util vive ahi; los fragmentos
// aislados de OSM quedan fuera para no dar rutas imposibles.
export function largestComponent(graph: TaxiGraph): Set<number> {
  const adj = buildAdjacency(graph);
  const seen = new Set<number>();
  let best = new Set<number>();
  for (let i = 0; i < graph.nodes.length; i++) {
    if (seen.has(i) || !adj.has(i)) continue;
    const comp = new Set<number>([i]);
    const stack = [i];
    seen.add(i);
    while (stack.length) {
      const n = stack.pop()!;
      for (const [m] of adj.get(n) ?? []) {
        if (!comp.has(m)) {
          comp.add(m);
          seen.add(m);
          stack.push(m);
        }
      }
    }
    if (comp.size > best.size) best = comp;
  }
  return best;
}

export function nearestNode(
  graph: TaxiGraph,
  x: number,
  y: number,
  allowed?: Set<number>
): number {
  let best = -1;
  let bestD = Infinity;
  graph.nodes.forEach(([nx, ny], i) => {
    if (allowed && !allowed.has(i)) return;
    const d = (nx - x) ** 2 + (ny - y) ** 2;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  });
  return best;
}

// Dijkstra de nodo a nodo; devuelve la polilinea por los nodos del camino.
export function routeBetweenNodes(graph: TaxiGraph, from: number, to: number): TaxiRoute | null {
  if (from < 0 || to < 0) return null;
  if (from === to) {
    return { points: [graph.nodes[from]], lengthM: 0, fromNode: from, toNode: to };
  }
  const adj = buildAdjacency(graph);
  const dist = new Map<number, number>([[from, 0]]);
  const prev = new Map<number, number>();
  const visited = new Set<number>();
  // Cola de prioridad simple (los grafos son chicos, ~600 nodos).
  const pq: [number, number][] = [[0, from]];
  while (pq.length) {
    let bi = 0;
    for (let i = 1; i < pq.length; i++) if (pq[i][0] < pq[bi][0]) bi = i;
    const [d, n] = pq.splice(bi, 1)[0];
    if (visited.has(n)) continue;
    visited.add(n);
    if (n === to) break;
    for (const [m, w] of adj.get(n) ?? []) {
      const nd = d + w;
      if (nd < (dist.get(m) ?? Infinity)) {
        dist.set(m, nd);
        prev.set(m, n);
        pq.push([nd, m]);
      }
    }
  }
  if (!dist.has(to)) return null;
  const path: number[] = [to];
  while (path[0] !== from) path.unshift(prev.get(path[0])!);
  return {
    points: path.map((i) => graph.nodes[i]),
    lengthM: Math.round(dist.get(to)! * 10) / 10,
    fromNode: from,
    toNode: to,
  };
}

// Ruta entre dos puntos libres (metros locales), entrando y saliendo por el
// nodo mas cercano de la componente principal.
export function routeBetweenPoints(
  graph: TaxiGraph,
  from: [number, number],
  to: [number, number],
  component?: Set<number>
): TaxiRoute | null {
  const comp = component ?? largestComponent(graph);
  const a = nearestNode(graph, from[0], from[1], comp);
  const b = nearestNode(graph, to[0], to[1], comp);
  const inner = routeBetweenNodes(graph, a, b);
  if (!inner) return null;
  const points: [number, number][] = [from, ...inner.points, to];
  const extra =
    Math.hypot(from[0] - inner.points[0][0], from[1] - inner.points[0][1]) +
    Math.hypot(to[0] - inner.points[inner.points.length - 1][0], to[1] - inner.points[inner.points.length - 1][1]);
  return { ...inner, points, lengthM: Math.round((inner.lengthM + extra) * 10) / 10 };
}
