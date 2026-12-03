// Sorpresas de IAD (Fase 26), elegidas con Nico: el 747 de la NASA con el
// transbordador encima (como Discovery en abril de 2012) y un zorro que de
// noche trota por el pasto junto a una pista. Son simuladas y raras: salen por
// reloj de pared, asi dos personas mirando a la vez ven lo mismo.
// ?huevo=transbordador o ?huevo=zorro las fuerzan para mirarlas.
// Logica pura; el dibujo vive en gl/eggLayer.ts.
import { pointInPolygon } from "./terminalFront";
import type { GeoFeature } from "./types";

type Pt = [number, number];

// Transbordador: una pasada baja cada dos horas, a los 17 minutos.
export const SHUTTLE_EVERY_S = 2 * 3600;
export const SHUTTLE_AT_S = 17 * 60;
export const SHUTTLE_ALT_M = 160;
export const SHUTTLE_MPS = 85;
const SHUTTLE_RUN_M = 3200; // antes y despues del centro de la pista

// Zorro: de noche, un paseo cada 15 minutos.
export const FOX_EVERY_S = 15 * 60;
export const FOX_MPS = 3.2;
const FOX_OFFSET_M = 95; // del eje de la pista, sobre el pasto
const FOX_TREES_M = 700;

export interface EggPose { x: number; y: number; z: number; ux: number; uy: number; t: number }
export interface EggPlan { shuttle: Pt[] | null; fox: Pt[] | null }

const len = (a: Pt, b: Pt) => Math.hypot(b[0] - a[0], b[1] - a[1]);

function pathLen(path: Pt[]): number {
  let s = 0;
  for (let i = 1; i < path.length; i++) s += len(path[i - 1], path[i]);
  return s;
}

function poseAt(path: Pt[], d: number, z: number, t: number): EggPose {
  let i = 0;
  let acc = 0;
  while (i < path.length - 2 && acc + len(path[i], path[i + 1]) < d) acc += len(path[i], path[++i]);
  const [a, b] = [path[i], path[i + 1]];
  const l = len(a, b) || 1, k = Math.min(1, Math.max(0, (d - acc) / l));
  return { x: a[0] + (b[0] - a[0]) * k, y: a[1] + (b[1] - a[1]) * k, z, ux: (b[0] - a[0]) / l, uy: (b[1] - a[1]) / l, t };
}

const runways = (features: GeoFeature[]) => features
  .filter((f) => f.kind === "runway" && !f.polygon && f.path.length > 1)
  .map((f) => ({ f, a: f.path[0], b: f.path[f.path.length - 1] }))
  .sort((x, y) => len(y.a, y.b) - len(x.a, x.b));

// Lo que no es pasto: el zorro no pisa asfalto ni edificios.
const HARD = new Set(["taxiway", "runway", "road", "service", "parking", "apron", "building", "terminal", "hangar", "rail", "water"]);
const HALF: Record<string, number> = { taxiway: 18, runway: 30, road: 8, service: 6, rail: 6 };

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

export function softGround(features: GeoFeature[]): (p: Pt) => boolean {
  const hard = features.filter((f) => HARD.has(f.kind));
  return (p) => !hard.some((f) => f.polygon
    ? pointInPolygon(p[0], p[1], f.path)
    : f.path.some((q, i) => i > 0 && segDist(p, f.path[i - 1], q) < (HALF[f.kind] ?? 6)));
}

const sampleOk = (a: Pt, b: Pt, ok: (p: Pt) => boolean, step = 25) => {
  const n = Math.max(2, Math.ceil(len(a, b) / step));
  for (let i = 0; i <= n; i++) if (!ok([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n])) return false;
  return true;
};

// El zorro trota paralelo a una pista y termina en el bosque mas cercano de
// su lado; si no hay bosque cerca, se aleja de la pista y se pierde.
function foxPath(features: GeoFeature[]): Pt[] | null {
  const ok = softGround(features);
  const forest = features.filter((f) => f.kind === "forest" && f.polygon).flatMap((f) => f.path);
  for (const { a, b } of runways(features)) {
    const L = len(a, b), ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
    for (const side of [1, -1]) {
      const nx = -uy * side, ny = ux * side;
      const at = (k: number, off = FOX_OFFSET_M): Pt => [a[0] + ux * L * k + nx * off, a[1] + uy * L * k + ny * off];
      const start = at(0.3), turn = at(0.6);
      if (!sampleOk(start, turn, ok)) continue;
      const tree = forest
        .filter((p) => (p[0] - turn[0]) * nx + (p[1] - turn[1]) * ny > 0 && len(p, turn) < FOX_TREES_M)
        .sort((p, q) => len(p, turn) - len(q, turn))
        .find((p) => sampleOk(turn, p, ok));
      const out: Pt = tree ?? [turn[0] + nx * 140 + ux * 40, turn[1] + ny * 140 + uy * 40];
      if (!tree && !sampleOk(turn, out, ok)) continue;
      return [start, turn, out];
    }
  }
  return null;
}

// La pasada sigue la pista mas larga, de punta a punta y un poco mas.
function shuttlePath(features: GeoFeature[]): Pt[] | null {
  const r = runways(features)[0];
  if (!r) return null;
  const L = len(r.a, r.b), ux = (r.b[0] - r.a[0]) / L, uy = (r.b[1] - r.a[1]) / L;
  const mx = (r.a[0] + r.b[0]) / 2, my = (r.a[1] + r.b[1]) / 2;
  // De sur a norte, como entro Discovery.
  const s = uy >= 0 ? 1 : -1;
  return [[mx - ux * s * SHUTTLE_RUN_M, my - uy * s * SHUTTLE_RUN_M], [mx + ux * s * SHUTTLE_RUN_M, my + uy * s * SHUTTLE_RUN_M]];
}

export function planEggs(features: GeoFeature[]): EggPlan {
  return { shuttle: shuttlePath(features), fox: foxPath(features) };
}

// Segundos de la ventana en curso o null. forced repite cada duracion + 30 s.
function windowAt(nowS: number, every: number, at: number, dur: number, forced: boolean): number | null {
  if (forced) return nowS % (dur + 30) < dur ? nowS % (dur + 30) : null;
  const ph = (((nowS - at) % every) + every) % every;
  return ph < dur ? ph : null;
}

export function shuttleAt(plan: EggPlan, nowS: number, forced = false): EggPose | null {
  if (!plan.shuttle) return null;
  const total = pathLen(plan.shuttle);
  const t = windowAt(nowS, SHUTTLE_EVERY_S, SHUTTLE_AT_S, total / SHUTTLE_MPS, forced);
  return t === null ? null : poseAt(plan.shuttle, t * SHUTTLE_MPS, SHUTTLE_ALT_M, t / (total / SHUTTLE_MPS));
}

export function foxAt(plan: EggPlan, nowS: number, night: boolean, forced = false): EggPose | null {
  if (!plan.fox || (!night && !forced)) return null;
  const total = pathLen(plan.fox);
  const t = windowAt(nowS, FOX_EVERY_S, 0, total / FOX_MPS, forced);
  return t === null ? null : poseAt(plan.fox, t * FOX_MPS, 0, t / (total / FOX_MPS));
}
