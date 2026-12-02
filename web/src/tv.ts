// Modo TV de la vista de tinta (Fase 23): que avion mirar y como viaja la
// camara de uno al siguiente. Puro: App pone los candidatos y la vista.
export interface TvCandidate {
  hex: string;
  ground: boolean;
  speedKt: number;
  altFt: number;
  // Fuera del mapa lo tapan las nubes.
  onMap: boolean;
  remembered: boolean;
  pushback: boolean;
  special: boolean;
}

export interface CameraView { cx: number; cy: number; scale: number }

export const TV_HOLD_MS = 35_000;
export const TV_MOVE_MS = 5_000;
const RECENT = 6;

// Cuanto interesa: 0 = no se muestra.
export function tvScore(c: TvCandidate): number {
  if (c.remembered || !c.onMap) return 0;
  const bonus = c.special ? 4 : 0;
  if (c.ground) {
    if (c.speedKt > 40) return 10 + bonus; // carrera de despegue o aterrizaje
    if (c.pushback) return 8 + bonus;
    if (c.speedKt > 3) return 5 + bonus;
    return 0.5 + bonus;
  }
  if (c.altFt < 1500) return 9 + bonus;
  if (c.altFt < 4000) return 4 + bonus;
  return 0.2 + bonus;
}

// Sorteo con peso entre los mejores, sin repetir los ultimos. roll en [0, 1).
export function pickTv(list: TvCandidate[], recent: string[], roll: number): string | null {
  let pool = list.filter((c) => tvScore(c) > 0);
  const fresh = pool.filter((c) => !recent.includes(c.hex));
  if (fresh.length) pool = fresh;
  pool = [...pool].sort((a, b) => tvScore(b) - tvScore(a)).slice(0, 6);
  let left = roll * pool.reduce((s, c) => s + tvScore(c), 0);
  for (const c of pool) if ((left -= tvScore(c)) < 0) return c.hex;
  return pool[pool.length - 1]?.hex ?? null;
}

export const pushRecent = (recent: string[], hex: string): string[] => [...recent, hex].slice(-RECENT);

export const tvScale = (ground: boolean): number => (ground ? 2.6 : 1.3);

// Vista a mitad de viaje (k de 0 a 1): suave en las puntas, y se aleja en el
// medio cuando el salto es mas largo que la pantalla.
export function tvView(from: CameraView, to: CameraView, k: number, screenPx: number): CameraView {
  const t = Math.min(1, Math.max(0, k));
  const e = t * t * (3 - 2 * t);
  const dist = Math.hypot(to.cx - from.cx, to.cy - from.cy);
  const fit = (screenPx * 0.6) / Math.max(1, dist);
  const dip = Math.max(0, Math.log(Math.min(from.scale, to.scale) / fit));
  const log = Math.log(from.scale) * (1 - e) + Math.log(to.scale) * e - dip * Math.sin(Math.PI * e);
  return {
    cx: from.cx + (to.cx - from.cx) * e,
    cy: from.cy + (to.cy - from.cy) * e,
    scale: Math.exp(log),
  };
}
