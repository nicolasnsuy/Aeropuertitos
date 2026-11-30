// Construye el grafo de taxiways a partir del JSON de geometria generado por
// fetch-geometry.mjs: nodos = puntos de las centerlines agrupados por cercania
// (snap de 15 m, captura extremos e intersecciones), aristas = tramos entre
// puntos consecutivos de cada taxiway, con su largo en metros.
// Salida: web/public/geometry/<ICAO>-taxi.json
//   { icao, origin, snapM, nodes: [[x,y],...], edges: [[a,b,largo],...] }
// Uso standalone: node scripts/build-taxi-graph.mjs KIAD
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SNAP_M = 15;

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
  return {
    icao: geometry.icao,
    origin: geometry.origin,
    snapM: SNAP_M,
    nodes,
    edges: [...edgeMap.values()],
  };
}

export async function buildAndWrite(icao) {
  const dir = path.join(__dirname, "..", "web", "public", "geometry");
  const geometry = JSON.parse(await readFile(path.join(dir, `${icao}.json`), "utf8"));
  const graph = buildTaxiGraph(geometry);
  const outFile = path.join(dir, `${icao}-taxi.json`);
  await writeFile(outFile, JSON.stringify(graph));
  console.log(`Grafo de taxiways ${icao}: ${graph.nodes.length} nodos, ${graph.edges.length} aristas -> ${outFile}`);
  return graph;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const icao = (process.argv[2] || "KIAD").toUpperCase();
  await buildAndWrite(icao);
}
