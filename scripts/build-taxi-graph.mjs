// Construye el grafo de taxiways a partir del JSON de geometria generado por
// fetch-geometry.mjs: nodos = puntos de las centerlines agrupados por cercania
// (snap de 15 m, captura extremos e intersecciones), aristas = tramos entre
// puntos consecutivos de cada taxiway, con su largo en metros.
// Salida: web/public/geometry/<ICAO>-taxi.json
//   { icao, origin, snapM, nodes: [[x,y],...], edges: [[a,b,largo],...] }
// Uso standalone: node scripts/build-taxi-graph.mjs KIAD
//
// Fase 26: en DCA OSM no tiene las calles de plataforma, asi que muchos stands
// quedan a 200-370 m del grafo y la ruta cruzaba la terminal en linea recta.
// connectStands suma la linea de entrada del stand y un conector desde su
// punta del lado de rodaje hasta el punto mas cercano del grafo que no cruce
// un edificio. Los stands se procesan del mas cercano al mas lejano, asi los
// lejanos se cuelgan de los conectores ya puestos y arman calles de plataforma.
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SNAP_M = 15;
// Un stand cuya punta queda a menos de esto del grafo entra bien en linea recta.
export const STAND_NEAR_M = 60;
// Mas lejos que esto no se inventa conector (seria cruzar medio aeropuerto).
export const STAND_MAX_M = 450;
const BLOCKING = new Set(["terminal", "hangar", "building"]);

export function buildTaxiGraph(geometry) {
  const taxiways = geometry.features.filter((f) => f.kind === "taxiway" && !f.polygon);
  // 1) Clustering de puntos por grilla de SNAP_M con chequeo de vecinos
  //    (union-find sobre puntos que estan a menos de SNAP_M).
  const pts = [];
  for (const f of taxiways) for (const p of f.path) pts.push(p);
  const parent = pts.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const union = (a, b) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const cell = SNAP_M;
  const grid = new Map();
  pts.forEach((p, i) => {
    const key = `${Math.floor(p[0] / cell)},${Math.floor(p[1] / cell)}`;
    if (!grid.has(key)) grid.set(key, []);
    grid.get(key).push(i);
  });
  const keyOf = (x, y) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  pts.forEach((p, i) => {
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = grid.get(keyOf(p[0] + dx * cell, p[1] + dy * cell)) || [];
        for (const j of bucket) {
          if (j <= i) continue;
          const q = pts[j];
          if (Math.hypot(p[0] - q[0], p[1] - q[1]) < SNAP_M) union(i, j);
        }
      }
    }
  });
  // 2) Nodos = centroide de cada cluster
  const clusters = new Map();
  pts.forEach((p, i) => {
    const r = find(i);
    if (!clusters.has(r)) clusters.set(r, []);
    clusters.get(r).push(p);
  });
  const nodes = [];
  const nodeIndexOfPoint = new Array(pts.length);
  const rootToNode = new Map();
  for (const [root, members] of clusters) {
    const cx = members.reduce((s, p) => s + p[0], 0) / members.length;
    const cy = members.reduce((s, p) => s + p[1], 0) / members.length;
    rootToNode.set(root, nodes.length);
    nodes.push([Math.round(cx * 10) / 10, Math.round(cy * 10) / 10]);
  }
  pts.forEach((_, i) => { nodeIndexOfPoint[i] = rootToNode.get(find(i)); });
  // 3) Aristas entre nodos de puntos consecutivos de cada taxiway
  const edgeMap = new Map();
  let offset = 0;
  for (const f of taxiways) {
    for (let i = 0; i + 1 < f.path.length; i++) {
      const a = nodeIndexOfPoint[offset + i];
      const b = nodeIndexOfPoint[offset + i + 1];
      if (a === b) continue;
      const w = Math.hypot(nodes[a][0] - nodes[b][0], nodes[a][1] - nodes[b][1]);
      if (w < 0.5) continue;
      const key = a < b ? `${a}-${b}` : `${b}-${a}`;
      if (!edgeMap.has(key)) edgeMap.set(key, [a, b, Math.round(w * 10) / 10]);
    }
    offset += f.path.length;
  }
  const graph = {
    icao: geometry.icao,
    origin: geometry.origin,
    snapM: SNAP_M,
    nodes,
    edges: [...edgeMap.values()],
  };
  connectStands(graph, geometry);
  connectRunwayEnds(graph, geometry);
  return graph;
}

// Cabeceras lejos del grafo (SUMU: ~345-364 m): un conector al punto
// mas cercano del rodaje, mismo criterio que los stands de DCA.
export const RUNWAY_END_NEAR_M = 150;
export const RUNWAY_END_MAX_M = 450;

function mainComponentMask(graph) {
  const adj = graph.nodes.map(() => []);
  for (const [a, b] of graph.edges) { adj[a].push(b); adj[b].push(a); }
  const comp = new Array(graph.nodes.length).fill(-1);
  const sizes = [];
  for (let s = 0; s < comp.length; s++) {
    if (comp[s] >= 0) continue;
    const id = sizes.length;
    let n = 0;
    const stack = [s];
    comp[s] = id;
    while (stack.length) {
      const u = stack.pop();
      n++;
      for (const v of adj[u]) if (comp[v] < 0) { comp[v] = id; stack.push(v); }
    }
    sizes.push(n);
  }
  const main = sizes.indexOf(Math.max(0, ...sizes));
  return comp.map((c) => c === main);
}

export function connectRunwayEnds(graph, geometry) {
  const rings = blockers(geometry);
  const runways = geometry.features.filter((f) => f.kind === "runway" && !f.polygon && f.path.length >= 2);
  const inMain = mainComponentMask(graph);
  const candidates = (p) => graph.edges
    .map(([i, j], e) => ({ e, i, j, ...segDist(p, graph.nodes[i], graph.nodes[j]) }))
    .filter((c) => inMain[c.i] && inMain[c.j])
    .sort((x, y) => x.d - y.d);
  let added = 0;
  for (const f of runways) {
    for (const end of [f.path[0], f.path[f.path.length - 1]]) {
      const hit = candidates(end)[0];
      if (!hit || hit.d <= RUNWAY_END_NEAR_M || hit.d > RUNWAY_END_MAX_M) continue;
      if (blocked(end, hit.q, rings)) continue;
      const at = splitAt(graph, hit.e, hit.t, hit.q);
      const n = graph.nodes.length;
      graph.nodes.push([Math.round(end[0] * 10) / 10, Math.round(end[1] * 10) / 10]);
      const w = Math.hypot(graph.nodes[at][0] - end[0], graph.nodes[at][1] - end[1]);
      graph.edges.push([at, n, Math.round(w * 10) / 10]);
      added++;
    }
  }
  graph.runwayLinks = added;
  return added;
}

const segDist = (p, a, b) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return { d: Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy), t, q: [a[0] + t * dx, a[1] + t * dy] };
};

const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
const segsCross = (p1, p2, q1, q2) =>
  cross(p1, p2, q1) * cross(p1, p2, q2) < 0 && cross(q1, q2, p1) * cross(q1, q2, p2) < 0;

// Edificios como anillos con su caja, para descartar rapido.
function blockers(geometry) {
  return geometry.features.filter((f) => f.polygon && BLOCKING.has(f.kind) && f.path.length > 2).map((f) => {
    const xs = f.path.map((p) => p[0]), ys = f.path.map((p) => p[1]);
    return { ring: f.path, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
  });
}

function blocked(a, b, rings) {
  const box = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  for (const { ring, box: r } of rings) {
    if (r[0] > box[2] || r[2] < box[0] || r[1] > box[3] || r[3] < box[1]) continue;
    for (let i = 0; i < ring.length; i++) {
      if (segsCross(a, b, ring[i], ring[(i + 1) % ring.length])) return true;
    }
  }
  return false;
}

// Agrega un nodo en el punto q de la arista e (o reusa un extremo cercano).
function splitAt(graph, e, t, q) {
  const [a, b] = graph.edges[e];
  const len = (i, j) => Math.round(Math.hypot(graph.nodes[i][0] - graph.nodes[j][0], graph.nodes[i][1] - graph.nodes[j][1]) * 10) / 10;
  const total = len(a, b);
  if (t * total < 8) return a;
  if ((1 - t) * total < 8) return b;
  const n = graph.nodes.length;
  graph.nodes.push([Math.round(q[0] * 10) / 10, Math.round(q[1] * 10) / 10]);
  graph.edges[e] = [a, n, len(a, n)];
  graph.edges.push([n, b, len(n, b)]);
  return n;
}

export function connectStands(graph, geometry) {
  const rings = blockers(geometry);
  const stands = geometry.features.filter((f) => f.kind === "parking_position" && !f.polygon && f.path.length > 1);
  // Distancia de un punto al grafo actual: devuelve los candidatos ordenados.
  // Las lineas de entrada de otros stands no valen como punto de enganche.
  const leadIn = new Set();
  const candidates = (p) => graph.edges
    .map(([i, j], e) => ({ e, ...segDist(p, graph.nodes[i], graph.nodes[j]) }))
    .filter((c) => !leadIn.has(c.e))
    .sort((x, y) => x.d - y.d);
  const plan = stands.map((f) => {
    const ends = [f.path[0], f.path[f.path.length - 1]];
    const d = ends.map((p) => candidates(p)[0]?.d ?? Infinity);
    // La punta del lado de rodaje es la mas cercana al grafo.
    const path = d[0] <= d[1] ? f.path : [...f.path].reverse();
    return { path, d: Math.min(...d) };
  }).filter((s) => s.d > STAND_NEAR_M && s.d <= STAND_MAX_M).sort((x, y) => x.d - y.d);
  let added = 0;
  for (const s of plan) {
    const tip = s.path[0];
    const hit = candidates(tip).find((c) => c.d <= STAND_MAX_M && !blocked(tip, c.q, rings));
    if (!hit) continue;
    const at = splitAt(graph, hit.e, hit.t, hit.q);
    // Conector y linea de entrada del stand como aristas nuevas.
    let prev = at;
    for (const p of s.path) {
      const n = graph.nodes.length;
      graph.nodes.push([Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]);
      const w = Math.hypot(graph.nodes[prev][0] - p[0], graph.nodes[prev][1] - p[1]);
      if (prev !== at) leadIn.add(graph.edges.length);
      graph.edges.push([prev, n, Math.round(w * 10) / 10]);
      prev = n;
    }
    added++;
  }
  graph.standLinks = added;
  return added;
}

export async function buildAndWrite(icao) {
  const dir = path.join(__dirname, "..", "web", "public", "geometry");
  const geometry = JSON.parse(await readFile(path.join(dir, `${icao}.json`), "utf8"));
  const graph = buildTaxiGraph(geometry);
  const outFile = path.join(dir, `${icao}-taxi.json`);
  await writeFile(outFile, JSON.stringify(graph));
  console.log(`Grafo de taxiways ${icao}: ${graph.nodes.length} nodos, ${graph.edges.length} aristas, ${graph.standLinks} stands conectados -> ${outFile}`);
  return graph;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const icao = (process.argv[2] || "KIAD").toUpperCase();
  await buildAndWrite(icao);
}
