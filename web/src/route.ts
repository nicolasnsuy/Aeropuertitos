// Fase 41: helpers puros de la ruta de un vuelo (origen -> destino)
// para la ficha del avion. El server resuelve y filtra por
// plausibilidad (server/src/lib/routes.ts); aca solo se busca la
// ruta del avion seleccionado y se formatea la linea. Un vuelo sin
// ruta resuelta devuelve null y la ficha no muestra nada (sin
// error ni marcador vacio).
import type { FlightRoute, LiveData, RouteAirport } from "./types";

export const normCallsign = (raw: string | null | undefined): string =>
  typeof raw === "string" ? raw.trim().toUpperCase().replace(/\s+/g, "") : "";

export function routeForAircraft(
  live: LiveData | null | undefined,
  callsign: string | null | undefined
): FlightRoute | null {
  const cs = normCallsign(callsign);
  if (!cs || !live?.routes) return null;
  return live.routes[cs] ?? null;
}

// "KSNA John Wayne Airport-Orange County Airport (Santa Ana)": el
// municipio se agrega entre parentesis solo si el nombre del
// aeropuerto no lo contiene ya ("San Francisco International
// Airport" no necesita el "(San Francisco)").
export function formatRouteAirport(a: RouteAirport): string {
  const base = a.name ? `${a.icao} ${a.name}` : a.icao;
  const muni = a.municipality?.trim();
  if (muni && !(a.name ?? "").toLowerCase().includes(muni.toLowerCase())) {
    return `${base} (${muni})`;
  }
  return base;
}

export function formatRouteLine(route: FlightRoute): string {
  return `${formatRouteAirport(route.origin)} → ${formatRouteAirport(route.destination)}`;
}
