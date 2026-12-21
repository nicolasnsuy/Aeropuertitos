// Anclaje de aviones en tierra (Fase 10.1): donde se DIBUJA un avion
// respecto del punto que reporta el ADS-B (y del stand que ocupa).
//
// El problema (captura del usuario en DCA): los aviones estacionados
// quedaban con el morro DENTRO de la terminal. Causas encadenadas:
//  1. Los modelos se anclan por su CENTRO en el punto reportado: el
//     morro sobresale medio largo de avion hacia adelante del punto.
//  2. El punto ADS-B en tierra no es el centro del avion: la antena
//     GPS va en el fuselaje delantero, cerca del tren de morro.
//  3. El factor de tamano de dibujo (1,35/1,7) escala el modelo desde
//     su centro: el morro se mete todavia mas en el edificio.
//
// La regla nueva, estilo tracker real: el punto de referencia en
// tierra es el TREN DE MORRO.
//  - Si el avion ocupa un stand (el matching de ocupacion de la Fase
//    2 ya viene en los datos en vivo: cada stand trae el hex de su
//    ocupante), el tren de morro se apoya EXACTO en el punto del
//    stand (los parking_position de OSM son los puntos de parada) y
//    el avion crece hacia atras desde ahi, como un avion real
//    estacionado. El rumbo es el del ADS-B: ni StandInfo ni la
//    geometria traen orientacion por stand.
//  - Si no ocupa ningun stand (rodando, esperando, mal reportado), el
//    punto ADS-B se trata como el tren de morro y el centro se corre
//    hacia atras la misma distancia.
//  - En el aire no cambia nada.
//
// El centro resultante es funcion del largo DIBUJADO (largo por el
// factor de tamano): con el factor en 1,7 el tren queda igual de fijo
// y el avion crece hacia atras. Todo lo que cuelga de la posicion
// dibujada (jet bridges por la puerta, sets de servicio, anillo de
// seleccion, anclas de picking/coleccion) usa este mismo centro.
//
// Distancias del tren de morro: en el modelo 3D la estacion de morro
// esta a 0,36 L del centro (gl/modelDetails.ts gearConfigFor), o sea
// a 0,14 L del morro. Este modulo usa la misma fraccion para los dos
// motores (el 2D no tiene estaciones de tren propias).

export const NOSE_GEAR_FROM_NOSE_FRAC = 0.14;
export const NOSE_GEAR_FROM_CENTER_FRAC = 0.5 - NOSE_GEAR_FROM_NOSE_FRAC;
// Luz minima entre el morro y el edificio (Fase 28).
export const NOSE_CLEAR_M = 1.5;

export interface ParkedAnchorInput {
  x: number;
  y: number;
  // Rumbo en grados (0 = norte, horario). Sin rumbo no hay correccion
  // posible: se devuelve el punto tal cual.
  headingDeg: number | null;
  ground: boolean;
  lengthM: number;
  // Factor de tamano de dibujo (1 / 1,35 / 1,7).
  sizeF: number;
  // Stand que ocupa este avion (punto de parada), o null. room: metros
  // libres delante de la marca (Fase 28); si el morro no entra, el avion
  // se corre hacia atras lo que falte.
  stand: { x: number; y: number; room?: number } | null;
}

export interface ParkedAnchorResult {
  // Centro DIBUJADO del avion.
  x: number;
  y: number;
  snapped: boolean;
}

// Direccion del rumbo en el marco local (x este, y norte).
export function headingDir(headingDeg: number): [number, number] {
  const h = (headingDeg * Math.PI) / 180;
  return [Math.sin(h), Math.cos(h)];
}

// Fase 35: la misma direccion escrita en un par reutilizable (los
// caminos por frame — separacion en tierra, anclaje — no asignan una
// tupla por avion y pasada).
export interface DirPair {
  x: number;
  y: number;
}

export function headingDirInto(headingDeg: number, out: DirPair): DirPair {
  const h = (headingDeg * Math.PI) / 180;
  out.x = Math.sin(h);
  out.y = Math.cos(h);
  return out;
}

// Donde queda el tren de morro de un avion cuyo centro dibujado es
// (cx, cy): el punto que la regla de anclaje fija al stand o al
// punto reportado.
export function noseGearPoint(
  cx: number,
  cy: number,
  headingDeg: number,
  lengthM: number,
  sizeF: number
): [number, number] {
  const [dx, dy] = headingDir(headingDeg);
  const d = NOSE_GEAR_FROM_CENTER_FRAC * lengthM * sizeF;
  return [cx + dx * d, cy + dy * d];
}

// Donde queda la punta del morro de un avion centrado en (cx, cy).
export function noseTipPoint(
  cx: number,
  cy: number,
  headingDeg: number,
  lengthM: number,
  sizeF: number
): [number, number] {
  const [dx, dy] = headingDir(headingDeg);
  const d = 0.5 * lengthM * sizeF;
  return [cx + dx * d, cy + dy * d];
}

export function parkedAnchorTransform(inp: ParkedAnchorInput): ParkedAnchorResult {
  return parkedAnchorTransformInto(inp, { x: 0, y: 0, snapped: false });
}

// Fase 35: la misma transformacion escribiendo en un resultado
// reutilizable (el renderer la llama 1-2 veces por avion y frame).
export function parkedAnchorTransformInto(
  inp: ParkedAnchorInput,
  out: ParkedAnchorResult
): ParkedAnchorResult {
  const { x, y, headingDeg, ground, lengthM, sizeF, stand } = inp;
  if (
    !ground ||
    headingDeg == null ||
    !Number.isFinite(headingDeg) ||
    !Number.isFinite(lengthM) ||
    lengthM <= 0 ||
    !Number.isFinite(sizeF) ||
    sizeF <= 0
  ) {
    out.x = x;
    out.y = y;
    out.snapped = false;
    return out;
  }
  const [dx, dy] = headingDir(headingDeg);
  const back = NOSE_GEAR_FROM_CENTER_FRAC * lengthM * sizeF;
  if (stand && Number.isFinite(stand.x) && Number.isFinite(stand.y)) {
    // El tren de morro va EXACTO al punto del stand; el centro queda
    // hacia atras y el morro sobresale del punto solo la distancia
    // fisica morro-tren (0,14 L dibujados), como en un avion real.
    const nose = NOSE_GEAR_FROM_NOSE_FRAC * lengthM * sizeF;
    const short = stand.room != null && Number.isFinite(stand.room) ? Math.max(0, nose + NOSE_CLEAR_M - stand.room) : 0;
    out.x = stand.x - dx * (back + short);
    out.y = stand.y - dy * (back + short);
    out.snapped = true;
    return out;
  }
  // Sin stand: el punto reportado se trata como el tren de morro.
  out.x = x - dx * back;
  out.y = y - dy * back;
  out.snapped = false;
  return out;
}

// Histeresis de anclaje en stand: una vez que un avion estacionado queda
// fijado a una puerta, se mantiene anclado mientras no salga claramente
// (evita que picos breves de jitter GPS de 2-4 kt lo hagan derivar o
// retroceder en puertas de cobertura floja como SKBO).
export const STAND_LOCK_RELEASE_KT = 4;
export const STAND_LOCK_RELEASE_M = 45;

export function shouldKeepStandLock(
  x: number,
  y: number,
  speedKt: number | null,
  standX: number,
  standY: number
): boolean {
  if (speedKt != null && Number.isFinite(speedKt) && speedKt >= STAND_LOCK_RELEASE_KT) {
    return false;
  }
  return Math.hypot(x - standX, y - standY) <= STAND_LOCK_RELEASE_M;
}
