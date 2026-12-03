// Ajuste de los aviones que ruedan a la linea de rodaje mas cercana (Fase
// 22), solo cuando la coincidencia es clara: cerca y con el mismo rumbo.
import type { GeoFeature } from "./types";

const CELL = 100;
const FULL_M = 6; // hasta aca el ajuste es completo
const NONE_M = 14; // desde aca no hay ajuste
const MAX_ANGLE_DEG = 25;

interface Seg { ax: number; ay: number; ux: number; uy: number; len: number }
export type TaxiIndex = Map<string, Seg[]>;

export function buildTaxiIndex(features: GeoFeature[]): TaxiIndex {
  const index: TaxiIndex = new Map();
  for (const f of features) {
    if ((f.kind !== "taxiway" && f.kind !== "runway") || f.polygon) continue;
    for (let i = 0; i + 1 < f.path.length; i++) {
      const [ax, ay] = f.path[i], [bx, by] = f.path[i + 1];
      const len = Math.hypot(bx - ax, by - ay);
      if (len < 0.5) continue;
      const seg = { ax, ay, ux: (bx - ax) / len, uy: (by - ay) / len, len };
      const keys = new Set<string>();
      for (let d = 0; ; d = Math.min(len, d + CELL / 2)) {
        const cx = Math.floor((ax + seg.ux * d) / CELL), cy = Math.floor((ay + seg.uy * d) / CELL);
        for (const ox of [-1, 0, 1]) for (const oy of [-1, 0, 1]) keys.add(`${cx + ox},${cy + oy}`);
        if (d >= len) break;
      }
      for (const k of keys) {
        const list = index.get(k);
        if (list) list.push(seg); else index.set(k, [seg]);
      }
    }
  }
  return index;
}

// Ajuste hacia el eje: corrimiento (m) a sumar a la posicion reportada,
// rumbo del eje en el sentido de la marcha (Fase 31) y peso del ajuste
// (1 completo, 0 nada). null si no esta claro.
export interface TaxiSnap { dx: number; dy: number; headingDeg: number; k: number }

export function taxiSnap(index: TaxiIndex, x: number, y: number, headingDeg: number): TaxiSnap | null {
  const h = (headingDeg * Math.PI) / 180;
  const hx = Math.sin(h), hy = Math.cos(h);
  const minCos = Math.cos((MAX_ANGLE_DEG * Math.PI) / 180);
  let best = NONE_M, out: TaxiSnap | null = null;
  for (const s of index.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`) ?? []) {
    const dot = s.ux * hx + s.uy * hy;
    if (Math.abs(dot) < minCos) continue;
    const t = Math.max(0, Math.min(s.len, (x - s.ax) * s.ux + (y - s.ay) * s.uy));
    const dx = s.ax + s.ux * t - x, dy = s.ay + s.uy * t - y;
    const d = Math.hypot(dx, dy);
    if (d >= best) continue;
    best = d;
    const k = Math.min(1, (NONE_M - d) / (NONE_M - FULL_M));
    const ux = dot >= 0 ? s.ux : -s.ux, uy = dot >= 0 ? s.uy : -s.uy;
    out = { dx: dx * k, dy: dy * k, headingDeg: ((Math.atan2(ux, uy) * 180) / Math.PI + 360) % 360, k };
  }
  return out;
}

// Corrimiento (m) a sumar a la posicion reportada. Cero si no esta claro.
export function taxiOffset(index: TaxiIndex, x: number, y: number, headingDeg: number): [number, number] {
  const s = taxiSnap(index, x, y, headingDeg);
  return s ? [s.dx, s.dy] : [0, 0];
}
