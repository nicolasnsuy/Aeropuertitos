// Barras de espera encendidas mientras su pista esta ocupada (Fase 22). Sale
// de las posiciones de los aviones: no es dato de control de transito.
import { runwayAxis } from "./groundLayer";
import type { GeoFeature } from "./types";

type Pt = [number, number];
export interface HoldBar { a: Pt; b: Pt; runway: number }
export interface RunwayStrip { a: Pt; ux: number; uy: number; len: number; half: number }
export interface HoldModel { bars: HoldBar[]; runways: RunwayStrip[] }
export interface HoldTraffic { x: number; y: number; ground: boolean; altFt: number | null; headingDeg: number | null }

const FINAL_M = 2000; // final corta que ya ocupa la pista
const FINAL_MAX_FT = 1500;

// Posicion a lo largo de la pista y distancia a su eje.
function onStrip(r: RunwayStrip, x: number, y: number): [number, number] {
  const dx = x - r.a[0], dy = y - r.a[1];
  return [dx * r.ux + dy * r.uy, Math.abs(dx * r.uy - dy * r.ux)];
}

export function buildHolds(features: GeoFeature[]): HoldModel {
  const runways = features.filter((f) => f.kind === "runway" && f.path.length >= 2).map((f): RunwayStrip => {
    const [a, b] = f.polygon ? runwayAxis(f.path) : [f.path[0], f.path[f.path.length - 1]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return { a, ux: (b[0] - a[0]) / len, uy: (b[1] - a[1]) / len, len, half: (f.width || 45) / 2 };
  });
  const bars: HoldBar[] = [];
  for (const f of features) {
    if (f.kind !== "hold") continue;
    const [a, b] = [f.path[0], f.path[f.path.length - 1]];
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    let best = Infinity, runway = -1;
    runways.forEach((r, i) => {
      const [along, side] = onStrip(r, mx, my);
      const d = Math.hypot(Math.max(0, -along, along - r.len), side);
      if (d < best) { best = d; runway = i; }
    });
    if (runway >= 0) bars.push({ a, b, runway });
  }
  return { bars, runways };
}

// Indices de las pistas ocupadas.
export function occupiedRunways(m: HoldModel, traffic: Iterable<HoldTraffic>): Set<number> {
  const out = new Set<number>();
  for (const t of traffic) {
    m.runways.forEach((r, i) => {
      const [along, side] = onStrip(r, t.x, t.y);
      if (t.ground) {
        if (along >= 0 && along <= r.len && side <= r.half) out.add(i);
        return;
      }
      if (t.altFt == null || t.altFt > FINAL_MAX_FT || t.headingDeg == null || side > 80) return;
      if (along < -FINAL_M || along > r.len + FINAL_M) return;
      const h = (t.headingDeg * Math.PI) / 180;
      const dir = Math.sin(h) * r.ux + Math.cos(h) * r.uy;
      // Sobre la pista o entrando por la final; no el que ya se fue.
      if (along < 0 ? dir > 0.9 : along > r.len ? dir < -0.9 : Math.abs(dir) > 0.9) out.add(i);
    });
  }
  return out;
}
