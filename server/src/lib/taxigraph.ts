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

export interface EdgeProjection {
  u: number;
  v: number;
  px: number;
  py: number;
  dist: number;
}

// Project (x, y) onto the closest edge in the allowed component.
export function nearestEdgeProjection(
  graph: TaxiGraph,
  x: number,
  y: number,
  allowed?: Set<number>
): EdgeProjection | null {
  let best: EdgeProjection | null = null;
  let bestD2 = Infinity;
  for (const [u, v] of graph.edges) {
    if (allowed && (!allowed.has(u) || !allowed.has(v))) continue;
    const [ax, ay] = graph.nodes[u];
    const [bx, by] = graph.nodes[v];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 1e-6 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
    const px = ax + t * dx;
    const py = ay + t * dy;
    const d2 = (x - px) ** 2 + (y - py) ** 2;
    if (d2 < bestD2) {
      bestD2 = d2;
      best = { u, v, px, py, dist: Math.sqrt(d2) };
    }
  }
  return best;
}

function headingPenaltyM(
  from: [number, number],
  next: [number, number],
  headingDeg?: number | null
): number {
  if (headingDeg == null || !Number.isFinite(headingDeg)) return 0;
  const dx = next[0] - from[0];
  const dy = next[1] - from[1];
  const len = Math.hypot(dx, dy);
  if (len < 1) return 0;
  const rad = (headingDeg * Math.PI) / 180;
  const hx = Math.sin(rad);
  const hy = Math.cos(rad);
  const dot = (dx * hx + dy * hy) / len;
  // Penalize immediate U-turns / reverse directions along the taxiway.
  if (dot < -0.25) return 140;
  if (dot < 0.15) return 35;
  return 0;
}

// Ruta entre dos puntos libres (metros locales), proyectando sobre la arista
// mas cercana de la componente principal y respetando el rumbo si se informa.
export function routeBetweenPoints(
  graph: TaxiGraph,
  from: [number, number],
  to: [number, number],
  component?: Set<number>,
  headingDeg?: number | null
): TaxiRoute | null {
  const comp = component ?? largestComponent(graph);
  const toProj = nearestEdgeProjection(graph, to[0], to[1], comp);
  const b = toProj
    ? Math.hypot(graph.nodes[toProj.u][0] - toProj.px, graph.nodes[toProj.u][1] - toProj.py) <=
      Math.hypot(graph.nodes[toProj.v][0] - toProj.px, graph.nodes[toProj.v][1] - toProj.py)
      ? toProj.u
      : toProj.v
    : nearestNode(graph, to[0], to[1], comp);

  const fromProj = nearestEdgeProjection(graph, from[0], from[1], comp);
  const entryCandidates = fromProj
    ? [fromProj.u, fromProj.v]
    : [nearestNode(graph, from[0], from[1], comp)];
  const entryPt: [number, number] | null = fromProj ? [fromProj.px, fromProj.py] : null;

  let best: TaxiRoute | null = null;
  let bestScore = Infinity;

  for (const a of entryCandidates) {
    const inner = routeBetweenNodes(graph, a, b);
    if (!inner) continue;
    const pts: [number, number][] = [from];
    if (entryPt && Math.hypot(entryPt[0] - from[0], entryPt[1] - from[1]) > 1.5) {
      pts.push(entryPt);
    }
    for (const p of inner.points) {
      const prev = pts[pts.length - 1];
      if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1.5) pts.push(p);
    }
    if (toProj) {
      const prev = pts[pts.length - 1];
      if (Math.hypot(toProj.px - prev[0], toProj.py - prev[1]) > 1.5) {
        pts.push([toProj.px, toProj.py]);
      }
    }
    const prevEnd = pts[pts.length - 1];
    if (Math.hypot(to[0] - prevEnd[0], to[1] - prevEnd[1]) > 1.5) pts.push(to);

    let totalLen = 0;
    for (let i = 1; i < pts.length; i++) {
      totalLen += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    }
    // Check heading alignment against the first meaningful step along the taxiway.
    const anchor = entryPt ?? from;
    const firstStep = inner.points.length > 0 && Math.hypot(inner.points[0][0] - anchor[0], inner.points[0][1] - anchor[1]) > 2
      ? inner.points[0]
      : inner.points[1] ?? to;
    const score = totalLen + headingPenaltyM(anchor, firstStep, headingDeg);
    if (score < bestScore) {
      bestScore = score;
      best = {
        ...inner,
        points: pts,
        lengthM: Math.round(totalLen * 10) / 10,
      };
    }
  }

  return best;
}
