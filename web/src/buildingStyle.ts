// Estilo de edificios WebGL (Fase 12.1, R3/R4): la logica PURA detras
// de la mejora de los edificios extruidos. Nico reporto que en la
// vista inclinada los edificios se veian "muy mal logrados" (cajas
// planas sin fachada) y peores que en la cenital 2D. Aca viven:
//  - la eleccion de TIPO DE FACHADA por edificio (la geometria OSM no
//    trae tags mas alla de kind/ref/nombre: se decide por kind,
//    superficie de huella y cercania a los stands),
//  - el saneamiento de ALTURAS por huella (una terminal de huella
//    enorme no puede medir 60 m; una torre de huella chica, si),
//  - el plan de DETALLE DE TECHO (unidades de techo y parapeto) con
//    topes duros: todo sale fusionado en UNA malla por placa, sin
//    materiales ni draw calls por edificio.
// Sin three, sin canvas: testeable en node y puntuable por el harness.
import type { PrecompBuilding } from "./buildings";
import { hash01 } from "./groundDetail";

export type FacadeKind = "terminal" | "hangar" | "office" | "lowrise";
export const FACADE_KINDS: FacadeKind[] = ["terminal", "hangar", "office", "lowrise"];

// Superficie de la huella (m2) por el poligono del feature.
export function buildingAreaM2(b: PrecompBuilding): number {
  const path = b.feature.path;
  let area = 0;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    area += (path[j][0] + path[i][0]) * (path[j][1] - path[i][1]);
  }
  return Math.abs(area / 2);
}

// Distancia (m) del centroide del edificio al stand mas cercano; el
// renderer la calcula al construir la placa (stands de la geometria o
// del vivo). null si la placa no tiene stands.
export function facadeKindFor(b: PrecompBuilding, nearestStandM: number | null): FacadeKind {
  if (b.feature.kind === "terminal") return "terminal";
  if (b.feature.kind === "hangar") return "hangar";
  const area = buildingAreaM2(b);
  // Edificio grande pegado a las puertas: en IAD/DCA son los satelites
  // y conectores (muro cortina de vidrio), aunque OSM los deje como
  // "building" generico.
  if (area >= 2000 && nearestStandM !== null && nearestStandM <= 130) return "terminal";
  // Huella muy grande lejos de las puertas: naves y depositos de chapa.
  if (area >= 3500) return "hangar";
  // Edificio alto: oficinas (grilla de ventanas sobre hormigon).
  if (b.heightM >= 17) return "office";
  return "lowrise";
}

// ---------- Alturas saneadas por huella ----------
// Los datos OSM de IAD/DCA traen height en todos los edificios, pero
// hay valores que rompen la proporcion (la terminal principal con
// 60 m seria una torre). Regla: la altura permitida baja con la
// huella; las huellas chicas (torre de control, garajes, oficinas
// puntuales) pueden ser altas. El fallback por kind de buildings.ts
// (sin dato OSM) ya es sobrio y queda por debajo de estos topes.
export function maxHeightForFootprintM(areaM2: number): number {
  if (areaM2 < 500) return 65;
  if (areaM2 < 2500) return 30;
  if (areaM2 < 8000) return 22;
  return 16;
}

export function effectiveHeightM(b: PrecompBuilding, kind?: FacadeKind): number {
  const cap = maxHeightForFootprintM(buildingAreaM2(b));
  const h = Math.min(Math.max(3, b.heightM), cap);
  // Fase 18: piso de altura para la clase terminal. El diagnostico
  // sobre la geometria real mostro que la terminal principal de IAD
  // trae height OSM de 6,4 m sobre 45.081 m2 (y los satelites C&D,
  // 9,6 m): con ese sliver de pared y el techo casi del color de la
  // plataforma, el edificio se leia como un contorno plano. El piso
  // es de CLASE (no de kind OSM): todo lo que la fachada trata como
  // terminal se levanta al menos a esto, sin pasar nunca el tope por
  // huella (el tope minimo de la escalera es 16, asi que el piso de
  // 12 siempre entra).
  if (kind === "terminal") return Math.max(h, TERMINAL_MIN_HEIGHT_M);
  return h;
}

export const TERMINAL_MIN_HEIGHT_M = 12;

// ---------- Masa en dos niveles (Fase 18) ----------
// Las terminales grandes dejan de ser una sola extrusion plana: un
// bloque central elevado (la espina) corre sobre el techo, insetado
// hacia el centroide. Es el gesto de las terminales reales (el lomo
// de la de Dulles, los clerestorios de los satelites) y le da al
// volumen un segundo plano que el angulo rasante puede leer. La
// espina se fusiona en la MISMA malla del sector (sin draw calls
// nuevos): sus tapas caen en el material de techo y sus paredes en
// el de fachada, como el resto del edificio.
export const SPINE_MIN_AREA_M2 = 9000;
export const SPINE_INSET_FRAC = 0.3;
export const SPINE_EXTRA_FRAC = 0.45;
export const SPINE_MIN_AREA_FRAC = 0.18;

export interface TerminalSpine {
  path: [number, number][];
  extraM: number;
}

// Espina de un edificio: null si no es clase terminal, si la huella
// no alcanza el minimo o si el poligono insetado no queda entero
// dentro de la huella (huellas muy concavas: sin espina, no se
// inventa geometria flotando fuera del techo).
export function terminalSpineFor(
  b: PrecompBuilding,
  kind: FacadeKind,
  baseHeightM: number
): TerminalSpine | null {
  if (kind !== "terminal") return null;
  const area = buildingAreaM2(b);
  if (area < SPINE_MIN_AREA_M2) return null;
  const f = 1 - SPINE_INSET_FRAC;
  const path: [number, number][] = b.feature.path.map(([x, y]) => [
    b.cx + (x - b.cx) * f,
    b.cy + (y - b.cy) * f,
  ]);
  let spineArea = 0;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    spineArea += (path[j][0] + path[i][0]) * (path[j][1] - path[i][1]);
  }
  if (Math.abs(spineArea / 2) < area * SPINE_MIN_AREA_FRAC) return null;
  for (const [x, y] of path) {
    if (!pointInPoly(x, y, b.feature.path)) return null;
  }
  return { path, extraM: Math.max(2, baseHeightM * SPINE_EXTRA_FRAC) };
}

// ---------- Detalle de techo (R4) ----------
// Unidades de techo (HVAC, casetas de ascensor) solo en techos
// grandes, y parapeto (borde perimetral bajo) en edificios medianos y
// grandes. Topes duros GLOBALES por placa, con prioridad por
// superficie: la malla fusionada no crece sin limite en DCA (3.119
// edificios, la mayoria casas chicas que no reciben nada).
export const ROOF_UNITS_MIN_AREA_M2 = 2000;
export const ROOF_RIM_MIN_AREA_M2 = 800;
export const ROOF_UNITS_CAP = 800;
export const ROOF_RIMS_CAP = 140;
export const ROOF_UNIT_MAX_PER_BUILDING = 3;

export interface RoofUnit {
  x: number;
  y: number;
  w: number;
  d: number;
  h: number;
}

export function pointInPoly(x: number, y: number, path: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const [xi, yi] = path[i];
    const [xj, yj] = path[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

// Unidades candidatas de UN edificio (deterministas por su clave de
// centroide): posiciones dentro del bbox encogido y verificadas
// contra el poligono (en huellas en L o en U, una unidad fuera del
// techo se veria flotando). El tope global lo aplica roofFittingsPlan.
export function roofUnitsFor(b: PrecompBuilding): RoofUnit[] {
  const area = buildingAreaM2(b);
  if (area < ROOF_UNITS_MIN_AREA_M2) return [];
  const count = Math.min(ROOF_UNIT_MAX_PER_BUILDING, 1 + Math.floor(area / 6000));
  const out: RoofUnit[] = [];
  const w = b.maxX - b.minX;
  const d = b.maxY - b.minY;
  for (let i = 0; i < count; i++) {
    // Hasta 4 posiciones candidatas por unidad: en huellas concavas
    // o angostas la primera suele caer fuera del poligono.
    let placed: RoofUnit | null = null;
    for (let attempt = 0; attempt < 4 && !placed; attempt++) {
      const fx = 0.22 + hash01(b.cx, b.cy, 300 + i * 10 + attempt) * 0.56;
      const fy = 0.22 + hash01(b.cx, b.cy, 400 + i * 10 + attempt) * 0.56;
      const x = b.minX + fx * w;
      const y = b.minY + fy * d;
      if (!pointInPoly(x, y, b.feature.path)) continue;
      placed = {
        x, y,
        w: 3 + hash01(b.cx, b.cy, 500 + i) * 5,
        d: 2.5 + hash01(b.cx, b.cy, 600 + i) * 4,
        h: 1.1 + hash01(b.cx, b.cy, 700 + i) * 1.1,
      };
    }
    if (placed) out.push(placed);
  }
  return out;
}

export interface RoofFittingsPlan {
  largeRoofs: number; // techos >= ROOF_UNITS_MIN_AREA_M2
  withUnits: number; // techos grandes que reciben al menos una unidad
  withRims: number; // edificios que reciben parapeto
  totalUnits: number;
  unitsByBuilding: Map<PrecompBuilding, RoofUnit[]>;
  rimBuildings: Set<PrecompBuilding>;
}

// Plan completo de una placa: prioridad por superficie descendente
// hasta agotar los topes. Determinista: misma geometria, mismo plan.
export function roofFittingsPlan(buildings: PrecompBuilding[]): RoofFittingsPlan {
  const byArea = [...buildings].sort((a, b2) => buildingAreaM2(b2) - buildingAreaM2(a));
  const unitsByBuilding = new Map<PrecompBuilding, RoofUnit[]>();
  const rimBuildings = new Set<PrecompBuilding>();
  let totalUnits = 0;
  let largeRoofs = 0;
  let withUnits = 0;
  for (const b of byArea) {
    const area = buildingAreaM2(b);
    if (area >= ROOF_UNITS_MIN_AREA_M2) {
      largeRoofs++;
      if (totalUnits < ROOF_UNITS_CAP) {
        const units = roofUnitsFor(b).slice(0, ROOF_UNITS_CAP - totalUnits);
        if (units.length) {
          unitsByBuilding.set(b, units);
          totalUnits += units.length;
          withUnits++;
        }
      }
    }
    if (area >= ROOF_RIM_MIN_AREA_M2 && rimBuildings.size < ROOF_RIMS_CAP) {
      rimBuildings.add(b);
    }
  }
  return { largeRoofs, withUnits, withRims: rimBuildings.size, totalUnits, unitsByBuilding, rimBuildings };
}
