// Calles (Fase 18): la matematica pura del detalle vial. Hasta esta
// fase las calles del entorno eran cintas grises con una raya
// central unica para todas; ahora la clase de marcas sale del ancho
// OSM de cada calle, los lotes de estacionamiento grandes llevan
// rayado de filas al acercar, y los postes de alumbrado se ubican
// sobre las avenidas principales con paso regular. Todo se deriva
// de la geometria: posiciones y clases salen de reglas, no de
// coordenadas a mano. Sin three, sin canvas, sin DOM.
import type { GeoFeature } from "./types";
import type { Pt } from "./terminalFront";

// ---------- clases de marcas por ancho ----------

// Una calle de barrio de 8 m no lleva la misma pintura que una
// avenida de acceso de 22-26 m: las marcas se graduan por ancho.
export const ROAD_EDGE_MIN_W_M = 14;
export const ROAD_DASH_MIN_W_M = 10;

export interface RoadMarkings {
  edges: boolean; // lineas de borde solidas
  dash: boolean; // raya central discontinua
}

export function roadMarkings(widthM: number | null | undefined): RoadMarkings {
  const w = widthM && widthM > 0 ? widthM : 10;
  return { edges: w >= ROAD_EDGE_MIN_W_M, dash: w >= ROAD_DASH_MIN_W_M };
}

// ---------- polilinea corrida ----------

// Corrimiento lateral de una polilinea: cada vertice se mueve por
// la normal promedio de sus segmentos (mitra simple, sin
// autointerseccion garantizada en curvas muy cerradas: para pintar
// bordes de calle alcanza y sobra). offsetM > 0 corre a la izquierda
// del sentido de avance.
export function offsetPolyline(path: Pt[], offsetM: number): Pt[] {
  if (path.length < 2 || offsetM === 0) return path.map((p) => [...p] as Pt);
  const normals: Pt[] = [];
  for (let i = 0; i < path.length - 1; i++) {
    const dx = path[i + 1][0] - path[i][0], dy = path[i + 1][1] - path[i][1];
    const l = Math.hypot(dx, dy) || 1;
    normals.push([-dy / l, dx / l]);
  }
  const out: Pt[] = [];
  for (let i = 0; i < path.length; i++) {
    const n0 = normals[Math.max(0, i - 1)];
    const n1 = normals[Math.min(normals.length - 1, i)];
    let nx = n0[0] + n1[0], ny = n0[1] + n1[1];
    const l = Math.hypot(nx, ny);
    if (l < 1e-6) { nx = n1[0]; ny = n1[1]; } else { nx /= l; ny /= l; }
    out.push([path[i][0] + nx * offsetM, path[i][1] + ny * offsetM]);
  }
  return out;
}

// ---------- rayado de lotes ----------

// Filas de un lote: lineas paralelas al eje largo de la caja, con el
// paso de una fila doble de boxes. El dibujo las recorta al poligono
// (canvas clip); aca solo sale la grilla sobre la caja envolvente.
export const PARKING_STRIPE_MIN_AREA_M2 = 800;
export const PARKING_STRIPE_SPACING_M = 5.2;

export function parkingStripeLines(path: Pt[], areaM2: number): { a: Pt; b: Pt }[] {
  if (areaM2 < PARKING_STRIPE_MIN_AREA_M2 || path.length < 3) return [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of path) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const w = maxX - minX, d = maxY - minY;
  const out: { a: Pt; b: Pt }[] = [];
  if (w >= d) {
    // Eje largo en X: filas horizontales cada SPACING en Y.
    for (let y = minY + PARKING_STRIPE_SPACING_M; y < maxY - 1; y += PARKING_STRIPE_SPACING_M) {
      out.push({ a: [minX, y], b: [maxX, y] });
    }
  } else {
    for (let x = minX + PARKING_STRIPE_SPACING_M; x < maxX - 1; x += PARKING_STRIPE_SPACING_M) {
      out.push({ a: [x, minY], b: [x, maxY] });
    }
  }
  return out;
}

// ---------- alumbrado ----------

// Postes sobre las avenidas de acceso (ancho >= 22 m: las de 22 y
// 26 m del relevamiento OSM), cada 45 m, alternando de vereda, solo
// dentro de la extension de suelo de la placa (fuera de la textura
// las calles ni se dibujan en WebGL: un poste sin calle seria un
// error, no un detalle). El angulo es el del tramo, para orientar
// el brazo hacia la calzada.
export const STREETLIGHT_MIN_ROAD_W_M = 22;
export const STREETLIGHT_SPACING_M = 45;
export const STREETLIGHT_MAX_PER_PLATE = 600;
export const STREETLIGHT_EDGE_GAP_M = 1.2;

export interface StreetlightPoint {
  x: number;
  y: number;
  angleRad: number; // direccion de la calle en el punto
  side: 1 | -1; // vereda (signo del corrimiento)
}

export interface StreetExtent {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function streetlightPoints(
  features: GeoFeature[],
  extent: StreetExtent
): StreetlightPoint[] {
  const out: StreetlightPoint[] = [];
  for (const f of features) {
    if (out.length >= STREETLIGHT_MAX_PER_PLATE) break;
    if (f.kind !== "road" || f.path.length < 2) continue;
    const w = f.width && f.width > 0 ? f.width : 0;
    if (w < STREETLIGHT_MIN_ROAD_W_M) continue;
    let acc = STREETLIGHT_SPACING_M * 0.5; // primer poste a mitad de paso
    let side: 1 | -1 = 1;
    for (let i = 0; i < f.path.length - 1 && out.length < STREETLIGHT_MAX_PER_PLATE; i++) {
      const [x0, y0] = f.path[i];
      const [x1, y1] = f.path[i + 1];
      const segLen = Math.hypot(x1 - x0, y1 - y0);
      if (segLen < 1) continue;
      const ux = (x1 - x0) / segLen, uy = (y1 - y0) / segLen;
      let d = acc;
      while (d < segLen && out.length < STREETLIGHT_MAX_PER_PLATE) {
        const off = side * (w / 2 + STREETLIGHT_EDGE_GAP_M);
        const x = x0 + ux * d - uy * off;
        const y = y0 + uy * d + ux * off;
        if (x >= extent.minX && x <= extent.maxX && y >= extent.minY && y <= extent.maxY) {
          out.push({ x, y, angleRad: Math.atan2(uy, ux), side });
        }
        side = side === 1 ? -1 : 1;
        d += STREETLIGHT_SPACING_M;
      }
      acc = d - segLen;
      if (acc < 0) acc = 0;
      if (acc >= STREETLIGHT_SPACING_M) acc = acc % STREETLIGHT_SPACING_M;
    }
  }
  return out;
}
