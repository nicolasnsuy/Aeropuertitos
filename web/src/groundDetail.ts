// Detalle de suelo procedural (Fase 12, modo "Detallado"): la matematica
// pura detras del enriquecimiento de la capa de suelo (losas de hormigon
// con juntas, goma de neumatorios en zonas de contacto, manchas en
// puertas, parches, variacion de pasto). El dibujo vive en groundLayer.ts
// y consume estas funciones; todo es determinista por semilla (hashes de
// coordenadas de mundo), asi el mismo aeropuerto se ve igual en la base,
// en los tiles y entre visitas, sin costo por frame: el detalle se hornea
// en las texturas.
//
// Las compuertas son por resolucion del render (px por metro de la vista
// que se esta horneando): la base (~0,5-0,9 px/m) recibe solo lo que se
// lee a esa escala (goma, parches, bordes sucios) y los tiles de la Fase
// 8.2 (2,5 px/m) reciben ademas losas, manchas y lead-ins pintados.

// Compuertas de detalle en px/m (escala efectiva de la vista).
export const DETAIL_GATES = {
  GRASS_PATCH: 0.04, // variacion de pasto: casi siempre (es barata y amplia)
  RUBBER: 0.15, // goma en zonas de contacto
  PATCH: 0.3, // parches de asfalto/hormigon
  DIRT_EDGE: 0.3, // suciedad en bordes de pavimento
  STAIN: 0.7, // manchas de aceite bajo los stands
  JOINT: 1.1, // losas y juntas de plataforma
  LEADIN: 1.3, // lineas de ingreso y numeros de puerta pintados
} as const;

// Paso de la grilla de losas de hormigon en plataforma (m): las losas de
// plataforma reales rondan 6-7,5 m.
export const SLAB_STEP_M = 6.5;
// Largo de la zona de contacto con goma desde cada umbral (m).
export const RUBBER_LEN_M = 900;
// Tamanio de celda del ruido de valor para parches de pasto (m).
export const GRASS_NOISE_CELL_M = 170;

// Hash entero estable (mismo espiritu que hash2 de groundLayer, local a
// este modulo para no acoplar): coordenadas -> [0, 1).
export function hash01(x: number, y: number, seed = 0): number {
  let h = (Math.round(x) * 374761393 + Math.round(y) * 668265263 + seed * 974711) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Tono por losa: variacion determinista de luminancia en [-1, 1] segun el
// indice de losa y una semilla por plataforma.
export function slabTone(i: number, j: number, seed: number): number {
  return hash01(i * SLAB_STEP_M, j * SLAB_STEP_M, seed) * 2 - 1;
}

// Indices de losas que cubren un rango de mundo en un eje.
export function slabIndexRange(min: number, max: number, step: number = SLAB_STEP_M): [number, number] {
  return [Math.floor(min / step), Math.floor(max / step)];
}

// Perfil de goma en la zona de contacto: 0 fuera de la zona, sube entre
// 40 y 160 m del umbral (los neumaticos ya apoyaron y frenan), meseta
// hasta 450 m y caida suave hasta RUBBER_LEN_M. d = distancia al umbral.
export function rubberProfile(d: number): number {
  if (!(d > 0) || d >= RUBBER_LEN_M) return 0;
  if (d < 40) return (d / 40) * 0.35;
  if (d < 160) return 0.35 + ((d - 40) / 120) * 0.65;
  if (d <= 450) return 1;
  return 1 - (d - 450) / (RUBBER_LEN_M - 450);
}

// Ancho total de la mancha de goma a una distancia del umbral (m): las
// huellas se abren al dispersarse los aterrizajes y se cierran al final.
export function rubberWidth(d: number): number {
  const t = Math.min(1, Math.max(0, d / 700));
  return 5.5 + 6.5 * Math.sin(t * Math.PI * 0.82);
}

// Intensidad de uso por pista (determinista por ref): las pistas
// principales acumulan mas goma que las secundarias.
export function runwayUsage(ref: string | null | undefined): number {
  if (!ref) return 0.7;
  let h = 0;
  for (let i = 0; i < ref.length; i++) h = (Math.imul(h, 31) + ref.charCodeAt(i)) | 0;
  return 0.55 + (((h >>> 0) % 100) / 100) * 0.45;
}

// Ruido de valor suave: interpolacion bilineal de hashes en una grilla de
// celda dada. Devuelve [0, 1); sirve para parches de pasto y desgaste.
export function valueNoise(x: number, y: number, cellM: number = GRASS_NOISE_CELL_M, seed = 7): number {
  const gx = x / cellM, gy = y / cellM;
  const ix = Math.floor(gx), iy = Math.floor(gy);
  const fx = gx - ix, fy = gy - iy;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash01(ix * cellM, iy * cellM, seed);
  const b = hash01((ix + 1) * cellM, iy * cellM, seed);
  const c = hash01(ix * cellM, (iy + 1) * cellM, seed);
  const d = hash01((ix + 1) * cellM, (iy + 1) * cellM, seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

// Mancha de aceite/desgaste de un stand, determinista por su posicion:
// radio y alfa dentro de rangos sobrios (se lee como suciedad, no como
// un dibujo).
export function standStain(x: number, y: number): { r: number; alpha: number } {
  const h1 = hash01(x, y, 41);
  const h2 = hash01(x, y, 97);
  return { r: 6 + h1 * 5, alpha: 0.14 + h2 * 0.12 };
}

// Iluminacion de plataforma nocturna (Fase 12): los mastiles de
// floodlight de un aeropuerto real dejan charcos de luz calida sobre
// las puertas y los frentes de terminal; sin ellos la noche horneada
// era un plano oscuro uniforme y no se ubicaba ningun avion. Los
// charcos se hornean en la textura de suelo nocturna (groundLayer):
// uno por stand y uno por edificio de terminal/hangar, con el mismo
// perfil radial (centro, meseta suave, borde que cae a cero).
export const FLOODLIGHT = {
  // Tono calido de lampara de plataforma (sodio/vapor), como cadena
  // "r,g,b" para armar el rgba en el canvas.
  COLOR: "255,206,132",
  STAND_RADIUS_M: 46,
  STAND_ALPHA: 0.17,
  TERMINAL_ALPHA: 0.21,
  TERMINAL_MIN_AREA_M2: 600,
  TERMINAL_RADIUS_MIN_M: 55,
  TERMINAL_RADIUS_MAX_M: 120,
} as const;

// Radio del charco de un edificio segun su superficie: crece con la
// raiz del area (el frente iluminado es lineal, no el area entera) y
// queda acotado a un mastil grande creible.
export function floodlightRadiusM(areaM2: number): number {
  const r = Math.sqrt(Math.max(0, areaM2)) * 0.9;
  return Math.min(FLOODLIGHT.TERMINAL_RADIUS_MAX_M, Math.max(FLOODLIGHT.TERMINAL_RADIUS_MIN_M, r));
}
