import { describe, expect, it } from "vitest";
import {
  DEPARTURE,
  applyDeparture,
  createDepartureState,
  departureStandFromOrientation,
  type DepartureStand,
  type DepartureState,
} from "./departure";
import { createMotionSample, type MotionSample } from "./motion";

// ------------------------------------------------------------------
// Fase 19, item 1: la salida de puerta. El stand de prueba mira al
// norte (morro hacia +y, la terminal) y su taxilane esta 50 m al
// sur: el empuje correcto es retroceder de (0,0) a (0,-50) a
// 2,5 m/s con el rumbo fijo en 0. La "muestra viva" la fabrica cada
// test: es lo que motion/playback entregarian sin este post-proceso.
// ------------------------------------------------------------------

const STAND: DepartureStand = {
  x: 0, y: 0, headingDeg: 0, pushDx: 0, pushDy: -1, distM: 50,
};

function sample(x: number, y: number, stopped: boolean, speedMs = 0): MotionSample {
  const s = createMotionSample();
  s.valid = true;
  s.ground = true;
  s.x = x;
  s.y = y;
  s.headingDeg = 0;
  s.speedMs = speedMs;
  s.stopped = stopped;
  return s;
}

// Alimenta el estado con un avion detenido en el stand (arma la
// maniobra) y devuelve el estado listo.
function armedState(): DepartureState {
  const st = createDepartureState();
  applyDeparture(st, sample(0, 0, true), STAND, 0);
  expect(st.phase).toBe("armed");
  return st;
}

describe("departure: contexto desde la orientacion derivada", () => {
  it("con punto de taxilane: el empuje va del stand a la taxilane", () => {
    const ctx = departureStandFromOrientation({
      standPt: [100, 200],
      taxiPt: [100, 140],
      headingDeg: 0,
    });
    expect(ctx.pushDx).toBeCloseTo(0);
    expect(ctx.pushDy).toBeCloseTo(-1);
    expect(ctx.distM).toBe(60);
  });

  it("sin taxilane: hacia atras del morro, distancia por defecto acotada", () => {
    const ctx = departureStandFromOrientation({
      standPt: [0, 0],
      taxiPt: null,
      headingDeg: 90, // morro al este: atras es al oeste
    });
    expect(ctx.pushDx).toBeCloseTo(-1);
    expect(ctx.pushDy).toBeCloseTo(0);
    expect(ctx.distM).toBe(DEPARTURE.DEFAULT_PUSH_M);
    const far = departureStandFromOrientation({
      standPt: [0, 0],
      taxiPt: [0, -900],
      headingDeg: 0,
    });
    expect(far.distM).toBe(DEPARTURE.MAX_PUSH_M);
  });
});

describe("departure: pushback sintetizado", () => {
  it("si los datos glisan hacia adelante, lo renderizado retrocede al taxilane", () => {
    const st = armedState();
    const dt = 100;
    let last: MotionSample | null = null;
    let blendStartY: number | null = null;
    // La muestra viva glisa hacia adelante (el bug): avanza al
    // norte a 3 m/s desde t=1 s. La ventana de decision vence a
    // t=2,5 s con evidencia hacia adelante: ahi arranca el empuje,
    // que dura 50 m / 2,5 m/s = 20 s.
    for (let t = 1000; t <= 23000; t += dt) {
      const live = sample(0, 3 * ((t - 1000) / 1000), false, 3);
      applyDeparture(st, live, null, t);
      last = live;
      if (blendStartY === null && st.phase === "blend") {
        blendStartY = live.y;
      }
      if (t >= 3500 && t <= 21500) {
        // En plena maniobra: sobre el eje de empuje, marcha atras,
        // rumbo del stand y flag activo.
        expect(live.pushback).toBe(true);
        expect(live.x).toBeCloseTo(0, 6);
        expect(live.y).toBeLessThan(0);
        expect(live.y).toBeGreaterThanOrEqual(-50);
        expect(live.headingDeg).toBe(0);
      }
      if (t === 12500) {
        // 10 s de empuje desde el arranque de la fase (t=2,5 s).
        expect(live.y).toBeCloseTo(-25, 0);
      }
    }
    expect(st.phase).toBe("blend");
    // Al completarse el empuje, lo renderizado esta en el punto de
    // taxilane (el fundido nace con el offset completo, sin salto).
    expect(blendStartY).not.toBeNull();
    expect(blendStartY!).toBeCloseTo(-50, 0);
    // El fundido converge a la muestra viva sin saltos: el offset
    // inicial es ~116 m y el cierre esta topado a 14 m/s.
    let prev = last!;
    for (let t = 23100; t <= 34000; t += dt) {
      const live = sample(0, 3 * ((t - 1000) / 1000), false, 3);
      applyDeparture(st, live, null, t);
      const jump = Math.hypot(live.x - prev.x, live.y - prev.y);
      expect(jump).toBeLessThan(3.5); // a 60 fps serian ~0,3 m/frame
      prev = live;
    }
    expect(st.phase).toBe("idle");
    expect(prev.pushback).toBe(false);
    // Ya manda la muestra viva (3 m/s * 33 s = 99 m).
    expect(Math.abs(prev.y - 99)).toBeLessThan(2.5);
  });

  it("la pausa de decision congela la posicion en el punto de arranque", () => {
    const st = armedState();
    // Movimiento ambiguo y lento (deriva de 1 m en 1 s): sin
    // evidencia franca, la posicion no se mueve del stand.
    for (let t = 1000; t <= 1900; t += 100) {
      const live = sample(0, (t - 1000) / 1000, false, 1);
      applyDeparture(st, live, null, t);
      expect(live.x).toBe(0);
      expect(live.y).toBe(0);
      expect(live.pushback).toBe(true);
    }
    expect(st.phase).toBe("decide");
  });
});

describe("departure: pushback en los datos", () => {
  it("si el feed retrocede, se sigue tal cual y no se duplica la maniobra", () => {
    const st = armedState();
    // La muestra viva retrocede de verdad (pushback real en el
    // feed): 2 m/s hacia el sur. Durante la ventana de decision
    // (1,5 s) la salida es la pausa congelada en el stand; desde
    // que la fase "data" clasifica (por desplazamiento o por
    // deriva al vencer la ventana), la salida es la entrada tal
    // cual: la maniobra no se duplica.
    for (let t = 1000; t <= 16000; t += 100) {
      const liveY = -2 * ((t - 1000) / 1000);
      const live = sample(0, liveY, false, 2);
      applyDeparture(st, live, null, t);
      expect(live.x).toBe(0);
      if (t < 2500) {
        expect(Math.abs(live.y - liveY)).toBeLessThanOrEqual(3.2);
      } else {
        expect(live.y).toBe(liveY);
        expect(st.phase).toBe("data");
        expect(live.pushback).toBe(true); // remolcador enganchado
      }
    }
    // Al alejarse del stand mas alla de la zona, el flag cae.
    const far = sample(0, -200, false, 8);
    applyDeparture(st, far, null, 20000);
    expect(far.pushback).toBe(false);
    expect(st.phase).toBe("idle");
  });
});

describe("departure: aviones sin stand no se tocan", () => {
  it("sin armado previo, la muestra pasa intacta", () => {
    const st = createDepartureState();
    const live = sample(500, 500, false, 8);
    live.headingDeg = 120;
    applyDeparture(st, live, null, 1000);
    expect(live.x).toBe(500);
    expect(live.y).toBe(500);
    expect(live.headingDeg).toBe(120);
    expect(live.pushback).toBe(false);
    expect(st.phase).toBe("idle");
  });

  it("detenido sin stand cercano no arma nada", () => {
    const st = createDepartureState();
    applyDeparture(st, sample(0, 0, true), null, 0);
    expect(st.phase).toBe("idle");
    const live = sample(0, 10, false, 3);
    applyDeparture(st, live, null, 1000);
    expect(live.y).toBe(10);
    expect(live.pushback).toBe(false);
  });

  it("en el aire el estado se resetea", () => {
    const st = armedState();
    const air = sample(0, 0, false, 100);
    air.ground = false;
    applyDeparture(st, air, null, 1000);
    expect(st.phase).toBe("idle");
    expect(air.pushback).toBe(false);
  });
});
