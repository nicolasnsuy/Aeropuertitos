// Fase 18 (y verificacion del descarte por sectores de la Fase
// 16): las esferas envolventes de las mallas fusionadas de
// edificios contienen a sus vertices EN COORDENADAS DE MUNDO (la
// placa no traslada: la geometria ya nace en el marco de la escena)
// y una camara construida EXACTAMENTE como updateCamera del
// renderer, mirando a la terminal principal, no la descarta; la
// misma camara corrida 20 km si. El diagnostico de la fase probo
// asi que el descarte por sectores NO era la causa de que la
// terminal se leyera plana (la causa fue altura y contraste).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { describe, expect, it } from "vitest";
import type { GeoFeature } from "../types";
import { precomputeBuildings, type PrecompBuilding } from "../buildings";
import { BUILDING_MESH_CAP } from "../viewCulling";
import { collectBuildingGeos, mergeBuildingGeos } from "./buildingGeos";

const CAM_DIST = 9000; // renderer.ts

function loadIAD(): { buildings: PrecompBuilding[]; standPts: { x: number; y: number }[] } {
  const url = new URL("../../public/geometry/KIAD.json", import.meta.url);
  const geo = JSON.parse(readFileSync(fileURLToPath(url), "utf8")) as { features: GeoFeature[] };
  const buildings = precomputeBuildings(geo.features);
  const standPts = geo.features
    .filter((f) => f.kind === "parking_position" && f.path.length)
    .map((f) => ({ x: f.path[0][0], y: f.path[0][1] }));
  return { buildings, standPts };
}

// Camara ortografica identica a GlRenderer.updateCamera con la
// orbita por defecto (acimut 0, inclinacion 0,55).
function cameraAt(cx: number, cy: number, scale: number, W = 1024, H = 768): THREE.OrthographicCamera {
  const halfW = W / 2 / scale;
  const halfH = H / 2 / scale;
  const cam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 100, 26000);
  const reach = Math.hypot(halfW, halfH / Math.max(0.3, 0.55));
  cam.far = Math.max(26000, CAM_DIST + reach + 2500);
  const sinEl = 0.55;
  const cosEl = Math.sqrt(Math.max(0, 1 - sinEl * sinEl));
  const tx = cx;
  const tz = -cy;
  cam.position.set(tx + CAM_DIST * cosEl * Math.sin(0), CAM_DIST * sinEl, tz + CAM_DIST * cosEl * Math.cos(0));
  cam.lookAt(tx, 0, tz);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return cam;
}

function frustumOf(cam: THREE.OrthographicCamera): THREE.Frustum {
  const m = new THREE.Matrix4().multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  return new THREE.Frustum().setFromProjectionMatrix(m);
}

describe("Fase 18: sectores de edificios, esferas y frustum (KIAD real)", () => {
  const { buildings, standPts } = loadIAD();
  const { groups } = collectBuildingGeos(buildings, standPts, false);

  it("las mallas fusionadas respetan el tope de la Fase 16 y hay sector terminal", () => {
    expect(groups.length).toBeGreaterThan(0);
    expect(groups.length).toBeLessThanOrEqual(BUILDING_MESH_CAP);
    expect(groups.some((g) => g.kind === "terminal")).toBe(true);
  });

  it("toda esfera envolvente contiene a los vertices de su malla (mundo)", () => {
    for (const g of groups) {
      const merged = mergeGeometries(g.geos, true);
      expect(merged).not.toBeNull();
      merged!.computeBoundingSphere();
      const sphere = merged!.boundingSphere!;
      const pos = merged!.getAttribute("position");
      const v = new THREE.Vector3();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos as THREE.BufferAttribute, i);
        expect(v.distanceTo(sphere.center)).toBeLessThanOrEqual(sphere.radius + 0.05);
      }
      merged!.dispose();
    }
  });

  it("la camara sobre la terminal principal NO descarta su sector; a 20 km si", () => {
    // La terminal principal de IAD: centroide conocido del dato.
    const main = buildings.find((b) => (b.feature.name ?? "").startsWith("Washington-Dulles"))!;
    expect(main).toBeTruthy();
    // El grupo terminal cuyo contenido incluye la huella principal:
    // se identifica por la esfera mas cercana al centroide.
    let target: THREE.Sphere | null = null;
    let targetMaxY = 0;
    let bestD = Infinity;
    for (const g of groups) {
      if (g.kind !== "terminal") continue;
      const merged = mergeGeometries(g.geos, true)!;
      merged.computeBoundingSphere();
      merged.computeBoundingBox();
      const c = merged.boundingSphere!.center;
      const d = Math.hypot(c.x - main.cx, c.z + main.cy);
      if (d < bestD) {
        bestD = d;
        target = merged.boundingSphere!;
        targetMaxY = merged.boundingBox!.max.y;
      }
      merged.dispose();
    }
    expect(target).not.toBeNull();
    // Masa de dos niveles: el techo del sector supera el piso de
    // 12 m mas la espina (12 + 5,4 = 17,4 en la principal).
    expect(targetMaxY).toBeGreaterThanOrEqual(17);
    const frustum = frustumOf(cameraAt(main.cx, main.cy, 1.2));
    expect(frustum.intersectsSphere(target!)).toBe(true);
    const farFrustum = frustumOf(cameraAt(main.cx + 20000, main.cy, 1.2));
    expect(farFrustum.intersectsSphere(target!)).toBe(false);
  });

  it("la fusion conserva techos y paredes de TODOS los edificios en dos grupos", () => {
    const { groups } = collectBuildingGeos(buildings, standPts, false);
    expect(groups.some((g) => g.geos.length > 2)).toBe(true);
    for (const g of groups) {
      const merged = mergeBuildingGeos(g.geos);
      const total = g.geos.reduce((n, q) => n + q.getAttribute("position").count, 0);
      expect(merged.groups.map((x) => x.materialIndex)).toEqual([0, 1]);
      expect(merged.groups[0].count + merged.groups[1].count).toBe(total);
      const ny = merged.getAttribute("normal");
      for (let i = 0; i < merged.groups[0].count; i += 97) expect(Math.abs(ny.getY(i))).toBeGreaterThan(0.5);
      for (let i = merged.groups[1].start; i < total; i += 97) expect(Math.abs(ny.getY(i))).toBeLessThan(0.5);
      merged.dispose();
    }
  });

  it("en modo plano las huellas quedan chatas (fallback regional intacto)", () => {
    const flat = collectBuildingGeos(buildings, standPts, true);
    for (const g of flat.groups) {
      const merged = mergeGeometries(g.geos, true)!;
      merged.computeBoundingBox();
      expect(merged.boundingBox!.max.y).toBeLessThanOrEqual(0.5 + 1e-6);
      merged.dispose();
    }
  });
});
