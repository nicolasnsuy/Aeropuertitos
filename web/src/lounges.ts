// Mobile lounges de IAD (Fase 8.3): logica PURA y testeable, sin three
// ni canvas. Los "Plane Mate" son el detalle con firma de Washington
// Dulles: cabinas de pasajeros sobre chasis con tijera elevadora que
// llevan gente entre la terminal principal y los satellites (concourse
// A/B y C/D). Este modulo resuelve:
//  - los puntos de atraque (docks) desde la geometria OSM del campo,
//    con una tabla de respaldo aproximada si los nombres no aparecen;
//  - las rutas entre docks, evitando cruzar pistas;
//  - la maquina de estados de cada lounge (viajar, subir, atracado,
//    bajar) y la flota de 3 que cicla entre los docks.
// El dibujo vive en gl/vehicles.ts (WebGL) y en App.tsx (motor 2D), que
// comparten esta misma logica.

import type { GeoFeature } from "./types";
import { nearestPointOnPolygon, type Pt } from "./gl/jetBridge";
import { buildLoungeRouter, type LoungeRouter } from "./loungeRoute";
import { hitsAnyAircraft, type ClearAircraft } from "./vehicleClear";

export type { Pt };

export interface LoungeDock {
  id: string;
  name: string;
  point: Pt;
}

// Dimensiones y tiempos del lounge clasico (metros, segundos).
export const LOUNGE_LENGTH_M = 15;
export const LOUNGE_WIDTH_M = 4.5;
export const LOUNGE_TRAVEL_FLOOR_M = 1.2; // piso de cabina en viaje
export const LOUNGE_DOCK_FLOOR_M = 5.5; // piso de cabina atracado
export const LOUNGE_SPEED_MPS = 7; // ~25 km/h sobre plataforma
export const LOUNGE_RAISE_SEC = 5;
export const LOUNGE_LOWER_SEC = 5;
export const LOUNGE_DWELL_MIN_SEC = 20;
export const LOUNGE_DWELL_MAX_SEC = 40;
export const LOUNGE_FLEET_SIZE = 3;
// El dock queda a esta distancia del borde del edificio, del lado de la
// plataforma (para que la cabina no se meta dentro de la terminal).
export const LOUNGE_DOCK_OUT_M = 16;
// Margen extra sobre la media pista para decidir si una ruta "cruza".
export const ROUTE_RUNWAY_MARGIN_M = 30;

// Tabla de respaldo APROXIMADA (marco local de KIAD, metros): se usa
// solo si la geometria no trae terminales con nombre reconocible. Los
// valores salen de los centroides de los edificios reales de OSM
// corridos hacia la plataforma; son posiciones de atraque plausibles,
// no relevadas.
export const FALLBACK_DOCKS: LoungeDock[] = [
  { id: "main", name: "Terminal principal", point: [752, -125] },
  { id: "concourse-a", name: "Concourse A", point: [1150, -415] },
  { id: "concourse-cd", name: "Concourse C/D", point: [786, -755] },
];

function centroid(path: Pt[]): Pt {
  let x = 0;
  let y = 0;
  for (const [px, py] of path) {
    x += px;
    y += py;
  }
  return [x / Math.max(1, path.length), y / Math.max(1, path.length)];
}

// Punto de atraque de un edificio: el punto de su borde mas cercano al
// centroide de los stands vecinos (el lado de la plataforma es donde
// estan las puertas), corrido hacia afuera del edificio.
export function dockPointForBuilding(
  polygon: Pt[],
  standsCentroid: Pt
): Pt | null {
  const hit = nearestPointOnPolygon(standsCentroid, polygon);
  if (!hit) return null;
  const c = centroid(polygon);
  const dx = hit.point[0] - c[0];
  const dy = hit.point[1] - c[1];
  const len = Math.hypot(dx, dy);
  if (len < 1) return hit.point;
  return [
    hit.point[0] + (dx / len) * LOUNGE_DOCK_OUT_M,
    hit.point[1] + (dy / len) * LOUNGE_DOCK_OUT_M,
  ];
}

// Deriva los docks desde la geometria: la terminal principal (nombre
// "Main Terminal") y los concourses (nombre "Concourse ..."), en ese
// orden. El lado de atraque de cada edificio se decide con el centroide
// de sus 40 stands mas cercanos. Si se encuentran menos de 2 docks, se
// devuelve la tabla de respaldo aproximada.
export function deriveLoungeDocks(
  features: GeoFeature[],
  stands: { x: number; y: number }[]
): LoungeDock[] {
  const named = features.filter(
    (f) =>
      (f.kind === "terminal" || f.kind === "building") &&
      f.polygon &&
      f.path.length >= 3 &&
      f.name &&
      (/main terminal/i.test(f.name) || /concourse/i.test(f.name))
  );
  const main = named.find((f) => /main terminal/i.test(f.name ?? ""));
  const concourses = named
    .filter((f) => /concourse/i.test(f.name ?? ""))
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
  const ordered = [...(main ? [main] : []), ...concourses];
  const docks: LoungeDock[] = [];
  for (const f of ordered) {
    // Centroide de los stands mas cercanos a este edificio: el lado de
    // la plataforma.
    const c = centroid(f.path);
    const near = [...stands]
      .sort(
        (a, b) =>
          Math.hypot(a.x - c[0], a.y - c[1]) - Math.hypot(b.x - c[0], b.y - c[1])
      )
      .slice(0, 40);
    if (!near.length) continue;
    const sc: Pt = [
      near.reduce((s, p) => s + p.x, 0) / near.length,
      near.reduce((s, p) => s + p.y, 0) / near.length,
    ];
    const point = dockPointForBuilding(f.path, sc);
    if (!point) continue;
    const isMain = /main terminal/i.test(f.name ?? "");
    docks.push({
      id: isMain ? "main" : `concourse-${docks.length}`,
      name: isMain ? "Terminal principal" : (f.name ?? "Concourse"),
      point,
    });
  }
  return docks.length >= 2 ? docks : FALLBACK_DOCKS;
}

// ---------- rutas que no cruzan pistas ----------

export interface RunwaySeg {
  path: Pt[];
  width: number;
}

export function runwaySegs(features: GeoFeature[]): RunwaySeg[] {
  return features
    .filter((f) => f.kind === "runway" && f.path.length >= 2)
    .map((f) => ({ path: f.path, width: f.width && f.width > 0 ? f.width : 45 }));
}

function distPointSeg(p: Pt, a: Pt, b: Pt): number {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const l2 = vx * vx + vy * vy;
  let t = l2 > 0 ? ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + vx * t), p[1] - (a[1] + vy * t));
}

function segSegDist(a: Pt, b: Pt, c: Pt, d: Pt): number {
  // Distancia minima entre segmentos: si se cruzan es 0; si no, el
  // minimo de las distancias punto-segmento de los extremos.
  const orient = (p: Pt, q: Pt, r: Pt) =>
    Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const o1 = orient(a, b, c);
  const o2 = orient(a, b, d);
  const o3 = orient(c, d, a);
  const o4 = orient(c, d, b);
  if (o1 !== o2 && o3 !== o4) return 0;
  return Math.min(
    distPointSeg(a, c, d),
    distPointSeg(b, c, d),
    distPointSeg(c, a, b),
    distPointSeg(d, a, b)
  );
}

// Verdadero si el tramo a-b pasa sobre (o demasiado cerca de) alguna
// pista: los lounges circulan por plataformas, no cruzan pistas.
export function routeCrossesRunway(a: Pt, b: Pt, runways: RunwaySeg[]): boolean {
  for (const r of runways) {
    const limit = r.width / 2 + ROUTE_RUNWAY_MARGIN_M;
    for (let i = 0; i + 1 < r.path.length; i++) {
      if (segSegDist(a, b, r.path[i], r.path[i + 1]) < limit) return true;
    }
  }
  return false;
}

// Ruta entre dos docks: directa si no cruza pistas; si cruza, un punto
// intermedio corrido perpendicularmente (se prueba de ambos lados y se
// queda con el primero que libera ambos tramos). Si ninguno libera, se
// devuelve la directa (los docks reales de IAD estan sobre el mismo
// complejo de plataformas y no la necesitan).
export function planRoute(from: Pt, to: Pt, runways: RunwaySeg[]): Pt[] {
  if (!routeCrossesRunway(from, to, runways)) return [from, to];
  const mx = (from[0] + to[0]) / 2;
  const my = (from[1] + to[1]) / 2;
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const len = Math.max(1, Math.hypot(dx, dy));
  for (const side of [1, -1]) {
    const off = len * 0.45 * side;
    const mid: Pt = [mx + (-dy / len) * off, my + (dx / len) * off];
    if (
      !routeCrossesRunway(from, mid, runways) &&
      !routeCrossesRunway(mid, to, runways)
    ) {
      return [from, mid, to];
    }
  }
  return [from, to];
}

// ---------- maquina de estados ----------

export type LoungeState = "raising" | "docked" | "lowering" | "travel";

export interface LoungeSnapshot {
  x: number;
  y: number;
  headingDeg: number;
  cabinM: number; // altura del piso de la cabina sobre el suelo
  state: LoungeState;
  dockId: string | null; // dock donde esta o hacia donde va
}

function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Permanencia determinista en el dock (20-40 s): depende de la unidad y
// del numero de parada, asi la flota no se sincroniza sola.
export function dwellSeconds(unitId: number, stopIndex: number): number {
  const span = LOUNGE_DWELL_MAX_SEC - LOUNGE_DWELL_MIN_SEC;
  return LOUNGE_DWELL_MIN_SEC + (hashStr(`lounge-${unitId}-${stopIndex}`) % (span + 1));
}

export class LoungeUnit {
  readonly id: number;
  state: LoungeState = "docked";
  private docks: LoungeDock[];
  private tour: number[];
  private tourPos = 0;
  private stopIndex = 0;
  private stateT = 0;
  private dwell = 0;
  private path: Pt[] = [];
  private cum: number[] = [];
  private pathLen = 0;
  private dist = 0;
  private x: number;
  private y: number;
  private headingDeg = 0;
  private cabinM = LOUNGE_DOCK_FLOOR_M;
  private runways: RunwaySeg[];
  // Fase 19: router con grilla A* que evita edificios (loungeRoute
  // .ts) y su cache por par de puntos, compartida por la flota. Sin
  // router (o sin ruta en la grilla) manda planRoute, como antes.
  private router: LoungeRouter | null;
  private routeCache: Map<string, Pt[]> | null;
  private obstacles: readonly ClearAircraft[] = [];
  private replanWait = 0;

  constructor(
    id: number,
    docks: LoungeDock[],
    tour: number[],
    startDockIdx: number,
    runways: RunwaySeg[],
    initialDwellSec: number,
    router: LoungeRouter | null = null,
    routeCache: Map<string, Pt[]> | null = null
  ) {
    this.id = id;
    this.docks = docks;
    this.tour = tour.length ? tour : docks.map((_, i) => i);
    this.runways = runways;
    this.router = router;
    this.routeCache = routeCache;
    const start = docks[startDockIdx] ?? docks[0];
    this.x = start.point[0];
    this.y = start.point[1];
    this.tourPos = Math.max(0, this.tour.indexOf(startDockIdx));
    this.dwell = Math.max(1, initialDwellSec);
    // Rumbo inicial: hacia el proximo dock del tour.
    const next = this.nextDock();
    if (next) {
      this.headingDeg =
        (Math.atan2(next.point[0] - this.x, next.point[1] - this.y) * 180) / Math.PI;
    }
  }

  setObstacles(obstacles: readonly ClearAircraft[]): void {
    this.obstacles = obstacles;
  }

  private currentDock(): LoungeDock {
    return this.docks[this.tour[this.tourPos]] ?? this.docks[0];
  }

  private nextDock(): LoungeDock | null {
    if (this.docks.length < 2) return null;
    return this.docks[this.tour[(this.tourPos + 1) % this.tour.length]] ?? null;
  }

  private startTravel(): void {
    const next = this.nextDock();
    if (!next) {
      this.state = "docked";
      this.stateT = 0;
      this.dwell = dwellSeconds(this.id, ++this.stopIndex);
      return;
    }
    const path = this.routeTo(next.point);
    if (path.length < 2) {
      this.state = "docked";
      this.stateT = 0;
      this.dwell = dwellSeconds(this.id, ++this.stopIndex);
      return;
    }
    this.applyPath(path);
    this.state = "travel";
    this.stateT = 0;
    this.replanWait = 0;
  }

  // Fase 19: la ruta sale del router A* (nunca cruza un edificio ni
  // una pista), con cache por par origen-destino de la flota; si la
  // grilla no tiene ruta para el par, se cae a la ruta historica.
  private bodyHits(x: number, y: number, headingDeg: number): boolean {
    const heading = (headingDeg * Math.PI) / 180;
    const fx = Math.sin(heading);
    const fy = Math.cos(heading);
    const half = LOUNGE_LENGTH_M / 2;
    return (
      hitsAnyAircraft(x, y, this.obstacles, 4) ||
      hitsAnyAircraft(x + fx * half, y + fy * half, this.obstacles, 4) ||
      hitsAnyAircraft(x - fx * half, y - fy * half, this.obstacles, 4)
    );
  }

  private pathHits(path: Pt[]): boolean {
    for (let i = 1; i < path.length; i++) {
      const len = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
      const heading = (Math.atan2(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]) * 180) / Math.PI;
      for (let d = 0; d <= len; d += 6) {
        const k = len > 0 ? d / len : 0;
        const x = path[i - 1][0] + (path[i][0] - path[i - 1][0]) * k;
        const y = path[i - 1][1] + (path[i][1] - path[i - 1][1]) * k;
        if (this.bodyHits(x, y, heading)) return true;
      }
    }
    return false;
  }

  private applyPath(path: Pt[]): void {
    this.path = path;
    this.cum = [0];
    for (let i = 1; i < path.length; i++) {
      this.cum.push(
        this.cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1])
      );
    }
    this.pathLen = this.cum[this.cum.length - 1] ?? 0;
    this.dist = 0;
  }

  private routeTo(dest: Pt): Pt[] {
    const from: Pt = [this.x, this.y];
    if (this.router) {
      const key = `${Math.round(from[0])},${Math.round(from[1])}->${Math.round(dest[0])},${Math.round(dest[1])}`;
      const hit = this.obstacles.length ? undefined : this.routeCache?.get(key);
      if (hit && !this.pathHits(hit)) return hit;
      let routed: Pt[] | null = null;
      try {
        routed = this.router.route(from, dest, this.obstacles);
      } catch {
        routed = null; // un fallo del router no tumba la flota
      }
      if (routed && routed.length >= 2 && !this.pathHits(routed)) {
        if (!this.obstacles.length) this.routeCache?.set(key, routed);
        return routed;
      }
      // Con router, una recta de respaldo cruzaria stands y aviones.
      return [];
    }
    return planRoute(from, dest, this.runways);
  }

  private posAt(dist: number): { x: number; y: number; headingDeg: number } {
    const d = Math.min(this.pathLen, Math.max(0, dist));
    let i = 0;
    while (i < this.cum.length - 2 && this.cum[i + 1] < d) i++;
    const a = this.path[i];
    const b = this.path[Math.min(i + 1, this.path.length - 1)];
    const segLen = Math.max(0.001, this.cum[i + 1] - this.cum[i]);
    const k = (d - this.cum[i]) / segLen;
    return {
      x: a[0] + (b[0] - a[0]) * k,
      y: a[1] + (b[1] - a[1]) * k,
      headingDeg: (Math.atan2(b[0] - a[0], b[1] - a[1]) * 180) / Math.PI,
    };
  }

  update(dtSec: number): void {
    const dt = Math.max(0, Math.min(0.5, dtSec));
    this.stateT += dt;
    switch (this.state) {
      case "docked":
        this.cabinM = LOUNGE_DOCK_FLOOR_M;
        if (this.stateT >= this.dwell) {
          this.state = "lowering";
          this.stateT = 0;
        }
        break;
      case "lowering":
        this.cabinM =
          LOUNGE_DOCK_FLOOR_M -
          (LOUNGE_DOCK_FLOOR_M - LOUNGE_TRAVEL_FLOOR_M) *
            Math.min(1, this.stateT / LOUNGE_LOWER_SEC);
        if (this.stateT >= LOUNGE_LOWER_SEC) {
          this.cabinM = LOUNGE_TRAVEL_FLOOR_M;
          this.startTravel();
        }
        break;
      case "travel": {
        this.cabinM = LOUNGE_TRAVEL_FLOOR_M;
        const nextDist = Math.min(this.pathLen, this.dist + LOUNGE_SPEED_MPS * dt);
        const ahead = this.posAt(nextDist);
        // Espera si el paso siguiente pisa un avion, y rodea si hay ruta.
        if (!this.bodyHits(ahead.x, ahead.y, ahead.headingDeg)) {
          this.dist = nextDist;
          this.replanWait = 0;
        } else {
          this.replanWait += dt;
          if (this.replanWait >= 0.8) {
            this.replanWait = 0;
            const dest = this.nextDock();
            if (dest) {
              const routed = this.routeTo(dest.point);
              if (routed.length >= 2) this.applyPath(routed);
            }
          }
        }
        if (this.dist >= this.pathLen) {
          const dest = this.nextDock();
          if (dest) {
            this.x = dest.point[0];
            this.y = dest.point[1];
          }
          this.tourPos = (this.tourPos + 1) % this.tour.length;
          this.state = "raising";
          this.stateT = 0;
        } else {
          const p = this.posAt(this.dist);
          this.x = p.x;
          this.y = p.y;
          this.headingDeg = p.headingDeg;
        }
        break;
      }
      case "raising":
        this.cabinM =
          LOUNGE_TRAVEL_FLOOR_M +
          (LOUNGE_DOCK_FLOOR_M - LOUNGE_TRAVEL_FLOOR_M) *
            Math.min(1, this.stateT / LOUNGE_RAISE_SEC);
        if (this.stateT >= LOUNGE_RAISE_SEC) {
          this.cabinM = LOUNGE_DOCK_FLOOR_M;
          this.state = "docked";
          this.stateT = 0;
          this.dwell = dwellSeconds(this.id, ++this.stopIndex);
        }
        break;
    }
  }

  snapshot(): LoungeSnapshot {
    const dock =
      this.state === "travel" ? this.nextDock() : this.currentDock();
    return {
      x: this.x,
      y: this.y,
      headingDeg: this.headingDeg,
      cabinM: this.cabinM,
      state: this.state,
      dockId: dock?.id ?? null,
    };
  }
}

// Flota de 3 lounges ciclando entre los docks: la terminal principal es
// el hub (toda ruta vuelve a ella), y cada unidad arranca en un dock y
// con una espera inicial distinta para que no salgan sincronizadas.
export class LoungeFleet {
  readonly docks: LoungeDock[];
  private units: LoungeUnit[];
  // Fase 19: router de grilla de la flota (una sola construccion por
  // geometria) y la cache de rutas por par que comparten las
  // unidades. routeCacheSize queda visible para tests/diagnostico.
  readonly router: LoungeRouter | null;
  private routeCache = new Map<string, Pt[]>();

  constructor(features: GeoFeature[], stands: { x: number; y: number }[]) {
    this.docks = deriveLoungeDocks(features, stands);
    let router: LoungeRouter | null = null;
    try {
      const r = buildLoungeRouter(features);
      router = r.passableCells > 0 ? r : null;
    } catch {
      router = null; // sin router la flota usa las rutas historicas
    }
    this.router = router;
    const runways = runwaySegs(features);
    const n = this.docks.length;
    const idx = (i: number) => ((i % n) + n) % n;
    // Cada unidad recorre el ciclo completo de docks, rotado segun su
    // indice: con los 4 docks reales de IAD (principal, A, E, C/D)
    // todas las unidades pasan por todos, sin sincronizarse.
    const cycle = this.docks.map((_, i) => i);
    const tours: number[][] = [0, 1, 2].map((u) =>
      cycle.map((_, k) => cycle[idx(k + u)])
    );
    const starts = [0, 1, 2].map(idx);
    const initialDwells = [8, 22, 34];
    this.units = tours.map(
      (tour, i) =>
        new LoungeUnit(
          i, this.docks, tour, starts[i], runways, initialDwells[i],
          router, this.routeCache
        )
    );
  }

  get routeCacheSize(): number {
    return this.routeCache.size;
  }

  update(dtSec: number, obstacles: readonly ClearAircraft[] = []): void {
    for (const u of this.units) {
      u.setObstacles(obstacles);
      u.update(dtSec);
    }
  }

  snapshots(): LoungeSnapshot[] {
    return this.units.map((u) => u.snapshot());
  }

  get size(): number {
    return this.units.length;
  }
}

export function createLoungeFleet(
  features: GeoFeature[],
  stands: { x: number; y: number }[]
): LoungeFleet {
  return new LoungeFleet(features, stands);
}
