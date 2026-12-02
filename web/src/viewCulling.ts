// Render guiado por la vista (Fase 16): logica pura de recorte
// espacial y cadencia. El usuario pidio "renderizar bien donde estoy
// viendo y no renderizar lo demas, a menos que me aleje o el costo
// sea infimo". Lo que ya era asi (tiles de suelo por huella, fundido
// de luces por zoom, tope FULL, camara de sombras acotada, satelital
// por extension pedida) queda; esta fase ataca lo que se pagaba
// entero aunque estuviera fuera de pantalla:
//
//  - Las ~8.800 luces del aerodromo eran UN Points por categoria y
//    placa: el culling de three.js es por objeto, asi que el set
//    entero se procesaba en vertices cada frame aunque la camara
//    mirara una sola terminal. Ahora las luces se parten en CHUNKS
//    por celda de grilla (600 m, la misma grilla que los tiles de
//    suelo): cada chunk lleva su esfera envolvente y el frustum lo
//    descarta sin tocar sus vertices.
//  - Los edificios fusionados (<= 4 mallas por placa) tenian el
//    mismo problema al acercar. Se fusionan por SECTOR de grilla y
//    tipo de fachada, con una regla adaptativa: el tamano de celda
//    crece por una escalera hasta que el conteo de mallas de la
//    placa entra en un tope (a zoom amplio todas dibujan, y son
//    pocas; a zoom cercano el frustum descarta casi todos los
//    sectores).
//  - Los aviones fuera de vista no necesitan su actualizacion de
//    nodo cada frame: su estado renderizado es funcion pura del
//    tiempo (motion.ts / playback.ts), asi que actualizarlos a
//    cadencia reducida no cuesta correccion: al reentrar estan
//    exactamente donde deben. La cadencia la decide shouldUpdateNode.
//  - El motor 2D recorta por pantalla con margen por entidad
//    (offscreenPx): el margen viejo fijo de 6 px para autos dejaba
//    que un bus desapareciera todavia visible en el borde.
//
// Sin three, sin canvas, sin DOM: todo testeable en node.

// ---------- grilla espacial ----------

// Celda de chunk de luces (m): la grilla de los tiles de suelo.
export const CHUNK_CELL_M = 600;

export interface WorldRect {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

export function cellIndex(v: number, cellM: number): number {
  return Math.floor(v / cellM);
}

export function cellKey(cx: number, cy: number): string {
  return `${cx},${cy}`;
}

// Caja de mundo de una celda de la grilla.
export function chunkBounds(cx: number, cy: number, cellM: number): WorldRect {
  return {
    minX: cx * cellM,
    maxX: (cx + 1) * cellM,
    minY: cy * cellM,
    maxY: (cy + 1) * cellM,
  };
}

// Centro y radio de la esfera envolvente de una celda: el radio es
// la semidiagonal, asi la esfera cubre la celda entera (una luz en
// una esquina queda sobre la esfera, nunca fuera).
export function chunkSphere(
  cx: number,
  cy: number,
  cellM: number
): { centerX: number; centerY: number; radiusM: number } {
  return {
    centerX: (cx + 0.5) * cellM,
    centerY: (cy + 0.5) * cellM,
    radiusM: cellM * Math.SQRT1_2,
  };
}

export interface Chunk<T> {
  key: string;
  cx: number;
  cy: number;
  items: T[];
  bounds: WorldRect;
  centerX: number;
  centerY: number;
  radiusM: number;
}

// Agrupa items por celda de grilla. Cada item cae en EXACTAMENTE un
// chunk (el de su posicion) y el orden de salida es determinista
// (por clave de celda), para que la construccion de la escena no
// dependa del orden de entrada.
export function chunkByCell<T>(
  items: readonly T[],
  xOf: (item: T) => number,
  yOf: (item: T) => number,
  cellM: number = CHUNK_CELL_M
): Chunk<T>[] {
  const byKey = new Map<string, Chunk<T>>();
  for (const item of items) {
    const cx = cellIndex(xOf(item), cellM);
    const cy = cellIndex(yOf(item), cellM);
    const key = cellKey(cx, cy);
    let chunk = byKey.get(key);
    if (!chunk) {
      const s = chunkSphere(cx, cy, cellM);
      chunk = {
        key, cx, cy, items: [],
        bounds: chunkBounds(cx, cy, cellM),
        centerX: s.centerX, centerY: s.centerY, radiusM: s.radiusM,
      };
      byKey.set(key, chunk);
    }
    chunk.items.push(item);
  }
  return [...byKey.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

// ---------- rectangulos de mundo ----------

export function expandWorldRect(rect: WorldRect, marginM: number): WorldRect {
  return {
    minX: rect.minX - marginM,
    maxX: rect.maxX + marginM,
    minY: rect.minY - marginM,
    maxY: rect.maxY + marginM,
  };
}

export function rectIntersects(a: WorldRect, b: WorldRect): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

export function pointInRect(rect: WorldRect, x: number, y: number): boolean {
  return x >= rect.minX && x <= rect.maxX && y >= rect.minY && y <= rect.maxY;
}

// Margen de cadencia alrededor de la huella visible: un piso en
// metros (un avion rapido no cruza 250 m sin ser visto entre dos
// cadencias) mas una fraccion del lado mayor de la huella (a zoom
// amplio la huella ya es enorme y el margen acompana).
export function viewMarginM(footprint: WorldRect): number {
  const side = Math.max(footprint.maxX - footprint.minX, footprint.maxY - footprint.minY);
  return Math.max(250, side * 0.2);
}

// ---------- sectores de edificios (regla adaptativa) ----------

// Tope de mallas de edificios por placa (paredes por sector y tipo
// + detalle de techo por sector). Antes de esta fase eran <= 5 por
// placa; el tope deja crecer el conteo a cambio de que el frustum
// pueda descartar sectores, y la escalera de celdas garantiza que
// ni el aeropuerto denso (DCA, 3.119 edificios) lo supere.
export const BUILDING_MESH_CAP = 96;
export const BUILDING_CELL_LADDER_M: readonly number[] = [600, 900, 1200, 1800, 2400, 3600, 5400];

// Conteo de mallas que produciria un tamano de celda: una por cada
// par (sector, tipo) presente mas una de techo por sector presente.
export function buildingMeshCount(
  items: readonly { x: number; y: number; kind: string }[],
  cellM: number
): number {
  const pairs = new Set<string>();
  const cells = new Set<string>();
  for (const it of items) {
    const k = cellKey(cellIndex(it.x, cellM), cellIndex(it.y, cellM));
    pairs.add(`${k}|${it.kind}`);
    cells.add(k);
  }
  return pairs.size + cells.size;
}

// Elige el MENOR tamano de celda de la escalera cuyo conteo de
// mallas entra en el tope; si ninguno entra, el mayor de la
// escalera (sectores enormes, culling grueso pero conteo minimo).
export function chooseBuildingCellM(
  items: readonly { x: number; y: number; kind: string }[],
  cap: number = BUILDING_MESH_CAP,
  ladder: readonly number[] = BUILDING_CELL_LADDER_M
): { cellM: number; meshCount: number } {
  let last = ladder[ladder.length - 1];
  let lastCount = buildingMeshCount(items, last);
  for (const cellM of ladder) {
    const n = buildingMeshCount(items, cellM);
    if (n <= cap) return { cellM, meshCount: n };
    last = cellM;
    lastCount = n;
  }
  return { cellM: last, meshCount: lastCount };
}

// ---------- cadencia de actualizacion de aviones ----------

// Cadencia de los aviones fuera de vista: medio segundo. Su estado
// es funcion pura del tiempo (el muestreo de motion/playback no
// depende de cuantos frames se muestreo antes), asi que al volver
// a entrar en vista el nodo se pone al dia en una sola actualizacion
// con el dt acumulado, sin correccion visible.
export const OFFVIEW_UPDATE_MS = 500;

export interface CadenceArgs {
  // Dentro de la huella visible + margen.
  inView: boolean;
  // Seleccionado o seguido: siempre al dia, este donde este.
  always: boolean;
  lastUpdateMs: number;
  nowMs: number;
  offViewMs?: number;
}

export function shouldUpdateNode(a: CadenceArgs): boolean {
  if (a.always || a.inView) return true;
  return a.nowMs - a.lastUpdateMs >= (a.offViewMs ?? OFFVIEW_UPDATE_MS);
}

// ---------- recorte 2D por pantalla ----------

// true si un punto de pantalla con `marginPx` de entidad alrededor
// queda entero fuera del canvas: no hay nada que dibujar. El margen
// es por entidad (media diagonal del modelo en px + holgura), no un
// fijo: un bus de 11 m a zoom cercano mide decenas de px y con el
// margen viejo de 6 px desaparecia todavia visible.
export function offscreenPx(
  sx: number,
  sy: number,
  marginPx: number,
  W: number,
  H: number
): boolean {
  return sx < -marginPx || sy < -marginPx || sx > W + marginPx || sy > H + marginPx;
}
