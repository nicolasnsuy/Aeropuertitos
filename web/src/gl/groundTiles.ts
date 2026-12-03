// Suelo WebGL por zonas (Fase 8.2): la textura base de la Fase 5 cubre
// todo el campo con el lado largo capado (IAD 1,87 m/px, DCA 0,91 m/px)
// y al acercar se ablanda. Este modulo define la grilla de tiles de alta
// resolucion que se superponen a la base solo donde la camara esta cerca:
// cada tile se renderiza con el MISMO dibujo 2D de la capa de suelo
// (drawGroundLayer) recortado a su rectangulo, a ~0,4 m/px.
//
// Todo lo de aca es logica pura y testeable: indices de grilla, conjunto
// visible, histeresis de activacion, plan de canvas, transformada UV del
// sangrado (bleed) y la LRU de residencia. El manejo de meshes three.js
// vive en renderer.ts y el render del canvas en App.tsx (via el bridge).
import type { GroundExtent } from "./groundTexture";

// Lado del tile en metros de mundo. 600 m hace limpia la matematica de
// grilla y, a 0,4 m/px, el canvas del tile queda en ~1500 px.
export const TILE_SIZE_M = 600;
// Resolucion objetivo de los tiles: 0,4 m/px (2,5 px/m), unas 4,7 veces
// mas fino que la base de IAD (1,87 m/px) y 2,3 que la de DCA (0,91).
export const TILE_TARGET_MPP = 0.4;
export const TILE_TARGET_PPM = 1 / TILE_TARGET_MPP;
// Sangrado por borde: el canvas del tile se renderiza expandido estos
// metros y la UV se inseta en la misma proporcion, asi el filtrado en
// los bordes muestrea pixeles reales del vecino y no aparecen costuras
// ni lineas oscuras entre tiles.
export const TILE_BLEED_M = 8;
// Tope del canvas de un tile (con sangrado: (600 + 16) * 2,5 = 1540 px).
export const TILE_CANVAS_MAX_PX = 2048;
// Levantamiento de los planos tile sobre el plano base: 15 cm bastan
// para que nunca haya z-fighting (ademas el material usa polygonOffset)
// y no se notan contra las bases de edificios ni los aviones en tierra.
export const TILE_Y_OFFSET_M = 0.15;
// Histeresis de activacion contra la resolucion de la base: los tiles
// entran cuando la escala de pantalla supera ENTER x la ppm de la base
// y salen recien por debajo de EXIT x, para no parpadear en el borde al
// hacer zoom suave. Fase 12 (ajuste): ENTER bajo de 1,1 a 0,8 tras la
// captura de Nico donde el suelo se veia borroso en un zoom de trabajo:
// con 1,1 los tiles recien aparecian cuando la base ya se magnificaba
// (pantalla a 1,70 m/px en IAD con base de 1,87 m/px, Calidad Alta), y
// entre la generacion perezosa (1 tile por frame) y el angulo rasante
// de la vista inclinada el tramo borroso se notaba. Con 0,8 los tiles
// (0,4 m/px nativos) empiezan a generarse con la base todavia en
// minificacion leve (pantalla a 2,34 m/px en IAD Alta) y ya estan
// puestos cuando el usuario llega a la resolucion de la base.
export const TILE_ENTER_RATIO = 0.8;
export const TILE_EXIT_RATIO = 0.65;
// Margen alrededor de la huella visible, en tiles: los del anillo
// exterior ya estan listos cuando el usuario panea un poco.
export const TILE_MARGIN = 1;

// Nivel fino (Fase 20, tinta): tiles de 150 m a 0,1 m/px sobre los de 600 m,
// solo con la camara muy cerca. Sus claves llevan el prefijo FINE_PREFIX.
export const FINE_TILE_SIZE_M = 150;
export const FINE_TILE_BLEED_M = 2;
export const FINE_TILE_PPM = 10;
export const FINE_TILE_Y_OFFSET_M = 0.25;
export const FINE_ENTER_SCALE = 3.2;
export const FINE_EXIT_SCALE = 2.6;
export const FINE_PREFIX = "f";
// Parte del tope del escalon que puede ocupar el nivel fino.
export const FINE_CAP_SHARE = 0.6;
// Fase 32: piso de tiles finos. Con 1440x900 a 3,2 px/m y el mapa girado
// 28 grados la huella pide ~36; con el 60 % del tope (12 en Media, 24 en
// Alta) solo el centro de la pantalla tenia detalle.
export const FINE_MIN_CAP = 40;

export function nextFineActive(wasActive: boolean, scale: number): boolean {
  return wasActive ? scale >= FINE_EXIT_SCALE : scale > FINE_ENTER_SCALE;
}

// Rango de una grilla de 600 m expresado en la grilla fina.
export function fineRange(r: TileRange): TileRange {
  const k = TILE_SIZE_M / FINE_TILE_SIZE_M;
  return { i0: r.i0 * k, i1: r.i1 * k + k - 1, j0: r.j0 * k, j1: r.j1 * k + k - 1 };
}

export interface TileRange {
  i0: number;
  i1: number;
  j0: number;
  j1: number;
}

export function tileKey(i: number, j: number): string {
  return `${i},${j}`;
}

export function parseTileKey(key: string): { i: number; j: number } | null {
  const parts = key.split(",");
  if (parts.length !== 2) return null;
  const i = Number(parts[0]);
  const j = Number(parts[1]);
  if (!Number.isInteger(i) || !Number.isInteger(j)) return null;
  return { i, j };
}

// Rectangulo de mundo [minX, maxX) x [minY, maxY) del tile (i, j). La
// grilla esta anclada al origen del marco local: el tile (0, 0) cubre
// [0, size) x [0, size). Con coordenadas negativas, floor ubica bien:
// x = -1 cae en el tile -1, que cubre [-size, 0).
export function tileRect(i: number, j: number, size: number = TILE_SIZE_M): GroundExtent {
  return {
    minX: i * size,
    maxX: (i + 1) * size,
    minY: j * size,
    maxY: (j + 1) * size,
  };
}

// Rango de tiles que intersectan un rectangulo de mundo. El borde maximo
// es inclusivo a proposito: si maxX cae justo sobre una linea de grilla,
// se incluye el tile siguiente (cuesta un tile de mas, nunca un hueco).
export function tileRangeForRect(rect: GroundExtent, size: number = TILE_SIZE_M): TileRange {
  return {
    i0: Math.floor(rect.minX / size),
    i1: Math.floor(rect.maxX / size),
    j0: Math.floor(rect.minY / size),
    j1: Math.floor(rect.maxY / size),
  };
}

export function expandRect(rect: GroundExtent, m: number): GroundExtent {
  return {
    minX: rect.minX - m,
    maxX: rect.maxX + m,
    minY: rect.minY - m,
    maxY: rect.maxY + m,
  };
}

// Tiles necesarios para una huella visible: el rango de la huella
// expandida `margin` tiles por lado, ordenado por distancia del centro
// del tile al centro de la huella (los del centro se generan y se
// conservan primero; los del borde son los primeros prescindibles).
export function visibleTileKeys(
  footprint: GroundExtent,
  size: number = TILE_SIZE_M,
  margin: number = TILE_MARGIN
): string[] {
  const range = tileRangeForRect(footprint, size);
  const cx = (footprint.minX + footprint.maxX) / 2;
  const cy = (footprint.minY + footprint.maxY) / 2;
  const out: { key: string; d2: number }[] = [];
  for (let i = range.i0 - margin; i <= range.i1 + margin; i++) {
    for (let j = range.j0 - margin; j <= range.j1 + margin; j++) {
      const r = tileRect(i, j, size);
      const mx = (r.minX + r.maxX) / 2 - cx;
      const my = (r.minY + r.maxY) / 2 - cy;
      out.push({ key: tileKey(i, j), d2: mx * mx + my * my });
    }
  }
  out.sort((a, b) => a.d2 - b.d2);
  return out.map((o) => o.key);
}

// Reparto de tiles entre placas con UN tope compartido (Fase 11,
// Regional en WebGL): la escena regional tiene dos grillas (una por
// aeropuerto, cada una con su rango en el marco comun) pero el tope de
// residencia del escalon de calidad es de la ESCENA, no por placa.
// visibleTileKeys ya ordena por distancia al centro de la huella, asi
// que filtrar ese orden por la union de rangos y cortar en el tope
// asigna el presupuesto a los tiles mas cercanos al centro de la
// vista: la placa mas cercana se sirve primero y la lejana recibe lo
// que queda. `ranges` trae solo las placas ACTIVAS (histeresis por
// placa en el renderer): una placa inactiva no consume presupuesto.
export function allocateTiles(
  footprint: GroundExtent,
  ranges: TileRange[],
  cap: number,
  size: number = TILE_SIZE_M,
  margin: number = TILE_MARGIN
): string[] {
  if (cap <= 0 || !ranges.length) return [];
  const out: string[] = [];
  for (const key of visibleTileKeys(footprint, size, margin)) {
    const p = parseTileKey(key);
    if (!p) continue;
    const inside = ranges.some(
      (r) => p.i >= r.i0 && p.i <= r.i1 && p.j >= r.j0 && p.j <= r.j1
    );
    if (!inside) continue;
    out.push(key);
    if (out.length >= cap) break;
  }
  return out;
}

// Decision de activacion con histeresis: `scale` es la escala de
// pantalla (px por metro en X, la del estado de vista compartido) y
// `basePpm` la resolucion de la textura base (px por metro). Sin base
// valida (basePpm <= 0) nunca se activa.
export function nextTilesActive(wasActive: boolean, scale: number, basePpm: number): boolean {
  if (!(basePpm > 0) || !(scale > 0)) return false;
  const ratio = scale / basePpm;
  if (wasActive) return ratio >= TILE_EXIT_RATIO;
  return ratio > TILE_ENTER_RATIO;
}

export interface TileCanvasPlan {
  // Lado del canvas en px (cuadrado: el tile es cuadrado y el sangrado
  // es simetrico).
  canvasPx: number;
  // Pixeles por metro efectivos (puede bajar si el tope de canvas manda).
  ppm: number;
  metersPerPixel: number;
  // Lado del rectangulo renderizado en metros (tile + sangrado x 2).
  regionM: number;
}

// Plan del canvas de un tile: renderiza el tile expandido por el
// sangrado a la resolucion objetivo, capado al maximo de canvas.
export function tileCanvasPlan(
  size: number = TILE_SIZE_M,
  bleed: number = TILE_BLEED_M,
  targetPpm: number = TILE_TARGET_PPM,
  maxPx: number = TILE_CANVAS_MAX_PX
): TileCanvasPlan {
  const regionM = size + bleed * 2;
  const ppm = Math.min(targetPpm, maxPx / regionM);
  return {
    canvasPx: Math.max(1, Math.round(regionM * ppm)),
    ppm,
    metersPerPixel: 1 / ppm,
    regionM,
  };
}

// Transformada UV del sangrado: el plano cubre solo el tile, pero la
// textura es el render del tile + sangrado. La subregion util ocupa la
// fraccion size/regionM del centro de la textura, simetrica en ambos
// ejes (con flipY de CanvasTexture el calculo vertical da igual porque
// el sangrado es simetrico arriba y abajo).
export function tileUvTransform(
  size: number = TILE_SIZE_M,
  bleed: number = TILE_BLEED_M
): { repeat: number; offset: number } {
  const regionM = size + bleed * 2;
  return { repeat: size / regionM, offset: bleed / regionM };
}

// Presupuesto de TIEMPO para generar tiles (Fase 12.2). Hasta la
// Fase 12.1 la regla era "1 tile por frame": en una GPU/CPU debil un
// solo render de tile (canvas de ~1540 px) puede costar decenas de ms,
// asi que 1 por frame a 30 fps sostenidos era una fabrica de tirones
// al panear. Ahora el renderer mide cuanto costo el ultimo tile
// (media exponencial) y este planificador decide cuantos generar en
// el frame: los que quepan en TILE_GEN_BUDGET_MS segun ese costo,
// con dos guardas:
//  - si el frame anterior ya fue lento (> TILE_GEN_SLOW_FRAME_MS),
//    no se genera nada: el frame manda, el tile espera (la base
//    cubre la zona mientras tanto);
//  - guarda anti-inanicion: si la cola lleva esperando mas de
//    TILE_GEN_STARVATION_MS, se genera 1 aunque el frame venga
//    lento (un tiron aislado es preferible a un hueco eterno).
export const TILE_GEN_BUDGET_MS = 6;
export const TILE_GEN_SLOW_FRAME_MS = 34;
// Fase 32: 600 ms (antes 1,5 s) y vale tambien con frames normales: con
// tiles caros la cola no avanzaba nunca.
export const TILE_GEN_STARVATION_MS = 600;
export const TILE_GEN_MAX_PER_FRAME = 3;
// Fase 32: un tile que cuesta hasta esto se genera igual con el frame
// lento (1 por frame). Los finos miden ~5 ms; con el frame en 40-60 ms
// (zoom, escena cargada) la regla vieja daba 1 tile cada 1,5 s y el
// detalle tardaba medio minuto en llenar la pantalla.
export const TILE_GEN_CHEAP_MS = 8;

export class TileGenBudget {
  private emaGenMs = 0;
  private lastFrameMs = 0;

  noteFrame(ms: number): void {
    if (Number.isFinite(ms) && ms > 0) this.lastFrameMs = ms;
  }

  noteGeneration(ms: number): void {
    if (!Number.isFinite(ms) || ms <= 0) return;
    this.emaGenMs = this.emaGenMs === 0 ? ms : this.emaGenMs * 0.65 + ms * 0.35;
  }

  get genCostMs(): number {
    return this.emaGenMs;
  }

  // Cuantos tiles generar en este frame. queueWaitMs es la espera de
  // la clave mas vieja de la cola (0 si la cola esta vacia o recien
  // encolada).
  allowance(queueWaitMs: number): number {
    if (this.emaGenMs === 0) return 1;
    const starving = queueWaitMs >= TILE_GEN_STARVATION_MS ? 1 : 0;
    if (this.lastFrameMs > TILE_GEN_SLOW_FRAME_MS) {
      return this.emaGenMs <= TILE_GEN_CHEAP_MS ? 1 : starving;
    }
    const n = Math.min(TILE_GEN_MAX_PER_FRAME, Math.floor(TILE_GEN_BUDGET_MS / this.emaGenMs));
    return n > 0 ? n : starving;
  }
}

// Orden de residencia LRU para los tiles generados: el renderer toca
// una clave cuando se usa y, al superar el tope del escalon de calidad,
// desaloja las mas viejas que no esten protegidas (las del conjunto
// visible vigente nunca se desalojan por esta via).
export class TileLru {
  private order: string[] = [];
  private present = new Set<string>();

  touch(key: string): void {
    if (this.present.has(key)) {
      this.order.splice(this.order.indexOf(key), 1);
    } else {
      this.present.add(key);
    }
    this.order.push(key);
  }

  remove(key: string): void {
    if (!this.present.delete(key)) return;
    this.order.splice(this.order.indexOf(key), 1);
  }

  has(key: string): boolean {
    return this.present.has(key);
  }

  get size(): number {
    return this.order.length;
  }

  // Claves desalojables para volver a `cap`: las mas viejas primero,
  // salteando las protegidas. Si todo esta protegido, devuelve menos
  // (o nada): el tope cede ante el conjunto visible.
  evictable(cap: number, protectedKeys: ReadonlySet<string>): string[] {
    const out: string[] = [];
    let excess = this.order.length - cap;
    for (const key of this.order) {
      if (excess <= 0) break;
      if (protectedKeys.has(key)) continue;
      out.push(key);
      excess--;
    }
    return out;
  }

  clear(): void {
    this.order = [];
    this.present.clear();
  }
}
