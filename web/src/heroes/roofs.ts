// Azoteas de la vista de tinta (Fase 21): parapeto, equipos, lucernarios,
// paneles solares y casillas de escalera, por reglas y sin azar entre cargas.
import { hash01 } from "../groundDetail";
import type { FacadeKind } from "../buildingStyle";
import { C, ccw, frameOf, HeroKit, inside, signedArea, type P2 } from "./kit";

const RIM_MIN_M2 = 150;
const UNITS_MIN_M2 = 400;

export function inkRoof(k: HeroKit, path: P2[], top: number, kind: FacadeKind | "concourse") {
  const ring = ccw(path);
  const area = Math.abs(signedArea(ring));
  if (area < RIM_MIN_M2) return;
  if (kind !== "concourse") k.rim(ring, top, 0.7);
  if (area < UNITS_MIN_M2) return;
  const { f, len, wid } = frameOf(ring);
  const seed = Math.round(f.o[0] * 7 + f.o[1] * 13);
  const rnd = (n: number) => hash01(seed, n * 17 + 3, 21);
  const taken: { s: number; t: number; a: number; b: number }[] = [];
  // Reserva un rectangulo dentro del techo y lejos de los ya puestos.
  const place = (s: number, t: number, a: number, b: number): boolean => {
    for (const [ds, dt] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      if (!inside(...f.at(s + ds * (a / 2 + 1.5), t + dt * (b / 2 + 1.5)), ring)) return false;
    }
    if (taken.some((q) => Math.abs(q.s - s) < (q.a + a) / 2 + 1 && Math.abs(q.t - t) < (q.b + b) / 2 + 1)) return false;
    taken.push({ s, t, a, b });
    return true;
  };
  // El lucernario del concourse ocupa el eje.
  if (kind === "concourse") taken.push({ s: len / 2, t: wid / 2, a: len, b: Math.min(20, wid * 0.4) });

  const big = area > 2500 && (kind === "hangar" || kind === "lowrise");
  if (big && rnd(1) > 0.55) {
    for (let s = 12; s < len - 10; s += 15) for (let t = 8; t < wid - 6; t += 6) {
      if (rnd(s * 3 + t) < 0.35 || !place(s, t, 12, 3)) continue;
      k.box(...f.at(s, t), top + 0.2, 12, 3, 0.35, f.angle, C.dark, C.solar);
    }
  } else if (kind === "hangar" || kind === "terminal") {
    for (let s = 10; s < len - 8; s += 14) for (let t = 9; t < wid - 6; t += 18) {
      if (!place(s, t, 6, 2)) continue;
      k.box(...f.at(s, t), top, 6, 2, 0.6, f.angle, C.metal, C.glass);
    }
  }
  const count = Math.min(60, Math.ceil(area / 500));
  for (let i = 0; i < count; i++) {
    const s = 4 + rnd(100 + i) * (len - 8), t = 4 + rnd(300 + i) * (wid - 8);
    const a = 3 + rnd(500 + i) * 4.5, b = 2.4 + rnd(700 + i) * 2.4, h = 1.2 + rnd(900 + i) * 1.3;
    if (!place(s, t, a, b)) continue;
    const [x, y] = f.at(s, t);
    if (i % 7 === 3) {
      k.box(x, y, top, Math.min(4, a), 3, 2.8, f.angle, C.concrete, C.roof);
      continue;
    }
    k.box(x, y, top, a, b, h, f.angle, C.plant, C.metal);
    const fans = a > 5 ? 2 : 1;
    for (let n = 0; n < fans; n++) {
      const [fx, fy] = f.at(s + (fans === 1 ? 0 : (n - 0.5) * a * 0.5), t);
      k.cyl(fx, fy, top + h, 0.25, 0.8, 0.8, C.dark, 10);
    }
  }
}
