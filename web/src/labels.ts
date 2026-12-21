// Etiquetas de aviones sobre la vista 3D (Fase 22): cada una prueba cuatro
// lugares y la que no entra sin pisar a otra no se dibuja.
export interface LabelJob {
  id: string;
  text: string;
  italic: boolean;
  // Punto del avion en pantalla, semitamano dibujado y ancho del texto (px).
  x: number;
  y: number;
  gap: number;
  w: number;
  // Mayor gana el lugar.
  priority: number;
}
export interface PlacedLabel { job: LabelJob; left: number; top: number }

export const LABEL_H = 16;
const PAD = 2;

export function placeLabels(jobs: LabelJob[], W: number, H: number): PlacedLabel[] {
  return placeLabelsInto(jobs, W, H, []);
}

// Fase 35: la misma colocacion reutilizando el array de salida y sus
// objetos (el overlay de etiquetas corre por frame: la copia ordenada,
// las tuplas de lugares y los PlacedLabel nuevos por frame eran
// asignacion constante). El array `sorted` scratch es de modulo: la
// funcion no es reentrante (un solo hilo, sin recursion). El
// resultado devuelto es `out` con length ajustado; los objetos mas
// alla del length quedan fuera de juego y se reusan en la proxima
// llamada. La logica y el orden de desempate no cambian.
const sortedScratch: LabelJob[] = [];

export function placeLabelsInto(
  jobs: readonly LabelJob[],
  W: number,
  H: number,
  out: PlacedLabel[]
): PlacedLabel[] {
  const sorted = sortedScratch;
  sorted.length = 0;
  for (const j of jobs) sorted.push(j);
  // Empate por id: el orden no baila de un cuadro al otro.
  sorted.sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : 1));
  let n = 0;
  for (const job of sorted) {
    // Los cuatro lugares candidatos, en el orden de siempre.
    let placedL = 0;
    let placedT = 0;
    let found = false;
    for (let s = 0; s < 4 && !found; s++) {
      const l =
        s === 0 ? job.x + job.gap :
        s === 1 ? job.x - job.gap - job.w :
        job.x - job.w / 2;
      const t =
        s === 0 || s === 1 ? job.y - LABEL_H / 2 :
        s === 2 ? job.y - job.gap - LABEL_H :
        job.y + job.gap;
      if (l < 0 || t < 0 || l + job.w > W || t + LABEL_H > H) continue;
      let clash = false;
      for (let i = 0; i < n; i++) {
        const o = out[i];
        if (
          !(l + job.w + PAD <= o.left || o.left + o.job.w + PAD <= l ||
            t + LABEL_H + PAD <= o.top || o.top + LABEL_H + PAD <= t)
        ) {
          clash = true;
          break;
        }
      }
      if (clash) continue;
      placedL = l;
      placedT = t;
      found = true;
    }
    if (!found) continue;
    let slot = out[n];
    if (!slot) {
      slot = { job, left: 0, top: 0 };
      out[n] = slot;
    }
    slot.job = job;
    slot.left = placedL;
    slot.top = placedT;
    n++;
  }
  out.length = n;
  return out;
}
