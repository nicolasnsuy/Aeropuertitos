import { describe, expect, it } from "vitest";
import {
  SEPARATION,
  enforceGroundSeparation,
  type SeparationItem,
} from "./traffic";

// ------------------------------------------------------------------
// Fase 19, items 3c/4: separacion minima en tierra. Largo tipico de
// narrowbody 40 m; con el factor Grande (1,35) la distancia minima
// entre centros es (40+40)/2*1,35 + 10 = 64 m.
// ------------------------------------------------------------------

function item(
  x: number,
  y: number,
  partial: Partial<SeparationItem> = {}
): SeparationItem {
  return {
    x,
    y,
    headingDeg: 90, // al este
    speedMs: 5,
    ground: true,
    parked: false,
    pushback: false,
    lengthM: 40,
    ...partial,
  };
}

const NEED = 40 * 1.35 + SEPARATION.GAP_M; // 64

describe("traffic: cola de despegue", () => {
  it("tres aviones pegados salen con el hueco minimo al factor 1,35", () => {
    const items = [item(0, 0), item(30, 0), item(60, 0)];
    enforceGroundSeparation(items, 1.35);
    // El lider no se mueve; los seguidores se retienen en cadena.
    expect(items[2].x).toBe(60);
    expect(items[1].x - items[0].x).toBeGreaterThanOrEqual(NEED - 1e-9);
    expect(items[2].x - items[1].x).toBeGreaterThanOrEqual(NEED - 1e-9);
    // Nadie avanzo ni se corrio de lado.
    expect(items[0].x).toBeLessThanOrEqual(0);
    expect(items[1].x).toBeLessThanOrEqual(30);
    for (const it of items) expect(it.y).toBeCloseTo(0, 9);
  });

  it("con el hueco ya suficiente no se toca nada (la retencion se suelta)", () => {
    const items = [item(0, 0), item(70, 0), item(150, 0)];
    const applied = enforceGroundSeparation(items, 1.35);
    expect(applied).toBe(0);
    expect(items.map((i) => i.x)).toEqual([0, 70, 150]);
  });

  it("al avanzar el lider, el seguidor retenido vuelve a su posicion muestreada", () => {
    const items = [item(0, 0), item(30, 0)];
    enforceGroundSeparation(items, 1.35);
    expect(items[0].x).toBeLessThan(0);
    // Frame siguiente: el lider avanzo 50 m; las muestras nuevas ya
    // traen el hueco y la pasada no retiene a nadie.
    const next = [item(0, 0), item(80, 0)];
    expect(enforceGroundSeparation(next, 1.35)).toBe(0);
    expect(next[0].x).toBe(0);
  });

  it("el factor de tamanio manda: a escala real el hueco pedido es menor", () => {
    const items = [item(0, 0), item(52, 0)];
    // A 1,0 el minimo es 40 + 10 = 50 < 52: sin retencion.
    expect(enforceGroundSeparation(items, 1)).toBe(0);
    // A 1,35 el minimo es 64 > 52: retiene.
    const items2 = [item(0, 0), item(52, 0)];
    expect(enforceGroundSeparation(items2, 1.35)).toBeGreaterThan(0);
    expect(items2[1].x - items2[0].x).toBeGreaterThanOrEqual(NEED - 1e-9);
  });
});

describe("traffic: exenciones y geometria", () => {
  it("estacionados en stand exentos: dos puertas vecinas no se empujan", () => {
    const items = [
      item(0, 0, { parked: true, speedMs: 0 }),
      item(25, 0, { parked: true, speedMs: 0 }),
    ];
    expect(enforceGroundSeparation(items, 1.35)).toBe(0);
    expect(items[0].x).toBe(0);
  });

  it("un avion en pushback no retiene ni es retenido", () => {
    const items = [item(0, 0, { pushback: true }), item(20, 0)];
    expect(enforceGroundSeparation(items, 1.35)).toBe(0);
  });

  it("en el aire no aplica", () => {
    const items = [
      item(0, 0, { ground: false, speedMs: 70 }),
      item(20, 0, { ground: false, speedMs: 70 }),
    ];
    expect(enforceGroundSeparation(items, 1.35)).toBe(0);
  });

  it("rumbos cruzados o calle paralela lejana: no es una cola", () => {
    const crossing = [item(0, 0), item(20, 0, { headingDeg: 0 })];
    expect(enforceGroundSeparation(crossing, 1.35)).toBe(0);
    const parallel = [item(0, 0), item(20, 25)]; // 25 m lateral
    expect(enforceGroundSeparation(parallel, 1.35)).toBe(0);
  });

  it("rapido (carrera de despegue) queda fuera del regimen", () => {
    const items = [
      item(0, 0, { speedMs: 45 }),
      item(50, 0, { speedMs: 45 }),
    ];
    expect(enforceGroundSeparation(items, 1.35)).toBe(0);
  });
});
