import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  CENITAL_ORBIT,
  DEFAULT_ORBIT,
  screenToWorldOrbit,
  type OrbitState,
} from "./cameraOrbit";

// Camara cenital WebGL (Fase 20): el renderer monta la MISMA camara
// ortografica de la inclinada pero sobre la vertical (orbita
// CENITAL_ORBIT, up = -Z para norte arriba exacto). Este test replica
// esa configuracion con three real y verifica el camino del picking:
// el rayo que sale de un pixel por la camara cenital toca el suelo
// exactamente en el punto que predice la proyeccion pura
// (screenToWorldOrbit), que es la que usan los gestos. La inclinada
// clasica se verifica con la misma arnes como control.
const W = 1000;
const H = 800;
const CAM_DIST = 9000; // el del renderer
const view = { cx: 1200, cy: -800, scale: 0.12 };

function cameraFor(orbit: OrbitState, topDown: boolean): THREE.OrthographicCamera {
  const halfW = W / 2 / view.scale;
  const halfH = H / 2 / view.scale;
  const cam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 100, 26000);
  const sinEl = orbit.tiltFactor;
  const cosEl = Math.sqrt(Math.max(0, 1 - sinEl * sinEl));
  const az = (orbit.azimuthDeg * Math.PI) / 180;
  cam.position.set(
    view.cx + CAM_DIST * cosEl * Math.sin(az),
    CAM_DIST * sinEl,
    -view.cy + CAM_DIST * cosEl * Math.cos(az)
  );
  if (topDown) cam.up.set(0, 0, -1);
  else cam.up.set(0, 1, 0);
  cam.lookAt(view.cx, 0, -view.cy);
  cam.updateProjectionMatrix();
  cam.updateMatrixWorld();
  return cam;
}

const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

function pickGround(cam: THREE.OrthographicCamera, sx: number, sy: number): [number, number] {
  const ray = new THREE.Raycaster();
  ray.setFromCamera(new THREE.Vector2((sx / W) * 2 - 1, -(sy / H) * 2 + 1), cam);
  const hit = new THREE.Vector3();
  const ok = ray.ray.intersectPlane(groundPlane, hit);
  expect(ok).not.toBeNull();
  // three: X este, Z sur; el marco local es (x, y norte) = (hit.x, -hit.z).
  return [hit.x, -hit.z];
}

describe("camara cenital y picking (Fase 20)", () => {
  it("el rayo de picking cenital toca el suelo donde dice la proyeccion pura", () => {
    const cam = cameraFor(CENITAL_ORBIT, true);
    for (const [sx, sy] of [[500, 400], [0, 0], [1000, 800], [300, 200], [999, 1], [123, 765]] as const) {
      const [wx, wy] = pickGround(cam, sx, sy);
      const [ex, ey] = screenToWorldOrbit(sx, sy, view, CENITAL_ORBIT, W, H);
      expect(wx).toBeCloseTo(ex, 4);
      expect(wy).toBeCloseTo(ey, 4);
    }
  });

  it("control: el mismo arnes con la orbita clasica reproduce la inclinada", () => {
    const cam = cameraFor(DEFAULT_ORBIT, false);
    for (const [sx, sy] of [[500, 400], [300, 200], [800, 650]] as const) {
      const [wx, wy] = pickGround(cam, sx, sy);
      const [ex, ey] = screenToWorldOrbit(sx, sy, view, DEFAULT_ORBIT, W, H);
      expect(wx).toBeCloseTo(ex, 4);
      expect(wy).toBeCloseTo(ey, 4);
    }
  });

  it("norte arriba exacto: un punto 100 m al norte del centro se proyecta sobre el centro horizontal y ARRIBA", () => {
    const cam = cameraFor(CENITAL_ORBIT, true);
    const v = new THREE.Vector3(view.cx, 0, -(view.cy + 100)).project(cam);
    expect(v.x).toBeCloseTo(0, 6);
    expect(v.y).toBeGreaterThan(0);
    // Y en pixeles: 100 m a la escala de la vista por encima del centro.
    const sy = (1 - (v.y + 1) / 2) * H;
    expect(sy).toBeCloseTo(H / 2 - 100 * view.scale, 4);
    // Un punto al este queda a la derecha, en el centro vertical.
    const e = new THREE.Vector3(view.cx + 100, 0, -view.cy).project(cam);
    expect(e.x).toBeGreaterThan(0);
    expect(e.y).toBeCloseTo(0, 6);
  });

  it("la camara cenital mira exactamente hacia abajo (direccion -Y)", () => {
    const cam = cameraFor(CENITAL_ORBIT, true);
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    expect(dir.x).toBeCloseTo(0, 9);
    expect(dir.y).toBeCloseTo(-1, 9);
    expect(dir.z).toBeCloseTo(0, 9);
  });
});
