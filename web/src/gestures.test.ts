import { describe, expect, it } from "vitest";
import {
  GestureTracker,
  clampScale,
  isTap,
  pairAngleDeg,
  pinchView,
  twistDeltaDeg,
  zoomAtPoint,
  DOUBLE_TAP_ZOOM_FACTOR,
} from "./gestures";
import { screenToWorld, worldToScreen, type ViewState } from "./view";

const W = 1000;
const H = 800;
const view = (over: Partial<ViewState> = {}): ViewState => ({
  cx: 1000,
  cy: -500,
  scale: 0.1,
  tilt: true,
  ...over,
});

describe("isTap", () => {
  it("acepta toques cortos y quietos", () => {
    expect(isTap(0, 0)).toBe(true);
    expect(isTap(10.9, 299)).toBe(true);
  });
  it("rechaza arrastres y toques largos", () => {
    expect(isTap(11, 100)).toBe(false);
    expect(isTap(2, 300)).toBe(false);
    expect(isTap(40, 500)).toBe(false);
  });
});

describe("zoomAtPoint", () => {
  it("el punto de mundo bajo el ancla no se mueve (inclinada y cenital)", () => {
    for (const tilt of [true, false]) {
      const v = view({ tilt });
      const [wx, wy] = screenToWorld(300, 250, v, W, H);
      const z = zoomAtPoint(v, 300, 250, 1.6, W, H);
      const [sx, sy] = worldToScreen(wx, wy, z, W, H);
      expect(sx).toBeCloseTo(300, 6);
      expect(sy).toBeCloseTo(250, 6);
      expect(z.scale).toBeCloseTo(0.16, 9);
    }
  });
  it("respeta los limites de escala", () => {
    expect(zoomAtPoint(view(), 500, 400, 1000, W, H).scale).toBe(2.5);
    expect(zoomAtPoint(view(), 500, 400, 0.0001, W, H).scale).toBe(0.012);
  });
});

describe("clampScale con piso de escena (Fase 39)", () => {
  it("sin piso conserva el comportamiento histórico", () => {
    expect(clampScale(0.05)).toBeCloseTo(0.05);
    expect(clampScale(0.001)).toBeCloseTo(0.012);
    expect(clampScale(99)).toBeCloseTo(2.5);
  });
  it("el piso de escena frena el alejamiento y no toca el acercamiento", () => {
    expect(clampScale(0.05, 0.115)).toBeCloseTo(0.115);
    expect(clampScale(0.115, 0.115)).toBeCloseTo(0.115);
    expect(clampScale(0.4, 0.115)).toBeCloseTo(0.4);
  });
  it("un piso inválido o menor al global se ignora; uno gigante no bloquea el zoom", () => {
    expect(clampScale(0.05, 0)).toBeCloseTo(0.05);
    expect(clampScale(0.05, NaN)).toBeCloseTo(0.05);
    expect(clampScale(0.05, 0.004)).toBeCloseTo(0.05);
    expect(clampScale(0.5, 99)).toBeCloseTo(2.5);
  });
  it("zoomAtPoint respeta el piso y el ancla no se mueve ni en el tope", () => {
    const v = view({ scale: 0.2 });
    const [wx, wy] = screenToWorld(300, 250, v, W, H);
    const z = zoomAtPoint(v, 300, 250, 0.0001, W, H, 0.115);
    expect(z.scale).toBeCloseTo(0.115);
    const [sx, sy] = worldToScreen(wx, wy, z, W, H);
    expect(sx).toBeCloseTo(300);
    expect(sy).toBeCloseTo(250);
  });
});

describe("pinchView", () => {
  it("invariante: el mundo bajo el punto medio anterior queda bajo el nuevo", () => {
    const v = view();
    const prevMid = { x: 420, y: 380 };
    const nextMid = { x: 455, y: 350 };
    const [wx, wy] = screenToWorld(prevMid.x, prevMid.y, v, W, H);
    const r = pinchView(v, prevMid, 120, nextMid, 210, W, H);
    const [sx, sy] = worldToScreen(wx, wy, r, W, H);
    expect(sx).toBeCloseTo(nextMid.x, 6);
    expect(sy).toBeCloseTo(nextMid.y, 6);
    // la escala crece por el cociente de distancias
    expect(r.scale).toBeCloseTo(0.1 * (210 / 120), 9);
  });
  it("pinza que se cierra aleja; distancia cero no rompe", () => {
    const v = view();
    const mid = { x: 500, y: 400 };
    expect(pinchView(v, mid, 200, mid, 100, W, H).scale).toBeCloseTo(0.05, 9);
    expect(pinchView(v, mid, 0, mid, 100, W, H).scale).toBeCloseTo(0.1, 9);
  });
});

describe("GestureTracker: pan con un puntero", () => {
  it("devuelve deltas desde la ultima posicion", () => {
    const g = new GestureTracker();
    g.down(1, 100, 100, 0);
    expect(g.move(1, 110, 96)).toEqual({ type: "pan", dx: 10, dy: -4 });
    expect(g.move(1, 105, 100)).toEqual({ type: "pan", dx: -5, dy: 4 });
    expect(g.activeCount).toBe(1);
  });
  it("ignora punteros desconocidos", () => {
    const g = new GestureTracker();
    expect(g.move(99, 0, 0)).toBeNull();
    expect(g.up(99, 0)).toBeNull();
  });
});

describe("GestureTracker: tap y doble tap", () => {
  it("tap simple al soltar quieto y rapido", () => {
    const g = new GestureTracker();
    g.down(1, 200, 200, 1000);
    expect(g.up(1, 1150)).toEqual({ x: 200, y: 200, doubleTap: false });
  });
  it("arrastre no es tap (discriminacion tap vs drag)", () => {
    const g = new GestureTracker();
    g.down(1, 200, 200, 0);
    g.move(1, 260, 200);
    expect(g.up(1, 120)).toBeNull();
  });
  it("toque largo no es tap", () => {
    const g = new GestureTracker();
    g.down(1, 200, 200, 0);
    expect(g.up(1, 450)).toBeNull();
  });
  it("segundo tap cercano y rapido es doble tap; el tercero vuelve a simple", () => {
    const g = new GestureTracker();
    g.down(1, 200, 200, 0);
    expect(g.up(1, 100)?.doubleTap).toBe(false);
    g.down(1, 210, 205, 300);
    expect(g.up(1, 400)?.doubleTap).toBe(true);
    g.down(1, 205, 200, 600);
    expect(g.up(1, 700)?.doubleTap).toBe(false);
  });
  it("tap lejos del anterior no es doble tap", () => {
    const g = new GestureTracker();
    g.down(1, 100, 100, 0);
    g.up(1, 100);
    g.down(1, 600, 600, 200);
    expect(g.up(1, 300)?.doubleTap).toBe(false);
  });
});

describe("GestureTracker: pinza con dos punteros", () => {
  it("el move con dos activos es pinch con puntos medios y distancias", () => {
    const g = new GestureTracker();
    g.down(1, 100, 100, 0);
    g.down(2, 300, 100, 10);
    const m = g.move(2, 340, 100);
    expect(m?.type).toBe("pinch");
    if (m?.type === "pinch") {
      expect(m.prevDist).toBeCloseTo(200, 9);
      expect(m.nextDist).toBeCloseTo(240, 9);
      expect(m.prevMid).toEqual({ x: 200, y: 100 });
      expect(m.nextMid).toEqual({ x: 220, y: 100 });
    }
  });
  it("el pan de dos dedos sale del movimiento del punto medio", () => {
    // Ambos dedos se desplazan +20 en x, de a uno por vez (como llegan
    // los eventos reales). Cada move individual es una pinza (al mover
    // un solo dedo la distancia cambia un poco), pero el efecto
    // compuesto de aplicar ambas con pinchView es un pan puro: el
    // punto de mundo bajo el punto medio inicial termina bajo el punto
    // medio desplazado +20, y la escala vuelve a la original.
    const g = new GestureTracker();
    g.down(1, 100, 100, 0);
    g.down(2, 300, 100, 0);
    const v0 = view();
    const [wx, wy] = screenToWorld(200, 100, v0, W, H);
    let v = v0;
    for (const m of [g.move(1, 120, 100), g.move(2, 320, 100)]) {
      expect(m?.type).toBe("pinch");
      if (m?.type === "pinch") {
        v = pinchView(v, m.prevMid, m.prevDist, m.nextMid, m.nextDist, W, H);
      }
    }
    const [sx, sy] = worldToScreen(wx, wy, v, W, H);
    expect(sx).toBeCloseTo(220, 6);
    expect(sy).toBeCloseTo(100, 6);
    expect(v.scale).toBeCloseTo(v0.scale, 9);
  });
  it("soltar un dedo de la pinza no genera tap; el que queda sigue en pan", () => {
    const g = new GestureTracker();
    g.down(1, 100, 100, 0);
    g.down(2, 300, 100, 10);
    g.move(2, 360, 100);
    expect(g.up(2, 100)).toBeNull(); // quedaba otro dedo: no es tap
    expect(g.activeCount).toBe(1);
    expect(g.move(1, 90, 100)).toEqual({ type: "pan", dx: -10, dy: 0 });
  });
  it("pointercancel baja el puntero sin tap", () => {
    const g = new GestureTracker();
    g.down(1, 100, 100, 0);
    g.cancel(1);
    expect(g.activeCount).toBe(0);
    expect(g.up(1, 50)).toBeNull();
  });
});

describe("constantes", () => {
  it("el doble tap acerca un paso razonable", () => {
    expect(DOUBLE_TAP_ZOOM_FACTOR).toBeGreaterThan(1);
    expect(DOUBLE_TAP_ZOOM_FACTOR).toBeLessThan(2);
  });
});

describe("twist de dos dedos (Fase 9)", () => {
  it("pairAngleDeg mide el angulo en pantalla (horario positivo)", () => {
    expect(pairAngleDeg({ x: 0, y: 0 }, { x: 10, y: 0 })).toBeCloseTo(0);
    // Hacia abajo en pantalla = +90 (horario visto en pantalla).
    expect(pairAngleDeg({ x: 0, y: 0 }, { x: 0, y: 10 })).toBeCloseTo(90);
    expect(pairAngleDeg({ x: 0, y: 0 }, { x: -10, y: 0 })).toBeCloseTo(180);
    expect(pairAngleDeg({ x: 0, y: 0 }, { x: 0, y: -10 })).toBeCloseTo(-90);
  });
  it("twistDeltaDeg toma el camino corto y cruza el borde sin saltar", () => {
    expect(twistDeltaDeg(10, 40)).toBe(30);
    expect(twistDeltaDeg(40, 10)).toBe(-30);
    expect(twistDeltaDeg(170, -170)).toBe(20);
    expect(twistDeltaDeg(-170, 170)).toBe(-20);
    expect(twistDeltaDeg(0, 180)).toBe(180);
  });
  it("la pinza separa distancia (zoom) de angulo (twist): girar sin acercar no cambia la distancia", () => {
    // Dos dedos horizontales; el segundo gira 45 grados alrededor del
    // primero manteniendo la distancia: la pinza reporta la misma
    // distancia y un twist de +45.
    const g = new GestureTracker();
    g.down(1, 100, 100, 0);
    g.down(2, 300, 100, 10);
    const d = 200;
    const m = g.move(2, 100 + d * Math.SQRT1_2, 100 + d * Math.SQRT1_2);
    expect(m?.type).toBe("pinch");
    if (m?.type === "pinch") {
      expect(m.nextDist).toBeCloseTo(m.prevDist, 6);
      expect(twistDeltaDeg(m.prevAngleDeg, m.nextAngleDeg)).toBeCloseTo(45, 6);
    }
  });
  it("una pinza pura (sin giro) reporta twist cero", () => {
    const g = new GestureTracker();
    g.down(1, 100, 100, 0);
    g.down(2, 300, 100, 10);
    const m = g.move(2, 380, 100);
    expect(m?.type).toBe("pinch");
    if (m?.type === "pinch") {
      expect(twistDeltaDeg(m.prevAngleDeg, m.nextAngleDeg)).toBeCloseTo(0, 9);
      expect(m.nextDist).toBeGreaterThan(m.prevDist);
    }
  });
});
