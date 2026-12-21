// Parametros de modelo 3D por tipo de avion (Fase 5, extendido en la
// Fase 8.1). Extiende la tabla de tamanos de aircraftTypes.ts (largo,
// envergadura, altura de cola) con lo que el constructor procedural de
// modelos necesita: cantidad y posicion de motores, familia de silueta,
// radio de fuselaje, si es turbohelice (discos de helice) y si es
// carguero (sin ventanillas, por operador FDX/UPS/ATI).
//
// Fase 8.1: cada familia/tipo tiene ademas un PERFIL de forma (abajo):
// el usuario comparo con el ejemplo y los modelos se parecian demasiado
// entre si ("un 737 y un A320 se parecen demasiado"). El perfil define
// morro (largo, caida, forma de cabina), seccion del fuselaje, planta
// alar (flecha, afinamiento, posicion), estabilizadores, deriva con o
// sin aleta dorsal, filas de ventanillas (A380: dos pisos), joroba de
// piso superior (747) y el estilo de winglet por tipo. Todo sale de
// datos en codigo: ningun modelo ni textura se descarga en runtime.
//
// Como sumar un tipo: alcanza con agregarlo a AIRCRAFT_SIZES
// (aircraftTypes.ts) y, si su forma difiere del default de su familia,
// una fila en PROFILE_BY_TYPE / WINGLET_BY_TYPE / NACELLE_RADIUS.
import { aircraftSize, FOUR_ENGINE } from "../aircraftTypes";

export type Family = "widebody" | "narrowbody" | "regional" | "turboprop" | "generic";
export type EnginePosition = "wing" | "rear";
export type WingletStyle = "none" | "blended" | "sharklet" | "scimitar" | "raked" | "fence";
export type CockpitStyle = "angular" | "band" | "raked" | "mask" | "small" | "rounded";

export interface FamilyProfile {
  id: string;
  // Morro: fraccion del largo que ocupa la seccion de nariz, cuanto
  // cae la punta (fraccion del radio) y si termina en punta o redondo.
  noseLenFrac: number;
  noseDroop: number;
  pointed: boolean;
  // Seccion transversal: 1 = circular; <1 = ovalado vertical (widebody).
  oval: number;
  cockpit: CockpitStyle;
  // Planta alar: cuerda raiz (fraccion del largo), posicion del borde
  // de ataque raiz (x desde el centro, + hacia el morro, fraccion del
  // largo), flecha del borde de ataque (grados) y afinamiento punta/raiz.
  wingRootChordFrac: number;
  wingPosFrac: number;
  wingLeSweepDeg: number;
  wingTaper: number;
  // Estabilizador horizontal: envergadura (fraccion de la del ala) y flecha.
  hstabSpanFrac: number;
  hstabSweepDeg: number;
  // Deriva: flecha del borde de ataque y aleta dorsal (737/A320 la tienen).
  finSweepDeg: number;
  dorsal: boolean;
  // Filas de ventanillas laterales (A380: 2) y joroba de piso superior (747).
  deckRows: 1 | 2;
  upperDeckHump: boolean;
  // Paso de ventanillas para la textura (m) y puertas como fracciones x
  // de la textura lateral (0 = cola, 1 = morro).
  windowPitchM: number;
  doorFracs: number[];
}

const DOORS_NB = [0.1, 0.86];
const DOORS_WB = [0.08, 0.36, 0.62, 0.88];
const DOORS_A380 = [0.07, 0.29, 0.51, 0.71, 0.9];
const DOORS_RJ = [0.12, 0.84];

export const PROFILES: Record<string, FamilyProfile> = {
  // 737: morro en punta con cabina angulosa y caida marcada, aleta
  // dorsal, winglet blended (NG) o split-scimitar (MAX, por tipo).
  b737: {
    id: "b737", noseLenFrac: 0.15, noseDroop: 0.38, pointed: true, oval: 1,
    cockpit: "angular", wingRootChordFrac: 0.185, wingPosFrac: 0.16,
    wingLeSweepDeg: 25, wingTaper: 0.24, hstabSpanFrac: 0.36, hstabSweepDeg: 28,
    finSweepDeg: 38, dorsal: true, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.76, doorFracs: DOORS_NB,
  },
  // Familia A320: morro redondeado y mas corto, cabina en banda curva.
  a320fam: {
    id: "a320fam", noseLenFrac: 0.13, noseDroop: 0.18, pointed: false, oval: 1,
    cockpit: "band", wingRootChordFrac: 0.19, wingPosFrac: 0.155,
    wingLeSweepDeg: 25, wingTaper: 0.24, hstabSpanFrac: 0.37, hstabSweepDeg: 28,
    finSweepDeg: 38, dorsal: true, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.76, doorFracs: DOORS_NB,
  },
  // A220 (ex CSeries): morro fino, cabina en banda, ala de flecha suave.
  a220: {
    id: "a220", noseLenFrac: 0.14, noseDroop: 0.22, pointed: false, oval: 1,
    cockpit: "band", wingRootChordFrac: 0.17, wingPosFrac: 0.15,
    wingLeSweepDeg: 24, wingTaper: 0.26, hstabSpanFrac: 0.36, hstabSweepDeg: 26,
    finSweepDeg: 36, dorsal: false, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.76, doorFracs: DOORS_NB,
  },
  // E-Jets: fuselaje esbelto, morro suave, sin dorsal.
  ejet: {
    id: "ejet", noseLenFrac: 0.14, noseDroop: 0.2, pointed: false, oval: 1,
    cockpit: "rounded", wingRootChordFrac: 0.16, wingPosFrac: 0.14,
    wingLeSweepDeg: 23, wingTaper: 0.28, hstabSpanFrac: 0.38, hstabSweepDeg: 26,
    finSweepDeg: 36, dorsal: false, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.71, doorFracs: DOORS_RJ,
  },
  // CRJ: muy esbelto, motores traseros, cola en T, cabina chica.
  crj: {
    id: "crj", noseLenFrac: 0.13, noseDroop: 0.16, pointed: true, oval: 1,
    cockpit: "small", wingRootChordFrac: 0.15, wingPosFrac: 0.1,
    wingLeSweepDeg: 24, wingTaper: 0.3, hstabSpanFrac: 0.4, hstabSweepDeg: 30,
    finSweepDeg: 42, dorsal: false, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.66, doorFracs: DOORS_RJ,
  },
  // ATR: ala alta recta, morro corto redondeado.
  atr: {
    id: "atr", noseLenFrac: 0.12, noseDroop: 0.14, pointed: false, oval: 1,
    cockpit: "rounded", wingRootChordFrac: 0.14, wingPosFrac: 0.13,
    wingLeSweepDeg: 2, wingTaper: 0.62, hstabSpanFrac: 0.4, hstabSweepDeg: 8,
    finSweepDeg: 30, dorsal: false, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.71, doorFracs: DOORS_RJ,
  },
  // 757: morro en punta (el "delfin"), ala fina.
  b757: {
    id: "b757", noseLenFrac: 0.15, noseDroop: 0.3, pointed: true, oval: 1,
    cockpit: "angular", wingRootChordFrac: 0.17, wingPosFrac: 0.16,
    wingLeSweepDeg: 25, wingTaper: 0.25, hstabSpanFrac: 0.36, hstabSweepDeg: 28,
    finSweepDeg: 38, dorsal: true, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.76, doorFracs: [0.09, 0.42, 0.68, 0.88],
  },
  // 767: morro redondeado, flecha mayor que los narrowbody.
  b767: {
    id: "b767", noseLenFrac: 0.14, noseDroop: 0.2, pointed: false, oval: 0.97,
    cockpit: "band", wingRootChordFrac: 0.18, wingPosFrac: 0.16,
    wingLeSweepDeg: 31, wingTaper: 0.26, hstabSpanFrac: 0.37, hstabSweepDeg: 32,
    finSweepDeg: 40, dorsal: false, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.76, doorFracs: DOORS_WB,
  },
  // 777: fuselaje grande ovalado, motores enormes, punta raked.
  b777: {
    id: "b777", noseLenFrac: 0.13, noseDroop: 0.2, pointed: false, oval: 0.95,
    cockpit: "band", wingRootChordFrac: 0.185, wingPosFrac: 0.17,
    wingLeSweepDeg: 31, wingTaper: 0.22, hstabSpanFrac: 0.37, hstabSweepDeg: 33,
    finSweepDeg: 40, dorsal: false, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.76, doorFracs: DOORS_WB,
  },
  // 787: morro lleno con cabina raked grande, ala muy flechada, raked tip.
  b787: {
    id: "b787", noseLenFrac: 0.14, noseDroop: 0.26, pointed: false, oval: 0.96,
    cockpit: "raked", wingRootChordFrac: 0.18, wingPosFrac: 0.165,
    wingLeSweepDeg: 32, wingTaper: 0.2, hstabSpanFrac: 0.36, hstabSweepDeg: 34,
    finSweepDeg: 40, dorsal: false, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.81, doorFracs: DOORS_WB,
  },
  // A330/A340: morro redondeado clasico Airbus, seccion ancha.
  a330fam: {
    id: "a330fam", noseLenFrac: 0.13, noseDroop: 0.18, pointed: false, oval: 0.96,
    cockpit: "band", wingRootChordFrac: 0.185, wingPosFrac: 0.165,
    wingLeSweepDeg: 30, wingTaper: 0.24, hstabSpanFrac: 0.37, hstabSweepDeg: 32,
    finSweepDeg: 40, dorsal: false, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.76, doorFracs: DOORS_WB,
  },
  // A350: cabina con mascara negra raked, ala curva (winglet blended alto).
  a350: {
    id: "a350", noseLenFrac: 0.13, noseDroop: 0.2, pointed: false, oval: 0.96,
    cockpit: "mask", wingRootChordFrac: 0.18, wingPosFrac: 0.165,
    wingLeSweepDeg: 31, wingTaper: 0.21, hstabSpanFrac: 0.36, hstabSweepDeg: 33,
    finSweepDeg: 40, dorsal: false, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.81, doorFracs: DOORS_WB,
  },
  // A380: dos pisos completos, morro bajo y redondo, 5 puertas por lado.
  a380: {
    id: "a380", noseLenFrac: 0.12, noseDroop: 0.22, pointed: false, oval: 0.94,
    cockpit: "band", wingRootChordFrac: 0.2, wingPosFrac: 0.17,
    wingLeSweepDeg: 33, wingTaper: 0.22, hstabSpanFrac: 0.38, hstabSweepDeg: 34,
    finSweepDeg: 40, dorsal: false, deckRows: 2, upperDeckHump: false,
    windowPitchM: 0.76, doorFracs: DOORS_A380,
  },
  // 747: joroba de piso superior al frente, flecha grande.
  b747: {
    id: "b747", noseLenFrac: 0.13, noseDroop: 0.2, pointed: false, oval: 0.95,
    cockpit: "band", wingRootChordFrac: 0.19, wingPosFrac: 0.17,
    wingLeSweepDeg: 37, wingTaper: 0.24, hstabSpanFrac: 0.37, hstabSweepDeg: 35,
    finSweepDeg: 42, dorsal: false, deckRows: 1, upperDeckHump: true,
    windowPitchM: 0.76, doorFracs: DOORS_WB,
  },
  // Defaults por familia para tipos sin perfil propio.
  genericWide: {
    id: "genericWide", noseLenFrac: 0.13, noseDroop: 0.2, pointed: false, oval: 0.96,
    cockpit: "band", wingRootChordFrac: 0.18, wingPosFrac: 0.16,
    wingLeSweepDeg: 30, wingTaper: 0.24, hstabSpanFrac: 0.37, hstabSweepDeg: 32,
    finSweepDeg: 40, dorsal: false, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.76, doorFracs: DOORS_WB,
  },
  genericNarrow: {
    id: "genericNarrow", noseLenFrac: 0.14, noseDroop: 0.24, pointed: false, oval: 1,
    cockpit: "rounded", wingRootChordFrac: 0.18, wingPosFrac: 0.155,
    wingLeSweepDeg: 25, wingTaper: 0.25, hstabSpanFrac: 0.37, hstabSweepDeg: 28,
    finSweepDeg: 38, dorsal: true, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.76, doorFracs: DOORS_NB,
  },
  genericRegional: {
    id: "genericRegional", noseLenFrac: 0.13, noseDroop: 0.18, pointed: false, oval: 1,
    cockpit: "rounded", wingRootChordFrac: 0.16, wingPosFrac: 0.13,
    wingLeSweepDeg: 23, wingTaper: 0.28, hstabSpanFrac: 0.38, hstabSweepDeg: 27,
    finSweepDeg: 37, dorsal: false, deckRows: 1, upperDeckHump: false,
    windowPitchM: 0.71, doorFracs: DOORS_RJ,
  },
};

const PROFILE_BY_TYPE: Record<string, string> = {
  B737: "b737", B738: "b737", B739: "b737", B37M: "b737", B38M: "b737", B39M: "b737",
  A318: "a320fam", A319: "a320fam", A320: "a320fam", A321: "a320fam", A20N: "a320fam", A21N: "a320fam",
  A221: "a220", A223: "a220", BCS1: "a220", BCS3: "a220",
  E170: "ejet", E175: "ejet", E190: "ejet", E195: "ejet", E290: "ejet", E295: "ejet", E75L: "ejet", E75S: "ejet",
  CRJ2: "crj", CRJ7: "crj", CRJ9: "crj", CRJX: "crj", B712: "crj", E145: "crj", E135: "crj",
  GLF5: "crj", GLF6: "crj", CL35: "crj", CL60: "crj", LJ45: "crj", C56X: "crj", C68A: "crj", E55P: "crj",
  AT76: "atr", AT72: "atr", AT46: "atr", AT45: "atr", AT75: "atr", DH8D: "atr", DH8C: "atr", PC12: "atr", C208: "atr", C172: "atr",
  B752: "b757", B753: "b757",
  B762: "b767", B763: "b767", B764: "b767",
  B772: "b777", B773: "b777", B77W: "b777", B77L: "b777",
  B788: "b787", B789: "b787", B78X: "b787",
  A332: "a330fam", A333: "a330fam", A338: "a330fam", A339: "a330fam", A346: "a330fam",
  A359: "a350", A35K: "a350",
  A388: "a380",
  B744: "b747", B748: "b747",
};

// Winglet por tipo: blended clasico (737NG, 767, A330), split-scimitar
// (737 MAX), sharklets (A320neo y A321ceo tardios), raked tip sin
// winglet vertical (787, 777-300ER/LR, 747-8), fence arriba/abajo
// (A320ceo, A380), sin nada (757 clasico, regionales chicos).
const WINGLET_BY_TYPE: Record<string, WingletStyle> = {
  B737: "blended", B738: "blended", B739: "blended", B37M: "scimitar", B38M: "scimitar", B39M: "scimitar",
  A318: "fence", A319: "fence", A320: "fence", A321: "sharklet", A20N: "sharklet", A21N: "sharklet",
  A221: "blended", A223: "blended", BCS1: "blended", BCS3: "blended",
  E170: "blended", E175: "blended", E190: "blended", E195: "blended", E290: "raked", E295: "raked", E75L: "blended", E75S: "blended",
  CRJ2: "blended", CRJ7: "blended", CRJ9: "blended", CRJX: "blended", B712: "none", E145: "blended", E135: "blended",
  AT76: "none", AT72: "none", AT46: "none", AT45: "none", AT75: "none", DH8D: "none", DH8C: "none", PC12: "none", C208: "none", C172: "none",
  B752: "none", B753: "blended",
  B762: "none", B763: "blended", B764: "raked",
  B772: "none", B773: "raked", B77W: "raked", B77L: "raked",
  B788: "raked", B789: "raked", B78X: "raked",
  A332: "blended", A333: "blended", A338: "blended", A339: "blended", A346: "blended",
  A359: "blended", A35K: "blended",
  A388: "fence",
  B744: "blended", B748: "raked",
};

const WINGLET_BY_FAMILY: Record<Family, WingletStyle> = {
  widebody: "blended",
  narrowbody: "blended",
  regional: "blended",
  turboprop: "none",
  generic: "blended",
};

// Radio de gondola de motor (m): el GE90 del 777-300ER es el mas grande
// en servicio; los narrowbody quedan muy por debajo. Es EL rasgo que
// separa visualmente a un B77W de un A330 o un 787 de un A320.
const NACELLE_RADIUS: Record<string, number> = {
  B77W: 1.68, B773: 1.68, B77L: 1.6, B772: 1.42,
  B788: 1.42, B789: 1.42, B78X: 1.42,
  A359: 1.4, A35K: 1.4, A338: 1.32, A339: 1.32, A388: 1.28, B748: 1.32, B744: 1.2,
  A346: 1.05, A332: 1.18, A333: 1.18,
  B762: 1.05, B763: 1.05, B764: 1.05, B752: 0.95, B753: 0.95,
  A321: 0.92, A21N: 0.95, A320: 0.82, A20N: 0.95, A319: 0.82, A318: 0.82,
  B737: 0.78, B738: 0.78, B739: 0.78, B37M: 0.82, B38M: 0.82, B39M: 0.82,
  BCS1: 0.72, BCS3: 0.72, A221: 0.72, A223: 0.72, B712: 0.65,
  E295: 0.72, E290: 0.72, E195: 0.62, E190: 0.62, E175: 0.6, E170: 0.58, E75L: 0.6, E75S: 0.6,
  CRJX: 0.55, CRJ9: 0.55, CRJ7: 0.52, CRJ2: 0.48, E145: 0.46, E135: 0.46,
  AT76: 0.45, AT72: 0.45, AT46: 0.42, AT45: 0.42, DH8D: 0.48, DH8C: 0.45,
};

export interface ModelParams {
  type: string | null;
  family: Family;
  length: number; // m
  span: number; // m
  tailHeight: number; // m
  fuselageRadius: number; // m
  engineCount: number;
  enginePosition: EnginePosition;
  engineRadius: number; // m, gondola (turbohelice: nucleo del motor)
  propellers: boolean;
  tTail: boolean;
  noseStyle: "round" | "pointed";
  highWing: boolean;
  cargo: boolean;
  // Distancia del suelo a la parte inferior del fuselaje (tren de aterrizaje)
  bellyClearance: number; // m
  // Altura del centro del fuselaje sobre el suelo cuando esta parado
  centerHeight: number; // m
  // Fase 8.1: perfil de forma y winglet del tipo.
  profile: FamilyProfile;
  winglet: WingletStyle;
}

// Radio de fuselaje por tipo (mitad del ancho real, redondeado).
const RADIUS_BY_TYPE: Record<string, number> = {
  A388: 3.6, B748: 3.3, B744: 3.3, A346: 2.8, B77W: 3.1, B773: 3.1, B772: 3.1, B77L: 3.1,
  A35K: 3.0, A359: 3.0, A339: 2.9, A338: 2.9, A333: 2.9, A332: 2.9, B78X: 2.9, B789: 2.9, B788: 2.9,
  B764: 2.5, B763: 2.5, B762: 2.5,
  A321: 2.0, A21N: 2.0, A320: 2.0, A20N: 2.0, A319: 2.0, A318: 2.0,
  B739: 1.9, B39M: 1.9, B738: 1.9, B38M: 1.9, B37M: 1.9, B737: 1.9, B753: 1.9, B752: 1.9,
  BCS3: 1.8, BCS1: 1.8, A223: 1.8, A221: 1.8, B712: 1.65,
  E295: 1.5, E290: 1.5, E195: 1.5, E190: 1.5, E175: 1.45, E75L: 1.45, E75S: 1.45, E170: 1.45,
  CRJX: 1.3, CRJ9: 1.3, CRJ7: 1.3, CRJ2: 1.3, E145: 1.15, E135: 1.15,
  AT76: 1.35, AT72: 1.35, AT46: 1.35, AT45: 1.35, DH8D: 1.35, DH8C: 1.35,
  GLF6: 1.25, GLF5: 1.15, CL60: 1.2, CL35: 1.1, C68A: 1.0, LJ45: 0.85, C56X: 0.9, E55P: 0.85,
  PC12: 0.85, C208: 0.85, C172: 0.65,
};

const REAR_ENGINE_TYPES = new Set([
  "CRJ2", "CRJ7", "CRJ9", "CRJX", "B712", "E145", "E135",
  "GLF5", "GLF6", "CL35", "CL60", "LJ45", "C56X", "C68A", "E55P",
]);
const TURBOPROP_TYPES = new Set(["AT76", "AT72", "AT46", "AT45", "AT75", "DH8D", "DH8C", "PC12", "C208", "C172"]);
const POINTED_NOSE_TYPES = new Set(["B752", "B753", "B762", "B763", "B764"]);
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

export function profileForType(
  type: string | null | undefined,
  family: Family
): FamilyProfile {
  const t = (type ?? "").toUpperCase();
  const id = PROFILE_BY_TYPE[t];
  if (id && PROFILES[id]) return PROFILES[id];
  if (family === "widebody") return PROFILES.genericWide;
  if (family === "narrowbody") return PROFILES.genericNarrow;
  if (family === "turboprop") return PROFILES.atr;
  return PROFILES.genericRegional;
}

// Acabado de superficie del fuselaje segun el color superior de la
// livery: pinturas claras, semi-mate satinado; oscuras (SWA, Virgin),
// un poco mas rugosas. Funcion pura, la usa el material 3D.
export function surfaceFinish(fuselageTopHex: string): { metalness: number; roughness: number } {
  const n = parseInt((fuselageTopHex ?? "").replace("#", ""), 16);
  if (Number.isNaN(n)) return { metalness: 0.15, roughness: 0.4 };
  const r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return { metalness: 0.15, roughness: lum > 0.6 ? 0.35 : 0.45 };
}

// Resuelve los parametros completos de modelo para un avion concreto.
// callsignPrefix: prefijo ICAO de 3 letras del callsign (para cargo).
// Fase 35: cache de identidad acotada. Es una funcion pura de
// (tipo, categoria, prefijo) y el loop de render la llama por avion y
// por frame (mas puentes, sets de servicio y el anillo): sin cache
// cada llamada asignaba un ModelParams nuevo. Nadie muta el resultado
// (los consumidores solo leen campos), asi que compartir la instancia
// es seguro. Al superar el tope se vacia entera.
const PARAMS_CACHE_MAX = 512;
const paramsCache = new Map<string, ModelParams>();

export function modelParams(
  type: string | null | undefined,
  category: string | null | undefined,
  callsignPrefix: string | null | undefined
): ModelParams {
  const key = `${type ?? ""}|${category ?? ""}|${callsignPrefix ?? ""}`;
  const hit = paramsCache.get(key);
  if (hit) return hit;
  const out = modelParamsUncached(type, category, callsignPrefix);
  if (paramsCache.size >= PARAMS_CACHE_MAX) paramsCache.clear();
  paramsCache.set(key, out);
  return out;
}

function modelParamsUncached(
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
  const profile = profileForType(t, family);
  const fallbackNacelle = propellers ? radius * 0.34 : radius * 0.42;
  return {
    type: t,
    family,
    length: size.length,
    span: size.span,
    tailHeight: size.tailHeight,
    fuselageRadius: radius,
    engineCount,
    enginePosition: rear ? "rear" : "wing",
    engineRadius: (t && NACELLE_RADIUS[t]) || fallbackNacelle,
    propellers,
    tTail: rear,
    noseStyle: profile.pointed || (t && POINTED_NOSE_TYPES.has(t)) ? "pointed" : "round",
    highWing: propellers,
    cargo: !!callsignPrefix && CARGO_PREFIXES.has(callsignPrefix.toUpperCase()),
    bellyClearance: defaults.belly,
    centerHeight: defaults.belly + radius,
    profile,
    winglet: (t && WINGLET_BY_TYPE[t]) || WINGLET_BY_FAMILY[family],
  };
}

// Riqueza de geometria por LOD (Fase 10): cantidad de segmentos de las
// primitivas curvas del constructor. FULL sube el fuselaje a 44
// segmentos radiales y ~19 estaciones de largo (silueta suave, sin el
// facetado de la Fase 8.1); SIMPLE conserva los valores historicos de
// la Fase 5. El constructor (aircraftModel.ts) lee SOLO de aca, asi el
// test puede garantizar FULL > SIMPLE sin construir geometrias.
export const GEOMETRY_SEGMENTS = {
  full: { fuselageRadial: 44, engineRadial: 28, intakeRadial: 28, propRadial: 32 },
  simple: { fuselageRadial: 20, engineRadial: 12, intakeRadial: 12, propRadial: 20 },
} as const;

// Clave de cache de geometrias: dos aviones con la misma clave comparten
// la misma geometria construida (solo cambian materiales por livery).
// El LOD va en la clave: FULL y SIMPLE del mismo tipo coexisten.
export function geometryKey(p: ModelParams, lod: "full" | "simple" = "simple"): string {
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
    p.profile.id,
    p.winglet,
    p.engineRadius.toFixed(2),
    lod,
  ].join("|");
}
