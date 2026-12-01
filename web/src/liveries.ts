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

export interface LiverySpec {
  fuselageTop: string;
  fuselageSide: string;
  tailPrimary: string;
  tailSecondary: string;
  tailPattern: TailPattern;
  cheatline: string | null;
  engine: string;
  winglet: string;
  titles: string;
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

function spec(partial: Partial<LiverySpec> & { tailPrimary: string }): LiverySpec {
  return {
    fuselageTop: WHITE,
    fuselageSide: SIDE,
    tailSecondary: partial.tailPrimary,
    tailPattern: "solid",
    cheatline: null,
    engine: "#e8e8e4",
    winglet: partial.tailPrimary,
    titles: "#1d2733",
    ...partial,
  };
}

// Esquemas por aerolinea (aproximaciones de marca, estilizadas).
const SPECS: Record<string, { name?: string; type: string; spec: LiverySpec }> = {
  UAL: { type: "B789", spec: spec({ tailPrimary: "#002244", tailSecondary: "#7fb2e5", tailPattern: "globe-abstract", cheatline: "#2a6fb5", engine: "#dfe5ea", titles: "#002244" }) },
  DAL: { type: "A359", spec: spec({ tailPrimary: "#7a1220", tailSecondary: "#003366", tailPattern: "gradient", engine: "#e8e8e4", titles: "#003366" }) },
  AAL: { type: "B738", spec: spec({ fuselageTop: "#eef0f2", tailPrimary: "#f2f2f2", tailSecondary: "#c8102e", tailPattern: "flag", engine: "#d7dce1", titles: "#0078d2" }) },
  SWA: { type: "B738", spec: spec({ fuselageTop: "#304cb2", fuselageSide: "#26398c", tailPrimary: "#d5152e", tailSecondary: "#f9b612", tailPattern: "gradient", cheatline: "#f9b612", engine: "#304cb2", winglet: "#d5152e", titles: "#ffffff" }) },
  JBU: { type: "A321", spec: spec({ tailPrimary: "#0033a0", tailSecondary: "#6cb4e4", tailPattern: "waves", engine: "#dfe5ea", titles: "#0033a0" }) },
  ASA: { type: "B739", spec: spec({ tailPrimary: "#01426a", tailSecondary: "#7fb069", tailPattern: "waves", cheatline: "#01426a", engine: "#dfe5ea", titles: "#01426a" }) },
  FFT: { type: "A21N", spec: spec({ tailPrimary: "#006847", tailSecondary: "#9fc5ae", tailPattern: "solid", cheatline: "#006847", engine: "#dfe5ea", titles: "#006847" }) },
  BAW: { type: "B789", spec: spec({ tailPrimary: "#0a1e46", tailSecondary: "#d22630", tailPattern: "waves", engine: "#dfe5ea", titles: "#075aaa" }) },
  VIR: { type: "A359", spec: spec({ fuselageTop: "#e8e4de", tailPrimary: "#cc0000", tailSecondary: "#ffffff", tailPattern: "solid", engine: "#cc0000", winglet: "#cc0000", titles: "#5b2d86" }) },
  DLH: { type: "B748", spec: spec({ tailPrimary: "#05164d", tailSecondary: "#f2f2f2", tailPattern: "globe-abstract", engine: "#dfe5ea", titles: "#05164d" }) },
  AFR: { type: "B789", spec: spec({ tailPrimary: "#002157", tailSecondary: "#e2001a", tailPattern: "cheatline-stripe", cheatline: "#e2001a", engine: "#dfe5ea", titles: "#002157" }) },
  KLM: { type: "B789", spec: spec({ fuselageTop: "#dfeef8", tailPrimary: "#0c72bc", tailSecondary: "#ffffff", tailPattern: "solid", cheatline: "#0c72bc", engine: "#0c72bc", winglet: "#0c72bc", titles: "#0c72bc" }) },
  ANA: { type: "B789", spec: spec({ tailPrimary: "#0b1f6e", tailSecondary: "#5b8fd6", tailPattern: "gradient", cheatline: "#0b1f6e", engine: "#dfe5ea", titles: "#0b1f6e" }) },
  JAL: { type: "A359", spec: spec({ tailPrimary: "#ffffff", tailSecondary: "#e60012", tailPattern: "solid", engine: "#dfe5ea", winglet: "#e60012", titles: "#333333" }) },
  ETH: { type: "A359", spec: spec({ tailPrimary: "#078930", tailSecondary: "#f2c500", tailPattern: "cheatline-stripe", cheatline: "#078930", engine: "#dfe5ea", titles: "#078930" }) },
  QTR: { type: "A359", spec: spec({ fuselageTop: "#e9e6e1", tailPrimary: "#5c0632", tailSecondary: "#ffffff", tailPattern: "solid", engine: "#5c0632", winglet: "#5c0632", titles: "#5c0632" }) },
  UAE: { type: "A388", spec: spec({ tailPrimary: "#00732f", tailSecondary: "#d71a21", tailPattern: "flag", engine: "#dfe5ea", titles: "#8a6d2f" }) },
  TUR: { type: "B789", spec: spec({ tailPrimary: "#e81932", tailSecondary: "#ffffff", tailPattern: "solid", engine: "#dfe5ea", winglet: "#e81932", titles: "#e81932" }) },
  SKW: { type: "E75L", spec: spec({ tailPrimary: "#7a7a7a", tailSecondary: "#ffffff", tailPattern: "solid", titles: "#5a5a5a" }) },
  RPA: { type: "E75L", spec: spec({ tailPrimary: "#5a5a8a", tailSecondary: "#ffffff", tailPattern: "solid", titles: "#3a3a6a" }) },
  EDV: { type: "CRJ9", spec: spec({ tailPrimary: "#7a1220", tailSecondary: "#003366", tailPattern: "gradient", titles: "#003366" }) },
  JIA: { type: "CRJ9", spec: spec({ fuselageTop: "#eef0f2", tailPrimary: "#f2f2f2", tailSecondary: "#c8102e", tailPattern: "flag", engine: "#d7dce1", titles: "#0078d2" }) },
  WIF: { type: "AT76", spec: spec({ tailPrimary: "#00685e", tailSecondary: "#ffffff", tailPattern: "solid", cheatline: "#00685e", titles: "#00685e" }) },
  AVA: { type: "B788", spec: spec({ tailPrimary: "#e4002b", tailSecondary: "#ffffff", tailPattern: "solid", cheatline: "#e4002b", engine: "#dfe5ea", winglet: "#e4002b", titles: "#e4002b" }) },
  CMP: { type: "B38M", spec: spec({ tailPrimary: "#0057a8", tailSecondary: "#9fc3e8", tailPattern: "globe-abstract", engine: "#dfe5ea", titles: "#0057a8" }) },
  AMX: { type: "B789", spec: spec({ tailPrimary: "#0b1e3a", tailSecondary: "#c8102e", tailPattern: "cheatline-stripe", cheatline: "#0b1e3a", engine: "#dfe5ea", titles: "#0b1e3a" }) },
  ACA: { type: "B789", spec: spec({ fuselageTop: "#eef0f2", tailPrimary: "#101418", tailSecondary: "#d22630", tailPattern: "solid", engine: "#d7dce1", titles: "#101418" }) },
  SAS: { type: "A21N", spec: spec({ fuselageTop: "#e8ebf0", tailPrimary: "#000f9f", tailSecondary: "#ffffff", tailPattern: "solid", engine: "#d7dce1", titles: "#000f9f" }) },
  SWR: { type: "A359", spec: spec({ tailPrimary: "#da291c", tailSecondary: "#ffffff", tailPattern: "solid", engine: "#dfe5ea", winglet: "#da291c", titles: "#da291c" }) },
  IBE: { type: "A359", spec: spec({ tailPrimary: "#d71920", tailSecondary: "#f2a900", tailPattern: "gradient", engine: "#dfe5ea", titles: "#d71920" }) },
  EIN: { type: "A333", spec: spec({ tailPrimary: "#006457", tailSecondary: "#9fd08a", tailPattern: "solid", cheatline: "#006457", engine: "#dfe5ea", titles: "#006457" }) },
  ICE: { type: "B38M", spec: spec({ tailPrimary: "#001b71", tailSecondary: "#ffd200", tailPattern: "cheatline-stripe", engine: "#dfe5ea", titles: "#001b71" }) },
  KOR: { type: "B789", spec: spec({ fuselageTop: "#dceef8", tailPrimary: "#7ec3ea", tailSecondary: "#e63329", tailPattern: "waves", engine: "#dfe5ea", titles: "#00256c" }) },
  EVA: { type: "B77L", spec: spec({ tailPrimary: "#00563f", tailSecondary: "#7fc48a", tailPattern: "waves", cheatline: "#00563f", engine: "#dfe5ea", titles: "#00563f" }) },
  CPA: { type: "A359", spec: spec({ tailPrimary: "#005d63", tailSecondary: "#ffffff", tailPattern: "waves", engine: "#dfe5ea", titles: "#005d63" }) },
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
    spec: spec({ fuselageTop: "#f0f0ea", fuselageSide: "#d8d5cc", tailPrimary: "#3c3b6e", tailSecondary: "#b22234", tailPattern: "flag", cheatline: "#b22234", engine: "#3c3b6e", winglet: "#b22234", titles: "#3c3b6e" }) },
  { reg: "N493AS", prefix: "ASA", name: "More To Love", type: "A21N",
    spec: spec({ fuselageTop: "#f4f6f8", tailPrimary: "#e31837", tailSecondary: "#01426a", tailPattern: "gradient", cheatline: "#e31837", engine: "#dfe5ea", titles: "#01426a" }) },
  { reg: "N559AS", prefix: "ASA", name: "Salmon Thirty Salmon", type: "B738",
    spec: spec({ fuselageTop: "#e8876a", fuselageSide: "#c96a4e", tailPrimary: "#e8876a", tailSecondary: "#7a3b2e", tailPattern: "waves", engine: "#dfe5ea", titles: "#5a2d20" }) },
  { reg: "N411DX", prefix: "DAL", name: "Team USA", type: "A339",
    spec: spec({ tailPrimary: "#7a1220", tailSecondary: "#ffd24a", tailPattern: "gradient", engine: "#e8e8e4", titles: "#003366" }) },
  { reg: "N391DN", prefix: "DAL", name: "Thank You", type: "A321",
    spec: spec({ tailPrimary: "#7a1220", tailSecondary: "#003366", tailPattern: "gradient", engine: "#e8e8e4", titles: "#b3261e" }) },
  { reg: "N917NN", prefix: "AAL", name: "AirCal retro", type: "B738",
    spec: spec({ fuselageTop: "#f4f4f0", tailPrimary: "#f58220", tailSecondary: "#0057a8", tailPattern: "cheatline-stripe", cheatline: "#f58220", engine: "#d7dce1", winglet: "#f58220", titles: "#0057a8" }) },
  { reg: "N915NN", prefix: "AAL", name: "TWA retro", type: "B738",
    spec: spec({ fuselageTop: "#f4f4f0", tailPrimary: "#e03a31", tailSecondary: "#ffffff", tailPattern: "solid", cheatline: "#e03a31", engine: "#d7dce1", winglet: "#e03a31", titles: "#e03a31" }) },
  { reg: "N916NN", prefix: "AAL", name: "Reno Air retro", type: "B738",
    spec: spec({ fuselageTop: "#f4f4f0", tailPrimary: "#0a7a42", tailSecondary: "#f2c500", tailPattern: "gradient", cheatline: "#0a7a42", engine: "#d7dce1", winglet: "#0a7a42", titles: "#0a7a42" }) },
  { reg: "N742PS", prefix: "AAL", name: "PSA retro", type: "A319",
    spec: spec({ fuselageTop: "#f4f4f0", tailPrimary: "#f58220", tailSecondary: "#e03a31", tailPattern: "gradient", cheatline: "#e03a31", engine: "#d7dce1", winglet: "#f58220", titles: "#e03a31" }) },
  { reg: "N578UW", prefix: "AAL", name: "US Airways retro", type: "A321",
    spec: spec({ fuselageTop: "#eef0f2", tailPrimary: "#0a1e46", tailSecondary: "#c8102e", tailPattern: "flag", engine: "#d7dce1", titles: "#0a1e46" }) },
  { reg: "N475UA", prefix: "UAL", name: "Friend Ship retro", type: "A320",
    spec: spec({ fuselageTop: "#f4f4f0", tailPrimary: "#ffffff", tailSecondary: "#d22630", tailPattern: "cheatline-stripe", cheatline: "#d22630", engine: "#d7dce1", winglet: "#d22630", titles: "#005daa" }) },
  { reg: "N982JB", prefix: "JBU", name: "Blueprint", type: "A321",
    spec: spec({ fuselageTop: "#7ec3ea", fuselageSide: "#5aa7d6", tailPrimary: "#0033a0", tailSecondary: "#ffffff", tailPattern: "waves", engine: "#dfe5ea", titles: "#ffffff" }) },
];

const SPECIALS_BY_REG = new Map(SPECIAL_LIVERIES.map((s) => [s.reg.toUpperCase(), s]));

export const PLAIN_LIVERY: LiverySpec = spec({
  fuselageTop: "#eceff1",
  fuselageSide: "#b9bfc6",
  tailPrimary: "#8a94a0",
  tailSecondary: "#c3c9cf",
});

export function prefixForCallsign(callsign: string | null | undefined): string | null {
  if (!callsign) return null;
  const m = callsign.toUpperCase().match(/^([A-Z]{3})\d/);
  return m ? m[1] : null;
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
export function resolveLivery(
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
