// Fase 43: radar meteorologico NEXRAD (IEM) como una imagen
// georreferenciada por escena. Helpers puros: alcance (solo EEUU),
// parseo de la caja que devuelve el proxy en X-Radar-Bbox y la
// cuenta de alineacion (las esquinas de la caja, proyectadas con
// la proyeccion de la escena, son las esquinas del plano).
import { projectLatLon } from "./view";

// Opacidad fija de la capa: el mosaico se lee sin tapar el campo.
// No hay control de opacidad en la UI (la Fase 43 lo dejo fijo y
// documentado antes que sumar un control que nadie pidio).
export const RADAR_OPACITY = 0.55;

// Cadencia de relectura del cliente mientras la capa esta
// encendida: la del mosaico (~5 min), la misma del TTL del proxy.
export const RADAR_REFRESH_MS = 300_000;

const RADAR_ICAOS = new Set(["KIAD", "KDCA"]);

export function radarAppliesToAirport(icao: string): boolean {
  return RADAR_ICAOS.has(icao.toUpperCase());
}

// La escena regional tambien aplica: su marco abarca IAD y DCA.
export function radarAppliesToScene(scene: string): boolean {
  return scene === "REGIONAL" || radarAppliesToAirport(scene);
}

export interface RadarBbox {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

// X-Radar-Bbox viaja "minLon,minLat,maxLon,maxLat" (grados).
export function parseRadarBbox(header: string | null | undefined): RadarBbox | null {
  if (!header) return null;
  const parts = header.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
  const [minLon, minLat, maxLon, maxLat] = parts;
  if (!(maxLon > minLon) || !(maxLat > minLat)) return null;
  return { minLon, minLat, maxLon, maxLat };
}

export interface RadarRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

// Rectangulo del plano en metros locales de la escena: la
// proyeccion es separable (x sale de lon, y de lat), asi que las
// esquinas SW y NE de la caja dan el rectangulo exacto, el mismo
// que el server uso para pedir la imagen.
export function radarRect(bbox: RadarBbox, originLat: number, originLon: number): RadarRect {
  const [minX, minY] = projectLatLon(bbox.minLat, bbox.minLon, originLat, originLon);
  const [maxX, maxY] = projectLatLon(bbox.maxLat, bbox.maxLon, originLat, originLon);
  return { minX, maxX, minY, maxY };
}

// Lo que consume la capa GL (gl/radarLayer.ts): la imagen ya
// decodificada y el rectangulo donde va el plano. La identidad del
// objeto manda: mismo objeto = la capa no se toca (Fase 35).
export interface RadarSceneData {
  image: HTMLImageElement;
  at: number; // epoch ms de la imagen en IEM (header X-Radar-Time)
  rect: RadarRect;
}
