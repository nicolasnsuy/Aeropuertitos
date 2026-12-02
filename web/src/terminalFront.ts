// Frente de terminal (Fase 18): derivaciones puras del frente de
// plataforma y del loop de tierra, desde la geometria, con la misma
// disciplina que los docks de los lounges (Fase 8.3): nada se ubica
// a mano; cada linea sale de una regla sobre los features.
//
//  - Calle de servicio (lado aire): en los aeropuertos reales una
//    calle blanca de servicio corre pegada al frente de las
//    terminales, entre la fachada y los stands. La regla: por cada
//    edificio de CLASE terminal, cada borde largo cuyo lado exterior
//    mira a los stands genera un tramo paralelo corrido hacia la
//    plataforma, recortado a los tramos que quedan sobre plataforma
//    y fuera de todo edificio.
//  - Marquesina del loop (lado tierra): la terminal principal (la
//    de kind "terminal" mas grande) tiene su loop de llegadas y
//    partidas del lado opuesto a los stands; la calle mas larga que
//    lo sirve lleva la marquesina corrida clasica. La derivacion
//    devuelve su traza para que el suelo la pinte como banda y el
//    WebGL la levante como losa sobre postes.
//
// Sin three, sin canvas, sin DOM: testeable en node.
import type { GeoFeature } from "./types";
import { precomputeBuildings, type PrecompBuilding } from "./buildings";
import { buildingAreaM2, facadeKindFor } from "./buildingStyle";

export type Pt = [number, number];

export const SERVICE_ROAD_OFFSET_M = 13;
export const SERVICE_ROAD_WIDTH_M = 7;
export const SERVICE_ROAD_MIN_EDGE_M = 30;
export const SERVICE_ROAD_MIN_RUN_M = 18;
export const SERVICE_ROAD_SAMPLE_M = 4;
export const SERVICE_ROAD_PROBE_M = 70;
export const SERVICE_ROAD_MIN_STANDS = 2;

export const CANOPY_MAX_DIST_M = 30;
export const CANOPY_MIN_LENGTH_M = 60;
export const CANOPY_STANDS = 40;

// ---------- geometria basica ----------

export function distPointSeg(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy || 1;
  let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function pointInPolygon(x: number, y: number, path: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const [xi, yi] = path[i];
    const [xj, yj] = path[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Distancia de un punto a un poligono: 0 si esta dentro.
export function distToPolygon(p: Pt, path: Pt[]): number {
  if (pointInPolygon(p[0], p[1], path)) return 0;
  let best = Infinity;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    best = Math.min(best, distPointSeg(p, path[j], path[i]));
  }
  return best;
}

export function polygonArea(path: Pt[]): number {
  let a = 0;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    a += (path[j][0] + path[i][0]) * (path[j][1] - path[i][1]);
  }
  return Math.abs(a / 2);
}

function nearestStandM(standPts: Pt[], x: number, y: number): number | null {
  let best: number | null = null;
  for (const s of standPts) {
    const d = Math.hypot(s[0] - x, s[1] - y);
    if (best === null || d < best) best = d;
  }
  return best;
}

// Edificios de clase terminal de una placa, con su clase ya resuelta
// (la misma regla que usa el renderer para las fachadas).
export function terminalClassBuildings(
  features: GeoFeature[],
  standPts: Pt[]
): PrecompBuilding[] {
  const out: PrecompBuilding[] = [];
  for (const b of precomputeBuildings(features)) {
    if (facadeKindFor(b, nearestStandM(standPts, b.cx, b.cy)) === "terminal") out.push(b);
  }
  return out;
}

// ---------- calle de servicio ----------

export interface ServiceRoadRun {
  a: Pt;
  b: Pt;
}

// Tramos de calle de servicio de una placa. Cada tramo es un segmento
// recto (el borde corrido); las muestras que no quedan sobre
// plataforma o que caen dentro de un edificio cortan el tramo, y los
// restos menores a SERVICE_ROAD_MIN_RUN_M se descartan.
interface Bboxed {
  path: Pt[];
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

function bboxOf(path: Pt[]): Bboxed {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of path) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { path, minX, maxX, minY, maxY };
}

export function serviceRoadSegments(
  features: GeoFeature[],
  standPts: Pt[]
): ServiceRoadRun[] {
  // Bboxes primero: la derivacion muestrea miles de puntos y el
  // chequeo poligono a poligono sin poda es el costo dominante.
  const aprons = features
    .filter((f) => f.polygon && f.kind === "apron" && f.path.length >= 3)
    .map((f) => bboxOf(f.path));
  const buildingPolys = features
    .filter(
      (f) => f.polygon && f.path.length >= 3 && (f.kind === "building" || f.kind === "terminal" || f.kind === "hangar")
    )
    .map((f) => bboxOf(f.path));
  const onApron = (p: Pt): boolean =>
    aprons.some(
      (a) =>
        p[0] >= a.minX - 2.5 && p[0] <= a.maxX + 2.5 && p[1] >= a.minY - 2.5 && p[1] <= a.maxY + 2.5 &&
        distToPolygon(p, a.path) <= 2.5
    );
  const inBuilding = (p: Pt): boolean =>
    buildingPolys.some(
      (b) =>
        p[0] >= b.minX && p[0] <= b.maxX && p[1] >= b.minY && p[1] <= b.maxY &&
        pointInPolygon(p[0], p[1], b.path)
    );

  const runs: ServiceRoadRun[] = [];
  for (const b of terminalClassBuildings(features, standPts)) {
    const path = b.feature.path;
    for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
      const p0 = path[j], p1 = path[i];
      const ex = p1[0] - p0[0], ey = p1[1] - p0[1];
      const len = Math.hypot(ex, ey);
      if (len < SERVICE_ROAD_MIN_EDGE_M) continue;
      // Normal exterior: perpendicular al borde, alejandose del
      // centroide del edificio.
      let nx = -ey / len, ny = ex / len;
      const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2;
      if (nx * (mx - b.cx) + ny * (my - b.cy) < 0) { nx = -nx; ny = -ny; }
      // El borde califica si del lado exterior hay stands cerca: es
      // el frente de plataforma, no el fondo del edificio.
      const probe: Pt = [mx + nx * (SERVICE_ROAD_OFFSET_M + 16), my + ny * (SERVICE_ROAD_OFFSET_M + 16)];
      let near = 0;
      for (const s of standPts) {
        if (Math.hypot(s[0] - probe[0], s[1] - probe[1]) <= SERVICE_ROAD_PROBE_M) near++;
      }
      if (near < SERVICE_ROAD_MIN_STANDS) continue;
      const a: Pt = [p0[0] + nx * SERVICE_ROAD_OFFSET_M, p0[1] + ny * SERVICE_ROAD_OFFSET_M];
      const bb: Pt = [p1[0] + nx * SERVICE_ROAD_OFFSET_M, p1[1] + ny * SERVICE_ROAD_OFFSET_M];
      // Muestreo: tramos maximos sobre plataforma y sin edificios.
      const steps = Math.max(2, Math.ceil(len / SERVICE_ROAD_SAMPLE_M));
      let runStart: Pt | null = null;
      let prev: Pt | null = null;
      const flush = (end: Pt | null) => {
        if (runStart && end) {
          if (Math.hypot(end[0] - runStart[0], end[1] - runStart[1]) >= SERVICE_ROAD_MIN_RUN_M) {
            runs.push({ a: runStart, b: end });
          }
        }
        runStart = null;
      };
      for (let k = 0; k <= steps; k++) {
        const t = k / steps;
        const p: Pt = [a[0] + (bb[0] - a[0]) * t, a[1] + (bb[1] - a[1]) * t];
        const ok = onApron(p) && !inBuilding(p);
        if (ok) {
          if (!runStart) runStart = p;
          prev = p;
        } else {
          flush(prev);
          prev = null;
        }
      }
      flush(prev);
    }
  }
  return runs;
}

// ---------- marquesina del loop ----------

// La terminal principal: el feature de kind "terminal" de mayor
// superficie (la de Dulles en IAD, la Terminal 2 en DCA).
export function mainTerminalFeature(features: GeoFeature[]): GeoFeature | null {
  let best: GeoFeature | null = null;
  let bestArea = 0;
  for (const f of features) {
    if (f.kind !== "terminal" || !f.polygon || f.path.length < 3) continue;
    const a = polygonArea(f.path);
    if (a > bestArea) { bestArea = a; best = f; }
  }
  return best;
}

export interface TerminalCanopy {
  path: Pt[];
  widthM: number;
  name: string | null;
  lengthM: number;
}

// Traza de la marquesina: la calle mas larga que pasa pegada a la
// terminal principal por el lado de TIERRA (el opuesto al centroide
// de los stands cercanos, que marca el lado aire). Sin candidata,
// null: no se inventa marquesina donde el dato no la sostiene.
export function terminalLoopCanopy(
  features: GeoFeature[],
  standPts: Pt[]
): TerminalCanopy | null {
  const main = mainTerminalFeature(features);
  if (!main) return null;
  let mcx = 0, mcy = 0;
  for (const [x, y] of main.path) { mcx += x; mcy += y; }
  mcx /= main.path.length; mcy /= main.path.length;
  // Centroide de los stands cercanos: el lado aire de la terminal.
  const byDist = [...standPts].sort(
    (a, b) => Math.hypot(a[0] - mcx, a[1] - mcy) - Math.hypot(b[0] - mcx, b[1] - mcy)
  );
  const near = byDist.slice(0, CANOPY_STANDS);
  if (!near.length) return null;
  let scx = 0, scy = 0;
  for (const s of near) { scx += s[0]; scy += s[1]; }
  scx /= near.length; scy /= near.length;
  const airX = scx - mcx, airY = scy - mcy;

  let best: TerminalCanopy | null = null;
  for (const f of features) {
    if (f.kind !== "road" || f.path.length < 2) continue;
    let lengthM = 0;
    for (let i = 1; i < f.path.length; i++) {
      lengthM += Math.hypot(f.path[i][0] - f.path[i - 1][0], f.path[i][1] - f.path[i - 1][1]);
    }
    if (lengthM < CANOPY_MIN_LENGTH_M) continue;
    // Punto de la calle mas cercano a la terminal y su lado.
    let q: Pt | null = null;
    let qd = Infinity;
    for (const p of f.path) {
      const d = distToPolygon(p, main.path);
      if (d < qd) { qd = d; q = p; }
    }
    if (!q || qd > CANOPY_MAX_DIST_M) continue;
    // Lado tierra: el punto cercano cae en direccion opuesta a los
    // stands respecto del centroide de la terminal.
    if ((q[0] - mcx) * airX + (q[1] - mcy) * airY >= 0) continue;
    if (!best || lengthM > best.lengthM) {
      best = { path: f.path, widthM: f.width && f.width > 0 ? f.width : 11, name: f.name ?? null, lengthM };
    }
  }
  return best;
}

// Superficie de la terminal principal (para documentar la regla).
export function mainTerminalAreaM2(features: GeoFeature[]): number {
  const m = mainTerminalFeature(features);
  return m ? buildingAreaM2(precomputeBuildings([m])[0]) : 0;
}
