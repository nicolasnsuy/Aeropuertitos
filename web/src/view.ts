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

export function unprojectLatLon(
  x: number,
  y: number,
  oLat: number,
  oLon: number
): { lat: number; lon: number } {
  const cos = Math.cos(oLat * DEG) || 1;
  return {
    lat: oLat + y / (DEG * R),
    lon: oLon + x / (DEG * R * cos),
  };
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

// Encuadre inicial de una escena (Fase 11: extraido de App.tsx como
// funciones puras testeables; la usa el efecto de encuadre al cambiar
// de escena, para un aeropuerto o para la Regional). Solo cuentan las
// features del campo de vuelo y su contexto inmediato; el rectangulo
// resultante se agranda un 10% (con piso de 500 m por lado) y la
// escala se capa a [0,012; 2,5] px/m, contando la compresion vertical
// de la vista inclinada.
export const FIT_VIEW_KINDS = new Set([
  "runway",
  "taxiway",
  "apron",
  "terminal",
  "building",
  "parking_position",
  "hangar",
]);

export interface FitRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function fitRectForFeatures(
  features: readonly { kind: string; path: [number, number][] }[]
): FitRect | null {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const f of features) {
    if (!FIT_VIEW_KINDS.has(f.kind)) continue;
    for (const [x, y] of f.path) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, maxX, minY, maxY };
}

export function fitViewForRect(
  rect: FitRect,
  W: number,
  H: number,
  tilt: boolean
): ViewState {
  const bw = Math.max(500, (rect.maxX - rect.minX) * 1.1);
  const bh = Math.max(500, (rect.maxY - rect.minY) * 1.1);
  const tf = tilt ? TILT_FACTOR : 1;
  const scale = Math.min(2.5, Math.max(0.012, Math.min(W / bw, H / (bh * tf))));
  return {
    cx: (rect.minX + rect.maxX) / 2,
    cy: (rect.minY + rect.maxY) / 2,
    scale,
    tilt,
  };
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

// Umbrales de zoom para detalle y etiquetas: la vista amplia queda limpia
// y el detalle aparece al acercar. Fases 3-4: TODOS los umbrales se
// comparan contra la escala EFECTIVA (effScale = scale * factor de
// inclinacion), no contra la escala cruda. Con la vista inclinada la
// escala cruda de encuadre vale ~1,8x mas para el mismo tamanio aparente
// (el eje Y se comprime 0,55), y comparar contra la cruda hacia que las
// etiquetas de stands y las letras de taxiway se prendieran ya en la
// vista inicial ajustada (bug de la Fase 3 corregido en la Fase 4).
// Los anchos de linea en metros si usan la escala cruda (son geometria).
export const ZOOM = {
  RUNWAY_MARKINGS: 0.1, // barras de umbral y centerline de pista
  RUNWAY_EDGE_LINES: 0.06,
  RUNWAY_LABELS: 0.05, // designadores de pista
  TAXI_LABELS: 0.3, // letras de taxiway
  TAXI_CENTERLINE: 0.06,
  STAND_DOTS: 0.05,
  STAND_LABELS: 0.28,
  BUILDING_EXTRUDE: 0.05, // por debajo, techos planos (vista regional)
  CARS_MIN: 0.03,
  AIRCRAFT_LABELS: 0.05,
  AIRPORT_NAME_LABELS: 0.07, // por debajo de esto se rotulan IAD / DCA
};

// Escala efectiva en pantalla: lo que realmente mide un metro en el eje Y.
export function effScaleOf(view: ViewState): number {
  return view.scale * tiltFactor(view.tilt);
}
