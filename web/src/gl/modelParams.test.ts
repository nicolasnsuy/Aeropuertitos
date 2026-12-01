import { describe, expect, it } from "vitest";
import { geometryKey, modelParams } from "./modelParams";

describe("modelParams", () => {
  it("widebody de 4 motores: B748 con motores alares", () => {
    const p = modelParams("B748", "A5", "DLH");
    expect(p.family).toBe("widebody");
    expect(p.engineCount).toBe(4);
    expect(p.enginePosition).toBe("wing");
    expect(p.propellers).toBe(false);
    expect(p.fuselageRadius).toBeCloseTo(3.3);
    expect(p.centerHeight).toBeCloseTo(p.bellyClearance + p.fuselageRadius);
  });

  it("widebody comun: A359 bimotor, radio amplio", () => {
    const p = modelParams("A359", "A5", "DAL");
    expect(p.family).toBe("widebody");
    expect(p.engineCount).toBe(2);
    expect(p.fuselageRadius).toBeGreaterThan(2.8);
  });

  it("narrowbody: B738 bimotor alar, sin T-tail", () => {
    const p = modelParams("B738", "A3", "AAL");
    expect(p.family).toBe("narrowbody");
    expect(p.engineCount).toBe(2);
    expect(p.enginePosition).toBe("wing");
    expect(p.tTail).toBe(false);
  });

  it("regional CRJ9: motores traseros y cola en T", () => {
    const p = modelParams("CRJ9", "A2", "EDV");
    expect(p.family).toBe("regional");
    expect(p.enginePosition).toBe("rear");
    expect(p.tTail).toBe(true);
    expect(p.engineCount).toBe(2);
  });

  it("E-Jet: regional pero con motores alares", () => {
    const p = modelParams("E75L", "A2", "RPA");
    expect(p.family).toBe("regional");
    expect(p.enginePosition).toBe("wing");
    expect(p.tTail).toBe(false);
  });

  it("turbohelice AT76: helices y ala alta", () => {
    const p = modelParams("AT76", "A2", "WIF");
    expect(p.family).toBe("turboprop");
    expect(p.propellers).toBe(true);
    expect(p.highWing).toBe(true);
    expect(p.engineCount).toBe(2);
  });

  it("cargo por operador: FDX sin ventanillas, UAL no", () => {
    expect(modelParams("B763", "A4", "FDX").cargo).toBe(true);
    expect(modelParams("B763", "A4", "UPS").cargo).toBe(true);
    expect(modelParams("B789", "A5", "ATI").cargo).toBe(true);
    expect(modelParams("B763", "A4", "UAL").cargo).toBe(false);
    expect(modelParams("B763", "A4", null).cargo).toBe(false);
  });

  it("tipo desconocido cae a la categoria ADS-B sin romper", () => {
    const p = modelParams("XXXX", "A3", null);
    expect(p.length).toBeGreaterThan(0);
    expect(p.engineCount).toBe(2);
    expect(p.fuselageRadius).toBeGreaterThan(0);
  });

  it("geometryKey distingue configuraciones y agrupa iguales", () => {
    const a = modelParams("B738", "A3", "AAL");
    const b = modelParams("B738", "A3", "SWA");
    const c = modelParams("CRJ9", "A2", "EDV");
    expect(geometryKey(a)).toBe(geometryKey(b)); // la livery no cambia la geometria
    expect(geometryKey(a)).not.toBe(geometryKey(c));
  });
});
