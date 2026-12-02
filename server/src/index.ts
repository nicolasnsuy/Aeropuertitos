import Fastify from "fastify";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AIRPORTS, getAirport } from "./config/airports.js";
import { AirportPoller } from "./lib/pollers.js";
import { loadAirportStatic, runwayThreshold } from "./lib/airportData.js";
import { computeOccupancy } from "./lib/stands.js";
import { routeBetweenPoints } from "./lib/taxigraph.js";
import { project } from "./lib/projection.js";
import { createSatCache, satTilePath } from "./lib/sat.js";
import { createFlightInfoProvider } from "./providers/flightInfo.js";
import { loadParked, remembered, saveParked, standKey, updateParked, type ParkedState } from "./lib/parkedMemory.js";
import { healthSnapshot } from "./lib/health.js";
import { registerStaticWeb } from "./lib/staticServing.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// En dev el server corre desde server/src (tsx); en prod desde server/dist.
const repoRoot = path.resolve(__dirname, "..", "..");
const geometryDir = path.join(repoRoot, "web", "public", "geometry");
const webDist = path.join(repoRoot, "web", "dist");

const app = Fastify({ logger: true });
const flightInfo = createFlightInfoProvider();
app.log.info(`Proveedor de info de vuelo: ${flightInfo.name}`);

// Memoria de estacionados: se alimenta desde el poll y persiste en DATA_DIR.
const dataDir = process.env.DATA_DIR || path.join(repoRoot, ".data");
const parkedByIcao = new Map<string, ParkedState>();

const pollers = new Map<string, AirportPoller>();
for (const cfg of AIRPORTS) {
  const p = new AirportPoller(cfg);
  const parkedFile = path.join(dataDir, "parked", `${cfg.icao}.json`);
  const statikLoaded = await loadAirportStatic(geometryDir, cfg.icao);
  parkedByIcao.set(cfg.icao, await loadParked(parkedFile));
  let saving: Promise<void> = Promise.resolve();
  p.onAdsb = (list) => {
    const prev = parkedByIcao.get(cfg.icao)!;
    const pts = list.map((a) => {
      const [x, y] = project(a.lat, a.lon, cfg.lat, cfg.lon);
      return { ...a, x, y };
    });
    const next = updateParked(prev, pts, statikLoaded.stands, Date.now());
    if (next === prev) return;
    parkedByIcao.set(cfg.icao, next);
    // Escrituras en serie: dos polls seguidos no pisan el temporal.
    saving = saving
      .then(() => saveParked(parkedFile, next))
      .catch((err) => app.log.warn({ err }, "No se pudo guardar la memoria de estacionados"));
  };
  p.start();
  pollers.set(cfg.icao, p);
}

app.get("/api/airports", async () => AIRPORTS);

// Fase 17: salud del proceso (para el detalle de rendimiento del
// panel). Sin auth como el resto de la app, sin cache: es una lectura
// barata de process.memoryUsage() en cada llamada.
app.get("/api/health", async () => healthSnapshot());

app.get("/api/geometry/:icao", async (req, reply) => {
  const { icao } = req.params as { icao: string };
  const cfg = getAirport(icao);
  if (!cfg) return reply.code(404).send({ error: "Aeropuerto no configurado" });
  const file = path.join(geometryDir, `${cfg.icao}.json`);
  if (!existsSync(file)) return reply.code(404).send({ error: "Geometria no generada" });
  const raw = await readFile(file, "utf8");
  reply.type("application/json").send(raw);
});

app.get("/api/live/:icao", async (req, reply) => {
  const { icao } = req.params as { icao: string };
  const cfg = getAirport(icao);
  if (!cfg) return reply.code(404).send({ error: "Aeropuerto no configurado" });
  const p = pollers.get(cfg.icao)!;
  await p.ensureFresh();
  const now = Date.now();
  const age = (at: number) => (at ? Math.round((now - at) / 1000) : null);
  // Fase 2: ocupacion de stands cruzando aviones en tierra con la geometria.
  const statik = await loadAirportStatic(geometryDir, cfg.icao);
  const rawAircraft = p.adsb.data ?? [];
  const groundPts = rawAircraft
    .filter((a) => a.ground)
    .map((a) => {
      const [x, y] = project(a.lat, a.lon, cfg.lat, cfg.lon);
      return { hex: a.hex, x, y };
    });
  const occ = computeOccupancy(statik.stands, groundPts);
  // Ocupacion por memoria: los recordados y los escuchados que matchean por
  // linea. El cliente ancla la nariz a la marca de parada del stand.
  const parkedState = parkedByIcao.get(cfg.icao)!;
  const heard = new Set(rawAircraft.map((a) => a.hex));
  const parked = remembered(parkedState, heard, now);
  const rememberedHex = new Map(parked.map((r) => [r.standKey, r.hex]));
  const heardRecords = [...parkedState.values()].filter((r) => heard.has(r.hex));
  const lineHex = new Map(heardRecords.map((r) => [r.standKey, r.hex]));
  const lineStand = new Map(heardRecords.map((r) => [r.hex, r.stand]));
  const standList = occ.list.map((s) => {
    const key = standKey(s);
    // La linea de guia manda sobre la cercania al punto medio.
    const nearHex = s.hex && !lineStand.has(s.hex) ? s.hex : null;
    const hex = lineHex.get(key) ?? nearHex ?? rememberedHex.get(key) ?? null;
    return { ref: s.ref, x: s.x, y: s.y, occupied: hex !== null, hex };
  });
  const aircraft = rawAircraft.map((a) => ({
    ...a,
    stand: a.ground ? lineStand.get(a.hex) ?? occ.byHex.get(a.hex) ?? null : null,
  }));
  return {
    now,
    airport: cfg,
    aircraft,
    stands: {
      total: statik.stands.length,
      occupied: standList.filter((s) => s.occupied).length,
      list: standList,
    },
    parked: parked.map(({ standKey: _k, stoppedSince: _s, ...r }) => r),
    atis: p.atis.data
      ? {
          code: p.atis.data.code,
          text: p.atis.data.text,
          time: p.atis.data.time,
          landing: p.atis.data.landing,
          departing: p.atis.data.departing,
          updatedAt: p.atis.data.updatedAt,
        }
      : null,
    metar: p.metar.data
      ? {
          raw: p.metar.data.raw,
          flightCategory: p.metar.data.flightCategory,
          windDir: p.metar.data.windDir,
          windKt: p.metar.data.windKt,
          gustKt: p.metar.data.gustKt,
          visibility: p.metar.data.visibility,
          tempC: p.metar.data.tempC,
          altimeter: p.metar.data.altimeter,
        }
      : null,
    feeds: {
      adsb: { ageSec: age(p.adsb.at), ok: p.adsb.ok },
      atis: { ageSec: age(p.atis.at), ok: p.atis.ok },
      metar: { ageSec: age(p.metar.at), ok: p.metar.ok },
    },
  };
});

// Fase 2: ruta de rodaje predicha sobre el grafo de taxiways.
// GET /api/taxi-route/:icao?fromLat=&fromLon=&to=dep|arr
// Devuelve la polilinea en metros locales (mismo sistema que la geometria).
app.get("/api/taxi-route/:icao", async (req, reply) => {
  const { icao } = req.params as { icao: string };
  const cfg = getAirport(icao);
  if (!cfg) return reply.code(404).send({ error: "Aeropuerto no configurado" });
  const q = req.query as { fromLat?: string; fromLon?: string; to?: string };
  const fromLat = Number(q.fromLat);
  const fromLon = Number(q.fromLon);
  if (!Number.isFinite(fromLat) || !Number.isFinite(fromLon)) {
    return reply.code(400).send({ error: "Faltan fromLat/fromLon validos" });
  }
  const mode = q.to === "arr" ? "arr" : "dep";
  const statik = await loadAirportStatic(geometryDir, cfg.icao);
  if (!statik.taxiGraph || !statik.taxiComponent) {
    return reply.code(404).send({ error: "Grafo de taxiways no generado" });
  }
  const from = project(fromLat, fromLon, cfg.lat, cfg.lon);

  let target: [number, number] | null = null;
  let targetDesc: { type: string; runway?: string } = { type: mode };
  if (mode === "arr") {
    target = statik.apronCentroid;
    targetDesc = { type: "arr" };
  } else {
    // Salida: se prueban todas las pistas de despegue del ATIS y gana la ruta
    // mas corta; sin ATIS se cae a cualquier cabecera.
    const p = pollers.get(cfg.icao)!;
    await p.ensureFresh();
    const departing = p.atis.data?.departing ?? [];
    const candidates: { runway: string; pt: [number, number] }[] = [];
    for (const d of departing) {
      const pt = runwayThreshold(statik, d);
      if (pt) candidates.push({ runway: d, pt });
    }
    if (!candidates.length) {
      for (const r of statik.runways) {
        candidates.push({ runway: r.ref, pt: r.start }, { runway: r.ref, pt: r.end });
      }
    }
    let bestRoute = null as ReturnType<typeof routeBetweenPoints>;
    let bestCand: { runway: string; pt: [number, number] } | null = null;
    for (const c of candidates) {
      const r = routeBetweenPoints(statik.taxiGraph, from, c.pt, statik.taxiComponent);
      if (r && (!bestRoute || r.lengthM < bestRoute.lengthM)) {
        bestRoute = r;
        bestCand = c;
      }
    }
    if (bestRoute && bestCand) {
      return {
        points: bestRoute.points,
        lengthM: bestRoute.lengthM,
        target: { type: "dep", runway: bestCand.runway },
      };
    }
    return reply.code(422).send({ error: "Sin ruta posible en el grafo" });
  }
  if (!target) return reply.code(422).send({ error: "Sin destino de arribo definido" });
  const route = routeBetweenPoints(statik.taxiGraph, from, target, statik.taxiComponent);
  if (!route) return reply.code(422).send({ error: "Sin ruta posible en el grafo" });
  return { points: route.points, lengthM: route.lengthM, target: targetDesc };
});

// Fase 12: proxy de tiles satelitales (Esri World Imagery) con cache en
// disco fuera del repo (SAT_CACHE_DIR o <repo>/.sat-cache, en .gitignore).
// La imagery es de sus proveedores: se cachea para uso interno, nunca se
// commitea. Sin red, el endpoint devuelve 502 y el cliente cae al suelo
// Detallado.
const satCacheDir = process.env.SAT_CACHE_DIR || path.join(repoRoot, ".sat-cache");
const satCache = createSatCache({ dir: satCacheDir });
app.get("/api/sat/:z/:x/:y", async (req, reply) => {
  const { z, x, y } = req.params as { z: string; x: string; y: string };
  const zi = Number(z), xi = Number(x), yi = Number(y);
  if (!satTilePath(satCacheDir, zi, xi, yi)) {
    return reply.code(400).send({ error: "Tile fuera de rango" });
  }
  try {
    const { data, hit } = await satCache.get(zi, xi, yi);
    reply
      .type("image/jpeg")
      .header("Cache-Control", "public, max-age=86400")
      .header("X-Sat-Cache", hit ? "hit" : "miss")
      .send(data);
  } catch (err) {
    app.log.warn({ err }, "Tile satelital no disponible");
    return reply.code(502).send({ error: "Satelital no disponible" });
  }
});

// En produccion sirve el build de la web (sin login, abierto en la LAN).
// Fase 17.1: registro y fallback en lib/staticServing.ts, con los
// headers de cache que evitan que un redeploy rompa la pagina por un
// index.html cacheado (no-cache en el index, immutable en /assets/*,
// 404 real para archivos inexistentes).
if (existsSync(webDist)) {
  await registerStaticWeb(app, webDist);
}

const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || "0.0.0.0";
app.listen({ port, host }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
