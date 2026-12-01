// Matematica satelital (Fase 12, modo "Satelital"): conversion entre el
// marco local de un aeropuerto (metros equirectangulares con origen en
// su lat/lon, la misma proyeccion del server), lat/lon y el esquema de
// tiles XYZ (Web Mercator) de Esri World Imagery. Todo puro y testeable;
// la carga de imagenes y la composicion en canvas viven en satGround.ts.
import type { GroundExtent } from "./gl/groundTexture";

const R = 6371000;
const DEG = Math.PI / 180;
export const TILE_PX = 256;
// Zooms utiles: la base se compone cerca de z16 (~1,9 m/px a esta
// latitud) y los tiles de detalle cerca de z18 (~0,46 m/px).
export const SAT_ZOOM_MIN = 12;
export const SAT_ZOOM_MAX = 19;

export interface LatLon {
  lat: number;
  lon: number;
}

// Marco local -> lat/lon (inversa exacta de projectLatLon del server).
export function localToLatLon(x: number, y: number, origin: LatLon): LatLon {
  return {
    lat: origin.lat + y / (DEG * R),
    lon: origin.lon + x / (DEG * R * Math.cos(origin.lat * DEG)),
  };
}

export function latLonToLocal(lat: number, lon: number, origin: LatLon): [number, number] {
  return [
    (lon - origin.lon) * DEG * R * Math.cos(origin.lat * DEG),
    (lat - origin.lat) * DEG * R,
  ];
}

// Pixeles globales Web Mercator a un zoom (origen en la esquina NW del
// mundo, x este, y SUR: el eje y crece hacia abajo, al reves del marco
// local).
export function latLonToGlobalPx(lat: number, lon: number, z: number): [number, number] {
  const n = TILE_PX * 2 ** z;
  const latRad = lat * DEG;
  const px = ((lon + 180) / 360) * n;
  const py = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return [px, py];
}

export function globalPxToLatLon(px: number, py: number, z: number): LatLon {
  const n = TILE_PX * 2 ** z;
  const lon = (px / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / n)));
  return { lat: latRad / DEG, lon };
}

// Resolucion del tile en metros por pixel a una latitud y zoom.
export function metersPerPixelAt(lat: number, z: number): number {
  return (156543.03392 * Math.cos(lat * DEG)) / 2 ** z;
}

// Zoom cuyo m/px mas se acerca al objetivo (sin pasarse de rango).
export function chooseZoom(targetMpp: number, lat: number): number {
  const raw = Math.log2((156543.03392 * Math.cos(lat * DEG)) / targetMpp);
  return Math.min(SAT_ZOOM_MAX, Math.max(SAT_ZOOM_MIN, Math.round(raw)));
}

export interface SatTileRef {
  z: number;
  x: number;
  y: number;
}

export function satTileKey(t: SatTileRef): string {
  return `${t.z}/${t.x}/${t.y}`;
}

export function satTileUrl(t: SatTileRef): string {
  return `/api/sat/${t.z}/${t.x}/${t.y}`;
}

// Tiles XYZ que cubren una extension del marco local a un zoom: se
// proyectan las esquinas a pixeles globales y se toma el rango de tiles
// intersectado (con un tile de margen opcional para los bordes).
export function tilesForExtent(extent: GroundExtent, origin: LatLon, z: number): SatTileRef[] {
  const nw = localToLatLon(extent.minX, extent.maxY, origin);
  const se = localToLatLon(extent.maxX, extent.minY, origin);
  const [px0, py0] = latLonToGlobalPx(nw.lat, nw.lon, z);
  const [px1, py1] = latLonToGlobalPx(se.lat, se.lon, z);
  const tx0 = Math.floor(px0 / TILE_PX), tx1 = Math.floor(px1 / TILE_PX);
  const ty0 = Math.floor(py0 / TILE_PX), ty1 = Math.floor(py1 / TILE_PX);
  const out: SatTileRef[] = [];
  for (let x = tx0; x <= tx1; x++) {
    for (let y = ty0; y <= ty1; y++) {
      out.push({ z, x, y });
    }
  }
  return out;
}

// Rectangulo de destino (en px de canvas) para dibujar un tile dentro de
// un canvas que cubre `extent` a `ppm` px/m: se ubican las esquinas NW y
// SE del tile en el marco local y se convierten a px de canvas (el
// canvas tiene el norte arriba: py crece hacia el sur).
export function tileDrawRect(
  tile: SatTileRef,
  extent: GroundExtent,
  origin: LatLon,
  ppm: number
): { dx: number; dy: number; dw: number; dh: number } {
  const nw = globalPxToLatLon(tile.x * TILE_PX, tile.y * TILE_PX, tile.z);
  const se = globalPxToLatLon((tile.x + 1) * TILE_PX, (tile.y + 1) * TILE_PX, tile.z);
  const [lx0, ly1] = latLonToLocal(nw.lat, nw.lon, origin);
  const [lx1, ly0] = latLonToLocal(se.lat, se.lon, origin);
  return {
    dx: (lx0 - extent.minX) * ppm,
    dy: (extent.maxY - ly1) * ppm,
    dw: (lx1 - lx0) * ppm,
    dh: (ly1 - ly0) * ppm,
  };
}

// Calificacion nocturna de la foto (Fase 12): la misma idea que la
// paleta nocturna del suelo Detallado (oscurecer y enfriar), expresada
// como factores para que el compositor la aplique sobre el canvas.
// multiply < 1 oscurece canal a canal; el tinte azulado sale de bajar
// mas el rojo que el azul.
export const SAT_NIGHT_GRADE = {
  multiply: [0.42, 0.5, 0.66] as const, // r, g, b
  overlayAlpha: 0.22,
  overlayColor: "#0a1220",
};
