import { describe, expect, it } from "vitest";
import { sampleDelayed, type BufferedFix } from "./playback";
import { KT_TO_MS, createMotionSample, type MotionFix } from "./motion";
import { enforceGroundSeparation, type SeparationItem } from "./traffic";

// ------------------------------------------------------------------
// Fase 19, item 3a/3c: dos aviones en fila por un giro de calle en
// modo con retraso. La trayectoria es una L (este y luego norte) a
// 10 m/s con fixes cada 5 s; el seguidor va 12 s (120 m de camino)
// detras del lider. Sin el constreñimiento a la polilinea, la
// Hermite del seguidor recortaba la esquina y los dos modelos
// terminaban superpuestos (la captura del usuario).
// ------------------------------------------------------------------

function pathPoint(s: number): [number, number] {
  return s <= 300 ? [s, 0] : [300, s - 300];
}

function headingAt(s: number): number {
  return s < 300 ? 90 : 0;
}

function fixAt(s: number, atMs: number): BufferedFix {
  const [x, y] = pathPoint(s);
  const f: MotionFix = {
    x, y, altFt: null, ground: true,
    gsKt: 10 / KT_TO_MS, trackDeg: headingAt(s), vrFpm: null,
  };
  return { ...f, atMs };
}

function series(offsetS: number, fromT: number, toT: number): BufferedFix[] {
  const out: BufferedFix[] = [];
  for (let t = fromT; t <= toT; t += 5) {
    out.push(fixAt(10 * (t - offsetS), t * 1000));
  }
  return out;
}

function distToPolyline(x: number, y: number, fixes: BufferedFix[]): number {
  let best = Infinity;
  for (let i = 1; i < fixes.length; i++) {
    const a = fixes[i - 1];
    const b = fixes[i];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy;
    let t = len2 > 0 ? ((x - a.x) * dx + (y - a.y) * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    best = Math.min(best, Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t)));
  }
  return best;
}

describe("playback 19: fila por un giro en modo con retraso", () => {
  it("el seguidor no recorta la esquina ni se superpone con el lider", () => {
    const leader = series(0, 0, 60);
    const follower = series(12, 12, 72);
    const outL = createMotionSample();
    const outF = createMotionSample();
    const NEED = 40 * 1.35 + 10; // el piso de traffic.ts a Grande
    let cornerMin = Infinity;
    for (let t = 20; t <= 58; t += 0.25) {
      const atMs = Math.round(t * 1000);
      sampleDelayed(leader, atMs, outL);
      sampleDelayed(follower, atMs, outF);
      expect(outL.valid).toBe(true);
      expect(outF.valid).toBe(true);
      // Fidelidad a la polilinea: el seguidor renderizado nunca se
      // aparta de la ruta entre sus fixes mas que la tolerancia.
      expect(distToPolyline(outF.x, outF.y, follower)).toBeLessThanOrEqual(3.5);
      expect(distToPolyline(outL.x, outL.y, leader)).toBeLessThanOrEqual(3.5);
      cornerMin = Math.min(cornerMin, Math.hypot(outF.x - 300, outF.y - 0));
      // La pasada de separacion de App sobre las dos muestras.
      const items: SeparationItem[] = [
        {
          x: outL.x, y: outL.y, headingDeg: outL.headingDeg,
          speedMs: outL.speedMs, ground: true, parked: false,
          pushback: false, lengthM: 40,
        },
        {
          x: outF.x, y: outF.y, headingDeg: outF.headingDeg,
          speedMs: outF.speedMs, ground: true, parked: false,
          pushback: false, lengthM: 40,
        },
      ];
      enforceGroundSeparation(items, 1.35);
      const d = Math.hypot(items[0].x - items[1].x, items[0].y - items[1].y);
      expect(d).toBeGreaterThanOrEqual(NEED - 1e-6);
    }
    // Paso por la esquina: el seguidor pasa por el fix del giro en
    // vez de cortarlo por dentro (un recorte Hermite libre pasaria
    // a ~15-20 m del vertice en este giro).
    expect(cornerMin).toBeLessThanOrEqual(8);
  });

  it("en tramo recto la precision de la Fase 15 queda: error ~0 con aceleracion", () => {
    const A = 3;
    const fixes: BufferedFix[] = [];
    for (let t = 0; t <= 30; t += 5) {
      fixes.push({
        x: 0.5 * A * t * t, y: 0, altFt: null, ground: true,
        gsKt: (A * t) / KT_TO_MS, trackDeg: 90, vrFpm: null, atMs: t * 1000,
      });
    }
    const out = createMotionSample();
    let maxErr = 0;
    for (let t = 5; t <= 30; t += 0.25) {
      sampleDelayed(fixes, Math.round(t * 1000), out);
      expect(out.valid).toBe(true);
      maxErr = Math.max(maxErr, Math.abs(out.x - 0.5 * A * t * t));
      // Sobre la polilinea (la recta), sin desvio lateral.
      expect(Math.abs(out.y)).toBeLessThanOrEqual(3);
    }
    expect(maxErr).toBeLessThan(2);
  });
});
