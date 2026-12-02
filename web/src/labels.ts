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
  const out: PlacedLabel[] = [];
  // Empate por id: el orden no baila de un cuadro al otro.
  const sorted = [...jobs].sort((a, b) => b.priority - a.priority || (a.id < b.id ? -1 : 1));
  for (const job of sorted) {
    const spots: [number, number][] = [
      [job.x + job.gap, job.y - LABEL_H / 2],
      [job.x - job.gap - job.w, job.y - LABEL_H / 2],
      [job.x - job.w / 2, job.y - job.gap - LABEL_H],
      [job.x - job.w / 2, job.y + job.gap],
    ];
    const spot = spots.find(([l, t]) =>
      l >= 0 && t >= 0 && l + job.w <= W && t + LABEL_H <= H &&
      out.every((o) =>
        l + job.w + PAD <= o.left || o.left + o.job.w + PAD <= l ||
        t + LABEL_H + PAD <= o.top || o.top + LABEL_H + PAD <= t));
    if (spot) out.push({ job, left: spot[0], top: spot[1] });
  }
  return out;
}
