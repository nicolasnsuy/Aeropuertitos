// Fase 17: salud del servidor (GET /api/health) para el panel de
// rendimiento. Formato puro y testeable de la linea "Servidor" del
// detalle de rendimiento y del overlay ?perf=1. Si no hay dato (el
// fetch fallo o aun no llego), devuelve null y la linea se esconde.

export interface ServerHealth {
  ok: boolean;
  uptimeSec: number;
  rssMB: number;
  heapUsedMB: number;
  heapTotalMB: number;
}

export function formatServerHealth(h: ServerHealth | null | undefined): string | null {
  if (!h || !h.ok) return null;
  return `RSS ${h.rssMB} MB (heap ${h.heapUsedMB} MB)`;
}
