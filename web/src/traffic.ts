// Separacion minima entre aviones en tierra (Fase 19, items 3c y
// 4): dos aviones renderizados no pueden superponerse, y en una
// cola de despegue la fila salia nariz-con-cola porque el ADS-B
// reporta posiciones del avion real pero el modelo se DIBUJA mas
// grande (factor 1,35/1,7): el hueco fisico se lo come la escala.
//
// Regla (sobre las posiciones YA muestreadas, en la capa de tracks,
// antes de que los motores dibujen): para un par de aviones en
// tierra en regimen de rodaje (velocidad <= MAX_SPEED_MS), con
// rumbos parecidos y desplazamiento lateral chico (misma calle), el
// de atras se retiene sobre su propio rumbo hasta que la distancia
// entre la cola del de adelante y su morro, con los largos YA
// ESCALADOS por el factor vigente, no baje de GAP_M.
//
// Exentos: estacionados en stand (el espaciamiento entre puertas es
// verdad geometrica), aviones en pushback (departure.ts: su camino
// es corto y hacia una taxilane que se supone libre) y todo lo que
// vuela. La retencion solo mueve al seguidor HACIA ATRAS sobre su
// rumbo: nunca lo adelanta ni lo corre de lado, asi compone con la
// guardia monotonica de la Fase 15 (retener es frenar, no
// retroceder por correccion: la posicion retenida queda quieta
// hasta que el de adelante avanza y la retencion se suelta sola).
//
// Determinista: pares en el orden del array de entrada y pasadas
// hasta que nada cambia (tope PASSES), sin asignaciones (muta los
// items en el lugar: x/y son las posiciones renderizadas).

import { headingDirInto, type DirPair } from "./parkedAnchor";
import { motionAngleDelta } from "./motion";

export const SEPARATION = {
  // Hueco libre minimo entre cola del lider y morro del seguidor,
  // con los largos dibujados (escalados).
  GAP_M: 10,
  // Regimen de rodaje/cola: por encima de esto no se retiene a
  // nadie (carrera de despegue y rodaje rapido quedan fuera).
  MAX_SPEED_MS: 20,
  // Desplazamiento lateral maximo para considerarlos en la misma
  // calle (las centerlines paralelas reales distan >= 15 m).
  LATERAL_M: 7,
  // Los rumbos tienen que ser parecidos: no es una cola si cruzan.
  HEADING_TOL_DEG: 45,
  // Una retencion mayor que esto ya no es una cola: son dos
  // trayectorias que se alinearon por casualidad.
  MAX_CLAMP_M: 120,
  PASSES: 3,
} as const;

export interface SeparationItem {
  x: number;
  y: number;
  headingDeg: number | null;
  speedMs: number;
  ground: boolean;
  parked: boolean;
  pushback: boolean;
  lengthM: number;
}

function eligible(it: SeparationItem): boolean {
  return (
    it.ground &&
    !it.parked &&
    !it.pushback &&
    it.headingDeg != null &&
    Number.isFinite(it.headingDeg) &&
    it.speedMs <= SEPARATION.MAX_SPEED_MS &&
    it.lengthM > 0
  );
}

// Fase 35: direccion del avion "a" en un scratch de modulo (la
// pasada corre por frame sobre todos los pares: la tupla por avion y
// pasada era asignacion pura). Se copia a locales antes del doble
// loop, asi el scratch nunca se pisa en uso.
const dirScratch: DirPair = { x: 0, y: 0 };

// Retiene a los seguidores. Devuelve cuantas retenciones aplico
// (para tests y diagnostico).
export function enforceGroundSeparation(
  items: SeparationItem[],
  sizeF: number
): number {
  let applied = 0;
  const n = items.length;
  if (n < 2 || !(sizeF > 0)) return 0;
  for (let pass = 0; pass < SEPARATION.PASSES; pass++) {
    let changed = false;
    for (let i = 0; i < n; i++) {
      const a = items[i];
      if (!eligible(a)) continue;
      headingDirInto(a.headingDeg!, dirScratch);
      const dax = dirScratch.x;
      const day = dirScratch.y;
      for (let j = 0; j < n; j++) {
        if (j === i) continue;
        const b = items[j];
        if (!eligible(b)) continue;
        if (
          Math.abs(motionAngleDelta(a.headingDeg!, b.headingDeg!)) >
          SEPARATION.HEADING_TOL_DEG
        ) {
          continue;
        }
        // b en el marco de a: along > 0 es adelante de a.
        const rx = b.x - a.x;
        const ry = b.y - a.y;
        const along = rx * dax + ry * day;
        if (along <= 0) continue; // b no esta adelante de a
        const lateral = Math.abs(rx * day - ry * dax);
        if (lateral > SEPARATION.LATERAL_M) continue;
        const need =
          ((a.lengthM + b.lengthM) / 2) * sizeF + SEPARATION.GAP_M;
        if (along >= need) continue;
        const deficit = need - along;
        if (deficit > SEPARATION.MAX_CLAMP_M) continue;
        // a es el seguidor: se retiene sobre SU rumbo.
        a.x -= dax * deficit;
        a.y -= day * deficit;
        applied++;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return applied;
}
