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
