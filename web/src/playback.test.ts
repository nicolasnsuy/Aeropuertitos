import { describe, expect, it } from "vitest";
import {
  PLAYBACK,
  PlaybackBuffer,
  sampleDelayed,
  type BufferedFix,
} from "./playback";
import {
  KT_TO_MS,
  createMotionSample,
  createMotionState,
  motionOnFix,
  motionSample,
  type MotionFix,
} from "./motion";

// ------------------------------------------------------------------
// Buffer rodante y muestreo con retraso (Fase 15). Las trayectorias
// son las mismas de motion.test.ts (verdad conocida, fixes cada
// 5 s): el muestreo con retraso interpola entre los fixes que
// encuadran el instante, asi que se compara contra el predictor de
// tiempo real de la Fase 13 sobre la MISMA serie.
// ------------------------------------------------------------------

function bufFix(tS: number, f: MotionFix): BufferedFix {
  return { ...f, atMs: Math.round(tS * 1000) };
}

function series(
  fixAt: (tS: number) => MotionFix,
  durationS: number,
  fixEveryS = 5
): BufferedFix[] {
  const out: BufferedFix[] = [];
  for (let t = 0; t <= durationS + 1e-9; t += fixEveryS) out.push(bufFix(t, fixAt(t)));
  return out;
}

describe("playback: buffer rodante", () => {
  const fix: MotionFix = {
    x: 0, y: 0, altFt: null, ground: true, gsKt: 0, trackDeg: 90, vrFpm: null,
  };

  it("la profundidad crece con la edad del buffer y se clampa en 60 s", () => {
    const pb = new PlaybackBuffer();
    expect(pb.depthMs(100_000)).toBe(0);
    pb.push("ABC123", fix, 10_000);
    expect(pb.depthMs(10_000)).toBe(0);
    expect(pb.depthMs(40_000)).toBe(30_000);
    expect(pb.depthMs(69_999)).toBe(59_999);
    expect(pb.depthMs(70_000)).toBe(60_000);
    expect(pb.depthMs(999_000)).toBe(60_000);
    expect(pb.renderTimeMs(999_000)).toBe(999_000 - 60_000);
    expect(pb.renderTimeMs(40_000)).toBe(10_000);
  });

  it("tope por avion: quedan los fixes mas nuevos", () => {
    const pb = new PlaybackBuffer();
    for (let i = 0; i < PLAYBACK.PER_AIRCRAFT_CAP + 40; i++) {
      pb.push("ABC123", { ...fix, x: i }, i * 1000);
    }
    const arr = pb.fixesFor("ABC123")!;
    expect(arr.length).toBe(PLAYBACK.PER_AIRCRAFT_CAP);
    expect(arr[0].x).toBe(40); // los 40 mas viejos se podaron
    expect(arr[arr.length - 1].x).toBe(PLAYBACK.PER_AIRCRAFT_CAP + 39);
    expect(pb.fixCount).toBe(PLAYBACK.PER_AIRCRAFT_CAP);
  });

  it("tope global: la eviccion poda del avion con mas fixes y el total no se pasa", () => {
    const pb = new PlaybackBuffer();
    // 200 aviones x 100 fixes = 20.000 > tope global de 16.000.
    for (let a = 0; a < 200; a++) {
      for (let i = 0; i < 100; i++) {
        pb.push(`HEX${a}`, { ...fix, x: i }, a * 100_000 + i * 1000);
      }
    }
    expect(pb.fixCount).toBeLessThanOrEqual(PLAYBACK.GLOBAL_FIX_CAP);
    expect(pb.aircraftCount).toBeGreaterThan(0);
    for (let a = 0; a < 200; a++) {
      const arr = pb.fixesFor(`HEX${a}`);
      if (!arr) continue;
      // Cada serie queda ordenada y sin huecos al final.
      for (let i = 1; i < arr.length; i++) expect(arr[i].atMs).toBeGreaterThan(arr[i - 1].atMs);
    }
  });

  it("fixes fuera de orden se ignoran y el reset limpia todo", () => {
    const pb = new PlaybackBuffer();
    pb.push("ABC123", fix, 5000);
    pb.push("ABC123", { ...fix, x: 99 }, 4000); // viejo: ignorado
    pb.push("ABC123", { ...fix, x: 55 }, 5000); // mismo instante: ignorado
    expect(pb.fixesFor("ABC123")).toHaveLength(1);
    pb.reset();
    expect(pb.fixesFor("ABC123")).toBeUndefined();
    expect(pb.depthMs(999_000)).toBe(0);
    expect(pb.fixCount).toBe(0);
  });

  it("delayedAlive: la expiracion corre por el reloj de render", () => {
    const pb = new PlaybackBuffer();
    pb.push("ABC123", fix, 0);
    pb.push("ABC123", fix, 5000);
    // El ultimo fix es en 5 s: vivo mientras renderMs - gracia <= 5 s.
    expect(pb.delayedAlive("ABC123", 5000)).toBe(true);
    expect(pb.delayedAlive("ABC123", 5000 + PLAYBACK.HOLD_MS)).toBe(true);
    expect(pb.delayedAlive("ABC123", 5000 + PLAYBACK.HOLD_MS + 1)).toBe(false);
    expect(pb.delayedAlive("NOPE", 0)).toBe(false);
  });
});

describe("playback: bordes del muestreo", () => {
  const fixes = series(
    (t) => ({
      x: 100 * t, y: 0, altFt: 8000, ground: false,
      gsKt: 100 / KT_TO_MS, trackDeg: 90, vrFpm: 0,
    }),
    30
  );
  const out = createMotionSample();

  it("antes del primer fix el avion todavia no aparecio", () => {
    sampleDelayed(fixes, -1, out);
    expect(out.valid).toBe(false);
  });

  it("en el primer fix vale exactamente ese fix", () => {
    sampleDelayed(fixes, 0, out);
    expect(out.valid).toBe(true);
    expect(out.x).toBeCloseTo(0, 6);
  });

  it("tras el ultimo fix vale la gracia y despues expira", () => {
    sampleDelayed(fixes, 30_000 + PLAYBACK.HOLD_MS, out);
    expect(out.valid).toBe(true);
    expect(out.x).toBeCloseTo(3000, 6);
    sampleDelayed(fixes, 30_000 + PLAYBACK.HOLD_MS + 1, out);
    expect(out.valid).toBe(false);
  });

  it("serie vacia o de un fix: sin NaN", () => {
    sampleDelayed([], 0, out);
    expect(out.valid).toBe(false);
    sampleDelayed([bufFix(0, {
      x: 5, y: 6, altFt: null, ground: true, gsKt: 0, trackDeg: null, vrFpm: null,
    })], 0, out);
    expect(out.valid).toBe(true);
    expect(out.x).toBe(5);
    expect(out.y).toBe(6);
    expect(Number.isFinite(out.x)).toBe(true);
  });
});

// Arnes de comparacion: misma serie de fixes para el predictor de
// tiempo real (motion.ts, muestreado en el instante) y para el
// muestreo con retraso (interpolacion con la serie completa, como
// la ve el buffer 60 s despues).
function compareRtVsDelayed(
  fixAt: (tS: number) => MotionFix,
  truth: (tS: number) => [number, number],
  durationS: number,
  fromS: number,
  toS: number
): { rt: number; delayed: number; delayedSamples: { t: number; x: number; y: number }[] } {
  const fixes = series(fixAt, durationS);
  const st = createMotionState();
  const rtOut = createMotionSample();
  const dOut = createMotionSample();
  let fixIdx = 0;
  let sumRt = 0;
  let sumD = 0;
  let n = 0;
  const delayedSamples: { t: number; x: number; y: number }[] = [];
  for (let t = 0; t <= durationS; t += 0.1) {
    const tMs = Math.round(t * 1000);
    while (fixIdx < fixes.length && fixes[fixIdx].atMs <= tMs) {
      motionOnFix(st, fixes[fixIdx], fixes[fixIdx].atMs);
      fixIdx++;
    }
    if (t < fromS || t > toS) continue;
    motionSample(st, tMs, rtOut);
    sampleDelayed(fixes, tMs, dOut);
    const [tx, ty] = truth(t);
    sumRt += (rtOut.x - tx) ** 2 + (rtOut.y - ty) ** 2;
    if (dOut.valid) {
      sumD += (dOut.x - tx) ** 2 + (dOut.y - ty) ** 2;
      delayedSamples.push({ t, x: dOut.x, y: dOut.y });
    }
    n++;
  }
  return {
    rt: Math.sqrt(sumRt / Math.max(1, n)),
    delayed: Math.sqrt(sumD / Math.max(1, n)),
    delayedSamples,
  };
}

describe("playback: con retraso contra tiempo real (misma serie)", () => {
  it("aceleracion constante: el retraso interpola casi exacto y le gana al predictor", () => {
    const A = 3;
    const truth = (t: number): [number, number] => [0.5 * A * t * t, 0];
    const fixAt = (t: number): MotionFix => ({
      x: 0.5 * A * t * t, y: 0, altFt: null, ground: true,
      gsKt: (A * t) / KT_TO_MS, trackDeg: 90, vrFpm: null,
    });
    const { rt, delayed, delayedSamples } = compareRtVsDelayed(fixAt, truth, 30, 5, 30);
    // Medido en esta corrida (ver README Fase 15): tiempo real RMS
    // 9,84 m contra 0,000 m con retraso (Hermite es exacto para la
    // aceleracion constante con velocidades de extremo exactas).
    expect(delayed).toBeLessThan(2);
    expect(delayed).toBeLessThan(rt * 0.25);
    // Avance monotono a lo largo en todo el tramo, incluidos los
    // bordes entre fixes (cada 5 s).
    for (let i = 1; i < delayedSamples.length; i++) {
      expect(delayedSamples[i].x).toBeGreaterThanOrEqual(delayedSamples[i - 1].x - 1e-9);
    }
  });

  it("giro sostenido: el retraso sigue el arco y le gana al predictor", () => {
    const V = 120, OMEGA = (3 * Math.PI) / 180, T0 = 10;
    const R = V / OMEGA;
    const truth = (t: number): [number, number] => {
      if (t <= T0) return [V * t, 0];
      const phi = OMEGA * (t - T0);
      return [V * T0 + R * Math.sin(phi), -R + R * Math.cos(phi)];
    };
    const truthHeading = (t: number): number => (t <= T0 ? 90 : 90 + 3 * (t - T0));
    const fixAt = (t: number): MotionFix => {
      const [x, y] = truth(t);
      return { x, y, altFt: 5000, ground: false, gsKt: V / KT_TO_MS, trackDeg: truthHeading(t), vrFpm: 0 };
    };
    const { rt, delayed } = compareRtVsDelayed(fixAt, truth, 45, 15, 45);
    // Medido en esta corrida (ver README Fase 15): tiempo real RMS
    // 14,25 m contra 0,018 m con retraso.
    expect(delayed).toBeLessThan(rt * 0.5);
    expect(delayed).toBeLessThan(6);
  });

  it("frenada hasta parar: avance monotono y parada en el punto exacto", () => {
    const V0 = 70, A = -3.5, TSTOP = 20, XSTOP = 700;
    const truth = (t: number): [number, number] =>
      t >= TSTOP ? [XSTOP, 0] : [V0 * t + 0.5 * A * t * t, 0];
    const fixAt = (t: number): MotionFix => {
      if (t >= TSTOP) {
        return { x: XSTOP, y: 0, altFt: null, ground: true, gsKt: 0, trackDeg: 90, vrFpm: null };
      }
      const v = V0 + A * t;
      return { x: V0 * t + 0.5 * A * t * t, y: 0, altFt: null, ground: true, gsKt: v / KT_TO_MS, trackDeg: 90, vrFpm: null };
    };
    const fixes = series(fixAt, 35);
    const out = createMotionSample();
    let prevX = -Infinity;
    for (let t = 5; t <= 35; t += 1 / 60) {
      sampleDelayed(fixes, Math.round(t * 1000), out);
      if (!out.valid) continue;
      expect(out.x).toBeGreaterThanOrEqual(prevX - 1e-9);
      prevX = out.x;
      if (t >= TSTOP + 5) {
        expect(out.stopped).toBe(true);
        expect(out.x).toBeCloseTo(XSTOP, 6);
      }
    }
  });

  it("quieto en puerta con jitter GPS: el tramo detenido ancla y no vibra", () => {
    let seed = 987654;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const fixes: BufferedFix[] = [];
    for (let i = 0; i < 7; i++) {
      fixes.push(bufFix(i * 5, {
        x: 1000 + (rnd() * 2 - 1) * 15, y: 500 + (rnd() * 2 - 1) * 15,
        altFt: null, ground: true, gsKt: 0, trackDeg: 180, vrFpm: null,
      }));
    }
    const out = createMotionSample();
    let refX = 0;
    let refY = 0;
    let first = true;
    for (let t = 0; t <= 30; t += 0.25) {
      sampleDelayed(fixes, Math.round(t * 1000), out);
      expect(out.valid).toBe(true);
      expect(out.stopped).toBe(true);
      if (first) {
        refX = out.x;
        refY = out.y;
        first = false;
      }
      // Dentro de un tramo queda clavado en el fix de entrada; al
      // cambiar de tramo puede saltar al nuevo fix (el jitter entre
      // fixes llega a ~42 m en el peor caso), pero nunca deriva
      // dentro del tramo ni se aleja mas que el propio jitter.
      expect(Math.hypot(out.x - refX, out.y - refY)).toBeLessThanOrEqual(43);
    }
  });

  it("frenada brusca con velocidad de extremo alta: nunca retrocede (Fritsch-Carlson)", () => {
    // Avion entra rapido (60 kt ~ 30.8 m/s) y frena en 10 s recorriendo solo 40 m
    // (segSpeed = 4 m/s << v0): una Hermite sin clamping sobrepasaria y volveria atras.
    const fixes: BufferedFix[] = [
      bufFix(0, { x: 0, y: 0, altFt: null, ground: true, gsKt: 60, trackDeg: 90, vrFpm: null }),
      bufFix(10, { x: 40, y: 0, altFt: null, ground: true, gsKt: 0, trackDeg: 90, vrFpm: null }),
      bufFix(20, { x: 40, y: 0, altFt: null, ground: true, gsKt: 0, trackDeg: 90, vrFpm: null }),
    ];
    const out = createMotionSample();
    let prevX = -Infinity;
    for (let t = 0; t <= 10; t += 0.1) {
      sampleDelayed(fixes, Math.round(t * 1000), out);
      expect(out.valid).toBe(true);
      expect(out.x).toBeGreaterThanOrEqual(prevX - 1e-9);
      expect(out.x).toBeLessThanOrEqual(40 + 1e-6);
      prevX = out.x;
    }
  });

  it("jitter en puerta con pico breve de gsKt: queda anclado sin derivar ni retroceder", () => {
    const fixes: BufferedFix[] = [
      bufFix(0, { x: 100, y: 200, altFt: null, ground: true, gsKt: 0, trackDeg: 90, vrFpm: null }),
      bufFix(10, { x: 92, y: 204, altFt: null, ground: true, gsKt: 3, trackDeg: 270, vrFpm: null }),
    ];
    const out = createMotionSample();
    sampleDelayed(fixes, 5000, out);
    expect(out.valid).toBe(true);
    expect(out.stopped).toBe(true);
    expect(out.x).toBe(100);
    expect(out.y).toBe(200);
  });
});
