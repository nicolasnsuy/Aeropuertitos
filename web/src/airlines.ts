// Aerolineas por prefijo ICAO del callsign, con su color de marca principal.
// Las liveries pintadas completas (fuselaje, cola, patrones y especiales por
// matricula) viven en liveries.ts desde la Fase 4; esta tabla sigue siendo
// la fuente de nombres y del color simple para la ficha.
export interface Airline {
  name: string;
  color: string;
}

export const AIRLINES: Record<string, Airline> = {
  UAL: { name: "United", color: "#002244" },
  DAL: { name: "Delta", color: "#003366" },
  AAL: { name: "American", color: "#0078d2" },
  SWA: { name: "Southwest", color: "#304cb2" },
  JBU: { name: "JetBlue", color: "#0033a0" },
  ASA: { name: "Alaska", color: "#01426a" },
  FFT: { name: "Frontier", color: "#006847" },
  NKS: { name: "Spirit", color: "#ffe600" },
  BAW: { name: "British Airways", color: "#075aaa" },
  VIR: { name: "Virgin Atlantic", color: "#cc0000" },
  DLH: { name: "Lufthansa", color: "#05164d" },
  AFR: { name: "Air France", color: "#002157" },
  KLM: { name: "KLM", color: "#0c72bc" },
  ANA: { name: "ANA", color: "#0b1f6e" },
  JAL: { name: "Japan Airlines", color: "#e60012" },
  ETH: { name: "Ethiopian", color: "#078930" },
  QTR: { name: "Qatar Airways", color: "#5c0632" },
  UAE: { name: "Emirates", color: "#d71a21" },
  TUR: { name: "Turkish Airlines", color: "#e81932" },
  SKW: { name: "SkyWest", color: "#7a7a7a" },
  RPA: { name: "Republic Airways", color: "#5a5a8a" },
  EDV: { name: "Endeavor Air", color: "#4a4a6a" },
  JIA: { name: "PSA Airlines", color: "#3a6ea5" },
  WIF: { name: "Widerøe", color: "#00685e" },
  AVA: { name: "Avianca", color: "#e4002b" },
  CMP: { name: "Copa", color: "#0057a8" },
  // Hubs de la rama aeropuertos-bog-mvd (SKBO/SUMU): designadores
  // verificados contra Wikipedia (lista de aerolineas de Colombia),
  // atribuciones OACI de CORSIA y Flightradar24.
  LAN: { name: "LATAM Airlines", color: "#1b0088" },
  ARE: { name: "LATAM Colombia", color: "#1b0088" },
  RPB: { name: "Wingo", color: "#5f259f" },
  EFY: { name: "Clic Air", color: "#00a19a" },
  NSE: { name: "SATENA", color: "#f59c00" },
  JEC: { name: "JetSmart Colombia", color: "#002856" },
  JAT: { name: "JetSmart Chile", color: "#002856" },
  JES: { name: "JetSmart Argentina", color: "#002856" },
  ARG: { name: "Aerolíneas Argentinas", color: "#75aadb" },
  GLO: { name: "GOL", color: "#ff6600" },
  AZU: { name: "Azul", color: "#004b93" },
  AEA: { name: "Air Europa", color: "#0067ac" },
  AZP: { name: "Paranair", color: "#0a1e46" },
  AMX: { name: "Aeroméxico", color: "#0b1e3a" },
  ACA: { name: "Air Canada", color: "#d22630" },
  SAS: { name: "SAS", color: "#000f9f" },
  SWR: { name: "Swiss", color: "#da291c" },
  IBE: { name: "Iberia", color: "#d71920" },
  EIN: { name: "Aer Lingus", color: "#006457" },
  ICE: { name: "Icelandair", color: "#001b71" },
  KOR: { name: "Korean Air", color: "#00256c" },
  EVA: { name: "EVA Air", color: "#00563f" },
  CPA: { name: "Cathay Pacific", color: "#005d63" },
};

export function airlineForCallsign(callsign: string | null | undefined): Airline | null {
  if (!callsign) return null;
  const m = callsign.toUpperCase().match(/^([A-Z]{3})\d/);
  if (!m) return null;
  return AIRLINES[m[1]] ?? null;
}
