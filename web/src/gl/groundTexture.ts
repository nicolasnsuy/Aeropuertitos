// Textura de suelo WebGL (Fase 5): la escena 3D reusa el render 2D de la
// capa de suelo (drawGroundLayer de App.tsx) como textura sobre un plano.
// Este modulo calcula, de forma pura y testeable, la extension geografica
// que cubre la textura y su resolucion: el lado largo se capa a
// TEXTURE_MAX_PX pixeles.
import type { GeoFeature } from "../types";
import { INK } from "../mode";

export const TEXTURE_MAX_PX = 4096;
// Extension: solo el campo de vuelo propiamente dicho (pistas, taxiways,
// plataformas, terminales, stands y hangares). Los edificios y el
// landuse fuera de esta extension se recortan de la textura (los prismas
// 3D igual se dibujan, sobre el plano base color pasto).
export const GROUND_EXTENT_KINDS = new Set([
  "runway",
  "taxiway",
  "apron",
  "terminal",
  "parking_position",
  "hangar",
]);
export const GROUND_EXTENT_PAD_M = INK ? 260 : 250;

export interface GroundExtent {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function groundExtent(
  features: GeoFeature[],
  padM: number = GROUND_EXTENT_PAD_M
): GroundExtent | null {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const f of features) {
    if (!GROUND_EXTENT_KINDS.has(f.kind)) continue;
    for (const [x, y] of f.path) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX: minX - padM, maxX: maxX + padM, minY: minY - padM, maxY: maxY + padM };
}

// Fase 11 (Regional en WebGL): con DOS placas en la escena hay dos
// texturas base residentes a la vez. En un navegador de Raspberry Pi
// eso es memoria de GPU real: la base de cada placa se capa a 2048 px
// de lado largo cuando la escena tiene mas de una placa (la mitad de
// memoria por textura que el tope de 4096 de un solo aeropuerto). De
// cerca mandan los tiles de la Fase 8.2 (0,4 m/px), asi que la base
// regional mas blanda solo se nota en la vista amplia, donde de todos
// modos se esta magnificando poco. Con una sola placa no cambia nada.
export const REGIONAL_BASE_MAX_PX = 2048;

export function baseTextureMaxPx(qualityMaxPx: number, plateCount: number): number {
  if (plateCount > 1) return Math.min(qualityMaxPx, REGIONAL_BASE_MAX_PX);
  return qualityMaxPx;
}

export interface TexturePlan {
  ppm: number; // pixeles por metro
  metersPerPixel: number;
  widthPx: number;
  heightPx: number;
  centerX: number;
  centerY: number;
  widthM: number;
  heightM: number;
}

// ---------- Fase 39: marco de la escena, piso de zoom y fondo ----------
// Hasta la Fase 38 el mundo medía 140 x 140 km para todos: dos planos
// de ese tamaño (el pasto plano y el anillo de nubes con su ruido fbm
// por píxel) y un piso de zoom global de 0,012 px/m que en una pantalla
// de 1920 encuadra 160 km de ancho, cuando la extensión con detalle de
// un aeropuerto mide 3-8 km (la unión Regional, 42 x 15 km). Al alejar
// la vista el campo quedaba como una mancha en el centro de un mar de
// ruido que se sombreaba entero en cada frame. La Fase 39 ata todo a la
// escena: el marco (extensión + margen) define el encuadre más abierto
// útil y el tamaño de los planos de fondo.

// Margen del marco sobre la extensión con detalle: alcanza para que el
// borde de nubes (que asoma ~0,9 km contando el ruido) se lea como un
// marco alrededor del campo y no como un corte sobre el detalle.
export const SCENE_FRAME_MARGIN_M = 1500;

// Unión de extensiones (en Regional, las de las dos placas en el marco
// común). Sin extensiones válidas devuelve null.
export function unionExtents(extents: GroundExtent[]): GroundExtent | null {
  let out: GroundExtent | null = null;
  for (const e of extents) {
    if (!e || !Number.isFinite(e.minX) || !Number.isFinite(e.maxX)) continue;
    if (!out) {
      out = { ...e };
    } else {
      out.minX = Math.min(out.minX, e.minX);
      out.maxX = Math.max(out.maxX, e.maxX);
      out.minY = Math.min(out.minY, e.minY);
      out.maxY = Math.max(out.maxY, e.maxY);
    }
  }
  return out;
}

// El marco de la escena: la unión de las extensiones con detalle
// agrandada por el margen. Es el rectángulo más abierto que vale la
// pena mirar: más afuera no hay geometría, solo fondo.
export function sceneFrame(
  extents: GroundExtent[],
  marginM: number = SCENE_FRAME_MARGIN_M
): GroundExtent | null {
  const u = unionExtents(extents);
  if (!u) return null;
  return {
    minX: u.minX - marginM,
    maxX: u.maxX + marginM,
    minY: u.minY - marginM,
    maxY: u.maxY + marginM,
  };
}

// Escala (px/m) a la que el marco entra justo en la pantalla con la
// órbita dada: la misma cuenta del encuadre inicial de App.tsx (la caja
// girada por el acimut y comprimida por el factor de inclinación). Es
// el piso de zoom de la escena: por debajo de esta escala la vista
// mostraría más mundo que el marco entero. Con datos no finitos o una
// pantalla sin tamaño devuelve 0 ("sin piso": manda el global).
export function frameMinScale(
  frame: GroundExtent,
  W: number,
  H: number,
  orbit: { azimuthDeg: number; tiltFactor: number }
): number {
  const w = frame.maxX - frame.minX;
  const h = frame.maxY - frame.minY;
  if (!(w > 0) || !(h > 0) || !(W > 0) || !(H > 0)) return 0;
  const f = orbit.tiltFactor;
  if (!(f > 0) || !Number.isFinite(f)) return 0;
  const a = (Math.abs(orbit.azimuthDeg) * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const s = Math.min(
    W / (w * cos + h * sin),
    H / ((w * sin + h * cos) * f)
  );
  return Number.isFinite(s) && s > 0 ? s : 0;
}

// Cuánto se agranda el marco por lado para los planos de fondo (el
// pasto plano y el anillo de nubes), como fracción del lado mayor del
// marco. La huella al piso de zoom es un rombo girado cuyo borde puede
// pasar el marco (las esquinas de pantalla proyectan más lejos que el
// centro): con 0,8 la huella al piso queda contenida en el fondo para
// las pantallas apaisadas habituales (verificado en tests contra la
// huella real de cameraOrbit para 1366x768 a 2560x1440, en tinta y en
// cenital). En pantallas extremas (verticales o ultrapanorámicas) la
// huella puede pasar el fondo en las esquinas lejanas: ahí manda el
// color plano de fondo de la escena, que es el comportamiento buscado
// fuera del detalle. Aun así el fondo queda muy por debajo de los
// 140 km históricos: ~260-700 km² por aeropuerto contra 19.600 km²
// (la Regional, que abarca dos campos a 37 km, ~10.500 km²).
export const BACKDROP_EXPAND_SHARE = 0.8;

export function backdropRect(frame: GroundExtent): GroundExtent {
  const w = frame.maxX - frame.minX;
  const h = frame.maxY - frame.minY;
  const m = BACKDROP_EXPAND_SHARE * Math.max(w, h);
  return {
    minX: frame.minX - m,
    maxX: frame.maxX + m,
    minY: frame.minY - m,
    maxY: frame.maxY + m,
  };
}

export function texturePlan(
  extent: GroundExtent,
  maxPx: number = TEXTURE_MAX_PX
): TexturePlan {
  const widthM = extent.maxX - extent.minX;
  const heightM = extent.maxY - extent.minY;
  const ppm = Math.min(maxPx / widthM, maxPx / heightM);
  return {
    ppm,
    metersPerPixel: 1 / ppm,
    widthPx: Math.max(1, Math.round(widthM * ppm)),
    heightPx: Math.max(1, Math.round(heightM * ppm)),
    centerX: (extent.minX + extent.maxX) / 2,
    centerY: (extent.minY + extent.maxY) / 2,
    widthM,
    heightM,
  };
}
