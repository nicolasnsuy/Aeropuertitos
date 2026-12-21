// Fase 33: tipos y textos de la seccion ACARS de la ficha del avion.
// El server guarda los mensajes en un store local (cache-first, TTL
// 5 min) y solo va a Airframes.io cuando el usuario toca el boton:
// aca no se pide nada automaticamente, este modulo solo describe la
// respuesta de GET /api/acars/:icao y como se muestra.

export interface AcarsMessage {
  id: string | number | null;
  timestamp: string | null;
  label: string | null;
  text: string | null;
  decodedText: string | null;
  station: string | null;
  tail: string | null;
  flightNumber: string | null;
  // Fase 34: campos crudos del payload de Airframes que el server
  // ahora conserva (antes se descartaban). El parser legible
  // (acarsParse.ts) trabaja solo con esto; son opcionales porque
  // las entradas viejas del store del server no los tienen.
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

export type AcarsState =
  | "ok"
  | "sin-configurar"
  | "no-encontrado"
  | "presupuesto"
  | "limitado"
  | "error";

export interface AcarsResponse {
  configured: boolean;
  state: AcarsState;
  flightId: number | null;
  callsign: string | null;
  tail: string | null;
  messages: AcarsMessage[];
  source: "local" | "airframes" | null;
  storedAt: number | null;
  usage: { today: number; dailyLimit: number; dailyCap: number };
  retryAfterSec: number | null;
  detail: string | null;
}

export function acarsUrl(icao: string, callsign: string | null, tail: string | null): string {
  const params = new URLSearchParams();
  if (callsign) params.set("callsign", callsign);
  if (tail) params.set("tail", tail);
  return `/api/acars/${icao}?${params.toString()}`;
}

// Hora del mensaje tal como vino (ISO en UTC) a "HH:MM:SS UTC";
// si no parsea, se muestra el string crudo.
export function formatAcarsTime(iso: string | null): string {
  if (!iso) return "sin hora";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())} UTC`;
}

// Texto principal del mensaje: el decodificado si Airframes lo trae,
// si no el texto crudo.
export function acarsBody(m: AcarsMessage): string | null {
  return m.decodedText ?? m.text;
}

// El texto crudo solo se muestra aparte si difiere del principal.
export function acarsRaw(m: AcarsMessage): string | null {
  if (m.decodedText && m.text && m.decodedText !== m.text) return m.text;
  return null;
}

// Frase honesta para cada estado sin mensajes que mostrar.
export function acarsStateText(r: AcarsResponse): string | null {
  switch (r.state) {
    case "sin-configurar":
      return "Falta configurar AIRFRAMES_API_KEY en el servidor.";
    case "no-encontrado":
      return "Sin mensajes ACARS en la cobertura para este vuelo.";
    case "presupuesto":
      return "Presupuesto diario de Airframes alcanzado por hoy.";
    case "limitado":
      return r.retryAfterSec
        ? `Airframes está limitando los pedidos. Probá de nuevo en ${r.retryAfterSec} s.`
        : "Airframes está limitando los pedidos. Probá de nuevo en un rato.";
    case "error":
      return "No se pudo consultar Airframes.";
    case "ok":
      return r.messages.length === 0
        ? "Sin mensajes ACARS en la cobertura para este vuelo."
        : null;
    default:
      return null;
  }
}

export function acarsUsageText(r: AcarsResponse): string {
  const base = `Airframes hoy: ${r.usage.today}/${r.usage.dailyLimit}`;
  return r.source === "local" ? `${base} · datos del servidor local` : base;
}
