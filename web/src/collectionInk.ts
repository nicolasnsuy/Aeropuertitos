// Coleccion por aerolinea y tipo (Fase 23), mas las especiales. Vive en su
// propia clave: la v1 (una por aerolinea) queda intacta y la sigue usando la
// vista clasica.
import { loadCollection, saveCollection, type CollectionState, type StorageLike } from "./collection";
import { allLiveries, resolveLivery, type Livery } from "./liveries";

export const COLLECTION_V2_KEY = "aeropuertitos-collection-v2";

// Tipo no registrado: los avistamientos de la v1 no guardaban el tipo.
export const ANY_TYPE = "*";

export function collectionId(livery: Livery, type: string | null | undefined): string {
  return livery.special ? livery.id : `${livery.id}|${(type ?? "").trim().toUpperCase() || ANY_TYPE}`;
}

export function parseCollectionId(id: string): { livery: Livery; type: string | null } {
  if (id.startsWith("REG:")) {
    const livery = resolveLivery(null, id.slice(4));
    return { livery, type: livery.exampleType };
  }
  const [prefix, type] = id.split("|");
  return { livery: resolveLivery(`${prefix}1`, null), type: !type || type === ANY_TYPE ? null : type };
}

export function migrateV1(v1: CollectionState): CollectionState {
  return Object.fromEntries(
    Object.entries(v1).map(([id, e]) => [id.startsWith("REG:") ? id : `${id}|${ANY_TYPE}`, e])
  );
}

// Con la v2 ya guardada (aunque este vacia por un reinicio) no se vuelve a
// migrar la v1.
export function loadInkCollection(storage?: StorageLike): CollectionState {
  const st = storage ?? (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
  try {
    if (st && st.getItem(COLLECTION_V2_KEY) === null) {
      const migrated = migrateV1(loadCollection(st));
      saveCollection(migrated, st, COLLECTION_V2_KEY);
      return migrated;
    }
  } catch {
    // almacenamiento bloqueado: sigue vacia
  }
  return loadCollection(st, COLLECTION_V2_KEY);
}

export interface CollectionCard { id: string; livery: Livery; type: string; typeKnown: boolean; seen: boolean }

// Las vistas primero (la mas reciente arriba); despues, en gris, lo que
// falta: las aerolineas sin ningun avistamiento y las especiales.
export function collectionCards(state: CollectionState): CollectionCard[] {
  const seen = Object.entries(state)
    .sort(([, a], [, b]) => b.firstSeenAt.localeCompare(a.firstSeenAt))
    .map(([id]): CollectionCard => {
      const { livery, type } = parseCollectionId(id);
      return { id, livery, type: type ?? livery.exampleType, typeKnown: type !== null, seen: true };
    })
    .filter((c) => c.livery.id !== "PLAIN");
  const have = new Set(seen.map((c) => c.livery.id));
  const missing = allLiveries()
    .filter((l) => !have.has(l.id))
    .map((livery): CollectionCard => ({
      id: collectionId(livery, livery.exampleType), livery, type: livery.exampleType, typeKnown: true, seen: false,
    }));
  return [...seen, ...missing];
}
