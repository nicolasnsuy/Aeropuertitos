// Ocupacion de stands/puertas: un stand esta ocupado si hay un avion en tierra
// a menos de OCCUPANCY_RADIUS_M de su posicion. Todo en metros locales.
export const OCCUPANCY_RADIUS_M = 40;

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
  radiusM = OCCUPANCY_RADIUS_M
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
      if (!list[bestIdx].occupied) {
        list[bestIdx].occupied = true;
        list[bestIdx].hex = g.hex;
      }
      byHex.set(g.hex, list[bestIdx].ref);
    }
  }
  return { list, occupied: list.filter((s) => s.occupied).length, byHex };
}
