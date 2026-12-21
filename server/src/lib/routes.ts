// Fase 41: rutas (origen -> destino) por callsign, desde las bases
// comunitarias de rutas ADS-B: adsb.lol (POST /api/0/routeset, por
// lote y con chequeo de plausibilidad por posicion) y adsbdb
// (GET /v0/callsign/<cs>, de a uno). Las dos son gratuitas, sin
// clave y comunitarias: que esten caidas, lentas o sin un callsign
// es un estado normal, nunca un error de la app.
//
// Formas verificadas en vivo el 2026-12-21:
//  - routeset: POST {"planes":[{"callsign","lat","lng"}]} devuelve
//    201 con un array de rutas (la misma forma que los archivos de
//    standing-data: {_airports: [{icao, iata, name, location, lat,
//    lon}], airport_codes: "KFLL-KLAX", plausible}) o 201 con el
//    cuerpo VACIO cuando ninguna ruta es plausible. Ese dia el
//    upstream de rutas de adsb.lol estaba degradado (el GET
//    /api/0/route/<cs>/<lat>/<lon> respondia 503 "no healthy
//    upstream" y el routeset volvia siempre vacio, incluso para
//    vuelos reales sobre LAX): por eso adsbdb no es un adorno, es
//    la fuente que hoy sostiene el feature.
//  - adsbdb: 200 {"response":{"flightroute":{origin:{icao_code,
//    iata_code, name, municipality, latitude, longitude},
//    destination:{...}}}}; callsign desconocido: 404
//    {"response":"unknown callsign"}.
//
// OJO con la ambiguedad de callsigns (verificada el mismo dia):
// UAL460 daba SNA-SFO en adsbdb y FLL-LAX en el standing-data de
// adsb.lol, y el avion UAL460 real estaba sobre West Virginia: un
// mismo numero de vuelo cubre pares de ciudades distintos. Por eso
// TODA ruta servida pasa un chequeo de plausibilidad propio contra
// la posicion actual del avion (routePlausible): endpoints cerca o
// franja razonable alrededor del circulo maximo entre ambos.
//
// Disciplina (la de la Fase 33): el cliente nunca llama a estas
// APIs; resuelve el server, de a tandas y con store persistente
// (memoria + JSON en DATA_DIR, mismo patron que ACARS):
//  - Ruta resuelta: vale 24 h (una ruta por callsign cambia como
//    mucho una vez al dia).
//  - Callsign sin ruta: negativo por 4 h, para que un carguero o
//    un GA que nunca resuelve no cueste un pedido por ciclo.
//  - Rondas: como mucho una por escena cada ROUND_MIN_INTERVAL_MS
//    y solo por callsigns no cacheados; el lote va por routeset y
//    el respaldo adsbdb tiene tope por ronda.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const ROUTESET_URL = "https://api.adsb.lol/api/0/routeset";
export const ADSBDB_BASE = "https://api.adsbdb.com/v0";
export const RESOLVED_TTL_MS = 24 * 3600_000;
export const NEGATIVE_TTL_MS = 4 * 3600_000;
export const ROUND_MIN_INTERVAL_MS = 30_000;
export const FALLBACK_MAX_PER_ROUND = 10;
export const STORE_PRUNE_MS = 7 * 24 * 3600_000;
export const STORE_MAX_ENTRIES = 3000;
// Plausibilidad: cerca de un extremo vale siempre (saliendo o
// llegando); en el aire, la franja alrededor del circulo maximo.
export const ENDPOINT_KM = 90;
export const CROSS_TRACK_KM = 220;

export interface RouteAirport {
  icao: string;
  iata: string | null;
  name: string | null;
  municipality: string | null;
  lat: number | null;
  lon: number | null;
}

export interface FlightRoute {
  origin: RouteAirport;
  destination: RouteAirport;
  source: "adsb.lol" | "adsbdb";
}

export interface RouteStoreEntry {
  callsign: string;
  route: FlightRoute | null; // null = negativo (sin ruta conocida)
  fetchedAt: number;
}

export interface RouteStore {
  entries: Map<string, RouteStoreEntry>;
}

export interface SceneAircraft {
  callsign: string | null;
  lat: number;
  lon: number;
}

export function emptyRouteStore(): RouteStore {
  return { entries: new Map() };
}

export const normCallsign = (raw: string | null | undefined): string =>
  typeof raw === "string" ? raw.trim().toUpperCase().replace(/\s+/g, "") : "";

// --- Geodesia minima para la plausibilidad ---

const rad = (deg: number) => (deg * Math.PI) / 180;

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLon = rad(lon2 - lon1);
  const y = Math.sin(dLon) * Math.cos(rad(lat2));
  const x =
    Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(dLon);
  return Math.atan2(y, x);
}

// Una ruta es plausible para un avion en (lat, lon) si el avion esta
// cerca de un extremo (despegando, llegando o en tierra en el
// aeropuerto) o dentro de una franja de CROSS_TRACK_KM alrededor
// del circulo maximo origen->destino, sin pasarse demasiado de los
// extremos. Sin coordenadas en la ruta no hay chequeo posible: se
// acepta (solo pasa con el respaldo por codigos de adsb.lol).
export function routePlausible(route: FlightRoute, lat: number, lon: number): boolean {
  const { origin: o, destination: d } = route;
  if (o.lat == null || o.lon == null || d.lat == null || d.lon == null) return true;
  if (haversineKm(lat, lon, o.lat, o.lon) <= ENDPOINT_KM) return true;
  if (haversineKm(lat, lon, d.lat, d.lon) <= ENDPOINT_KM) return true;
  const routeKm = haversineKm(o.lat, o.lon, d.lat, d.lon);
  if (routeKm < 50) return false; // ruta cortisima: solo vale el extremo
  const d13 = haversineKm(o.lat, o.lon, lat, lon) / 6371;
  const th13 = bearingDeg(o.lat, o.lon, lat, lon);
  const th12 = bearingDeg(o.lat, o.lon, d.lat, d.lon);
  const crossKm = Math.abs(Math.asin(Math.max(-1, Math.min(1, Math.sin(d13) * Math.sin(th13 - th12))))) * 6371;
  if (crossKm > CROSS_TRACK_KM) return false;
  const cosAlong = Math.cos(d13) / Math.cos(rad(crossKm));
  const alongKm = Math.acos(Math.max(-1, Math.min(1, cosAlong))) * 6371;
  const frac = alongKm / routeKm;
  return frac >= -0.15 && frac <= 1.15;
}

// --- Normalizacion de las respuestas reales ---

const numOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const strOrNull = (v: unknown): string | null =>
  typeof v === "string" && v.trim() !== "" ? v.trim() : null;

function airportFromLol(a: any): RouteAirport | null {
  const icao = strOrNull(a?.icao)?.toUpperCase() ?? null;
  if (!icao) return null;
  return {
    icao,
    iata: strOrNull(a?.iata)?.toUpperCase() ?? null,
    name: strOrNull(a?.name),
    municipality: strOrNull(a?.location ?? a?.municipality ?? a?.city),
    lat: numOrNull(a?.lat),
    lon: numOrNull(a?.lon),
  };
}

// Una entrada del routeset (o de un archivo de standing-data, misma
// forma). Devuelve [callsign, ruta] o null si no sirve: sin dos
// aeropuertos con ICAO, o marcada plausible=false por adsb.lol.
export function normalizeRoutesetEntry(raw: any): [string, FlightRoute] | null {
  if (!raw || typeof raw !== "object") return null;
  if (raw.plausible === false) return null;
  const callsign = normCallsign(raw.callsign ?? raw.flight ?? "");
  if (!callsign) return null;
  const list: any[] = Array.isArray(raw._airports)
    ? raw._airports
    : Array.isArray(raw.airports)
      ? raw.airports
      : [];
  let airports = list.map(airportFromLol).filter((a): a is RouteAirport => a !== null);
  if (airports.length < 2) {
    // Respaldo por codigos pelados: "KFLL-KLAX" (+ IATA si viene).
    const codes = typeof raw.airport_codes === "string" ? raw.airport_codes.split("-") : [];
    const iatas = typeof raw._airport_codes_iata === "string" ? raw._airport_codes_iata.split("-") : [];
    if (codes.length >= 2) {
      airports = [0, codes.length - 1].map((i) => ({
        icao: codes[i].trim().toUpperCase(),
        iata: iatas[i]?.trim().toUpperCase() || null,
        name: null,
        municipality: null,
        lat: null,
        lon: null,
      }));
    }
  }
  if (airports.length < 2) return null;
  return [
    callsign,
    { origin: airports[0], destination: airports[airports.length - 1], source: "adsb.lol" },
  ];
}

export function normalizeRouteset(raw: unknown): Map<string, FlightRoute> {
  const out = new Map<string, FlightRoute>();
  const list: any[] = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as any)?.routes)
      ? (raw as any).routes
      : [];
  for (const e of list) {
    const n = normalizeRoutesetEntry(e);
    if (n) out.set(n[0], n[1]);
  }
  return out;
}

function airportFromDb(a: any): RouteAirport | null {
  const icao = strOrNull(a?.icao_code)?.toUpperCase() ?? null;
  if (!icao) return null;
  return {
    icao,
    iata: strOrNull(a?.iata_code)?.toUpperCase() ?? null,
    name: strOrNull(a?.name),
    municipality: strOrNull(a?.municipality),
    lat: numOrNull(a?.latitude),
    lon: numOrNull(a?.longitude),
  };
}

// adsbdb: {"response":{"flightroute":{origin, destination}}} o
// {"response":"unknown callsign"} (con HTTP 404). Sin flightroute
// no hay ruta: null.
export function normalizeAdsbdb(raw: unknown): FlightRoute | null {
  const fr = (raw as any)?.response?.flightroute;
  if (!fr || typeof fr !== "object") return null;
  const origin = airportFromDb(fr.origin);
  const destination = airportFromDb(fr.destination);
  if (!origin || !destination) return null;
  return { origin, destination, source: "adsbdb" };
}

// --- Persistencia (mismo patron que el store de ACARS) ---

export function serializeRouteStore(store: RouteStore): { entries: RouteStoreEntry[] } {
  return { entries: [...store.entries.values()] };
}

export function parseRouteStore(raw: unknown, now = Date.now()): RouteStore {
  const store = emptyRouteStore();
  if (!raw || typeof raw !== "object") return store;
  const list = (raw as any).entries;
  if (Array.isArray(list)) {
    for (const e of list) {
      if (!e || typeof e.callsign !== "string" || !Number.isFinite(e.fetchedAt)) continue;
      if (now - e.fetchedAt > STORE_PRUNE_MS) continue;
      const callsign = normCallsign(e.callsign);
      if (!callsign) continue;
      store.entries.set(callsign, {
        callsign,
        route: e.route && typeof e.route === "object" ? (e.route as FlightRoute) : null,
        fetchedAt: e.fetchedAt,
      });
    }
  }
  return store;
}

export async function loadRouteStore(file: string): Promise<RouteStore> {
  try {
    return parseRouteStore(JSON.parse(await readFile(file, "utf8")));
  } catch {
    return emptyRouteStore();
  }
}

export async function saveRouteStore(file: string, store: RouteStore): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(serializeRouteStore(store)));
  await rename(tmp, file);
}

// --- Servicio ---

export interface RoutesOptions {
  store?: RouteStore;
  fetchFn?: typeof fetch;
  now?: () => number;
  persist?: (store: RouteStore) => void;
}

const UA = { "User-Agent": "Aeropuertitos/0.1 (uso interno)" };

export class RoutesService {
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly persistCb: ((store: RouteStore) => void) | null;
  readonly store: RouteStore;
  private lastRoundAt = new Map<string, number>();
  private inflight = new Map<string, Promise<void>>();

  constructor(opts: RoutesOptions = {}) {
    this.fetchFn = opts.fetchFn ?? fetch;
    this.now = opts.now ?? (() => Date.now());
    this.persistCb = opts.persist ?? null;
    this.store = opts.store ?? emptyRouteStore();
  }

  private persist(): void {
    this.persistCb?.(this.store);
  }

  // Lo que la ficha puede mostrar hoy: rutas frescas del store que
  // ademas son plausibles para la posicion ACTUAL de ese avion (el
  // mismo callsign puede volar otro par de ciudades en otro lado).
  routesFor(aircraft: SceneAircraft[]): Record<string, FlightRoute> {
    const now = this.now();
    const out: Record<string, FlightRoute> = {};
    for (const a of aircraft) {
      const cs = normCallsign(a.callsign);
      if (!cs || out[cs]) continue;
      const e = this.store.entries.get(cs);
      if (!e?.route) continue;
      if (now - e.fetchedAt >= RESOLVED_TTL_MS) continue;
      if (!routePlausible(e.route, a.lat, a.lon)) continue;
      out[cs] = e.route;
    }
    return out;
  }

  // Callsigns de la escena que necesitan resolucion: sin entrada,
  // resuelta vencida (24 h) o negativo vencido (4 h).
  private pending(aircraft: SceneAircraft[]): Map<string, SceneAircraft> {
    const now = this.now();
    const out = new Map<string, SceneAircraft>();
    for (const a of aircraft) {
      const cs = normCallsign(a.callsign);
      if (!cs || out.has(cs)) continue;
      const e = this.store.entries.get(cs);
      if (!e) {
        out.set(cs, a);
      } else if (e.route && now - e.fetchedAt >= RESOLVED_TTL_MS) {
        out.set(cs, a);
      } else if (!e.route && now - e.fetchedAt >= NEGATIVE_TTL_MS) {
        out.set(cs, a);
      }
    }
    return out;
  }

  // Gatillo perezoso desde /api/live: como mucho una ronda por
  // escena cada ROUND_MIN_INTERVAL_MS, en segundo plano (el que
  // llama no espera). Devuelve la promesa de la ronda en curso o
  // null si no arranco ninguna (para tests y diagnostico).
  kick(scene: string, aircraft: SceneAircraft[]): Promise<void> | null {
    const flying = this.inflight.get(scene);
    if (flying) return flying;
    const pending = this.pending(aircraft);
    if (pending.size === 0) return null;
    const now = this.now();
    if (now - (this.lastRoundAt.get(scene) ?? 0) < ROUND_MIN_INTERVAL_MS) return null;
    this.lastRoundAt.set(scene, now);
    const p = this.round(pending).finally(() => this.inflight.delete(scene));
    this.inflight.set(scene, p);
    return p;
  }

  private async round(pending: Map<string, SceneAircraft>): Promise<void> {
    // 1) Lote por routeset (adsb.lol chequea plausibilidad con la
    // posicion que le pasamos). Si el transporte falla, el mapa
    // queda vacio y manda el respaldo: nunca se corta la ronda.
    let byBatch = new Map<string, FlightRoute>();
    try {
      byBatch = await this.fetchRouteset([...pending.values()]);
    } catch {
      byBatch = new Map();
    }
    const remaining: string[] = [];
    for (const cs of pending.keys()) {
      const r = byBatch.get(cs);
      if (r) this.put(cs, r);
      else remaining.push(cs);
    }
    // 2) Respaldo adsbdb, de a uno y con tope por ronda. Un 404 (o
    // un 200 sin flightroute) es negativo limpio y se cachea; un
    // error de transporte NO se cachea: la proxima ronda reintenta.
    for (const cs of remaining.slice(0, FALLBACK_MAX_PER_ROUND)) {
      const outcome = await this.fetchAdsbdb(cs);
      if (outcome.kind === "route") this.put(cs, outcome.route);
      else if (outcome.kind === "none") this.put(cs, null);
    }
    // Los que quedaron fuera del tope no se tocan: la proxima ronda
    // (con el intervalo cumplido) los retoma.
  }

  private put(callsign: string, route: FlightRoute | null): void {
    this.store.entries.set(callsign, { callsign, route, fetchedAt: this.now() });
    const now = this.now();
    for (const [k, e] of this.store.entries) {
      if (now - e.fetchedAt > STORE_PRUNE_MS) this.store.entries.delete(k);
    }
    if (this.store.entries.size > STORE_MAX_ENTRIES) {
      const sorted = [...this.store.entries.values()].sort((a, b) => a.fetchedAt - b.fetchedAt);
      for (const e of sorted.slice(0, this.store.entries.size - STORE_MAX_ENTRIES)) {
        this.store.entries.delete(e.callsign);
      }
    }
    this.persist();
  }

  private async fetchRouteset(planes: SceneAircraft[]): Promise<Map<string, FlightRoute>> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 12_000);
    try {
      const res = await this.fetchFn(ROUTESET_URL, {
        method: "POST",
        signal: ctrl.signal,
        headers: { ...UA, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          planes: planes.map((a) => ({
            callsign: normCallsign(a.callsign),
            lat: a.lat,
            lng: a.lon,
          })),
        }),
      });
      if (!res.ok) throw new Error(`routeset HTTP ${res.status}`);
      // 201 con cuerpo vacio = ninguna ruta plausible en el lote.
      const text = await res.text();
      if (!text.trim()) return new Map();
      return normalizeRouteset(JSON.parse(text));
    } finally {
      clearTimeout(t);
    }
  }

  private async fetchAdsbdb(
    callsign: string
  ): Promise<{ kind: "route"; route: FlightRoute } | { kind: "none" } | { kind: "error" }> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await this.fetchFn(`${ADSBDB_BASE}/callsign/${encodeURIComponent(callsign)}`, {
        signal: ctrl.signal,
        headers: { ...UA, Accept: "application/json" },
      });
      // 404 {"response":"unknown callsign"}: negativo limpio.
      if (res.status === 404) return { kind: "none" };
      if (!res.ok) return { kind: "error" };
      const route = normalizeAdsbdb(await res.json());
      return route ? { kind: "route", route } : { kind: "none" };
    } catch {
      return { kind: "error" };
    } finally {
      clearTimeout(t);
    }
  }
}
