// "¿Este avion esta EN este stand?" (Fase 36). Hasta la Fase 35 la
// respuesta salia de un solo numero: la ocupacion del server (Fase 2)
// asigna el stand a cualquier avion en tierra a menos de 40 m del
// PUNTO del stand, sin mirar donde esta parado realmente. En KDCA la
// taxilane K corre a 37,8 m de los puntos de las puertas B/C: un
// avion detenido EN la lane (esperando puerta o en la cola de
// salidas, frenado por la separacion de la Fase 19) quedaba
// "estacionado en B20", y el puente de embarque, que solo chequeaba
// ocupado + velocidad < 2 kt por 10 s, se estiraba desde la terminal
// hasta su puerta real, cruzando toda la plataforma (captura de Nico
// del 2026-12-21: AAL1966 "descargando gente" sobre la taxilane).
//
// Este modulo es el criterio UNICO de "en el stand", puro y
// testeado, y lo usan el anclaje (renderer), el matching con
// retraso, los puentes, los sets de servicio y el armado del
// pushback (App). El server aplica el veto de pavimento equivalente
// en su ocupacion (server/src/lib/stands.ts, mismas constantes).
//
// Un avion esta en un stand solo si cumple TODO:
//  1. Captura: su punto reportado cae a <= STAND_CAPTURE_M de alguna
//     de las poses del stand (la marca de parada derivada de la caja
//     del puesto y/o el punto del stand). Un estacionado de verdad
//     reporta a pocos metros de la marca; el de la lane de KDCA
//     queda a 37,8 m del punto y a ~78 m de la marca.
//  2. Rumbo: si se conoce el rumbo del avion y el de la pose, difieren
//     a lo sumo STAND_HEADING_TOL_DEG. En la lane el avion va a lo
//     largo de la calle (~0/180) y el stand mira a la terminal: en
//     KDCA difieren ~95. Sin rumbo conocido no se veta por rumbo
//     (fuera de pavimento): el transponder de un estacionado a veces
//     congela valores y la posicion ya discrimina.
//  3. Pavimento: si el punto cae SOBRE una calle de rodaje (a
//     <= TAXI_CORRIDOR_HALF_M de su centerline) o sobre una pista
//     (a <= semiancho + RUNWAY_EXTRA_HALF_M de la suya), solo vale la
//     excepcion ajustada: captura <= STAND_TIGHT_CAPTURE_M Y rumbo
//     alineado a <= STAND_TIGHT_HEADING_TOL_DEG, con rumbo conocido
//     si o si. Es el caso de los stands cuyo punto cae sobre la
//     taxilane (SKBO tiene decenas: la centerline pasa por la marca):
//     el estacionado de verdad esta casi sobre la marca y alineado;
//     el que espera SOBRE la lane, a metros de la marca o cruzado,
//     no pasa.
import type { GeoFeature } from "./types";
import { angleDeltaDeg } from "./standOrientation";

export const STAND_CAPTURE_M = 25;
export const STAND_HEADING_TOL_DEG = 60;
export const TAXI_CORRIDOR_HALF_M = 12;
export const RUNWAY_EXTRA_HALF_M = 6;
export const STAND_TIGHT_CAPTURE_M = 12;
export const STAND_TIGHT_HEADING_TOL_DEG = 45;
// Semiancho de pista si la geometria no trae el ancho (SUMU).
export const RUNWAY_FALLBACK_WIDTH_M = 45;

export interface CorridorSeg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  halfW: number;
}

export interface GroundGeometry {
  // Corredores de pavimento: calles de rodaje (semiancho fijo) y
  // pistas (semiancho real + margen). Estar a menos del semiancho de
  // la centerline es estar SOBRE el pavimento.
  corridors: CorridorSeg[];
  // Poligonos de taxiway/pista si la geometria los trae como tales.
  polys: [number, number][][];
}

const EMPTY: GroundGeometry = { corridors: [], polys: [] };

export function buildGroundGeometry(features: GeoFeature[]): GroundGeometry {
  const corridors: CorridorSeg[] = [];
  const polys: [number, number][][] = [];
  for (const f of features) {
    if (f.kind === "taxiway") {
      if (f.polygon) {
        if (f.path.length >= 3) polys.push(f.path);
      } else {
        for (let i = 1; i < f.path.length; i++) {
          corridors.push({
            x1: f.path[i - 1][0], y1: f.path[i - 1][1],
            x2: f.path[i][0], y2: f.path[i][1],
            halfW: TAXI_CORRIDOR_HALF_M,
          });
        }
      }
    } else if (f.kind === "runway" && f.path.length >= 2) {
      if (f.polygon) {
        polys.push(f.path);
      } else {
        const halfW = (f.width ?? RUNWAY_FALLBACK_WIDTH_M) / 2 + RUNWAY_EXTRA_HALF_M;
        for (let i = 1; i < f.path.length; i++) {
          corridors.push({
            x1: f.path[i - 1][0], y1: f.path[i - 1][1],
            x2: f.path[i][0], y2: f.path[i][1],
            halfW,
          });
        }
      }
    }
  }
  return { corridors, polys };
}

const geoCache = new WeakMap<GeoFeature[], GroundGeometry>();

// Geometria de suelo por lista de features (cache por identidad: las
// listas solo cambian al cargar geometria nueva).
export function groundGeometryFor(features: GeoFeature[]): GroundGeometry {
  let hit = geoCache.get(features);
  if (!hit) {
    hit = features.length ? buildGroundGeometry(features) : EMPTY;
    geoCache.set(features, hit);
  }
  return hit;
}

function distToSeg(px: number, py: number, s: CorridorSeg): number {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - s.x1) * dx + (py - s.y1) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (s.x1 + dx * t), py - (s.y1 + dy * t));
}

function pointInPolygon(px: number, py: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

// ¿El punto esta SOBRE el pavimento de rodaje o de pista?
export function onPavement(x: number, y: number, geo: GroundGeometry): boolean {
  for (const s of geo.corridors) {
    if (distToSeg(x, y, s) <= s.halfW) return true;
  }
  for (const p of geo.polys) {
    if (pointInPolygon(x, y, p)) return true;
  }
  return false;
}

// Una pose del stand: punto de anclaje y rumbo con el que el avion
// queda estacionado ahi. Un stand puede ofrecer dos (la marca de
// parada de la caja y el punto del stand): vale estar en cualquiera.
export interface StandPose {
  x: number;
  y: number;
  headingDeg: number | null;
}

export interface AtStandInput {
  x: number;
  y: number;
  headingDeg: number | null;
  poses: StandPose[];
  geo: GroundGeometry;
}

export function aircraftAtStand(inp: AtStandInput): boolean {
  const { x, y, headingDeg, poses, geo } = inp;
  if (!poses.length) return false;
  // Captura contra la pose mas cercana (esa manda para el rumbo).
  let best: StandPose | null = null;
  let bestD = Infinity;
  for (const p of poses) {
    const d = Math.hypot(p.x - x, p.y - y);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  if (!best || bestD > STAND_CAPTURE_M) return false;
  const headingDelta =
    headingDeg != null && best.headingDeg != null
      ? Math.abs(angleDeltaDeg(headingDeg, best.headingDeg))
      : null;
  if (onPavement(x, y, geo)) {
    // Sobre la calle o la pista: solo la excepcion ajustada, y el
    // rumbo tiene que existir y estar alineado.
    if (bestD > STAND_TIGHT_CAPTURE_M) return false;
    if (headingDelta == null || headingDelta > STAND_TIGHT_HEADING_TOL_DEG) return false;
    return true;
  }
  if (headingDelta != null && headingDelta > STAND_HEADING_TOL_DEG) return false;
  return true;
}
