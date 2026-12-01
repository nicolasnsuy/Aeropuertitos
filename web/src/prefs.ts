// Preferencias chicas de UI (Fase 6). Hoy: menu lateral oculto o visible,
// persistido en localStorage (clave aeropuertitos-menu, "1" = oculto).
// Mismo patron defensivo que el resto de la app: si el storage falla o no
// existe, se usa el default y nada se rompe.
import type { StorageLike } from "./quality";

export const MENU_KEY = "aeropuertitos-menu";

function defaultStorage(): StorageLike | null {
  try {
    return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadMenuHidden(storage: StorageLike | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(MENU_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveMenuHidden(
  hidden: boolean,
  storage: StorageLike | null = defaultStorage()
): void {
  try {
    storage?.setItem(MENU_KEY, hidden ? "1" : "0");
  } catch {
    // sin persistencia no pasa nada
  }
}

// Transicion pura del toggle (testeable sin DOM).
export function toggleMenuHidden(hidden: boolean): boolean {
  return !hidden;
}

// ---------- Defaults moviles (Fase 7) ----------
// En el celular el panel fijo de escritorio se comia casi toda la
// pantalla. Regla: si hay una preferencia guardada, manda ella (en
// cualquier dispositivo). Si NUNCA se guardo nada y la pantalla es
// chica con puntero tactil (coarse), el menu arranca oculto y el mapa
// queda libre; en escritorio sin preferencia arranca visible, como
// siempre. La preferencia solo se escribe cuando el usuario toca el
// toggle: el default movil no debe "contaminar" el escritorio ni al
// reves (App.tsx salta la primera escritura del efecto de guardado).

export const MOBILE_BREAKPOINT_PX = 760;

// Valor guardado crudo: true/false si el usuario ya eligio alguna vez,
// null si nunca se guardo la preferencia.
export function loadMenuHiddenSaved(
  storage: StorageLike | null = defaultStorage()
): boolean | null {
  try {
    const v = storage?.getItem(MENU_KEY);
    if (v === "1") return true;
    if (v === "0") return false;
  } catch {
    // storage bloqueado: se trata como "nunca elegido"
  }
  return null;
}

export function isSmallCoarseViewport(widthPx: number, coarsePointer: boolean): boolean {
  return coarsePointer && widthPx > 0 && widthPx <= MOBILE_BREAKPOINT_PX;
}

export function resolveInitialMenuHidden(
  saved: boolean | null,
  widthPx: number,
  coarsePointer: boolean
): boolean {
  if (saved !== null) return saved;
  return isSmallCoarseViewport(widthPx, coarsePointer);
}
