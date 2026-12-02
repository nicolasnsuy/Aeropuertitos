import { describe, expect, it } from "vitest";
import {
  BEACON_PERIOD_S,
  NIGHT_VIS,
  STROBE_PERIOD_S,
  beaconIntensity,
  beaconLit,
  navFactor,
  phaseForId,
  strobeFactor,
  strobeIntensity,
  strobesActive,
} from "./lights";

describe("phaseForId", () => {
  it("es determinista y queda en 0..1", () => {
    const a = phaseForId("A1B2C3");
    expect(a).toBe(phaseForId("A1B2C3"));
    expect(a).toBeGreaterThanOrEqual(0);
    expect(a).toBeLessThan(1);
  });

  it("hex distintos dan fases distintas (la flota no parpadea al unisono)", () => {
    const fases = new Set(
      ["AAAA01", "BBBB02", "CCCC03", "DDDD04", "EEEE05", "FFFF06"].map(phaseForId)
    );
    expect(fases.size).toBe(6);
  });

  it("id vacio o nulo da fase 0 sin romper", () => {
    expect(phaseForId(null)).toBe(0);
    expect(phaseForId("")).toBe(0);
    expect(phaseForId(undefined)).toBe(0);
  });
});

describe("beaconIntensity", () => {
  it("oscila entre 0 y 1 con el periodo de la baliza", () => {
    let max = 0;
    let min = 1;
    for (let t = 0; t < BEACON_PERIOD_S * 2; t += 0.01) {
      const v = beaconIntensity(t, 0);
      max = Math.max(max, v);
      min = Math.min(min, v);
    }
    expect(max).toBeGreaterThan(0.95);
    expect(min).toBeLessThan(0.05);
    // Un periodo despues, el mismo valor (con la misma fase).
    expect(beaconIntensity(0.3, 0.2)).toBeCloseTo(
      beaconIntensity(0.3 + BEACON_PERIOD_S, 0.2),
      6
    );
  });

  it("la fase corre el pulso: dos aviones no coinciden", () => {
    const diffs = [0, 0.1, 0.2, 0.3, 0.4].map(
      (t) => Math.abs(beaconIntensity(t, 0) - beaconIntensity(t, 0.5))
    );
    expect(Math.max(...diffs)).toBeGreaterThan(0.5);
  });

  it("beaconLit acompana al pico del pulso", () => {
    // En t=0.25 del ciclo (fase 0) el seno esta en el maximo.
    expect(beaconLit(0.25 * BEACON_PERIOD_S, 0)).toBe(true);
    expect(beaconLit(0.75 * BEACON_PERIOD_S, 0)).toBe(false);
  });
});

describe("strobeIntensity", () => {
  it("doble destello por ciclo y oscuridad el resto", () => {
    // Fase 0: destellos en t=0 y t=0,14 s dentro del ciclo de 1,2 s.
    expect(strobeIntensity(0.01, 0)).toBe(1);
    expect(strobeIntensity(0.15, 0)).toBe(1);
    expect(strobeIntensity(0.5, 0)).toBe(0);
    expect(strobeIntensity(1.0, 0)).toBe(0);
    // El ciclo se repite.
    expect(strobeIntensity(STROBE_PERIOD_S + 0.01, 0)).toBe(1);
    // La mayor parte del ciclo esta apagado.
    let encendido = 0;
    for (let t = 0; t < STROBE_PERIOD_S; t += 0.005) {
      if (strobeIntensity(t, 0) > 0) encendido++;
    }
    expect(encendido / (STROBE_PERIOD_S / 0.005)).toBeLessThan(0.15);
  });
});

describe("reglas de activacion y factores", () => {
  it("strobes: en el aire siempre; en tierra solo rodando", () => {
    expect(strobesActive(false, 0)).toBe(true);
    expect(strobesActive(false, null)).toBe(true);
    expect(strobesActive(true, 0)).toBe(false);
    expect(strobesActive(true, 3)).toBe(false);
    expect(strobesActive(true, 12)).toBe(true);
    expect(strobesActive(true, null)).toBe(false);
  });

  it("factores dia/noche", () => {
    expect(navFactor(true)).toBe(1);
    expect(navFactor(false)).toBeLessThan(1);
    expect(strobeFactor(true)).toBe(1);
    expect(strobeFactor(false)).toBeGreaterThan(navFactor(false));
  });
});

describe("NIGHT_VIS (Fase 12.1, R2: visibilidad nocturna de aviones)", () => {
  it("el charco crece respecto de la Fase 12 sin iluminar la escena", () => {
    // Fase 12: opacidad 0,5 y diametro 2,1 fijos en el renderer.
    expect(NIGHT_VIS.glowOpacity).toBeGreaterThan(0.5);
    expect(NIGHT_VIS.glowOpacity).toBeLessThanOrEqual(0.75);
    expect(NIGHT_VIS.glowDiameterFactor).toBeGreaterThan(2.1);
    expect(NIGHT_VIS.glowDiameterFactor).toBeLessThanOrEqual(3);
  });

  it("el realce de fuselaje y de sprites es sutil y positivo", () => {
    expect(NIGHT_VIS.fuselageEnvLift).toBeGreaterThan(0);
    expect(NIGHT_VIS.fuselageEnvLift).toBeLessThanOrEqual(0.5);
    expect(NIGHT_VIS.spriteScale).toBeGreaterThan(1);
    expect(NIGHT_VIS.spriteScale).toBeLessThanOrEqual(1.6);
  });
});
