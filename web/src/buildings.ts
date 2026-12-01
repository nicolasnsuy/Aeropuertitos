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

// ---------- Tono por edificio (Fase 10.1) ----------
// Correccion visual: en WebGL todos los edificios compartian UN color
// de pared y UNO de techo (cajas grises planas), y de noche las
// paredes llevaban como mapa difuso la textura de ventanitas, cuyo
// fondo oscuro multiplicaba el color y dejaba la terminal como un
// bloque marron con ruido de estatica. Ahora cada edificio tiene un
// tono propio DETERMINISTA (hash de su clave): un factor multiplicador
// por canal, cercano a 1, que el renderer hornea como color de vertice
// sobre los colores solidos de la paleta. El techo sale del mismo
// factor, mas oscuro y un poco mas frio que la pared. Sin texturas.

// Clave estable de un edificio para el hash: tipo, ref/nombre y
// centroide redondeado (la geometria OSM no trae id en GeoFeature).
export function buildingSeedKey(b: PrecompBuilding): string {
  const f = b.feature;
  return `${f.kind}|${f.ref ?? f.name ?? ""}|${Math.round(b.cx)}|${Math.round(b.cy)}`;
}

// Factores multiplicadores RGB (en torno a 1) de pared y techo para
// una clave: misma clave, mismo tono, siempre. La pared varia en
// luminosidad dentro de [0,92; 1,05] con un toque calido/frio de
// +-0,03 por canal; el techo es la pared por 0,80, corrida a frio.
export interface BuildingTint {
  wall: [number, number, number];
  roof: [number, number, number];
}

export function buildingTint(seedKey: string): BuildingTint {
  let h = 2166136261; // FNV-1a, el mismo hash que el resto de la app
  for (let i = 0; i < seedKey.length; i++) {
    h ^= seedKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  // RNG local determinista (mulberry32) sembrado con el hash.
  let a = h >>> 0;
  const rnd = () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const lum = 0.92 + rnd() * 0.13; // 0,92..1,05
  const warm = (rnd() - 0.5) * 0.06; // -0,03..+0,03
  const wall: [number, number, number] = [
    lum + warm,
    lum,
    lum - warm,
  ];
  const roof: [number, number, number] = [
    wall[0] * 0.78,
    wall[1] * 0.8,
    wall[2] * 0.84,
  ];
  return { wall, roof };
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
