// Parametros de modelo 3D por tipo de avion (Fase 5). Extiende la tabla
// de tamanos de aircraftTypes.ts (largo, envergadura, altura de cola) con
// lo que el constructor procedural de modelos necesita: cantidad y
// posicion de motores, familia de silueta, radio de fuselaje, si es
// turbohelice (discos de helice) y si es carguero (sin ventanillas, por
// operador FDX/UPS/ATI). Todo sale de datos en codigo: ningun modelo ni
// textura se descarga en runtime.
import { aircraftSize, FOUR_ENGINE } from "../aircraftTypes";

export type Family = "widebody" | "narrowbody" | "regional" | "turboprop" | "generic";
export type EnginePosition = "wing" | "rear";

export interface ModelParams {
  type: string | null;
  family: Family;
  length: number; // m
  span: number; // m
  tailHeight: number; // m
  fuselageRadius: number; // m
  engineCount: number;
  enginePosition: EnginePosition;
  propellers: boolean;
  tTail: boolean;
  noseStyle: "round" | "pointed";
  highWing: boolean;
  cargo: boolean;
  // Distancia del suelo a la parte inferior del fuselaje (tren de aterrizaje)
  bellyClearance: number; // m
  // Altura del centro del fuselaje sobre el suelo cuando esta parado
  centerHeight: number; // m
}

// Radio de fuselaje por tipo (mitad del ancho real, redondeado).
const RADIUS_BY_TYPE: Record<string, number> = {
  A388: 3.6, B748: 3.3, B744: 3.3, A346: 2.8, B773: 3.1, B772: 3.1, B77L: 3.1,
  A359: 3.0, A339: 2.9, A333: 2.9, A332: 2.9, B78X: 2.9, B789: 2.9, B788: 2.9,
  B763: 2.5, B762: 2.5,
  A321: 2.0, A21N: 2.0, A320: 2.0, A20N: 2.0, A319: 2.0, B739: 1.9, B738: 1.9,
  B38M: 1.9, B737: 1.9, B752: 1.9, BCS3: 1.8, A223: 1.8,
  E190: 1.5, E75L: 1.45, E75S: 1.45, E170: 1.45, CRJ9: 1.3, CRJ7: 1.3, CRJ2: 1.3,
  AT76: 1.35,
};

const REAR_ENGINE_TYPES = new Set(["CRJ2", "CRJ7", "CRJ9"]);
const TURBOPROP_TYPES = new Set(["AT76", "DH8D", "AT46", "AT75"]);
const POINTED_NOSE_TYPES = new Set(["B752", "B762", "B763"]);
// Operadores de carga: la variante cargo no lleva banda de ventanillas.
export const CARGO_PREFIXES = new Set(["FDX", "UPS", "ATI"]);

const FAMILY_DEFAULTS: Record<Family, { radius: number; belly: number }> = {
  widebody: { radius: 3.0, belly: 1.9 },
  narrowbody: { radius: 1.95, belly: 1.2 },
  regional: { radius: 1.35, belly: 0.9 },
  turboprop: { radius: 1.35, belly: 0.8 },
  generic: { radius: 1.9, belly: 1.2 },
};

export function familyForType(
  type: string | null | undefined,
  span: number
): Family {
  const t = (type ?? "").toUpperCase();
  if (TURBOPROP_TYPES.has(t)) return "turboprop";
  if (REAR_ENGINE_TYPES.has(t) || t.startsWith("E1") || t.startsWith("E7") || t === "BCS3" || t === "A223") {
    return "regional";
  }
  if (span >= 50) return "widebody";
  if (span >= 28) return "narrowbody";
  if (span > 0) return "regional";
  return "generic";
}

// Resuelve los parametros completos de modelo para un avion concreto.
// callsignPrefix: prefijo ICAO de 3 letras del callsign (para cargo).
export function modelParams(
  type: string | null | undefined,
  category: string | null | undefined,
  callsignPrefix: string | null | undefined
): ModelParams {
  const size = aircraftSize(type, category);
  const t = (type ?? "").toUpperCase() || null;
  const family = familyForType(t, size.span);
  const defaults = FAMILY_DEFAULTS[family];
  const radius = (t && RADIUS_BY_TYPE[t]) || defaults.radius;
  const propellers = family === "turboprop";
  const rear = t ? REAR_ENGINE_TYPES.has(t) : false;
  const engineCount = propellers ? 2 : t && FOUR_ENGINE.has(t) ? 4 : 2;
  return {
    type: t,
    family,
    length: size.length,
    span: size.span,
    tailHeight: size.tailHeight,
    fuselageRadius: radius,
    engineCount,
    enginePosition: rear ? "rear" : "wing",
    propellers,
    tTail: rear,
    noseStyle: t && POINTED_NOSE_TYPES.has(t) ? "pointed" : "round",
    highWing: propellers,
    cargo: !!callsignPrefix && CARGO_PREFIXES.has(callsignPrefix.toUpperCase()),
    bellyClearance: defaults.belly,
    centerHeight: defaults.belly + radius,
  };
}

// Clave de cache de geometrias: dos aviones con la misma clave comparten
// la misma geometria construida (solo cambian materiales por livery).
export function geometryKey(p: ModelParams): string {
  return [
    p.family,
    p.length.toFixed(1),
    p.span.toFixed(1),
    p.tailHeight.toFixed(1),
    p.fuselageRadius.toFixed(2),
    p.engineCount,
    p.enginePosition,
    p.propellers ? "prop" : "jet",
    p.tTail ? "ttail" : "lowtail",
    p.noseStyle,
    p.highWing ? "hi" : "lo",
  ].join("|");
}
