import { describe, expect, it } from "vitest";
import { createFixGateState, gateFix } from "./fixGate";
import type { MotionFix } from "./motion";

const KT = 0.514444;
const TAXI_KT = 6.5 / KT; // rodaje a 6,5 m/s

function fix(x: number, y: number, gsKt: number | null = TAXI_KT, ground = true): MotionFix {
  return { x, y, altFt: 0, ground, gsKt, trackDeg: 90, vrFpm: 0 };
}

describe("fixGate (Fase 40): puerta de cordura de fixes en tierra", () => {
  it("el rodaje normal entra siempre (desplazamientos de ~32 m por intervalo)", () => {
    const g = createFixGateState();
    for (let i = 0; i < 6; i++) {
      expect(gateFix(g, fix(32.5 * i, 0), i * 5000)).toBe(true);
    }
    expect(g.hasPend).toBe(false);
  });

  it("un spike lateral solitario de 70 m queda retenido y el siguiente fix bueno entra", () => {
    const g = createFixGateState();
    expect(gateFix(g, fix(0, 0), 0)).toBe(true);
    expect(gateFix(g, fix(32.5, 0), 5000)).toBe(true);
    // Spike: el feed salta 70 m de costado con el velocimetro en rodaje.
    expect(gateFix(g, fix(65, 70), 10000)).toBe(false);
    expect(g.hasPend).toBe(true);
    // El siguiente vuelve a la trayectoria: entra y el sospechoso se olvida.
    expect(gateFix(g, fix(97.5, 0), 15000)).toBe(true);
    expect(g.hasPend).toBe(false);
    expect(gateFix(g, fix(130, 0), 20000)).toBe(true);
  });

  it("un salto que persiste se confirma como real (readquisicion)", () => {
    const g = createFixGateState();
    expect(gateFix(g, fix(0, 0), 0)).toBe(true);
    expect(gateFix(g, fix(32.5, 0), 5000)).toBe(true);
    // Salto de ~96 m que la velocidad no explica: retenido.
    expect(gateFix(g, fix(120, 40), 10000)).toBe(false);
    // El siguiente cae a 11 m del sospechoso: era el avion de verdad.
    expect(gateFix(g, fix(130, 45), 15000)).toBe(true);
    expect(g.hasPend).toBe(false);
  });

  it("tras 30 s sin aceptados entra lo que venga (oclusion larga)", () => {
    const g = createFixGateState();
    expect(gateFix(g, fix(0, 0), 0)).toBe(true);
    expect(gateFix(g, fix(500, 300), 31000)).toBe(true);
  });

  it("en el aire no hay puerta: un salto de 500 m entra", () => {
    const g = createFixGateState();
    expect(gateFix(g, fix(0, 0, 200, false), 0)).toBe(true);
    expect(gateFix(g, fix(500, 0, 200, false), 5000)).toBe(true);
  });

  it("la transicion tierra->aire tampoco se frena", () => {
    const g = createFixGateState();
    expect(gateFix(g, fix(0, 0), 0)).toBe(true);
    expect(gateFix(g, fix(300, 0, 120, false), 5000)).toBe(true);
  });

  it("sin velocidad reportada no hay contradiccion posible: entra", () => {
    const g = createFixGateState();
    expect(gateFix(g, fix(0, 0, null), 0)).toBe(true);
    expect(gateFix(g, fix(200, 0, null), 5000)).toBe(true);
  });

  it("saltos bajo el piso de ruido (44 m) entran aunque el velocimetro no los explique", () => {
    const g = createFixGateState();
    expect(gateFix(g, fix(0, 0), 0)).toBe(true);
    expect(gateFix(g, fix(10, 44), 5000)).toBe(true);
  });

  it("la carrera de despegue no se frena: a 140 kt un intervalo son ~340 m explicables", () => {
    const g = createFixGateState();
    expect(gateFix(g, fix(0, 0, 140), 0)).toBe(true);
    expect(gateFix(g, fix(340, 0, 140), 5000)).toBe(true);
  });

  it("un fix no finito nunca entra", () => {
    const g = createFixGateState();
    expect(gateFix(g, fix(0, 0), 0)).toBe(true);
    expect(gateFix(g, fix(Number.NaN, 0), 5000)).toBe(false);
  });
});
