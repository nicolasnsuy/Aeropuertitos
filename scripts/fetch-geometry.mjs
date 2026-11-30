// Genera la geometria local (metros, origen en el centro del aeropuerto) de un
// aeropuerto a partir de OpenStreetMap (Overpass API).
// Uso: node scripts/fetch-geometry.mjs KIAD
// Los centros tienen que coincidir con server/src/config/airports.ts
import { writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const AIRPORTS = {
  KIAD: { lat: 38.9531, lon: -77.4565 },
  KSFO: { lat: 37.6213, lon: -122.379 },
  KDCA: { lat: 38.8512, lon: -77.0402 },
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
const KINDS = ["runway", "taxiway", "apron", "terminal", "hangar", "parking_position"];
const query = `[out:json][timeout:120];
(
  way["aeroway"~"^(${KINDS.join("|")})$"](${bbox});
  relation["aeroway"~"^(${KINDS.join("|")})$"](${bbox});
);
out body;
>;
out skel qt;`;

console.log(`Consultando Overpass para ${icao}...`);
const res = await fetch("https://overpass-api.de/api/interpreter", {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Aeropuertitos/0.1 (uso interno)" },
  body: "data=" + encodeURIComponent(query),
});
if (!res.ok) throw new Error(`Overpass HTTP ${res.status}`);
const data = await res.json();

const nodes = new Map();
for (const el of data.elements) if (el.type === "node") nodes.set(el.id, el);

const features = [];
function wayFeature(tags, nodeIds) {
  const pts = [];
  for (const id of nodeIds) {
    const n = nodes.get(id);
    if (n) pts.push(project(n.lat, n.lon, center.lat, center.lon));
  }
  if (pts.length < 2) return;
  const closed = nodeIds.length > 2 && nodeIds[0] === nodeIds[nodeIds.length - 1];
  const area = tags.area === "yes" || ["apron", "terminal", "hangar"].includes(tags.aeroway);
  features.push({
    kind: tags.aeroway,
    ref: tags.ref || null,
    name: tags.name || null,
    width: tags.width ? Number(tags.width) : null,
    path: pts,
    polygon: closed && area,
  });
}

for (const el of data.elements) {
  if (el.type === "way" && el.tags?.aeroway) wayFeature(el.tags, el.nodes || []);
  if (el.type === "relation" && el.tags?.aeroway) {
    for (const m of el.members || []) {
      if (m.type !== "way") continue;
      const w = data.elements.find((e) => e.type === "way" && e.id === m.ref);
      if (w) wayFeature(el.tags, w.nodes || []);
    }
  }
}

const counts = {};
for (const f of features) counts[f.kind] = (counts[f.kind] || 0) + 1;
console.log("Features por tipo:", counts);
console.log("Pistas (ref):", features.filter((f) => f.kind === "runway").map((f) => f.ref));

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
