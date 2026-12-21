// Ocupacion de stands/puertas: un stand esta ocupado si hay un avion en tierra
// a menos de OCCUPANCY_RADIUS_M de su posicion. Todo en metros locales.
export const OCCUPANCY_RADIUS_M = 40;

// Fase 36: veto de pavimento. La cercania pelada asignaba las puertas
// B/C de KDCA a aviones detenidos sobre la taxilane K (la centerline
// corre a 37,8 m de los puntos de esos stands): el cliente les ponia
// puente y servicios como si estuvieran en la puerta. Con la
// geometria de pavimento cargada (airportData.ts), un avion SOBRE
// una calle de rodaje (a <= TAXI_CORRIDOR_HALF_M de su centerline) o
// sobre una pista (a <= semiancho + RUNWAY_EXTRA_HALF_M de la suya)
// NO se asigna a ningun stand, salvo la excepcion ajustada: a
// <= STAND_TIGHT_CAPTURE_M del punto del stand si se lo considera
// estacionado igual (hay stands cuyo punto cae sobre la taxilane,
// decenas en SKBO; el cliente re-chequea ahi con rumbo mediante el
// veredicto completo de web/src/standMatch.ts, mismas constantes).
// Sin geometria (tests viejos, datos parciales) la ocupacion es la
// de siempre.
export const TAXI_CORRIDOR_HALF_M = 12;
export const RUNWAY_EXTRA_HALF_M = 6;
export const STAND_TIGHT_CAPTURE_M = 12;
export const RUNWAY_FALLBACK_WIDTH_M = 45;

export interface PavementSeg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface PavementGeometry {
  taxiSegs: PavementSeg[];
  runwaySegs: (PavementSeg & { width: number | null })[];
}

function distToSeg(px: number, py: number, s: PavementSeg): number {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - s.x1) * dx + (py - s.y1) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (s.x1 + dx * t), py - (s.y1 + dy * t));
}

// ¿El punto esta SOBRE el pavimento de rodaje o de pista?
export function onPavement(x: number, y: number, geo: PavementGeometry): boolean {
  for (const s of geo.taxiSegs) {
    if (distToSeg(x, y, s) <= TAXI_CORRIDOR_HALF_M) return true;
  }
  for (const s of geo.runwaySegs) {
    const halfW = (s.width ?? RUNWAY_FALLBACK_WIDTH_M) / 2 + RUNWAY_EXTRA_HALF_M;
    if (distToSeg(x, y, s) <= halfW) return true;
  }
  return false;
}

export interface StandDef {
  ref: string | null;
  x: number;
  y: number;
}

export interface StandOccupancy extends StandDef {
  occupied: boolean;
  hex: string | null;
}

export interface GroundPoint {
  hex: string;
  x: number;
  y: number;
}

export function computeOccupancy(
  stands: StandDef[],
  ground: GroundPoint[],
  radiusM = OCCUPANCY_RADIUS_M,
  geo?: PavementGeometry | null
): { list: StandOccupancy[]; occupied: number; byHex: Map<string, string | null> } {
  const list: StandOccupancy[] = stands.map((s) => ({ ...s, occupied: false, hex: null }));
  const byHex = new Map<string, string | null>();
  for (const g of ground) {
    let bestIdx = -1;
    let bestD = radiusM;
    list.forEach((s, i) => {
      const d = Math.hypot(s.x - g.x, s.y - g.y);
      if (d < bestD) {
        bestD = d;
        bestIdx = i;
      }
    });
    if (bestIdx >= 0) {
      // Fase 36: sobre la calle o la pista y lejos del punto del
      // stand, no hay asignacion (ver el comentario de arriba).
      if (geo && bestD > STAND_TIGHT_CAPTURE_M && onPavement(g.x, g.y, geo)) {
        continue;
      }
      if (!list[bestIdx].occupied) {
        list[bestIdx].occupied = true;
        list[bestIdx].hex = g.hex;
      }
      byHex.set(g.hex, list[bestIdx].ref);
    }
  }
  return { list, occupied: list.filter((s) => s.occupied).length, byHex };
}
