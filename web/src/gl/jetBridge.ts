// Jet bridges por puerta (Fase 5, solo vista WebGL): matematica pura y
// maquina de estados, sin three.js, para poder testear sin navegador.
import { NOSE_GEAR_FROM_CENTER_FRAC } from "../parkedAnchor";
//
// Reglas:
//  - Cada stand con ref busca su punto de rotonda: el punto mas cercano
//    del borde de un poligono de edificio/terminal/hangar a <= 60 m del
//    stand. Si no hay edificio cerca, ese stand no tiene puente.
//  - La cabina del puente apunta a la puerta delantera IZQUIERDA del
//    avion: posicion + rumbo aplicado a (+0,32 x largo hacia el morro,
//    -(radio + 0,4) m hacia la izquierda).
//  - El puente se extiende recien cuando el avion lleva > 10 s parado en
//    el stand, y se retrae cuando deja de estar presente. Extender y
//    retraer lleva ~1,5 s (progreso lineal).

export const BRIDGE_MAX_BUILDING_DIST_M = 60;
export const BRIDGE_PARKED_SEC = 10;
export const BRIDGE_ANIMATE_SEC = 1.5;
export const BRIDGE_HEIGHT_M = 4.2; // altura del tunel (piso ~3,4 m + techo)
export const DOOR_FORWARD_FRAC = 0.32;
export const DOOR_EXTRA_M = 0.4;
// Alcance fisico del puente (Fase 36): la cabina solo puede llegar a
// una puerta que este a esta distancia de donde estaria la puerta
// con el avion BIEN estacionado en el stand. Hasta la Fase 35 el
// puente se estiraba sin tope hasta la puerta real del avion: con la
// ocupacion por cercania de la Fase 2, un avion detenido en la
// taxilane frente a la terminal recibia un puente de mas de 80 m
// cruzando la plataforma (la desviacion sana de un estacionado real
// es el error GPS, unos pocos metros).
export const BRIDGE_DOOR_REACH_M = 15;

export type Pt = [number, number];

function nearestPointOnSegment(p: Pt, a: Pt, b: Pt): { point: Pt; dist: number } {
  const vx = b[0] - a[0];
  const vy = b[1] - a[1];
  const l2 = vx * vx + vy * vy;
  let t = l2 > 0 ? ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const point: Pt = [a[0] + vx * t, a[1] + vy * t];
  return { point, dist: Math.hypot(p[0] - point[0], p[1] - point[1]) };
}

// Punto del borde de un poligono mas cercano a pt (los poligonos de
// edificios vienen cerrados o abiertos; se trata el anillo como cerrado).
export function nearestPointOnPolygon(pt: Pt, polygon: Pt[]): { point: Pt; dist: number } | null {
  if (polygon.length < 2) return null;
  let best: { point: Pt; dist: number } | null = null;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    if (a[0] === b[0] && a[1] === b[1]) continue;
    const hit = nearestPointOnSegment(pt, a, b);
    if (!best || hit.dist < best.dist) best = hit;
  }
  return best;
}

// Punto de rotonda del puente de un stand: el punto de edificio mas
// cercano dentro de maxDist; null si el stand queda lejos de todo
// edificio (stands remotos sin puerta).
export function standBridgeAnchor(
  stand: Pt,
  buildingPolygons: Pt[][],
  maxDist: number = BRIDGE_MAX_BUILDING_DIST_M
): Pt | null {
  let best: { point: Pt; dist: number } | null = null;
  for (const poly of buildingPolygons) {
    const hit = nearestPointOnPolygon(stand, poly);
    if (hit && (!best || hit.dist < best.dist)) best = hit;
  }
  return best && best.dist <= maxDist ? best.point : null;
}

// Posicion de la puerta delantera izquierda en metros locales.
// headingDeg: rumbo del avion (0 = norte, horario). En el marco local
// x = este, y = norte: direccion = (sin h, cos h); la izquierda del
// avion es (-cos h, sin h)... verificacion: rumbo norte (0,1), la
// izquierda es el oeste (-1,0) = (-cos0, sin0) = (-1, 0). Correcto.
export function doorPosition(
  x: number,
  y: number,
  headingDeg: number,
  length: number,
  fuselageRadius: number
): Pt {
  return doorPositionInto(x, y, headingDeg, length, fuselageRadius, [0, 0]);
}

// Fase 35: la misma puerta escrita en una tupla reutilizable (el
// renderer la calcula por puente y por frame).
export function doorPositionInto(
  x: number,
  y: number,
  headingDeg: number,
  length: number,
  fuselageRadius: number,
  out: Pt
): Pt {
  const h = (headingDeg * Math.PI) / 180;
  const dx = Math.sin(h);
  const dy = Math.cos(h);
  const lx = -dy;
  const ly = dx;
  const fwd = length * DOOR_FORWARD_FRAC;
  const side = fuselageRadius + DOOR_EXTRA_M;
  out[0] = x + dx * fwd + lx * side;
  out[1] = y + dy * fwd + ly * side;
  return out;
}

// Donde estaria la puerta delantera izquierda con el avion BIEN
// estacionado en una pose del stand: el tren de morro apoyado en el
// punto de la pose y el rumbo de la pose; el centro sale de ahi hacia
// atras (la misma cuenta del anclaje de la Fase 10.1).
export function expectedDoorAtStand(
  poseX: number,
  poseY: number,
  poseHeadingDeg: number,
  length: number,
  fuselageRadius: number,
  sizeF: number,
  out: Pt
): Pt {
  const h = (poseHeadingDeg * Math.PI) / 180;
  const back = NOSE_GEAR_FROM_CENTER_FRAC * length * sizeF;
  const cx = poseX - Math.sin(h) * back;
  const cy = poseY - Math.cos(h) * back;
  return doorPositionInto(cx, cy, poseHeadingDeg, length * sizeF, fuselageRadius * sizeF, out);
}

// Desviacion de la puerta real respecto de la mejor pose (la menor
// distancia a cualquiera de las puertas esperadas). Las poses sin
// rumbo conocido no generan puerta esperada y se saltan; sin ninguna
// pose con rumbo, la desviacion es infinita (no se puede probar el
// alcance). Si supera BRIDGE_DOOR_REACH_M, el puente NO puede
// conectar: es la guarda dura de alcance, independiente de como haya
// salido la ocupacion.
const expectedDoorScratch: Pt = [0, 0];
export function minDoorDeviation(
  door: Pt,
  poses: { x: number; y: number; headingDeg: number | null }[],
  length: number,
  fuselageRadius: number,
  sizeF: number
): number {
  let best = Infinity;
  for (const p of poses) {
    if (p.headingDeg == null) continue;
    expectedDoorAtStand(p.x, p.y, p.headingDeg, length, fuselageRadius, sizeF, expectedDoorScratch);
    const d = Math.hypot(door[0] - expectedDoorScratch[0], door[1] - expectedDoorScratch[1]);
    if (d < best) best = d;
  }
  return best;
}

// Plan del puente entre rotonda y puerta: rumbo (grados, 0 = norte) y
// largo total en metros.
export function bridgePlan(anchor: Pt, door: Pt): { headingDeg: number; lengthM: number } {
  const dx = door[0] - anchor[0];
  const dy = door[1] - anchor[1];
  const lengthM = Math.hypot(dx, dy);
  const headingDeg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
  return { headingDeg, lengthM };
}

export type BridgePhase = "retracted" | "extending" | "attached" | "retracting";

// Maquina de estados de un puente. update(dt, present, nowMs):
//  - present: hay un avion parado en el stand (en tierra, velocidad ~0).
//  - El puente solo empieza a extenderse tras BRIDGE_PARKED_SEC de
//    presencia continua; si el avion se va o se mueve, se retrae.
//  - extension va de 0 (retraido, tocon junto a la rotonda) a 1 (cabina
//    en la puerta), a velocidad 1 / BRIDGE_ANIMATE_SEC por segundo.
export class JetBridgeFSM {
  extension = 0;
  private presentSince: number | null = null;

  update(dtSec: number, present: boolean, nowMs: number): BridgePhase {
    if (present) {
      if (this.presentSince === null) this.presentSince = nowMs;
    } else {
      this.presentSince = null;
    }
    const parkedLongEnough =
      present && this.presentSince !== null && nowMs - this.presentSince >= BRIDGE_PARKED_SEC * 1000;
    const target = parkedLongEnough ? 1 : 0;
    const step = Math.max(0, dtSec) / BRIDGE_ANIMATE_SEC;
    if (this.extension < target) this.extension = Math.min(target, this.extension + step);
    else if (this.extension > target) this.extension = Math.max(target, this.extension - step);
    return this.phase();
  }

  phase(): BridgePhase {
    if (this.extension <= 0) return "retracted";
    if (this.extension >= 1) return "attached";
    // Sin memoria de direccion, la fase intermedia se infiere del reloj de
    // presencia: si el avion sigue presente y ya paso la espera, esta
    // extendiendo; si no, retrayendo.
    return this.presentSince !== null ? "extending" : "retracting";
  }

  get parkedSinceMs(): number | null {
    return this.presentSince;
  }
}
