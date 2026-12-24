// Separacion entre vehiculos de tierra y aviones. Los people movers, los
// camiones de servicio y las camionetas no pueden atravesar un avion: si el
// siguiente paso pisa la huella, el vehiculo espera.

export interface ClearAircraft {
  x: number;
  y: number;
  headingDeg: number | null;
  lengthM: number;
  spanM: number;
  ground: boolean;
}

export const VEHICLE_CLEAR_M = 3;

// true si (x, y) cae dentro de la huella del avion, inflada por marginM.
export function hitsAircraft(
  x: number,
  y: number,
  ac: ClearAircraft,
  marginM = VEHICLE_CLEAR_M
): boolean {
  if (!ac.ground) return false;
  const heading = ((ac.headingDeg ?? 0) * Math.PI) / 180;
  const fx = Math.sin(heading);
  const fy = Math.cos(heading);
  const dx = x - ac.x;
  const dy = y - ac.y;
  const along = dx * fx + dy * fy;
  const across = dx * fy - dy * fx;
  const halfL = ac.lengthM / 2 + marginM;
  const halfW = ac.spanM / 2 + marginM;
  return Math.abs(along) <= halfL && Math.abs(across) <= halfW;
}

export function hitsAnyAircraft(
  x: number,
  y: number,
  aircraft: readonly ClearAircraft[],
  marginM = VEHICLE_CLEAR_M
): boolean {
  for (const ac of aircraft) {
    if (hitsAircraft(x, y, ac, marginM)) return true;
  }
  return false;
}
