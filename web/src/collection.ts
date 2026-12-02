// Coleccion de liveries vistas (Fase 4). Una livery cuenta como VISTA solo
// cuando un avion con esa livery se dibuja dentro del viewport a un zoom
// donde el avion se ve a tamano casi real, no por estar en el feed ADS-B
// fuera de pantalla. Regla (constantes abajo):
//  - escala efectiva (px/m en pantalla, ya con el factor de inclinacion)
//    >= SEEN_MIN_EFF_SCALE: a esa escala el factor de "boost" de dibujo para
//    tipos comunes es <= ~1,3, o sea el avion se ve a >= ~60-75% de su
//    tamano proporcional real en el mapa;
//  - el centro del avion esta dentro del viewport con un margen de 30 px.
// El estado persiste en localStorage (clave aeropuertitos-collection-v1).

export const COLLECTION_KEY = "aeropuertitos-collection-v1";
export const SEEN_MIN_EFF_SCALE = 0.085;
export const SEEN_VIEWPORT_MARGIN = 30;

export interface SeenEntry {
  firstSeenAt: string; // ISO
  count: number;
  lastReg: string | null;
}

export type CollectionState = Record<string, SeenEntry>;

export interface SeenCandidate {
  effScale: number;
  sx: number;
  sy: number;
  W: number;
  H: number;
}

export function isSeenCandidate(c: SeenCandidate): boolean {
  if (c.effScale < SEEN_MIN_EFF_SCALE) return false;
  return (
    c.sx >= SEEN_VIEWPORT_MARGIN &&
    c.sy >= SEEN_VIEWPORT_MARGIN &&
    c.sx <= c.W - SEEN_VIEWPORT_MARGIN &&
    c.sy <= c.H - SEEN_VIEWPORT_MARGIN
  );
}

// Marca una livery como vista. Devuelve el estado nuevo (no muta el
// anterior) y si cambio algo. La primera vez fija firstSeenAt; despues solo
// suma count y actualiza lastReg.
export function markSeen(
  state: CollectionState,
  liveryId: string,
  reg: string | null,
  nowIso: string
): { state: CollectionState; changed: boolean } {
  const prev = state[liveryId];
  if (!prev) {
    return {
      state: { ...state, [liveryId]: { firstSeenAt: nowIso, count: 1, lastReg: reg } },
      changed: true,
    };
  }
  return {
    state: {
      ...state,
      [liveryId]: { firstSeenAt: prev.firstSeenAt, count: prev.count + 1, lastReg: reg ?? prev.lastReg },
    },
    changed: true,
  };
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadCollection(
  storage: StorageLike | null = defaultStorage(),
  key = COLLECTION_KEY
): CollectionState {
  if (!storage) return {};
  try {
    const raw = storage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as CollectionState;
    if (!parsed || typeof parsed !== "object") return {};
    const out: CollectionState = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (v && typeof v.count === "number" && typeof v.firstSeenAt === "string") {
        out[k] = { firstSeenAt: v.firstSeenAt, count: v.count, lastReg: v.lastReg ?? null };
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveCollection(
  state: CollectionState,
  storage: StorageLike | null = defaultStorage(),
  key = COLLECTION_KEY
): void {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(state));
  } catch {
    // localStorage lleno o bloqueado: la coleccion es un extra, no rompe.
  }
}

export function resetCollection(storage: StorageLike | null = defaultStorage()): CollectionState {
  if (storage) {
    try {
      storage.removeItem(COLLECTION_KEY);
    } catch {
      // igual que saveCollection
    }
  }
  return {};
}
