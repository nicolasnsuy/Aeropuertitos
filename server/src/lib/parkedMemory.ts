// Memoria de aviones estacionados: cuando un avion detenido en un stand
// apaga el transponder y sale del feed ADS-B, se lo recuerda en su puerta.
// La logica es pura (recibe el reloj y los aviones); la persistencia es un
// JSON por aeropuerto escrito en forma atomica.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const STOPPED_MAX_KT = 2;
// Distancia maxima a la LINEA de guia del stand. Es mas fiel que la
// distancia a su punto medio: hay lineas de mas de 100 m.
export const STAND_LINE_MAX_M = 15;
// Tiempo minimo detenido: descarta paradas breves sobre una linea.
export const MIN_DWELL_MS = 20_000;
export const PARKED_TTL_MS = 36 * 3600_000;

export interface MemoryStand {
  ref: string | null;
  x: number;
  y: number;
  path: [number, number][];
}

export interface MemoryAircraft {
  hex: string;
  callsign: string | null;
  reg: string | null;
  type: string | null;
  desc: string | null;
  year: number | null;
  category: string | null;
  ground: boolean;
  speedKt: number | null;
  seenSec: number | null;
  track: number | null;
  x: number;
  y: number;
}

export interface ParkedRecord {
  hex: string;
  callsign: string | null;
  reg: string | null;
  type: string | null;
  desc: string | null;
  year: number | null;
  category: string | null;
  // Clave estable del stand (los refs pueden faltar o repetirse).
  standKey: string;
  stand: string | null;
  // Ultima posicion escuchada, no el punto del stand.
  x: number;
  y: number;
  heading: number | null;
  stoppedSince: number;
  lastHeardAt: number;
}

export type ParkedState = Map<string, ParkedRecord>;

export function standKey(s: { ref: string | null; x: number; y: number }): string {
  return `${s.ref ?? ""}@${s.x},${s.y}`;
}

function distToPath(x: number, y: number, p: [number, number][]): number {
  if (p.length === 1) return Math.hypot(x - p[0][0], y - p[0][1]);
  let best = Infinity;
  for (let i = 1; i < p.length; i++) {
    const [ax, ay] = p[i - 1];
    const dx = p[i][0] - ax;
    const dy = p[i][1] - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
  }
  return best;
}

export interface ParkedOptions {
  minDwellMs?: number;
  standMaxM?: number;
  ttlMs?: number;
}

export function matchStand(
  x: number,
  y: number,
  stands: MemoryStand[],
  maxM = STAND_LINE_MAX_M
): MemoryStand | null {
  let best: MemoryStand | null = null;
  let bestD = maxM;
  for (const s of stands) {
    const d = distToPath(x, y, s.path);
    if (d <= bestD) {
      bestD = d;
      best = s;
    }
  }
  return best;
}

// Vehiculos de superficie (categoria ADS-B C*): no son aviones.
const isVehicle = (a: MemoryAircraft) => !!a.category?.toUpperCase().startsWith("C");

// Aplica un poll EXITOSO. Un poll vacio no es evidencia de nada (feed caido
// que igual responde 200) y no cambia el estado.
export function updateParked(
  prev: ParkedState,
  aircraft: MemoryAircraft[],
  stands: MemoryStand[],
  now: number,
  opts: ParkedOptions = {}
): ParkedState {
  if (!aircraft.length) return prev;
  const minDwellMs = opts.minDwellMs ?? MIN_DWELL_MS;
  const standMaxM = opts.standMaxM ?? STAND_LINE_MAX_M;
  const ttlMs = opts.ttlMs ?? PARKED_TTL_MS;
  const next: ParkedState = new Map(prev);
  for (const a of aircraft) {
    if (!a.hex || isVehicle(a)) continue;
    const stopped = a.ground && a.speedKt !== null && a.speedKt < STOPPED_MAX_KT;
    const st = stopped ? matchStand(a.x, a.y, stands, standMaxM) : null;
    if (!st) {
      // Escuchado en otro lado (rodando, en vuelo o fuera de stand).
      next.delete(a.hex);
      continue;
    }
    const key = standKey(st);
    const heardAt = now - Math.max(0, a.seenSec ?? 0) * 1000;
    const old = next.get(a.hex);
    const same = old && old.standKey === key ? old : null;
    next.set(a.hex, {
      hex: a.hex, callsign: a.callsign, reg: a.reg, type: a.type, desc: a.desc,
      year: a.year, category: a.category,
      standKey: key, stand: st.ref, x: a.x, y: a.y,
      heading: a.track ?? same?.heading ?? null,
      stoppedSince: same ? same.stoppedSince : heardAt,
      lastHeardAt: heardAt,
    });
  }
  const heard = new Set(aircraft.map((a) => a.hex));
  const taken = new Set<string>();
  for (const r of next.values()) if (heard.has(r.hex)) taken.add(r.standKey);
  for (const r of [...next.values()]) {
    if (heard.has(r.hex)) continue;
    const dwelt = r.lastHeardAt - r.stoppedSince >= minDwellMs;
    if (!dwelt || taken.has(r.standKey) || now - r.lastHeardAt > ttlMs) next.delete(r.hex);
  }
  return next;
}

// Los recordados: estan en memoria pero no en el feed actual. El vencimiento
// se vuelve a mirar al leer, por si el feed lleva mucho tiempo caido.
export function remembered(
  state: ParkedState,
  heard: Set<string>,
  now: number,
  ttlMs = PARKED_TTL_MS
): ParkedRecord[] {
  return [...state.values()].filter((r) => !heard.has(r.hex) && now - r.lastHeardAt <= ttlMs);
}

function isRecord(r: any): r is ParkedRecord {
  return !!r && typeof r.hex === "string" && typeof r.standKey === "string" &&
    [r.x, r.y, r.stoppedSince, r.lastHeardAt].every(Number.isFinite);
}

// Archivo ausente o corrupto: se arranca vacio, nunca se cae el server.
export async function loadParked(file: string): Promise<ParkedState> {
  try {
    const list = JSON.parse(await readFile(file, "utf8"));
    if (!Array.isArray(list)) return new Map();
    return new Map(list.filter(isRecord).map((r) => [r.hex, r]));
  } catch {
    return new Map();
  }
}

export async function saveParked(file: string, state: ParkedState): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify([...state.values()]));
  await rename(tmp, file);
}
