// Vehiculos de servicio en puerta (Fase 8.3): logica PURA y testeable.
// Decide QUE vehiculos rodean a un avion estacionado, DONDE va cada uno
// (relativo a la posicion, el rumbo y el tamanio del avion), CUANDO
// aparecen (tras 15 s de estacionado, escalonados por stand) y el tope
// de sets simultaneos (los mas cercanos al centro de la vista primero).
// Tambien elige las rutas de plataforma para las camionetas de servicio
// que circulan, y la maquina de estados del remolcador de pushback.
// El dibujo vive en gl/vehicles.ts (WebGL); el motor 2D reusa la
// seleccion de rutas para sus camionetas.

import type { GeoFeature } from "./types";
import type { ModelParams } from "./gl/modelParams";

export type ServiceKind = "baggage" | "catering" | "fuel" | "belt";
export type SizeClass = "wide" | "narrow" | "regional" | "turboprop";

// Un set aparece recien con el avion estacionado este tiempo (parejo
// con los ~10 s del jet bridge, Fase 5), y cada tipo suma un escalon
// determinista de 0-9 s segun el stand: no aparecen todos el mismo
// frame en que se acopla el puente.
export const SERVICE_BASE_SEC = 15;
export const SERVICE_STAGGER_MAX_SEC = 9;
// El remolcador de pushback acompana el comienzo del movimiento de un
// avion que tenia set de servicio.
export const PUSHBACK_SEC = 45;
export const PUSHBACK_MAX_KT = 8; // mas rapido ya rueda solo

export function sizeClass(p: Pick<ModelParams, "family">): SizeClass {
  switch (p.family) {
    case "widebody":
      return "wide";
    case "narrowbody":
      return "narrow";
    case "turboprop":
      return "turboprop";
    default:
      return "regional";
  }
}

// Composicion del set por tamanio:
//  - wide y narrow: tren de equipaje, catering (puerta trasera derecha,
//    caja a la altura de la puerta), combustible bajo el ala izquierda
//    y cinta en la bodega delantera.
//  - regional: equipaje y cinta; sin catering (la caja no aplica a esa
//    altura de puerta) y sin combustible dedicado.
//  - turbohelice: solo el tren de equipaje chico.
export function serviceKindsFor(
  p: Pick<ModelParams, "family">
): ServiceKind[] {
  switch (sizeClass(p)) {
    case "wide":
    case "narrow":
      return ["baggage", "catering", "fuel", "belt"];
    case "regional":
      return ["baggage", "belt"];
    case "turboprop":
      return ["baggage"];
  }
}

export interface VehiclePlacement {
  kind: ServiceKind;
  x: number;
  y: number;
  headingDeg: number;
}

// Posicion de cada vehiculo en metros locales, relativa al avion.
// Convencion de rumbo (la misma de jetBridge.ts): direccion del avion
// f = (sin h, cos h); izquierda l = (-cos h, sin h); derecha = -l.
//  - baggage: tren paralelo, lado derecho trasero.
//  - catering: lado derecho, a la altura de la puerta trasera.
//  - fuel: bajo el ala izquierda, paralelo.
//  - belt: bodega delantera derecha, angulado hacia el avion.
export function vehiclePlacement(
  kind: ServiceKind,
  ac: { x: number; y: number; headingDeg: number },
  p: Pick<ModelParams, "length" | "span" | "fuselageRadius">
): VehiclePlacement {
  const h = (ac.headingDeg * Math.PI) / 180;
  const fx = Math.sin(h);
  const fy = Math.cos(h);
  const rx = Math.cos(h);
  const ry = -Math.sin(h);
  const L = p.length;
  const R = p.fuselageRadius;
  let fwd = 0;
  let side = 0;
  let headingDeg = ac.headingDeg;
  switch (kind) {
    case "baggage":
      fwd = -0.16 * L;
      side = R + 5.2;
      break;
    case "catering":
      fwd = -0.3 * L;
      side = R + 2.8;
      break;
    case "fuel":
      fwd = -0.02 * L;
      side = -(p.span * 0.3);
      break;
    case "belt":
      fwd = 0.2 * L;
      side = R + 3.4;
      headingDeg = ac.headingDeg - 35;
      break;
  }
  return {
    kind,
    x: ac.x + fx * fwd + rx * side,
    y: ac.y + fy * fwd + ry * side,
    headingDeg,
  };
}

export function placementsFor(
  ac: { x: number; y: number; headingDeg: number },
  p: ModelParams
): VehiclePlacement[] {
  return serviceKindsFor(p).map((k) => vehiclePlacement(k, ac, p));
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Escalon determinista 0..SERVICE_STAGGER_MAX_SEC por stand y tipo.
export function staggerSec(standRef: string, kind: ServiceKind): number {
  return hashStr(`${standRef}|${kind}`) % (SERVICE_STAGGER_MAX_SEC + 1);
}

// Un tipo de vehiculo es visible cuando el avion lleva estacionado al
// menos la base mas su escalon.
export function serviceKindVisible(
  parkedSec: number,
  standRef: string,
  kind: ServiceKind
): boolean {
  return parkedSec >= SERVICE_BASE_SEC + staggerSec(standRef, kind);
}

// Tope de sets simultaneos: ganan los stands mas cercanos al centro de
// la vista. Devuelve el conjunto de claves elegidas.
export function selectServiceSets(
  candidates: { key: string; distM: number }[],
  cap: number
): Set<string> {
  if (cap <= 0) return new Set();
  const sorted = [...candidates].sort((a, b) => a.distM - b.distM);
  return new Set(sorted.slice(0, cap).map((c) => c.key));
}

// Remolcador de pushback: se "arma" cuando un avion con set de servicio
// esta estacionado; cuando ese avion empieza a moverse, el remolcador
// queda visible PUSHBACK_SEC segundos (enganchado al tren de nariz) y
// despues se suelta. Sin set previo no hay remolcador.
export class PushbackTracker {
  private armed = false;
  private pushUntilMs = -1;

  update(parkedWithService: boolean, moving: boolean, nowMs: number): boolean {
    if (parkedWithService) {
      this.armed = true;
      this.pushUntilMs = -1;
      return false;
    }
    if (moving && this.armed) {
      this.armed = false;
      this.pushUntilMs = nowMs + PUSHBACK_SEC * 1000;
    }
    if (!moving) {
      // Si el avion desaparece o se detiene sin salir, se suelta.
      if (this.pushUntilMs > 0 && nowMs >= this.pushUntilMs) this.pushUntilMs = -1;
      return false;
    }
    return this.pushUntilMs > 0 && nowMs < this.pushUntilMs;
  }

  reset(): void {
    this.armed = false;
    this.pushUntilMs = -1;
  }
}

// ---------- rutas de plataforma para camionetas de servicio ----------

export interface ServiceRoad {
  path: [number, number][];
  cum: number[];
  len: number;
}

// Fase 19: las camionetas tampoco pueden atravesar edificios (la
// misma queja que los lounges). Las rutas son centerlines reales de
// OSM y casi nunca cruzan nada, pero la medicion sobre la geometria
// real encontro tramos que recortan esquinas de edificios (IAD: 2
// de 140 tramos de las rutas elegidas; DCA: 3 de 128). Una ruta con
// cualquier tramo cruzando un poligono de edificio queda fuera de
// la seleccion: hay candidatas de sobra.
function pointInPoly(x: number, y: number, path: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const [xi, yi] = path[i];
    const [xj, yj] = path[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function segsCross(
  a: [number, number], b: [number, number],
  c: [number, number], d: [number, number]
): boolean {
  const orient = (
    p: [number, number], q: [number, number], r: [number, number]
  ) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  return o1 !== o2 && o3 !== o4;
}

export function segmentCrossesPolygon(
  a: [number, number],
  b: [number, number],
  path: [number, number][]
): boolean {
  if (pointInPoly(a[0], a[1], path) || pointInPoly(b[0], b[1], path)) {
    return true;
  }
  for (let i = 0; i < path.length; i++) {
    if (segsCross(a, b, path[i], path[(i + 1) % path.length])) return true;
  }
  return false;
}

export function pathCrossesAnyBuilding(
  path: [number, number][],
  buildings: [number, number][][] 
): boolean {
  // Prefiltro por bbox del tramo contra bbox de cada edificio.
  for (let s = 1; s < path.length; s++) {
    const a = path[s - 1];
    const b = path[s];
    const minX = Math.min(a[0], b[0]) - 0.5;
    const maxX = Math.max(a[0], b[0]) + 0.5;
    const minY = Math.min(a[1], b[1]) - 0.5;
    const maxY = Math.max(a[1], b[1]) + 0.5;
    for (const poly of buildings) {
      let bMinX = Infinity, bMaxX = -Infinity, bMinY = Infinity, bMaxY = -Infinity;
      for (const [x, y] of poly) {
        if (x < bMinX) bMinX = x;
        if (x > bMaxX) bMaxX = x;
        if (y < bMinY) bMinY = y;
        if (y > bMaxY) bMaxY = y;
      }
      if (maxX < bMinX || minX > bMaxX || maxY < bMinY || minY > bMaxY) {
        continue;
      }
      if (segmentCrossesPolygon(a, b, poly)) return true;
    }
  }
  return false;
}

// Elige rutas de servicio: caminos (kind "road") de al menos 250 m cuyo
// punto medio cae dentro del bbox de stands expandido 200 m (la zona de
// plataformas y vias de servicio junto a las terminales; las rutas de
// acceso lejanas quedan fuera). La geometria no distingue vias de
// plataforma de rutas comunes, asi que el bbox de stands es el criterio
// documentado. Ordenadas por largo descendente, hasta maxPaths.
export function selectServiceRoads(
  features: GeoFeature[],
  stands: { x: number; y: number }[],
  maxPaths = 6
): ServiceRoad[] {
  if (!stands.length) return [];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const s of stands) {
    if (s.x < minX) minX = s.x;
    if (s.x > maxX) maxX = s.x;
    if (s.y < minY) minY = s.y;
    if (s.y > maxY) maxY = s.y;
  }
  const M = 200;
  // Fase 19: poligonos de edificio para el filtro de cruce.
  const buildings: [number, number][][] = [];
  for (const f of features) {
    if (
      (f.kind === "building" || f.kind === "terminal" || f.kind === "hangar") &&
      f.polygon && f.path.length >= 3
    ) {
      buildings.push(f.path);
    }
  }
  const out: ServiceRoad[] = [];
  for (const f of features) {
    if (f.kind !== "road" || f.path.length < 2) continue;
    const cum = [0];
    for (let i = 1; i < f.path.length; i++) {
      cum.push(
        cum[i - 1] +
          Math.hypot(f.path[i][0] - f.path[i - 1][0], f.path[i][1] - f.path[i - 1][1])
      );
    }
    const len = cum[cum.length - 1];
    if (len < 250) continue;
    const mid = f.path[Math.floor(f.path.length / 2)];
    if (mid[0] < minX - M || mid[0] > maxX + M || mid[1] < minY - M || mid[1] > maxY + M) {
      continue;
    }
    // Fase 19: una ruta que atraviesa un edificio no se elige.
    if (buildings.length && pathCrossesAnyBuilding(f.path, buildings)) {
      continue;
    }
    out.push({ path: f.path, cum, len });
  }
  out.sort((a, b) => b.len - a.len);
  return out.slice(0, maxPaths);
}

// Posicion sobre una ruta a una distancia dada (ping-pong lo resuelve
// quien anima: esta funcion solo interpola y da el rumbo del tramo).
export function roadPosition(
  road: ServiceRoad,
  dist: number
): { x: number; y: number; headingDeg: number } {
  const d = Math.min(road.len - 0.01, Math.max(0, dist));
  let i = 0;
  while (i < road.cum.length - 2 && road.cum[i + 1] < d) i++;
  const a = road.path[i];
  const b = road.path[Math.min(i + 1, road.path.length - 1)];
  const segLen = Math.max(0.001, road.cum[i + 1] - road.cum[i]);
  const k = (d - road.cum[i]) / segLen;
  return {
    x: a[0] + (b[0] - a[0]) * k,
    y: a[1] + (b[1] - a[1]) * k,
    headingDeg: (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI,
  };
}

// ---------- exclusion de pistas para vehiculos de servicio ----------

export type RunwayLike = Pick<GeoFeature, "kind" | "path" | "width" | "polygon">;

function distToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

// Devuelve true si (x, y) cae sobre una pista (o dentro de su franja de
// seguridad). Un avion detenido sobre la pista nunca recibe carros de
// equipaje ni servicio; los stands remotos estan en plataformas fuera de
// esta franja y si los reciben.
export function isOnRunway(
  x: number,
  y: number,
  runways: readonly RunwayLike[],
  marginM = 12
): boolean {
  for (const r of runways) {
    if (r.kind !== "runway" || r.path.length < 2) continue;
    if (r.polygon && r.path.length >= 3 && pointInPoly(x, y, r.path)) {
      return true;
    }
    const halfW = (r.width != null && r.width > 0 ? r.width : 45) / 2 + marginM;
    for (let i = 1; i < r.path.length; i++) {
      const a = r.path[i - 1];
      const b = r.path[i];
      if (distToSegment(x, y, a[0], a[1], b[0], b[1]) <= halfW) {
        return true;
      }
    }
  }
  return false;
}
