// Ajuste de los aviones que ruedan a la linea de rodaje mas cercana (Fase
// 22) y ruteo de esquinas sobre el grafo de taxiways/pistas para que la
// interpolacion entre fixes (10-30 s) no recorte curvas por el pasto.
import type { GeoFeature } from "./types";

const CELL = 100;
const FULL_M = 8; // hasta aca el ajuste es completo
const NONE_M = 20; // desde aca no hay ajuste
const MAX_ANGLE_DEG = 35;

interface Seg { ax: number; ay: number; ux: number; uy: number; len: number }
export type TaxiIndex = Map<string, Seg[]>;

export function buildTaxiIndex(features: GeoFeature[]): TaxiIndex {
  const index: TaxiIndex = new Map();
  for (const f of features) {
    if ((f.kind !== "taxiway" && f.kind !== "runway") || f.polygon) continue;
    for (let i = 0; i + 1 < f.path.length; i++) {
      const [ax, ay] = f.path[i], [bx, by] = f.path[i + 1];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 0.5) continue;
      const seg = { ax, ay, ux: (bx - ax) / len, uy: (by - ay) / len, len };
      const keys = new Set<string>();
      for (let d = 0; ; d = Math.min(len, d + CELL / 2)) {
        const cx = Math.floor((ax + seg.ux * d) / CELL), cy = Math.floor((ay + seg.uy * d) / CELL);
        for (const ox of [-1, 0, 1]) for (const oy of [-1, 0, 1]) keys.add(`${cx + ox},${cy + oy}`);
        if (d >= len) break;
      }
      for (const k of keys) {
        const list = index.get(k);
        if (list) list.push(seg); else index.set(k, [seg]);
      }
    }
  }
  return index;
}

// Ajuste hacia el eje: corrimiento (m) a sumar a la posicion reportada,
// rumbo del eje en el sentido de la marcha (Fase 31) y peso del ajuste
// (1 completo, 0 nada). null si no esta claro.
export interface TaxiSnap { dx: number; dy: number; headingDeg: number; k: number }

export function taxiSnap(index: TaxiIndex, x: number, y: number, headingDeg: number): TaxiSnap | null {
  const h = (headingDeg * Math.PI) / 180;
  const hx = Math.sin(h), hy = Math.cos(h);
  const minCos = Math.cos((MAX_ANGLE_DEG * Math.PI) / 180);
  let best = NONE_M, out: TaxiSnap | null = null;
  for (const s of index.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []) {
    const dot = s.ux * hx + s.uy * hy;
    if (Math.abs(dot) < minCos) continue;
    const t = Math.max(0, Math.min(s.len, (x - s.ax) * s.ux + (y - s.ay) * s.uy));
    const dx = s.ax + s.ux * t - x, dy = s.ay + s.uy * t - y;
    const d = Math.hypot(dx, dy);
    if (d >= best) continue;
    best = d;
    const k = Math.min(1, (NONE_M - d) / (NONE_M - FULL_M));
    const ux = dot >= 0 ? s.ux : -s.ux, uy = dot >= 0 ? s.uy : -s.uy;
    out = { dx: dx * k, dy: dy * k, headingDeg: ((Math.atan2(ux, uy) * 180) / Math.PI + 360) % 360, k };
  }
  return out;
}

// Corrimiento (m) a sumar a la posicion reportada. Cero si no esta claro.
export function taxiOffset(index: TaxiIndex, x: number, y: number, headingDeg: number): [number, number] {
  const s = taxiSnap(index, x, y, headingDeg);
  return s ? [s.dx, s.dy] : [0, 0];
}

// Minimum distance (m) from (x, y) to any taxiway/runway centerline segment.
export function pavementDist(index: TaxiIndex, x: number, y: number): number {
  let best = Infinity;
  for (const s of index.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []) {
    const t = Math.max(0, Math.min(s.len, (x - s.ax) * s.ux + (y - s.ay) * s.uy));
    const d = Math.hypot(s.ax + s.ux * t - x, s.ay + s.uy * t - y);
    if (d < best) best = d;
  }
  return best;
}

// Lightweight client-side taxiway/runway graph for routing ground interpolation
// around taxiway corners instead of cutting diagonally across grass.
export interface GroundNav {
  index: TaxiIndex;
  nodes: [number, number][];
  adj: [number, number][][];
  nodeGrid: Map<string, number[]>;
}

const NAV_SNAP_M = 12;
const NAV_CELL_M = 120;

export function buildGroundNav(features: GeoFeature[]): GroundNav {
  const index = buildTaxiIndex(features);
  const nodes: [number, number][] = [];
  const adj: [number, number][][] = [];
  const snapMap = new Map<string, number>();

  const getNode = (x: number, y: number): number => {
    const gx = Math.round(x / NAV_SNAP_M);
    const gy = Math.round(y / NAV_SNAP_M);
    const key = `${gx},${gy}`;
    const hit = snapMap.get(key);
    if (hit !== undefined) return hit;
    const id = nodes.length;
    nodes.push([x, y]);
    adj.push([]);
    snapMap.set(key, id);
    return id;
  };

  const addEdge = (a: number, b: number) => {
    if (a === b) return;
    const d = Math.hypot(nodes[a][0] - nodes[b][0], nodes[a][1] - nodes[b][1]);
    if (d < 0.5) return;
    if (!adj[a].some(([n]) => n === b)) adj[a].push([b, d]);
    if (!adj[b].some(([n]) => n === a)) adj[b].push([a, d]);
  };

  for (const f of features) {
    if ((f.kind !== "taxiway" && f.kind !== "runway") || f.polygon || f.path.length < 2) continue;
    let prev = getNode(f.path[0][0], f.path[0][1]);
    for (let i = 1; i < f.path.length; i++) {
      const [ax, ay] = f.path[i - 1];
      const [bx, by] = f.path[i];
      const segLen = Math.hypot(bx - ax, by - ay);
      // Subdivide long straight segments so intersections and entry projections stay tight.
      const steps = Math.max(1, Math.ceil(segLen / 45));
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const cur = getNode(ax + (bx - ax) * t, ay + (by - ay) * t);
        addEdge(prev, cur);
        prev = cur;
      }
    }
  }

  const nodeGrid = new Map<string, number[]>();
  for (let i = 0; i < nodes.length; i++) {
    const cx = Math.floor(nodes[i][0] / NAV_CELL_M);
    const cy = Math.floor(nodes[i][1] / NAV_CELL_M);
    const k = `${cx},${cy}`;
    const list = nodeGrid.get(k);
    if (list) list.push(i); else nodeGrid.set(k, [i]);
  }

  return { index, nodes, adj, nodeGrid };
}

function nearestNavNode(nav: GroundNav, x: number, y: number, maxDistM: number): number {
  const cx = Math.floor(x / NAV_CELL_M);
  const cy = Math.floor(y / NAV_CELL_M);
  let best = -1;
  let bestD = maxDistM;
  for (const ox of [-1, 0, 1]) {
    for (const oy of [-1, 0, 1]) {
      const list = nav.nodeGrid.get(`${cx + ox},${cy + oy}`);
      if (!list) continue;
      for (const id of list) {
        const d = Math.hypot(nav.nodes[id][0] - x, nav.nodes[id][1] - y);
        if (d < bestD) {
          bestD = d;
          best = id;
        }
      }
    }
  }
  return best;
}

// Returns a corner-following pavement polyline between consecutive ground fixes
// A -> B when the straight chord cuts across grass, or null if the straight chord
// is already on pavement (or no bounded taxiway detour exists).
export function groundSegmentPath(
  nav: GroundNav,
  ax: number,
  ay: number,
  bx: number,
  by: number
): [number, number][] | null {
  const chord = Math.hypot(bx - ax, by - ay);
  if (chord < 22 || chord > 900) return null;
  // Fast check: if midpoint is already on pavement, no corner detour needed.
  const mx = (ax + bx) / 2;
  const my = (ay + by) / 2;
  if (pavementDist(nav.index, mx, my) <= 14) return null;
  // Both endpoints must be reasonably close to the taxiway/runway network.
  const start = nearestNavNode(nav, ax, ay, 42);
  const goal = nearestNavNode(nav, bx, by, 42);
  if (start < 0 || goal < 0 || start === goal) return null;

  const maxCost = chord * 1.85 + 50;
  const gx = nav.nodes[goal][0];
  const gy = nav.nodes[goal][1];
  const gScore = new Map<number, number>([[start, 0]]);
  const prev = new Map<number, number>();
  const closed = new Set<number>();
  const open: [number, number][] = [[Math.hypot(nav.nodes[start][0] - gx, nav.nodes[start][1] - gy), start]];
  let pops = 0;

  while (open.length && pops++ < 250) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
    const [, n] = open.splice(bi, 1)[0];
    if (closed.has(n)) continue;
    if (n === goal) {
      const pts: [number, number][] = [];
      let cur: number | undefined = goal;
      while (cur !== undefined) {
        pts.push(nav.nodes[cur]);
        cur = prev.get(cur);
      }
      pts.reverse();
      if (pts.length < 2) return null;
      // Anchor exact endpoints so there are no jumps between adjacent fix intervals.
      pts[0] = [ax, ay];
      pts[pts.length - 1] = [bx, by];
      return pts;
    }
    closed.add(n);
    const gn = gScore.get(n)!;
    for (const [m, w] of nav.adj[n]) {
      if (closed.has(m)) continue;
      const ng = gn + w;
      if (ng > maxCost) continue;
      if (ng < (gScore.get(m) ?? Infinity)) {
        gScore.set(m, ng);
        prev.set(m, n);
        const h = Math.hypot(nav.nodes[m][0] - gx, nav.nodes[m][1] - gy);
        if (ng + h <= maxCost) open.push([ng + h, m]);
      }
    }
  }
  return null;
}

// Arc-length parameterized sampling along a polyline for u in [0, 1].
export interface PolylineSample {
  x: number;
  y: number;
  headingDeg: number;
  totalLen: number;
}

export function samplePolyline(
  pts: readonly [number, number][],
  u: number
): PolylineSample {
  return samplePolylineInto(pts, u, { x: 0, y: 0, headingDeg: 0, totalLen: 0 });
}

// Fase 35: la misma muestra escribiendo en un objeto reutilizable
// (el muestreo con retraso la llama por avion en tierra y frame).
export function samplePolylineInto(
  pts: readonly [number, number][],
  u: number,
  out: PolylineSample
): PolylineSample {
  let totalLen = 0;
  for (let i = 1; i < pts.length; i++) {
    totalLen += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  }
  const t = Math.min(1, Math.max(0, u)) * totalLen;
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1];
    const [bx, by] = pts[i];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 1e-6) continue;
    if (acc + len >= t || i === pts.length - 1) {
      const f = Math.min(1, Math.max(0, (t - acc) / len));
      out.x = ax + (bx - ax) * f;
      out.y = ay + (by - ay) * f;
      out.headingDeg = ((Math.atan2(bx - ax, by - ay) * 180) / Math.PI + 360) % 360;
      out.totalLen = totalLen;
      return out;
    }
    acc += len;
  }
  const last = pts[pts.length - 1];
  out.x = last[0];
  out.y = last[1];
  out.headingDeg = 0;
  out.totalLen = totalLen;
  return out;
}
