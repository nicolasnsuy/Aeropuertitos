import { describe, expect, it } from "vitest";
import {
  CENITAL_ORBIT,
  DEFAULT_ORBIT,
  ORBIT_STEP_DEG,
  ORBIT_TILT_MAX,
  ORBIT_TILT_MIN,
  angleDeltaDeg,
  applyAzimuthDelta,
  applyTiltDelta,
  effectiveOrbit,
  groundFootprintCorners,
  groundFootprintRect,
  isDefaultOrbit,
  normalizeAzimuth,
  orbitFromDrag,
  panDeltaOrbit,
  resetOrbit,
  rotateOrbitStep,
  sanitizeOrbit,
  screenToWorldOrbit,
  worldToScreenOrbit,
  zoomAtPointOrbit,
  type OrbitState,
} from "./cameraOrbit";
import { TILT_FACTOR, screenToWorld, worldToScreen, type ViewState } from "../view";
import { zoomAtPoint } from "../gestures";

const W = 1000;
const H = 800;
const view = { cx: 1200, cy: -800, scale: 0.12 };
const orbit = (over: Partial<OrbitState> = {}): OrbitState => ({
  ...DEFAULT_ORBIT,
  ...over,
});

describe("normalizeAzimuth", () => {
  it("mantiene el rango (-180, 180]", () => {
    expect(normalizeAzimuth(0)).toBe(0);
    expect(normalizeAzimuth(180)).toBe(180);
    expect(normalizeAzimuth(-180)).toBe(180);
    expect(normalizeAzimuth(270)).toBe(-90);
    expect(normalizeAzimuth(-270)).toBe(90);
    expect(normalizeAzimuth(540)).toBe(180);
    expect(normalizeAzimuth(-540)).toBe(180);
    expect(normalizeAzimuth(45.5)).toBeCloseTo(45.5);
  });
  it("no finito cae a 0", () => {
    expect(normalizeAzimuth(NaN)).toBe(0);
    expect(normalizeAzimuth(Infinity)).toBe(0);
  });
});

describe("transiciones de orbita", () => {
  it("applyAzimuthDelta envuelve al cruzar 180", () => {
    expect(applyAzimuthDelta(orbit({ azimuthDeg: 170 }), 30).azimuthDeg).toBe(-160);
    expect(applyAzimuthDelta(orbit({ azimuthDeg: -170 }), -30).azimuthDeg).toBe(160);
  });
  it("applyTiltDelta clampea al rango [0,30; 0,85]", () => {
    expect(applyTiltDelta(orbit(), 10).tiltFactor).toBe(ORBIT_TILT_MAX);
    expect(applyTiltDelta(orbit(), -10).tiltFactor).toBe(ORBIT_TILT_MIN);
    expect(applyTiltDelta(orbit(), 0.1).tiltFactor).toBeCloseTo(TILT_FACTOR + 0.1);
  });
  it("rotateOrbitStep gira de a 15 grados y envuelve", () => {
    expect(ORBIT_STEP_DEG).toBe(15);
    expect(rotateOrbitStep(orbit(), 1).azimuthDeg).toBe(15);
    expect(rotateOrbitStep(orbit(), -2).azimuthDeg).toBe(-30);
    expect(rotateOrbitStep(orbit({ azimuthDeg: 175 }), 1).azimuthDeg).toBe(-170);
  });
  it("orbitFromDrag: horizontal gira, vertical inclina, ambos clampean", () => {
    const o = orbitFromDrag(orbit(), 100, 0);
    expect(o.azimuthDeg).toBeGreaterThan(0);
    expect(o.tiltFactor).toBe(TILT_FACTOR);
    const up = orbitFromDrag(orbit(), 0, -100);
    expect(up.tiltFactor).toBeGreaterThan(TILT_FACTOR);
    expect(up.azimuthDeg).toBe(0);
    const down = orbitFromDrag(orbit(), 0, 100);
    expect(down.tiltFactor).toBeLessThan(TILT_FACTOR);
    expect(orbitFromDrag(orbit(), 0, -100000).tiltFactor).toBe(ORBIT_TILT_MAX);
    expect(orbitFromDrag(orbit(), 0, 100000).tiltFactor).toBe(ORBIT_TILT_MIN);
  });
  it("resetOrbit e isDefaultOrbit", () => {
    expect(resetOrbit()).toEqual(DEFAULT_ORBIT);
    expect(isDefaultOrbit(orbit())).toBe(true);
    expect(isDefaultOrbit(orbit({ azimuthDeg: 30 }))).toBe(false);
    expect(isDefaultOrbit(orbit({ tiltFactor: 0.7 }))).toBe(false);
    expect(isDefaultOrbit(resetOrbit())).toBe(true);
  });
  it("sanitizeOrbit corrige cualquier entrada rota al rango o al default", () => {
    expect(sanitizeOrbit(null)).toEqual(DEFAULT_ORBIT);
    expect(sanitizeOrbit(undefined)).toEqual(DEFAULT_ORBIT);
    expect(sanitizeOrbit({ azimuthDeg: NaN, tiltFactor: NaN })).toEqual(DEFAULT_ORBIT);
    expect(sanitizeOrbit({ azimuthDeg: 999, tiltFactor: 5 })).toEqual({
      azimuthDeg: -81,
      tiltFactor: ORBIT_TILT_MAX,
    });
    expect(sanitizeOrbit(orbit({ azimuthDeg: 40, tiltFactor: 0.4 }))).toEqual({
      azimuthDeg: 40,
      tiltFactor: 0.4,
    });
  });
  it("angleDeltaDeg toma el camino corto", () => {
    expect(angleDeltaDeg(350, 10)).toBe(20);
    expect(angleDeltaDeg(10, 350)).toBe(-20);
    expect(angleDeltaDeg(0, 180)).toBe(180);
    expect(angleDeltaDeg(0, -180)).toBe(180);
  });
});

describe("proyeccion con orbita", () => {
  it("en default coincide EXACTO con worldToScreen/screenToWorld del motor 2D (inclinada)", () => {
    const v2d: ViewState = { ...view, tilt: true };
    for (const [x, y] of [[0, 0], [1200, -800], [-3400, 2100], [5600, -4300]] as const) {
      const a = worldToScreenOrbit(x, y, view, orbit(), W, H);
      const b = worldToScreen(x, y, v2d, W, H);
      expect(a[0]).toBeCloseTo(b[0], 9);
      expect(a[1]).toBeCloseTo(b[1], 9);
    }
    for (const [sx, sy] of [[0, 0], [500, 400], [999, 799]] as const) {
      const a = screenToWorldOrbit(sx, sy, view, orbit(), W, H);
      const b = screenToWorld(sx, sy, v2d, W, H);
      expect(a[0]).toBeCloseTo(b[0], 9);
      expect(a[1]).toBeCloseTo(b[1], 9);
    }
  });
  it("ida y vuelta exacta con orbita libre", () => {
    const o = orbit({ azimuthDeg: 63, tiltFactor: 0.38 });
    for (const [x, y] of [[0, 0], [1200, -800], [-2000, 1500]] as const) {
      const [sx, sy] = worldToScreenOrbit(x, y, view, o, W, H);
      const [wx, wy] = screenToWorldOrbit(sx, sy, view, o, W, H);
      expect(wx).toBeCloseTo(x, 6);
      expect(wy).toBeCloseTo(y, 6);
    }
  });
  it("con acimut +90 el norte del centro cae a la derecha, a la altura del centro", () => {
    const o = orbit({ azimuthDeg: 90 });
    const [sx, sy] = worldToScreenOrbit(view.cx, view.cy + 1000, view, o, W, H);
    expect(sx).toBeGreaterThan(W / 2);
    expect(sy).toBeCloseTo(H / 2, 6);
    // Y el este cae abajo (la escena giro horaria en pantalla).
    const [ex, ey] = worldToScreenOrbit(view.cx + 1000, view.cy, view, o, W, H);
    expect(ex).toBeCloseTo(W / 2, 6);
    expect(ey).toBeGreaterThan(H / 2);
  });
  it("panDeltaOrbit en default reproduce la aritmetica clasica de pan", () => {
    const d = panDeltaOrbit(40, -25, view, orbit());
    expect(d.dx).toBeCloseTo(40 / view.scale, 9);
    expect(d.dy).toBeCloseTo(25 / (view.scale * TILT_FACTOR), 9);
  });
  it("zoomAtPointOrbit: el punto bajo el ancla no se mueve (default y girado)", () => {
    for (const o of [orbit(), orbit({ azimuthDeg: -35, tiltFactor: 0.7 }), orbit({ azimuthDeg: 120, tiltFactor: 0.32 })]) {
      const [wx, wy] = screenToWorldOrbit(300, 620, view, o, W, H);
      const z = zoomAtPointOrbit(view, o, 300, 620, 1.7, W, H);
      const [sx, sy] = worldToScreenOrbit(wx, wy, z, o, W, H);
      expect(sx).toBeCloseTo(300, 6);
      expect(sy).toBeCloseTo(620, 6);
    }
  });
  it("zoomAtPointOrbit en default coincide con zoomAtPoint clasico", () => {
    const v2d: ViewState = { ...view, tilt: true };
    const a = zoomAtPointOrbit(view, orbit(), 250, 700, 1.45, W, H);
    const b = zoomAtPoint(v2d, 250, 700, 1.45, W, H);
    expect(a.cx).toBeCloseTo(b.cx, 9);
    expect(a.cy).toBeCloseTo(b.cy, 9);
    expect(a.scale).toBeCloseTo(b.scale, 12);
  });
  it("zoomAtPointOrbit con piso de escena: alejar repetido nunca baja del piso (Fase 39)", () => {
    let v = { ...view, scale: 0.5 };
    for (let i = 0; i < 30; i++) {
      v = zoomAtPointOrbit(v, orbit(), 500, 400, 0.5, W, H, 0.115);
      expect(v.scale).toBeGreaterThanOrEqual(0.115);
    }
    expect(v.scale).toBeCloseTo(0.115);
    // Acercar desde el piso sigue libre.
    const z = zoomAtPointOrbit(v, orbit(), 500, 400, 2, W, H, 0.115);
    expect(z.scale).toBeCloseTo(0.23);
    // Sin piso, el alejamiento llega al mínimo global de siempre.
    let libre = { ...view, scale: 0.5 };
    for (let i = 0; i < 30; i++) libre = zoomAtPointOrbit(libre, orbit(), 500, 400, 0.5, W, H);
    expect(libre.scale).toBeCloseTo(0.012);
  });
});

describe("huella de suelo (tiles)", () => {
  it("en default la huella es el rectangulo alineado clasico", () => {
    const v2d: ViewState = { ...view, tilt: true };
    const rect = groundFootprintRect(view, orbit(), W, H);
    const corners = [
      screenToWorld(0, 0, v2d, W, H),
      screenToWorld(W, 0, v2d, W, H),
      screenToWorld(0, H, v2d, W, H),
      screenToWorld(W, H, v2d, W, H),
    ];
    expect(rect.minX).toBeCloseTo(Math.min(...corners.map((c) => c[0])), 9);
    expect(rect.maxX).toBeCloseTo(Math.max(...corners.map((c) => c[0])), 9);
    expect(rect.minY).toBeCloseTo(Math.min(...corners.map((c) => c[1])), 9);
    expect(rect.maxY).toBeCloseTo(Math.max(...corners.map((c) => c[1])), 9);
  });
  it("las esquinas de la huella reproyectan a las esquinas de pantalla (rombo a 45 grados)", () => {
    const o = orbit({ azimuthDeg: 45, tiltFactor: 0.5 });
    const corners = groundFootprintCorners(view, o, W, H);
    const screenCorners: [number, number][] = [[0, 0], [W, 0], [0, H], [W, H]];
    corners.forEach(([x, y], i) => {
      const [sx, sy] = worldToScreenOrbit(x, y, view, o, W, H);
      expect(sx).toBeCloseTo(screenCorners[i][0], 6);
      expect(sy).toBeCloseTo(screenCorners[i][1], 6);
    });
    // A 45 grados la huella NO es el rectangulo alineado: su caja
    // envolvente es mas ancha que la clasica en X (el rombo se abre).
    const classic = groundFootprintRect(view, orbit(), W, H);
    const rotated = groundFootprintRect(view, o, W, H);
    expect(rotated.maxX - rotated.minX).toBeGreaterThan(classic.maxX - classic.minX);
  });
  it("girar 180 grados da la misma caja que sin girar", () => {
    const a = groundFootprintRect(view, orbit(), W, H);
    const b = groundFootprintRect(view, orbit({ azimuthDeg: 180, tiltFactor: TILT_FACTOR }), W, H);
    expect(b.minX).toBeCloseTo(a.minX, 6);
    expect(b.maxX).toBeCloseTo(a.maxX, 6);
    expect(b.minY).toBeCloseTo(a.minY, 6);
    expect(b.maxY).toBeCloseTo(a.maxY, 6);
  });
});

describe("orbita cenital (Fase 20)", () => {
  it("CENITAL_ORBIT es la vertical norte arriba: factor 1 (elevacion 90) y acimut 0", () => {
    expect(CENITAL_ORBIT.tiltFactor).toBe(1);
    expect(CENITAL_ORBIT.azimuthDeg).toBe(0);
    // Fuera del clamp de la orbita del usuario A PROPOSITO: es un
    // valor sintetico del renderer, no un estado editable.
    expect(CENITAL_ORBIT.tiltFactor).toBeGreaterThan(ORBIT_TILT_MAX);
  });

  it("effectiveOrbit: cenital ignora la orbita del usuario; inclinada la devuelve tal cual", () => {
    const user = orbit({ azimuthDeg: 120, tiltFactor: 0.4 });
    expect(effectiveOrbit(user, true)).toBe(CENITAL_ORBIT);
    expect(effectiveOrbit(user, false)).toBe(user);
    // La del usuario no se muta al pasar por la cenital.
    expect(user.azimuthDeg).toBe(120);
    expect(user.tiltFactor).toBe(0.4);
  });

  it("la proyeccion cenital coincide EXACTO con worldToScreen del motor 2D (cenital)", () => {
    const v2d: ViewState = { ...view, tilt: false };
    for (const [x, y] of [[1200, -800], [0, 0], [2500, -300], [-400, -1600], [35998, -11331]] as const) {
      const [sx1, sy1] = worldToScreenOrbit(x, y, view, CENITAL_ORBIT, W, H);
      const [sx2, sy2] = worldToScreen(x, y, v2d, W, H);
      expect(sx1).toBeCloseTo(sx2, 9);
      expect(sy1).toBeCloseTo(sy2, 9);
      const [wx, wy] = screenToWorldOrbit(sx1, sy1, view, CENITAL_ORBIT, W, H);
      expect(wx).toBeCloseTo(x, 6);
      expect(wy).toBeCloseTo(y, 6);
    }
  });

  it("cenital es norte arriba: el norte sube en pantalla y el este va a la derecha, sin compresion", () => {
    const [sxN, syN] = worldToScreenOrbit(view.cx, view.cy + 100, view, CENITAL_ORBIT, W, H);
    expect(sxN).toBeCloseTo(W / 2, 9);
    expect(syN).toBeCloseTo(H / 2 - 100 * view.scale, 6);
    const [sxE, syE] = worldToScreenOrbit(view.cx + 100, view.cy, view, CENITAL_ORBIT, W, H);
    expect(sxE).toBeCloseTo(W / 2 + 100 * view.scale, 6);
    expect(syE).toBeCloseTo(H / 2, 9);
  });

  it("la huella cenital es el rectangulo alineado sin compresion vertical", () => {
    const r = groundFootprintRect(view, CENITAL_ORBIT, W, H);
    expect(r.maxX - r.minX).toBeCloseTo(W / view.scale, 6);
    expect(r.maxY - r.minY).toBeCloseTo(H / view.scale, 6);
    expect((r.minX + r.maxX) / 2).toBeCloseTo(view.cx, 6);
    expect((r.minY + r.maxY) / 2).toBeCloseTo(view.cy, 6);
  });

  it("pan y zoom cenitales son la cuenta clasica: el punto anclado no se mueve", () => {
    const d = panDeltaOrbit(40, -25, view, CENITAL_ORBIT);
    expect(d.dx).toBeCloseTo(40 / view.scale, 6);
    expect(d.dy).toBeCloseTo(25 / view.scale, 6);
    const z = zoomAtPointOrbit(view, CENITAL_ORBIT, 300, 200, 1.6, W, H);
    const [wx, wy] = screenToWorldOrbit(300, 200, view, CENITAL_ORBIT, W, H);
    const [bx, by] = screenToWorldOrbit(300, 200, z, CENITAL_ORBIT, W, H);
    expect(bx).toBeCloseTo(wx, 6);
    expect(by).toBeCloseTo(wy, 6);
  });
});
