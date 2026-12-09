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

export interface LiveData {
  now: number;
  airport: AirportConfig;
  aircraft: LiveAircraft[];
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
    tempC: number | null;
    altimeter: number | null;
  } | null;
  // Fase 29: adsb trae ademas at/ageMs (hora del dato) y pollSec.
  feeds: Record<string, { ageSec: number | null; ok: boolean; at?: number | null; ageMs?: number | null; pollSec?: number }>;
}
