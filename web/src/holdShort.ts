// Espera antes de la barra (Fase 31): logica pura, sin three.
//
// Un avion quieto en una calle de rodaje, mirando hacia una barra de
// espera que tiene a pocos metros, se dibuja detenido justo antes de ella:
// el morro a HOLD_GAP_M de la barra y alineado con el eje de la calle. El
// ADS-B en tierra baila unos metros y sin esto quedaban con el morro sobre
// la barra o torcidos. Si hay varios en fila, solo el primero: los de atras
// quedan donde los pone el ADS-B.
import type { GeoFeature } from "./types";

export const HOLD_REACH_M = 40; // del punto ADS-B a la barra, a lo largo del eje
export const HOLD_LATERAL_M = 12; // del punto ADS-B al eje de la calle
export const HOLD_MAX_KT = 2;
export const HOLD_GAP_M = 2;
const FACE_MAX_DEG = 60;

// Donde una linea de espera cruza un eje de rodaje: punto y direccion del eje.
export interface HoldStop { x: number; y: number; ux: number; uy: number }

export const headingOf = (ux: number, uy: number) => ((Math.atan2(ux, uy) * 180) / Math.PI + 360) % 360;
const angDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

export function holdStops(features: GeoFeature[]): HoldStop[] {
  const segs: { ax: number; ay: number; ex: number; ey: number }[] = [];
  for (const f of features) {
    if (f.kind !== "taxiway" || f.polygon) continue;
    for (let i = 1; i < f.path.length; i++) {
      const [ax, ay] = f.path[i - 1], [bx, by] = f.path[i];
      if (Math.hypot(bx - ax, by - ay) >= 0.5) segs.push({ ax, ay, ex: bx - ax, ey: by - ay });
    }
  }
  const out: HoldStop[] = [];
  for (const f of features) {
    if (f.kind !== "hold" || f.path.length < 2) continue;
    for (let i = 1; i < f.path.length; i++) {
      const [cx, cy] = f.path[i - 1], [dx, dy] = f.path[i];
      const hx = dx - cx, hy = dy - cy;
      for (const s of segs) {
        const den = s.ex * hy - s.ey * hx;
        if (Math.abs(den) < 1e-9) continue;
        const t = ((cx - s.ax) * hy - (cy - s.ay) * hx) / den;
        const u = ((cx - s.ax) * s.ey - (cy - s.ay) * s.ex) / den;
        if (t < 0 || t > 1 || u < 0 || u > 1) continue;
        const len = Math.hypot(s.ex, s.ey);
        out.push({ x: s.ax + s.ex * t, y: s.ay + s.ey * t, ux: s.ex / len, uy: s.ey / len });
      }
    }
  }
  return out;
}

export interface HoldCandidate { hex: string; x: number; y: number; headingDeg: number | null; speedKt: number | null }

// Donde detener a cada uno: el tren de morro (el punto de referencia en
// tierra, ver parkedAnchor.ts) a noseGearM + HOLD_GAP_M antes de la barra.
export interface HoldPlacement { x: number; y: number; headingDeg: number; dist: number }

export function assignHolds(
  cands: Iterable<HoldCandidate>,
  stops: HoldStop[],
  noseGearM: (hex: string) => number,
): Map<string, HoldPlacement> {
  const best = new Map<HoldStop, { hex: string; dirX: number; dirY: number; dist: number }>();
  for (const c of cands) {
    if (c.headingDeg == null || (c.speedKt ?? 0) >= HOLD_MAX_KT) continue;
    let mine: { stop: HoldStop; dirX: number; dirY: number; dist: number } | null = null;
    for (const s of stops) {
      const along = (s.x - c.x) * s.ux + (s.y - c.y) * s.uy;
      const lateral = Math.abs((c.x - s.x) * s.uy - (c.y - s.y) * s.ux);
      if (Math.abs(along) > HOLD_REACH_M || lateral > HOLD_LATERAL_M) continue;
      // Sentido del eje que va del avion a la barra: tiene que mirar hacia ahi.
      const dirX = along >= 0 ? s.ux : -s.ux, dirY = along >= 0 ? s.uy : -s.uy;
      if (angDiff(c.headingDeg, headingOf(dirX, dirY)) > FACE_MAX_DEG) continue;
      const dist = Math.abs(along);
      // Never pull an aircraft backward if its nose has already moved well past the hold stop.
      const stopBack = noseGearM(c.hex) + HOLD_GAP_M;
      if (dist < stopBack - 5) continue;
      if (!mine || dist < mine.dist) mine = { stop: s, dirX, dirY, dist };
    }
    if (!mine) continue;
    const prev = best.get(mine.stop);
    if (!prev || mine.dist < prev.dist) best.set(mine.stop, { hex: c.hex, dirX: mine.dirX, dirY: mine.dirY, dist: mine.dist });
  }
  const out = new Map<string, HoldPlacement>();
  for (const [s, v] of best) {
    const back = noseGearM(v.hex) + HOLD_GAP_M;
    out.set(v.hex, { x: s.x - v.dirX * back, y: s.y - v.dirY * back, headingDeg: headingOf(v.dirX, v.dirY), dist: v.dist });
  }
  return out;
}

// Mezcla de rumbos por el camino corto (w = 0 da a, w = 1 da b).
export const lerpDeg = (a: number, b: number, w: number) => (a + ((((b - a + 540) % 360) - 180) * w) + 360) % 360;
