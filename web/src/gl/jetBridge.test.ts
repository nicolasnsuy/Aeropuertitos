import { describe, expect, it } from "vitest";
import {
  BRIDGE_DOOR_REACH_M,
  JetBridgeFSM,
  bridgePlan,
  doorPosition,
  expectedDoorAtStand,
  minDoorDeviation,
  nearestPointOnPolygon,
  standBridgeAnchor,
  type Pt,
} from "./jetBridge";

const SQUARE: Pt[] = [
  [0, 0],
  [100, 0],
  [100, 80],
  [0, 80],
];

describe("nearestPointOnPolygon", () => {
  it("punto al sur del cuadrado cae sobre el borde sur", () => {
    const hit = nearestPointOnPolygon([50, -30], SQUARE);
    expect(hit).not.toBeNull();
    expect(hit!.point[0]).toBeCloseTo(50);
    expect(hit!.point[1]).toBeCloseTo(0);
    expect(hit!.dist).toBeCloseTo(30);
  });

  it("esquina: el punto mas cercano es el vertice", () => {
    const hit = nearestPointOnPolygon([130, 120], SQUARE);
    expect(hit!.point).toEqual([100, 80]);
    expect(hit!.dist).toBeCloseTo(50);
  });

  it("poligono degenerado devuelve null", () => {
    expect(nearestPointOnPolygon([0, 0], [[1, 1]])).toBeNull();
  });
});

describe("standBridgeAnchor", () => {
  it("stand a 40 m del edificio tiene rotonda", () => {
    const anchor = standBridgeAnchor([50, -40], [SQUARE]);
    expect(anchor).not.toBeNull();
    expect(anchor![1]).toBeCloseTo(0);
  });

  it("stand a mas de 60 m no tiene puente", () => {
    expect(standBridgeAnchor([50, -80], [SQUARE])).toBeNull();
  });

  it("elige el edificio mas cercano entre varios", () => {
    const other: Pt[] = [
      [200, -20],
      [260, -20],
      [260, 40],
      [200, 40],
    ];
    const anchor = standBridgeAnchor([150, -10], [SQUARE, other]);
    expect(anchor).not.toBeNull();
    // El segundo edificio esta a 50 m al este; el primero a ~51 m: gana el segundo
    expect(anchor![0]).toBeCloseTo(200);
  });
});

describe("doorPosition", () => {
  it("rumbo norte: puerta adelante y a la izquierda (oeste)", () => {
    const [x, y] = doorPosition(0, 0, 0, 40, 2);
    expect(x).toBeCloseTo(-2.4);
    expect(y).toBeCloseTo(12.8);
  });

  it("rumbo este: la izquierda es el norte", () => {
    const [x, y] = doorPosition(0, 0, 90, 40, 2);
    expect(x).toBeCloseTo(12.8);
    expect(y).toBeCloseTo(2.4);
  });

  it("rumbo sur: la izquierda es el este", () => {
    const [x, y] = doorPosition(100, 100, 180, 30, 1.9);
    expect(x).toBeCloseTo(100 + 2.3);
    expect(y).toBeCloseTo(100 - 9.6);
  });
});

describe("bridgePlan", () => {
  it("largo y rumbo entre rotonda y puerta", () => {
    const plan = bridgePlan([0, 0], [0, 25]);
    expect(plan.lengthM).toBeCloseTo(25);
    expect(plan.headingDeg).toBeCloseTo(0);
    const planE = bridgePlan([0, 0], [30, 0]);
    expect(planE.headingDeg).toBeCloseTo(90);
  });
});

describe("JetBridgeFSM", () => {
  it("no se extiende antes de los 10 s de presencia", () => {
    const fsm = new JetBridgeFSM();
    fsm.update(0.5, true, 0);
    fsm.update(0.5, true, 9000);
    expect(fsm.extension).toBe(0);
    expect(fsm.phase()).toBe("retracted");
  });

  it("se extiende en ~1,5 s tras la espera y queda attached", () => {
    const fsm = new JetBridgeFSM();
    fsm.update(0.1, true, 0);
    fsm.update(0.75, true, 10000);
    expect(fsm.extension).toBeCloseTo(0.5);
    expect(fsm.phase()).toBe("extending");
    fsm.update(0.75, true, 11500);
    expect(fsm.extension).toBeCloseTo(1);
    expect(fsm.phase()).toBe("attached");
  });

  it("se retrae cuando el avion deja el stand", () => {
    const fsm = new JetBridgeFSM();
    fsm.update(0.1, true, 0);
    fsm.update(1.5, true, 10000);
    expect(fsm.phase()).toBe("attached");
    fsm.update(0.75, false, 12000);
    expect(fsm.extension).toBeCloseTo(0.5);
    expect(fsm.phase()).toBe("retracting");
    fsm.update(0.75, false, 13000);
    expect(fsm.phase()).toBe("retracted");
  });

  it("presencia interrumpida reinicia la espera", () => {
    const fsm = new JetBridgeFSM();
    fsm.update(0.1, true, 0);
    fsm.update(0.1, false, 5000);
    fsm.update(1.5, true, 6000); // solo 1,5 s de la nueva presencia
    expect(fsm.extension).toBe(0);
  });
});

describe("doorPosition con el factor de tamano de aviones (Fase 8.3)", () => {
  it("los offsets de la puerta escalan linealmente con el factor", () => {
    // El renderer pasa largo y radio ya multiplicados por el factor de
    // dibujo (1,35 en Grande): la puerta tiene que quedar sobre el
    // fuselaje DIBUJADO, no sobre el de escala real.
    const base = doorPosition(500, 500, 30, 40, 2);
    for (const f of [1.35, 1.7]) {
      const scaled = doorPosition(500, 500, 30, 40 * f, 2 * f);
      // El offset longitudinal escala exacto; el lateral es el radio
      // escalado MAS el margen fijo de 0,4 m (DOOR_EXTRA_M es una
      // holgura, no parte del fuselaje: no escala). La diferencia
      // contra el escalado puro es 0,4*(f-1) repartida por el rumbo.
      expect(Math.abs(scaled[0] - 500 - (base[0] - 500) * f)).toBeLessThan(0.3);
      expect(Math.abs(scaled[1] - 500 - (base[1] - 500) * f)).toBeLessThan(0.3);
      const dist = Math.hypot(scaled[0] - 500, scaled[1] - 500);
      const baseDist = Math.hypot(base[0] - 500, base[1] - 500);
      expect(dist).toBeGreaterThan(baseDist * f - 0.4);
      expect(dist).toBeLessThan(baseDist * f + 0.01);
    }
  });
});

describe("alcance fisico del puente (Fase 36)", () => {
  // Un A321 (44,5 m, radio 2) con el factor Grande (1,35): la puerta
  // esperada sale de la pose del stand; la real, de donde el avion
  // esta de verdad. La guarda compara ambas.
  const L = 44.5;
  const RAD = 2;
  const SF = 1.35;
  const poses = [{ x: -20, y: 0, headingDeg: 270 }];

  it("la puerta esperada es la del avion bien estacionado en la pose", () => {
    const out: Pt = [0, 0];
    expectedDoorAtStand(-20, 0, 270, L, RAD, SF, out);
    // Centro = marca - dir(270)*0,36*L*SF: dir = (-1, 0) -> centro a
    // 21,6 m al ESTE de la marca; la puerta va 0,32*L*SF hacia el
    // morro (oeste) y el radio+0,4 a la izquierda (sur, rumbo oeste).
    const door = doorPosition(-20 + 0.36 * L * SF, 0, 270, L * SF, RAD * SF);
    expect(out[0]).toBeCloseTo(door[0]);
    expect(out[1]).toBeCloseTo(door[1]);
  });

  it("avion en la pose: desviacion ~0, el puente puede conectar", () => {
    const door = doorPosition(-20 + 0.36 * L * SF, 0, 270, L * SF, RAD * SF);
    const dev = minDoorDeviation(door, poses, L, RAD, SF);
    expect(dev).toBeLessThan(0.01);
    expect(dev).toBeLessThanOrEqual(BRIDGE_DOOR_REACH_M);
  });

  it("avion detenido en la taxilane (58 m al este, rumbo norte): desviacion enorme", () => {
    // Centro dibujado del avion en la lane: su punto reportado (38,0)
    // es el tren de morro; el centro va 0,36*L*SF atras del rumbo 0.
    const cx = 38;
    const cy = 0 - 0.36 * L * SF;
    const door = doorPosition(cx, cy, 0, L * SF, RAD * SF);
    const dev = minDoorDeviation(door, poses, L, RAD, SF);
    expect(dev).toBeGreaterThan(40);
    expect(dev).toBeGreaterThan(BRIDGE_DOOR_REACH_M);
  });

  it("poses sin rumbo no prueban alcance: desviacion infinita", () => {
    const door = doorPosition(0, 0, 270, L * SF, RAD * SF);
    expect(minDoorDeviation(door, [{ x: -20, y: 0, headingDeg: null }], L, RAD, SF)).toBe(Infinity);
  });
});
