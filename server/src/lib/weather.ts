// Fase 38: pack de clima de la Aviation Weather Center (NOAA,
// aviationweather.gov/api/data). Gratis y sin clave; el limite
// publicado es 100 pedidos/minuto con guia de no mas de 1 pedido por
// minuto y endpoint, y AWC pide un User-Agent que identifique a la
// app (el mismo de pollers.ts). Todo pasa por el server con cache en
// memoria, como el METAR: el cliente nunca le pega a AWC directo.
//
// Productos:
// - TAF por aeropuerto (pollers.ts, cada 10 min: AWC lo actualiza
//   cada 10 min). Viene decodificado en `fcsts`; no se parsea texto.
// - SIGMET (airsigmet + isigmet) y G-AIRMET: UN solo poller global
//   compartido (SigmetPoller, cada 5 min), normalizado a un mismo
//   poligono y filtrado por aeropuerto al servir. Cobertura honesta:
//   SIGMET mundial, G-AIRMET solo EEUU continental.
// - PIREP por aeropuerto (pollers.ts, cada 5 min, ultimas 2 h).
//   Cobertura fuerte en EEUU; vacio es un estado normal en el resto.
// - Vientos en altura (windtemp): el producto FD fue DISCONTINUADO
//   por la NWS al retirarse el modelo NAM (aviso SCN26-47; verificado
//   en vivo el 2026-12-21: el endpoint responde 400 con ese texto).
//   El poller lo intenta igual cada hora y el estado queda en
//   "no-disponible" para que la UI lo diga tal cual; si un producto
//   sucesor volviera a responder texto FD en el mismo endpoint, el
//   parser de abajo lo levanta sin tocar nada mas. Fuera de EEUU el
//   FD nunca tuvo estaciones: estado "sin-datos" sin gastar pedidos.
import type { AirportConfig } from "../config/airports.js";
import { HttpError, isThrottle, retryAfterSec } from "./hostGate.js";

export const WX_USER_AGENT = "Aeropuertitos/0.1 (uso interno)";

// ---------- Tipos normalizados (lo que sirve /api/weather) ----------

export type HazardKind = "convective" | "turbulence" | "icing" | "ifr" | "other";

export interface WxTafPeriod {
  from: number; // epoch ms
  to: number;
  change: string | null; // FM | TEMPO | BECMG | null (periodo base)
  prob: number | null;
  windDir: number | null;
  windKt: number | null;
  gustKt: number | null;
  visib: string | null; // tal como lo normaliza AWC ("6+", "1/2", "10")
  wx: string | null; // wxString crudo ("-SHRA", "+TSRA", "BR")
  clouds: { cover: string; baseFt: number | null; type: string | null }[];
}

export interface WxTaf {
  raw: string;
  issueTime: string | null;
  validFrom: number;
  validTo: number;
  periods: WxTafPeriod[];
  fetchedAt: number;
}

export interface WxSigmet {
  id: string;
  source: "sigmet" | "isigmet" | "gairmet";
  kind: HazardKind;
  hazard: string; // codigo crudo de AWC (TURB, TS, MT_OBSC, TURB-HI...)
  label: string; // serie o producto (WHISKEY 26, SIERRA, FIR...)
  baseFt: number | null;
  topFt: number | null;
  from: number; // epoch ms
  to: number;
  coords: [number, number][]; // [lon, lat]
  raw: string;
}

export interface WxPirep {
  lat: number;
  lon: number;
  at: number; // epoch ms de la observacion
  acType: string | null;
  fltLvlFt: number | null;
  tbInt: string | null;
  tbType: string | null;
  icgInt: string | null;
  icgType: string | null;
  tempC: number | null;
  windDir: number | null;
  windKt: number | null;
  raw: string;
}

export interface WxWindsLevel {
  ft: number;
  dir: number | null; // grados; null = liviano y variable
  kt: number | null;
  tempC: number | null;
}

export interface WxWinds {
  // ok: hay tabla parseada. sin-datos: el producto no cubre la zona
  // (sin estacion FD usable). no-disponible: el endpoint no responde
  // el producto (hoy: discontinuado por la NWS).
  status: "ok" | "sin-datos" | "no-disponible";
  station: string | null;
  levels: WxWindsLevel[];
  fetchedAt: number;
}

// ---------- Helpers de normalizacion ----------

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;
const str = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v.trim() : null;
const epochMs = (sec: unknown): number | null => {
  const n = num(sec);
  return n != null ? n * 1000 : null;
};

function coordsOf(rec: any): [number, number][] {
  const out: [number, number][] = [];
  for (const c of Array.isArray(rec?.coords) ? rec.coords : []) {
    const lat = typeof c?.lat === "string" ? Number(c.lat) : num(c?.lat);
    const lon = typeof c?.lon === "string" ? Number(c.lon) : num(c?.lon);
    if (lat != null && lon != null) out.push([lon, lat]);
  }
  return out;
}

// Clasificacion de peligro para el color del poligono. Los codigos
// crudos quedan en `hazard`; esto solo decide la familia visual.
export function hazardKind(source: WxSigmet["source"], hazard: string): HazardKind {
  const h = hazard.toUpperCase();
  if (h === "CONVECTIVE" || h === "TS") return "convective";
  if (h === "TURB" || h === "TURB-HI" || h === "TURB-LO" || h === "MTW" || h === "LLWS")
    return "turbulence";
  if (h === "ICE" || h === "FZLVL" || h === "M_FZLVL") return "icing";
  if (h === "IFR" || h === "MT_OBSC") return "ifr";
  void source;
  return "other";
}

// ---------- TAF ----------

export function normalizeTaf(rec: any, fetchedAt: number): WxTaf | null {
  if (!rec || typeof rec.rawTAF !== "string" || !rec.rawTAF.trim()) return null;
  const validFrom = epochMs(rec.validTimeFrom);
  const validTo = epochMs(rec.validTimeTo);
  if (validFrom == null || validTo == null) return null;
  const periods: WxTafPeriod[] = [];
  for (const f of Array.isArray(rec.fcsts) ? rec.fcsts : []) {
    const from = epochMs(f?.timeFrom);
    const to = epochMs(f?.timeTo);
    if (from == null || to == null) continue;
    periods.push({
      from,
      to,
      change: str(f.fcstChange),
      prob: num(f.probability),
      windDir: num(f.wdir),
      windKt: num(f.wspd),
      gustKt: num(f.wgst),
      visib: str(f.visib),
      wx: str(f.wxString),
      clouds: (Array.isArray(f.clouds) ? f.clouds : []).map((c: any) => ({
        cover: str(c?.cover) ?? "",
        baseFt: num(c?.base),
        type: str(c?.type),
      })),
    });
  }
  return {
    raw: rec.rawTAF,
    issueTime: str(rec.issueTime),
    validFrom,
    validTo,
    periods,
    fetchedAt,
  };
}

// ---------- SIGMET / G-AIRMET ----------

export function normalizeAirSigmet(rec: any): WxSigmet | null {
  const coords = coordsOf(rec);
  const from = epochMs(rec?.validTimeFrom);
  const to = epochMs(rec?.validTimeTo);
  const hazard = str(rec?.hazard);
  if (coords.length < 3 || from == null || to == null || !hazard) return null;
  const type = str(rec?.airSigmetType);
  const source: WxSigmet["source"] = "sigmet";
  const baseFt = num(rec.altitudeLow1) ?? num(rec.altitudeLow2);
  const topFt = num(rec.altitudeHi1) ?? num(rec.altitudeHi2);
  const series = str(rec.seriesId) ?? str(rec.icaoId) ?? "";
  const label = type && type !== "SIGMET" ? `${type} ${series}`.trim() : series;
  return {
    id: `${source}:${label}:${hazard}:${from}:${coords[0][0]},${coords[0][1]}`,
    source,
    kind: hazardKind(source, hazard),
    hazard,
    label,
    baseFt,
    topFt,
    from,
    to,
    coords,
    raw: str(rec.rawAirSigmet) ?? "",
  };
}

export function normalizeIsigmet(rec: any): WxSigmet | null {
  const coords = coordsOf(rec);
  const from = epochMs(rec?.validTimeFrom);
  const to = epochMs(rec?.validTimeTo);
  const hazard = str(rec?.hazard);
  if (coords.length < 3 || from == null || to == null || !hazard) return null;
  if (str(rec?.geom) && str(rec?.geom) !== "AREA") return null;
  const label = str(rec?.seriesId) ?? str(rec?.firName) ?? str(rec?.icaoId) ?? "";
  return {
    id: `isigmet:${label}:${hazard}:${from}:${coords[0][0]},${coords[0][1]}`,
    source: "isigmet",
    kind: hazardKind("isigmet", hazard),
    hazard,
    label,
    baseFt: num(rec.base),
    topFt: num(rec.top),
    from,
    to,
    coords,
    raw: str(rec.rawSigmet) ?? "",
  };
}

// G-AIRMET: base/top vienen como strings en centenares de pies
// ("150" = 15.000 ft) y cada registro es una foto (snapshot) con su
// validTime: se normaliza todo y pickCurrentGairmets elige la foto
// vigente (la de validTime mas cercano a ahora).
export function normalizeGairmet(rec: any): WxSigmet | null {
  const coords = coordsOf(rec);
  const hazard = str(rec?.hazard);
  const validMs = typeof rec?.validTime === "string" ? Date.parse(rec.validTime) : NaN;
  if (coords.length < 3 || !hazard || !Number.isFinite(validMs)) return null;
  const hft = (v: unknown): number | null => {
    const n = typeof v === "string" ? Number(v) : num(v);
    return n != null && Number.isFinite(n) ? n * 100 : null;
  };
  const product = str(rec?.product) ?? "";
  // La foto vale por 3 h centradas en su validTime.
  return {
    id: `gairmet:${product}:${hazard}:${validMs}:${coords[0][0]},${coords[0][1]}`,
    source: "gairmet",
    kind: hazardKind("gairmet", hazard),
    hazard,
    label: product,
    baseFt: hft(rec.base),
    topFt: hft(rec.top),
    from: validMs - 90 * 60_000,
    to: validMs + 90 * 60_000,
    coords,
    raw: str(rec?.due_to) ?? "",
  };
}

export function pickCurrentGairmets(recs: any[], nowMs: number): WxSigmet[] {
  const byValid = new Map<number, WxSigmet[]>();
  for (const r of Array.isArray(recs) ? recs : []) {
    const n = normalizeGairmet(r);
    if (!n) continue;
    const key = Math.round((n.from + n.to) / 2);
    const list = byValid.get(key) ?? [];
    list.push(n);
    byValid.set(key, list);
  }
  let best: number | null = null;
  for (const k of byValid.keys()) {
    if (best == null || Math.abs(k - nowMs) < Math.abs(best - nowMs)) best = k;
  }
  return best == null ? [] : byValid.get(best)!;
}

// ---------- Filtro por area de la escena ----------

export interface Bbox {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

// Caja de busqueda de un aeropuerto: su radio ADS-B con margen, la
// misma idea que el radio de escucha (la escena regional pide los
// dos aeropuertos y el cliente fusiona sin repetir id).
export function airportBbox(cfg: AirportConfig, marginFactor = 1.6): Bbox {
  const dLat = (cfg.adsbRadiusNm / 60) * marginFactor;
  const cosLat = Math.max(0.2, Math.cos((cfg.lat * Math.PI) / 180));
  const dLon = dLat / cosLat;
  return {
    minLat: Math.max(-90, cfg.lat - dLat),
    maxLat: Math.min(90, cfg.lat + dLat),
    minLon: cfg.lon - dLon,
    maxLon: cfg.lon + dLon,
  };
}

export function pointInPolygon(lon: number, lat: number, coords: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = coords.length - 1; i < coords.length; j = i++) {
    const [xi, yi] = coords[i];
    const [xj, yj] = coords[j];
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

// Un poligono toca la caja si algun vertice cae dentro o si el
// poligono envuelve un vertice o el centro de la caja.
export function sigmetIntersects(s: WxSigmet, b: Bbox): boolean {
  for (const [lon, lat] of s.coords) {
    if (lon >= b.minLon && lon <= b.maxLon && lat >= b.minLat && lat <= b.maxLat) return true;
  }
  const corners: [number, number][] = [
    [b.minLon, b.minLat],
    [b.maxLon, b.minLat],
    [b.maxLon, b.maxLat],
    [b.minLon, b.maxLat],
    [(b.minLon + b.maxLon) / 2, (b.minLat + b.maxLat) / 2],
  ];
  return corners.some(([lon, lat]) => pointInPolygon(lon, lat, s.coords));
}

export function filterSigmets(list: WxSigmet[], b: Bbox): WxSigmet[] {
  return list.filter((s) => sigmetIntersects(s, b));
}

// ---------- PIREP ----------

export const PIREP_MAX_AGE_MS = 2 * 3600_000;

export function normalizePirep(rec: any, nowMs: number): WxPirep | null {
  const lat = num(rec?.lat);
  const lon = num(rec?.lon);
  const at = epochMs(rec?.obsTime);
  if (lat == null || lon == null || at == null) return null;
  if (nowMs - at > PIREP_MAX_AGE_MS || at - nowMs > 10 * 60_000) return null;
  const fltLvl = num(rec.fltLvl);
  return {
    lat,
    lon,
    at,
    acType: str(rec.acType),
    fltLvlFt: fltLvl != null ? fltLvl * 100 : null,
    tbInt: str(rec.tbInt1),
    tbType: str(rec.tbType1),
    icgInt: str(rec.icgInt1),
    icgType: str(rec.icgType1),
    tempC: num(rec.temp),
    windDir: num(rec.wdir),
    windKt: num(rec.wspd),
    raw: str(rec.rawOb) ?? "",
  };
}

// ---------- Vientos en altura (FD / windtemp) ----------

// Formato clasico FD: encabezado "FT 3000 6000 ..." y una linea por
// estacion con grupos DDFF[±TT]. Velocidades >= 100 kt se codifican
// sumando 50 a la direccion y restando 100 a la velocidad. 9900 =
// liviano y variable. Sobre FL300 la temperatura es siempre negativa
// y el signo se omite.
export function parseFdWinds(text: string, station: string): WxWindsLevel[] {
  const lines = text.split(/\r?\n/);
  let levels: number[] | null = null;
  for (const line of lines) {
    const t = line.trim();
    if (/^FT\b/.test(t)) {
      levels = t
        .slice(2)
        .trim()
        .split(/\s+/)
        .map((x) => Number(x))
        .filter((n) => Number.isFinite(n) && n > 0);
      continue;
    }
    if (!levels) continue;
    const parts = t.split(/\s+/);
    if (parts[0] !== station) continue;
    const out: WxWindsLevel[] = [];
    parts.slice(1).forEach((tok, i) => {
      const ft = levels![i];
      if (ft == null) return;
      const m = /^(\d{2})(\d{2})([+-]\d{2}|\d{2})?$/.exec(tok);
      if (!m) return;
      let dir10 = Number(m[1]);
      let kt = Number(m[2]);
      if (dir10 === 99 && kt === 0) {
        out.push({ ft, dir: null, kt: 0, tempC: null });
        return;
      }
      // Codificacion de viento >= 100 kt: la direccion cruda supera
      // 36 (360 grados), imposible sin codificar: direccion -50 y
      // velocidad +100.
      if (dir10 > 36) {
        dir10 -= 50;
        kt += 100;
      }
      let tempC: number | null = null;
      if (m[3] != null) {
        tempC = Number(m[3]);
        if (!/[+-]/.test(m[3]) && ft >= 30000) tempC = -tempC;
      }
      out.push({ ft, dir: dir10 * 10, kt, tempC });
    });
    return out;
  }
  return [];
}

// ---------- Poller global de SIGMET ----------

export interface SigmetState {
  data: WxSigmet[] | null;
  at: number;
  ok: boolean;
  fetching: Promise<void> | null;
}

const AWC = "https://aviationweather.gov/api/data";

// UN solo poller para los tres productos de avisos: los poligonos
// son globales y cada aeropuerto filtra su caja al servir. Cadencia
// 5 min (la fuente actualiza ~1 vez por minuto; la guia de AWC es
// no mas de 1 pedido/min por endpoint y estamos 5x abajo).
export class SigmetPoller {
  state: SigmetState = { data: null, at: 0, ok: false, fetching: null };
  private slices = new Map<string, WxSigmet[]>();
  private timer: NodeJS.Timeout | null = null;

  start(intervalMs = 300_000) {
    const run = () => {
      this.fetchSigmets().catch(() => {});
    };
    run();
    this.timer = setInterval(run, intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private async fetchJson(url: string, timeoutMs = 15000): Promise<any> {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        signal: ctrl.signal,
        headers: { "User-Agent": WX_USER_AGENT },
      });
      if (!res.ok) {
        const ra = retryAfterSec((n) => res.headers.get(n));
        throw new HttpError(res.status, ra);
      }
      // AWC responde 204 cuando el producto no tiene datos: exito
      // con cero resultados (el llamador recibe null).
      if (res.status === 204) return null;
      return await res.json();
    } finally {
      clearTimeout(t);
    }
  }

  // Aislamiento de fallos: cada producto se pide por separado y un
  // fallo deja el ultimo dato bueno de ese producto (o su ausencia)
  // sin tumbar a los otros dos ni al resto de la app.
  async fetchSigmets(): Promise<void> {
    if (this.state.fetching) return this.state.fetching;
    this.state.fetching = (async () => {
      // Por ENDPOINT: el que responde reemplaza su tajada; el que
      // falla conserva la anterior. Nunca se mezclan dos ciclos.
      const slices = new Map<string, WxSigmet[]>(this.slices);
      let anyOk = false;
      const jobs: [string, string, (d: any) => WxSigmet[]][] = [
        [
          "airsigmet",
          `${AWC}/airsigmet?format=json`,
          (d) =>
            (Array.isArray(d) ? d : [])
              .map((r: any) => normalizeAirSigmet(r))
              .filter((s: WxSigmet | null): s is WxSigmet => s !== null),
        ],
        [
          "isigmet",
          `${AWC}/isigmet?format=json`,
          (d) =>
            (Array.isArray(d) ? d : [])
              .map((r: any) => normalizeIsigmet(r))
              .filter((s: WxSigmet | null): s is WxSigmet => s !== null),
        ],
        ["gairmet", `${AWC}/gairmet?format=json`, (d) => pickCurrentGairmets(d, Date.now())],
      ];
      for (const [key, url, parse] of jobs) {
        try {
          const data = await this.fetchJson(url);
          const seen = new Set<string>();
          slices.set(
            key,
            parse(data).filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)))
          );
          anyOk = true;
        } catch (e) {
          if (e instanceof HttpError && isThrottle(e.status)) {
            console.warn(`AWC ${key} respondio ${e.status}: se conserva el dato anterior`);
          }
        }
      }
      this.slices = slices;
      const merged: WxSigmet[] = [];
      const seenIds = new Set<string>();
      for (const list of slices.values()) {
        for (const s of list) {
          if (seenIds.has(s.id)) continue;
          seenIds.add(s.id);
          merged.push(s);
        }
      }
      this.state.data = merged;
      if (anyOk) {
        this.state.at = Date.now();
        this.state.ok = true;
      } else {
        this.state.ok = false;
      }
    })().finally(() => {
      this.state.fetching = null;
    });
    return this.state.fetching;
  }
}
