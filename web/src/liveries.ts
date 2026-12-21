// Liveries pintadas (Fase 4): esquema de pintura por aerolinea, procedural y
// estilizado (no fotoreal, no copia arte de nadie). Cada spec describe como
// pintar fuselaje, panza, cola (con patron), cheatline, motores y winglets.
// La tabla de especiales por matricula es best-effort, armada desde
// conocimiento general de liveries famosas que visitan IAD/DCA: es datos
// editables, Nico puede corregir o sumar filas sin tocar el render.
import { AIRLINES } from "./airlines";

export type TailPattern =
  | "solid"
  | "gradient"
  | "cheatline-stripe"
  | "globe-abstract"
  | "flag"
  | "waves";

// Motivos de cola (Fase 10.1): el DISENO real de cada marca como
// rutina procedural en el constructor de texturas (gl/liveryTexture
// tiene el registro TAIL_MOTIFS con el dibujo de cada uno). Los
// colores salen del spec (primario/secundario/acento): el motivo es
// la forma, el spec es la paleta. tailPattern queda como legado: los
// specs viejos y las especiales lo siguen declarando y spec() lo
// traduce a su motivo equivalente.
export type TailMotif =
  | "plain" | "two-tone" | "stripe-band" | "waves" | "globe"
  | "flag-stripes" | "widget" | "mosaic" | "heart-stripes"
  | "native-face" | "animal-field" | "spirit-stripes" | "ribbon"
  | "crane-circle" | "crane-disc" | "af-stripes" | "crown"
  | "shamrock" | "cross" | "maple" | "crescent" | "taegeuk"
  | "uae-flag" | "tri-band" | "aurora" | "oryx";

export type TitlesSize = "classic" | "billboard";

export interface LiverySpec {
  fuselageTop: string;
  fuselageSide: string;
  // Color de la panza cuando el diseno real la diferencia (BA azul,
  // jetBlue azul, KLM azul); null = sombra de la cara lateral.
  belly: string | null;
  tailPrimary: string;
  tailSecondary: string;
  // Tercer color para los motivos que lo necesitan (bandas, widget).
  tailAccent: string | null;
  tailPattern: TailPattern;
  tailMotif: TailMotif;
  cheatline: string | null;
  engine: string;
  winglet: string;
  // Color de los titulos (legado: el campo se llama titles).
  titles: string;
  // Texto de los titulos TAL COMO va pintado en el fuselaje real
  // ("United", "jetBlue", "Southwest"...). "" = sin titulos (la
  // generica). Toda spec de aerolinea lo declara (hay test).
  titlesText: string;
  // billboard = titulos gigantes estilo Spirit/Frontier/Southwest;
  // classic = titulos clasicos de tamano contenido.
  titlesSize: TitlesSize;
}

export interface Livery {
  id: string; // prefijo ICAO o "REG:<matricula>" para especiales
  prefix: string;
  airline: string;
  name: string; // nombre de la livery ("Estándar", "Freedom One", ...)
  special: boolean;
  reg: string | null;
  exampleType: string; // tipo tipico para la tarjeta de la coleccion
  spec: LiverySpec;
}

const WHITE = "#f7f7f3";
const SIDE = "#c9ccd2";

const LEGACY_MOTIFS: Record<TailPattern, TailMotif> = {
  solid: "plain",
  gradient: "two-tone",
  "cheatline-stripe": "stripe-band",
  "globe-abstract": "globe",
  flag: "flag-stripes",
  waves: "waves",
};

// Inverso aproximado: el patron legado que mejor representa a cada
// motivo, para el motor 2D (drawAircraft.paintTailPattern trabaja
// con patrones). Los motivos sin equivalente quedan en "solid": la
// silueta 2D lleva el color de cola correcto y listo.
const MOTIF_PATTERNS: Partial<Record<TailMotif, TailPattern>> = {
  globe: "globe-abstract",
  "flag-stripes": "flag",
  waves: "waves",
  "two-tone": "gradient",
  "stripe-band": "cheatline-stripe",
  "heart-stripes": "gradient",
  "uae-flag": "flag",
  "tri-band": "flag",
  ribbon: "waves",
  aurora: "cheatline-stripe",
};

function spec(partial: Partial<LiverySpec> & { tailPrimary: string }): LiverySpec {
  return {
    fuselageTop: WHITE,
    fuselageSide: SIDE,
    belly: null,
    tailSecondary: partial.tailPrimary,
    tailAccent: null,
    cheatline: null,
    engine: "#e8e8e4",
    winglet: partial.tailPrimary,
    titles: "#1d2733",
    titlesText: "",
    titlesSize: "classic",
    ...partial,
    // El motivo declarado manda; si no, el equivalente del patron
    // legado que la spec haya declarado.
    tailMotif: partial.tailMotif ?? LEGACY_MOTIFS[partial.tailPattern ?? "solid"],
    // Y el patron legado (motor 2D) sale del motivo si la spec no
    // lo declaro explicitamente.
    tailPattern:
      partial.tailPattern ??
      MOTIF_PATTERNS[partial.tailMotif ?? "plain"] ??
      "solid",
  };
}

// Esquemas por aerolinea (aproximaciones de marca, estilizadas).
const SPECS: Record<string, { name?: string; type: string; spec: LiverySpec }> = {
  UAL: { type: "B789", spec: spec({ belly: "#cfd8e0", tailPrimary: "#002244", tailSecondary: "#7fb2e5", tailMotif: "globe", engine: "#002244", winglet: "#002244", titles: "#002244", titlesText: "United", titlesSize: "billboard" }) },
  DAL: { type: "A359", spec: spec({ tailPrimary: "#003366", tailSecondary: "#e01933", tailAccent: "#4a7fb5", tailMotif: "widget", engine: "#dfe3e6", winglet: "#003366", titles: "#003366", titlesText: "Delta" }) },
  AAL: { type: "B738", spec: spec({ fuselageTop: "#e3e7ea", fuselageSide: "#c9ced4", tailPrimary: "#f2f2f2", tailSecondary: "#c8102e", tailAccent: "#004b8d", tailMotif: "flag-stripes", engine: "#d7dce1", titles: "#0f2a44", titlesText: "American", titlesSize: "billboard" }) },
  SWA: { type: "B738", spec: spec({ fuselageTop: "#304cb2", fuselageSide: "#26398c", belly: "#26398c", tailPrimary: "#304cb2", tailSecondary: "#f9b612", tailAccent: "#d5152e", tailMotif: "heart-stripes", engine: "#304cb2", winglet: "#d5152e", titles: "#ffffff", titlesText: "Southwest", titlesSize: "billboard" }) },
  JBU: { type: "A321", spec: spec({ belly: "#0033a0", tailPrimary: "#0033a0", tailSecondary: "#6cb4e4", tailAccent: "#7ac74f", tailMotif: "mosaic", engine: "#dfe5ea", titles: "#0033a0", titlesText: "jetBlue", titlesSize: "billboard" }) },
  ASA: { type: "B739", spec: spec({ tailPrimary: "#01426a", tailSecondary: "#9fd8e8", tailAccent: "#7fb069", tailMotif: "native-face", engine: "#dfe5ea", titles: "#01426a", titlesText: "Alaska" }) },
  FFT: { type: "A21N", spec: spec({ tailPrimary: "#006847", tailSecondary: "#9fc5ae", tailMotif: "animal-field", engine: "#dfe5ea", titles: "#006847", titlesText: "FRONTIER", titlesSize: "billboard" }) },
  BAW: { type: "B789", spec: spec({ belly: "#0a1e46", tailPrimary: "#f4f4f0", tailSecondary: "#d22630", tailAccent: "#075aaa", tailMotif: "ribbon", engine: "#0a1e46", titles: "#0a1e46", titlesText: "BRITISH AIRWAYS" }) },
  VIR: { type: "A359", spec: spec({ fuselageTop: "#e8e4de", tailPrimary: "#cc0000", tailSecondary: "#ffffff", tailMotif: "plain", engine: "#cc0000", winglet: "#cc0000", titles: "#5b2d86", titlesText: "virgin atlantic" }) },
  DLH: { type: "B748", spec: spec({ tailPrimary: "#05164d", tailSecondary: "#f2f2f2", tailMotif: "crane-circle", engine: "#dfe5ea", titles: "#05164d", titlesText: "Lufthansa" }) },
  AFR: { type: "B789", spec: spec({ tailPrimary: "#f4f4f0", tailSecondary: "#002157", tailAccent: "#e2001a", tailMotif: "af-stripes", engine: "#dfe5ea", titles: "#002157", titlesText: "AIRFRANCE" }) },
  KLM: { type: "B789", spec: spec({ fuselageTop: "#dfeef8", belly: "#0c72bc", tailPrimary: "#0c72bc", tailSecondary: "#ffffff", tailMotif: "crown", engine: "#0c72bc", winglet: "#0c72bc", titles: "#0c72bc", titlesText: "KLM", titlesSize: "billboard" }) },
  ANA: { type: "B789", spec: spec({ tailPrimary: "#0b1f6e", tailSecondary: "#5b8fd6", tailMotif: "two-tone", cheatline: "#0b1f6e", engine: "#dfe5ea", titles: "#0b1f6e", titlesText: "ANA" }) },
  JAL: { type: "A359", spec: spec({ tailPrimary: "#ffffff", tailSecondary: "#e60012", tailMotif: "crane-disc", engine: "#dfe5ea", winglet: "#e60012", titles: "#333333", titlesText: "JAL" }) },
  ETH: { type: "A359", spec: spec({ tailPrimary: "#078930", tailSecondary: "#f2c500", tailAccent: "#e30613", tailMotif: "tri-band", engine: "#dfe5ea", titles: "#078930", titlesText: "Ethiopian" }) },
  QTR: { type: "A359", spec: spec({ fuselageTop: "#e9e6e1", tailPrimary: "#5c0632", tailSecondary: "#ffffff", tailMotif: "oryx", engine: "#5c0632", winglet: "#5c0632", titles: "#5c0632", titlesText: "QATAR" }) },
  UAE: { type: "A388", spec: spec({ tailPrimary: "#00732f", tailSecondary: "#d71a21", tailAccent: "#111111", tailMotif: "uae-flag", engine: "#dfe5ea", titles: "#8a6d2f", titlesText: "Emirates" }) },
  TUR: { type: "B789", spec: spec({ tailPrimary: "#e81932", tailSecondary: "#ffffff", tailMotif: "crescent", engine: "#dfe5ea", winglet: "#e81932", titles: "#e81932", titlesText: "TURKISH AIRLINES" }) },
  SKW: { type: "E75L", spec: spec({ tailPrimary: "#3a5a8c", tailSecondary: "#ffffff", tailMotif: "two-tone", titles: "#3a5a8c", titlesText: "SkyWest" }) },
  RPA: { type: "E75L", spec: spec({ tailPrimary: "#5a5a8a", tailSecondary: "#ffffff", tailMotif: "two-tone", titles: "#3a3a6a", titlesText: "Republic" }) },
  EDV: { type: "CRJ9", spec: spec({ tailPrimary: "#003366", tailSecondary: "#e01933", tailAccent: "#4a7fb5", tailMotif: "widget", titles: "#003366", titlesText: "Delta" }) },
  JIA: { type: "CRJ9", spec: spec({ fuselageTop: "#e3e7ea", fuselageSide: "#c9ced4", tailPrimary: "#f2f2f2", tailSecondary: "#c8102e", tailAccent: "#004b8d", tailMotif: "flag-stripes", engine: "#d7dce1", titles: "#0f2a44", titlesText: "American" }) },
  WIF: { type: "AT76", spec: spec({ tailPrimary: "#00685e", tailSecondary: "#ffffff", tailMotif: "two-tone", cheatline: "#00685e", titles: "#00685e", titlesText: "Widerøe" }) },
  AVA: { type: "B788", spec: spec({ tailPrimary: "#e4002b", tailSecondary: "#ffffff", tailMotif: "two-tone", engine: "#dfe5ea", winglet: "#e4002b", titles: "#e4002b", titlesText: "avianca" }) },
  CMP: { type: "B38M", spec: spec({ tailPrimary: "#0057a8", tailSecondary: "#9fc3e8", tailMotif: "globe", engine: "#dfe5ea", titles: "#0057a8", titlesText: "Copa Airlines" }) },
  // Aerolineas de los hubs SKBO/SUMU (rama aeropuertos-bog-mvd),
  // estilizadas con la misma vara que las de IAD/DCA.
  LAN: { type: "A320", spec: spec({ tailPrimary: "#1b0088", tailSecondary: "#ffffff", tailAccent: "#ed1650", tailMotif: "ribbon", engine: "#dfe5ea", titles: "#1b0088", titlesText: "LATAM" }) },
  ARE: { type: "A320", spec: spec({ tailPrimary: "#1b0088", tailSecondary: "#ffffff", tailAccent: "#ed1650", tailMotif: "ribbon", engine: "#dfe5ea", titles: "#1b0088", titlesText: "LATAM" }) },
  RPB: { type: "B738", spec: spec({ tailPrimary: "#5f259f", tailSecondary: "#f9b612", tailMotif: "mosaic", engine: "#dfe5ea", titles: "#5f259f", titlesText: "Wingo", titlesSize: "billboard" }) },
  EFY: { type: "AT76", spec: spec({ tailPrimary: "#00a19a", tailSecondary: "#ffffff", tailMotif: "two-tone", engine: "#dfe5ea", titles: "#00726c", titlesText: "clic" }) },
  NSE: { type: "AT76", spec: spec({ tailPrimary: "#f59c00", tailSecondary: "#003893", tailAccent: "#fcd116", tailMotif: "tri-band", engine: "#dfe5ea", titles: "#003893", titlesText: "SATENA" }) },
  JEC: { type: "A20N", spec: spec({ tailPrimary: "#002856", tailSecondary: "#9fc3e8", tailMotif: "animal-field", engine: "#dfe5ea", titles: "#002856", titlesText: "JetSmart" }) },
  JAT: { type: "A20N", spec: spec({ tailPrimary: "#002856", tailSecondary: "#9fc3e8", tailMotif: "animal-field", engine: "#dfe5ea", titles: "#002856", titlesText: "JetSmart" }) },
  JES: { type: "A20N", spec: spec({ tailPrimary: "#002856", tailSecondary: "#9fc3e8", tailMotif: "animal-field", engine: "#dfe5ea", titles: "#002856", titlesText: "JetSmart" }) },
  ARG: { type: "B738", spec: spec({ tailPrimary: "#75aadb", tailSecondary: "#ffffff", tailMotif: "waves", engine: "#dfe5ea", titles: "#4a7fb5", titlesText: "Aerolíneas Argentinas" }) },
  GLO: { type: "B738", spec: spec({ tailPrimary: "#ff6600", tailSecondary: "#ffffff", tailMotif: "plain", engine: "#dfe5ea", winglet: "#ff6600", titles: "#ff6600", titlesText: "GOL", titlesSize: "billboard" }) },
  AZU: { type: "A20N", spec: spec({ tailPrimary: "#00205b", tailSecondary: "#7ec3ea", tailAccent: "#f2c500", tailMotif: "mosaic", engine: "#dfe5ea", titles: "#00205b", titlesText: "Azul" }) },
  AEA: { type: "B789", spec: spec({ tailPrimary: "#0067ac", tailSecondary: "#9fc3e8", tailMotif: "waves", engine: "#dfe5ea", titles: "#0067ac", titlesText: "AirEuropa" }) },
  AZP: { type: "CRJ2", spec: spec({ belly: "#0a1e46", tailPrimary: "#0a1e46", tailSecondary: "#d22630", tailMotif: "two-tone", engine: "#dfe5ea", titles: "#0a1e46", titlesText: "Paranair" }) },
  AMX: { type: "B789", spec: spec({ tailPrimary: "#0b1e3a", tailSecondary: "#c8102e", tailMotif: "two-tone", engine: "#dfe5ea", titles: "#0b1e3a", titlesText: "Aeroméxico" }) },
  ACA: { type: "B789", spec: spec({ fuselageTop: "#eef0f2", tailPrimary: "#101418", tailSecondary: "#d22630", tailMotif: "maple", engine: "#d7dce1", titles: "#101418", titlesText: "AIR CANADA" }) },
  SAS: { type: "A21N", spec: spec({ fuselageTop: "#e8ebf0", tailPrimary: "#000f9f", tailSecondary: "#ffffff", tailMotif: "plain", engine: "#d7dce1", titles: "#000f9f", titlesText: "SAS" }) },
  SWR: { type: "A359", spec: spec({ tailPrimary: "#da291c", tailSecondary: "#ffffff", tailMotif: "cross", engine: "#dfe5ea", winglet: "#da291c", titles: "#da291c", titlesText: "SWISS" }) },
  IBE: { type: "A359", spec: spec({ tailPrimary: "#d71920", tailSecondary: "#f2a900", tailMotif: "two-tone", engine: "#dfe5ea", titles: "#d71920", titlesText: "IBERIA" }) },
  EIN: { type: "A333", spec: spec({ tailPrimary: "#005b52", tailSecondary: "#9fd08a", tailMotif: "shamrock", engine: "#dfe5ea", titles: "#005b52", titlesText: "Aer Lingus" }) },
  ICE: { type: "B38M", spec: spec({ tailPrimary: "#001b71", tailSecondary: "#ffd200", tailAccent: "#ffffff", tailMotif: "aurora", engine: "#dfe5ea", titles: "#001b71", titlesText: "Icelandair" }) },
  KOR: { type: "B789", spec: spec({ fuselageTop: "#dceef8", tailPrimary: "#7ec3ea", tailSecondary: "#e63329", tailAccent: "#0047a0", tailMotif: "taegeuk", engine: "#dfe5ea", titles: "#00256c", titlesText: "KOREAN AIR" }) },
  EVA: { type: "B77L", spec: spec({ tailPrimary: "#00563f", tailSecondary: "#7fc48a", tailMotif: "waves", cheatline: "#00563f", engine: "#dfe5ea", titles: "#00563f", titlesText: "EVA AIR" }) },
  CPA: { type: "A359", spec: spec({ tailPrimary: "#005d63", tailSecondary: "#ffffff", tailMotif: "waves", engine: "#dfe5ea", titles: "#005d63", titlesText: "CATHAY PACIFIC" }) },
  NKS: { type: "A20N", spec: spec({ fuselageTop: "#ffe600", fuselageSide: "#f5d90a", belly: "#f5d90a", tailPrimary: "#ffe600", tailSecondary: "#111111", tailMotif: "spirit-stripes", engine: "#111111", winglet: "#111111", titles: "#111111", titlesText: "Spirit", titlesSize: "billboard" }) },
};

// Liveries especiales por matricula (best-effort; ver nota al principio).
// Cada una pisa el esquema de su aerolinea y cuenta aparte en la coleccion.
export const SPECIAL_LIVERIES: {
  reg: string;
  prefix: string;
  name: string;
  type: string;
  spec: LiverySpec;
}[] = [
  { reg: "N500WR", prefix: "SWA", name: "Freedom One", type: "B738",
    spec: spec({ fuselageTop: "#f0f0ea", fuselageSide: "#d8d5cc", tailPrimary: "#3c3b6e", tailSecondary: "#b22234", tailPattern: "flag", cheatline: "#b22234", engine: "#3c3b6e", winglet: "#b22234", titles: "#3c3b6e" , titlesText: "Southwest", titlesSize: "billboard"}) },
  { reg: "N493AS", prefix: "ASA", name: "More To Love", type: "A21N",
    spec: spec({ fuselageTop: "#f4f6f8", tailPrimary: "#e31837", tailSecondary: "#01426a", tailPattern: "gradient", cheatline: "#e31837", engine: "#dfe5ea", titles: "#01426a" , titlesText: "Alaska"}) },
  { reg: "N559AS", prefix: "ASA", name: "Salmon Thirty Salmon", type: "B738",
    spec: spec({ fuselageTop: "#e8876a", fuselageSide: "#c96a4e", tailPrimary: "#e8876a", tailSecondary: "#7a3b2e", tailPattern: "waves", engine: "#dfe5ea", titles: "#5a2d20" , titlesText: "Alaska"}) },
  { reg: "N411DX", prefix: "DAL", name: "Team USA", type: "A339",
    spec: spec({ tailPrimary: "#7a1220", tailSecondary: "#ffd24a", tailPattern: "gradient", engine: "#e8e8e4", titles: "#003366" , titlesText: "Delta"}) },
  { reg: "N391DN", prefix: "DAL", name: "Thank You", type: "A321",
    spec: spec({ tailPrimary: "#7a1220", tailSecondary: "#003366", tailPattern: "gradient", engine: "#e8e8e4", titles: "#b3261e" , titlesText: "Delta"}) },
  { reg: "N917NN", prefix: "AAL", name: "AirCal retro", type: "B738",
    spec: spec({ fuselageTop: "#f4f4f0", tailPrimary: "#f58220", tailSecondary: "#0057a8", tailPattern: "cheatline-stripe", cheatline: "#f58220", engine: "#d7dce1", winglet: "#f58220", titles: "#0057a8" , titlesText: "American"}) },
  { reg: "N915NN", prefix: "AAL", name: "TWA retro", type: "B738",
    spec: spec({ fuselageTop: "#f4f4f0", tailPrimary: "#e03a31", tailSecondary: "#ffffff", tailPattern: "solid", cheatline: "#e03a31", engine: "#d7dce1", winglet: "#e03a31", titles: "#e03a31" , titlesText: "TWA"}) },
  { reg: "N916NN", prefix: "AAL", name: "Reno Air retro", type: "B738",
    spec: spec({ fuselageTop: "#f4f4f0", tailPrimary: "#0a7a42", tailSecondary: "#f2c500", tailPattern: "gradient", cheatline: "#0a7a42", engine: "#d7dce1", winglet: "#0a7a42", titles: "#0a7a42" , titlesText: "Reno Air"}) },
  { reg: "N742PS", prefix: "AAL", name: "PSA retro", type: "A319",
    spec: spec({ fuselageTop: "#f4f4f0", tailPrimary: "#f58220", tailSecondary: "#e03a31", tailPattern: "gradient", cheatline: "#e03a31", engine: "#d7dce1", winglet: "#f58220", titles: "#e03a31" , titlesText: "PSA"}) },
  { reg: "N578UW", prefix: "AAL", name: "US Airways retro", type: "A321",
    spec: spec({ fuselageTop: "#eef0f2", tailPrimary: "#0a1e46", tailSecondary: "#c8102e", tailPattern: "flag", engine: "#d7dce1", titles: "#0a1e46" , titlesText: "US Airways"}) },
  { reg: "N475UA", prefix: "UAL", name: "Friend Ship retro", type: "A320",
    spec: spec({ fuselageTop: "#f4f4f0", tailPrimary: "#ffffff", tailSecondary: "#d22630", tailPattern: "cheatline-stripe", cheatline: "#d22630", engine: "#d7dce1", winglet: "#d22630", titles: "#005daa" , titlesText: "United"}) },
  { reg: "N982JB", prefix: "JBU", name: "Blueprint", type: "A321",
    spec: spec({ fuselageTop: "#7ec3ea", fuselageSide: "#5aa7d6", tailPrimary: "#0033a0", tailSecondary: "#ffffff", tailPattern: "waves", engine: "#dfe5ea", titles: "#ffffff" , titlesText: "jetBlue"}) },
];

const SPECIALS_BY_REG = new Map(SPECIAL_LIVERIES.map((s) => [s.reg.toUpperCase(), s]));

// Operadores regionales sin spec propia (Fase 10.1): el ADS-B trae el
// callsign del OPERADOR, no el de la marca (un vuelo American Eagle
// emite como ENY/AWI/PDT, uno United Express como GJS/ASH/UCA). Sin
// este mapa caian a la livery generica blanca y en DCA (lleno de
// regionales) la terminal se llenaba de aviones "sin pintar". Cada
// operador hereda el spec de su marca; donde un operador vuela para
// varias marcas se elige la dominante en IAD/DCA (Republic, PSA y
// SkyWest ya tienen spec propia en SPECS y no pasan por aca).
export const OPERATOR_BRANDS: Record<string, { brand: string; label: string }> = {
  ENY: { brand: "AAL", label: "American Eagle · Envoy" },
  AWI: { brand: "AAL", label: "American Eagle · Air Wisconsin" },
  PDT: { brand: "AAL", label: "American Eagle · Piedmont" },
  GJS: { brand: "UAL", label: "United Express · GoJet" },
  ASH: { brand: "UAL", label: "United Express · Mesa" },
  UCA: { brand: "UAL", label: "United Express · CommutAir" },
  // Avianca Express: la regional de Avianca, pintada de Avianca.
  AVR: { brand: "AVA", label: "Avianca Express" },
};

// La generica (Fase 10.1): ya no es blanca pelada. Cola pizarra y
// cheatline en la banda de ventanillas, para que un avion sin
// aerolinea conocida se lea como avion (banda, cola de color) y no
// como una losa blanca.
export const PLAIN_LIVERY: LiverySpec = spec({
  fuselageTop: "#eceff1",
  fuselageSide: "#b9bfc6",
  tailPrimary: "#5f7080",
  tailSecondary: "#8a94a0",
  cheatline: "#54626e",
});

// Fase 35: caches de identidad acotadas. resolveLivery y
// prefixForCallsign son funciones puras de sus argumentos y el loop
// de render las llama por avion y por frame (~100 aviones a 60 fps):
// sin cache cada llamada asignaba un objeto Livery nuevo (y una copia
// de la spec), basura constante para el GC. Con cache, la misma
// entrada devuelve EL MISMO objeto. Los consumidores solo leen la
// livery (las ramas especiales y PLAIN ya compartian la spec entre
// aviones); nadie la muta. Al superar el tope se vacia la cache
// entera: el costo es un frame de recalculo, no una fuga.
const PREFIX_CACHE_MAX = 1024;
const prefixCache = new Map<string, string | null>();

export function prefixForCallsign(callsign: string | null | undefined): string | null {
  if (!callsign) return null;
  const hit = prefixCache.get(callsign);
  if (hit !== undefined) return hit;
  const m = callsign.toUpperCase().match(/^([A-Z]{3})\d/);
  const out = m ? m[1] : null;
  if (prefixCache.size >= PREFIX_CACHE_MAX) prefixCache.clear();
  prefixCache.set(callsign, out);
  return out;
}

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// Resuelve la livery de un avion: especial por matricula gana; si no, la de
// la aerolinea del callsign; si no, blanco/gris generico. Frontier varia el
// tono de cola por matricula (sus colas llevan animales distintos por avion)
// y se etiqueta generico "cola animal".
const LIVERY_CACHE_MAX = 1024;
const liveryCache = new Map<string, Livery>();

export function resolveLivery(
  callsign: string | null | undefined,
  reg: string | null | undefined
): Livery {
  const key = `${callsign ?? ""}|${reg?.toUpperCase() ?? ""}`;
  const hit = liveryCache.get(key);
  if (hit) return hit;
  const out = resolveLiveryUncached(callsign, reg);
  if (liveryCache.size >= LIVERY_CACHE_MAX) liveryCache.clear();
  liveryCache.set(key, out);
  return out;
}

function resolveLiveryUncached(
  callsign: string | null | undefined,
  reg: string | null | undefined
): Livery {
  const regUp = reg?.toUpperCase() ?? null;
  if (regUp) {
    const sp = SPECIALS_BY_REG.get(regUp);
    if (sp) {
      return {
        id: `REG:${regUp}`,
        prefix: sp.prefix,
        airline: AIRLINES[sp.prefix]?.name ?? sp.prefix,
        name: sp.name,
        special: true,
        reg: regUp,
        exampleType: sp.type,
        spec: sp.spec,
      };
    }
  }
  const prefix = prefixForCallsign(callsign);
  if (prefix && SPECS[prefix]) {
    const entry = SPECS[prefix];
    const outSpec = { ...entry.spec };
    let name = entry.name ?? "Estándar";
    if (prefix === "FFT" && regUp) {
      const hueShift = (hashString(regUp) % 50) - 25;
      outSpec.tailPrimary = shiftHue(outSpec.tailPrimary, hueShift);
      outSpec.winglet = outSpec.tailPrimary;
      name = "Estándar (cola animal)";
    }
    return {
      id: prefix,
      prefix,
      airline: AIRLINES[prefix]?.name ?? prefix,
      name,
      special: false,
      reg: null,
      exampleType: entry.type,
      spec: outSpec,
    };
  }
  // Operador regional sin spec propia: hereda la de su marca (la
  // etiqueta dice la marca y el operador; la id queda en el operador
  // para que la coleccion lo cuente como su propia tarjeta).
  if (prefix && OPERATOR_BRANDS[prefix]) {
    const op = OPERATOR_BRANDS[prefix];
    const entry = SPECS[op.brand];
    if (entry) {
      return {
        id: prefix,
        prefix,
        airline: AIRLINES[op.brand]?.name ?? op.brand,
        name: op.label,
        special: false,
        reg: null,
        exampleType: entry.type,
        spec: { ...entry.spec },
      };
    }
  }
  return {
    id: "PLAIN",
    prefix: prefix ?? "",
    airline: "Sin aerolínea",
    name: "Genérica",
    special: false,
    reg: null,
    exampleType: "B738",
    spec: PLAIN_LIVERY,
  };
}

// Lista completa de la coleccion: una por aerolinea + las especiales.
export function allLiveries(): Livery[] {
  const base = Object.keys(SPECS).map((prefix) =>
    resolveLivery(`${prefix}1`, prefix === "FFT" ? null : null)
  );
  const specials = SPECIAL_LIVERIES.map((s) => resolveLivery(null, s.reg));
  return [...base, ...specials];
}

function shiftHue(hex: string, deg: number): string {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0;
  const d = max - min;
  if (d > 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  h = (h + deg + 360) % 360;
  const l = (max + min) / 2;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rr = 0, gg = 0, bb = 0;
  if (h < 60) [rr, gg, bb] = [c, x, 0];
  else if (h < 120) [rr, gg, bb] = [x, c, 0];
  else if (h < 180) [rr, gg, bb] = [0, c, x];
  else if (h < 240) [rr, gg, bb] = [0, x, c];
  else if (h < 300) [rr, gg, bb] = [x, 0, c];
  else [rr, gg, bb] = [c, 0, x];
  const to = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, "0");
  return `#${to(rr)}${to(gg)}${to(bb)}`;
}
