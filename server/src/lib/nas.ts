// Fase 42: estado NAS de la FAA (nasstatus.faa.gov). La FAA
// publica UN documento XML con todos los eventos activos del
// sistema: paradas en tierra (ground stops), programas de demora
// en tierra (GDP), cierres de aeropuerto y demoras generales de
// arribos/partidas, cada uno con su motivo y sus tiempos tal como
// los publica el ATCSCC. Gratis y sin clave; solo aeropuertos de
// EEUU. Verificado en vivo el 2026-12-21: el endpoint responde
// 200 application/xml con raiz AIRPORT_STATUS_INFORMATION y la
// forma del DTD clasico de fly.faa.gov (Delay_type con Name y una
// lista por tipo: Ground_Stop_List, Ground_Delay_List,
// Airport_Closure_List, Arrival_Departure_Delay_List; existen
// ademas listas CTOP y Airspace_Flow que este panel no muestra y
// el parser ignora a proposito).
//
// Como los SIGMET: UN solo poller global compartido (el documento
// es nacional, no por aeropuerto), cache en memoria y cada
// aeropuerto filtra sus eventos al servir por su codigo IATA (el
// feed usa codigos de 3 letras: IAD, DCA, PHX...). El parser es un
// extractor chico y tolerante, en la linea de los parsers a mano
// del proyecto: un evento malformado no tumba al resto y un
// documento irreconocible cuenta como fallo del feed (se conserva
// el ultimo dato bueno), nunca como "sin eventos".
import { HttpError, isThrottle, retryAfterSec } from "./hostGate.js";
import { WX_USER_AGENT } from "./weather.js";

export const NAS_FEED_URL = "https://nasstatus.faa.gov/api/airport-status-information";

// ---------- Tipos normalizados (lo que sirve /api/weather) ----------

export type NasEventKind =
  | "ground-stop"
  | "ground-delay"
  | "closure"
  | "arrival-delay"
  | "departure-delay";

export interface NasEvent {
  kind: NasEventKind;
  airport: string; // codigo del feed (IAD, DCA)
  reason: string; // motivo tal como lo publica la FAA
  start: string | null; // cierres: Start, tal como viene ("May 27 at 18:26 UTC.")
  end: string | null; // ground stop: End_Time; cierres: Reopen (texto FAA)
  avg: string | null; // GDP: Avg ("38 minutes")
  max: string | null; // GDP y demoras: Max
  min: string | null; // demoras: Min
  trend: string | null; // demoras: Trend ("Increasing"), texto FAA
  raw: string; // texto completo del evento, sin etiquetas
}

export interface NasStatus {
  updateTime: string | null; // Update_Time del documento, tal como viene
  events: NasEvent[];
}

// ---------- Extractor XML chico y tolerante ----------

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, "&");
}

const cleanText = (s: string): string => decodeEntities(s).replace(/\s+/g, " ").trim();

// Texto del primer <tag>...</tag> dentro de un bloque, o null.
function tagText(block: string, tag: string): string | null {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(block);
  if (!m) return null;
  const v = cleanText(m[1].replace(/<[^>]*>/g, " "));
  return v ? v : null;
}

// Todos los bloques <tag ...>...</tag> de un texto, con sus
// atributos crudos (hace falta el Type="Arrival" de Arrival_Departure).
function blocks(xml: string, tag: string): { attrs: string; inner: string }[] {
  const out: { attrs: string; inner: string }[] = [];
  const re = new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) out.push({ attrs: m[1] ?? "", inner: m[2] });
  return out;
}

function baseEvent(kind: NasEventKind, inner: string): NasEvent | null {
  const airport = tagText(inner, "ARPT");
  if (!airport) return null;
  return {
    kind,
    airport: airport.toUpperCase(),
    reason: tagText(inner, "Reason") ?? "",
    start: null,
    end: null,
    avg: null,
    max: null,
    min: null,
    trend: null,
    raw: cleanText(inner.replace(/<[^>]*>/g, " ")),
  };
}

// Parsea el documento completo. Nunca lanza: lo irreconocible
// produce listas vacias y cada evento se extrae en su propio
// try/catch para que uno roto no se lleve a los demas.
export function parseNasStatus(xml: string): NasStatus {
  const empty: NasStatus = { updateTime: null, events: [] };
  if (typeof xml !== "string" || !xml.trim()) return empty;
  const updateTime = tagText(xml, "Update_Time");
  const events: NasEvent[] = [];
  for (const dt of blocks(xml, "Delay_type")) {
    const body = dt.inner;
    for (const gs of blocks(body, "Ground_Stop")) {
      try {
        const e = baseEvent("ground-stop", gs.inner);
        if (!e) continue;
        e.end = tagText(gs.inner, "End_Time");
        events.push(e);
      } catch { /* un evento roto no tumba al resto */ }
    }
    for (const gd of blocks(body, "Ground_Delay")) {
      try {
        const e = baseEvent("ground-delay", gd.inner);
        if (!e) continue;
        e.avg = tagText(gd.inner, "Avg");
        e.max = tagText(gd.inner, "Max");
        events.push(e);
      } catch { /* idem */ }
    }
    for (const ap of blocks(body, "Airport")) {
      try {
        const e = baseEvent("closure", ap.inner);
        if (!e) continue;
        e.start = tagText(ap.inner, "Start");
        e.end = tagText(ap.inner, "Reopen");
        events.push(e);
      } catch { /* idem */ }
    }
    for (const d of blocks(body, "Delay")) {
      try {
        const ad = blocks(d.inner, "Arrival_Departure")[0];
        const type = /Type\s*=\s*"([^"]*)"/.exec(ad?.attrs ?? "")?.[1] ?? "";
        const kind: NasEventKind = type === "Arrival" ? "arrival-delay" : "departure-delay";
        const e = baseEvent(kind, d.inner);
        if (!e) continue;
        if (ad) {
          e.min = tagText(ad.inner, "Min");
          e.max = tagText(ad.inner, "Max");
          e.trend = tagText(ad.inner, "Trend");
        }
        events.push(e);
      } catch { /* idem */ }
    }
  }
  return { updateTime, events };
}

export function eventsForAirport(status: NasStatus | null, iata: string): NasEvent[] {
  if (!status) return [];
  const code = iata.toUpperCase();
  return status.events.filter((e) => e.airport === code);
}

// El NAS es un sistema de la FAA: aplica a los ICAO que empiezan
// con K (la misma puerta que usan los vientos FD en pollers.ts).
export function nasApplies(icao: string): boolean {
  return icao.toUpperCase().startsWith("K");
}

// ---------- Poller global ----------

export interface NasState {
  data: NasStatus | null;
  at: number;
  ok: boolean;
  fetching: Promise<void> | null;
}

// UN solo poller: el documento es nacional y chico (~2 KB). Cada
// 5 min, el ritmo al que la propia pagina de la FAA se refresca.
// Un fallo conserva el ultimo dato bueno y marca ok=false; el
// panel muestra ese estado sin tocar al resto de la app.
export class NasPoller {
  state: NasState = { data: null, at: 0, ok: false, fetching: null };
  private timer: NodeJS.Timeout | null = null;

  start(intervalMs = 300_000) {
    const run = () => {
      this.fetchNas().catch(() => {});
    };
    run();
    this.timer = setInterval(run, intervalMs);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async fetchNas(): Promise<void> {
    if (this.state.fetching) return this.state.fetching;
    this.state.fetching = (async () => {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 15000);
        let xml: string;
        try {
          const res = await fetch(NAS_FEED_URL, {
            signal: ctrl.signal,
            headers: { "User-Agent": WX_USER_AGENT },
          });
          if (!res.ok) {
            const ra = retryAfterSec((n) => res.headers.get(n));
            throw new HttpError(res.status, ra);
          }
          xml = await res.text();
        } finally {
          clearTimeout(t);
        }
        // Un 200 sin el documento esperado (portal de error, HTML)
        // cuenta como fallo: jamas se sirve como "sin eventos".
        if (!xml.includes("AIRPORT_STATUS_INFORMATION")) {
          throw new Error("NAS: documento inesperado");
        }
        this.state.data = parseNasStatus(xml);
        this.state.at = Date.now();
        this.state.ok = true;
      } catch (e) {
        this.state.ok = false;
        if (e instanceof HttpError && isThrottle(e.status)) {
          console.warn(`FAA NAS respondio ${e.status}: se conserva el dato anterior`);
        }
      }
    })().finally(() => {
      this.state.fetching = null;
    });
    return this.state.fetching;
  }
}
