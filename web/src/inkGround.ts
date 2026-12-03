// Marcas de suelo de la vista de tinta (Fase 20). Todo sale de la geometria
// OSM: groundLayer.ts llama a cada paso en su orden de capas.
import { INK_LINE, type INK_DAY } from "./palette";
import { offsetPolyline } from "./roads";
import { distToPolygon, pointInPolygon, type Pt } from "./terminalFront";
import type { GeoFeature } from "./types";

// Desde esta resolucion (px/m) se dibuja el detalle de los tiles finos.
export const INK_FINE_PPM = 5;
const TAXI_W = 18;
const RUNWAY_W = 45;

export interface InkGround {
  ctx: CanvasRenderingContext2D;
  toScreen: (x: number, y: number) => [number, number];
  s: number; // px por metro
  ink: typeof INK_DAY;
  hits: (path: Pt[]) => boolean;
}

const widthOf = (f: GeoFeature, def: number) => (f.width && f.width > 0 ? f.width : def);

function trace(g: InkGround, path: Pt[]) {
  path.forEach(([x, y], i) => {
    const [sx, sy] = g.toScreen(x, y);
    if (i === 0) g.ctx.moveTo(sx, sy); else g.ctx.lineTo(sx, sy);
  });
}

function strokePaths(g: InkGround, paths: Pt[][], widthM: number, color: string, minPx = 0.7) {
  g.ctx.strokeStyle = color;
  g.ctx.lineWidth = Math.max(minPx, widthM * g.s);
  g.ctx.beginPath();
  for (const p of paths) trace(g, p);
  g.ctx.stroke();
}

// ---------- tramos de rodaje sobre hormigon ----------

export interface TaxiRun { path: Pt[]; concrete: boolean; w: number }
const runsCache = new WeakMap<GeoFeature[], Map<GeoFeature, TaxiRun[]>>();

// Parte cada rodaje en tramos dentro y fuera de plataforma: sobre hormigon
// no lleva asfalto, solo la linea.
export function taxiRuns(all: GeoFeature[]): Map<GeoFeature, TaxiRun[]> {
  const hit = runsCache.get(all);
  if (hit) return hit;
  const aprons = all.filter((f) => f.kind === "apron" && f.polygon);
  const out = new Map<GeoFeature, TaxiRun[]>();
  for (const f of all) {
    if (f.kind !== "taxiway" || f.polygon || f.path.length < 2) continue;
    const runs: TaxiRun[] = [];
    for (let i = 0; i + 1 < f.path.length; i++) {
      const [a, b] = [f.path[i], f.path[i + 1]];
      const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      const concrete = aprons.some((p) => pointInPolygon(mx, my, p.path));
      const last = runs[runs.length - 1];
      if (last && last.concrete === concrete) last.path.push(b);
      else runs.push({ path: [a, b], concrete, w: widthOf(f, TAXI_W) });
    }
    out.set(f, runs);
  }
  runsCache.set(all, out);
  return out;
}

export function drawInkTaxiways(g: InkGround, runs: TaxiRun[], polys: GeoFeature[], lines: boolean) {
  const { ctx, s, ink } = g;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.fillStyle = ink.taxiway;
  for (const f of polys) {
    ctx.beginPath();
    trace(g, f.path);
    ctx.closePath();
    ctx.fill();
  }
  const slate = runs.filter((r) => !r.concrete);
  // Cada pase traza TODAS las bandas: queda el contorno de la union y los
  // cruces salen limpios.
  const pass = (inset: number, color: string) => {
    for (const w of new Set(slate.map((r) => r.w))) {
      strokePaths(g, slate.filter((r) => r.w === w).map((r) => r.path), w - inset, color, 1);
    }
  };
  pass(0, ink.taxiway);
  if (s >= 2) {
    pass(2, ink.taxiCenter);
    pass(2.6, ink.taxiway);
    pass(3.2, ink.taxiCenter);
    pass(3.8, ink.taxiway);
  }
  if (!lines) return;
  const concrete = runs.filter((r) => r.concrete).map((r) => r.path);
  const slatePaths = slate.map((r) => r.path);
  if (s >= INK_FINE_PPM) {
    strokePaths(g, concrete, 1.5, INK_LINE);
    strokePaths(g, concrete, 1.0, ink.taxiCenter);
    strokePaths(g, concrete, 0.4, INK_LINE);
    strokePaths(g, slatePaths, 1.0, ink.taxiCenter);
    strokePaths(g, slatePaths, 0.4, ink.taxiway);
  } else {
    strokePaths(g, concrete, 1.8, INK_LINE, 1.4);
    strokePaths(g, [...concrete, ...slatePaths], 0.9, ink.taxiCenter, 0.8);
  }
}

// ---------- islas pintadas ----------

const ISLAND_CELL_M = 3;
export const ISLAND_MIN_M2 = 120;
export const ISLAND_MAX_M2 = 5000;
// Tramo horizontal [x0, x1, y] (esquina inferior) de una isla, agrandado
// una celda: el sobrante lo tapa el pavimento, que va encima.
export type IslandRun = [number, number, number];
export interface Island { minX: number; maxX: number; minY: number; maxY: number; runs: IslandRun[] }
const islandCache = new WeakMap<GeoFeature[], Island[]>();

// Marca en la grilla (celdas de C metros) lo que cubre una feature: el
// relleno si es poligono, la banda de semiancho r si es linea.
export function rasterize(
  grid: Uint8Array, W: number, H: number, x0: number, y0: number, C: number, f: GeoFeature, r: number
): void {
  if (f.polygon) {
    const ys = f.path.map((p) => p[1]);
    const jb = Math.min(H - 1, Math.floor((Math.max(...ys) - y0) / C));
    for (let j = Math.max(0, Math.floor((Math.min(...ys) - y0) / C)); j <= jb; j++) {
      const y = y0 + (j + 0.5) * C;
      const xs: number[] = [];
      for (let i = 0, k = f.path.length - 1; i < f.path.length; k = i++) {
        const [xa, ya] = f.path[i], [xb, yb] = f.path[k];
        if (ya > y !== yb > y) xs.push(xa + ((y - ya) * (xb - xa)) / (yb - ya));
      }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const i0 = Math.max(0, Math.ceil((xs[k] - x0) / C - 0.5));
        const i1 = Math.min(W - 1, Math.floor((xs[k + 1] - x0) / C - 0.5));
        for (let i = i0; i <= i1; i++) grid[j * W + i] = 1;
      }
    }
    return;
  }
  for (let n = 0; n + 1 < f.path.length; n++) {
    const [ax, ay] = f.path[n], [bx, by] = f.path[n + 1];
    const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - r - x0) / C)), i1 = Math.min(W - 1, Math.floor((Math.max(ax, bx) + r - x0) / C));
    const j0 = Math.max(0, Math.floor((Math.min(ay, by) - r - y0) / C)), j1 = Math.min(H - 1, Math.floor((Math.max(ay, by) + r - y0) / C));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const px = x0 + (i + 0.5) * C - ax, py = y0 + (j + 0.5) * C - ay;
      const t = Math.max(0, Math.min(1, (px * dx + py * dy) / l2));
      if (Math.hypot(px - t * dx, py - t * dy) <= r) grid[j * W + i] = 1;
    }
  }
}

// Isla: hueco chico encerrado por rodajes, pistas y plataformas.
export function paintedIslands(all: GeoFeature[]): Island[] {
  const hit = islandCache.get(all);
  if (hit) return hit;
  const pave = all.filter((f) => f.kind === "taxiway" || f.kind === "runway" || (f.kind === "apron" && f.polygon));
  const out: Island[] = [];
  islandCache.set(all, out);
  if (!pave.length) return out;
  const C = ISLAND_CELL_M;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of pave) for (const [x, y] of f.path) {
    x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
  }
  x0 -= 60; y0 -= 60;
  const W = Math.ceil((x1 + 60 - x0) / C), H = Math.ceil((y1 + 60 - y0) / C);
  const grid = new Uint8Array(W * H);
  for (const f of pave) rasterize(grid, W, H, x0, y0, C, f, widthOf(f, f.kind === "runway" ? RUNWAY_W : TAXI_W) / 2);
  const maxCells = ISLAND_MAX_M2 / (C * C);
  const stack: number[] = [];
  for (let s0 = 0; s0 < grid.length; s0++) {
    if (grid[s0]) continue;
    const cells: number[] = [];
    let border = false;
    stack.push(s0);
    grid[s0] = 2;
    while (stack.length) {
      const c = stack.pop()!;
      if (cells.length <= maxCells) cells.push(c);
      const i = c % W, j = (c - i) / W;
      if (i === 0 || j === 0 || i === W - 1 || j === H - 1) border = true;
      for (const [n, ok] of [[c - 1, i > 0], [c + 1, i < W - 1], [c - W, j > 0], [c + W, j < H - 1]] as const) {
        if (ok && !grid[n]) { grid[n] = 2; stack.push(n); }
      }
    }
    if (border || cells.length > maxCells || cells.length * C * C < ISLAND_MIN_M2) continue;
    cells.sort((a, b) => a - b);
    const isl: Island = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity, runs: [] };
    for (let k = 0; k < cells.length;) {
      let e = k;
      while (e + 1 < cells.length && cells[e + 1] === cells[e] + 1) e++;
      const i = cells[k] % W, j = Math.floor(cells[k] / W);
      const run: IslandRun = [x0 + (i - 1) * C, x0 + (i + (e - k) + 2) * C, y0 + (j - 1) * C];
      isl.runs.push(run);
      isl.minX = Math.min(isl.minX, run[0]); isl.maxX = Math.max(isl.maxX, run[1]);
      isl.minY = Math.min(isl.minY, run[2]); isl.maxY = Math.max(isl.maxY, run[2] + 3 * C);
      k = e + 1;
    }
    out.push(isl);
  }
  return out;
}

export function drawInkIslands(g: InkGround, islands: Island[]) {
  const { ctx, s, ink, toScreen } = g;
  for (const isl of islands) {
    if (!g.hits([[isl.minX, isl.minY], [isl.maxX, isl.maxY]])) continue;
    ctx.save();
    ctx.beginPath();
    for (const [a, b, y] of isl.runs) {
      const [sx, sy] = toScreen(a, y + 3 * ISLAND_CELL_M);
      ctx.rect(sx, sy, (b - a) * s, 3 * ISLAND_CELL_M * s);
    }
    ctx.clip();
    const [tx, ty] = toScreen(isl.minX, isl.maxY);
    ctx.fillStyle = ink.island;
    ctx.fillRect(tx, ty, (isl.maxX - isl.minX) * s, (isl.maxY - isl.minY) * s);
    // Rayas ancladas al mundo: coinciden de un tile al otro.
    ctx.strokeStyle = ink.islandStripe;
    ctx.lineWidth = Math.max(0.6, 2.2 * s);
    ctx.lineCap = "butt";
    ctx.beginPath();
    const P = 6;
    for (let k = Math.floor((isl.minX + isl.minY) / P); k * P <= isl.maxX + isl.maxY; k++) {
      const [ax, ay] = toScreen(k * P - isl.minY, isl.minY);
      const [bx, by] = toScreen(k * P - isl.maxY, isl.maxY);
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    }
    ctx.stroke();
    ctx.restore();
  }
}

// ---------- calles de servicio, tren, cruces, lotes ----------

export function drawInkServiceRoads(g: InkGround, features: GeoFeature[]) {
  const { ctx, s, ink } = g;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  const list = features.filter((f) => g.hits(f.path));
  const widths = [...new Set(list.map((f) => widthOf(f, 6)))];
  for (const [inset, color] of [[-0.8, `${INK_LINE}66`], [0, ink.serviceRoadEdge], [0.7, ink.serviceRoad]] as const) {
    for (const w of widths) {
      strokePaths(g, list.filter((f) => widthOf(f, 6) === w).map((f) => f.path), w - inset, color, inset > 0 ? 0.8 : 1);
    }
  }
  if (s < 2) return;
  ctx.lineCap = "butt";
  ctx.setLineDash([3 * s, 4 * s]);
  strokePaths(g, list.map((f) => f.path), 0.2, ink.roadDash);
  ctx.setLineDash([]);
}

export function drawInkRail(g: InkGround, features: GeoFeature[]) {
  const { ctx, s, ink } = g;
  const list = features.filter((f) => g.hits(f.path));
  ctx.lineJoin = "round";
  ctx.lineCap = "butt";
  const decks = list.filter((f) => f.bridge).map((f) => f.path);
  strokePaths(g, decks, 5.4, `${INK_LINE}99`, 1);
  strokePaths(g, decks, 4.6, ink.curb, 1);
  strokePaths(g, list.filter((f) => !f.bridge).map((f) => f.path), 4.2, ink.parking, 1);
  if (s < 2) return;
  ctx.setLineDash([0.35 * s, 0.55 * s]);
  strokePaths(g, list.map((f) => f.path), 2.6, `${INK_LINE}77`);
  ctx.setLineDash([]);
  for (const off of [-0.75, 0.75]) strokePaths(g, list.map((f) => offsetPolyline(f.path, off)), 0.18, INK_LINE);
}

export function drawInkCrossings(g: InkGround, features: GeoFeature[]) {
  if (g.s < 2) return;
  g.ctx.lineCap = "butt";
  g.ctx.setLineDash([0.6 * g.s, 0.6 * g.s]);
  strokePaths(g, features.filter((f) => g.hits(f.path)).map((f) => f.path), 3, g.ink.runwayMark);
  g.ctx.setLineDash([]);
}

// Boxes de estacionamiento: ticks cada 2,6 m sobre dos de cada tres filas
// (la tercera es el pasillo). El que llama ya recorto al lote.
export function drawInkParkingBays(g: InkGround, rows: { a: Pt; b: Pt }[]) {
  if (g.s < 2) return;
  g.ctx.lineCap = "butt";
  g.ctx.setLineDash([0.14 * g.s, 2.46 * g.s]);
  strokePaths(g, rows.filter((_, i) => i % 3 !== 2).map((r) => [r.a, r.b]), 4.6, g.ink.parkingStripe);
  g.ctx.setLineDash([]);
}

// ---------- barras de espera ----------

// La pista queda a la izquierda de a->b: de ese lado van las dos lineas
// cortadas; del lado del que espera, las dos continuas.
export function drawInkHolds(g: InkGround, features: GeoFeature[]) {
  const { ctx, s, ink } = g;
  ctx.lineCap = "butt";
  for (const f of features) {
    if (!g.hits(f.path)) continue;
    strokePaths(g, [f.path], 4.4, INK_LINE, 1.5);
    if (s < 2) { strokePaths(g, [f.path], 1.8, ink.taxiCenter, 0.8); continue; }
    for (const off of [-1.6, -0.6]) strokePaths(g, [offsetPolyline(f.path, off)], 0.55, ink.taxiCenter);
    ctx.setLineDash([0.9 * s, 0.9 * s]);
    for (const off of [0.6, 1.6]) strokePaths(g, [offsetPolyline(f.path, off)], 0.55, ink.taxiCenter);
    ctx.setLineDash([]);
  }
}

// ---------- puestos ----------

// room: metros libres delante de la marca hasta el primer edificio (tope
// ROOM_MAX_M). El renderer lo usa para que el morro de un avion grande no
// entre al edificio (Fase 28).
export interface StandBox { corners: [Pt, Pt, Pt, Pt]; mid: Pt; nose: Pt; ux: number; uy: number; half: number; room: number }
const boxCache = new WeakMap<GeoFeature[], StandBox[]>();
export const ROOM_MAX_M = 40;
// Sin edificio a esta distancia el puesto es remoto: la trompa mira lejos
// del rodaje, por donde entra el avion (Fase 28).
const REMOTE_GAP_M = 60;

const segDist = (p: Pt, a: Pt, b: Pt) => {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
};

// Caja del puesto: a lo largo de la linea de guia, con la trompa del lado
// del edificio mas cercano y el ancho que dejan libre los vecinos.
export function standBoxes(all: GeoFeature[]): StandBox[] {
  const hit = boxCache.get(all);
  if (hit) return hit;
  const stands = all.filter((f) => f.kind === "parking_position" && f.path.length >= 2);
  const walls = all.filter((f) => f.polygon && f.path.length >= 3 && (f.kind === "terminal" || f.kind === "building" || f.kind === "hangar"))
    .map((w) => {
      const xs = w.path.map((p) => p[0]), ys = w.path.map((p) => p[1]);
      return { path: w.path, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
    });
  const taxi = all.filter((f) => f.kind === "taxiway" && !f.polygon && f.path.length >= 2);
  const mids = stands.map((f) => f.path[Math.floor(f.path.length / 2)]);
  const out: StandBox[] = [];
  const nearWalls = (p: Pt, r: number) => walls.filter((w) =>
    p[0] > w.box[0] - r && p[0] < w.box[2] + r && p[1] > w.box[1] - r && p[1] < w.box[3] + r);
  const taxiGap = (p: Pt) => taxi.reduce((d, f) =>
    Math.min(d, f.path.reduce((e, q, i) => (i ? Math.min(e, segDist(p, f.path[i - 1], q)) : e), Infinity)), Infinity);
  stands.forEach((f, n) => {
    const gap = (p: Pt) => nearWalls(p, 400).reduce((d, w) => Math.min(d, distToPolygon(p, w.path)), Infinity);
    let path = f.path;
    const g0 = gap(path[0]), g1 = gap(path[path.length - 1]);
    if (Math.min(g0, g1) > REMOTE_GAP_M) {
      // Remoto: la trompa es la punta mas lejos del rodaje.
      if (taxiGap(path[0]) > taxiGap(path[path.length - 1])) path = [...path].reverse();
    } else if (g0 < g1) path = [...path].reverse();
    const nose = path[path.length - 1], prev = path[path.length - 2];
    const l = Math.hypot(nose[0] - prev[0], nose[1] - prev[1]);
    if (l < 1) return;
    const ux = (nose[0] - prev[0]) / l, uy = (nose[1] - prev[1]) / l;
    let near = 44;
    mids.forEach((m, k) => {
      const d = Math.hypot(m[0] - mids[n][0], m[1] - mids[n][1]);
      if (k !== n && d > 8) near = Math.min(near, d);
    });
    const half = Math.max(9, near / 2 - 2);
    const at = (along: number, side: number): Pt =>
      [nose[0] + ux * along - uy * side, nose[1] + uy * along + ux * side];
    const back = -Math.max(26, Math.min(52, half * 2.2));
    const ahead = nearWalls(nose, ROOM_MAX_M);
    let room = ROOM_MAX_M;
    for (let d = 0; d < ROOM_MAX_M && ahead.length; d += 0.5) {
      const p = at(d, 0);
      if (ahead.some((w) => pointInPolygon(p[0], p[1], w.path))) { room = d; break; }
    }
    out.push({ corners: [at(4, half), at(4, -half), at(back, -half), at(back, half)], mid: mids[n], nose, ux, uy, half, room });
  });
  boxCache.set(all, out);
  return out;
}

export function drawInkStandBoxes(g: InkGround, boxes: StandBox[]) {
  const { ctx, s, ink } = g;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  for (const b of boxes) {
    if (!g.hits(b.corners)) continue;
    const loop: Pt[] = [...b.corners, b.corners[0]];
    strokePaths(g, [loop], 1.1, ink.runwayMark);
    strokePaths(g, [loop], 0.55, ink.serviceMark);
    if (s < INK_FINE_PPM) continue;
    // Zona roja rayada del equipo, a los lados de la trompa.
    const c0 = b.half * 0.55, c1 = b.half - 1;
    if (c1 - c0 < 2) continue;
    for (const side of [1, -1]) {
      const p = (along: number, off: number): Pt =>
        [b.nose[0] + b.ux * along - b.uy * off * side, b.nose[1] + b.uy * along + b.ux * off * side];
      const quad = [p(3, c0), p(3, c1), p(-7, c1), p(-7, c0)];
      ctx.save();
      ctx.beginPath();
      trace(g, quad);
      ctx.closePath();
      ctx.clip();
      const hatch: Pt[][] = [];
      for (let k = -12; k < 16; k += 1.6) hatch.push([p(3 - k, c0), p(3 - k - (c1 - c0), c1)]);
      strokePaths(g, hatch, 0.28, ink.serviceMark);
      ctx.restore();
      strokePaths(g, [[...quad, quad[0]]], 0.28, ink.serviceMark);
    }
  }
}

// ---------- pista ----------

// Designador de cada punta [a, b]: el numero es el rumbo con que se entra por
// ella. El orden de las puntas en OSM no siempre sigue al del ref.
export function runwayEndLabels(ref: string | null, ux: number, uy: number): [string, string] {
  const [p = "", q = p] = (ref ?? "").split("/").map((r) => r.trim());
  const heading = (Math.atan2(ux, uy) * 180) / Math.PI;
  const diff = Math.abs(((parseInt(p, 10) * 10 - heading + 540) % 360) - 180);
  return diff > 90 ? [q, p] : [p, q];
}

export function drawInkRunwayMarks(g: InkGround, f: GeoFeature, a: Pt, b: Pt) {
  const { ctx, s, ink, toScreen } = g;
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len < 300) return;
  const ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len;
  const w = widthOf(f, RUNWAY_W);
  const at = (d: number, off: number): Pt => [a[0] + ux * d - uy * off, a[1] + uy * d + ux * off];
  ctx.lineCap = "butt";
  strokePaths(g, [[at(0, w / 2 - 1.5), at(len, w / 2 - 1.5)], [at(0, 1.5 - w / 2), at(len, 1.5 - w / 2)]], 0.9, ink.runwayMark, 0.6);
  if (s < 0.25) return;
  const dashes: Pt[][] = [];
  for (let d = 110; d + 36 < len - 110; d += 60) dashes.push([at(d, 0), at(d + 36, 0)]);
  strokePaths(g, dashes, 0.9, ink.runwayMark, 0.8);
  const bars: Pt[][] = [], blocks: Pt[][] = [];
  for (const end of [0, 1]) {
    const q = (d: number, off: number) => (end === 0 ? at(d, off) : at(len - d, -off));
    const n = w >= 40 ? 6 : 4;
    for (const side of [1, -1]) {
      for (let i = 0; i < n; i++) {
        const off = side * (2.6 + (i * (w / 2 - 6)) / (n - 1));
        bars.push([q(6, off), q(50, off)]);
      }
      blocks.push([q(310, side * 10.5), q(355, side * 10.5)]);
      for (const [d, k] of [[155, 3], [460, 2], [610, 1]]) {
        for (let i = 0; i < k; i++) bars.push([q(d, side * (9 + i * 3.2)), q(d + 22, side * (9 + i * 3.2))]);
      }
    }
  }
  strokePaths(g, bars, 1.8, ink.runwayMark, 0.6);
  strokePaths(g, blocks, 6.5, ink.runwayMark, 1);
  const refs = runwayEndLabels(f.ref, ux, uy);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = ink.runwayMark;
  for (const end of [0, 1]) {
    const label = refs[end];
    const num = label.replace(/\D+$/, ""), letter = label.slice(num.length);
    const put = (text: string, d: number, size: number) => {
      const p = end === 0 ? at(d, 0) : at(len - d, 0);
      const q = end === 0 ? at(d + 5, 0) : at(len - d - 5, 0);
      const [sx, sy] = toScreen(p[0], p[1]), [tx, ty] = toScreen(q[0], q[1]);
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(Math.atan2(ty - sy, tx - sx) + Math.PI / 2);
      ctx.font = `700 ${size * s}px Arial, sans-serif`;
      ctx.fillText(text, 0, 0);
      ctx.restore();
    };
    if (letter) put(letter, 62, 16);
    if (num) put(num, letter ? 80 : 68, 20);
  }
}
