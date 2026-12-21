// Fase 37: hook de idioma para React. El estado vive en i18n.ts
// (modulo puro, testeable sin DOM); esto solo lo conecta con
// useSyncExternalStore para que cambiar el idioma re-renderice sin
// recargar la pagina.
import { useSyncExternalStore } from "react";
import { getLang, subscribeLang, type Lang } from "./i18n";

export function useLang(): Lang {
  return useSyncExternalStore(subscribeLang, getLang, getLang);
}
