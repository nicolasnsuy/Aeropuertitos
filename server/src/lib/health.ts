// Fase 17: salud del servidor para el panel de rendimiento.
// Modulo puro y testeable: la instantanea de memoria del proceso
// (RSS y heap de Node) se expone en GET /api/health y se muestra en
// el detalle de rendimiento del cliente, para que el consumo del
// container se vea desde la propia app y no solo en Coolify.

export interface HealthSnapshot {
  ok: true;
  uptimeSec: number;
  rssMB: number;
  heapUsedMB: number;
  heapTotalMB: number;
}

const MB = 1024 * 1024;

export function healthSnapshot(): HealthSnapshot {
  const mem = process.memoryUsage();
  return {
    ok: true,
    uptimeSec: Math.round(process.uptime()),
    rssMB: Math.round(mem.rss / MB),
    heapUsedMB: Math.round(mem.heapUsed / MB),
    heapTotalMB: Math.round(mem.heapTotal / MB),
  };
}
