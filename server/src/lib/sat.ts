// Proxy de imagenes satelitales (Fase 12, modo "Satelital"): el cliente
// pide tiles XYZ de Esri World Imagery a traves del server, que los baja
// una vez, los cachea en disco (fuera del repo) y los sirve locales. La
// imagery tiene licencia de sus proveedores (Esri, Maxar, Earthstar
// Geographics): jamas se commitea ni se hornea en el bundle; la cache es
// un directorio de datos que se repuebla solo.
//
// Limites: zoom 12..19, concurrencia acotada, cache con tope de bytes y
// purga LRU por fecha de modificacion.
import { mkdir, readFile, rename, stat, unlink, writeFile, readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

export const SAT_ZOOM_MIN = 12;
export const SAT_ZOOM_MAX = 19;
export const SAT_CACHE_MAX_BYTES = 200 * 1024 * 1024; // 200 MB
export const SAT_MAX_CONCURRENT = 6;
export const SAT_USER_AGENT = "Aeropuertitos/1.0 (mapa interno; cache local de tiles)";
export const SAT_ATTRIBUTION = "Imagery © Esri, Maxar, Earthstar Geographics";

export function esriTileUrl(z: number, x: number, y: number): string {
  // Esri ordena la ruta z/y/x (nivel/fila/columna).
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
}

// Valida un tile XYZ y devuelve su ruta dentro de la cache, o null si
// esta fuera de rango (zoom o indices imposibles para ese zoom).
export function satTilePath(cacheDir: string, z: number, x: number, y: number): string | null {
  if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y)) return null;
  if (z < SAT_ZOOM_MIN || z > SAT_ZOOM_MAX) return null;
  const n = 2 ** z;
  if (x < 0 || y < 0 || x >= n || y >= n) return null;
  return path.join(cacheDir, String(z), String(x), `${y}.jpg`);
}

export function satCacheKey(z: number, x: number, y: number): string {
  return `${z}/${x}/${y}`;
}

export interface CacheEntry {
  path: string;
  size: number;
  mtimeMs: number;
}

// Seleccion pura de victimas de purga: con el total por encima del tope,
// se borran las entradas mas viejas (por mtime) hasta volver bajo el
// tope. Devuelve las rutas a borrar, en orden de borrado.
export function selectPurgeVictims(entries: CacheEntry[], totalBytes: number, capBytes: number): string[] {
  if (totalBytes <= capBytes) return [];
  const sorted = [...entries].sort((a, b) => a.mtimeMs - b.mtimeMs);
  const out: string[] = [];
  let total = totalBytes;
  for (const e of sorted) {
    if (total <= capBytes) break;
    out.push(e.path);
    total -= e.size;
  }
  return out;
}

type FetchFn = (url: string, init: { headers: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

export interface SatCache {
  // Buffer JPEG del tile: de disco si esta, de red si falta (y queda
  // cacheado). `hit` dice si vino de la cache. Lanza si la red falla y
  // no hay copia local.
  get(z: number, x: number, y: number): Promise<{ data: Buffer; hit: boolean }>;
}

export function createSatCache(opts: {
  dir: string;
  maxBytes?: number;
  fetchFn?: FetchFn;
}): SatCache {
  const dir = opts.dir;
  const maxBytes = opts.maxBytes ?? SAT_CACHE_MAX_BYTES;
  const fetchFn: FetchFn = opts.fetchFn ?? ((url, init) => fetch(url, init) as never);
  const inflight = new Map<string, Promise<{ data: Buffer; hit: boolean }>>();
  let active = 0;
  const waiters: (() => void)[] = [];
  let lastPurge = 0;

  async function acquire(): Promise<void> {
    if (active < SAT_MAX_CONCURRENT) {
      active++;
      return;
    }
    await new Promise<void>((res) => waiters.push(res));
    active++;
  }
  function release(): void {
    active--;
    const next = waiters.shift();
    if (next) next();
  }

  async function purgeIfNeeded(): Promise<void> {
    const now = Date.now();
    if (now - lastPurge < 60_000) return;
    lastPurge = now;
    try {
      const entries: CacheEntry[] = [];
      let total = 0;
      const zooms = await readdir(dir).catch(() => [] as string[]);
      for (const z of zooms) {
        const xs = await readdir(path.join(dir, z)).catch(() => [] as string[]);
        for (const x of xs) {
          const files = await readdir(path.join(dir, z, x)).catch(() => [] as string[]);
          for (const f of files) {
            if (!f.endsWith(".jpg")) continue;
            const p = path.join(dir, z, x, f);
            const st = await stat(p).catch(() => null);
            if (!st) continue;
            entries.push({ path: p, size: st.size, mtimeMs: st.mtimeMs });
            total += st.size;
          }
        }
      }
      for (const victim of selectPurgeVictims(entries, total, maxBytes)) {
        await unlink(victim).catch(() => undefined);
      }
    } catch {
      // la purga nunca rompe el servicio de tiles
    }
  }

  async function fetchAndStore(z: number, x: number, y: number, file: string): Promise<Buffer> {
    await acquire();
    try {
      const res = await fetchFn(esriTileUrl(z, x, y), {
        headers: { "User-Agent": SAT_USER_AGENT },
      });
      if (!res.ok) throw new Error(`Esri respondio ${res.status}`);
      const data = Buffer.from(await res.arrayBuffer());
      if (data.length < 100) throw new Error("Tile vacio o invalido");
      await mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp-${process.pid}-${Math.floor(Math.random() * 1e9)}`;
      await writeFile(tmp, data);
      await rename(tmp, file);
      void purgeIfNeeded();
      return data;
    } finally {
      release();
    }
  }

  return {
    async get(z, x, y) {
      const file = satTilePath(dir, z, x, y);
      if (!file) throw new Error("Tile fuera de rango");
      if (existsSync(file)) {
        const data = await readFile(file);
        if (data.length >= 100) return { data, hit: true };
      }
      const key = satCacheKey(z, x, y);
      const pending = inflight.get(key);
      if (pending) return pending;
      const p = fetchAndStore(z, x, y, file)
        .then((data) => ({ data, hit: false }))
        .finally(() => inflight.delete(key));
      inflight.set(key, p);
      return p;
    },
  };
}
