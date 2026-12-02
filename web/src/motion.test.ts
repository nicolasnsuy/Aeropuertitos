import { describe, expect, it } from "vitest";
import {
  KT_TO_MS,
  MOTION,
  createMotionSample,
  createMotionState,
  headingFromVel,
  motionAngleDelta,
  motionOnFix,
  motionSample,
  type MotionFix,
  type MotionState,
} from "./motion";

// ------------------------------------------------------------------
// Arnés de simulación: alimenta fixes cada 5 s (el poll real) y
// muestrea el modelo entre fixes, contra trayectorias con verdad
// conocida. La baseline es el algoritmo VIEJO (Fases 1-12.2): la
// fórmula k = (now - prevAt)/(currAt - prevAt) con clamp, que con
// tiempos de llegada da k = 1 casi siempre: el avión quedaba clavado
// en el último fix y saltaba al siguiente. Se replica tal cual.
// ------------------------------------------------------------------

class LinearBaseline {
  private prev: { x: number; y: number; at: number } | null = null;
  private curr: { x: number; y: number; at: number } | null = null;
  onFix(x: number, y: number, atMs: number): void {
    this.prev = this.curr;
    this.curr = { x, y, at: atMs };
    if (!this.prev) this.prev = this.curr;
  }
  sample(atMs: number): { x: number; y: number } {
    if (!this.curr || !this.prev) return { x: 0, y: 0 };
    const k = Math.min(1, Math.max(0, (atMs - this.prev.at) / Math.max(1, this.curr.at - this.prev.at)));
    return {
      x: this.prev.x + (this.curr.x - this.prev.x) * k,
      y: this.prev.y + (this.curr.y - this.prev.y) * k,
    };
  }
}

interface SampleRow {
  t: number;
  x: number; y: number;
  headingDeg: number | null;
  altFt: number | null;
  speedMs: number;
  stopped: boolean;
  bx: number; by: number; // baseline lineal, mismas entradas
}

function drive(
  fixAt: (tS: number) => MotionFix,
  durationS: number,
  opts: { stepS?: number; fixEveryS?: number; fixUntilS?: number } = {}
): { st: MotionState; samples: SampleRow[] } {
  const stepS = opts.stepS ?? 0.1;
  const fixEveryS = opts.fixEveryS ?? 5;
  const fixUntilS = opts.fixUntilS ?? durationS;
  const st = createMotionState();
  const out = createMotionSample();
  const base = new LinearBaseline();
  const samples: SampleRow[] = [];
  let nextFix = 0;
  const steps = Math.round(durationS / stepS);
  for (let i = 0; i <= steps; i++) {
    const t = i * stepS;
    while (nextFix <= fixUntilS + 1e-9 && nextFix <= t + 1e-9) {
      const f = fixAt(nextFix);
      motionOnFix(st, f, Math.round(nextFix * 1000));
      base.onFix(f.x, f.y, Math.round(nextFix * 1000));
      nextFix += fixEveryS;
    }
    motionSample(st, Math.round(t * 1000), out);
    const b = base.sample(Math.round(t * 1000));
    samples.push({
      t, x: out.x, y: out.y, headingDeg: out.headingDeg,
      altFt: out.altFt, speedMs: out.speedMs, stopped: out.stopped,
      bx: b.x, by: b.y,
    });
  }
  return { st, samples };
}

function rmsErr(samples: SampleRow[], truth: (t: number) => [number, number], from: number, to: number, base = false): number {
  let sum = 0, n = 0;
  for (const s of samples) {
    if (s.t < from || s.t > to) continue;
    const [tx, ty] = truth(s.t);
    const dx = (base ? s.bx : s.x) - tx;
    const dy = (base ? s.by : s.y) - ty;
    sum += dx * dx + dy * dy;
    n++;
  }
  return Math.sqrt(sum / Math.max(1, n));
}

describe("motion: utilidades", () => {
  it("angleDelta envuelve bien y headingFromVel usa la convencion nautica", () => {
    expect(motionAngleDelta(350, 10)).toBeCloseTo(20);
    expect(motionAngleDelta(10, 350)).toBeCloseTo(-20);
    expect(motionAngleDelta(0, 180)).toBeCloseTo(180);
    expect(headingFromVel(0, 1)).toBeCloseTo(0); // norte
    expect(headingFromVel(1, 0)).toBeCloseTo(90); // este
    expect(headingFromVel(0, -1)).toBeCloseTo(180); // sur
    expect(headingFromVel(-1, 0)).toBeCloseTo(270); // oeste
  });
});

describe("motion (a): carrera de despegue, aceleracion constante", () => {
  const A = 3; // m/s²
  const truth = (t: number): [number, number] => [0.5 * A * t * t, 0];
  const fixAt = (t: number): MotionFix => ({
    x: 0.5 * A * t * t, y: 0, altFt: null, ground: true,
    gsKt: (A * t) / KT_TO_MS, trackDeg: 90, vrFpm: null,
  });
  const { samples } = drive(fixAt, 30, { stepS: 1 / 60 });

  it("la posicion sigue la curva real con error acotado tras el primer fix util", () => {
    for (const s of samples) {
      if (s.t < 10) continue;
      const [tx] = truth(s.t);
      expect(Math.abs(s.x - tx)).toBeLessThan(30);
      expect(Math.abs(s.y)).toBeLessThan(5); // no sale de la centerline
    }
  });

  it("sin saltos: el paso entre frames a 60 fps es continuo", () => {
    let maxStep = 0;
    for (let i = 1; i < samples.length; i++) {
      if (samples[i].t < 5.5) continue;
      const d = Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
      if (d > maxStep) maxStep = d;
    }
    // A 90 m/s la verdad avanza 1,5 m/frame; la recuperacion de la
    // correccion suma, pero nunca hay teletransporte.
    expect(maxStep).toBeLessThan(3.5);
  });

  it("la velocidad del modelo crece monotona, sin escalones hacia atras", () => {
    let prev = -Infinity;
    for (const s of samples) {
      if (s.t < 10) continue;
      expect(s.speedMs).toBeGreaterThanOrEqual(prev - 0.01);
      prev = s.speedMs;
    }
    const last = samples[samples.length - 1];
    expect(last.speedMs).toBeGreaterThan(A * 30 * 0.8); // ~90 m/s reales
  });

  it("le gana por goleada a la interpolacion lineal vieja", () => {
    const nuevo = rmsErr(samples, truth, 5, 30);
    const viejo = rmsErr(samples, truth, 5, 30, true);
    expect(nuevo).toBeLessThan(viejo * 0.35);
  });
});

describe("motion (b): frenada de aterrizaje hasta parar", () => {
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
  const { samples } = drive(fixAt, 40);

  it("termina detenido, sin arrastrarse despues de parar", () => {
    for (const s of samples) {
      expect(s.speedMs).toBeGreaterThanOrEqual(0);
      if (s.t >= 32) {
        expect(s.stopped).toBe(true);
        expect(s.speedMs).toBe(0);
        expect(Math.abs(s.x - XSTOP)).toBeLessThan(20);
      }
    }
    const xs = samples.filter((s) => s.t >= 32).map((s) => s.x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(1.5);
  });

  it("la sobrepasada al frenar queda acotada", () => {
    const maxX = Math.max(...samples.map((s) => s.x));
    expect(maxX).toBeLessThan(XSTOP + 30);
  });
});

describe("motion (c): giro a velocidad de giro constante", () => {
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
  const { samples } = drive(fixAt, 45);

  it("el error de posicion es mucho menor que con la lineal", () => {
    const nuevo = rmsErr(samples, truth, 15, 45);
    const viejo = rmsErr(samples, truth, 15, 45, true);
    expect(nuevo).toBeLessThan(viejo * 0.45);
  });

  it("el error de rumbo queda acotado una vez estimado el giro", () => {
    for (const s of samples) {
      if (s.t < 20 || s.headingDeg == null) continue;
      expect(Math.abs(motionAngleDelta(truthHeading(s.t), s.headingDeg))).toBeLessThan(8);
    }
  });
});

describe("motion (d): quieto en puerta con jitter GPS", () => {
  let seed = 1234567;
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const jitters: [number, number][] = [];
  for (let i = 0; i < 8; i++) jitters.push([(rnd() * 2 - 1) * 15, (rnd() * 2 - 1) * 15]);
  let fixIdx = 0;
  const fixAt = (): MotionFix => {
    const [jx, jy] = jitters[Math.min(fixIdx++, jitters.length - 1)];
    return { x: 1000 + jx, y: 500 + jy, altFt: null, ground: true, gsKt: 0, trackDeg: 180, vrFpm: null };
  };
  const { samples } = drive(fixAt, 30);

  it("se dibuja perfectamente quieto: el jitter no se traslada", () => {
    const ref = samples.find((s) => s.t >= 5)!;
    for (const s of samples) {
      if (s.t < 5) continue;
      expect(Math.hypot(s.x - ref.x, s.y - ref.y)).toBeLessThan(0.5);
      expect(s.stopped).toBe(true);
    }
    expect(Math.hypot(ref.x - 1000, ref.y - 500)).toBeLessThan(22);
  });
});

describe("motion (e): la correccion al llegar un fix no teletransporta", () => {
  const fixAt = (t: number): MotionFix => ({
    x: 100 * t, y: t >= 25 ? 100 : 0, altFt: 8000, ground: false,
    gsKt: 100 / KT_TO_MS, trackDeg: 90, vrFpm: 0,
  });
  const { samples } = drive(fixAt, 32, { stepS: 1 / 60 });

  it("un desacuerdo de 100 m se absorbe sin ningun salto de frame", () => {
    let maxStep = 0;
    for (let i = 1; i < samples.length; i++) {
      if (samples[i].t < 24.9 || samples[i].t > 30) continue;
      const d = Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
      if (d > maxStep) maxStep = d;
    }
    expect(maxStep).toBeLessThan(4);
    const late = samples.filter((s) => s.t >= 29.5);
    for (const s of late) expect(Math.abs(s.y - 100)).toBeLessThan(12);
  });
});

describe("motion (f): entradas adversarias", () => {
  it("un fix teletransportado reinicia sin fundido y sin NaN; topes firmes", () => {
    const fixAt = (t: number): MotionFix => ({
      x: t >= 15 ? 5000 + 100 * (t - 15) : 100 * t, y: 0, altFt: 8000, ground: false,
      gsKt: 100 / KT_TO_MS, trackDeg: 90, vrFpm: 0,
    });
    const { st, samples } = drive(fixAt, 25);
    for (const s of samples) {
      expect(Number.isFinite(s.x)).toBe(true);
      expect(Number.isFinite(s.y)).toBe(true);
    }
    const just = samples.filter((s) => s.t >= 15 && s.t <= 15.3);
    for (const s of just) expect(Math.abs(s.x - 5000)).toBeLessThan(60);
    expect(Math.abs(st.accS)).toBeLessThanOrEqual(MOTION.ACCEL_MAX_AIR_MS2 + 1e-9);
  });

  it("spikes de gs no contaminan: manda la posicion", () => {
    let i = 0;
    const fixAt = (t: number): MotionFix => ({
      x: 50 * t, y: 0, altFt: 8000, ground: false,
      gsKt: i++ % 2 === 0 ? 0 : 999, trackDeg: 90, vrFpm: 0,
    });
    const { samples } = drive(fixAt, 30);
    for (const s of samples) {
      if (s.t < 12) continue;
      expect(s.speedMs).toBeGreaterThan(40);
      expect(s.speedMs).toBeLessThan(60);
    }
  });

  it("gs clavada en 0 con movimiento real: manda la posicion", () => {
    const fixAt = (t: number): MotionFix => ({
      x: 50 * t, y: 0, altFt: null, ground: true,
      gsKt: 0, trackDeg: 90, vrFpm: null,
    });
    const { samples } = drive(fixAt, 30);
    for (const s of samples) {
      if (s.t < 15) continue;
      expect(s.speedMs).toBeGreaterThan(38);
      expect(s.stopped).toBe(false);
    }
  });

  it("pasado el horizonte la posicion se sostiene", () => {
    const fixAt = (t: number): MotionFix => ({
      x: 100 * t, y: 0, altFt: 8000, ground: false,
      gsKt: 100 / KT_TO_MS, trackDeg: 90, vrFpm: 0,
    });
    const { samples } = drive(fixAt, 40, { fixUntilS: 10 });
    const at24 = samples.reduce((best, s) => (Math.abs(s.t - 24) < Math.abs(best.t - 24) ? s : best), samples[0]);
    const at40 = samples[samples.length - 1];
    expect(Math.hypot(at40.x - at24.x, at40.y - at24.y)).toBeLessThan(1);
  });

  it("giros imposibles entre fixes quedan capados a la velocidad de giro maxima", () => {
    let i = 0;
    const fixAt = (t: number): MotionFix => ({
      x: 100 * t, y: 0, altFt: 8000, ground: false,
      gsKt: 100 / KT_TO_MS, trackDeg: i++ % 2 === 0 ? 90 : 270, vrFpm: 0,
    });
    const { st } = drive(fixAt, 30);
    expect(Math.abs(st.turnDeg)).toBeLessThanOrEqual(MOTION.TURN_MAX_AIR_DEG_S + 1e-9);
    expect(Math.abs(st.accS)).toBeLessThanOrEqual(MOTION.ACCEL_MAX_AIR_MS2 + 1e-9);
  });
});

describe("motion: vertical", () => {
  it("un ascenso constante se sigue suave y cerca de la verdad", () => {
    const fixAt = (t: number): MotionFix => ({
      x: 120 * t, y: 0, altFt: 1000 + 30 * t, ground: false,
      gsKt: 120 / KT_TO_MS, trackDeg: 90, vrFpm: 1800,
    });
    const { samples } = drive(fixAt, 25);
    for (const s of samples) {
      if (s.t < 12 || s.altFt == null) continue;
      expect(Math.abs(s.altFt - (1000 + 30 * s.t))).toBeLessThan(30);
    }
  });

  it("vuelo nivelado con ruido barometrico: la altitud renderizada no salta", () => {
    let i = 0;
    const fixAt = (t: number): MotionFix => ({
      x: 120 * t, y: 0, altFt: 5000 + (i++ % 2 === 0 ? 40 : -40), ground: false,
      gsKt: 120 / KT_TO_MS, trackDeg: 90, vrFpm: null,
    });
    const { samples } = drive(fixAt, 40, { stepS: 1 / 60 });
    let maxStep = 0;
    for (let k = 1; k < samples.length; k++) {
      if (samples[k].t < 10) continue;
      const d = Math.abs((samples[k].altFt ?? 0) - (samples[k - 1].altFt ?? 0));
      if (d > maxStep) maxStep = d;
    }
    expect(maxStep).toBeLessThan(3);
  });

  it("la banda muerta vertical anula derivas chicas reportadas", () => {
    const fixAt = (t: number): MotionFix => ({
      x: 120 * t, y: 0, altFt: 5000, ground: false,
      gsKt: 120 / KT_TO_MS, trackDeg: 90, vrFpm: 60, // 1 ft/s < banda muerta
    });
    const { samples } = drive(fixAt, 30);
    const alts = samples.filter((s) => s.t >= 15).map((s) => s.altFt ?? 0);
    expect(Math.max(...alts) - Math.min(...alts)).toBeLessThan(2);
  });
});

describe("motion (Fase 15): guardia monotonica en tiempo real", () => {
  // Frenada dura en vuelo: 120 m/s hasta t=15, -8 m/s² hasta 40 m/s
  // en t=25 y despues constante. El predictor filtra la aceleracion
  // (tope en el aire 1,5 m/s²), asi que en cada fix la prediccion
  // llega pasada de largo y la correccion, sin guardia, tira el
  // avion hacia atras a decenas de m/s (la velocidad renderizada
  // sin guardia en t=25 seria ~40 - 89/1,25 ≈ -31 m/s: la queja del
  // usuario, "vuelven mas para atras que lo que van hacia adelante").
  const truth = (t: number): [number, number] => {
    if (t <= 15) return [120 * t, 0];
    if (t <= 25) {
      const s = t - 15;
      return [1800 + 120 * s - 4 * s * s, 0];
    }
    return [2600 + 40 * (t - 25), 0];
  };
  const truthSpeed = (t: number): number => (t <= 15 ? 120 : t <= 25 ? 120 - 8 * (t - 15) : 40);
  const fixAt = (t: number): MotionFix => {
    const [x, y] = truth(t);
    return {
      x, y, altFt: 6000, ground: false,
      gsKt: truthSpeed(t) / KT_TO_MS, trackDeg: 90, vrFpm: 0,
    };
  };
  const { samples } = drive(fixAt, 40, { stepS: 1 / 60 });

  it("la posicion renderizada nunca retrocede mas que la tolerancia por frame", () => {
    for (let i = 1; i < samples.length; i++) {
      if (samples[i].t < 6) continue; // calentamiento del estimador
      const back = samples[i - 1].x - samples[i].x;
      expect(back).toBeLessThanOrEqual(MOTION.GUARD_TOL_M + 1e-9);
    }
  });

  it("el offset igual converge: tras la frenada el modelo vuelve a la verdad", () => {
    for (const s of samples) {
      if (s.t < 34) continue;
      const [tx] = truth(s.t);
      expect(Math.abs(s.x - tx)).toBeLessThan(10);
      expect(Math.abs(s.y)).toBeLessThan(2);
    }
  });

  it("la componente lateral de la correccion se aplica entera (la guardia no la frena)", () => {
    // Mismo desacuerdo lateral de 100 m del test (e), con guardia
    // activa: el salto lateral se absorbe igual que sin guardia.
    const latFix = (t: number): MotionFix => ({
      x: 100 * t, y: t >= 25 ? 100 : 0, altFt: 8000, ground: false,
      gsKt: 100 / KT_TO_MS, trackDeg: 90, vrFpm: 0,
    });
    const { samples: lat } = drive(latFix, 32, { stepS: 1 / 60 });
    let maxStep = 0;
    for (let i = 1; i < lat.length; i++) {
      if (lat[i].t < 24.9 || lat[i].t > 30) continue;
      const d = Math.hypot(lat[i].x - lat[i - 1].x, lat[i].y - lat[i - 1].y);
      if (d > maxStep) maxStep = d;
    }
    expect(maxStep).toBeLessThan(4);
    const late = lat.filter((s) => s.t >= 29.5);
    for (const s of late) expect(Math.abs(s.y - 100)).toBeLessThan(12);
  });
});

describe("motion: recto y nivelado (la lineal ya era exacta en trayectoria)", () => {
  it("el modelo es practicamente exacto y nunca peor que la baseline", () => {
    const truth = (t: number): [number, number] => [130 * t, 200];
    const fixAt = (t: number): MotionFix => ({
      x: 130 * t, y: 200, altFt: 10000, ground: false,
      gsKt: 130 / KT_TO_MS, trackDeg: 90, vrFpm: 0,
    });
    const { samples } = drive(fixAt, 30);
    let maxErr = 0;
    for (const s of samples) {
      if (s.t < 6) continue;
      const [tx, ty] = truth(s.t);
      maxErr = Math.max(maxErr, Math.hypot(s.x - tx, s.y - ty));
    }
    expect(maxErr).toBeLessThan(2);
    const nuevo = rmsErr(samples, truth, 6, 30);
    const viejo = rmsErr(samples, truth, 6, 30, true);
    expect(nuevo).toBeLessThanOrEqual(viejo);
  });
});
