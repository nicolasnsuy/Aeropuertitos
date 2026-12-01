import { describe, expect, it } from "vitest";
import { GEOMETRY_SEGMENTS, geometryKey, modelParams, surfaceFinish } from "./modelParams";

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

describe("perfiles de familia (Fase 8.1)", () => {
  it("B738 y A320 tienen perfiles DISTINTOS (el reclamo del usuario)", () => {
    const b = modelParams("B738", "A3", "AAL");
    const a = modelParams("A320", "A3", "JBU");
    expect(b.profile.id).toBe("b737");
    expect(a.profile.id).toBe("a320fam");
    expect(b.profile.cockpit).toBe("angular");
    expect(a.profile.cockpit).toBe("band");
    // El 737 cae mas de nariz y es en punta; el A320, redondo.
    expect(b.profile.noseDroop).toBeGreaterThan(a.profile.noseDroop);
    expect(b.profile.pointed).toBe(true);
    expect(a.profile.pointed).toBe(false);
    expect(geometryKey(b, "full")).not.toBe(geometryKey(a, "full"));
  });

  it("B77W: motores enormes, punta raked, sin winglet vertical", () => {
    const p = modelParams("B773", "A5", "UAL");
    expect(p.profile.id).toBe("b777");
    expect(p.engineRadius).toBeGreaterThan(1.6);
    expect(p.winglet).toBe("raked");
    // Mucho mas grande que el motor de un A320.
    expect(p.engineRadius).toBeGreaterThan(modelParams("A320", "A3", "JBU").engineRadius * 1.8);
  });

  it("B38M: split-scimitar, y distinto del 737NG (blended)", () => {
    expect(modelParams("B38M", "A3", "SWA").winglet).toBe("scimitar");
    expect(modelParams("B738", "A3", "SWA").winglet).toBe("blended");
    expect(modelParams("B38M", "A3", "SWA").profile.id).toBe(
      modelParams("B738", "A3", "SWA").profile.id
    );
  });

  it("A388: dos filas de ventanillas y 5 puertas", () => {
    const p = modelParams("A388", "A6", "UAE");
    expect(p.profile.deckRows).toBe(2);
    expect(p.profile.doorFracs.length).toBe(5);
    expect(p.winglet).toBe("fence");
  });

  it("B748: joroba de piso superior y 4 motores", () => {
    const p = modelParams("B748", "A5", "DLH");
    expect(p.profile.upperDeckHump).toBe(true);
    expect(p.engineCount).toBe(4);
    expect(modelParams("B738", "A3", null).profile.upperDeckHump).toBe(false);
  });

  it("CRJ9: perfil crj, motores traseros chicos y cola en T", () => {
    const p = modelParams("CRJ9", "A2", "EDV");
    expect(p.profile.id).toBe("crj");
    expect(p.profile.cockpit).toBe("small");
    expect(p.enginePosition).toBe("rear");
    expect(p.tTail).toBe(true);
    expect(p.engineRadius).toBeLessThan(0.6);
  });

  it("787: cabina raked y paso de ventanillas mas grande", () => {
    const p = modelParams("B789", "A5", "UAL");
    expect(p.profile.cockpit).toBe("raked");
    expect(p.profile.windowPitchM).toBeGreaterThan(
      modelParams("A320", "A3", null).profile.windowPitchM
    );
    expect(p.winglet).toBe("raked");
  });

  it("A350: cabina con mascara; A320ceo con fence y neo con sharklet", () => {
    expect(modelParams("A359", "A5", "DAL").profile.cockpit).toBe("mask");
    expect(modelParams("A320", "A3", null).winglet).toBe("fence");
    expect(modelParams("A20N", "A3", null).winglet).toBe("sharklet");
  });

  it("la clave de geometria separa LOD: FULL y SIMPLE coexisten", () => {
    const p = modelParams("B789", "A5", "UAL");
    expect(geometryKey(p, "full")).not.toBe(geometryKey(p, "simple"));
    expect(geometryKey(p)).toBe(geometryKey(p, "simple")); // default historico
  });

  it("tipo desconocido cae a un perfil generico de su familia", () => {
    const p = modelParams("XXXX", "A5", null);
    expect(p.profile.id).toBe("genericWide");
    expect(p.winglet).toBeTruthy();
    expect(p.engineRadius).toBeGreaterThan(0);
  });
});

describe("GEOMETRY_SEGMENTS (Fase 10)", () => {
  it("FULL es mas rico que SIMPLE en toda primitiva curva", () => {
    expect(GEOMETRY_SEGMENTS.full.fuselageRadial).toBeGreaterThan(GEOMETRY_SEGMENTS.simple.fuselageRadial);
    expect(GEOMETRY_SEGMENTS.full.engineRadial).toBeGreaterThan(GEOMETRY_SEGMENTS.simple.engineRadial);
    expect(GEOMETRY_SEGMENTS.full.intakeRadial).toBeGreaterThan(GEOMETRY_SEGMENTS.simple.intakeRadial);
    expect(GEOMETRY_SEGMENTS.full.propRadial).toBeGreaterThan(GEOMETRY_SEGMENTS.simple.propRadial);
  });

  it("SIMPLE conserva los valores historicos de la Fase 5", () => {
    expect(GEOMETRY_SEGMENTS.simple.fuselageRadial).toBe(20);
    expect(GEOMETRY_SEGMENTS.simple.engineRadial).toBe(12);
  });
});

describe("surfaceFinish (Fase 8.1)", () => {
  it("pinturas claras mas satinadas que las oscuras", () => {
    const clara = surfaceFinish("#f7f7f3");
    const oscura = surfaceFinish("#304cb2");
    expect(clara.roughness).toBeLessThan(oscura.roughness);
    expect(clara.metalness).toBe(0.15);
  });

  it("color invalido cae al default sin romper", () => {
    const d = surfaceFinish("no-es-hex");
    expect(d.roughness).toBeGreaterThan(0);
    expect(d.metalness).toBeGreaterThan(0);
  });
});
