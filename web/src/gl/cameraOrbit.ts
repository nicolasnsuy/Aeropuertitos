// Camara libre de la vista WebGL (Fase 9): estado de orbita (acimut y
// factor de inclinacion), transiciones puras (arrastre, twist, pasos de
// teclado, reset) y la proyeccion suelo <-> pantalla que la reemplaza a
// la del motor 2D cuando hay orbita. Todo puro y testeable: App.tsx
// guarda el estado en un ref y el renderer lo consume por frame via el
// bridge; el motor 2D ni lo mira (sigue norte arriba, intacto).
//
// Convenciones (las mismas que fijaron las Fases 3 y 5):
//  - El factor de inclinacion ES el seno de la elevacion de la camara:
//    la compresion vertical en pantalla vale exactamente el factor.
//    Default 0,55 = TILT_FACTOR: con la orbita en default la vista GL es
//    pixel-identica a la de las fases anteriores.
//  - Acimut en grados: 0 = norte arriba. Positivo gira el contenido del
//    mapa en sentido horario en pantalla (el norte se inclina hacia la
//    derecha): la camara se desplaza hacia el este del centro.
//  - Ejes de mundo: x este, y norte (marco local de la escena).
//
// Derivacion (camara ortografica three en (target + offset), offset con
// acimut A y seno de elevacion f, c = sqrt(1 - f^2)):
//    offset_dir = (c * sin A, f, c * cos A)   en ejes three (x, y, z sur)
//    derecha de pantalla = (cos A, 0, -sin A)
//    arriba de pantalla  = (-f * sin A, c, -f * cos A)
// Para un punto de suelo (dx, dy) relativo al centro:
//    sx = W/2 + (dx * cos A + dy * sin A) * scale
//    sy = H/2 - f * (-dx * sin A + dy * cos A) * scale
// Con A = 0 y f = 0,55 esto es exactamente worldToScreen con tilt.
import { TILT_FACTOR } from "../view";
import { clampScale } from "../gestures";
import { INK } from "../mode";
import type { GroundExtent } from "./groundTexture";

// Rango del factor de inclinacion: 0,30 es una vista bien rasante
// (elevacion ~17,5 grados) y 0,85 casi cenital (~58 grados). La orbita
// DEL USUARIO vive en este rango; la cenital verdadera (factor 1) es
// una orbita sintetica aparte (CENITAL_ORBIT, Fase 20), fuera del
// clamp a proposito: nunca pasa por sanitizeOrbit.
export const ORBIT_TILT_MIN = 0.3;
export const ORBIT_TILT_MAX = 0.85;
// Sensibilidades del arrastre de orbita (Alt + arrastrar o boton
// derecho): grados de acimut por pixel horizontal y factor por pixel
// vertical. Con 0,35, un arrastre de ~257 px gira un cuarto de vuelta.
export const ORBIT_DEG_PER_PX = 0.35;
export const ORBIT_TILT_PER_PX = 0.0022;
// Paso de las teclas Q / E y de los botones de giro en pantalla.
export const ORBIT_STEP_DEG = 15;
// Paso de los botones de inclinacion en pantalla.
export const ORBIT_TILT_STEP = 0.05;

export interface OrbitState {
  // Grados, normalizado a (-180, 180]. 0 = norte arriba.
  azimuthDeg: number;
  // Seno de la elevacion = compresion vertical, en [0,30; 0,85].
  tiltFactor: number;
}

// Vista de tinta (Fase 19): camara fija mirando al NNO a 45 grados.
export const DEFAULT_ORBIT: OrbitState = INK
  ? { azimuthDeg: 28, tiltFactor: Math.SQRT1_2 }
  : { azimuthDeg: 0, tiltFactor: TILT_FACTOR };

// Fase 20: la vista cenital en WebGL usa la MISMA escena con la camara
// exactamente sobre la vertical: elevacion 90 grados (el factor ES el
// seno de la elevacion, asi que cenital = factor 1) y acimut 0 (norte
// arriba, siempre: la cenital no hereda el acimut de la camara libre,
// que es una funcion de la vista inclinada). Es un valor sintetico del
// renderer, no un estado del usuario: la orbita del usuario queda
// intacta en su ref mientras dura la cenital y vuelve a mandar al
// regresar a la inclinada.
export const CENITAL_ORBIT: OrbitState = {
  azimuthDeg: 0,
  tiltFactor: 1,
};

// Orbita que la camara debe usar segun la vista: cenital => la
// sintetica norte-arriba; inclinada => la del usuario, tal cual.
export function effectiveOrbit(orbit: OrbitState, topDown: boolean): OrbitState {
  return topDown ? CENITAL_ORBIT : orbit;
}

// Normaliza un acimut a (-180, 180]: 180 queda 180, -180 pasa a 180.
export function normalizeAzimuth(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}

export function clampTiltFactor(f: number): number {
  if (!Number.isFinite(f)) return TILT_FACTOR;
  return Math.min(ORBIT_TILT_MAX, Math.max(ORBIT_TILT_MIN, f));
}

// Delta angular firmado mas corto entre dos angulos (para el twist de
// dos dedos: cruzar el borde de 180/-180 no debe pegar un salto).
export function angleDeltaDeg(from: number, to: number): number {
  return normalizeAzimuth(to - from);
}

// Valida un estado de orbita cualquiera (venga del ref, de un gesto o
// de un calculo intermedio): cualquier valor no finito o fuera de rango
// se corrige; si la entrada no es un objeto usable, cae al default.
// El renderer lo aplica por frame: una orbita rota jamas rompe la vista.
export function sanitizeOrbit(o: OrbitState | null | undefined): OrbitState {
  if (!o || typeof o !== "object") return { ...DEFAULT_ORBIT };
  return {
    azimuthDeg: normalizeAzimuth(o.azimuthDeg),
    tiltFactor: clampTiltFactor(o.tiltFactor),
  };
}

export function isDefaultOrbit(o: OrbitState, epsDeg = 0.01, epsTilt = 0.001): boolean {
  return (
    Math.abs(normalizeAzimuth(o.azimuthDeg)) <= epsDeg &&
    Math.abs(o.tiltFactor - TILT_FACTOR) <= epsTilt
  );
}

export function resetOrbit(): OrbitState {
  return { ...DEFAULT_ORBIT };
}

export function applyAzimuthDelta(o: OrbitState, deltaDeg: number): OrbitState {
  return {
    azimuthDeg: normalizeAzimuth(o.azimuthDeg + (Number.isFinite(deltaDeg) ? deltaDeg : 0)),
    tiltFactor: clampTiltFactor(o.tiltFactor),
  };
}

export function applyTiltDelta(o: OrbitState, deltaFactor: number): OrbitState {
  return {
    azimuthDeg: normalizeAzimuth(o.azimuthDeg),
    tiltFactor: clampTiltFactor(o.tiltFactor + (Number.isFinite(deltaFactor) ? deltaFactor : 0)),
  };
}

// Giro de a pasos (teclas Q/E y botones en pantalla): steps puede ser
// cualquier entero (negativo = contrahorario).
export function rotateOrbitStep(o: OrbitState, steps: number): OrbitState {
  return applyAzimuthDelta(o, steps * ORBIT_STEP_DEG);
}

// Arrastre de orbita (Alt + arrastrar o boton derecho): horizontal gira
// el acimut, vertical inclina la camara. Arrastrar hacia arriba acerca
// la vista a la cenital (el factor sube); hacia abajo, a la rasante.
export function orbitFromDrag(o: OrbitState, dxPx: number, dyPx: number): OrbitState {
  const dx = Number.isFinite(dxPx) ? dxPx : 0;
  const dy = Number.isFinite(dyPx) ? dyPx : 0;
  return {
    azimuthDeg: normalizeAzimuth(o.azimuthDeg + dx * ORBIT_DEG_PER_PX),
    tiltFactor: clampTiltFactor(o.tiltFactor - dy * ORBIT_TILT_PER_PX),
  };
}

export interface OrbitView {
  cx: number;
  cy: number;
  scale: number;
}

// Proyeccion suelo -> pantalla con orbita (la inversa exacta de
// screenToWorldOrbit). En default coincide con worldToScreen(tilt).
export function worldToScreenOrbit(
  x: number,
  y: number,
  view: OrbitView,
  orbit: OrbitState,
  W: number,
  H: number
): [number, number] {
  const a = (orbit.azimuthDeg * Math.PI) / 180;
  const cosA = Math.cos(a);
  const sinA = Math.sin(a);
  const dx = x - view.cx;
  const dy = y - view.cy;
  return [
    W / 2 + (dx * cosA + dy * sinA) * view.scale,
    H / 2 - orbit.tiltFactor * (-dx * sinA + dy * cosA) * view.scale,
  ];
}

// Inversa exacta de worldToScreenOrbit: el punto de suelo bajo un pixel.
export function screenToWorldOrbit(
  sx: number,
  sy: number,
  view: OrbitView,
  orbit: OrbitState,
  W: number,
  H: number
): [number, number] {
  const a = (orbit.azimuthDeg * Math.PI) / 180;
  const cosA = Math.cos(a);
  const sinA = Math.sin(a);
  const u = (sx - W / 2) / view.scale;
  const w = (H / 2 - sy) / (orbit.tiltFactor * view.scale);
  return [
    view.cx + u * cosA - w * sinA,
    view.cy + u * sinA + w * cosA,
  ];
}

// Desplazamiento de mundo que corresponde a un desplazamiento de
// pantalla (para el pan con orbita: el centro se mueve en contra).
// Devuelve el vector (dx, dy) de mundo que en pantalla se ve como
// (dxPx, dyPx); el pan hace centro -= vector.
export function panDeltaOrbit(
  dxPx: number,
  dyPx: number,
  view: OrbitView,
  orbit: OrbitState
): { dx: number; dy: number } {
  const a = (orbit.azimuthDeg * Math.PI) / 180;
  const cosA = Math.cos(a);
  const sinA = Math.sin(a);
  const u = dxPx / view.scale;
  const w = -dyPx / (orbit.tiltFactor * view.scale);
  return { dx: u * cosA - w * sinA, dy: u * sinA + w * cosA };
}

// Zoom anclado en un punto de pantalla con orbita: el punto de suelo
// bajo (sx, sy) queda bajo (sx, sy) tras el cambio de escala. Devuelve
// el nuevo centro y escala (con el mismo clamp que el zoom clasico).
export function zoomAtPointOrbit(
  view: OrbitView,
  orbit: OrbitState,
  sx: number,
  sy: number,
  factor: number,
  W: number,
  H: number,
  // Fase 39: piso de zoom de la escena (ver clampScale en gestures.ts).
  floor?: number
): OrbitView {
  const [wx, wy] = screenToWorldOrbit(sx, sy, view, orbit, W, H);
  const scale = clampScale(view.scale * factor, floor);
  const a = (orbit.azimuthDeg * Math.PI) / 180;
  const cosA = Math.cos(a);
  const sinA = Math.sin(a);
  const u = (sx - W / 2) / scale;
  const w = (H / 2 - sy) / (orbit.tiltFactor * scale);
  return {
    scale,
    cx: wx - (u * cosA - w * sinA),
    cy: wy - (u * sinA + w * cosA),
  };
}

// Las cuatro esquinas de la pantalla proyectadas al suelo, en orden
// [sup-izq, sup-der, inf-izq, inf-der] de pantalla. Con orbita forman
// un rombo (o un trapecio por la inclinacion); sin orbita, el rectangulo
// alineado a ejes de siempre.
export function groundFootprintCorners(
  view: OrbitView,
  orbit: OrbitState,
  W: number,
  H: number
): [number, number][] {
  return [
    screenToWorldOrbit(0, 0, view, orbit, W, H),
    screenToWorldOrbit(W, 0, view, orbit, W, H),
    screenToWorldOrbit(0, H, view, orbit, W, H),
    screenToWorldOrbit(W, H, view, orbit, W, H),
  ];
}

// Caja alineada a ejes que envuelve la huella: es lo que consume el
// sistema de tiles (su rango de grilla trabaja sobre rectangulos). En
// default es exactamente la huella clasica.
export function groundFootprintRect(
  view: OrbitView,
  orbit: OrbitState,
  W: number,
  H: number
): GroundExtent {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of groundFootprintCorners(view, orbit, W, H)) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { minX, maxX, minY, maxY };
}
