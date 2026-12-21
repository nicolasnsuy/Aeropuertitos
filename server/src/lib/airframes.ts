// Fase 33: ACARS de Airframes.io, SOLO a pedido y con el cupo free
// tratado como el recurso escaso que es (10 req/min, 100/hora, 500 por
// dia UTC, historial de 7 dias). Nada de polling: este modulo no hace
// ningun pedido mientras nadie toca el boton "Ver ACARS" de la ficha.
//
// Diseno cache-first con un store local (memoria + JSON en DATA_DIR,
// mismo patron que parkedMemory):
//  - Los mensajes de un vuelo se guardan por vuelo/matricula. Una
//    consulta sirve SIEMPRE primero del store; solo va a la API si no
//    hay datos o si lo guardado tiene mas de STORE_TTL_MS (5 min), y al
//    refrescar pisa/extiende el store.
//  - La lista /v1/flights/live (para resolver callsign/matricula ->
//    dbId) sigue la misma regla: store primero, refresco a los 5 min.
//  - Negativos: un vuelo que no aparece en la lista se guarda como
//    no-encontrado por NEGATIVE_TTL_MS, para que insistir con el mismo
//    avion no queme pedidos.
// Guardas duras, todas antes de cualquier fetch:
//  - Tope diario propio de DAILY_CAP (400) pedidos, por debajo del
//    limite real de 500; el contador se persiste y vence a la
//    medianoche UTC.
//  - Throttle propio de MAX_PER_MINUTE (6) pedidos por minuto, por
//    debajo del limite del plan (10/min).
//  - Ante un 429 se respeta Retry-After y se abre un circuit breaker
//    hasta esa hora: mientras tanto se sirve lo que haya en el store.
// La clave sale de AIRFRAMES_API_KEY y nunca sale del servidor: sin
// clave la funcion queda apagada y el endpoint lo dice en claro.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

export const AIRFRAMES_BASE = "https://api.airframes.io/v1";
export const DAILY_LIMIT = 500;
export const DAILY_CAP = 400;
export const STORE_TTL_MS = 5 * 60_000;
export const NEGATIVE_TTL_MS = 3 * 60_000;
export const MAX_PER_MINUTE = 6;
export const MAX_MESSAGES = 10;
// El store no crece sin fin: entradas de mas de un dia se podan al
// guardar/cargar (el historial util del plan free es de 7 dias, pero
// con TTL de 5 min una entrada vieja solo ahorra pedidos si el vuelo
// sigue vivo, y eso se revalida igual).
export const STORE_PRUNE_MS = 24 * 3600_000;
export const STORE_MAX_ENTRIES = 300;

export interface AcarsMessage {
  id: string | number | null;
  timestamp: string | null;
  label: string | null;
  text: string | null;
  decodedText: string | null;
  station: string | null;
  tail: string | null;
  flightNumber: string | null;
  // Fase 34: campos crudos que la API ya devolvia y la Fase 33
  // descartaba al normalizar. El parser legible del cliente trabaja
  // solo con esto (cero pedidos extra); son opcionales porque las
  // entradas viejas del store no los tienen.
  mode?: string | null;
  blockId?: string | null;
  messageNumber?: string | null;
  ack?: string | null;
  linkDirection?: "uplink" | "downlink" | null;
  sourceType?: string | null;
  frequency?: number | null;
  level?: number | null;
  error?: number | null;
  fromHex?: string | null;
  toHex?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  altitude?: number | null;
  departingAirport?: string | null;
  destinationAirport?: string | null;
  details?: AcarsDetails | null;
}

// Lo que Airframes ya decodifica de cada mensaje (details): campos
// sueltos (From/To, estado del avion, aplicacion ARINC 622, etc.),
// un resumen y a veces una posicion. Se conserva tal cual, acotado.
export interface AcarsDetailField {
  label: string;
  value: string;
}

export interface AcarsDetails {
  kind: string | null;
  summary: string | null;
  fields: AcarsDetailField[];
  position: { lat: number; lon: number; alt: number | null } | null;
}

export interface LiveFlight {
  dbId: number;
  // Identificador principal del vuelo (forma ICAO, la de ADS-B).
  callsign: string | null;
  // Forma alterna (IATA) si la API la trae; tambien matchea.
  callsignAlt: string | null;
  tail: string | null;
}

export interface AcarsStoreEntry {
  key: string;
  flightId: number | null;
  callsign: string | null;
  tail: string | null;
  found: boolean;
  messages: AcarsMessage[];
  fetchedAt: number;
}

export interface AcarsStore {
  entries: Map<string, AcarsStoreEntry>;
  liveList: { flights: LiveFlight[]; fetchedAt: number } | null;
  usageDay: string;
  usageCount: number;
}

export type AcarsState =
  | "ok"
  | "sin-configurar"
  | "no-encontrado"
  | "presupuesto"
  | "limitado"
  | "error";

export interface AcarsUsage {
  today: number;
  dailyLimit: number;
  dailyCap: number;
}

export interface AcarsResponse {
  configured: boolean;
  state: AcarsState;
  flightId: number | null;
  callsign: string | null;
  tail: string | null;
  messages: AcarsMessage[];
  // "local": salio del store sin tocar la API. "airframes": se pidio.
  source: "local" | "airframes" | null;
  storedAt: number | null;
  usage: AcarsUsage;
  retryAfterSec: number | null;
  // Codigo estable de detalle (Fase 37), nunca prosa: el cliente lo
  // traduce si algun dia lo muestra. Valores: "sin-identificador"
  // (falta callsign y tail), "presupuesto-diario", "error-airframes".
  // El estado principal ya viaja en `state`, tambien como codigo.
  detail: string | null;
}

export function emptyStore(now = Date.now()): AcarsStore {
  return { entries: new Map(), liveList: null, usageDay: utcDay(now), usageCount: 0 };
}

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

const normId = (v: unknown): string =>
  typeof v === "string" ? v.trim().toUpperCase().replace(/\s+/g, "") : "";

// Variantes de un callsign para matchear contra la lista de vivos: la
// forma exacta y la forma sin ceros a la izquierda en la parte numerica
// (UAL0123 vs UAL123), porque ADS-B y Airframes no siempre coinciden.
export function callsignVariants(raw: string | null | undefined): string[] {
  const n = normId(raw ?? "");
  if (!n) return [];
  const out = new Set<string>([n]);
  const m = n.match(/^([A-Z]+)0+(\d+)$/);
  if (m) out.add(`${m[1]}${m[2]}`);
  return [...out];
}

export function tailVariants(raw: string | null | undefined): string[] {
  const n = normId(raw ?? "");
  if (!n) return [];
  const out = new Set<string>([n, n.replace(/-/g, "")]);
  return [...out];
}

// Clave del store: manda el callsign; sin callsign, la matricula.
export function storeKey(callsign: string | null, tail: string | null): string | null {
  const cs = normId(callsign ?? "");
  if (cs) return `cs:${cs}`;
  const t = normId(tail ?? "");
  if (t) return `tail:${t}`;
  return null;
}

export function normalizeLiveFlight(raw: any): LiveFlight | null {
  if (!raw || typeof raw !== "object") return null;
  const dbId = Number(raw.dbId ?? raw.id);
  if (!Number.isFinite(dbId)) return null;
  // La API real trae flightIcao ("DAL947", la forma de ADS-B) y
  // flightIcao/flightIata; dbId viene como string numerico.
  const callsign =
    raw.flightIcao ?? raw.callsign ?? raw.flightNumber ?? raw.flight ?? raw.flight_number ?? null;
  const callsignAlt = raw.flightIata ?? null;
  const tail =
    raw.tail ?? raw.registration ?? raw.reg ?? raw.airframe?.tail ?? raw.aircraft?.tail ?? null;
  return {
    dbId,
    callsign: typeof callsign === "string" && callsign ? callsign : null,
    callsignAlt: typeof callsignAlt === "string" && callsignAlt ? callsignAlt : null,
    tail: typeof tail === "string" && tail ? tail : null,
  };
}

// Resolucion: primero por callsign (es lo que identifica al vuelo),
// despues por matricula (la misma matricula puede volar dos rutas en
// el dia, pero en la lista de VIVOS alcanza para desambiguar).
export function matchFlight(
  flights: LiveFlight[],
  callsign: string | null,
  tail: string | null
): LiveFlight | null {
  const csVars = callsignVariants(callsign);
  if (csVars.length) {
    for (const f of flights) {
      const ids = [f.callsign, f.callsignAlt].filter(Boolean) as string[];
      if (ids.some((id) => csVars.some((v) => callsignVariants(id).includes(v)))) return f;
    }
  }
  const tVars = tailVariants(tail);
  if (tVars.length) {
    for (const f of flights) {
      if (f.tail && tVars.some((v) => tailVariants(f.tail).includes(v))) return f;
    }
  }
  return null;
}

function toIsoTimestamp(v: unknown): string | null {
  if (typeof v === "string" && v) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? v : d.toISOString();
  }
  if (typeof v === "number" && Number.isFinite(v) && v > 0) {
    // Epoch en segundos o en milisegundos segun la magnitud.
    const ms = v > 1e12 ? v : v * 1000;
    return new Date(ms).toISOString();
  }
  return null;
}

const numOrNull = (v: unknown): number | null => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

const strOrNull = (v: unknown): string | null =>
  typeof v === "string" && v !== "" ? v : v != null && typeof v !== "object" ? String(v) : null;

export function normalizeDetails(raw: unknown): AcarsDetails | null {
  if (!raw || typeof raw !== "object") return null;
  const d = raw as any;
  const fields: AcarsDetailField[] = [];
  if (Array.isArray(d.fields)) {
    for (const f of d.fields) {
      if (f && typeof f.label === "string" && typeof f.value === "string") {
        fields.push({ label: f.label, value: f.value });
      }
      if (fields.length >= 24) break;
    }
  }
  let position: AcarsDetails["position"] = null;
  const p = d.position;
  if (p && typeof p === "object" && numOrNull(p.lat) !== null && numOrNull(p.lon) !== null) {
    position = { lat: numOrNull(p.lat)!, lon: numOrNull(p.lon)!, alt: numOrNull(p.alt) };
  }
  return {
    kind: strOrNull(d.kind),
    summary: strOrNull(d.summary),
    fields,
    position,
  };
}

export function normalizeMessage(raw: any): AcarsMessage {
  const m = raw && typeof raw === "object" ? raw : {};
  const label = Array.isArray(m.label)
    ? m.label.join("/")
    : Array.isArray(m.labels)
      ? m.labels.join("/")
      : (m.label ?? null);
  const decoded =
    typeof m.decodedText === "string"
      ? m.decodedText
      : typeof m.decoded_text === "string"
        ? m.decoded_text
        : typeof m.decoded === "string"
          ? m.decoded
          : typeof m.decoded?.text === "string"
            ? m.decoded.text
            : null;
  const station =
    typeof m.station === "string"
      ? m.station
      : (m.stationIdent ?? m.station?.ident ?? m.station_id ?? m.stationId ?? null);
  return {
    id: m.id ?? null,
    timestamp: toIsoTimestamp(m.timestamp ?? m.time ?? m.createdAt ?? m.datetime ?? null),
    label: label != null ? String(label) : null,
    text: typeof m.text === "string" ? m.text : typeof m.message === "string" ? m.message : null,
    decodedText: decoded,
    station: station != null ? String(station) : null,
    tail: typeof m.tail === "string" ? m.tail : null,
    flightNumber:
      typeof m.flightNumber === "string"
        ? m.flightNumber
        : typeof m.flight === "string"
          ? m.flight
          : null,
    // Fase 34: el resto del payload real, sin interpretar.
    mode: strOrNull(m.mode),
    blockId: strOrNull(m.blockId),
    messageNumber: strOrNull(m.messageNumber),
    ack: strOrNull(m.ack),
    linkDirection:
      m.linkDirection === "uplink" || m.linkDirection === "downlink" ? m.linkDirection : null,
    sourceType: strOrNull(m.sourceType),
    frequency: numOrNull(m.frequency),
    level: numOrNull(m.level),
    error: numOrNull(m.error),
    fromHex: strOrNull(m.fromHex),
    toHex: strOrNull(m.toHex),
    latitude: numOrNull(m.latitude),
    longitude: numOrNull(m.longitude),
    altitude: numOrNull(m.altitude),
    departingAirport: strOrNull(m.departingAirport),
    destinationAirport: strOrNull(m.destinationAirport),
    details: normalizeDetails(m.details),
  };
}

export function normalizeMessages(raw: unknown): AcarsMessage[] {
  const list: any[] = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as any)?.messages)
      ? (raw as any).messages
      : Array.isArray((raw as any)?.data)
        ? (raw as any).data
        : [];
  const out = list.map(normalizeMessage);
  out.sort((a, b) => {
    const ta = a.timestamp ? Date.parse(a.timestamp) : NaN;
    const tb = b.timestamp ? Date.parse(b.timestamp) : NaN;
    if (Number.isNaN(ta) && Number.isNaN(tb)) return 0;
    if (Number.isNaN(ta)) return 1;
    if (Number.isNaN(tb)) return -1;
    return tb - ta;
  });
  return out.slice(0, MAX_MESSAGES);
}

export function normalizeLiveList(raw: unknown): LiveFlight[] {
  const list: any[] = Array.isArray(raw)
    ? raw
    : Array.isArray((raw as any)?.flights)
      ? (raw as any).flights
      : Array.isArray((raw as any)?.data)
        ? (raw as any).data
        : [];
  return list.map(normalizeLiveFlight).filter((f): f is LiveFlight => f !== null);
}

// --- Persistencia (mismo patron que parkedMemory: JSON atomico) ---

interface PersistedStore {
  entries: AcarsStoreEntry[];
  liveList: AcarsStore["liveList"];
  usageDay: string;
  usageCount: number;
}

export function serializeStore(store: AcarsStore): PersistedStore {
  return {
    entries: [...store.entries.values()],
    liveList: store.liveList,
    usageDay: store.usageDay,
    usageCount: store.usageCount,
  };
}

export function parseStore(raw: unknown, now = Date.now()): AcarsStore {
  const store = emptyStore(now);
  if (!raw || typeof raw !== "object") return store;
  const p = raw as Partial<PersistedStore>;
  if (Array.isArray(p.entries)) {
    for (const e of p.entries) {
      if (!e || typeof e.key !== "string" || !Number.isFinite(e.fetchedAt)) continue;
      if (now - e.fetchedAt > STORE_PRUNE_MS) continue;
      store.entries.set(e.key, {
        key: e.key,
        flightId: typeof e.flightId === "number" ? e.flightId : null,
        callsign: e.callsign ?? null,
        tail: e.tail ?? null,
        found: !!e.found,
        messages: Array.isArray(e.messages) ? e.messages : [],
        fetchedAt: e.fetchedAt,
      });
    }
  }
  if (p.liveList && Number.isFinite(p.liveList.fetchedAt) && Array.isArray(p.liveList.flights)) {
    if (now - p.liveList.fetchedAt <= STORE_PRUNE_MS) store.liveList = p.liveList;
  }
  if (typeof p.usageDay === "string" && p.usageDay === utcDay(now)) {
    store.usageDay = p.usageDay;
    store.usageCount = Number.isFinite(p.usageCount) ? Math.max(0, Math.floor(p.usageCount!)) : 0;
  }
  return store;
}

export async function loadAcarsStore(file: string): Promise<AcarsStore> {
  try {
    return parseStore(JSON.parse(await readFile(file, "utf8")));
  } catch {
    return emptyStore();
  }
}

export async function saveAcarsStore(file: string, store: AcarsStore): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await writeFile(tmp, JSON.stringify(serializeStore(store)));
  await rename(tmp, file);
}

// --- Servicio ---

class BudgetError extends Error {}
class ThrottleError extends Error {
  constructor(public retryAfterSec: number) {
    super("throttle");
  }
}
class RateLimitError extends Error {
  constructor(public retryAfterSec: number) {
    super("rate-limit");
  }
}

export interface AirframesOptions {
  apiKey: string | null;
  store?: AcarsStore;
  fetchFn?: typeof fetch;
  now?: () => number;
  persist?: (store: AcarsStore) => void;
}

export class AirframesService {
  private readonly apiKey: string | null;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;
  private readonly persistCb: ((store: AcarsStore) => void) | null;
  readonly store: AcarsStore;
  private requestTimes: number[] = [];
  private breakerUntil = 0;
  private inflight = new Map<string, Promise<AcarsResponse>>();

  constructor(opts: AirframesOptions) {
    this.apiKey = opts.apiKey || null;
    this.fetchFn = opts.fetchFn ?? fetch;
    this.now = opts.now ?? (() => Date.now());
    this.persistCb = opts.persist ?? null;
    this.store = opts.store ?? emptyStore(this.now());
  }

  get configured(): boolean {
    return this.apiKey !== null;
  }

  usage(): AcarsUsage {
    this.rollDay();
    return { today: this.store.usageCount, dailyLimit: DAILY_LIMIT, dailyCap: DAILY_CAP };
  }

  private rollDay(): void {
    const today = utcDay(this.now());
    if (this.store.usageDay !== today) {
      this.store.usageDay = today;
      this.store.usageCount = 0;
    }
  }

  private persist(): void {
    this.persistCb?.(this.store);
  }

  private base(partial: Partial<AcarsResponse>): AcarsResponse {
    return {
      configured: this.configured,
      state: "ok",
      flightId: null,
      callsign: null,
      tail: null,
      messages: [],
      source: null,
      storedAt: null,
      usage: this.usage(),
      retryAfterSec: null,
      detail: null,
      ...partial,
    };
  }

  private fromEntry(entry: AcarsStoreEntry, state: AcarsState, source: "local" | "airframes"): AcarsResponse {
    return this.base({
      state,
      flightId: entry.flightId,
      callsign: entry.callsign,
      tail: entry.tail,
      messages: entry.found ? entry.messages : [],
      source,
      storedAt: entry.fetchedAt,
    });
  }

  async getAcars(q: { callsign?: string | null; tail?: string | null }): Promise<AcarsResponse> {
    const callsign = q.callsign?.trim() ? q.callsign.trim() : null;
    const tail = q.tail?.trim() ? q.tail.trim() : null;
    if (!this.apiKey) {
      return this.base({ state: "sin-configurar", callsign, tail });
    }
    const key = storeKey(callsign, tail);
    if (!key) return this.base({ state: "error", callsign, tail, detail: "sin-identificador" });

    // 1) Store primero: entrada fresca (o negativo fresco) = 0 pedidos.
    const entry = this.freshEntry(key, callsign, tail);
    if (entry) {
      return this.fromEntry(entry, entry.found ? "ok" : "no-encontrado", "local");
    }

    // 2) Toca refrescar: un solo refresco en vuelo por clave.
    const pending = this.inflight.get(key);
    if (pending) return pending;
    const p = this.refresh(key, callsign, tail).finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  // Busca la entrada vigente para esta consulta: por la clave principal
  // y, si la consulta trae callsign Y matricula, tambien por la otra
  // clave (un refresco previo pudo guardar por matricula solamente).
  private freshEntry(key: string, callsign: string | null, tail: string | null): AcarsStoreEntry | null {
    const now = this.now();
    const keys = [key];
    const alt = storeKey(null, tail);
    if (alt && alt !== key) keys.push(alt);
    const csKey = storeKey(callsign, null);
    if (csKey && csKey !== key) keys.push(csKey);
    for (const k of keys) {
      const e = this.store.entries.get(k);
      if (!e) continue;
      const ttl = e.found ? STORE_TTL_MS : NEGATIVE_TTL_MS;
      if (now - e.fetchedAt < ttl) return e;
    }
    return null;
  }

  private staleEntry(key: string, callsign: string | null, tail: string | null): AcarsStoreEntry | null {
    const keys = [key];
    const alt = storeKey(null, tail);
    if (alt && alt !== key) keys.push(alt);
    const csKey = storeKey(callsign, null);
    if (csKey && csKey !== key) keys.push(csKey);
    for (const k of keys) {
      const e = this.store.entries.get(k);
      if (e?.found) return e;
    }
    return null;
  }

  private async refresh(key: string, callsign: string | null, tail: string | null): Promise<AcarsResponse> {
    const stale = this.staleEntry(key, callsign, tail);
    // La fuente declarada es honesta: si el refresco no gasto ningun
    // pedido (la lista salio del store), la respuesta es local.
    this.rollDay();
    const usageBefore = this.store.usageCount;
    const src = (): "local" | "airframes" => (this.store.usageCount > usageBefore ? "airframes" : "local");
    try {
      const flights = await this.liveFlights();
      const match = matchFlight(flights, callsign, tail);
      if (!match) {
        const entry: AcarsStoreEntry = {
          key, flightId: null, callsign, tail, found: false, messages: [], fetchedAt: this.now(),
        };
        this.putEntry(entry);
        return this.fromEntry(entry, "no-encontrado", src());
      }
      const raw = await this.apiGet(`/flights/${match.dbId}/messages`);
      const messages = normalizeMessages(raw);
      const entry: AcarsStoreEntry = {
        key,
        flightId: match.dbId,
        callsign: match.callsign ?? callsign,
        tail: match.tail ?? tail,
        found: true,
        messages,
        fetchedAt: this.now(),
      };
      this.putEntry(entry);
      return this.fromEntry(entry, "ok", src());
    } catch (err) {
      if (err instanceof BudgetError) {
        if (stale) return { ...this.fromEntry(stale, "presupuesto", "local"), detail: "presupuesto-diario" };
        return this.base({ state: "presupuesto", callsign, tail, detail: "presupuesto-diario" });
      }
      if (err instanceof RateLimitError || err instanceof ThrottleError) {
        const retryAfterSec = err.retryAfterSec;
        if (stale) return { ...this.fromEntry(stale, "limitado", "local"), retryAfterSec };
        return this.base({ state: "limitado", callsign, tail, retryAfterSec });
      }
      return this.base({
        state: "error",
        callsign,
        tail,
        // El mensaje crudo del error queda en el log del server; a la
        // API solo sale el codigo (Fase 37).
        detail: "error-airframes",
      });
    }
  }

  private putEntry(entry: AcarsStoreEntry): void {
    this.store.entries.set(entry.key, entry);
    // La misma entrada queda alcanzable por callsign y por matricula.
    const csKey = storeKey(entry.callsign, null);
    if (csKey && csKey !== entry.key) this.store.entries.set(csKey, entry);
    const tKey = storeKey(null, entry.tail);
    if (tKey && tKey !== entry.key) this.store.entries.set(tKey, entry);
    // Poda: vencidas por STORE_PRUNE_MS y tope de entradas (las mas
    // viejas primero). Las claves alias comparten objeto, se cuentan
    // una sola vez por fetchedAt+flightId.
    const now = this.now();
    for (const [k, e] of this.store.entries) {
      if (now - e.fetchedAt > STORE_PRUNE_MS) this.store.entries.delete(k);
    }
    if (this.store.entries.size > STORE_MAX_ENTRIES) {
      const sorted = [...this.store.entries.entries()].sort((a, b) => a[1].fetchedAt - b[1].fetchedAt);
      for (const [k] of sorted.slice(0, this.store.entries.size - STORE_MAX_ENTRIES)) {
        this.store.entries.delete(k);
      }
    }
    this.persist();
  }

  // La lista de vivos tambien es cache-first con TTL de 5 minutos:
  // resolver varios aviones seguidos cuesta un solo pedido.
  private async liveFlights(): Promise<LiveFlight[]> {
    const cached = this.store.liveList;
    if (cached && this.now() - cached.fetchedAt < STORE_TTL_MS) return cached.flights;
    const raw = await this.apiGet("/flights/live");
    const flights = normalizeLiveList(raw);
    this.store.liveList = { flights, fetchedAt: this.now() };
    this.persist();
    return flights;
  }

  // Unico punto de salida a la API: aca viven el tope diario, el
  // throttle por minuto y el circuit breaker del 429.
  private async apiGet(pathname: string): Promise<unknown> {
    const now = this.now();
    if (now < this.breakerUntil) {
      throw new ThrottleError(Math.ceil((this.breakerUntil - now) / 1000));
    }
    this.rollDay();
    if (this.store.usageCount >= DAILY_CAP) throw new BudgetError("presupuesto diario");
    this.requestTimes = this.requestTimes.filter((t) => now - t < 60_000);
    if (this.requestTimes.length >= MAX_PER_MINUTE) {
      const waitSec = Math.ceil((this.requestTimes[0] + 60_000 - now) / 1000);
      throw new ThrottleError(Math.max(1, waitSec));
    }
    this.requestTimes.push(now);
    this.store.usageCount += 1;
    this.persist();

    let res: Response;
    try {
      res = await this.fetchFn(`${AIRFRAMES_BASE}${pathname}`, {
        headers: { Authorization: `Bearer ${this.apiKey}`, Accept: "application/json" },
      });
    } catch (err) {
      throw new Error(`Airframes no responde: ${err instanceof Error ? err.message : "error de red"}`);
    }
    if (res.status === 429) {
      const retry = parseRetryAfter(res.headers.get("retry-after"), now);
      this.breakerUntil = now + retry * 1000;
      throw new RateLimitError(retry);
    }
    if (!res.ok) throw new Error(`Airframes HTTP ${res.status}`);
    return res.json();
  }
}

export function parseRetryAfter(header: string | null, now: number): number {
  if (header) {
    const secs = Number(header);
    if (Number.isFinite(secs) && secs >= 0) return Math.min(Math.ceil(secs), 3600);
    const at = Date.parse(header);
    if (!Number.isNaN(at)) return Math.min(Math.max(1, Math.ceil((at - now) / 1000)), 3600);
  }
  return 60;
}
