// Orientacion de stands (Fase 12.1, item agregado por Nico): los
// aviones estacionados quedaban mirando hacia la pista o en
// direcciones imposibles. La Fase 10.1 anclo el tren de morro al
// stand pero mantuvo el rumbo del ADS-B, y el rumbo de un avion
// estacionado suele ser el ultimo rumbo de rodaje o un valor
// congelado del transponder: no es la orientacion de la puerta.
//
// Este modulo deriva la orientacion de cada stand de la GEOMETRIA
// al cargarla (puro, testeado), y ambos motores la usan para el
// avion que ocupa el stand (nunca para uno que solo esta lento o
// detenido en una calle de rodaje: eso lo decide el matching de
// ocupacion de stands de la Fase 2, no este modulo).
//
// Regla principal (nose-in, el caso abrumador en las puertas de IAD
// y DCA): el rumbo es la direccion DESDE el punto mas cercano de la
// centerline de taxiway/taxilane HACIA el punto del stand: el avion
// entra desde la taxilane y estaciona con el morro hacia el lado de
// la terminal y la cola hacia la taxilane.
// Guarda: si el edificio grande mas cercano queda francamente EN
// CONTRA de ese rumbo (el morro apuntaria alejandose de la
// terminal), se gira 180 grados (morro hacia el edificio).
// Fallbacks: sin taxiway a menos de TAXIWAY_RADIUS_M, el rumbo va
// hacia el edificio grande mas cercano; sin ninguno de los dos, no
// hay orientacion derivada y manda el ADS-B.
// Limites honestos: la geometria no trae orientacion por stand, asi
// que esto es una heuristica geometrica; en plataformas de carga o
// estacionamientos remotos con taxilanes de ambos lados puede fallar
// algun caso puntual.
import type { GeoFeature } from "./types";

export const STAND_TAXIWAY_RADIUS_M = 150;
export const STAND_BUILDING_MIN_AREA_M2 = 600;
export const STAND_BUILDING_RADIUS_M = 300;
// Angulo (grados) a partir del cual el edificio se considera "en
// contra" del rumbo derivado y dispara el giro de 180.
export const STAND_FLIP_MIN_ANGLE_DEG = 120;

export type StandOrientationSource = "taxiway" | "taxiway-flip" | "building";
export interface StandOrientation {
  headingDeg: number;
  source: StandOrientationSource;
  // Fase 19: el punto del stand y el punto de taxilane del que salio
  // el rumbo (el punto de centerline mas cercano): la maniobra de
  // pushback (departure.ts) retrocede desde standPt hasta taxiPt.
  // taxiPt es null cuando no hay taxiway a menos del radio (fuente
  // "building" sin centerline cercana).
  standPt: [number, number];
  taxiPt: [number, number] | null;
}

// Clave de punto de stand compartida por los dos motores (los
// StandInfo del vivo y las features de geometria salen del mismo
// punto de parada; se redondea a 0,1 m por seguridad).
export function standPointKey(x: number, y: number): string {
  return `${x.toFixed(1)},${y.toFixed(1)}`;
}

// Rumbo (grados, 0 = norte, horario) de un vector del marco local
// (x este, y norte).
export function headingFromVector(dx: number, dy: number): number {
  return ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
}

// Diferencia angular con signo de a hacia b, en (-180, 180].
export function angleDeltaDeg(a: number, b: number): number {
  let d = (b - a) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

// El rumbo que se DIBUJA para un avion estacionado en un stand: la
// orientacion derivada manda; sin ella, el del ADS-B. Lo usan los
// dos motores para que el estacionado se vea igual en ambos.
export function renderedParkedHeading(
  adsbHeadingDeg: number | null,
  standHeadingDeg: number | null
): number | null {
  return standHeadingDeg ?? adsbHeadingDeg;
}

interface Seg { x1: number; y1: number; x2: number; y2: number }
interface BigBuilding { cx: number; cy: number }

function polygonArea(path: [number, number][]): number {
  let area = 0;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    area += (path[j][0] + path[i][0]) * (path[j][1] - path[i][1]);
  }
  return Math.abs(area / 2);
}

function nearestOnSegments(
  px: number, py: number, segs: Seg[]
): { x: number; y: number; dist: number } | null {
  let best: { x: number; y: number; dist: number } | null = null;
  for (const s of segs) {
    const dx = s.x2 - s.x1;
    const dy = s.y2 - s.y1;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((px - s.x1) * dx + (py - s.y1) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const qx = s.x1 + dx * t;
    const qy = s.y1 + dy * t;
    const dist = Math.hypot(px - qx, py - qy);
    if (!best || dist < best.dist) best = { x: qx, y: qy, dist };
  }
  return best;
}

export interface StandOrientationResult {
  byPoint: Map<string, StandOrientation>;
  total: number;
  taxiway: number;
  flipped: number;
  building: number;
  none: number;
}

export function deriveStandOrientations(features: GeoFeature[]): StandOrientationResult {
  const segs: Seg[] = [];
  const buildings: BigBuilding[] = [];
  const stands: [number, number][] = [];
  for (const f of features) {
    if (f.kind === "taxiway" && !f.polygon) {
      for (let i = 1; i < f.path.length; i++) {
        segs.push({ x1: f.path[i - 1][0], y1: f.path[i - 1][1], x2: f.path[i][0], y2: f.path[i][1] });
      }
    } else if (
      (f.kind === "building" || f.kind === "terminal" || f.kind === "hangar") &&
      f.polygon && f.path.length >= 3 && polygonArea(f.path) >= STAND_BUILDING_MIN_AREA_M2
    ) {
      let cx = 0, cy = 0;
      for (const [x, y] of f.path) { cx += x; cy += y; }
      buildings.push({ cx: cx / f.path.length, cy: cy / f.path.length });
    } else if (f.kind === "parking_position" && f.path.length) {
      stands.push(f.path[Math.floor(f.path.length / 2)]);
    }
  }
  const nearestBuilding = (px: number, py: number): { b: BigBuilding; dist: number } | null => {
    let best: { b: BigBuilding; dist: number } | null = null;
    for (const b of buildings) {
      const dist = Math.hypot(b.cx - px, b.cy - py);
      if (!best || dist < best.dist) best = { b, dist };
    }
    return best;
  };
  const byPoint = new Map<string, StandOrientation>();
  const res: StandOrientationResult = {
    byPoint, total: stands.length, taxiway: 0, flipped: 0, building: 0, none: 0,
  };
  for (const [px, py] of stands) {
    const key = standPointKey(px, py);
    const near = nearestOnSegments(px, py, segs);
    const bNear = nearestBuilding(px, py);
    if (near && near.dist <= STAND_TAXIWAY_RADIUS_M && near.dist >= 2) {
      let heading = headingFromVector(px - near.x, py - near.y);
      let source: StandOrientationSource = "taxiway";
      if (bNear && bNear.dist <= STAND_BUILDING_RADIUS_M) {
        const toBuilding = headingFromVector(bNear.b.cx - px, bNear.b.cy - py);
        if (Math.abs(angleDeltaDeg(heading, toBuilding)) > STAND_FLIP_MIN_ANGLE_DEG) {
          heading = (heading + 180) % 360;
          source = "taxiway-flip";
        }
      }
      byPoint.set(key, {
        headingDeg: heading,
        source,
        standPt: [px, py],
        taxiPt: [near.x, near.y],
      });
      if (source === "taxiway") res.taxiway++;
      else res.flipped++;
      continue;
    }
    if (bNear && bNear.dist <= STAND_BUILDING_RADIUS_M) {
      byPoint.set(key, {
        headingDeg: headingFromVector(bNear.b.cx - px, bNear.b.cy - py),
        source: "building",
        standPt: [px, py],
        taxiPt:
          near && near.dist <= STAND_TAXIWAY_RADIUS_M ? [near.x, near.y] : null,
      });
      res.building++;
      continue;
    }
    res.none++;
  }
  return res;
}
