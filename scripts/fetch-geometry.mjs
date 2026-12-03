// Genera la geometria local (metros, origen en el centro del aeropuerto) de un
// aeropuerto a partir de OpenStreetMap (Overpass API).
// Uso: node scripts/fetch-geometry.mjs KIAD
// Los centros tienen que coincidir con server/src/config/airports.ts
//
// Fase 3: ademas de las features aeroway suma contexto visual, todo procedural
// desde datos abiertos de OSM:
//  - building: edificios y estructuras (terminales OSM, hangares, hoteles,
//    oficinas, garages) con altura de tags height / building:levels o un
//    fallback por tipo (ver heightFor). Incluye la torre de control si esta
//    mapeada (man_made=tower o aeroway=control_tower); si OSM no la tiene,
//    se agrega un marcador en la posicion conocida de la torre de IAD
//    (38.9486,-77.4465, documentado como aproximado).
//  - road: rutas principales (motorway/trunk/primary/secondary).
//  - water: espejos de agua (natural=water).
//  - forest / grass: landuse forest/grass/meadow y natural=wood.
//  - parking: playas de estacionamiento de superficie (amenity=parking).
// Los edificios, landuse y parking se piden en una bbox reducida (bboxNear)
// para no traer el tejido residencial de las ciudades vecinas; rutas y agua
// van en la bbox completa.
import { writeFile, mkdir } from "node:fs/promises";
import { applyHeightOverrides, dropDuplicateTowers, dropLooseWater, fetchExtras, mergeRunways } from "./geometry-extras.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { deriveHouses } from "./derive-houses.mjs";

const AIRPORTS = {
  KIAD: { lat: 38.9531, lon: -77.4565 },
  KSFO: { lat: 37.6213, lon: -122.379 },
  KDCA: { lat: 38.8512, lon: -77.0402 },
  SKBO: { lat: 4.7016, lon: -74.1469 },
  SUMU: { lat: -34.8384, lon: -56.0308 },
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const R = 6371000;
const DEG = Math.PI / 180;

function project(lat, lon, oLat, oLon) {
  const x = (lon - oLon) * DEG * R * Math.cos(oLat * DEG);
  const y = (lat - oLat) * DEG * R;
  return [Math.round(x * 10) / 10, Math.round(y * 10) / 10];
}

const icao = (process.argv[2] || "KIAD").toUpperCase();
const center = AIRPORTS[icao];
if (!center) {
  console.error(`No hay centro cargado para ${icao}. Agregalo en scripts/fetch-geometry.mjs y en server/src/config/airports.ts`);
  process.exit(1);
}

const d = 0.09; // ~10 km de lado
const bbox = [center.lat - d / 2, center.lon - d / 2, center.lat + d / 2, center.lon + d / 2].join(",");
// Bbox reducida para edificios/landuse/parking: cubre el predio del
// aeropuerto y el entorno inmediato (hoteles y oficinas sobre las rutas).
const bboxNear = [
  center.lat - 0.032, center.lon - 0.042,
  center.lat + 0.032, center.lon + 0.042,
].join(",");
const AERO_KINDS = ["runway", "taxiway", "apron", "terminal", "hangar", "parking_position"];
const ROAD_WIDTH = {
  motorway: 26, motorway_link: 10, trunk: 22, trunk_link: 10,
  primary: 15, primary_link: 8, secondary: 11,
};
const MAX_POLY_POINTS = 350; // tope de puntos por poligono grande (landuse/agua)
// Fase 30: aeropuertos rodeados de barrios de casas bajas (Carrasco). Ahi
// se traen todas las casas y las calles de barrio de la bbox cercana: sin
// ellas el entorno quedaba como pasto vacio. En KDCA no: alla son miles de
// edificios de ciudad y el filtro de contexto se queda.
const SUBURB = new Set(["SUMU"]);
const suburb = SUBURB.has(icao);
const MINOR_ROAD_WIDTH = { tertiary: 9, unclassified: 6, residential: 6, living_street: 5 };
// Casa sin altura en OSM: dos plantas bajas.
const HOUSE_H = 5.5;
const HOUSE_MAX_M2 = 300;

const query = `[out:json][timeout:180];
(
  way["aeroway"~"^(${AERO_KINDS.join("|")})$"](${bbox});
  relation["aeroway"~"^(${AERO_KINDS.join("|")})$"](${bbox});
  node["man_made"="tower"](${bbox});
  way["man_made"="tower"](${bbox});
  way["building"](${bboxNear});
  relation["building"](${bboxNear});
  way["amenity"="parking"](${bboxNear});
  way["highway"~"^(${Object.keys(ROAD_WIDTH).join("|")})$"](${bbox});
  way["natural"="water"](${bbox});
  relation["natural"="water"](${bbox});
  way["landuse"~"^(forest|grass|meadow)$"](${bboxNear});
  relation["landuse"~"^(forest|grass|meadow)$"](${bboxNear});
  way["natural"="wood"](${bboxNear});
  relation["natural"="wood"](${bboxNear});
${suburb ? `  way["highway"~"^(${Object.keys(MINOR_ROAD_WIDTH).join("|")})$"](${bboxNear});\n` : ""});
out body;
>;
out skel qt;`;

console.log(`Consultando Overpass para ${icao}...`);
const res = await fetch("https://overpass-api.de/api/interpreter", {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Aeropuertitos/0.3 (uso interno)" },
  body: "data=" + encodeURIComponent(query),
});
if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
const data = await res.json();

const nodes = new Map();
for (const el of data.elements) if (el.type === "node") nodes.set(el.id, el);

function parseHeight(tags) {
  if (tags.height) {
    const v = parseFloat(String(tags.height).replace(",", "."));
    if (!Number.isNaN(v) && v > 0) {
      return /ft|feet/i.test(String(tags.height)) ? v * 0.3048 : v;
    }
  }
  if (tags["building:levels"]) {
    const lv = parseFloat(tags["building:levels"]);
    if (!Number.isNaN(lv) && lv > 0) return lv * 3.2;
  }
  return null;
}

// Altura por tipo cuando OSM no trae height ni levels (metros, aproximados).
function heightFor(kind, tags) {
  const real = parseHeight(tags || {});
  if (real) return Math.round(real * 10) / 10;
  if (kind === "terminal") return 16;
  if (kind === "hangar") return 11;
  if ((tags || {})["man_made"] === "tower") return 60;
  const b = (tags || {}).building;
  if (b === "parking") return 12;
  if (b === "hotel") return 18;
  if (b === "office") return 15;
  if (b === "hangar") return 11;
  if (b === "train_station" || b === "transportation") return 14;
  if (b === "terminal") return 16;
  return 8;
}

function polyArea(pts) {
  let a = 0;
  for (let i = 0; i + 1 < pts.length; i++) a += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
  return Math.abs(a / 2);
}

// Reduce un poligono muy largo a MAX_POLY_POINTS puntos (muestreo regular),
// manteniendo el cierre. Solo para landuse/agua, donde sobra detalle.
function capPoints(pts) {
  if (pts.length <= MAX_POLY_POINTS) return pts;
  const step = Math.ceil(pts.length / MAX_POLY_POINTS);
  const out = [];
  for (let i = 0; i < pts.length; i += step) out.push(pts[i]);
  if (out[out.length - 1] !== pts[pts.length - 1]) out.push(pts[pts.length - 1]);
  return out;
}

// Recorte de seguridad para agua/landuse (los kinds con cap): las
// relaciones de OSM traen miembros que se van a cientos de km (en SUMU,
// la relacion del Rio de la Plata llega a 225 km del centro) y rompen
// el control de datos (+-15 km) y la escala del suelo. Se descartan los
// puntos fuera de +-14,5 km: la geometria cercana queda exacta y el
// borde lejano se cierra con una cuerda fuera de cualquier vista util.
// En KIAD/KDCA/SKBO es un no-op (maximo real: 11,5 km en SKBO).
const CLIP_M = 14500;
function clipToBox(pts) {
  return pts.filter(([x, y]) => Math.abs(x) <= CLIP_M && Math.abs(y) <= CLIP_M);
}

const features = [];
const emittedWays = new Set(); // una via se emite una sola vez (prioridad por orden de proceso)

function ptsOf(nodeIds) {
  const pts = [];
  for (const id of nodeIds || []) {
    const n = nodes.get(id);
    if (n) pts.push(project(n.lat, n.lon, center.lat, center.lon));
  }
  return pts;
}

function emit(kind, tags, nodeIds, opts = {}) {
  let pts = ptsOf(nodeIds);
  if (opts.cap) pts = clipToBox(pts);
  if (pts.length < 2) return;
  const closed = nodeIds.length > 2 && nodeIds[0] === nodeIds[nodeIds.length - 1];
  const f = {
    kind,
    ref: tags.ref || null,
    name: tags.name || null,
    width: opts.width ?? (tags.width ? Number(tags.width) : null),
    path: opts.cap ? capPoints(pts) : pts,
    polygon: opts.polygon ?? closed,
  };
  if (opts.height !== undefined) f.height = opts.height;
  // Fase 28: vias elevadas (el viaducto de salidas de Dulles).
  if (opts.bridge) f.bridge = true;
  features.push(f);
}

const ways = data.elements.filter((e) => e.type === "way");
const relations = data.elements.filter((e) => e.type === "relation");
const wayById = new Map(ways.map((w) => [w.id, w]));

// Para relaciones se emiten solo los miembros way cerrados por si mismos
// (aproximacion simple, igual que en fases anteriores).
function emitRelation(tags, rel, emitFn) {
  for (const m of rel.members || []) {
    if (m.type !== "way") continue;
    const w = wayById.get(m.ref);
    if (w && !emittedWays.has(w.id)) {
      emitFn(tags, w);
    }
  }
}

// 1) Aeroway (prioridad maxima)
for (const w of ways) {
  if (!w.tags?.aeroway || !AERO_KINDS.includes(w.tags.aeroway)) continue;
  emittedWays.add(w.id);
  const kind = w.tags.aeroway;
  const area = w.tags.area === "yes" || ["apron", "terminal", "hangar"].includes(kind);
  const closed = (w.nodes || []).length > 2 && w.nodes[0] === w.nodes[w.nodes.length - 1];
  emit(kind, w.tags, w.nodes, {
    polygon: closed && area,
    height: kind === "terminal" || kind === "hangar" ? heightFor(kind, w.tags) : undefined,
  });
}
for (const rel of relations) {
  if (!rel.tags?.aeroway || !AERO_KINDS.includes(rel.tags.aeroway)) continue;
  const kind = rel.tags.aeroway;
  // Relaciones de AREA de pista sin ref (SUMU: multipoligonos area:aeroway
  // que dibujan el pavimento): sus miembros son el borde del area, no
  // centerlines; emitirlos crea "pistas" fantasma sin ref y de cualquier
  // largo. La pista real ya viene como way con ref. Una relacion de pista
  // CON ref no se toca (puede ser la unica fuente de su centerline).
  if (
    kind === "runway" && !rel.tags.ref &&
    (rel.tags.type === "multipolygon" || rel.tags["area:aeroway"] || rel.tags.area === "yes")
  ) continue;
  emitRelation(rel.tags, rel, (tags, w) => {
    emittedWays.add(w.id);
    const closed = (w.nodes || []).length > 2 && w.nodes[0] === w.nodes[w.nodes.length - 1];
    emit(kind, tags, w.nodes, {
      polygon: closed,
      height: kind === "terminal" || kind === "hangar" ? heightFor(kind, tags) : undefined,
    });
  });
}

// 2) Torres de control: OJO, man_made=tower solo no alcanza (la mayoria son
// torres de comunicaciones). Solo cuentan las de control aereo: aeroway=tower
// o service=aircraft_control. Nodos como cuadrado de 12 m y ways cerradas.
const isControlTower = (tags) =>
  tags?.aeroway === "tower" || tags?.service === "aircraft_control";
let towerFound = false;
for (const el of data.elements) {
  if (el.type === "node" && isControlTower(el.tags)) {
    const [x, y] = project(el.lat, el.lon, center.lat, center.lon);
    const s = 6;
    features.push({
      kind: "building", ref: null, name: el.tags.name || "Torre de control",
      width: null, polygon: true, height: heightFor("building", el.tags),
      path: [[x - s, y - s], [x + s, y - s], [x + s, y + s], [x - s, y + s], [x - s, y - s]],
    });
    towerFound = true;
  }
}
for (const w of ways) {
  if (!isControlTower(w.tags) || emittedWays.has(w.id)) continue;
  emittedWays.add(w.id);
  towerFound = true;
  emit("building", w.tags, w.nodes, { polygon: true, height: heightFor("building", w.tags) });
}
// Fallback documentado: si OSM no tiene la torre de IAD, marcador en la
// posicion conocida aproximada de la torre de control de Dulles.
if (icao === "KIAD" && !towerFound) {
  const [x, y] = project(38.9486, -77.4465, center.lat, center.lon);
  const s = 6;
  features.push({
    kind: "building", ref: null, name: "Torre de control (pos. aprox.)",
    width: null, polygon: true, height: 62,
    path: [[x - s, y - s], [x + s, y - s], [x + s, y + s], [x - s, y + s], [x - s, y - s]],
  });
  console.log("Torre: OSM no la trae, se uso el fallback de posicion conocida de IAD.");
}

// Filtros de contexto (Fase 3): en aeropuertos urbanos (KDCA) la bbox cercana
// trae miles de casas y lotes que no aportan y pesan. Un edificio se conserva
// si esta cerca del centro (<= 1600 m), es grande (>= 250 m2) o es alto
// (altura resultante >= 14 m). Parking exige >= 120 m2 y landuse >= 150 m2.
function centroidDist(pts) {
  let x = 0, y = 0;
  for (const p of pts) { x += p[0]; y += p[1]; }
  return Math.hypot(x / pts.length, y / pts.length);
}

// 3) Edificios
function emitBuilding(tags, w) {
  const closed = (w.nodes || []).length > 2 && w.nodes[0] === w.nodes[w.nodes.length - 1];
  if (!closed) return; // edificios abiertos no se pueden extrudir ni rellenar
  const pts = ptsOf(w.nodes);
  if (pts.length < 4 || polyArea(pts) < 12) return; // descarta cobertizos minusculos
  const area = polyArea(pts);
  const h = !parseHeight(tags) && area < HOUSE_MAX_M2 && ["yes", "house", "residential", "detached", "semidetached_house", "terrace", "bungalow"].includes(tags.building)
    ? HOUSE_H : heightFor("building", tags);
  if (!suburb && !(centroidDist(pts) <= 1600 || area >= 250 || h >= 14)) return;
  emittedWays.add(w.id);
  emit("building", tags, w.nodes, { polygon: true, height: h });
}
for (const w of ways) {
  if (!w.tags?.building || emittedWays.has(w.id)) continue;
  emitBuilding(w.tags, w);
}
for (const rel of relations) {
  if (!rel.tags?.building) continue;
  emitRelation(rel.tags, rel, emitBuilding);
}

// 4) Playas de estacionamiento de superficie
for (const w of ways) {
  if (w.tags?.amenity !== "parking" || emittedWays.has(w.id)) continue;
  const closed = (w.nodes || []).length > 2 && w.nodes[0] === w.nodes[w.nodes.length - 1];
  if (!closed) continue;
  const pts = ptsOf(w.nodes);
  if (pts.length < 4 || polyArea(pts) < 120) continue; // lotes minusculos fuera
  emittedWays.add(w.id);
  emit("parking", w.tags, w.nodes, { polygon: true });
}

// 5) Rutas principales. Las secundarias solo dentro de la bbox cercana
// (en metros locales: +-0,042 grados de lon y +-0,032 de lat aprox.),
// el resto de clases va en la bbox completa.
const NEAR_X = 0.042 * DEG * R * Math.cos(center.lat * DEG);
const NEAR_Y = 0.032 * DEG * R;
for (const w of ways) {
  const hw = w.tags?.highway;
  if (!hw || !(hw in ROAD_WIDTH) || emittedWays.has(w.id)) continue;
  if (hw === "secondary") {
    const pts = ptsOf(w.nodes);
    if (!pts.some((p) => Math.abs(p[0]) <= NEAR_X && Math.abs(p[1]) <= NEAR_Y)) continue;
  }
  emittedWays.add(w.id);
  emit("road", w.tags, w.nodes, { polygon: false, width: ROAD_WIDTH[hw], bridge: !!w.tags.bridge && w.tags.bridge !== "no" });
}
// Calles de barrio (solo aeropuertos SUBURB, ya acotadas a la bbox cercana).
if (suburb) {
  for (const w of ways) {
    const hw = w.tags?.highway;
    if (!hw || !(hw in MINOR_ROAD_WIDTH) || emittedWays.has(w.id)) continue;
    emittedWays.add(w.id);
    emit("road", w.tags, w.nodes, { polygon: false, width: MINOR_ROAD_WIDTH[hw] });
  }
}

// 6) Agua
for (const w of ways) {
  if (w.tags?.natural !== "water" || emittedWays.has(w.id)) continue;
  emittedWays.add(w.id);
  const closed = (w.nodes || []).length > 2 && w.nodes[0] === w.nodes[w.nodes.length - 1];
  emit("water", w.tags, w.nodes, { polygon: closed, cap: true });
}
for (const rel of relations) {
  if (rel.tags?.natural !== "water") continue;
  emitRelation(rel.tags, rel, (tags, w) => {
    emittedWays.add(w.id);
    const closed = (w.nodes || []).length > 2 && w.nodes[0] === w.nodes[w.nodes.length - 1];
    emit("water", tags, w.nodes, { polygon: closed, cap: true });
  });
}

// 7) Landuse: forest / grass
function landKind(tags) {
  if (tags.landuse === "forest" || tags.natural === "wood") return "forest";
  if (["grass", "meadow"].includes(tags.landuse)) return "grass";
  return null;
}
for (const w of ways) {
  const k = w.tags ? landKind(w.tags) : null;
  if (!k || emittedWays.has(w.id)) continue;
  const closed = (w.nodes || []).length > 2 && w.nodes[0] === w.nodes[w.nodes.length - 1];
  if (closed && polyArea(ptsOf(w.nodes)) < 150) continue; // slivers sin aporte
  emittedWays.add(w.id);
  emit(k, w.tags, w.nodes, { polygon: closed, cap: true });
}
for (const rel of relations) {
  const k = rel.tags ? landKind(rel.tags) : null;
  if (!k) continue;
  emitRelation(rel.tags, rel, (tags, w) => {
    const closed = (w.nodes || []).length > 2 && w.nodes[0] === w.nodes[w.nodes.length - 1];
    if (closed && polyArea(ptsOf(w.nodes)) < 150) return;
    emittedWays.add(w.id);
    emit(k, tags, w.nodes, { polygon: closed, cap: true });
  });
}

// Fase 20: tipos extra de suelo, pistas unidas y torres sin duplicar.
const base = mergeRunways(dropDuplicateTowers(features));
const extras = await fetchExtras(center, base);
features.splice(0, features.length, ...(await applyHeightOverrides(icao, [...dropLooseWater(base, extras), ...extras])));
// Fase 30: casas derivadas en los barrios (ver derive-houses.mjs).
if (suburb) {
  const houses = deriveHouses(features);
  features.push(...houses);
  console.log(`Casas derivadas: ${houses.length}`);
}

const counts = {};
for (const f of features) counts[f.kind] = (counts[f.kind] || 0) + 1;
console.log("Features por tipo:", counts);
console.log("Pistas (ref):", features.filter((f) => f.kind === "runway").map((f) => f.ref));
console.log("Edificios con altura > 30 m:", features.filter((f) => (f.height || 0) > 30).length);

const out = {
  icao,
  origin: { lat: center.lat, lon: center.lon },
  osmTimestamp: data.osm3s?.timestamp_osm_base || null,
  generatedAt: new Date().toISOString(),
  features,
};

const outDir = path.join(__dirname, "..", "web", "public", "geometry");
await mkdir(outDir, { recursive: true });
const outFile = path.join(outDir, `${icao}.json`);
await writeFile(outFile, JSON.stringify(out));
console.log(`Escrito ${outFile} (${(JSON.stringify(out).length / 1024).toFixed(0)} KB, ${features.length} features)`);

// Paso companero (Fase 2): grafo de taxiways para rutas predichas.
const { buildAndWrite } = await import("./build-taxi-graph.mjs");
await buildAndWrite(icao);
