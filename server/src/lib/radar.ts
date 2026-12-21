// Fase 43: radar meteorologico NEXRAD via el WMS de la Iowa
// Environmental Mesonet (IEM, Iowa State University). Gratis y sin
// clave; atribucion IEM / NOAA NEXRAD en los creditos de la app.
//
// Servicio verificado contra la documentacion publica de IEM
// (2026-12-21): WMS 1.1.1 en
//   https://mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q.cgi
// capa "nexrad-n0q" (mosaico nacional de reflectividad base N0Q,
// actualizado ~cada 5 min), con EPSG:4326 entre sus CRS publicados
// (900913, 4326, 102100, 3857). Se pide EPSG:4326 porque la imagen
// devuelta mapea lineal en lon/lat y las esquinas del plano en la
// escena salen de la misma caja por la proyeccion propia
// (lib/projection.ts): la alineacion no depende de un reproyectado
// web-mercator.
//
// Diseno: la escena WebGL es un mundo three.js en metros locales,
// no un mapa de tiles mercator, y desde la Fase 39 el mundo se
// recorta al marco de la escena (extension con detalle + 1,5 km).
// Por eso el radar es UNA imagen georreferenciada por escena que
// cubre la caja lat/lon de ese marco, pedida por este proxy y
// cacheada 5 min en memoria: el cliente nunca le pega a IEM
// directo. NEXRAD cubre EEUU continental: para SKBO/SUMU el
// endpoint responde el estado no-disponible sin gastar pedidos.
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import type { AirportConfig } from "../config/airports.js";
import { project, unproject } from "./projection.js";
import { WX_USER_AGENT } from "./weather.js";

export const RADAR_WMS_BASE = "https://mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q.cgi";
export const RADAR_LAYER = "nexrad-n0q";
export const RADAR_TTL_MS = 300_000; // el mosaico N0Q sale ~cada 5 min
export const RADAR_MAX_PX = 1024; // lado largo maximo de la imagen pedida

// Los aeropuertos con cobertura NEXRAD util. La Regional tambien
// aplica (su marco abarca IAD y DCA, ambos en EEUU).
const RADAR_ICAOS = new Set(["KIAD", "KDCA"]);
export const RADAR_REGIONAL_KEY = "REGIONAL";

export function radarApplies(icao: string): boolean {
  return RADAR_ICAOS.has(icao.toUpperCase());
}

export interface RadarBbox {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

export interface RadarFrameDef {
  key: string;
  bbox: RadarBbox;
  width: number; // px pedidos al WMS
  height: number;
}

export interface RadarImage {
  bytes: Buffer;
  contentType: string;
  at: number; // epoch ms en que ESTA imagen se trajo de IEM
  bbox: RadarBbox;
}

// ---------- Marco de la escena (misma cuenta que web, Fase 39) ----------
// La extension con detalle sale de la geometria con los mismos
// kinds y pad que gl/groundTexture.ts (GROUND_EXTENT_KINDS y
// GROUND_EXTENT_PAD_M con tinta = 260) y el marco le suma el margen
// SCENE_FRAME_MARGIN_M (1500). El cliente no necesita que esta
// cuenta sea identica a la suya: el plano se coloca desde la caja
// que el server devuelve en el header X-Radar-Bbox, proyectada con
// la proyeccion de la escena, asi que la alineacion se sostiene
// aunque los marcos difieran en metros.
export const RADAR_EXTENT_KINDS = new Set([
  "runway",
  "taxiway",
  "apron",
  "terminal",
  "parking_position",
  "hangar",
]);
export const RADAR_EXTENT_PAD_M = 260;
export const RADAR_FRAME_MARGIN_M = 1500;

export interface LocalRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function geometryExtent(
  features: { kind: string; path: [number, number][] }[],
  padM: number = RADAR_EXTENT_PAD_M
): LocalRect | null {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const f of features) {
    if (!RADAR_EXTENT_KINDS.has(f.kind)) continue;
    for (const [x, y] of f.path) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX: minX - padM, maxX: maxX + padM, minY: minY - padM, maxY: maxY + padM };
}

export function frameRect(extent: LocalRect, marginM: number = RADAR_FRAME_MARGIN_M): LocalRect {
  return {
    minX: extent.minX - marginM,
    maxX: extent.maxX + marginM,
    minY: extent.minY - marginM,
    maxY: extent.maxY + marginM,
  };
}

// Caja lat/lon de un rectangulo local: la proyeccion es separable
// (x depende solo de lon, y solo de lat), asi que las esquinas SW y
// NE del rectangulo dan la caja exacta.
export function frameBbox(frame: LocalRect, originLat: number, originLon: number): RadarBbox {
  const [minLat, minLon] = unproject(frame.minX, frame.minY, originLat, originLon);
  const [maxLat, maxLon] = unproject(frame.maxX, frame.maxY, originLat, originLon);
  return { minLon, minLat, maxLon, maxLat };
}

// Lleva un rectangulo local expresado en el marco de `from` al
// marco de `to` pasando por lat/lon (esquinas SW y NE; la
// separabilidad de la proyeccion hace que alcance).
export function rectInOtherFrame(rect: LocalRect, from: AirportConfig, to: AirportConfig): LocalRect {
  const [latA, lonA] = unproject(rect.minX, rect.minY, from.lat, from.lon);
  const [latB, lonB] = unproject(rect.maxX, rect.maxY, from.lat, from.lon);
  const [x1, y1] = project(latA, lonA, to.lat, to.lon);
  const [x2, y2] = project(latB, lonB, to.lat, to.lon);
  return {
    minX: Math.min(x1, x2),
    maxX: Math.max(x1, x2),
    minY: Math.min(y1, y2),
    maxY: Math.max(y1, y2),
  };
}

export function unionRects(rects: LocalRect[]): LocalRect | null {
  let out: LocalRect | null = null;
  for (const r of rects) {
    if (!out) {
      out = { ...r };
    } else {
      out.minX = Math.min(out.minX, r.minX);
      out.maxX = Math.max(out.maxX, r.maxX);
      out.minY = Math.min(out.minY, r.minY);
      out.maxY = Math.max(out.maxY, r.maxY);
    }
  }
  return out;
}

// Tamano de imagen para un marco en metros: el lado largo se capa
// a RADAR_MAX_PX y el otro sigue la proporcion (minimo 64 px para
// que el WMS no rechace tamanos degenerados).
export function radarImageSize(frame: LocalRect, maxPx: number = RADAR_MAX_PX): { width: number; height: number } {
  const w = Math.max(1, frame.maxX - frame.minX);
  const h = Math.max(1, frame.maxY - frame.minY);
  const scale = maxPx / Math.max(w, h);
  return {
    width: Math.max(64, Math.round(w * scale)),
    height: Math.max(64, Math.round(h * scale)),
  };
}

const fmt = (n: number) => n.toFixed(6);

// URL GetMap WMS 1.1.1 con SRS=EPSG:4326: el BBOX va en orden
// lon,lat (eje x = longitud en 1.1.1 con SRS geografico).
export function radarWmsUrl(bbox: RadarBbox, width: number, height: number): string {
  const q = new URLSearchParams({
    SERVICE: "WMS",
    VERSION: "1.1.1",
    REQUEST: "GetMap",
    LAYERS: RADAR_LAYER,
    STYLES: "",
    SRS: "EPSG:4326",
    BBOX: `${fmt(bbox.minLon)},${fmt(bbox.minLat)},${fmt(bbox.maxLon)},${fmt(bbox.maxLat)}`,
    WIDTH: String(width),
    HEIGHT: String(height),
    FORMAT: "image/png",
    TRANSPARENT: "TRUE",
  });
  return `${RADAR_WMS_BASE}?${q.toString()}`;
}

// ---------- Marcos por escena (desde los archivos de geometria) ----------

async function loadFrame(
  geometryDir: string,
  cfg: AirportConfig
): Promise<LocalRect | null> {
  const file = path.join(geometryDir, `${cfg.icao}.json`);
  if (!existsSync(file)) return null;
  const geo = JSON.parse(await readFile(file, "utf8")) as {
    features: { kind: string; path: [number, number][] }[];
  };
  const ext = geometryExtent(geo.features ?? []);
  return ext ? frameRect(ext) : null;
}

// Mapa clave de escena -> definicion de imagen. Claves: los ICAO
// con cobertura y "REGIONAL" (union de los marcos de IAD y DCA
// expresada en el marco de IAD, el mismo marco comun que usa el
// cliente para la escena regional). Sin geometria no hay entrada:
// el endpoint responde no-disponible.
export async function loadRadarFrames(
  geometryDir: string,
  airports: AirportConfig[]
): Promise<Map<string, RadarFrameDef>> {
  const out = new Map<string, RadarFrameDef>();
  const frames = new Map<string, LocalRect>();
  for (const cfg of airports) {
    const frame = await loadFrame(geometryDir, cfg).catch(() => null);
    if (frame) frames.set(cfg.icao, frame);
  }
  for (const cfg of airports) {
    if (!radarApplies(cfg.icao)) continue;
    const frame = frames.get(cfg.icao);
    if (!frame) continue;
    const { width, height } = radarImageSize(frame);
    out.set(cfg.icao, { key: cfg.icao, bbox: frameBbox(frame, cfg.lat, cfg.lon), width, height });
  }
  const iad = airports.find((a) => a.icao === "KIAD");
  const dca = airports.find((a) => a.icao === "KDCA");
  if (iad && dca && frames.has("KIAD") && frames.has("KDCA")) {
    const union = unionRects([
      frames.get("KIAD")!,
      rectInOtherFrame(frames.get("KDCA")!, dca, iad),
    ]);
    if (union) {
      const { width, height } = radarImageSize(union);
      out.set(RADAR_REGIONAL_KEY, {
        key: RADAR_REGIONAL_KEY,
        bbox: frameBbox(union, iad.lat, iad.lon),
        width,
        height,
      });
    }
  }
  return out;
}

// ---------- Servicio con cache en memoria ----------

export type RadarFetch = (url: string) => Promise<{ bytes: Buffer; contentType: string }>;

const defaultFetch: RadarFetch = async (url) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 30_000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      headers: { "User-Agent": WX_USER_AGENT },
    });
    if (!res.ok) throw new Error(`IEM respondio ${res.status}`);
    const contentType = res.headers.get("content-type") ?? "";
    if (!contentType.startsWith("image/")) {
      // Un WMS que falla puede responder 200 con XML de excepcion:
      // eso no es una imagen y no se sirve como tal.
      throw new Error(`IEM respondio ${contentType || "sin content-type"}`);
    }
    return { bytes: Buffer.from(await res.arrayBuffer()), contentType };
  } finally {
    clearTimeout(t);
  }
};

interface CacheEntry {
  img: RadarImage | null;
  fetchedAt: number; // ultimo intento (exito o fallo)
  fetching: Promise<RadarImage | null> | null;
}

// Cache por escena con TTL de 5 min. Un refresco fallido conserva
// la ultima imagen buena con SU hora (el header X-Radar-Time dice
// la verdad sobre la antiguedad); sin imagen previa, el fallo se
// devuelve como null y el proximo intento espera a que venza el
// TTL del intento para no martillar a IEM.
export class RadarService {
  private cache = new Map<string, CacheEntry>();

  constructor(
    private fetchFn: RadarFetch = defaultFetch,
    private nowFn: () => number = Date.now,
    private ttlMs: number = RADAR_TTL_MS
  ) {}

  async getImage(def: RadarFrameDef): Promise<RadarImage | null> {
    const now = this.nowFn();
    let entry = this.cache.get(def.key);
    if (!entry) {
      entry = { img: null, fetchedAt: 0, fetching: null };
      this.cache.set(def.key, entry);
    }
    if (entry.fetching) return entry.fetching;
    if (entry.img && now - entry.img.at < this.ttlMs) return entry.img;
    if (!entry.img && entry.fetchedAt && now - entry.fetchedAt < this.ttlMs) return null;
    entry.fetching = (async () => {
      try {
        const { bytes, contentType } = await this.fetchFn(radarWmsUrl(def.bbox, def.width, def.height));
        const img: RadarImage = { bytes, contentType, at: this.nowFn(), bbox: def.bbox };
        entry!.img = img;
        entry!.fetchedAt = img.at;
        return img;
      } catch {
        entry!.fetchedAt = this.nowFn();
        return entry!.img; // la ultima buena, o null si nunca hubo
      } finally {
        entry!.fetching = null;
      }
    })();
    return entry.fetching;
  }
}
