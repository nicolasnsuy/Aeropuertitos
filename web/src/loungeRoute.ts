// Rutas de mobile lounges que no atraviesan edificios (Fase 19,
// item 2): "el people mover no puede atravesar un edificio, tiene
// que ir por las calles". Las rutas de la Fase 8.3 eran la recta
// entre docks con un desvio si cruzaba una PISTA, pero nada les
// impedia cortar por encima de una terminal o un edificio de
// plataforma (los docks estan a 16 m del borde y las rectas entre
// concourses pasan sobre el complejo).
//
// Solucion: una grilla de navegacion rasterizada UNA vez por
// geometria (nunca por frame) y A* entre dock y dock, con cache por
// par en la flota:
//  - PASABLE: poligonos de plataforma (apron), calles de rodaje
//    (taxiway, trazo con su ancho) y caminos (road, trazo) — el
//    lounge circula por superficies de rodaje y vias de servicio.
//  - BLOQUEADO (pisa lo pasable): edificios (building/terminal/
//    hangar) inflados por INFLATE_M (media manga del lounge +
//    margen), y las franjas de pista (la regla historica: un lounge
//    no cruza pistas).
//  - A* 8-direcciones sin corte de esquinas en diagonal, y despues
//    un acortado por linea de vista muestreando la misma grilla
//    (el atajo tambien queda sobre superficie pasable y fuera de
//    los edificios).
// Si un par no tiene ruta en la grilla (o la geometria no trae
// plataformas), route() devuelve null y la flota cae a la ruta
// historica de lounges.ts (recta con desvio de pista).
//
// Todo puro: la grilla es un Uint8Array y los caminos se devuelven
// como polilineas en metros locales.

import type { GeoFeature } from "./types";
import { distToPolygon, pointInPolygon, type Pt } from "./terminalFront";
import { hitsAnyAircraft, type ClearAircraft } from "./vehicleClear";

export type { Pt };

export const LOUNGE_ROUTE = {
  CELL_M: 8,
  // Inflado de edificios: media manga del lounge (2,25 m) + margen.
  // Fase 32: 7 m, los modelos de IAD salen algo mas anchos que la huella.
  INFLATE_M: 7,
  // Fase 32: zona de puertas. A menos de GATE_ZONE_M de un stand estan
  // la manga y el avion estacionado: se puede pasar (los docks estan
  // ahi) pero cuesta GATE_COST veces mas, y el atajo en linea recta no la
  // cruza salvo a GATE_EXIT_M del origen o del destino. Antes el lounge
  // iba pegado a la cara del concourse, por encima de mangas y aviones.
  GATE_ZONE_M: 55,
  GATE_COST: 8,
  GATE_EXIT_M: 70,
  // Huella de un avion en stand, mas la media manga del lounge. El
  // people mover rodea; no cruza el fuselaje ni el ala.
  STAND_ALONG_M: 32,
  STAND_ACROSS_M: 26,
  // Margen de bloqueo alrededor de la centerline de pista, ademas
  // de su media manga (la regla de la Fase 8.3 era 30 m sobre la
  // media manga para las rectas; en grilla alcanza con que la
  // franja quede fuera del area de plataformas).
  RUNWAY_BLOCK_EXTRA_M: 12,
  // Radio de busqueda de la celda pasable mas cercana a un extremo.
  SNAP_CELLS: 15,
  // Dilatacion del pavimento antes de bloquear: las superficies
  // OSM son aproximadas y entre el borde de un apron y la
  // centerline de la taxilane vecina quedan franjas sin mapear
  // (medido en KIAD: ~15 m frente a la terminal principal) que en
  // la placa real son pavimento continuo. Dilatar cierra esos
  // huecos; los bloqueos se aplican DESPUES y siempre ganan, asi
  // que ningun edificio ni pista queda franqueable por esto.
  DILATE_M: 16,
  // La grilla cubre plataformas + stands + taxiways expandidos.
  BBOX_PAD_M: 160,
} as const;

const BUILDING_KINDS = new Set(["building", "terminal", "hangar"]);

export interface LoungeRouter {
  route(from: Pt, to: Pt, blockers?: readonly ClearAircraft[]): Pt[] | null;
  // Diagnostico (tests/README): celdas pasables y dimensiones.
  passableCells: number;
  cols: number;
  rows: number;
  cellM: number;
}

class GridRouter implements LoungeRouter {
  passableCells = 0;
  cols = 0;
  rows = 0;
  cellM = LOUNGE_ROUTE.CELL_M;
  private grid = new Uint8Array(0);
  // Celdas tapadas por aviones en tierra durante un solo route().
  private blockMask: Uint8Array | null = null;
  private blockers: readonly ClearAircraft[] = [];
  private originX = 0;
  private originY = 0;

  constructor(features: GeoFeature[]) {
    this.build(features);
  }

  private build(features: GeoFeature[]): void {
    const C = LOUNGE_ROUTE.CELL_M;
    // Bbox util: plataformas, stands y taxiways (las features
    // lejanas — rutas de acceso, agua, bosque — no son territorio
    // de lounges y harian la grilla enorme).
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    const grow = (x: number, y: number) => {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    };
    let any = false;
    for (const f of features) {
      if (f.kind === "apron" || f.kind === "taxiway" || f.kind === "parking_position") {
        for (const [x, y] of f.path) { grow(x, y); any = true; }
      }
    }
    if (!any) return;
    const P = LOUNGE_ROUTE.BBOX_PAD_M;
    this.originX = Math.floor((minX - P) / C) * C;
    this.originY = Math.floor((minY - P) / C) * C;
    this.cols = Math.ceil((maxX + P - this.originX) / C);
    this.rows = Math.ceil((maxY + P - this.originY) / C);
    const grid = new Uint8Array(this.cols * this.rows);
    this.grid = grid;
    const idx = (cx: number, cy: number) => cy * this.cols + cx;
    const cellCenter = (cx: number, cy: number): Pt => [
      this.originX + (cx + 0.5) * C,
      this.originY + (cy + 0.5) * C,
    ];

    // --- pasable: plataformas (relleno scanline) ---
    const fillPolygon = (path: Pt[]) => {
      let pMinY = Infinity, pMaxY = -Infinity, pMinX = Infinity, pMaxX = -Infinity;
      for (const [x, y] of path) {
        if (y < pMinY) pMinY = y;
        if (y > pMaxY) pMaxY = y;
        if (x < pMinX) pMinX = x;
        if (x > pMaxX) pMaxX = x;
      }
      const r0 = Math.max(0, Math.floor((pMinY - this.originY) / C));
      const r1 = Math.min(this.rows - 1, Math.floor((pMaxY - this.originY) / C));
      const xs: number[] = [];
      for (let r = r0; r <= r1; r++) {
        const y = this.originY + (r + 0.5) * C;
        xs.length = 0;
        for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
          const [xi, yi] = path[i];
          const [xj, yj] = path[j];
          if ((yi > y) !== (yj > y)) {
            xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
          }
        }
        if (xs.length < 2) continue;
        xs.sort((a, b) => a - b);
        for (let k = 0; k + 1 < xs.length; k += 2) {
          const c0 = Math.max(0, Math.ceil((xs[k] - this.originX) / C - 0.5));
          const c1 = Math.min(this.cols - 1, Math.floor((xs[k + 1] - this.originX) / C - 0.5));
          for (let c = c0; c <= c1; c++) grid[idx(c, r)] = 1;
        }
      }
    };
    // --- pasable: trazos (taxiways y caminos) ---
    const stroke = (path: Pt[], radiusM: number, value: number) => {
      for (let s = 1; s < path.length; s++) {
        const [ax, ay] = path[s - 1];
        const [bx, by] = path[s];
        const c0 = Math.max(0, Math.floor((Math.min(ax, bx) - radiusM - this.originX) / C));
        const c1 = Math.min(this.cols - 1, Math.floor((Math.max(ax, bx) + radiusM - this.originX) / C));
        const r0 = Math.max(0, Math.floor((Math.min(ay, by) - radiusM - this.originY) / C));
        const r1 = Math.min(this.rows - 1, Math.floor((Math.max(ay, by) + radiusM - this.originY) / C));
        const dx = bx - ax;
        const dy = by - ay;
        const len2 = dx * dx + dy * dy;
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const [px, py] = cellCenter(c, r);
            let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
            t = Math.max(0, Math.min(1, t));
            const d = Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
            if (d <= radiusM) grid[idx(c, r)] = value;
          }
        }
      }
    };

    for (const f of features) {
      if (f.kind === "apron" && f.polygon && f.path.length >= 3) {
        fillPolygon(f.path);
      }
    }
    for (const f of features) {
      if (f.kind === "taxiway" && f.path.length >= 2) {
        stroke(f.path, (f.width && f.width > 0 ? f.width : 15) / 2 + 3, 1);
      } else if (f.kind === "road" && f.path.length >= 2) {
        stroke(f.path, (f.width && f.width > 0 ? f.width : 7) / 2 + 2, 1);
      }
    }
    // --- dilatacion del pavimento (BFS multifuente acotada a
    // DILATE_M) ANTES de bloquear: cierra las franjas sin mapear
    // entre superficies vecinas; los bloqueos de abajo ganan ---
    {
      const cols = this.cols;
      const rows = this.rows;
      const maxSteps = Math.ceil(LOUNGE_ROUTE.DILATE_M / C);
      const dist = new Int16Array(cols * rows).fill(-1);
      const queue: number[] = [];
      for (let i = 0; i < grid.length; i++) {
        if (grid[i] === 1) {
          dist[i] = 0;
          queue.push(i);
        }
      }
      for (let head = 0; head < queue.length; head++) {
        const cur = queue[head];
        const d = dist[cur];
        if (d >= maxSteps) continue;
        const c = cur % cols;
        const r = (cur - c) / cols;
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            if (dr === 0 && dc === 0) continue;
            const nc = c + dc;
            const nr = r + dr;
            if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
            const ni = nr * cols + nc;
            if (dist[ni] !== -1) continue;
            const stepM = (dr !== 0 && dc !== 0 ? Math.SQRT2 : 1) * C;
            if (d * C + stepM > LOUNGE_ROUTE.DILATE_M + C * 0.5) continue;
            dist[ni] = d + 1;
            grid[ni] = 1;
            queue.push(ni);
          }
        }
      }
    }
    // --- bloqueado: edificios inflados ---
    for (const f of features) {
      if (!BUILDING_KINDS.has(f.kind) || !f.polygon || f.path.length < 3) continue;
      const path = f.path;
      const INF = LOUNGE_ROUTE.INFLATE_M;
      let pMinX = Infinity, pMaxX = -Infinity, pMinY = Infinity, pMaxY = -Infinity;
      for (const [x, y] of path) {
        if (x < pMinX) pMinX = x;
        if (x > pMaxX) pMaxX = x;
        if (y < pMinY) pMinY = y;
        if (y > pMaxY) pMaxY = y;
      }
      const c0 = Math.max(0, Math.floor((pMinX - INF - this.originX) / C));
      const c1 = Math.min(this.cols - 1, Math.floor((pMaxX + INF - this.originX) / C));
      const r0 = Math.max(0, Math.floor((pMinY - INF - this.originY) / C));
      const r1 = Math.min(this.rows - 1, Math.floor((pMaxY + INF - this.originY) / C));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const i = idx(c, r);
          if (!grid[i]) continue;
          const p = cellCenter(c, r);
          if (pointInPolygon(p[0], p[1], path) || distToPolygon(p, path) <= INF) {
            grid[i] = 0;
          }
        }
      }
    }
    // --- bloqueado: franjas de pista ---
    for (const f of features) {
      if (f.kind === "runway" && f.path.length >= 2) {
        stroke(
          f.path,
          (f.width && f.width > 0 ? f.width : 45) / 2 + LOUNGE_ROUTE.RUNWAY_BLOCK_EXTRA_M,
          0
        );
      }
    }
    // --- zona de puertas (2 = pasable con costo) ---
    const Z = LOUNGE_ROUTE.GATE_ZONE_M;
    for (const f of features) {
      if (f.kind !== "parking_position" || !f.path.length) continue;
      const [sx, sy] = f.path[Math.floor(f.path.length / 2)];
      const c0 = Math.max(0, Math.floor((sx - Z - this.originX) / C));
      const c1 = Math.min(this.cols - 1, Math.floor((sx + Z - this.originX) / C));
      const r0 = Math.max(0, Math.floor((sy - Z - this.originY) / C));
      const r1 = Math.min(this.rows - 1, Math.floor((sy + Z - this.originY) / C));
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
        const i = idx(c, r);
        if (grid[i] !== 1) continue;
        const p = cellCenter(c, r);
        if (Math.hypot(p[0] - sx, p[1] - sy) <= Z) grid[i] = 2;
      }
    }
    // --- bloqueado: huella del avion en cada stand ---
    // Solo en campos con mobile lounges (IAD). En DCA los stands
    // forman un frente continuo y bloquearlos corta la plataforma.
    const loungeField = features.some(
      (f) => /main terminal/i.test(f.name ?? "") || /concourse/i.test(f.name ?? "")
    );
    for (const f of loungeField ? features : []) {
      if (f.kind !== "parking_position" || !f.path.length) continue;
      const mid = f.path[Math.floor(f.path.length / 2)];
      const a = f.path[0];
      const b = f.path[f.path.length - 1];
      let hx = b[0] - a[0];
      let hy = b[1] - a[1];
      const hl = Math.hypot(hx, hy);
      if (hl < 1) {
        hx = 0;
        hy = 1;
      } else {
        hx /= hl;
        hy /= hl;
      }
      const along = LOUNGE_ROUTE.STAND_ALONG_M;
      const across = LOUNGE_ROUTE.STAND_ACROSS_M;
      const reach = Math.hypot(along, across);
      const c0 = Math.max(0, Math.floor((mid[0] - reach - this.originX) / C));
      const c1 = Math.min(this.cols - 1, Math.floor((mid[0] + reach - this.originX) / C));
      const r0 = Math.max(0, Math.floor((mid[1] - reach - this.originY) / C));
      const r1 = Math.min(this.rows - 1, Math.floor((mid[1] + reach - this.originY) / C));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const i = idx(c, r);
          if (!grid[i]) continue;
          const p = cellCenter(c, r);
          const dx = p[0] - mid[0];
          const dy = p[1] - mid[1];
          const da = dx * hx + dy * hy;
          const dc = dx * hy - dy * hx;
          if (Math.abs(da) <= along && Math.abs(dc) <= across) grid[i] = 0;
        }
      }
    }
    let count = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i]) count++;
    this.passableCells = count;
  }

  private cellOf(p: Pt): [number, number] {
    const C = LOUNGE_ROUTE.CELL_M;
    return [
      Math.floor((p[0] - this.originX) / C),
      Math.floor((p[1] - this.originY) / C),
    ];
  }

  private passable(cx: number, cy: number): boolean {
    if (cx < 0 || cy < 0 || cx >= this.cols || cy >= this.rows) return false;
    const i = cy * this.cols + cx;
    if (this.grid[i] < 1) return false;
    return !this.blockMask || this.blockMask[i] === 0;
  }

  private snap(p: Pt): [number, number] | null {
    const [cx, cy] = this.cellOf(p);
    if (this.passable(cx, cy)) return [cx, cy];
    const R = LOUNGE_ROUTE.SNAP_CELLS;
    for (let r = 1; r <= R; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (this.passable(cx + dx, cy + dy)) return [cx + dx, cy + dy];
        }
      }
    }
    return null;
  }

  // Linea de vista sobre la grilla: muestrea el tramo cada media
  // celda y exige celdas pasables (el atajo queda sobre superficie
  // y fuera de edificios, como el camino A*).
  private los(a: Pt, b: Pt, from: Pt, to: Pt): boolean {
    const C = LOUNGE_ROUTE.CELL_M;
    const E = LOUNGE_ROUTE.GATE_EXIT_M;
    const dist = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const steps = Math.max(1, Math.ceil(dist / (C / 2)));
    for (let s = 0; s <= steps; s++) {
      const k = s / steps;
      const x = a[0] + (b[0] - a[0]) * k, y = a[1] + (b[1] - a[1]) * k;
      const [cx, cy] = this.cellOf([x, y]);
      if (!this.passable(cx, cy)) return false;
      if (this.blockers.length && hitsAnyAircraft(x, y, this.blockers, 8)) return false;
      if (this.grid[cy * this.cols + cx] === 2 &&
        Math.hypot(x - from[0], y - from[1]) > E && Math.hypot(x - to[0], y - to[1]) > E) return false;
    }
    return true;
  }

  route(from: Pt, to: Pt, blockers: readonly ClearAircraft[] = []): Pt[] | null {
    if (!this.grid.length || !this.passableCells) return null;
    this.blockers = blockers;
    this.blockMask = blockers.length ? this.maskFor(blockers) : null;
    try {
      return this.routeOpen(from, to);
    } finally {
      this.blockMask = null;
      this.blockers = [];
    }
  }

  private maskFor(blockers: readonly ClearAircraft[]): Uint8Array {
    const mask = new Uint8Array(this.grid.length);
    const C = LOUNGE_ROUTE.CELL_M;
    for (const ac of blockers) {
      if (!ac.ground) continue;
      const reach = Math.hypot(ac.lengthM, ac.spanM) / 2 + 8;
      const c0 = Math.max(0, Math.floor((ac.x - reach - this.originX) / C));
      const c1 = Math.min(this.cols - 1, Math.floor((ac.x + reach - this.originX) / C));
      const r0 = Math.max(0, Math.floor((ac.y - reach - this.originY) / C));
      const r1 = Math.min(this.rows - 1, Math.floor((ac.y + reach - this.originY) / C));
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const i = r * this.cols + c;
          if (this.grid[i] < 1 || mask[i]) continue;
          const x = this.originX + (c + 0.5) * C;
          const y = this.originY + (r + 0.5) * C;
          if (hitsAnyAircraft(x, y, [ac], 8)) mask[i] = 1;
        }
      }
    }
    return mask;
  }

  private routeOpen(from: Pt, to: Pt): Pt[] | null {
    const start = this.snap(from);
    const goal = this.snap(to);
    if (!start || !goal) return null;
    const C = LOUNGE_ROUTE.CELL_M;
    const cols = this.cols;
    const total = cols * this.rows;
    const gScore = new Float64Array(total).fill(Infinity);
    const came = new Int32Array(total).fill(-1);
    const closed = new Uint8Array(total);
    const heap: number[] = [];
    const fScore = new Float64Array(total).fill(Infinity);
    const push = (i: number) => {
      heap.push(i);
      let c = heap.length - 1;
      while (c > 0) {
        const p = (c - 1) >> 1;
        if (fScore[heap[p]] <= fScore[heap[c]]) break;
        [heap[p], heap[c]] = [heap[c], heap[p]];
        c = p;
      }
    };
    const pop = (): number => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let c = 0;
        for (;;) {
          const l = 2 * c + 1;
          const r = l + 1;
          let m = c;
          if (l < heap.length && fScore[heap[l]] < fScore[heap[m]]) m = l;
          if (r < heap.length && fScore[heap[r]] < fScore[heap[m]]) m = r;
          if (m === c) break;
          [heap[m], heap[c]] = [heap[c], heap[m]];
          c = m;
        }
      }
      return top;
    };
    const hOf = (cx: number, cy: number): number => {
      const dx = Math.abs(cx - goal[0]);
      const dy = Math.abs(cy - goal[1]);
      return (Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy)) * C;
    };
    const startI = start[1] * cols + start[0];
    const goalI = goal[1] * cols + goal[0];
    gScore[startI] = 0;
    fScore[startI] = hOf(start[0], start[1]);
    push(startI);
    let found = false;
    while (heap.length) {
      const cur = pop();
      if (cur === goalI) {
        found = true;
        break;
      }
      if (closed[cur]) continue;
      closed[cur] = 1;
      const cx = cur % cols;
      const cy = (cur / cols) | 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = cx + dx;
          const ny = cy + dy;
          if (!this.passable(nx, ny)) continue;
          if (dx !== 0 && dy !== 0) {
            // Sin corte de esquinas: la diagonal exige los dos
            // vecinos ortogonales pasables.
            if (!this.passable(cx + dx, cy) || !this.passable(cx, cy + dy)) {
              continue;
            }
          }
          const ni = ny * cols + nx;
          if (closed[ni]) continue;
          const ng = gScore[cur] + (dx !== 0 && dy !== 0 ? Math.SQRT2 : 1) * C *
            (this.grid[ni] === 2 ? LOUNGE_ROUTE.GATE_COST : 1);
          if (ng < gScore[ni]) {
            gScore[ni] = ng;
            fScore[ni] = ng + hOf(nx, ny);
            came[ni] = cur;
            push(ni);
          }
        }
      }
    }
    if (!found) return null;
    // Reconstruccion (celdas) y acortado por linea de vista.
    const cells: Pt[] = [];
    let cur = goalI;
    while (cur !== -1) {
      cells.push([
        this.originX + ((cur % cols) + 0.5) * C,
        this.originY + (((cur / cols) | 0) + 0.5) * C,
      ]);
      if (cur === startI) break;
      cur = came[cur];
    }
    cells.reverse();
    const world: Pt[] = [from, ...cells, to];
    // Dedup de extremos casi coincidentes con from/to.
    const pts: Pt[] = [world[0]];
    for (let i = 1; i < world.length; i++) {
      const prev = pts[pts.length - 1];
      if (Math.hypot(world[i][0] - prev[0], world[i][1] - prev[1]) > 0.01) {
        pts.push(world[i]);
      }
    }
    if (pts.length < 2) return null;
    // Acortado greedy: desde cada punto, el mas lejano visible.
    const out: Pt[] = [pts[0]];
    let i = 0;
    while (i < pts.length - 1) {
      let j = pts.length - 1;
      while (j > i + 1 && !this.los(pts[i], pts[j], from, to)) j--;
      out.push(pts[j]);
      i = j;
    }
    return out;
  }
}

export function buildLoungeRouter(features: GeoFeature[]): LoungeRouter {
  return new GridRouter(features);
}
