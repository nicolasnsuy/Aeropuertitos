import { describe, expect, it } from "vitest";
import {
  ALL_VEHICLE_MODEL_IDS,
  BAGGAGE_CHAIN_ANGLES_DEG,
  BAGGAGE_DOLLY_COUNT,
  GL_VEHICLE_MODEL_IDS,
  VEHICLE_MODELS,
  articulateChain,
  baggageTrainPoses,
  beltBoomReachM,
  modelForServiceKind,
  outlineAreaM2,
  roadClassForIndex,
  roadModelForIndex,
  serviceKindModels,
  type VehicleModelSpec,
} from "./vehicleModels";
import { LOUNGE_LENGTH_M, LOUNGE_WIDTH_M } from "./lounges";
import type { ServiceKind } from "./servicePlan";

const ALL_KINDS: ServiceKind[] = ["baggage", "catering", "fuel", "belt"];

function bbox(spec: VehicleModelSpec): { lx: number; lz: number } {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of spec.outline) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return { lx: maxX - minX, lz: maxY - minY };
}

describe("registro de modelos de vehiculos (Fase 14)", () => {
  it("cada rol de servicio mapea a un modelo primario distinto", () => {
    const primaries = ALL_KINDS.map((k) => modelForServiceKind(k));
    expect(new Set(primaries).size).toBe(ALL_KINDS.length);
    for (const k of ALL_KINDS) {
      for (const id of serviceKindModels(k)) {
        expect(VEHICLE_MODELS[id]).toBeDefined();
      }
    }
    // El tren de equipaje es compuesto: tractor + dolly.
    expect(serviceKindModels("baggage")).toEqual(["baggageTug", "baggageDolly"]);
  });

  it("todo vehiculo que el codigo puede crear tiene modelo", () => {
    // Roles de servicio + pushback + camioneta + lounge + trafico.
    const spawnable = new Set([
      ...ALL_KINDS.flatMap((k) => serviceKindModels(k)),
      "tug",
      "van",
      "lounge",
      "sedan",
      "suv",
      "bus",
    ]);
    for (const id of spawnable) expect(VEHICLE_MODELS[id as keyof typeof VEHICLE_MODELS]).toBeDefined();
    expect(spawnable.size).toBe(ALL_VEHICLE_MODEL_IDS.length);
    // Los modelos 3D son un subconjunto propio (el trafico es solo 2D).
    for (const id of GL_VEHICLE_MODEL_IDS) expect(VEHICLE_MODELS[id]).toBeDefined();
    expect(GL_VEHICLE_MODEL_IDS).not.toContain("sedan");
  });

  it("dimensiones plausibles por tipo", () => {
    const m = VEHICLE_MODELS;
    // Lounge: las constantes de lounges.ts mandan (15 x 4,5 m).
    expect(m.lounge.lengthM).toBe(LOUNGE_LENGTH_M);
    expect(m.lounge.widthM).toBe(LOUNGE_WIDTH_M);
    // Remolcador: bajo y corto.
    expect(m.tug.lengthM).toBeGreaterThanOrEqual(3);
    expect(m.tug.lengthM).toBeLessThanOrEqual(4.5);
    expect(m.tug.heightM).toBeLessThan(1.6);
    // La pluma de la cinta llega a la bodega de un narrowbody.
    const reach = beltBoomReachM(m.belt);
    expect(reach).toBeGreaterThanOrEqual(3.2);
    expect(reach).toBeLessThanOrEqual(3.8);
    // Trafico: bus > SUV > sedan en largo; SUV mas alto que el sedan;
    // la camioneta mas alta que la SUV.
    expect(m.bus.lengthM).toBeGreaterThan(m.suv.lengthM);
    expect(m.suv.lengthM).toBeGreaterThan(m.sedan.lengthM);
    expect(m.suv.heightM).toBeGreaterThan(m.sedan.heightM);
    expect(m.van.heightM).toBeGreaterThan(m.suv.heightM);
    // El lounge es el vehiculo mas largo de plataforma despues del bus.
    expect(m.lounge.lengthM).toBeGreaterThan(m.catering.lengthM);
    expect(m.catering.lengthM).toBeGreaterThan(m.van.lengthM);
    // Dollys del tren: entre 2 y 4.
    expect(BAGGAGE_DOLLY_COUNT).toBeGreaterThanOrEqual(2);
    expect(BAGGAGE_DOLLY_COUNT).toBeLessThanOrEqual(4);
  });

  it("el contorno respeta las dimensiones declaradas y las ruedas quedan dentro", () => {
    for (const id of ALL_VEHICLE_MODEL_IDS) {
      const spec = VEHICLE_MODELS[id];
      const { lx, lz } = bbox(spec);
      expect(Math.abs(lx - spec.lengthM), id).toBeLessThan(0.15);
      expect(Math.abs(lz - spec.widthM), id).toBeLessThan(0.15);
      expect(spec.outline.length, id).toBeGreaterThanOrEqual(4);
      for (const w of spec.wheels) {
        expect(Math.abs(w.x), `${id} rueda x`).toBeLessThanOrEqual(spec.lengthM / 2);
        expect(Math.abs(w.z) + w.width / 2, `${id} rueda z`).toBeLessThanOrEqual(
          spec.widthM / 2 + 0.02
        );
        expect(w.radius).toBeGreaterThan(0.15);
      }
      // Al menos un eje delantero y uno trasero.
      expect(spec.wheels.some((w) => w.x > 0), id).toBe(true);
      expect(spec.wheels.some((w) => w.x < 0), id).toBe(true);
    }
  });

  it("los contornos son distintos entre tipos", () => {
    for (let i = 0; i < ALL_VEHICLE_MODEL_IDS.length; i++) {
      for (let j = i + 1; j < ALL_VEHICLE_MODEL_IDS.length; j++) {
        const a = VEHICLE_MODELS[ALL_VEHICLE_MODEL_IDS[i]];
        const b = VEHICLE_MODELS[ALL_VEHICLE_MODEL_IDS[j]];
        const ba = bbox(a);
        const bb = bbox(b);
        const dimsDiffer =
          Math.abs(ba.lx - bb.lx) > 0.12 ||
          Math.abs(ba.lz - bb.lz) > 0.12 ||
          Math.abs(a.heightM - b.heightM) > 0.15;
        const areaDiffers =
          Math.abs(outlineAreaM2(a) - outlineAreaM2(b)) /
            Math.max(outlineAreaM2(a), outlineAreaM2(b)) >
          0.08;
        expect(
          dimsDiffer || areaDiffers,
          `${a.id} vs ${b.id} deben distinguirse`
        ).toBe(true);
      }
    }
  });

  it("clases de trafico por indice: reparto 60/30/10 determinista", () => {
    const counts = { sedan: 0, suv: 0, bus: 0 };
    for (let i = 0; i < 40; i++) counts[roadClassForIndex(i)]++;
    expect(counts).toEqual({ sedan: 24, suv: 12, bus: 4 });
    expect(roadClassForIndex(0)).toBe(roadClassForIndex(40));
    expect(roadModelForIndex(9)).toBe("bus");
    expect(roadModelForIndex(6)).toBe("suv");
    expect(roadModelForIndex(3)).toBe("sedan");
  });
});

describe("cadena articulada del tren de equipaje", () => {
  it("con angulos en cero queda recta, alineada y con los enganches coincidentes", () => {
    const head = { x: 10, y: 20, headingDeg: 0 };
    const poses = articulateChain(head, 2.6, [
      { lengthM: 2.7, angleDeg: 0 },
      { lengthM: 2.7, angleDeg: 0 },
    ]);
    expect(poses).toHaveLength(2);
    for (const p of poses) {
      expect(p.x).toBeCloseTo(10, 6);
      expect(p.headingDeg).toBe(0);
    }
    // Distancia entre centros consecutivos: (largo anterior + propio)/2.
    expect(Math.hypot(poses[0].x - head.x, poses[0].y - head.y)).toBeCloseTo(
      (2.6 + 2.7) / 2,
      6
    );
    expect(
      Math.hypot(poses[1].x - poses[0].x, poses[1].y - poses[0].y)
    ).toBeCloseTo(2.7, 6);
    // El enganche delantero de cada dolly coincide con el trasero del anterior.
    const rearHitch = (p: { x: number; y: number; headingDeg: number }, len: number) => {
      const h = (p.headingDeg * Math.PI) / 180;
      return { x: p.x - Math.sin(h) * (len / 2), y: p.y - Math.cos(h) * (len / 2) };
    };
    const frontHitch = (p: { x: number; y: number; headingDeg: number }, len: number) => {
      const h = (p.headingDeg * Math.PI) / 180;
      return { x: p.x + Math.sin(h) * (len / 2), y: p.y + Math.cos(h) * (len / 2) };
    };
    const r0 = rearHitch(head, 2.6);
    const f1 = frontHitch(poses[0], 2.7);
    expect(Math.hypot(r0.x - f1.x, r0.y - f1.y)).toBeLessThan(1e-6);
  });

  it("con angulos la cadena dobla: el rumbo final es la suma y hay desplazamiento lateral", () => {
    const head = { x: 0, y: 0, headingDeg: 90 };
    const poses = articulateChain(head, 2.6, [
      { lengthM: 2.7, angleDeg: 10 },
      { lengthM: 2.7, angleDeg: 10 },
    ]);
    expect(poses[0].headingDeg).toBe(100);
    expect(poses[1].headingDeg).toBe(110);
    // Doblando siempre al mismo lado, la cola se desvia lateralmente
    // respecto de la recta del tractor (en el marco del tractor, la
    // cola no queda sobre su eje).
    const straight = articulateChain(head, 2.6, [
      { lengthM: 2.7, angleDeg: 0 },
      { lengthM: 2.7, angleDeg: 0 },
    ]);
    const dev = Math.hypot(
      poses[1].x - straight[1].x,
      poses[1].y - straight[1].y
    );
    expect(dev).toBeGreaterThan(0.3);
  });

  it("baggageTrainPoses: tractor + N dollys con la articulacion de la tabla", () => {
    const poses = baggageTrainPoses({ x: 0, y: 0, headingDeg: 0 });
    expect(poses).toHaveLength(1 + BAGGAGE_DOLLY_COUNT);
    expect(poses[0]).toEqual({ x: 0, y: 0, headingDeg: 0 });
    expect(poses[1].headingDeg).toBe(BAGGAGE_CHAIN_ANGLES_DEG[0]);
    expect(poses[2].headingDeg).toBe(
      BAGGAGE_CHAIN_ANGLES_DEG[0] + BAGGAGE_CHAIN_ANGLES_DEG[1]
    );
  });
});
