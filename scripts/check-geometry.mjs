// Control de datos (Fase 20): falla si la geometria trae valores imposibles y
// reporta los huecos del grafo de rodaje (que avisan pero no fallan).
// Uso: node scripts/check-geometry.mjs            (los dos aeropuertos)
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MAX_COORD_M = 15000;
const MAX_HEIGHT_M = 120;

export function checkGeometry(geo) {
  const errors = [];
  const bad = (f, why) => errors.push(`${f.kind} ${f.name ?? f.ref ?? "(sin nombre)"}: ${why}`);
  const towers = [];
  for (const f of geo.features) {
    if (!Array.isArray(f.path) || f.path.length < 2) { bad(f, "path vacio"); continue; }
    if (f.path.some((p) => !p.every(Number.isFinite) || p.some((v) => Math.abs(v) > MAX_COORD_M))) bad(f, "coordenada imposible");
    if (f.polygon && f.path.length < 4) bad(f, "poligono de menos de 3 lados");
    if (f.height != null && !(f.height > 0 && f.height <= MAX_HEIGHT_M)) bad(f, `altura ${f.height}`);
    if (f.width != null && !(f.width > 0 && f.width <= 120)) bad(f, `ancho ${f.width}`);
    const [a, b] = [f.path[0], f.path[f.path.length - 1]];
    const span = Math.hypot(a[0] - b[0], a[1] - b[1]);
    if (f.kind === "runway" && (span < 1000 || span > 4500)) bad(f, `largo de pista ${Math.round(span)} m`);
    if (f.kind === "hold" && (span < 10 || span > 90)) bad(f, `barra de espera de ${Math.round(span)} m`);
    if (f.kind === "part" && !(f.minHeight < f.height)) bad(f, "base por encima del techo");
    if (f.kind === "building" && /torre de control|control tower/i.test(f.name ?? "")) towers.push(f);
  }
  for (let i = 0; i < towers.length; i++) {
    for (let j = i + 1; j < towers.length; j++) {
      const [p, q] = [towers[i].path[0], towers[j].path[0]];
      if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 60) bad(towers[i], "torre duplicada");
    }
  }
  if (!geo.features.some((f) => f.kind === "hold")) errors.push("sin barras de espera");
  return errors;
}

// Alcance del rodaje: cada stand y cada cabecera contra el componente mayor.
export function taxiGaps(geo, graph) {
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
  const main = sizes.indexOf(Math.max(...sizes));
  const far = (p) => {
    let d = Infinity;
    for (const [i, j] of graph.edges) {
      if (comp[i] !== main) continue;
      const [a, b] = [graph.nodes[i], graph.nodes[j]];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
      d = Math.min(d, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
    }
    return Math.round(d);
  };
  const stands = geo.features.filter((f) => f.kind === "parking_position")
    .map((f) => ({ ref: f.ref, d: far(f.path[Math.floor(f.path.length / 2)]) }));
  const ends = geo.features.filter((f) => f.kind === "runway")
    .flatMap((f) => [f.path[0], f.path[f.path.length - 1]].map((p) => ({ ref: f.ref, d: far(p) })));
  return {
    components: sizes.length,
    mainShare: sizes[main] / graph.nodes.length,
    stands: stands.filter((s) => s.d > 200),
    ends: ends.filter((e) => e.d > 150),
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  let failed = false;
  for (const icao of ["KIAD", "KDCA", "SKBO", "SUMU"]) {
    const dir = path.join(__dirname, "..", "web", "public", "geometry");
    const geo = JSON.parse(await readFile(path.join(dir, `${icao}.json`), "utf8"));
    const graph = JSON.parse(await readFile(path.join(dir, `${icao}-taxi.json`), "utf8"));
    const errors = checkGeometry(geo);
    const g = taxiGaps(geo, graph);
    console.log(`${icao}: ${errors.length} errores; rodaje: ${g.components} componentes, ${Math.round(g.mainShare * 100)} % en el mayor; ` +
      `${g.stands.length} stands y ${g.ends.length} cabeceras lejos`);
    for (const e of errors) console.log("  ERROR", e);
    for (const x of [...g.stands, ...g.ends].slice(0, 12)) console.log("  hueco", x.ref, `${x.d} m`);
    failed ||= errors.length > 0;
  }
  process.exit(failed ? 1 : 0);
}
