import Fastify from "fastify";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AIRPORTS, getAirport } from "./config/airports.js";
import { ADSB_POLL_SEC, AirportPoller } from "./lib/pollers.js";
import { loadAirportStatic, runwayThreshold } from "./lib/airportData.js";
import { computeOccupancy } from "./lib/stands.js";
import { routeBetweenPoints } from "./lib/taxigraph.js";
import { project } from "./lib/projection.js";
import { loadParked, remembered, saveParked, standKey, updateParked, type ParkedState } from "./lib/parkedMemory.js";
import { healthSnapshot } from "./lib/health.js";
import { registerStaticWeb } from "./lib/staticServing.js";
import { AirframesService, loadAcarsStore, saveAcarsStore } from "./lib/airframes.js";
import { RoutesService, loadRouteStore, saveRouteStore } from "./lib/routes.js";
import { airportBbox, filterSigmets, SigmetPoller } from "./lib/weather.js";
import { eventsForAirport, nasApplies, NasPoller } from "./lib/nas.js";
import { loadRadarFrames, radarApplies, RadarService } from "./lib/radar.js";
import { loadCachedGeometry, wantsGzip } from "./lib/geometryHttp.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// En dev el server corre desde server/src (tsx); en prod desde server/dist.
const repoRoot = path.resolve(__dirname, "..", "..");
const geometryDir = path.join(repoRoot, "web", "public", "geometry");
const webDist = path.join(repoRoot, "web", "dist");

const app = Fastify({ logger: true });

// Memoria de estacionados: se alimenta desde el poll y persiste en DATA_DIR.
const dataDir = process.env.DATA_DIR || path.join(repoRoot, ".data");
const parkedByIcao = new Map<string, ParkedState>();

// Fase 29: un solo aeropuerto pide ADS-B a la vez, el elegido en el
// cliente (el que llega con ?focus=1). Sin pedidos por ADSB_IDLE_MS no
// se pide a nadie. Asi no pasamos el limite de adsb.fi / adsb.lol.
const ADSB_IDLE_MS = 120_000;
let focus: { icao: string; at: number } | null = null;
// ADSB_OFF=1: no pide ADS-B nunca (desarrollo en la misma red que el deploy,
// que comparte la IP y el limite de las APIs).
const ADSB_OFF = process.env.ADSB_OFF === "1";
const isFocus = (icao: string) => !ADSB_OFF && !!focus && focus.icao === icao && Date.now() - focus.at < ADSB_IDLE_MS;

const occupancyCache = new Map<string, ReturnType<typeof computeOccupancy>>();
const pollers = new Map<string, AirportPoller>();
for (const cfg of AIRPORTS) {
  const p = new AirportPoller(cfg, () => isFocus(cfg.icao));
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
    const parkedOpts = cfg.retainOldSignalMs
      ? { minDwellMs: 0, standMaxM: 25, ttlMs: cfg.retainOldSignalMs }
      : undefined;
    const next = updateParked(prev, pts, statikLoaded.stands, Date.now(), parkedOpts);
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

// Fase 33: ACARS de Airframes, solo a pedido desde la ficha del
// avion (ver lib/airframes.ts: store local cache-first con TTL de
// 5 min, tope diario propio de 400 y throttle de 6/min; jamas se
// pollea). La clave vive solo en el servidor (AIRFRAMES_API_KEY);
// sin clave, el endpoint responde que falta configurarla.
const acarsFile = path.join(dataDir, "acars.json");
let acarsSaving: Promise<void> = Promise.resolve();
const airframes = new AirframesService({
  apiKey: process.env.AIRFRAMES_API_KEY || null,
  store: await loadAcarsStore(acarsFile),
  persist: (store) => {
    acarsSaving = acarsSaving
      .then(() => saveAcarsStore(acarsFile, store))
      .catch((err) => app.log.warn({ err }, "No se pudo guardar el store de ACARS"));
  },
});

// Fase 41: rutas (origen -> destino) por callsign desde las bases
// comunitarias adsb.lol (lote) y adsbdb (respaldo). El servicio
// resuelve perezoso desde /api/live, con store persistente (24 h
// por resuelta, 4 h por negativo) y rondas con throttle por
// escena; el cliente solo recibe el mapa de rutas ya resueltas y
// plausibles para la posicion de cada avion (ver lib/routes.ts).
const routesFile = path.join(dataDir, "routes.json");
let routesSaving: Promise<void> = Promise.resolve();
const routes = new RoutesService({
  store: await loadRouteStore(routesFile),
  persist: (store) => {
    routesSaving = routesSaving
      .then(() => saveRouteStore(routesFile, store))
      .catch((err) => app.log.warn({ err }, "No se pudo guardar el store de rutas"));
  },
});

app.get("/api/airports", async () => AIRPORTS);

// Fase 33: mensajes ACARS del avion seleccionado.
// GET /api/acars/:icao?callsign=UAL123&tail=N123UA
// Fase 37: los `error` de toda la API son codigos estables en
// kebab-case, no prosa en espanol: el cliente traduce lo que
// muestra y ningun consumidor depende del idioma del server.
app.get("/api/acars/:icao", async (req, reply) => {
  const { icao } = req.params as { icao: string };
  const cfg = getAirport(icao);
  if (!cfg) return reply.code(404).send({ error: "aeropuerto-no-configurado" });
  const q = req.query as { callsign?: string; tail?: string };
  const callsign = (q.callsign ?? "").trim();
  const tail = (q.tail ?? "").trim();
  if (!callsign && !tail) {
    return reply.code(400).send({ error: "sin-identificador" });
  }
  return airframes.getAcars({ callsign: callsign || null, tail: tail || null });
});

// Fase 17: salud del proceso (para el detalle de rendimiento del
// panel). Sin auth como el resto de la app, sin cache: es una lectura
// barata de process.memoryUsage() en cada llamada.
app.get("/api/health", async () => healthSnapshot());

// Fase 38: pack de clima AWC. Los SIGMET/G-AIRMET son globales: un
// solo poller compartido (5 min) y cada aeropuerto filtra su caja
// al servir. TAF/PIREP/vientos viven en el AirportPoller de cada
// aeropuerto con las cadencias de weather.ts/pollers.ts.
const sigmetPoller = new SigmetPoller();
sigmetPoller.start();

// Fase 42: estado NAS de la FAA. Otro poller global compartido
// (5 min): el documento es nacional y cada aeropuerto filtra sus
// eventos por IATA al servir. Solo aplica a EEUU (nasApplies);
// para SKBO/SUMU el bloque viaja con applicable=false.
const nasPoller = new NasPoller();
nasPoller.start();

app.get("/api/weather/:icao", async (req, reply) => {
  const { icao } = req.params as { icao: string };
  const cfg = getAirport(icao);
  if (!cfg) return reply.code(404).send({ error: "aeropuerto-no-configurado" });
  const p = pollers.get(cfg.icao)!;
  await p.ensureWxFresh();
  if (!sigmetPoller.state.at) await sigmetPoller.fetchSigmets().catch(() => {});
  if (!nasPoller.state.at) await nasPoller.fetchNas().catch(() => {});
  const now = Date.now();
  const age = (at: number) => (at ? Math.round((now - at) / 1000) : null);
  const bbox = airportBbox(cfg);
  const applicable = nasApplies(cfg.icao);
  return {
    now,
    airport: cfg,
    taf: p.taf.data,
    sigmets: sigmetPoller.state.data ? filterSigmets(sigmetPoller.state.data, bbox) : [],
    pireps: p.pireps.data ?? [],
    winds: p.winds.data,
    nas: {
      applicable,
      updateTime: nasPoller.state.data?.updateTime ?? null,
      events: applicable ? eventsForAirport(nasPoller.state.data, cfg.iata) : [],
    },
    feeds: {
      taf: { ageSec: age(p.taf.at), ok: p.taf.ok },
      sigmet: { ageSec: age(sigmetPoller.state.at), ok: sigmetPoller.state.ok },
      pirep: { ageSec: age(p.pireps.at), ok: p.pireps.ok },
      winds: { ageSec: age(p.winds.at), ok: p.winds.ok },
      nas: { ageSec: age(nasPoller.state.at), ok: nasPoller.state.ok },
    },
  };
});

// Fase 43: radar NEXRAD (IEM) como UNA imagen georreferenciada
// por escena que cubre la caja lat/lon del marco (Fase 39). El
// proxy cachea 5 min en memoria y el cliente nunca le pega a IEM
// directo. La caja pedida viaja en X-Radar-Bbox y la hora de la
// imagen en X-Radar-Time: el cliente coloca el plano desde la
// caja, no desde su propio marco, y la alineacion se sostiene.
// Solo EEUU: SKBO/SUMU responden radar-no-disponible sin gastar
// pedidos. Un aeropuerto por vez: no hay escena Regional.
const radarService = new RadarService();
const radarFrames = await loadRadarFrames(geometryDir, AIRPORTS);

app.get("/api/radar/:icao", async (req, reply) => {
  const key = ((req.params as { icao: string }).icao ?? "").toUpperCase();
  const cfg = getAirport(key);
  if (!cfg) return reply.code(404).send({ error: "aeropuerto-no-configurado" });
  if (!radarApplies(cfg.icao)) return reply.code(404).send({ error: "radar-no-disponible" });
  const def = radarFrames.get(key);
  if (!def) return reply.code(404).send({ error: "radar-no-disponible" });
  const img = await radarService.getImage(def);
  if (!img) return reply.code(503).send({ error: "radar-no-disponible" });
  reply.header("X-Radar-Time", new Date(img.at).toISOString());
  reply.header(
    "X-Radar-Bbox",
    `${img.bbox.minLon},${img.bbox.minLat},${img.bbox.maxLon},${img.bbox.maxLat}`
  );
  reply.header("Cache-Control", "no-cache");
  return reply.type(img.contentType).send(img.bytes);
});

async function sendCachedJson(
  req: { headers: { "if-none-match"?: string; "accept-encoding"?: string } },
  reply: { header: (k: string, v: string) => unknown; code: (n: number) => { send: (b?: unknown) => unknown }; type: (t: string) => { send: (b: unknown) => unknown }; send: (b: unknown) => unknown },
  file: string,
  missing: string
) {
  const cached = await loadCachedGeometry(file);
  if (!cached) return reply.code(404).send({ error: missing });
  reply.header("ETag", cached.etag);
  reply.header("Cache-Control", "public, max-age=60, must-revalidate");
  if (req.headers["if-none-match"] === cached.etag) return reply.code(304).send();
  if (wantsGzip(req.headers["accept-encoding"])) {
    reply.header("Content-Encoding", "gzip");
    reply.header("Vary", "Accept-Encoding");
    return reply.type("application/json").send(cached.gzip);
  }
  return reply.type("application/json").send(cached.raw);
}

app.get("/api/geometry/:icao", async (req, reply) => {
  const { icao } = req.params as { icao: string };
  const cfg = getAirport(icao);
  if (!cfg) return reply.code(404).send({ error: "aeropuerto-no-configurado" });
  return sendCachedJson(req, reply, path.join(geometryDir, `${cfg.icao}.json`), "geometria-no-generada");
});

app.get("/api/taxigraph/:icao", async (req, reply) => {
  const { icao } = req.params as { icao: string };
  const cfg = getAirport(icao);
  if (!cfg) return reply.code(404).send({ error: "aeropuerto-no-configurado" });
  return sendCachedJson(req, reply, path.join(geometryDir, `${cfg.icao}-taxi.json`), "grafo-no-generado");
});

app.get("/api/live/:icao", async (req, reply) => {
  const { icao } = req.params as { icao: string };
  const cfg = getAirport(icao);
  if (!cfg) return reply.code(404).send({ error: "aeropuerto-no-configurado" });
  const p = pollers.get(cfg.icao)!;
  const q = req.query as { focus?: string };
  if (q.focus === "1") {
    focus = { icao: cfg.icao, at: Date.now() };
    // Al volver a un aeropuerto se sirve el ultimo snapshot. El poll
    // normal (y ensureFresh si nunca hubo dato) renueva cuando toca;
    // no se fuerza un fetchAdsb solo porque cambio el foco.
  } else if (focus?.icao === cfg.icao) {
    focus.at = Date.now();
  }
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
      return { hex: a.hex, x, y, speedKt: a.speedKt };
    });
  // Fase 36: la ocupacion recibe la geometria de pavimento para el
  // veto de stands.ts (un detenido sobre una calle o pista no ocupa
  // el stand de enfrente).
  const occKey = `${cfg.icao}:${p.adsb.at}`;
  let occ = occupancyCache.get(occKey);
  if (!occ) {
    occ = computeOccupancy(statik.stands, groundPts, undefined, {
      taxiSegs: statik.taxiSegs,
      runwaySegs: statik.runwaySegs,
    });
    occupancyCache.set(occKey, occ);
    if (occupancyCache.size > 16) {
      const first = occupancyCache.keys().next().value;
      if (first) occupancyCache.delete(first);
    }
  }
  if (!occ) occ = computeOccupancy(statik.stands, groundPts);
  // Ocupacion por memoria: los recordados y los escuchados que matchean por
  // linea. El cliente ancla la nariz a la marca de parada del stand.
  const parkedState = parkedByIcao.get(cfg.icao)!;
  const heard = new Set(rawAircraft.map((a) => a.hex));
  const parked = remembered(parkedState, heard, now, cfg.retainOldSignalMs);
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
  // Fase 41: rutas por callsign. kick() es en segundo plano y con
  // throttle (no frena esta respuesta); routesFor solo trae las ya
  // resueltas y plausibles para la posicion actual de cada avion.
  routes.kick(cfg.icao, rawAircraft);
  const routesMap = routes.routesFor(rawAircraft);
  return {
    now,
    airport: cfg,
    aircraft,
    routes: routesMap,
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
          visibilityUnit: p.metar.data.visibilityUnit,
          obsTime: p.metar.data.obsTime,
          tempC: p.metar.data.tempC,
          altimeter: p.metar.data.altimeter,
        }
      : null,
    feeds: {
      // at/ageMs: hora del dato (el cliente fecha los fixes con ella y no
      // repite uno viejo); pollSec: cada cuanto se renueva (Fase 29).
      adsb: { ageSec: age(p.adsb.at), ok: p.adsb.ok, at: p.adsb.at || null, ageMs: p.adsb.at ? now - p.adsb.at : null, pollSec: ADSB_POLL_SEC },
      atis: { ageSec: age(p.atis.at), ok: cfg.atis === false ? true : p.atis.ok },
      metar: { ageSec: age(p.metar.at), ok: p.metar.ok },
    },
  };
});

// Fase 2: ruta de rodaje predicha sobre el grafo de taxiways.
// GET /api/taxi-route/:icao?fromLat=&fromLon=&to=auto|dep|arr&heading=
// Devuelve la polilinea en metros locales (mismo sistema que la geometria).
app.get("/api/taxi-route/:icao", async (req, reply) => {
  const { icao } = req.params as { icao: string };
  const cfg = getAirport(icao);
  if (!cfg) return reply.code(404).send({ error: "aeropuerto-no-configurado" });
  const q = req.query as { fromLat?: string; fromLon?: string; to?: string; heading?: string };
  const fromLat = Number(q.fromLat);
  const fromLon = Number(q.fromLon);
  if (!Number.isFinite(fromLat) || !Number.isFinite(fromLon)) {
    return reply.code(400).send({ error: "coordenadas-invalidas" });
  }
  const headingNum = q.heading != null && q.heading !== "" ? Number(q.heading) : null;
  const headingDeg = headingNum != null && Number.isFinite(headingNum) ? headingNum : null;
  const statik = await loadAirportStatic(geometryDir, cfg.icao);
  if (!statik.taxiGraph || !statik.taxiComponent) {
    return reply.code(404).send({ error: "grafo-no-generado" });
  }
  const from = project(fromLat, fromLon, cfg.lat, cfg.lon);

  let mode: "arr" | "dep" = q.to === "arr" ? "arr" : q.to === "dep" ? "dep" : "dep";
  if (q.to === "auto" && statik.apronCentroid && statik.runways.length > 0) {
    // Infer arrival vs departure: if close to a runway and heading toward the
    // apron (or closer to a runway than to the apron), route to apron ("arr").
    let minRwyDist = Infinity;
    for (const r of statik.runways) {
      const dx = r.end[0] - r.start[0];
      const dy = r.end[1] - r.start[1];
      const len2 = dx * dx + dy * dy;
      const t = len2 > 1 ? Math.max(0, Math.min(1, ((from[0] - r.start[0]) * dx + (from[1] - r.start[1]) * dy) / len2)) : 0;
      const d = Math.hypot(from[0] - (r.start[0] + t * dx), from[1] - (r.start[1] + t * dy));
      if (d < minRwyDist) minRwyDist = d;
    }
    const apronDist = Math.hypot(from[0] - statik.apronCentroid[0], from[1] - statik.apronCentroid[1]);
    let headingTowardApron = false;
    if (headingDeg != null && apronDist > 20) {
      const rad = (headingDeg * Math.PI) / 180;
      const dot = ((statik.apronCentroid[0] - from[0]) * Math.sin(rad) + (statik.apronCentroid[1] - from[1]) * Math.cos(rad)) / apronDist;
      headingTowardApron = dot > 0.15;
    }
    if (minRwyDist < 260 && (headingTowardApron || minRwyDist * 1.4 < apronDist)) {
      mode = "arr";
    }
  }

  let target: [number, number] | null = null;
  let targetDesc: { type: string; runway?: string } = { type: mode };
  if (mode === "arr") {
    target = statik.apronCentroid;
    targetDesc = { type: "arr" };
  } else {
    // Salida: usa las pistas de despegue ya cacheadas del ATIS (sin disparar
    // fetches externos) y gana la ruta mas corta; sin ATIS cae a cualquier cabecera.
    const p = pollers.get(cfg.icao)!;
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
      const r = routeBetweenPoints(statik.taxiGraph, from, c.pt, statik.taxiComponent, headingDeg);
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
    return reply.code(422).send({ error: "sin-ruta" });
  }
  if (!target) return reply.code(422).send({ error: "sin-destino" });
  const route = routeBetweenPoints(statik.taxiGraph, from, target, statik.taxiComponent, headingDeg);
  if (!route) return reply.code(422).send({ error: "sin-ruta" });
  return { points: route.points, lengthM: route.lengthM, target: targetDesc };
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
