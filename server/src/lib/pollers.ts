import { AirportConfig } from "../config/airports.js";
import { parseAtis, ParsedAtis } from "./atis.js";
import { ADSBLOL_KEY, adsbGate, adsbLolBudget, GATE_SKIP_MS, HttpError, isThrottle, retryAfterSec } from "./hostGate.js";
import {
  normalizePirep,
  normalizeTaf,
  parseFdWinds,
  type WxPirep,
  type WxTaf,
  type WxWinds,
} from "./weather.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// adsb.lol como respaldo: como mucho un pedido cada 30 s (Fase 30), asi
// el cupo diario rinde horas y no minutos. La reproduccion con retraso
// interpola entre fixes, asi que 30 s se siguen viendo fluidos.
export const ADSBLOL_MIN_MS = 30_000;
let lastLolAt = 0;

// OpenSky Network fallback for regions with sparse adsb.fi / adsb.lol coverage
// (e.g., South America: SKBO, SUMU). Anonymous API allows ~400 credits/day
// (1 credit per small bbox <= 25 sq deg), so throttle to >= 20 s per request.
export const OPENSKY_MIN_MS = 20_000;
let lastOpenSkyAt = 0;
// Si adsb.fi ve menos aviones que esto, la cobertura es floja (sur de
// America): se consultan los respaldos y se suman sus aviones.
export const SPARSE_PRIMARY_COUNT = 8;
// Un resultado de fuente vale para la fusion mientras sea reciente: la
// fuente de respaldo (OpenSky) se pide cada 20 s, no en cada poll.
export const SOURCE_SNAPSHOT_TTL_MS = 60_000;
const OPENSKY_USER = process.env.OPENSKY_USER?.trim() || null;
const OPENSKY_PASS = process.env.OPENSKY_PASS?.trim() || null;
const OPENSKY_AUTH =
  OPENSKY_USER && OPENSKY_PASS
    ? `Basic ${Buffer.from(`${OPENSKY_USER}:${OPENSKY_PASS}`).toString("base64")}`
    : null;

const MS_TO_KT = 1.943844;
const M_TO_FT = 3.28084;
const MS_TO_FPM = 196.8504;

// Maps an OpenSky /api/states/all vector into LiveAircraft (or null if invalid/stale).
export function mapOpenSkyState(
  s: unknown,
  nowSec: number,
  maxGroundSeenSec = ADSB_MAX_SEEN_SEC
): LiveAircraft | null {
  if (!Array.isArray(s) || s.length < 14) return null;
  const hex = typeof s[0] === "string" ? s[0].trim().toLowerCase() : "";
  const lon = s[5];
  const lat = s[6];
  if (!hex || typeof lat !== "number" || typeof lon !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const lastContact = typeof s[4] === "number" ? s[4] : typeof s[3] === "number" ? s[3] : null;
  const seenSec = lastContact != null ? Math.max(0, Math.round(nowSec - lastContact)) : null;
  const ground = s[8] === true;
  const limit = ground ? maxGroundSeenSec : ADSB_MAX_SEEN_SEC;
  if (seenSec != null && seenSec > limit) return null;
  const baroM = typeof s[7] === "number" ? s[7] : typeof s[13] === "number" ? s[13] : null;
  const velMs = typeof s[9] === "number" ? s[9] : null;
  const track = typeof s[10] === "number" ? s[10] : null;
  const vrMs = typeof s[11] === "number" ? s[11] : null;
  const callsign = typeof s[1] === "string" && s[1].trim() ? s[1].trim() : null;
  const squawk = typeof s[14] === "string" && s[14].trim() ? s[14].trim() : null;
  return {
    hex,
    callsign,
    reg: null,
    type: null,
    desc: null,
    year: null,
    category: null,
    lat,
    lon,
    altFt: ground ? null : baroM != null ? Math.round(baroM * M_TO_FT) : null,
    ground,
    speedKt: velMs != null ? Math.round(velMs * MS_TO_KT * 10) / 10 : null,
    track,
    vertRate: vrMs != null ? Math.round(vrMs * MS_TO_FPM) : null,
    squawk,
    seenSec,
    srcType: "opensky",
  };
}

// Visibilidad del METAR crudo: EEUU en SM, el resto en metros (9999 = 10 km o mas).
// El campo visib de AWC viene normalizado a millas y no sirve como unidad fuente.
export function parseMetarVisibility(
  raw: string,
  visib: unknown
): { visibility: string | null; unit: string | null } {
  const sm = raw.match(/\b((?:M)?\d+(?:\s+\d\/\d)?|\d\/\d)SM\b/i);
  if (sm) return { visibility: sm[1].replace(/\s+/g, " "), unit: "SM" };
  if (/\bCAVOK\b/i.test(raw)) return { visibility: "10+", unit: "km" };
  const meters = raw.match(/(?:KT|MPS)\s+(?:\d{3}V\d{3}\s+)?(\d{4})\b/);
  if (meters) {
    if (meters[1] === "9999") return { visibility: "10+", unit: "km" };
    return { visibility: String(Number(meters[1])), unit: "m" };
  }
  if (visib != null && visib !== "") return { visibility: String(visib), unit: "SM" };
  return { visibility: null, unit: null };
}

// Une los ultimos resultados de cada fuente (en orden de prioridad): los
// recientes se suman sin repetir hex; un hex ya visto no se reemplaza.
export function enrichIdentities(
  list: LiveAircraft[],
  store: Map<string, { type: string | null; reg: string | null; desc: string | null; year: number | null; category: string | null }>
): LiveAircraft[] {
  for (const a of list) {
    if (a.type || a.reg) {
      store.set(a.hex, { type: a.type, reg: a.reg, desc: a.desc, year: a.year, category: a.category });
    } else {
      const hit = store.get(a.hex);
      if (hit) {
        a.type = hit.type;
        a.reg = hit.reg;
        a.desc = hit.desc;
        a.year = hit.year;
        a.category = hit.category;
      }
    }
  }
  return list;
}

export function mergeSourceSnapshots(
  snaps: ({ at: number; list: LiveAircraft[] } | undefined)[],
  nowMs: number
): LiveAircraft[] {
  const byHex = new Map<string, LiveAircraft>();
  for (const snap of snaps) {
    if (!snap || nowMs - snap.at > SOURCE_SNAPSHOT_TTL_MS) continue;
    for (const a of snap.list) if (a.hex && !byHex.has(a.hex)) byHex.set(a.hex, a);
  }
  return [...byHex.values()];
}

export function openSkyUrl(lat: number, lon: number, radiusNm: number): string {
  const dLat = radiusNm / 60;
  const cosLat = Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  const dLon = dLat / cosLat;
  const lamin = Math.max(-90, lat - dLat).toFixed(4);
  const lamax = Math.min(90, lat + dLat).toFixed(4);
  const lomin = Math.max(-180, lon - dLon).toFixed(4);
  const lomax = Math.min(180, lon + dLon).toFixed(4);
  return `https://opensky-network.org/api/states/all?lamin=${lamin}&lomin=${lomin}&lamax=${lamax}&lomax=${lomax}`;
}

// Fase 29: cada cuanto se pide ADS-B (ADSB_POLL_SEC = 5, 10 o 30; por
// defecto 10). El cliente reproduce con 60 s de retraso e interpola
// entre fixes reales, asi que 10 o 30 s se siguen viendo fluidos.
export function adsbPollSec(raw: string | undefined): number {
  const n = Number(raw);
  return n === 5 || n === 10 || n === 30 ? n : 10;
}
export const ADSB_POLL_SEC = adsbPollSec(process.env.ADSB_POLL_SEC);
export const ADSB_MAX_SEEN_SEC = 45;
const NON_AIRCRAFT_TYPES = new Set(["GND", "TWR", "SERV", "VEH"]);

// Filters out ADS-B surface vehicles (category C*), non-aircraft obstacles/transmitters,
// and stale positions so trucks/tugs are never rendered as airplanes on grass or roads.
export function isAircraftTarget(
  a: {
    lat?: unknown;
    lon?: unknown;
    category?: unknown;
    t?: unknown;
    seen?: unknown;
    alt_baro?: unknown;
    on_ground?: unknown;
  },
  maxGroundSeenSec = ADSB_MAX_SEEN_SEC
): boolean {
  if (typeof a?.lat !== "number" || typeof a?.lon !== "number") return false;
  if (!Number.isFinite(a.lat) || !Number.isFinite(a.lon)) return false;
  const cat = typeof a.category === "string" ? a.category.trim().toUpperCase() : "";
  if (cat.startsWith("C") || cat.startsWith("B")) return false;
  const typ = typeof a.t === "string" ? a.t.trim().toUpperCase() : "";
  if (typ && NON_AIRCRAFT_TYPES.has(typ)) return false;
  const ground = a.alt_baro === "ground" || a.on_ground === true;
  const limit = ground ? maxGroundSeenSec : ADSB_MAX_SEEN_SEC;
  if (typeof a.seen === "number" && a.seen > limit) return false;
  return true;
}

export interface LiveAircraft {
  hex: string;
  callsign: string | null;
  reg: string | null;
  type: string | null;
  desc: string | null;
  year: number | null;
  category: string | null;
  lat: number;
  lon: number;
  altFt: number | null;
  ground: boolean;
  speedKt: number | null;
  track: number | null;
  vertRate: number | null;
  squawk: string | null;
  seenSec: number | null;
  // Fase 19: tipo de fuente del registro en el feed (campo "type"
  // de readsb: adsb_icao, mlat, tisb_icao, tisb_trackfile...). Lo
  // usa la supresion de duplicados del cliente (dedupe.ts): el
  // mismo avion puede venir dos veces, su hex real y una sombra
  // TIS-B/MLAT (a veces con el hex prefijado con "~").
  srcType: string | null;
}

export interface AtisState extends ParsedAtis {
  text: string;
  time: string | null;
  updatedAt: string | null;
  fetchedAt: number;
}

export interface MetarState {
  raw: string;
  flightCategory: string | null;
  windDir: number | null;
  windKt: number | null;
  gustKt: number | null;
  visibility: string | null;
  visibilityUnit: string | null;
  obsTime: string | null;
  tempC: number | null;
  altimeter: number | null;
  fetchedAt: number;
}

interface FeedState<T> {
  data: T | null;
  at: number; // epoch ms de la ultima respuesta exitosa
  ok: boolean;
  fetching: Promise<void> | null;
}

export class AirportPoller {
  adsb: FeedState<LiveAircraft[]> = { data: null, at: 0, ok: false, fetching: null };
  // Ultimo resultado exitoso de cada fuente ADS-B (para fusionarlas).
  private adsbSnaps = new Map<string, { at: number; list: LiveAircraft[] }>();
  atis: FeedState<AtisState> = { data: null, at: 0, ok: false, fetching: null };
  metar: FeedState<MetarState> = { data: null, at: 0, ok: false, fetching: null };
  // Fase 38: pack de clima AWC (lib/weather.ts). Mismo patron de
  // cache en memoria que el METAR; cada producto degrada solo.
  taf: FeedState<WxTaf> = { data: null, at: 0, ok: false, fetching: null };
  pireps: FeedState<WxPirep[]> = { data: null, at: 0, ok: false, fetching: null };
  winds: FeedState<WxWinds> = { data: null, at: 0, ok: false, fetching: null };
  private timers: NodeJS.Timeout[] = [];

  // Aviso tras cada poll ADS-B exitoso (nunca tras uno fallido).
  onAdsb: ((aircraft: LiveAircraft[]) => void) | null = null;

  // Fase 29: el ADS-B se pide solo mientras este aeropuerto es el
  // elegido (ver index.ts); los demas quedan quietos.
  // Identidad vista alguna vez por hex (tipo/matricula). OpenSky no
  // las trae: si el hex ya se vio con adsb.fi, se rellena.
  identities = new Map<string, { type: string | null; reg: string | null; desc: string | null; year: number | null; category: string | null }>();

  constructor(private cfg: AirportConfig, private shouldPollAdsb: () => boolean = () => true) {}

  start() {
    const loop = (ms: number, fn: () => Promise<void>) => {
      const run = () => { fn().catch(() => {}); };
      run();
      this.timers.push(setInterval(run, ms));
    };
    loop(ADSB_POLL_SEC * 1000, () => (this.shouldPollAdsb() ? this.fetchAdsb() : Promise.resolve()));
    loop(60000, () => this.fetchAtis());
    loop(300000, () => this.fetchMetar());
    // Fase 38: cadencias de AWC, cada una en o bajo su ritmo de
    // publicacion (TAF 10 min, PIREP 5 min, FD horario) y muy por
    // debajo de la guia de 1 pedido/min por endpoint.
    loop(600000, () => this.fetchTaf());
    loop(300000, () => this.fetchPireps());
    loop(3600000, () => this.fetchWinds());
  }

  stop() { this.timers.forEach(clearInterval); }

  private async fetchJson(url: string, timeoutMs = 10000, extra: Record<string, string> = {}): Promise<any> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: ctrl.signal, headers: { "User-Agent": "Aeropuertitos/0.1 (uso interno)", ...extra } });
      if (!res.ok) {
        const ra = retryAfterSec((n) => res.headers.get(n));
        throw new HttpError(res.status, ra);
      }
      // Fase 38: AWC responde 204 Sin Contenido cuando un producto
      // no tiene datos (PIREP sin reportes, p. ej.): es exito con
      // cero resultados, no un error; el llamador recibe null.
      if (res.status === 204) return null;
      return await res.json();
    } finally {
      clearTimeout(t);
    }
  }

  async fetchAdsb(): Promise<void> {
    if (this.adsb.fetching) return this.adsb.fetching;
    this.adsb.fetching = (async () => {
      const { lat, lon, adsbRadiusNm } = this.cfg;
      // Primario: adsb.fi. Respaldos (solo si el primario viene flojo):
      // adsb.lol y OpenSky. Cada uno tiene su id para su snapshot.
      const sources: { id: string; kind: "readsb" | "opensky"; fallback: boolean; url: string }[] = [
        { id: "adsbfi", kind: "readsb", fallback: false, url: `https://opendata.adsb.fi/api/v3/lat/${lat}/lon/${lon}/dist/${adsbRadiusNm}` },
        { id: "adsblol", kind: "readsb", fallback: true, url: `https://api.adsb.lol/v2/point/${lat}/${lon}/${adsbRadiusNm}` },
        { id: "opensky", kind: "opensky", fallback: true, url: openSkyUrl(lat, lon, adsbRadiusNm) },
      ];
      let lastErr: unknown = null;
      let anyOk = false;
      let primarySparse = true;
      for (const src of sources) {
        // Primario denso: no hace falta respaldo (ahorra cupo de adsb.lol y OpenSky).
        if (src.fallback && !primarySparse) continue;
        const host = new URL(src.url).host;
        // Compuerta compartida: un pedido por segundo por host entre todos
        // los aeropuertos, y si el host nos freno, se prueba el otro.
        if (adsbGate.waitMs(host) > GATE_SKIP_MS) continue;
        // adsb.lol: solo dentro del presupuesto diario (respaldo).
        const lol = host === "api.adsb.lol";
        if (lol && Date.now() - lastLolAt < ADSBLOL_MIN_MS) continue;
        if (lol && !adsbLolBudget.take()) continue;
        if (lol) lastLolAt = Date.now();
        // OpenSky: respaldo para regiones sin cobertura de adsb.fi/lol.
        const os = src.kind === "opensky";
        if (os && Date.now() - lastOpenSkyAt < OPENSKY_MIN_MS) continue;
        if (os) lastOpenSkyAt = Date.now();
        try {
          await sleep(adsbGate.reserve(host));
          const extra: Record<string, string> =
            lol && ADSBLOL_KEY
              ? { "x-api-key": ADSBLOL_KEY }
              : os && OPENSKY_AUTH
                ? { Authorization: OPENSKY_AUTH }
                : {};
          const data = await this.fetchJson(src.url, 10000, extra);
          adsbGate.ok(host);
          anyOk = true;
          // 24 h de SUMU vive solo en parked memory. El feed en vivo
          // usa el mismo corte de seen que el resto de aeropuertos.
          const maxGroundSeenSec = ADSB_MAX_SEEN_SEC;
          let parsed: LiveAircraft[];
          if (os) {
            const nowSec = typeof data?.time === "number" ? data.time : Math.floor(Date.now() / 1000);
            const states = Array.isArray(data?.states) ? data.states : [];
            parsed = states
              .map((s: unknown) => mapOpenSkyState(s, nowSec, maxGroundSeenSec))
              .filter((a: LiveAircraft | null): a is LiveAircraft => a !== null);
          } else {
            const ac = Array.isArray(data?.ac) ? data.ac : [];
            parsed = ac
              .filter((a: any) => isAircraftTarget(a, maxGroundSeenSec))
              .map((a: any): LiveAircraft => {
                const ground = a.alt_baro === "ground" || a.on_ground === true;
                return {
                  hex: String(a.hex || ""),
                  callsign: a.flight ? String(a.flight).trim() : null,
                  reg: a.r ?? null,
                  type: a.t ?? null,
                  desc: a.desc ?? null,
                  year: a.year ? Number(a.year) : null,
                  category: a.category ?? null,
                  lat: a.lat,
                  lon: a.lon,
                  altFt: ground ? null : typeof a.alt_baro === "number" ? a.alt_baro : null,
                  ground,
                  speedKt: typeof a.gs === "number" ? a.gs : null,
                  track: typeof a.track === "number" ? a.track : null,
                  vertRate: typeof a.baro_rate === "number" ? a.baro_rate : null,
                  squawk: a.squawk ?? null,
                  seenSec: typeof a.seen === "number" ? a.seen : null,
                  srcType: typeof a.type === "string" ? a.type : null,
                };
              });
          }
          // Guarda el resultado de la fuente; la fusion decide abajo.
          this.adsbSnaps.set(src.id, { at: Date.now(), list: parsed });
          if (!src.fallback) primarySparse = parsed.length < SPARSE_PRIMARY_COUNT;
        } catch (e) {
          if (e instanceof HttpError && isThrottle(e.status)) {
            const wait = adsbGate.penalize(host, e.retryAfterSec);
            console.warn(`ADS-B ${host} respondio ${e.status}: se espera ${Math.round(wait / 1000)} s`);
          }
          lastErr = e;
        }
      }
      if (!anyOk) {
        this.adsb.ok = false;
        if (lastErr) throw lastErr;
        return;
      }
      // Fusion: los resultados recientes de todas las fuentes, sin repetir
      // hex. Gana la primera en orden (adsb.fi trae mas datos del tipo).
      const now = Date.now();
      this.adsb.data = enrichIdentities(
        mergeSourceSnapshots(
          sources.map((src) => this.adsbSnaps.get(src.id)),
          now
        ),
        this.identities
      );
      this.adsb.at = now;
      this.adsb.ok = true;
      try { this.onAdsb?.(this.adsb.data); } catch { /* el aviso no tumba el poll */ }
    })().finally(() => { this.adsb.fetching = null; });
    return this.adsb.fetching;
  }

  async fetchAtis(): Promise<void> {
    // Aeropuertos sin cobertura de atis.info (config atis: false): el
    // feed queda en null para siempre, sin pegarle a la API cada 60 s.
    if (this.cfg.atis === false) return;
    if (this.atis.fetching) return this.atis.fetching;
    this.atis.fetching = (async () => {
      try {
        const data = await this.fetchJson(`https://atis.info/api/${this.cfg.icao}`);
        const rec = Array.isArray(data) ? data[0] : null;
        if (!rec?.datis) throw new Error("ATIS vacio");
        const parsed = parseAtis(rec.datis);
        this.atis.data = {
          ...parsed,
          code: rec.code ?? parsed.code,
          text: rec.datis,
          time: rec.time ?? null,
          updatedAt: rec.updatedAt ?? null,
          fetchedAt: Date.now(),
        };
        this.atis.at = Date.now();
        this.atis.ok = true;
      } catch (e) {
        this.atis.ok = false;
        throw e;
      }
    })().finally(() => { this.atis.fetching = null; });
    return this.atis.fetching;
  }

  async fetchMetar(): Promise<void> {
    if (this.metar.fetching) return this.metar.fetching;
    this.metar.fetching = (async () => {
      try {
        const data = await this.fetchJson(
          `https://aviationweather.gov/api/data/metar?ids=${this.cfg.icao}&format=json`
        );
        const rec = Array.isArray(data) ? data[0] : null;
        if (!rec) throw new Error("METAR vacio");
        const vis = parseMetarVisibility(String(rec.rawOb ?? ""), rec.visib);
        this.metar.data = {
          raw: rec.rawOb ?? "",
          flightCategory: rec.fltCat ?? null,
          windDir: typeof rec.wdir === "number" ? rec.wdir : null,
          windKt: typeof rec.wspd === "number" ? rec.wspd : null,
          gustKt: typeof rec.wgst === "number" ? rec.wgst : null,
          visibility: vis.visibility,
          visibilityUnit: vis.unit,
          obsTime: typeof rec.obsTime === "number"
            ? new Date(rec.obsTime * 1000).toISOString()
            : typeof rec.reportTime === "string" ? rec.reportTime : null,
          tempC: typeof rec.temp === "number" ? rec.temp : null,
          altimeter: typeof rec.altim === "number" ? rec.altim : null,
          fetchedAt: Date.now(),
        };
        this.metar.at = Date.now();
        this.metar.ok = true;
      } catch (e) {
        this.metar.ok = false;
        throw e;
      }
    })().finally(() => { this.metar.fetching = null; });
    return this.metar.fetching;
  }

  // Fase 38: TAF del aeropuerto. AWC lo actualiza cada 10 min y el
  // poll va a ese ritmo. Sin TAF emitido (array vacio) el estado
  // queda en null con ok=true: es un dato honesto, no un error.
  async fetchTaf(): Promise<void> {
    if (this.taf.fetching) return this.taf.fetching;
    this.taf.fetching = (async () => {
      try {
        const data = await this.fetchJson(
          `https://aviationweather.gov/api/data/taf?ids=${this.cfg.icao}&format=json`
        );
        const rec = Array.isArray(data) ? data[0] : null;
        this.taf.data = rec ? normalizeTaf(rec, Date.now()) : null;
        this.taf.at = Date.now();
        this.taf.ok = true;
      } catch (e) {
        this.taf.ok = false;
        throw e;
      }
    })().finally(() => { this.taf.fetching = null; });
    return this.taf.fetching;
  }

  // Fase 38: PIREPs a menos de 100 millas del aeropuerto, ultimas
  // 2 h (el filtro fino de edad corre en normalizePirep). La forma
  // bbox del endpoint se cuelga en el gateway de AWC; id+distancia
  // es la que responde (verificado en vivo 2026-12-21).
  async fetchPireps(): Promise<void> {
    if (this.pireps.fetching) return this.pireps.fetching;
    this.pireps.fetching = (async () => {
      try {
        const data = await this.fetchJson(
          `https://aviationweather.gov/api/data/pirep?id=${this.cfg.icao}&distance=100&format=json`
        );
        const now = Date.now();
        this.pireps.data = (Array.isArray(data) ? data : [])
          .map((r: any) => normalizePirep(r, now))
          .filter((p: WxPirep | null): p is WxPirep => p !== null)
          .sort((a: WxPirep, b: WxPirep) => b.at - a.at)
          .slice(0, 200);
        this.pireps.at = Date.now();
        this.pireps.ok = true;
      } catch (e) {
        this.pireps.ok = false;
        throw e;
      }
    })().finally(() => { this.pireps.fetching = null; });
    return this.pireps.fetching;
  }

  // Fase 38: vientos en altura FD. El producto fue discontinuado
  // por la NWS (ver weather.ts): para EEUU el pedido vuelve 400 y
  // el estado queda "no-disponible"; fuera de EEUU (sin estaciones
  // FD) queda "sin-datos" sin gastar el pedido. Si el endpoint
  // volviera a responder texto, se parsea la tabla de la estacion
  // del aeropuerto (o la alterna BWI para la zona de Washington).
  async fetchWinds(): Promise<void> {
    if (this.winds.fetching) return this.winds.fetching;
    this.winds.fetching = (async () => {
      const done = (w: WxWinds) => {
        this.winds.data = w;
        this.winds.at = Date.now();
        this.winds.ok = true;
      };
      if (!this.cfg.icao.startsWith("K")) {
        done({ status: "sin-datos", station: null, levels: [], fetchedAt: Date.now() });
        return;
      }
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 15000);
        let text: string;
        try {
          const res = await fetch("https://aviationweather.gov/api/data/windtemp?region=bos&fcst=06", {
            signal: ctrl.signal,
            headers: { "User-Agent": "Aeropuertitos/0.1 (uso interno)" },
          });
          if (!res.ok) throw new HttpError(res.status, retryAfterSec((n) => res.headers.get(n)));
          text = await res.text();
        } finally {
          clearTimeout(t);
        }
        const stations = [this.cfg.icao.slice(1), "BWI"];
        for (const st of stations) {
          const levels = parseFdWinds(text, st);
          if (levels.length) {
            done({ status: "ok", station: st, levels, fetchedAt: Date.now() });
            return;
          }
        }
        done({ status: "sin-datos", station: null, levels: [], fetchedAt: Date.now() });
      } catch {
        done({ status: "no-disponible", station: null, levels: [], fetchedAt: Date.now() });
      }
    })().finally(() => { this.winds.fetching = null; });
    return this.winds.fetching;
  }

  async ensureFresh() {
    const jobs: Promise<void>[] = [];
    if (!this.adsb.at && this.shouldPollAdsb()) jobs.push(this.fetchAdsb().catch(() => {}));
    if (!this.atis.at) jobs.push(this.fetchAtis().catch(() => {}));
    if (!this.metar.at) jobs.push(this.fetchMetar().catch(() => {}));
    await Promise.all(jobs);
  }

  // Fase 38: el primer dato de clima lo espera solo /api/weather;
  // /api/live no paga los tiempos de AWC.
  async ensureWxFresh() {
    const jobs: Promise<void>[] = [];
    if (!this.taf.at) jobs.push(this.fetchTaf().catch(() => {}));
    if (!this.pireps.at) jobs.push(this.fetchPireps().catch(() => {}));
    if (!this.winds.at) jobs.push(this.fetchWinds().catch(() => {}));
    await Promise.all(jobs);
  }
}
