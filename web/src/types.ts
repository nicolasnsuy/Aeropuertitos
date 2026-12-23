export interface AirportConfig {
  icao: string;
  iata: string;
  name: string;
  lat: number;
  lon: number;
  elevationFt?: number;
  adsbRadiusNm: number;
  timezone: string;
}

export interface GeoFeature {
  kind: string;
  ref: string | null;
  name: string | null;
  width: number | null;
  path: [number, number][];
  polygon: boolean;
  // Fase 3: altura en metros (edificios, terminales, hangares, torre).
  // Opcional para que geometrias de fases anteriores sigan cargando.
  height?: number | null;
  // Fase 20: base de una parte de edificio (m) y via de tren elevada.
  minHeight?: number;
  bridge?: boolean;
  // Fase 30: feature inventada por los scripts ("house": casas de barrio
  // donde OSM no las tiene; ver scripts/derive-houses.mjs).
  derived?: string;
}

export interface Geometry {
  icao: string;
  origin: { lat: number; lon: number };
  osmTimestamp: string | null;
  features: GeoFeature[];
}

export interface LiveAircraft {
  hex: string;
  callsign: string | null;
  reg: string | null;
  type: string | null;
  desc: string | null;
  year: number | null;
  category: string | null;
  lat: number;
  lon: number;
  altFt: number | null;
  ground: boolean;
  speedKt: number | null;
  track: number | null;
  vertRate: number | null;
  squawk: string | null;
  seenSec: number | null;
  stand?: string | null;
  // Recordado por el server: ya no transmite (Fase 22).
  remembered?: boolean;
  // Fase 19: tipo de fuente del feed (adsb_icao, mlat, tisb_*...),
  // para la supresion de duplicados (dedupe.ts). Opcional: feeds o
  // respuestas viejas sin el campo siguen cargando.
  srcType?: string | null;
}

export interface ParkedAircraft {
  hex: string;
  callsign: string | null;
  reg: string | null;
  type: string | null;
  desc: string | null;
  year: number | null;
  category: string | null;
  stand: string | null;
  x: number;
  y: number;
  heading: number | null;
  lastHeardAt: number;
}

export interface StandInfo {
  ref: string | null;
  x: number;
  y: number;
  occupied: boolean;
  hex: string | null;
}

export interface NasrRunwayEnd {
  end: string;
  centerline: boolean;
  tdz: boolean;
  edgeLightsEnd: boolean | null;
  als: string | null;
  reil: boolean | null;
  vgsi: string | null;
  ils: string | null;
}

export interface NasrData {
  icao: string;
  source: string;
  effectiveDate: string;
  runways: {
    id: string;
    lengthFt: number | null;
    widthFt: number | null;
    edgeLights: string | null;
    ends: NasrRunwayEnd[];
  }[];
}

export interface TaxiRouteData {
  points: [number, number][];
  lengthM: number;
  target: { type: string; runway?: string };
}

// Fase 41: ruta resuelta por el server para un callsign (origen y
// destino) desde las bases comunitarias adsb.lol / adsbdb. Espeja
// server/src/lib/routes.ts. Solo vienen las resueltas y plausibles
// para la posicion del avion; un vuelo sin ruta no trae entrada.
export interface RouteAirport {
  icao: string;
  iata: string | null;
  name: string | null;
  municipality: string | null;
  lat: number | null;
  lon: number | null;
}

export interface FlightRoute {
  origin: RouteAirport;
  destination: RouteAirport;
  source: "adsb.lol" | "adsbdb";
}

export interface LiveData {
  now: number;
  airport: AirportConfig;
  aircraft: LiveAircraft[];
  routes?: Record<string, FlightRoute>;
  stands?: { total: number; occupied: number; list: StandInfo[] };
  parked?: ParkedAircraft[];
  atis: {
    code: string | null;
    text: string;
    time: string | null;
    landing: string[];
    departing: string[];
    updatedAt: string | null;
  } | null;
  metar: {
    raw: string;
    flightCategory: string | null;
    windDir: number | null;
    windKt: number | null;
    gustKt: number | null;
    visibility: string | null;
    visibilityUnit?: string | null;
    obsTime?: string | null;
    tempC: number | null;
    altimeter: number | null;
  } | null;
  // Fase 29: adsb trae ademas at/ageMs (hora del dato) y pollSec.
  feeds: Record<string, { ageSec: number | null; ok: boolean; at?: number | null; ageMs?: number | null; pollSec?: number }>;
}

// Fase 38: pack de clima AWC (GET /api/weather/:icao). Las formas
// espejan las del server (server/src/lib/weather.ts).
export interface WxTafPeriod {
  from: number;
  to: number;
  change: string | null;
  prob: number | null;
  windDir: number | null;
  windKt: number | null;
  gustKt: number | null;
  visib: string | null;
  wx: string | null;
  clouds: { cover: string; baseFt: number | null; type: string | null }[];
}

export interface WxTaf {
  raw: string;
  issueTime: string | null;
  validFrom: number;
  validTo: number;
  periods: WxTafPeriod[];
  fetchedAt: number;
}

export type WxHazardKind = "convective" | "turbulence" | "icing" | "ifr" | "other";

export interface WxSigmet {
  id: string;
  source: "sigmet" | "isigmet" | "gairmet";
  kind: WxHazardKind;
  hazard: string;
  label: string;
  baseFt: number | null;
  topFt: number | null;
  from: number;
  to: number;
  coords: [number, number][]; // [lon, lat]
  raw: string;
}

export interface WxPirep {
  lat: number;
  lon: number;
  at: number;
  acType: string | null;
  fltLvlFt: number | null;
  tbInt: string | null;
  tbType: string | null;
  icgInt: string | null;
  icgType: string | null;
  tempC: number | null;
  windDir: number | null;
  windKt: number | null;
  raw: string;
}

export interface WxWinds {
  status: "ok" | "sin-datos" | "no-disponible";
  station: string | null;
  levels: { ft: number; dir: number | null; kt: number | null; tempC: number | null }[];
  fetchedAt: number;
}

// Fase 42: estado NAS de la FAA (server/src/lib/nas.ts). Los
// textos de motivo y tiempos son datos de la fuente, tal como los
// publica la FAA; las etiquetas de tipo salen del diccionario.
export type NasEventKind =
  | "ground-stop"
  | "ground-delay"
  | "closure"
  | "arrival-delay"
  | "departure-delay";

export interface NasEvent {
  kind: NasEventKind;
  airport: string;
  reason: string;
  start: string | null;
  end: string | null;
  avg: string | null;
  max: string | null;
  min: string | null;
  trend: string | null;
  raw: string;
}

export interface NasStatus {
  applicable: boolean; // false fuera de EEUU (SKBO/SUMU)
  updateTime: string | null;
  events: NasEvent[];
}

export interface WxData {
  now: number;
  airport: AirportConfig;
  taf: WxTaf | null;
  sigmets: WxSigmet[];
  pireps: WxPirep[];
  winds: WxWinds | null;
  nas: NasStatus;
  feeds: Record<string, { ageSec: number | null; ok: boolean }>;
}
