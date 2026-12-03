// Textura de suelo WebGL (Fase 5): la escena 3D reusa el render 2D de la
// capa de suelo (drawGroundLayer de App.tsx) como textura sobre un plano.
// Este modulo calcula, de forma pura y testeable, la extension geografica
// que cubre la textura y su resolucion: el lado largo se capa a
// TEXTURE_MAX_PX pixeles.
import type { GeoFeature } from "../types";
import { INK } from "../mode";

export const TEXTURE_MAX_PX = 4096;
// Extension: solo el campo de vuelo propiamente dicho (pistas, taxiways,
// plataformas, terminales, stands y hangares). Los edificios y el
// landuse fuera de esta extension se recortan de la textura (los prismas
// 3D igual se dibujan, sobre el plano base color pasto).
export const GROUND_EXTENT_KINDS = new Set([
  "runway",
  "taxiway",
  "apron",
  "terminal",
  "parking_position",
  "hangar",
]);
export const GROUND_EXTENT_PAD_M = INK ? 700 : 250;

export interface GroundExtent {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function groundExtent(
  features: GeoFeature[],
  padM: number = GROUND_EXTENT_PAD_M
): GroundExtent | null {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const f of features) {
    // Fase 30: los barrios de casas derivadas (Carrasco) tambien son mapa:
    // sin esto quedaban bajo el anillo de nubes.
    if (!GROUND_EXTENT_KINDS.has(f.kind) && f.derived !== "house") continue;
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

// Fase 11 (Regional en WebGL): con DOS placas en la escena hay dos
// texturas base residentes a la vez. En un navegador de Raspberry Pi
// eso es memoria de GPU real: la base de cada placa se capa a 2048 px
// de lado largo cuando la escena tiene mas de una placa (la mitad de
// memoria por textura que el tope de 4096 de un solo aeropuerto). De
// cerca mandan los tiles de la Fase 8.2 (0,4 m/px), asi que la base
// regional mas blanda solo se nota en la vista amplia, donde de todos
// modos se esta magnificando poco. Con una sola placa no cambia nada.
export const REGIONAL_BASE_MAX_PX = 2048;

export function baseTextureMaxPx(qualityMaxPx: number, plateCount: number): number {
  if (plateCount > 1) return Math.min(qualityMaxPx, REGIONAL_BASE_MAX_PX);
  return qualityMaxPx;
}

export interface TexturePlan {
  ppm: number; // pixeles por metro
  metersPerPixel: number;
  widthPx: number;
  heightPx: number;
  centerX: number;
  centerY: number;
  widthM: number;
  heightM: number;
}

export function texturePlan(
  extent: GroundExtent,
  maxPx: number = TEXTURE_MAX_PX
): TexturePlan {
  const widthM = extent.maxX - extent.minX;
  const heightM = extent.maxY - extent.minY;
  const ppm = Math.min(maxPx / widthM, maxPx / heightM);
  return {
    ppm,
    metersPerPixel: 1 / ppm,
    widthPx: Math.max(1, Math.round(widthM * ppm)),
    heightPx: Math.max(1, Math.round(heightM * ppm)),
    centerX: (extent.minX + extent.maxX) / 2,
    centerY: (extent.minY + extent.maxY) / 2,
    widthM,
    heightM,
  };
}
