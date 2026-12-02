import { describe, expect, it } from "vitest";
import {
  applyVehicleScale,
  buildBaggageTrain,
  configureCatering,
  instantiateVehicle,
  vehicleMeshStats,
  vehicleTemplate,
} from "./vehicles";
import { GL_VEHICLE_MODEL_IDS, VEHICLE_MODELS } from "../vehicleModels";
import { modelParams } from "./modelParams";

describe("plantillas de vehiculos WebGL (Fase 14)", () => {
  it("cada tipo 3D tiene plantilla barata: pocas mallas y triangulos acotados", () => {
    for (const id of GL_VEHICLE_MODEL_IDS) {
      const stats = vehicleMeshStats(id);
      // Vehiculos chicos: el presupuesto de la fase es unos pocos
      // cientos de triangulos por tipo (las primitivas son cajas y
      // cilindros de 10-16 segmentos).
      expect(stats.meshes, id).toBeGreaterThanOrEqual(4);
      expect(stats.meshes, id).toBeLessThanOrEqual(40);
      expect(stats.triangles, id).toBeGreaterThan(50);
      expect(stats.triangles, id).toBeLessThanOrEqual(900);
    }
  });

  it("las huellas 3D difieren por tipo (caja envolvente de la plantilla)", () => {
    const boxes = new Map<string, { lx: number; lz: number }>();
    for (const id of GL_VEHICLE_MODEL_IDS) {
      const t = vehicleTemplate(id);
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
      t.updateMatrixWorld(true);
      t.traverse((o) => {
        const mesh = o as import("three").Mesh;
        if (!mesh.isMesh) return;
        const geo = mesh.geometry as import("three").BufferGeometry;
        geo.computeBoundingBox();
        const bb = geo.boundingBox!;
        const m = mesh.matrixWorld;
        for (const cx of [bb.min.x, bb.max.x]) {
          for (const cz of [bb.min.z, bb.max.z]) {
            // Transformacion manual de las esquinas X/Z con la matriz.
            const ex = m.elements;
            const wx = ex[0] * cx + ex[8] * cz + ex[12];
            const wz = ex[2] * cx + ex[10] * cz + ex[14];
            if (wx < minX) minX = wx;
            if (wx > maxX) maxX = wx;
            if (wz < minZ) minZ = wz;
            if (wz > maxZ) maxZ = wz;
          }
        }
      });
      boxes.set(id, { lx: maxX - minX, lz: maxZ - minZ });
    }
    const ids = [...boxes.keys()];
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = boxes.get(ids[i])!;
        const b = boxes.get(ids[j])!;
        expect(
          Math.abs(a.lx - b.lx) > 0.12 || Math.abs(a.lz - b.lz) > 0.12,
          `${ids[i]} (${a.lx.toFixed(1)}x${a.lz.toFixed(1)}) vs ${ids[j]} (${b.lx.toFixed(1)}x${b.lz.toFixed(1)})`
        ).toBe(true);
      }
    }
    // El lounge es por lejos el mas largo de la plataforma.
    expect(boxes.get("lounge")!.lx).toBeGreaterThan(14);
  });

  it("el tren de equipaje se arma articulado: tractor + dollys con rumbos distintos", () => {
    const train = buildBaggageTrain();
    // Grupo del tren + 1 tractor + 3 dollys como subgrupos.
    expect(train.children.length).toBe(4);
    const headings = train.children.map((c) => c.rotation.y);
    // El tractor va recto; al menos un dolly dobla respecto de el.
    expect(headings[0]).toBe(0);
    expect(headings.some((h) => Math.abs(h) > 0.01)).toBe(true);
    // Los dollys quedan DETRAS del tractor (x decreciente).
    const xs = train.children.map((c) => c.position.x);
    for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeLessThan(xs[i - 1]);
  });

  it("el catering ajusta su caja a la altura de puerta del avion", () => {
    const g = instantiateVehicle("catering");
    const params = modelParams("B738", "jet", "UAL");
    configureCatering(g, params);
    const lift = g.getObjectByName("cateringLift");
    const top = g.getObjectByName("cateringLiftTop");
    expect(lift).toBeTruthy();
    expect(top).toBeTruthy();
    const sill = Math.max(2.2, params.centerHeight + params.fuselageRadius * 0.3);
    expect(lift!.scale.y).toBeCloseTo(Math.max(0.6, sill - 0.8), 6);
    expect(top!.position.y).toBeCloseTo(sill + 0.02, 6);
  });

  it("clonar no duplica geometria: las instancias comparten la de la plantilla", () => {
    const a = instantiateVehicle("van");
    const b = instantiateVehicle("van");
    expect(a).not.toBe(b);
    const geoOf = (g: import("three").Group) => {
      const geos: unknown[] = [];
      g.traverse((o) => {
        const mesh = o as import("three").Mesh;
        if (mesh.isMesh) geos.push(mesh.geometry);
      });
      return geos;
    };
    const ga = geoOf(a as never);
    const gb = geoOf(b as never);
    expect(ga.length).toBeGreaterThan(0);
    expect(ga).toEqual(gb); // mismas referencias de geometria
  });

  it("escala de vehiculos (Fase 15): cada vehiculo sobre su ancla, el tren por unidad", () => {
    // Vehiculo simple: la escala va al grupo (su origen es el ancla
    // de suelo); la posicion de ubicacion no se toca.
    const van = instantiateVehicle("van");
    van.position.set(10, 0, -20);
    applyVehicleScale(van, "belt", 1.175); // kind != baggage: escala el grupo
    expect(van.scale.x).toBeCloseTo(1.175, 9);
    expect(van.scale.y).toBeCloseTo(1.175, 9);
    expect(van.position.x).toBe(10);
    expect(van.position.z).toBe(-20);
    // Tren de equipaje: el grupo queda en 1 y escala cada unidad
    // sobre su propio centro (los enganches no se mueven).
    const train = buildBaggageTrain();
    const centers = train.children.map((c) => [c.position.x, c.position.z]);
    applyVehicleScale(train, "baggage", 1.35);
    expect(train.scale.x).toBe(1);
    train.children.forEach((c, i) => {
      expect(c.scale.x).toBeCloseTo(1.35, 9);
      expect(c.position.x).toBe(centers[i][0]);
      expect(c.position.z).toBe(centers[i][1]);
    });
  });

  it("la cinta respeta la pluma del registro", () => {
    const spec = VEHICLE_MODELS.belt;
    expect(spec.boom).toBeDefined();
    const stats = vehicleMeshStats("belt");
    expect(stats.meshes).toBeGreaterThanOrEqual(6);
  });
});
