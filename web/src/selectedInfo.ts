// Ficha del avion seleccionado (Fase 6): snapshot plano y puro que
// alimenta la tarjeta flotante sobre el mapa y se refresca como maximo 2
// veces por segundo (nunca por frame). Se construye desde el avion en
// vivo + aerolinea + livery ya resueltas, para que sea testeable sin DOM.
//
// Origen/destino: la fuente ADS-B no los trae (sin AeroAPI no hay datos de
// vuelo), asi que la ficha NO tiene esos campos: no se inventan. Si algun
// dia el server los provee, se suman aca.
import type { SourcedAircraft } from "./view";
import type { Livery } from "./liveries";

export interface SelectedInfo {
  hex: string;
  // Callsign grande de la tarjeta; cae a matricula o hex.
  title: string;
  airlineName: string | null;
  // Nombre de la livery ("Estándar", "Freedom One"...); null si es la
  // generica PLAIN sin aerolinea conocida.
  liveryName: string | null;
  liveryAirline: string | null;
  liverySpecial: boolean;
  reg: string | null;
  type: string | null;
  typeDesc: string | null;
  year: number | null;
  ground: boolean;
  // null en tierra (la tarjeta muestra "En tierra").
  altFt: number | null;
  speedKt: number | null;
  headingDeg: number | null;
  // Solo en el aire; en tierra va null y la tarjeta omite la fila.
  vertRateFpm: number | null;
  squawk: string | null;
  // Stand/puerta solo si esta en tierra y el server lo cruzo con un stand.
  stand: string | null;
  srcIcao: string;
  // Segundos desde la ultima senal (vivo o recordado).
  lastHeardSec: number | null;
  remembered: boolean;
  srcType: string | null;
}

export function buildSelectedInfo(
  a: SourcedAircraft,
  airlineName: string | null,
  livery: Livery | null
): SelectedInfo {
  const knownLivery = livery && livery.id !== "PLAIN" ? livery : null;
  return {
    hex: a.hex,
    title: a.callsign || a.reg || a.hex,
    airlineName,
    liveryName: knownLivery ? knownLivery.name : null,
    liveryAirline: knownLivery ? knownLivery.airline : null,
    liverySpecial: knownLivery ? knownLivery.special : false,
    reg: a.reg ?? null,
    type: a.type ?? null,
    typeDesc: a.desc ?? null,
    year: a.year ?? null,
    ground: a.ground,
    altFt: a.ground ? null : a.altFt ?? null,
    speedKt: a.speedKt ?? null,
    headingDeg: a.track ?? null,
    vertRateFpm: a.ground ? null : a.vertRate ?? null,
    squawk: a.squawk ?? null,
    stand: a.ground ? a.stand ?? null : null,
    srcIcao: a.srcIcao,
    lastHeardSec: a.seenSec,
    remembered: !!a.remembered,
    srcType: a.srcType ?? null,
  };
}

// Comparacion superficial para no re-renderizar la tarjeta si el snapshot
// nuevo es identico al anterior (el refresco es a 2 Hz pero los datos
// ADS-B cambian cada 5 s).
export function sameSelectedInfo(
  a: SelectedInfo | null,
  b: SelectedInfo | null
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  for (const k of Object.keys(a) as (keyof SelectedInfo)[]) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}
