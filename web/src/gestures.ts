// Gestos tactiles del mapa (Fase 7). Hasta la Fase 6 la interaccion era
// solo de mouse: un unico puntero en un ref, zoom con rueda, y ningun
// gesto de pinza. En el celular eso se traducia en "no puedo hacer zoom
// ni moverme": sin pinza no hay zoom, y el panel fijo se comia la
// pantalla. Este modulo concentra la matematica y la maquina de estados
// de gestos en funciones puras testeables; App.tsx solo aplica los
// resultados sobre viewRef con la misma aritmetica que ya usaban el pan
// y el zoom con rueda (ancla fija bajo el cursor/dedo).
//
// Convenciones:
//  - un puntero = pan (delta de pantalla desde la ultima posicion);
//  - dos punteros = pinza: la escala cambia por el cociente de
//    distancias y el punto de mundo que estaba bajo el punto medio
//    anterior queda bajo el punto medio nuevo (zoom + pan a la vez);
//  - tap = soltar con menos de TAP_MAX_MOVE_PX de recorrido y menos de
//    TAP_MAX_MS: equivale al click (seleccionar / limpiar seleccion);
//  - doble tap = dos taps seguidos cerca: zoom de un paso anclado en el
//    punto del tap (y NO selecciona).
import { INK } from "./mode";
import { screenToWorld, tiltFactor, type ViewState } from "./view";

export const TAP_MAX_MOVE_PX = 11;
export const TAP_MAX_MS = 300;
export const DOUBLE_TAP_MAX_MS = 350;
export const DOUBLE_TAP_MAX_DIST_PX = 48;
export const DOUBLE_TAP_ZOOM_FACTOR = 1.4;
// Mismos limites que el zoom con rueda de App.tsx.
export const ZOOM_MIN_SCALE = 0.012;
export const ZOOM_MAX_SCALE = INK ? 8 : 2.5;

export interface Pt {
  x: number;
  y: number;
}

// Fase 39: piso opcional por escena (el de gestures era global:
// 0,012 px/m encuadra 160 km en 1920 px, cuando el detalle de un
// aeropuerto mide 3-8 km). El piso de escena lo calcula App con
// frameMinScale (gl/groundTexture.ts) y lo pasan los gestos de zoom;
// sin piso válido manda el global de siempre, y el piso nunca pasa el
// tope de zoom (una escena diminuta no puede bloquear el acercamiento).
export function clampScale(s: number, floor?: number): number {
  const f =
    floor !== undefined && Number.isFinite(floor) && floor > ZOOM_MIN_SCALE
      ? Math.min(floor, ZOOM_MAX_SCALE)
      : ZOOM_MIN_SCALE;
  return Math.min(ZOOM_MAX_SCALE, Math.max(f, s));
}

export function isTap(movementPx: number, durationMs: number): boolean {
  return movementPx < TAP_MAX_MOVE_PX && durationMs < TAP_MAX_MS;
}

export function midpoint(a: Pt, b: Pt): Pt {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function distance(a: Pt, b: Pt): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

// Angulo del vector a -> b en coordenadas de pantalla (y hacia abajo),
// en grados. Es la referencia del TWIST de dos dedos (Fase 9): al girar
// los dedos sobre la pantalla, este angulo gira con ellos, en sentido
// horario positivo (como se ve en pantalla).
export function pairAngleDeg(a: Pt, b: Pt): number {
  return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
}

// Delta firmado mas corto entre dos angulos de pinza, en (-180, 180]:
// girar cruzando el borde 180/-180 no debe producir un salto de 360.
// Positivo = giro horario en pantalla; la camara libre de la Fase 9 lo
// suma tal cual al acimut (con acimut positivo el contenido tambien
// gira horario en pantalla: el norte se inclina a la derecha).
export function twistDeltaDeg(prevAngleDeg: number, nextAngleDeg: number): number {
  let d = (nextAngleDeg - prevAngleDeg) % 360;
  if (d > 180) d -= 360;
  if (d <= -180) d += 360;
  return d;
}

// Zoom anclado en un punto de pantalla: el punto de mundo bajo (sx, sy)
// queda exactamente en (sx, sy) tras el cambio de escala. Es la misma
// cuenta que hacia el handler de rueda, extraida para reusarla en la
// pinza, el doble tap y los botones + / -.
export function zoomAtPoint(
  view: ViewState,
  sx: number,
  sy: number,
  factor: number,
  W: number,
  H: number,
  floor?: number
): ViewState {
  const [wx, wy] = screenToWorld(sx, sy, view, W, H);
  const scale = clampScale(view.scale * factor, floor);
  const t = tiltFactor(view.tilt);
  return {
    ...view,
    scale,
    cx: wx - (sx - W / 2) / scale,
    cy: wy + (sy - H / 2) / (scale * t),
  };
}

// Vista tras una pinza: primero zoom anclado en el punto medio anterior
// con el cociente de distancias, despues pan para que ese mismo punto de
// mundo acompanie al punto medio nuevo. Invariante testeada:
// worldToScreen(screenToWorld(prevMid, view), result) == nextMid.
export function pinchView(
  view: ViewState,
  prevMid: Pt,
  prevDist: number,
  nextMid: Pt,
  nextDist: number,
  W: number,
  H: number,
  floor?: number
): ViewState {
  const factor = prevDist > 0 ? nextDist / prevDist : 1;
  const zoomed = zoomAtPoint(view, prevMid.x, prevMid.y, factor, W, H, floor);
  const t = tiltFactor(view.tilt);
  return {
    ...zoomed,
    cx: zoomed.cx - (nextMid.x - prevMid.x) / zoomed.scale,
    cy: zoomed.cy + (nextMid.y - prevMid.y) / (zoomed.scale * t),
  };
}

export type GestureMove =
  | { type: "pan"; dx: number; dy: number }
  | {
      type: "pinch";
      prevMid: Pt;
      nextMid: Pt;
      prevDist: number;
      nextDist: number;
      // Fase 9: angulo de la pareja de punteros antes y despues del
      // movimiento (ver pairAngleDeg). La separacion de gestos queda:
      // cambio de distancia = zoom, cambio de angulo = twist (orbita),
      // movimiento del punto medio = pan. App decide que hacer con el
      // twist segun el renderer activo (en 2D se ignora).
      prevAngleDeg: number;
      nextAngleDeg: number;
    };

export interface TapResult {
  x: number;
  y: number;
  doubleTap: boolean;
}

interface TrackedPointer {
  x: number;
  y: number;
  startX: number;
  startY: number;
  startT: number;
  maxMove: number;
}

// Maquina de estados de punteros activos (por pointerId). No conoce el
// DOM: App.tsx le pasa los eventos pointer ya normalizados y aplica lo
// que devuelve. Maneja pointercancel como una baja sin tap.
export class GestureTracker {
  private pointers = new Map<number, TrackedPointer>();
  private lastTap: { x: number; y: number; t: number } | null = null;

  get activeCount(): number {
    return this.pointers.size;
  }

  down(id: number, x: number, y: number, now: number): void {
    this.pointers.set(id, { x, y, startX: x, startY: y, startT: now, maxMove: 0 });
  }

  move(id: number, x: number, y: number): GestureMove | null {
    const p = this.pointers.get(id);
    if (!p) return null;
    const prev: Pt = { x: p.x, y: p.y };
    p.x = x;
    p.y = y;
    p.maxMove = Math.max(p.maxMove, Math.hypot(x - p.startX, y - p.startY));
    if (this.pointers.size === 1) {
      return { type: "pan", dx: x - prev.x, dy: y - prev.y };
    }
    if (this.pointers.size === 2) {
      let other: TrackedPointer | null = null;
      for (const [oid, op] of this.pointers) {
        if (oid !== id) other = op;
      }
      if (!other) return null;
      const o: Pt = { x: other.x, y: other.y };
      const next: Pt = { x, y };
      return {
        type: "pinch",
        prevMid: midpoint(prev, o),
        nextMid: midpoint(next, o),
        prevDist: distance(prev, o),
        nextDist: distance(next, o),
        prevAngleDeg: pairAngleDeg(o, prev),
        nextAngleDeg: pairAngleDeg(o, next),
      };
    }
    return null;
  }

  // Al soltar: si era el ultimo puntero y el gesto califica como tap,
  // devuelve el tap (con deteccion de doble tap); en cualquier otro caso
  // devuelve null. Un puntero que se levanta quedando otro activo nunca
  // es tap: era parte de una pinza.
  up(id: number, now: number): TapResult | null {
    const p = this.pointers.get(id);
    if (!p) return null;
    this.pointers.delete(id);
    if (this.pointers.size > 0) return null;
    if (!isTap(p.maxMove, now - p.startT)) {
      this.lastTap = null;
      return null;
    }
    const tap: Pt = { x: p.x, y: p.y };
    const doubleTap =
      this.lastTap !== null &&
      now - this.lastTap.t <= DOUBLE_TAP_MAX_MS &&
      distance(tap, this.lastTap) <= DOUBLE_TAP_MAX_DIST_PX;
    this.lastTap = doubleTap ? null : { ...tap, t: now };
    return { ...tap, doubleTap };
  }

  cancel(id: number): void {
    this.pointers.delete(id);
    if (this.pointers.size === 0) this.lastTap = null;
  }

  reset(): void {
    this.pointers.clear();
    this.lastTap = null;
  }
}
