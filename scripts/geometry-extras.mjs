// Geometria extra de suelo (Fase 20): calles de servicio, barras de espera,
// vias de tren en superficie, partes de edificio y cruces peatonales, desde
// OpenStreetMap (Overpass). fetch-geometry.mjs la suma al archivo completo;
// suelto, reemplaza SOLO estos tipos en el archivo ya generado:
//   node scripts/geometry-extras.mjs KIAD
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const R = 6371000;
const DEG = Math.PI / 180;
export const EXTRA_KINDS = ["service", "hold", "rail", "part", "crossing", "platform", "land"];

const SERVICE_WIDTH = { service: 6, unclassified: 7, tertiary: 8, residential: 7, tertiary_link: 6 };
const NEAR_FIELD_M = 350;
const BUILDING_KINDS = ["building", "terminal", "hangar"];
const SKIP_SERVICE = new Set(["parking_aisle", "driveway", "drive-through"]);

// Segmento mas cercano a un punto entre varias polilineas.
function nearestSegment(p, paths) {
  let best = null;
  for (const pathPts of paths) {
    for (let i = 0; i + 1 < pathPts.length; i++) {
      const [ax, ay] = pathPts[i];
      const dx = pathPts[i + 1][0] - ax, dy = pathPts[i + 1][1] - ay;
      const len2 = dx * dx + dy * dy;
      if (len2 < 0.01) continue;
      const t = Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / len2));
      const d = Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy);
      if (!best || d < best.d) {
        const l = Math.sqrt(len2);
        best = { d, ux: dx / l, uy: dy / l, qx: ax + t * dx, qy: ay + t * dy };
      }
    }
  }
  return best;
}

// Une vias por sus puntas hasta cerrar el anillo mas largo posible.
export function joinRing(parts) {
  const rest = parts.map((p) => [...p]);
  let ring = rest.shift() ?? [];
  while (rest.length && ring[0] !== ring.at(-1)) {
    const i = rest.findIndex((p) => p[0] === ring.at(-1) || p.at(-1) === ring.at(-1));
    if (i < 0) break;
    const [p] = rest.splice(i, 1);
    if (p[0] !== ring.at(-1)) p.reverse();
    ring = [...ring, ...p.slice(1)];
  }
  return ring;
}

// Recorta un anillo al cuadrado de lado 2*m (Sutherland-Hodgman).
export function clipRing(ring, m) {
  let out = ring;
  for (const [axis, sign] of [[0, 1], [0, -1], [1, 1], [1, -1]]) {
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[i], b = src[(i + 1) % src.length];
      const da = m - sign * a[axis], db = m - sign * b[axis];
      if (da >= 0) out.push(a);
      if (da >= 0 !== db >= 0) {
        const t = da / (da - db);
        out.push([round(a[0] + (b[0] - a[0]) * t), round(a[1] + (b[1] - a[1]) * t)]);
      }
    }
  }
  return out;
}

// Anillos cerrados de una lista de vias sueltas (un rio son varios).
export function joinRings(parts) {
  const rest = parts.map((p) => [...p]);
  const rings = [];
  while (rest.length) {
    let ring = rest.shift();
    while (ring[0] !== ring.at(-1)) {
      const i = rest.findIndex((p) => p[0] === ring.at(-1) || p.at(-1) === ring.at(-1));
      if (i < 0) break;
      const [p] = rest.splice(i, 1);
      if (p[0] !== ring.at(-1)) p.reverse();
      ring = [...ring, ...p.slice(1)];
    }
    if (ring.length > 3 && ring[0] === ring.at(-1)) rings.push(ring);
  }
  return rings;
}

const WATER_CLIP_M = 6000;
const ISLAND_MIN_M2 = 400;

const round = (v) => Math.round(v * 10) / 10;

export function buildExtras(data, center, features) {
  const project = (lat, lon) => [
    round((lon - center.lon) * DEG * R * Math.cos(center.lat * DEG)),
    round((lat - center.lat) * DEG * R),
  ];
  const nodes = new Map();
  for (const el of data.elements) if (el.type === "node") nodes.set(el.id, el);
  const ptsOf = (ids) => (ids || []).map((id) => nodes.get(id)).filter(Boolean).map((n) => project(n.lat, n.lon));
  const out = [];
  const feat = (kind, tags, pathPts, extra = {}) => ({
    kind, ref: tags.ref || null, name: tags.name || null, width: null, path: pathPts, polygon: false, ...extra,
  });

  for (const w of data.elements.filter((e) => e.type === "way")) {
    const t = w.tags || {};
    const pts = ptsOf(w.nodes);
    if (pts.length < 2 || t.tunnel) continue;
    if (t.highway in SERVICE_WIDTH && !SKIP_SERVICE.has(t.service)) {
      // Fase 28: el puente se guarda (rampas y viaductos de la terminal).
      out.push(feat("service", t, pts, { width: SERVICE_WIDTH[t.highway], ...(t.bridge && t.bridge !== "no" ? { bridge: true } : {}) }));
    } else if (t.railway === "platform") {
      // Anden: se guarda su eje, entre los dos puntos mas lejanos.
      let best = [pts[0], pts[1], 0];
      for (const p of pts) for (const q of pts) {
        const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
        if (d > best[2]) best = [p, q, d];
      }
      if (best[2] > 80) out.push(feat("platform", t, [best[0], best[1]], { width: 8 }));
    } else if (t.railway) {
      out.push(feat("rail", t, pts, { width: 3, bridge: !!t.bridge }));
    } else if (t["building:part"] && pts.length >= 4) {
      const num = (v) => (Number.isFinite(parseFloat(v)) ? round(parseFloat(v)) : null);
      const height = num(t.height) ?? (num(t["building:levels"]) ? round(num(t["building:levels"]) * 3.2) : null);
      if (height) out.push(feat("part", t, pts, { polygon: true, height, minHeight: num(t.min_height) ?? 0 }));
    }
  }

  // Rios y lagos mapeados como relacion (el Potomac): cuerpos de agua con su
  // anillo exterior unido, y las islas aparte, como tierra encima.
  const ways = new Map(data.elements.filter((e) => e.type === "way").map((w) => [w.id, w]));
  const rings = (rel, inner) => joinRings(rel.members
    .filter((m) => m.type === "way" && (m.role === "inner") === inner)
    .map((m) => ways.get(m.ref)?.nodes).filter((n) => n?.length > 1));
  const area = (p) => Math.abs(p.reduce((s, q, i) => {
    const n = p[(i + 1) % p.length];
    return s + q[0] * n[1] - n[0] * q[1];
  }, 0)) / 2;
  const water = [];
  for (const rel of data.elements.filter((e) => e.type === "relation" && e.tags?.natural === "water")) {
    for (const inner of [false, true]) for (const ids of rings(rel, inner)) {
      const pts = clipRing(ptsOf(ids).slice(0, -1), WATER_CLIP_M);
      if (pts.length < 3 || (inner && area(pts) < ISLAND_MIN_M2)) continue;
      pts.push(pts[0]);
      water.push(feat(inner ? "land" : "water", rel.tags, pts, { polygon: true, extra: true }));
    }
  }

  // Edificios mapeados como relacion (Concourse A & B de IAD): el anillo
  // exterior se arma uniendo sus vias; los patios internos se ignoran.
  const wayById = new Map(data.elements.filter((e) => e.type === "way").map((w) => [w.id, w]));
  for (const rel of data.elements.filter((e) => e.type === "relation" && e.tags?.building)) {
    const t = rel.tags;
    const ring = joinRing(rel.members.filter((m) => m.type === "way" && m.role !== "inner")
      .map((m) => wayById.get(m.ref)?.nodes).filter(Boolean));
    const pts = ptsOf(ring);
    // El primer anillo ya puede venir como via suelta en la base.
    const known = features.some((f) => BUILDING_KINDS.includes(f.kind) && f.path.some((p) => p[0] === pts[0]?.[0] && p[1] === pts[0]?.[1]));
    if (pts.length < 4 || known) continue;
    const levels = parseFloat(t["building:levels"]);
    out.push(feat(t.aeroway === "terminal" ? "terminal" : t.building === "hangar" ? "hangar" : "building", t, pts, {
      polygon: true, extra: true,
      height: parseFloat(t.height) || (levels ? round(levels * 3.2) : t.aeroway === "terminal" ? 16 : 8),
    }));
  }

  const taxis = features.filter((f) => f.kind === "taxiway" && !f.polygon);
  const runways = features.filter((f) => f.kind === "runway").map((f) => f.path);
  const roads = [...features.filter((f) => f.kind === "road"), ...out.filter((f) => f.kind === "service")];
  for (const n of nodes.values()) {
    const t = n.tags || {};
    const p = project(n.lat, n.lon);
    if (t.aeroway === "holding_position") {
      const s = nearestSegment(p, taxis.map((f) => f.path));
      if (!s || s.d > 12) continue;
      // Barra perpendicular al rodaje; la pista queda a la IZQUIERDA de a->b.
      const half = 13;
      let a = [s.qx - s.uy * half, s.qy + s.ux * half];
      let b = [s.qx + s.uy * half, s.qy - s.ux * half];
      const rw = nearestSegment([s.qx, s.qy], runways);
      if (!rw || rw.d > 250) continue; // espera intermedia: no es de pista
      const cross = (b[0] - a[0]) * (rw.qy - a[1]) - (b[1] - a[1]) * (rw.qx - a[0]);
      if (cross < 0) [a, b] = [b, a];
      out.push(feat("hold", t, [a.map(round), b.map(round)], { width: 26 }));
    } else if (t.highway === "crossing") {
      const s = nearestSegment(p, roads.map((f) => f.path));
      if (!s || s.d > 6) continue;
      out.push(feat("crossing", t, [[round(s.qx - s.uy * 4), round(s.qy + s.ux * 4)], [round(s.qx + s.uy * 4), round(s.qy - s.ux * 4)]], { width: 3 }));
    }
  }
  // En aeropuertos urbanos la bbox trae el barrio entero: solo queda lo que
  // pasa a menos de NEAR_FIELD_M del campo (plataformas, terminales, pistas).
  const anchors = features
    .filter((f) => ["apron", "terminal", "hangar", "runway", "taxiway"].includes(f.kind))
    .flatMap((f) => f.path);
  return [...water, ...out.filter((f) => f.path.some((p) => anchors.some((a) => Math.hypot(a[0] - p[0], a[1] - p[1]) < NEAR_FIELD_M)))];
}

// La base emite los miembros de una relacion por separado: las puntas abiertas
// del rio (lineas) y las islas (como si fueran agua). Las reemplaza el anillo
// unido de los extras.
export function dropLooseWater(features, extras) {
  const key = (f) => f.path.map((p) => p.join()).sort()[0];
  const islands = new Set(extras.filter((f) => f.kind === "land").map(key));
  const rings = new Set(extras.filter((f) => f.kind === "water").map(key));
  return features.filter((f) => f.kind !== "water" || (f.polygon && !islands.has(key(f)) && !rings.has(key(f))));
}

// OSM trae cada torre dos veces: el nodo generico (caja de 12 m) y el
// edificio con su forma. Si un edificio con nombre de torre contiene o roza
// al generico, el generico sobra.
export function dropDuplicateTowers(features) {
  const mid = (f) => {
    let x = 0, y = 0;
    for (const p of f.path) { x += p[0]; y += p[1]; }
    return [x / f.path.length, y / f.path.length];
  };
  const named = features.filter((f) => f.kind === "building" && /tower/i.test(f.name || "")).map(mid);
  return features.filter((f) => {
    const generic = f.name === "Torre de control" || (!f.name && f.height === 60); // 60: man_made=tower sin nombre
    if (f.kind !== "building" || !generic) return true;
    const [x, y] = mid(f);
    return !named.some(([a, b]) => Math.hypot(a - x, b - y) < 40);
  });
}

// OSM puede partir una pista en varias vias (DCA 04/22: 1,4 km y 61 m): cada
// tramo se dibujaba con sus propios umbrales. Se unen los que comparten punta.
export function mergeRunways(features) {
  const out = [];
  const same = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1;
  for (const f of features) {
    const prev = f.kind === "runway" && !f.polygon && out.find((o) =>
      o.kind === "runway" && !o.polygon && o.ref && o.ref === f.ref &&
      [o.path[0], o.path.at(-1)].some((p) => same(p, f.path[0]) || same(p, f.path.at(-1))));
    if (!prev) { out.push(f); continue; }
    let [p, q] = [prev.path, f.path];
    if (same(p[0], q[0]) || same(p[0], q.at(-1))) p = [...p].reverse();
    if (same(p.at(-1), q.at(-1))) q = [...q].reverse();
    prev.path = [...p, ...q.slice(1)];
  }
  return out;
}

// Alturas revisadas a mano (height-overrides.json): OSM casi nunca las trae
// y los valores genericos dan torres de 60 m donde no las hay.
export async function applyHeightOverrides(icao, features) {
  const all = JSON.parse(await readFile(path.join(__dirname, "height-overrides.json"), "utf8"));
  for (const o of all[icao] ?? []) {
    const hits = features.filter((f) => BUILDING_KINDS.includes(f.kind) && f.name === o.name);
    if (!hits.length) console.warn(`altura sin edificio: ${o.name}`);
    for (const f of hits) f.height = o.height;
  }
  return features;
}

export async function fetchExtras(center, features) {
  const near = [center.lat - 0.032, center.lon - 0.042, center.lat + 0.032, center.lon + 0.042].join(",");
  const query = `[out:json][timeout:180];
(
  way["highway"~"^(${Object.keys(SERVICE_WIDTH).join("|")})$"](${near});
  way["railway"~"^(rail|subway|light_rail|monorail|people_mover)$"](${near});
  way["railway"="platform"](${near});
  rel["railway"="platform"](${near});
  rel["building"]["type"="multipolygon"](${near});
  way["building:part"](${near});
  node["aeroway"="holding_position"](${near});
  node["highway"="crossing"](${near});
  rel["natural"="water"]["type"="multipolygon"](${near});
);
out body;
>;
out skel qt;`;
  const res = await fetch("https://overpass-api.de/api/interpreter", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "geometry-script/1.0" },
    body: "data=" + encodeURIComponent(query),
  });
  if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
  const data = await res.json();
  if (data.remark) throw new Error(`Overpass: ${data.remark}`);
  return buildExtras(data, center, features);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const icao = (process.argv[2] || "KIAD").toUpperCase();
  const file = path.join(__dirname, "..", "web", "public", "geometry", `${icao}.json`);
  const geo = JSON.parse(await readFile(file, "utf8"));
  const base = mergeRunways(dropDuplicateTowers(geo.features.filter((f) => !EXTRA_KINDS.includes(f.kind) && !f.extra)));
  const extras = await fetchExtras(geo.origin, base);
  geo.features = await applyHeightOverrides(icao, [...dropLooseWater(base, extras), ...extras]);
  geo.extrasAt = new Date().toISOString();
  const counts = {};
  for (const f of extras) counts[f.kind] = (counts[f.kind] || 0) + 1;
  console.log(icao, counts);
  await writeFile(file, JSON.stringify(geo));
}
