// Callsigns at the default overview: selected and moving traffic are
// always labeled; parked labels stay until the scene floor, not 0.28 px/m.
export const LABEL_OVERVIEW_SCALE = 0.08;

export function shouldDrawAircraftLabel(
  scale: number,
  hex: string,
  selected: string | null,
  moving: boolean
): boolean {
  if (hex === selected || moving) return true;
  return scale >= LABEL_OVERVIEW_SCALE;
}
