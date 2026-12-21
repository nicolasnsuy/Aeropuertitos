// Niveles de detalle (LOD) de los modelos 3D (Fase 8.1): logica pura.
//
//  - FULL: geometria por perfil de familia (morro, planta alar, winglets
//    por tipo, doble piso A380, joroba 747) y texturas 2048/1024.
//  - SIMPLE: la geometria generica de la Fase 5 y texturas 1024/512.
//
// Un avion pasa a FULL cuando su largo proyectado en pantalla supera
// FULL_ENTER_PX y vuelve a SIMPLE recien por debajo de FULL_EXIT_PX:
// la banda de histéresis evita el parpadeo de modelos al borde del
// umbral cuando el usuario hace zoom de a poco. El avion seleccionado
// es siempre FULL. Ademas hay un tope por escalon de calidad de cuantos
// FULL simultaneos se permiten (los mas grandes primero; el
// seleccionado nunca se degrada por tope).

export type Lod = "full" | "simple";

export const FULL_ENTER_PX = 26;
export const FULL_EXIT_PX = 18;

export interface LodItem {
  hex: string;
  // Largo proyectado del fuselaje en px de pantalla.
  px: number;
  selected: boolean;
  current: Lod;
}

// Fase 28: de muy lejos (vista de campo) cada avion SIMPLE se dibuja
// como UNA malla con colores por vertice: un draw por pasada en vez de
// uno por material. Entra por debajo de FAR_ENTER_PX y sale recien por
// encima de FAR_EXIT_PX (misma idea de histeresis). El seleccionado
// nunca va lejano.
export const FAR_ENTER_PX = 10;
export const FAR_EXIT_PX = 14;

export function wantFar(px: number, current: boolean, selected: boolean): boolean {
  if (selected) return false;
  return current ? px < FAR_EXIT_PX : px < FAR_ENTER_PX;
}

// Deseo de LOD de UN avion sin considerar el tope global.
export function desiredLod(item: LodItem): Lod {
  if (item.selected) return "full";
  if (item.current === "full") return item.px >= FULL_EXIT_PX ? "full" : "simple";
  return item.px >= FULL_ENTER_PX ? "full" : "simple";
}

// Resuelve el LOD de toda la flota visible: deseo individual + tope.
// cap <= 0 significa "nadie en FULL" (escalon Baja), salvo el
// seleccionado, que es siempre FULL si el renderer lo soporta; en Baja
// el renderer pasa cap negativo para forzar SIMPLE incluso a el (ver
// resolveLods con cap = -1: ni el seleccionado).
export function resolveLods(items: LodItem[], cap: number): Map<string, Lod> {
  return resolveLodsInto(items, cap, new Map<string, Lod>());
}

// Fase 35: la misma resolucion escribiendo en un Map reutilizable
// (el renderer la corre por frame sobre toda la flota: el Map nuevo y
// el array de candidatos por llamada eran asignacion por frame). El
// array de candidatos tambien es scratch de modulo; la funcion no es
// reentrante. El contenido resultante es identico.
const wantFullScratch: LodItem[] = [];

export function resolveLodsInto(
  items: readonly LodItem[],
  cap: number,
  out: Map<string, Lod>
): Map<string, Lod> {
  out.clear();
  if (cap < 0) {
    for (const it of items) out.set(it.hex, "simple");
    return out;
  }
  const wantFull = wantFullScratch;
  wantFull.length = 0;
  for (const it of items) {
    if (desiredLod(it) === "full") wantFull.push(it);
    else out.set(it.hex, "simple");
  }
  // Los mas grandes primero; el seleccionado tiene prioridad absoluta.
  wantFull.sort((a, b) => {
    if (a.selected !== b.selected) return a.selected ? -1 : 1;
    return b.px - a.px;
  });
  wantFull.forEach((it, i) => {
    out.set(it.hex, i < cap || it.selected ? "full" : "simple");
  });
  return out;
}
