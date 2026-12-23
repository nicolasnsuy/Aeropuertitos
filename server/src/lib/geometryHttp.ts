// Sirve geometria y grafo de taxi con cache en memoria, ETag y gzip.
// El archivo se relee solo si cambio el mtime: un redeploy con JSON
// nuevo no exige reiniciar a mano, y un pedido repetido no vuelve a
// leer 5 MB del disco (SUMU).
import { createHash } from "node:crypto";
import { existsSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import path from "node:path";

export interface CachedGeometry {
  raw: Buffer;
  gzip: Buffer;
  etag: string;
  mtimeMs: number;
}

const cache = new Map<string, CachedGeometry>();

export function geometryCacheKey(file: string): string {
  return path.resolve(file);
}

export async function loadCachedGeometry(file: string): Promise<CachedGeometry | null> {
  if (!existsSync(file)) return null;
  const st = statSync(file);
  const key = geometryCacheKey(file);
  const hit = cache.get(key);
  if (hit && hit.mtimeMs === st.mtimeMs) return hit;
  const raw = await readFile(file);
  const etag = `"${createHash("sha1").update(raw).digest("hex")}"`;
  const gzip = gzipSync(raw);
  const entry: CachedGeometry = { raw, gzip, etag, mtimeMs: st.mtimeMs };
  cache.set(key, entry);
  return entry;
}

export function wantsGzip(acceptEncoding: string | undefined): boolean {
  return !!acceptEncoding && /\bgzip\b/i.test(acceptEncoding);
}

export function clearGeometryHttpCache(): void {
  cache.clear();
}
