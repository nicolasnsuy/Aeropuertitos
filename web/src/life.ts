// Lo que da vida al campo (Fase 22): arboles, autos estacionados, torres de
// luz, transito y tren. Todo sale de la geometria y es igual en cada carga;
// el transito y el tren son simulados.
import { hash01 } from "./groundDetail";
import { insideCloudClear } from "./gl/fieldMarks";
import { groundExtent } from "./gl/groundTexture";
import { stationOf } from "./heroes";
import { elevatedRoad, MIN_BRIDGE_M } from "./heroes/models";
import { rasterize } from "./inkGround";
import { parkingStripeLines } from "./roads";
import { pointInPolygon, polygonArea } from "./terminalFront";
import type { GeoFeature } from "./types";

type Pt = [number, number];
export interface Tree { x: number; y: number; h: number; conifer: boolean; tone: number }
export interface ParkedCar { x: number; y: number; ang: number; tone: number }
export interface Mast { x: number; y: number; ang: number }
// bridge: el carril va sobre un viaducto (Fase 28); la altura sale de roadDeckZ.
export interface Lane { path: Pt[]; cum: number[]; len: number; off: number; dir: 1 | -1; truck: boolean; mps: number; bridge?: boolean }
export interface TrainLine { path: Pt[]; cum: number[]; len: number; stop: number | null }
export interface LifePlan { trees: Tree[]; cars: ParkedCar[]; masts: Mast[]; lanes: Lane[]; trains: TrainLine[] }

const CELL = 3;
const FOREST_STEP = 13;
const ROADSIDE_STEP = 18;
// Fase 30: paso de los arboles de calle de barrio.
const MINOR_STREET_STEP = 16;
const RUNWAY_CLEAR_M = 250;
const CAR_PITCH = 2.6;
const CAR_MIN_WIDTH_M = 11;
const CAR_FILL = 0.62;
const MAST_STEP = 110;
const SERVICE_NEAR_STAND_M = 350;

const cumOf = (path: Pt[]) => {
  const cum = [0];
  for (let i = 1; i < path.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  }
  return cum;
};

// Punto y direccion a `d` metros del comienzo.
export function along(path: Pt[], cum: number[], d: number): { x: number; y: number; ux: number; uy: number } {
  let i = 0;
  while (i < cum.length - 2 && cum[i + 1] < d) i++;
  const [a, b] = [path[i], path[i + 1]];
  const l = cum[i + 1] - cum[i] || 1, t = (d - cum[i]) / l;
  return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, ux: (b[0] - a[0]) / l, uy: (b[1] - a[1]) / l };
}

const HARD = new Set(["taxiway", "runway", "road", "service", "parking", "building", "terminal", "hangar", "rail"]);
const HALF: Record<string, number> = { taxiway: 14, runway: 40, road: 6, service: 4, rail: 4 };

// Une vias partidas en tramos que siguen derecho; un desvio queda aparte.
export function joinLines(paths: Pt[][]): Pt[][] {
  const rest = paths.map((p) => [...p]);
  const out: Pt[][] = [];
  const same = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.5;
  const turn = (a: Pt, b: Pt, c: Pt) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], vx = c[0] - b[0], vy = c[1] - b[1];
    return (ux * vx + uy * vy) / (Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1);
  };
  while (rest.length) {
    let line = rest.shift() as Pt[];
    for (let grew = true; grew; ) {
      grew = false;
      for (let side = 0; side < 2; side++) {
        line.reverse();
        const [a, b] = [line[line.length - 2], line[line.length - 1]];
        const fits = rest.flatMap((p, i) => [p, [...p].reverse()]
          .filter((q) => same(q[0], b)).map((q) => ({ q, i, cos: turn(a, b, q[1]) })))
          .filter((e) => e.cos > 0.94).sort((e, g) => g.cos - e.cos);
        if (!fits.length) continue;
        line = [...line, ...fits[0].q.slice(1)];
        rest.splice(fits[0].i, 1);
        grew = true;
      }
    }
    out.push(line);
  }
  return out;
}

export function planLife(features: GeoFeature[]): LifePlan {
  const plan: LifePlan = { trees: [], cars: [], masts: [], lanes: [], trains: [] };
  const ext = groundExtent(features);
  if (!ext) return plan;
  const W = Math.ceil((ext.maxX - ext.minX) / CELL), H = Math.ceil((ext.maxY - ext.minY) / CELL);
  const hard = new Uint8Array(W * H);
  for (const f of features) {
    if (HARD.has(f.kind)) {
      rasterize(hard, W, H, ext.minX, ext.minY, CELL, f, Math.max(HALF[f.kind] ?? 4, (f.width ?? 0) / 2 + 2));
    }
  }
  // El agua tambien, menos sus islas.
  const wet = new Uint8Array(W * H), land = new Uint8Array(W * H);
  for (const f of features) {
    if (f.kind === "water") rasterize(wet, W, H, ext.minX, ext.minY, CELL, f, 4);
    else if (f.kind === "land") rasterize(land, W, H, ext.minX, ext.minY, CELL, f, 0);
  }
  for (let i = 0; i < hard.length; i++) if (wet[i] && !land[i]) hard[i] = 1;
  // Solo lo que tapa un auto: edificios y calles.
  const built = new Uint8Array(W * H);
  for (const f of features) {
    if (["building", "terminal", "hangar", "road"].includes(f.kind)) {
      rasterize(built, W, H, ext.minX, ext.minY, CELL, f, (f.width ?? 6) / 2 + 1.5);
    }
  }
  const soft = hard.slice(); // ademas, las plataformas: ahi no hay arboles
  for (const f of features) if (f.kind === "apron" && f.polygon) rasterize(soft, W, H, ext.minX, ext.minY, CELL, f, 0);
  const blocked = (grid: Uint8Array, x: number, y: number) => {
    const i = Math.floor((x - ext.minX) / CELL), j = Math.floor((y - ext.minY) / CELL);
    return i < 0 || j < 0 || i >= W || j >= H || grid[j * W + i] !== 0;
  };
  const inExt = (p: Pt) => insideCloudClear(ext, p[0], p[1]);
  const airside = (x: number, y: number) => {
    for (const f of features) {
      if (f.kind !== "taxiway" && f.kind !== "runway") continue;
      const half = (f.width && f.width > 0 ? f.width : f.kind === "runway" ? 45 : 18) / 2 + 4;
      for (let i = 1; i < f.path.length; i++) {
        const a = f.path[i - 1], b = f.path[i];
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const l2 = dx * dx + dy * dy;
        let t = l2 > 0 ? ((x - a[0]) * dx + (y - a[1]) * dy) / l2 : 0;
        t = Math.max(0, Math.min(1, t));
        if (Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy)) <= half) return true;
      }
    }
    return false;
  };
  const standClear = (x: number, y: number) =>
    features.some((f) => {
      if (f.kind !== "parking_position" || !f.path.length) return false;
      const mid = f.path[Math.floor(f.path.length / 2)];
      return Math.hypot(x - mid[0], y - mid[1]) < 34;
    });
  const runways = features.filter((f) => f.kind === "runway");
  const nearRunway = (x: number, y: number) => runways.some((r) => {
    const [a, b] = [r.path[0], r.path[r.path.length - 1]];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy) < RUNWAY_CLEAR_M;
  });

  const tree = (x: number, y: number, street: boolean) => {
    const r = hash01(Math.round(x * 10), Math.round(y * 10), 7);
    plan.trees.push({
      x, y, h: street ? 5 + r * 3 : 7 + r * 6,
      conifer: !street && hash01(Math.round(x), Math.round(y), 8) < 0.3,
      tone: hash01(Math.round(x), Math.round(y), 9),
    });
  };
  for (const f of features) {
    if (f.kind !== "forest" || !f.polygon || f.path.length < 3) continue;
    const xs = f.path.map((p) => p[0]), ys = f.path.map((p) => p[1]);
    const x0 = Math.max(ext.minX, Math.min(...xs)), x1 = Math.min(ext.maxX, Math.max(...xs));
    const y0 = Math.max(ext.minY, Math.min(...ys)), y1 = Math.min(ext.maxY, Math.max(...ys));
    // Grilla anclada al mundo: dos bosques pegados no duplican arboles.
    for (let i = Math.ceil(x0 / FOREST_STEP); i * FOREST_STEP < x1; i++) {
      for (let j = Math.ceil(y0 / FOREST_STEP); j * FOREST_STEP < y1; j++) {
        const x = (i + hash01(i, j, 1) * 0.9) * FOREST_STEP, y = (j + hash01(i, j, 2) * 0.9) * FOREST_STEP;
        if (!inExt([x, y]) || blocked(soft, x, y) || !pointInPolygon(x, y, f.path)) continue;
        tree(x, y, false);
        soft[Math.floor((y - ext.minY) / CELL) * W + Math.floor((x - ext.minX) / CELL)] = 1;
      }
    }
  }
  const edge = (path: Pt[], offs: number[], step: number, keep: number) => {
    const cum = cumOf(path), len = cum[cum.length - 1];
    for (let d = step / 2, n = 0; d < len; d += step, n++) {
      const p = along(path, cum, d);
      offs.forEach((off, k) => {
        const x = p.x - p.uy * off, y = p.y + p.ux * off;
        if (!inExt([x, y]) || hash01(Math.round(x), Math.round(y), 3 + k) > keep || blocked(soft, x, y) || nearRunway(x, y)) return;
        tree(x, y, true);
        soft[Math.floor((y - ext.minY) / CELL) * W + Math.floor((x - ext.minX) / CELL)] = 1;
      });
    }
  };
  for (const f of features) {
    if (f.kind === "road" && (f.width ?? 0) >= 10) {
      const off = (f.width ?? 10) / 2 + 7;
      edge(f.path, [off, -off], ROADSIDE_STEP, 0.5);
    } else if (f.kind === "road" && (f.width ?? 0) < 8) {
      // Calle de barrio (Fase 30): arboles de vereda y de jardin, ralos.
      const off = (f.width ?? 6) / 2 + 3.5;
      edge(f.path, [off, -off, off + 14, -off - 14], MINOR_STREET_STEP, 0.45);
    } else if (f.kind === "parking" && f.polygon) {
      edge([...f.path, f.path[0]], [6, -6], 13, 0.7);
    }
  }

  for (const f of features) {
    if (f.kind !== "parking" || !f.polygon || f.path.length < 3 || !f.path.some(inExt)) continue;
    parkingStripeLines(f.path, polygonArea(f.path)).forEach((row, i) => {
      if (i % 3 === 2) return; // pasillo
      const len = Math.hypot(row.b[0] - row.a[0], row.b[1] - row.a[1]);
      const ux = (row.b[0] - row.a[0]) / len, uy = (row.b[1] - row.a[1]) / len;
      for (let n = 0; (n + 1) * CAR_PITCH < len; n++) {
        const d = n * CAR_PITCH + 1.3;
        const x = row.a[0] + ux * d, y = row.a[1] + uy * d;
        if (hash01(n, Math.round(x + y), 4) > CAR_FILL) continue;
        // Las cuatro esquinas dentro del lote y lejos de edificios y calles.
        const fits = [[-1.2, -2.4], [1.2, -2.4], [1.2, 2.4], [-1.2, 2.4]].every(([s, t]) =>
          pointInPolygon(x + ux * s - uy * t, y + uy * s + ux * t, f.path));
        if (!fits || blocked(built, x, y) || !inExt([x, y])) continue;
        plan.cars.push({ x, y, ang: Math.atan2(ux, -uy) + (hash01(n, i, 5) < 0.5 ? Math.PI : 0), tone: hash01(n, i * 31, 6) });
      }
    });
  }
  for (const f of features) {
    if (f.kind !== "apron" || !f.polygon) continue;
    const ring: Pt[] = [...f.path, f.path[0]];
    const cum = cumOf(ring), len = cum[cum.length - 1];
    for (let d = MAST_STEP / 2; d < len; d += MAST_STEP) {
      const p = along(ring, cum, d);
      for (const side of [1, -1]) {
        const x = p.x - p.uy * 5 * side, y = p.y + p.ux * 5 * side;
        // Afuera de la plataforma y con lugar; el brazo mira hacia adentro.
        if (!inExt([x, y]) || pointInPolygon(x, y, f.path) || blocked(soft, x, y)) continue;
        plan.masts.push({ x, y, ang: Math.atan2(-p.ux * side, p.uy * side) });
        break;
      }
    }
  }

  const stands = features.filter((f) => f.kind === "parking_position").map((f) => f.path[0]);
  for (const f of features) {
    const service = f.kind === "service";
    if ((!service && f.kind !== "road") || f.path.length < 2 || !f.path.some(inExt)) continue;
    // Fase 32: solo avenidas y autopistas llevan autos (secundaria y mas,
    // 11 m o mas). Las terciarias y calles de barrio quedan quietas: con
    // ellas Carrasco tenia 470 carriles y el aeropuerto parecia un atasco.
    if (!service && (f.width ?? 8) < CAR_MIN_WIDTH_M) continue;
    const rawCum = cumOf(f.path);
    const rawLen = rawCum[rawCum.length - 1];
    if (rawLen < 120) continue;
    if (service && !stands.some((s) => f.path.some((p) => Math.hypot(p[0] - s[0], p[1] - s[1]) < SERVICE_NEAR_STAND_M))) continue;
    // Los camiones de rampa no circulan por taxiways, pistas ni encima
    // de un stand: ahi estan los aviones. Se queda el tramo libre mas largo.
    let path = f.path;
    if (service) {
      let best: Pt[] = [];
      let run: Pt[] = [];
      const flush = () => {
        if (run.length > best.length) best = run;
        run = [];
      };
      for (let d = 0; d <= rawLen; d += 8) {
        const p = along(f.path, rawCum, Math.min(rawLen, d));
        if (!inExt([p.x, p.y]) || airside(p.x, p.y) || standClear(p.x, p.y)) flush();
        else run.push([p.x, p.y]);
      }
      flush();
      if (best.length < 8) continue;
      path = best;
    } else if (f.path.some((p) => !inExt(p))) {
      path = f.path.filter(inExt);
      if (path.length < 2) continue;
    }
    const cum = cumOf(path), len = cum[cum.length - 1];
    if (len < 80) continue;
    const w = f.width ?? 8;
    const add = (off: number, dir: 1 | -1) => plan.lanes.push({
      path, cum, len, off, dir, truck: service, mps: service ? 7 : w >= 20 ? 20 : 12,
      ...(elevatedRoad(f) && len >= MIN_BRIDGE_M ? { bridge: true } : {}),
    });
    // Autopista y avenida: carriles en el sentido de la via de OSM. El resto,
    // doble mano por la derecha (off positivo = izquierda del sentido).
    // Las de servicio, un solo vehiculo de rampa por sentido alternado.
    if (service) add(0, plan.lanes.length % 2 ? 1 : -1);
    else if (w >= 20) for (const k of [-1, 1]) add((k * w) / 6, 1);
    else { add(-w / 4, 1); add(w / 4, -1); }
  }

  const rails = joinLines(features.filter((f) => f.kind === "rail" && f.bridge && f.path.length >= 2).map((f) => f.path))
    .map((path) => path.filter(inExt))
    .filter((path) => path.length >= 2)
    .map((path) => { const cum = cumOf(path); return { path, cum, len: cum[cum.length - 1] }; })
    .filter((r) => r.len > 900).sort((a, b) => b.len - a.len).slice(0, 2);
  const station = stationOf(features);
  for (const r of rails) {
    let stop: number | null = null;
    if (station) {
      const mx = (station.a[0] + station.b[0]) / 2, my = (station.a[1] + station.b[1]) / 2;
      let best = 40;
      for (let d = 0; d < r.len; d += 5) {
        const p = along(r.path, r.cum, d), q = Math.hypot(p.x - mx, p.y - my);
        if (q < best) { best = q; stop = d; }
      }
    }
    plan.trains.push({ ...r, stop });
  }
  return plan;
}

// ---------- tren ----------

const TRAIN_MPS = 16;
const TRAIN_ACC = 1;
const DWELL_S = 30;
const HEADWAY_S = 360;
export const TRAIN_LEN = 138;

// Centro del tren (m desde el comienzo de la via) en el instante t; sale de
// cuadro por las dos puntas. Con parada, frena y arranca con TRAIN_ACC.
export function trainAt(line: { len: number; stop: number | null }, t: number): number {
  const from = -TRAIN_LEN, to = line.len + TRAIN_LEN;
  const brake = (TRAIN_MPS * TRAIN_MPS) / (2 * TRAIN_ACC), slow = TRAIN_MPS / TRAIN_ACC;
  let s = ((t % HEADWAY_S) + HEADWAY_S) % HEADWAY_S;
  if (line.stop === null) return Math.min(to, from + s * TRAIN_MPS);
  const cruise = (line.stop - brake - from) / TRAIN_MPS;
  if (s < cruise) return from + s * TRAIN_MPS;
  s -= cruise;
  if (s < slow) return line.stop - brake + TRAIN_MPS * s - (TRAIN_ACC * s * s) / 2;
  s -= slow;
  if (s < DWELL_S) return line.stop;
  s -= DWELL_S;
  if (s < slow) return line.stop + (TRAIN_ACC * s * s) / 2;
  return Math.min(to, line.stop + brake + (s - slow) * TRAIN_MPS);
}
