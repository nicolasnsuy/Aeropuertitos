import { AirportConfig } from "../config/airports.js";
import { parseAtis, ParsedAtis } from "./atis.js";
import { ADSBLOL_KEY, adsbGate, adsbLolBudget, GATE_SKIP_MS, HttpError, isThrottle, retryAfterSec } from "./hostGate.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// adsb.lol como respaldo: como mucho un pedido cada 30 s (Fase 30), asi
// el cupo diario rinde horas y no minutos. La reproduccion con retraso
// interpola entre fixes, asi que 30 s se siguen viendo fluidos.
export const ADSBLOL_MIN_MS = 30_000;
let lastLolAt = 0;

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
export function isAircraftTarget(a: {
  lat?: unknown;
  lon?: unknown;
  category?: unknown;
  t?: unknown;
  seen?: unknown;
}): boolean {
  if (typeof a?.lat !== "number" || typeof a?.lon !== "number") return false;
  if (!Number.isFinite(a.lat) || !Number.isFinite(a.lon)) return false;
  const cat = typeof a.category === "string" ? a.category.trim().toUpperCase() : "";
  if (cat.startsWith("C") || cat.startsWith("B")) return false;
  const typ = typeof a.t === "string" ? a.t.trim().toUpperCase() : "";
  if (typ && NON_AIRCRAFT_TYPES.has(typ)) return false;
  if (typeof a.seen === "number" && a.seen > ADSB_MAX_SEEN_SEC) return false;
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
  atis: FeedState<AtisState> = { data: null, at: 0, ok: false, fetching: null };
  metar: FeedState<MetarState> = { data: null, at: 0, ok: false, fetching: null };
  private timers: NodeJS.Timeout[] = [];

  // Aviso tras cada poll ADS-B exitoso (nunca tras uno fallido).
  onAdsb: ((aircraft: LiveAircraft[]) => void) | null = null;

  // Fase 29: el ADS-B se pide solo mientras este aeropuerto es el
  // elegido (ver index.ts); los demas quedan quietos.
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
      return await res.json();
    } finally {
      clearTimeout(t);
    }
  }

  async fetchAdsb(): Promise<void> {
    if (this.adsb.fetching) return this.adsb.fetching;
    this.adsb.fetching = (async () => {
      const { lat, lon, adsbRadiusNm } = this.cfg;
      const urls = [
        `https://opendata.adsb.fi/api/v3/lat/${lat}/lon/${lon}/dist/${adsbRadiusNm}`,
        `https://api.adsb.lol/v2/point/${lat}/${lon}/${adsbRadiusNm}`,
      ];
      let lastErr: unknown = null;
      for (const url of urls) {
        const host = new URL(url).host;
        // Compuerta compartida: un pedido por segundo por host entre todos
        // los aeropuertos, y si el host nos freno, se prueba el otro.
        if (adsbGate.waitMs(host) > GATE_SKIP_MS) continue;
        // adsb.lol: solo dentro del presupuesto diario (respaldo).
        const lol = host === "api.adsb.lol";
        if (lol && Date.now() - lastLolAt < ADSBLOL_MIN_MS) continue;
        if (lol && !adsbLolBudget.take()) continue;
        if (lol) lastLolAt = Date.now();
        try {
          await sleep(adsbGate.reserve(host));
          const data = await this.fetchJson(url, 10000, lol && ADSBLOL_KEY ? { "x-api-key": ADSBLOL_KEY } : {});
          adsbGate.ok(host);
          const ac = Array.isArray(data?.ac) ? data.ac : [];
          this.adsb.data = ac
            .filter((a: any) => isAircraftTarget(a))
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
          this.adsb.at = Date.now();
          this.adsb.ok = true;
          try { this.onAdsb?.(this.adsb.data!); } catch { /* el aviso no tumba el poll */ }
          return;
        } catch (e) {
          if (e instanceof HttpError && isThrottle(e.status)) {
            const wait = adsbGate.penalize(host, e.retryAfterSec);
            console.warn(`ADS-B ${host} respondio ${e.status}: se espera ${Math.round(wait / 1000)} s`);
          }
          lastErr = e;
        }
      }
      this.adsb.ok = false;
      if (lastErr) throw lastErr;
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
        this.metar.data = {
          raw: rec.rawOb ?? "",
          flightCategory: rec.fltCat ?? null,
          windDir: typeof rec.wdir === "number" ? rec.wdir : null,
          windKt: typeof rec.wspd === "number" ? rec.wspd : null,
          gustKt: typeof rec.wgst === "number" ? rec.wgst : null,
          visibility: rec.visib != null ? String(rec.visib) : null,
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

  async ensureFresh() {
    const jobs: Promise<void>[] = [];
    if (!this.adsb.at && this.shouldPollAdsb()) jobs.push(this.fetchAdsb().catch(() => {}));
    if (!this.atis.at) jobs.push(this.fetchAtis().catch(() => {}));
    if (!this.metar.at) jobs.push(this.fetchMetar().catch(() => {}));
    await Promise.all(jobs);
  }
}
