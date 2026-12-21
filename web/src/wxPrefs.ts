// Fase 38: toggles de las capas de clima (SIGMET y PIREP),
// persistidos en localStorage con el mismo patron defensivo de
// prefs.ts: claves aeropuertitos-capa-*, "1" = capa visible. Sin
// preferencia guardada, ambas capas arrancan visibles para que el
// pack se descubra; el usuario las apaga y queda guardado.
import type { StorageLike } from "./quality";
import type { WxLayers } from "./wx";

export const WX_SIGMET_KEY = "aeropuertitos-capa-sigmet";
export const WX_PIREP_KEY = "aeropuertitos-capa-pirep";
// Fase 43: toggle del radar NEXRAD. Al reves que SIGMET/PIREP,
// arranca APAGADO: es un overlay que cambia el aspecto del mapa y
// solo se ve si el usuario lo enciende.
export const WX_RADAR_KEY = "aeropuertitos-capa-radar";

function defaultStorage(): StorageLike | null {
  try {
    return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
  } catch {
    return null;
  }
}

function loadOne(key: string, storage: StorageLike | null): boolean {
  try {
    const v = storage?.getItem(key);
    if (v === "1") return true;
    if (v === "0") return false;
  } catch {
    // storage bloqueado: default visible
  }
  return true;
}

export function loadWxLayers(storage: StorageLike | null = defaultStorage()): WxLayers {
  return {
    sigmet: loadOne(WX_SIGMET_KEY, storage),
    pirep: loadOne(WX_PIREP_KEY, storage),
  };
}

export function saveWxLayers(layers: WxLayers, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(WX_SIGMET_KEY, layers.sigmet ? "1" : "0");
    storage?.setItem(WX_PIREP_KEY, layers.pirep ? "1" : "0");
  } catch {
    // sin persistencia no pasa nada
  }
}

export function loadRadarLayer(storage: StorageLike | null = defaultStorage()): boolean {
  try {
    return storage?.getItem(WX_RADAR_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveRadarLayer(on: boolean, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(WX_RADAR_KEY, on ? "1" : "0");
  } catch {
    // sin persistencia no pasa nada
  }
}
