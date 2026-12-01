// Proyeccion de vista del mapa (Fase 3): transforma metros locales del marco
// de la escena a pixeles de pantalla y viceversa, con modo inclinado
// (compresion vertical TILT_FACTOR, look ~45 grados) o cenital (factor 1).
// Unico modulo que conoce la transformacion: render, hit-testing, pan y zoom
// lo usan a todos para que ambas vistas se comporten igual.
import type { LiveAircraft } from "./types";

export const TILT_FACTOR = 0.55;

export interface ViewState {
  cx: number; // centro en metros locales
  cy: number;
  scale: number; // px por metro (en X; en Y se multiplica por el factor)
  tilt: boolean;
}

export function tiltFactor(tilt: boolean): number {
  return tilt ? TILT_FACTOR : 1;
}

export function worldToScreen(
  x: number,
  y: number,
  view: ViewState,
  W: number,
  H: number
): [number, number] {
  const t = tiltFactor(view.tilt);
  return [
    W / 2 + (x - view.cx) * view.scale,
    H / 2 - (y - view.cy) * view.scale * t,
  ];
}

export function screenToWorld(
  sx: number,
  sy: number,
  view: ViewState,
  W: number,
  H: number
): [number, number] {
  const t = tiltFactor(view.tilt);
  return [
    view.cx + (sx - W / 2) / view.scale,
    view.cy - (sy - H / 2) / (view.scale * t),
  ];
}

// Proyeccion geografica equirectangular: lat/lon a metros locales con origen
// en (oLat, oLon). Misma formula que usa el server (server/src/lib/projection).
const R = 6371000;
const DEG = Math.PI / 180;

export function projectLatLon(
  lat: number,
  lon: number,
  oLat: number,
  oLon: number
): [number, number] {
  return [
    (lon - oLon) * DEG * R * Math.cos(oLat * DEG),
    (lat - oLat) * DEG * R,
  ];
}

// Vector de desplazamiento de un aeropuerto dentro del marco de otro: donde
// cae el origen del aeropuerto "to" visto desde el origen "from". Sirve para
// dibujar DCA dentro del marco de IAD en la vista regional.
export function airportOffset(
  from: { lat: number; lon: number },
  to: { lat: number; lon: number }
): [number, number] {
  return projectLatLon(to.lat, to.lon, from.lat, from.lon);
}

// Fusion de listas de aviones de varios aeropuertos (vista regional): los
// circulos ADS-B de 25 NM se solapan mucho, asi que se deduplica por hex
// conservando la posicion mas fresca (menor seenSec; null vale infinito).
export type SourcedAircraft = LiveAircraft & { srcIcao: string };

export function mergeAircraft(
  lists: { icao: string; aircraft: LiveAircraft[] }[]
): SourcedAircraft[] {
  const byHex = new Map<string, SourcedAircraft>();
  for (const { icao, aircraft } of lists) {
    for (const a of aircraft) {
      const prev = byHex.get(a.hex);
      const age = a.seenSec ?? Number.POSITIVE_INFINITY;
      const prevAge = prev?.seenSec ?? Number.POSITIVE_INFINITY;
      if (!prev || age < prevAge) byHex.set(a.hex, { ...a, srcIcao: icao });
    }
  }
  return [...byHex.values()];
}
