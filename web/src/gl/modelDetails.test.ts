import { describe, expect, it } from "vitest";
import { modelParams } from "./modelParams";
import { GEAR_ALT_LIMIT_FT, gearConfigFor, gearVisible, propMode } from "./modelDetails";

describe("gearVisible (Fase 10)", () => {
  it("en tierra siempre, sin importar la altitud", () => {
    expect(gearVisible(true, null)).toBe(true);
    expect(gearVisible(true, 9000)).toBe(true);
  });

  it("en el aire: visible bajo el limite, oculto arriba", () => {
    expect(gearVisible(false, 800)).toBe(true);
    expect(gearVisible(false, GEAR_ALT_LIMIT_FT - 1)).toBe(true);
    expect(gearVisible(false, GEAR_ALT_LIMIT_FT)).toBe(false);
    expect(gearVisible(false, 5000)).toBe(false);
  });

  it("sin dato de altitud en el aire se muestra (trafico bajo sin dato)", () => {
    expect(gearVisible(false, null)).toBe(true);
    expect(gearVisible(false, undefined)).toBe(true);
  });
});

describe("gearConfigFor (Fase 10)", () => {
  it("narrowbody B738: morro + dos principales de UN eje, sin tren de fuselaje", () => {
    const p = modelParams("B738", "A3", "AAL");
    const cfg = gearConfigFor(p);
    expect(cfg.stations.map((s) => s.kind)).toEqual(["nose", "main", "main"]);
    for (const s of cfg.stations) expect(s.axles).toBe(1);
    expect(cfg.mainWheelRadius).toBeCloseTo(0.55);
    expect(cfg.noseWheelRadius).toBeLessThan(cfg.mainWheelRadius);
  });

  it("widebody B773: principales con bogies de DOS ejes", () => {
    const cfg = gearConfigFor(modelParams("B773", "A5", "UAL"));
    const mains = cfg.stations.filter((s) => s.kind === "main");
    expect(mains.length).toBe(2);
    for (const s of mains) expect(s.axles).toBe(2);
    expect(cfg.stations.some((s) => s.kind === "body")).toBe(false);
    expect(cfg.mainWheelRadius).toBeGreaterThan(gearConfigFor(modelParams("B738", "A3", null)).mainWheelRadius);
  });

  it("A388 y B744: trenes de fuselaje de dos ejes ademas de los principales", () => {
    for (const t of ["A388", "B744", "B748"]) {
      const cfg = gearConfigFor(modelParams(t, "A6", null));
      const body = cfg.stations.filter((s) => s.kind === "body");
      expect(body.length).toBe(2);
      for (const s of body) expect(s.axles).toBe(2);
      expect(cfg.stations.length).toBe(5);
    }
  });

  it("regional CRJ9 y turbohelice AT76: un eje y ruedas mas chicas", () => {
    const crj = gearConfigFor(modelParams("CRJ9", "A2", "EDV"));
    expect(crj.stations.every((s) => s.axles === 1)).toBe(true);
    expect(crj.mainWheelRadius).toBeLessThan(0.55);
    const atr = gearConfigFor(modelParams("AT76", "A2", "WIF"));
    expect(atr.mainWheelRadius).toBeLessThanOrEqual(crj.mainWheelRadius);
  });

  it("las ruedas tocan el suelo y la pata llega a la panza en todo tipo", () => {
    for (const t of ["B738", "A320", "B773", "A388", "CRJ9", "AT76", "E75L"]) {
      const p = modelParams(t, "A3", null);
      const cfg = gearConfigFor(p);
      for (const s of cfg.stations) {
        // Eje a la altura del radio: la rueda apoya en y=0.
        expect(s.axleY).toBeCloseTo(s.wheelRadius);
        // La pata se mete hasta bellyClearance + penetracion.
        expect(s.strutTopY).toBeCloseTo(p.bellyClearance + p.fuselageRadius * 0.2);
        expect(s.strutTopY).toBeGreaterThan(s.axleY);
      }
    }
  });
});

describe("propMode (Fase 10)", () => {
  it("un jet nunca muestra disco ni palas", () => {
    expect(propMode(false, true, 0)).toBe("off");
    expect(propMode(false, false, null)).toBe("off");
  });

  it("turbohelice en el aire o rodando: disco girando", () => {
    expect(propMode(true, false, null)).toBe("spin");
    expect(propMode(true, false, 0)).toBe("spin");
    expect(propMode(true, true, 12)).toBe("spin");
    expect(propMode(true, true, 2)).toBe("spin");
  });

  it("turbohelice estacionado frio: palas quietas", () => {
    expect(propMode(true, true, 0)).toBe("blades");
    expect(propMode(true, true, 1)).toBe("blades");
    expect(propMode(true, true, null)).toBe("blades");
  });
});
