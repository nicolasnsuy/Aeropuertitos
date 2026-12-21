// Fase 38: helpers puros del pack de clima AWC. Colores por familia
// de peligro, fusion de SIGMET de la escena regional, construccion
// de la escena de clima para la capa GL (proyeccion al marco comun)
// y decodificacion chica de los codigos de tiempo presente del TAF.
// Sin idioma: los textos salen del diccionario (i18n.ts) en la UI.
import { projectLatLon } from "./view";
import type { NasEvent, WxData, WxHazardKind, WxPirep, WxSigmet } from "./types";

// Color plano por familia, en la paleta de la vista de tinta.
export const HAZARD_COLORS: Record<WxHazardKind, string> = {
  convective: "#d43a2f",
  turbulence: "#e07b24",
  icing: "#2f7fd0",
  ifr: "#8b5cc7",
  other: "#7d8590",
};

// Fusion de los SIGMET de los aeropuertos de la escena (Regional
// pide dos cajas que se solapan): sin repetir id, gana el primero.
export function mergeWxSigmets(lists: WxSigmet[][]): WxSigmet[] {
  const byId = new Map<string, WxSigmet>();
  for (const list of lists) {
    for (const s of list) if (!byId.has(s.id)) byId.set(s.id, s);
  }
  return [...byId.values()];
}

// Id estable de un PIREP para el picking y la seleccion: la API no
// trae id, asi que sale de su contenido (posicion + hora + crudo).
export function pirepId(p: WxPirep): string {
  return `pir:${p.lat.toFixed(4)},${p.lon.toFixed(4)}:${p.at}:${p.acType ?? ""}`;
}

export function mergeWxPireps(lists: WxPirep[][]): WxPirep[] {
  const byId = new Map<string, WxPirep>();
  for (const list of lists) {
    for (const p of list) {
      const id = pirepId(p);
      if (!byId.has(id)) byId.set(id, p);
    }
  }
  return [...byId.values()].sort((a, b) => b.at - a.at);
}

// Severidad visual del marcador: 2 = severo (rojo), 1 = moderado
// (naranja), 0 = leve o sin reporte de turbulencia/engelamiento.
export function pirepSeverity(p: WxPirep): 0 | 1 | 2 {
  const ints = [p.tbInt, p.icgInt].filter(Boolean).join(" ").toUpperCase();
  if (/SEV|HVY|EXTREME/.test(ints)) return 2;
  if (/MOD/.test(ints)) return 1;
  return 0;
}

export const PIREP_LEVEL_COLORS = ["#7d8590", "#e07b24", "#d43a2f"] as const;

// Lo que consume la capa GL (gl/wxLayer.ts): poligonos y marcas ya
// proyectados al marco comun de la escena, en metros.
export interface WxSceneSigmet {
  id: string;
  kind: WxHazardKind;
  ring: [number, number][];
}
export interface WxScenePirep {
  id: string;
  x: number;
  y: number;
  level: 0 | 1 | 2;
}
export interface WxScene {
  sigmet: WxSceneSigmet[];
  pireps: WxScenePirep[];
}

export interface WxLayers {
  sigmet: boolean;
  pirep: boolean;
}

// Arma la escena de clima desde los datos por aeropuerto: fusiona,
// proyecta con el origen del marco (projectLatLon, la misma cuenta
// que los aviones) y aplica los toggles de capa. Puro y con la
// identidad estable mientras no cambien las entradas: la capa GL
// compara por identidad y no reconstruye si nada cambio.
export function buildWxScene(
  perAirport: (WxData | null | undefined)[],
  frame: { lat: number; lon: number },
  layers: WxLayers
): WxScene {
  const sigmet = layers.sigmet
    ? mergeWxSigmets(perAirport.map((w) => w?.sigmets ?? [])).map((s) => ({
        id: s.id,
        kind: s.kind,
        ring: s.coords.map(
          ([lon, lat]) => projectLatLon(lat, lon, frame.lat, frame.lon) as [number, number]
        ),
      }))
    : [];
  const pireps = layers.pirep
    ? mergeWxPireps(perAirport.map((w) => w?.pireps ?? [])).map((p) => {
        const [x, y] = projectLatLon(p.lat, p.lon, frame.lat, frame.lon);
        return { id: pirepId(p), x, y, level: pirepSeverity(p) };
      })
    : [];
  return { sigmet, pireps };
}

// ---------- Tiempo presente del TAF (wxString) ----------

// Descriptores y fenomenos de dos letras de los codigos METAR/TAF.
// splitWxString separa cada grupo en intensidad (+, -, VC) y tokens
// conocidos; la UI traduce token por token con el diccionario y lo
// que no conoce queda crudo.
const WX_DESCRIPTORS = ["TS", "SH", "FZ", "MI", "BC", "DR", "BL"];
const WX_PHENOMENA = [
  "RA", "SN", "DZ", "FG", "BR", "HZ", "GR", "GS", "SQ", "FC",
  "SA", "DU", "FU", "VA", "PL", "SG", "PO", "DS", "SS", "UP",
];

export interface WxGroup {
  intensity: string; // "", "+", "-", "VC"
  tokens: string[];
}

export function splitWxString(wx: string): WxGroup[] {
  const out: WxGroup[] = [];
  for (const rawGroup of wx.trim().split(/\s+/)) {
    if (!rawGroup) continue;
    let g = rawGroup;
    let intensity = "";
    if (g.startsWith("VC")) {
      intensity = "VC";
      g = g.slice(2);
    } else if (g.startsWith("+") || g.startsWith("-")) {
      intensity = g[0];
      g = g.slice(1);
    }
    const tokens: string[] = [];
    let rest = g;
    for (const d of WX_DESCRIPTORS) {
      if (rest.startsWith(d)) {
        tokens.push(d);
        rest = rest.slice(2);
        break;
      }
    }
    while (rest.length >= 2) {
      const two = rest.slice(0, 2);
      if (WX_PHENOMENA.includes(two)) {
        tokens.push(two);
        rest = rest.slice(2);
      } else {
        tokens.push(rest);
        rest = "";
      }
    }
    if (rest) tokens.push(rest);
    out.push({ intensity, tokens });
  }
  return out;
}

// Visibilidad del TAF tal como la normaliza AWC: ya viene en millas
// ("6+", "1/2", "10") tambien para aeropuertos metricos (verificado
// con SKBO), asi que solo se le agrega la unidad.
export function formatTafVisib(visib: string | null): string | null {
  if (!visib) return null;
  return `${visib} SM`;
}

// Banda de altitud legible de un aviso: pies a FL cuando es nivel
// de vuelo redondo, SFC para 0, null si no hay dato.
export function formatWxAltitude(ft: number | null): string | null {
  if (ft == null) return null;
  if (ft === 0) return "SFC";
  if (ft >= 10000 && ft % 100 === 0) return `FL${ft / 100}`;
  return `${ft} ft`;
}

export function formatWxBand(baseFt: number | null, topFt: number | null): string | null {
  const b = formatWxAltitude(baseFt);
  const t = formatWxAltitude(topFt);
  if (b && t) return b === t ? b : `${b} – ${t}`;
  if (t) return `≤ ${t}`;
  if (b) return `≥ ${b}`;
  return null;
}

// Fase 42: linea de detalle de un evento NAS. Las etiquetas salen
// del diccionario via `tr`; los valores (tiempos, promedios, la
// tendencia) son texto de la FAA y pasan tal como se publicaron,
// sin inventar precision ni traducir datos de la fuente.
export function nasEventDetail(
  e: NasEvent,
  tr: (k: string, p?: Record<string, string | number>) => string
): string {
  const parts: string[] = [];
  if (e.kind === "ground-stop") {
    if (e.end) parts.push(tr("nas.until", { v: e.end }));
  } else if (e.kind === "ground-delay") {
    if (e.avg) parts.push(tr("nas.avg", { v: e.avg }));
    if (e.max) parts.push(tr("nas.max", { v: e.max }));
  } else if (e.kind === "closure") {
    if (e.start) parts.push(e.start);
    if (e.end) parts.push(tr("nas.reopen", { v: e.end }));
  } else {
    const range = e.min && e.max ? `${e.min} – ${e.max}` : e.max ?? e.min;
    if (range) parts.push(range);
    if (e.trend) parts.push(e.trend);
  }
  return parts.join(" · ");
}
