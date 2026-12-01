// Edificios elevados y oclusion (Fase 4). La geometria de extrusion se
// precalcula una vez al cargar la geometria (bbox, centroide, borde sur);
// por frame solo se transforma y se rellena lo visible.
//
// Orden de dibujo (pintor) en vista inclinada: se dibuja de norte a sur,
// o sea por Y de pantalla ascendente de la BASE de cada item:
//  - edificio: la Y de pantalla de su borde de suelo mas al sur (en mundo,
//    el vertice de menor Y, porque el sur queda abajo en pantalla);
//  - avion: la Y de pantalla de su posicion en el suelo MENOS el realce por
//    altitud (effectiveKey). Asi un avion bajo detras de una terminal queda
//    tapado por ella, y el mismo avion alto, con la clave corrida hacia el
//    norte, se dibuja despues y pasa sobre el techo. Regla documentada:
//    effectiveKey = groundScreenY - altitudeRaisePx.
import type { GeoFeature } from "./types";
import { worldToScreen, type ViewState } from "./view";

export const BUILDING_KINDS = new Set(["building", "terminal", "hangar"]);
export const BUILDING_FALLBACK_H: Record<string, number> = {
  terminal: 16,
  hangar: 11,
  building: 8,
};

// Por encima de esta escala efectiva los edificios salen del cache de suelo
// y se dibujan por frame con oclusion; por debajo (vista regional) quedan
// como techos planos dentro de la capa de suelo, como en la Fase 3.
export const OCCLUSION_MIN_EFF_SCALE = 0.06;
// Tope de edificios visibles para el pase ordenado; si se supera, se dibujan
// todos los edificios primero y los aviones encima (fallback Fase 3).
export const OCCLUSION_MAX_SORTED_BUILDINGS = 400;

export interface PrecompBuilding {
  feature: GeoFeature;
  heightM: number;
  cx: number;
  cy: number;
  minX: number;
  maxX: number;
  minY: number; // borde sur (mundo: Y crece al norte)
  maxY: number;
  radius: number; // radio del bbox en metros, para culling
}

export function precomputeBuilding(f: GeoFeature): PrecompBuilding | null {
  if (!BUILDING_KINDS.has(f.kind) || !f.polygon || f.path.length < 3) return null;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  let cx = 0, cy = 0;
  for (const [x, y] of f.path) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    cx += x; cy += y;
  }
  cx /= f.path.length;
  cy /= f.path.length;
  return {
    feature: f,
    heightM: f.height && f.height > 0 ? f.height : BUILDING_FALLBACK_H[f.kind] ?? 8,
    cx, cy, minX, maxX, minY, maxY,
    radius: Math.hypot(maxX - minX, maxY - minY) / 2,
  };
}

export function precomputeBuildings(features: GeoFeature[]): PrecompBuilding[] {
  const out: PrecompBuilding[] = [];
  for (const f of features) {
    const b = precomputeBuilding(f);
    if (b) out.push(b);
  }
  return out;
}

// Clave de pintor de un edificio: Y de pantalla de su borde sur de suelo.
export function buildingSortKey(b: PrecompBuilding, view: ViewState, W: number, H: number): number {
  return worldToScreen(b.cx, b.minY, view, W, H)[1];
}

// Clave de pintor de un avion: su Y de suelo menos el realce por altitud.
export function aircraftSortKey(groundScreenY: number, altitudeRaisePx: number): number {
  return groundScreenY - altitudeRaisePx;
}

// Comparador del pase ordenado: ascendente (norte/lejos primero).
export function compareSortKeys(a: number, b: number): number {
  return a - b;
}

// Realce en pantalla (px hacia arriba) de un avion en el aire en vista
// inclinada: sutil, crece con la altitud y se capa. En tierra, 0.
export const ALT_RAISE_MAX_PX = 48;
export function altitudeRaisePx(altFt: number | null | undefined, ground: boolean): number {
  if (ground || !altFt || altFt <= 0) return 0;
  return Math.min(ALT_RAISE_MAX_PX, 8 + altFt / 200);
}
