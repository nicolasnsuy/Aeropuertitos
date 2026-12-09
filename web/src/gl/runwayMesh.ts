// Vector runway surfaces and markings for WebGL: rendered directly as crisp
// 3D geometry slightly above the ground/tile planes so runways stay razor-sharp
// at every zoom level without waiting for ground tile generation.
import * as THREE from "three";
import type { GeoFeature } from "../types";
import { INK } from "../mode";
import { INK_DAY, INK_NIGHT } from "../palette";
import { PALETTES, runwayAxis } from "../groundLayer";
import { runwayEndLabels } from "../inkGround";
import { NO_OUTLINE_LAYER, surface } from "./ink";

const RUNWAY_DEFAULT_W = 45;
const RUNWAY_ASPHALT_Y = 0.28;
const RUNWAY_MARK_Y = 0.30;
const RUNWAY_LABEL_Y = 0.305;

export interface RunwayMeshHandle {
  group: THREE.Group;
  dispose(): void;
}

// Appends a horizontal quad (two triangles, upward +Y normal) to `positions`.
// Coordinates are in airport local meters (x east, y north -> three.js x, yElev, -y).
function pushQuad(
  positions: number[],
  ax: number,
  ay: number,
  bx: number,
  by: number,
  halfW: number,
  yElev: number
): void {
  const dx = bx - ax;
  const dy = by - ay;
  const len = Math.hypot(dx, dy);
  if (len < 0.05) return;
  const nx = (-dy / len) * halfW;
  const ny = (dx / len) * halfW;
  const p0x = ax + nx, p0z = -(ay + ny);
  const p1x = ax - nx, p1z = -(ay - ny);
  const p2x = bx - nx, p2z = -(by - ny);
  const p3x = bx + nx, p3z = -(by + ny);
  // Counter-clockwise when viewed from +Y.
  positions.push(
    p0x, yElev, p0z,
    p1x, yElev, p1z,
    p2x, yElev, p2z,
    p0x, yElev, p0z,
    p2x, yElev, p2z,
    p3x, yElev, p3z
  );
}

function makeFlatGeo(positions: number[]): THREE.BufferGeometry | null {
  if (!positions.length) return null;
  const geo = new THREE.BufferGeometry();
  const posAttr = new Float32Array(positions);
  const vCount = posAttr.length / 3;
  const normals = new Float32Array(posAttr.length);
  for (let i = 0; i < vCount; i++) normals[i * 3 + 1] = 1;
  geo.setAttribute("position", new THREE.BufferAttribute(posAttr, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normals, 3));
  geo.computeBoundingSphere();
  return geo;
}

function makeDesignatorTexture(
  num: string,
  letter: string,
  color: string,
  maxAnisotropy: number
): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.clearRect(0, 0, 512, 512);
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (letter) {
    ctx.font = "700 220px Arial, sans-serif";
    ctx.fillText(num, 256, 175);
    ctx.font = "700 175px Arial, sans-serif";
    ctx.fillText(letter, 256, 365);
  } else {
    ctx.font = "700 240px Arial, sans-serif";
    ctx.fillText(num, 256, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(16, maxAnisotropy);
  return tex;
}

export function buildRunwayMeshes(
  features: GeoFeature[],
  night: boolean,
  maxAnisotropy = 8
): RunwayMeshHandle | null {
  const runways = features.filter((f) => f.kind === "runway" && f.path.length >= 2);
  if (!runways.length) return null;

  const pal = INK ? (night ? INK_NIGHT : INK_DAY) : (night ? PALETTES.night : PALETTES.day);
  const asphaltPos: number[] = [];
  const markPos: number[] = [];
  const labelSpecs: { x: number; y: number; ux: number; uy: number; num: string; letter: string }[] = [];

  for (const f of runways) {
    const [a, b] = runwayAxis(f.path);
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 100) continue;
    const ux = dx / len;
    const uy = dy / len;
    const w = f.width && f.width > 0 ? f.width : RUNWAY_DEFAULT_W;
    const at = (d: number, off: number): [number, number] => [
      a[0] + ux * d - uy * off,
      a[1] + uy * d + ux * off,
    ];

    // Runway asphalt strip
    pushQuad(asphaltPos, a[0], a[1], b[0], b[1], w / 2, RUNWAY_ASPHALT_Y);

    if (len < 300) continue;

    // Edge lines
    for (const side of [1, -1]) {
      const off = side * (w / 2 - 1.5);
      const p0 = at(0, off);
      const p1 = at(len, off);
      pushQuad(markPos, p0[0], p0[1], p1[0], p1[1], 0.45, RUNWAY_MARK_Y);
    }

    // Dashed centerline
    for (let d = 110; d + 36 < len - 110; d += 60) {
      const p0 = at(d, 0);
      const p1 = at(d + 36, 0);
      pushQuad(markPos, p0[0], p0[1], p1[0], p1[1], 0.48, RUNWAY_MARK_Y);
    }

    // Threshold bars, aiming-point blocks, and touchdown zone bars at both ends
    for (const end of [0, 1]) {
      const q = (d: number, off: number) => (end === 0 ? at(d, off) : at(len - d, -off));
      const n = w >= 40 ? 6 : 4;
      for (const side of [1, -1]) {
        for (let i = 0; i < n; i++) {
          const off = side * (2.6 + (i * (w / 2 - 6)) / Math.max(1, n - 1));
          const p0 = q(6, off);
          const p1 = q(50, off);
          pushQuad(markPos, p0[0], p0[1], p1[0], p1[1], 0.9, RUNWAY_MARK_Y);
        }
        const b0 = q(310, side * 10.5);
        const b1 = q(355, side * 10.5);
        pushQuad(markPos, b0[0], b0[1], b1[0], b1[1], 3.25, RUNWAY_MARK_Y);
        for (const [d, k] of [[155, 3], [460, 2], [610, 1]] as const) {
          for (let i = 0; i < k; i++) {
            const off = side * (9 + i * 3.2);
            const t0 = q(d, off);
            const t1 = q(d + 22, off);
            pushQuad(markPos, t0[0], t0[1], t1[0], t1[1], 0.9, RUNWAY_MARK_Y);
          }
        }
      }
    }

    // Runway end designator decals
    const refs = runwayEndLabels(f.ref, ux, uy);
    for (const end of [0, 1]) {
      const label = refs[end];
      if (!label) continue;
      const num = label.replace(/\D+$/, "");
      const letter = label.slice(num.length);
      if (!num && !letter) continue;
      const dCenter = letter ? 72 : 68;
      const p = end === 0 ? at(dCenter, 0) : at(len - dCenter, 0);
      labelSpecs.push({
        x: p[0],
        y: p[1],
        ux: end === 0 ? ux : -ux,
        uy: end === 0 ? uy : -uy,
        num,
        letter,
      });
    }
  }

  const group = new THREE.Group();
  const geos: THREE.BufferGeometry[] = [];
  const mats: THREE.Material[] = [];
  const texs: THREE.Texture[] = [];

  const asphaltGeo = makeFlatGeo(asphaltPos);
  if (asphaltGeo) {
    const asphaltMat =
      INK && night
        ? new THREE.MeshBasicMaterial({
            color: pal.runway,
            polygonOffset: true,
            polygonOffsetFactor: -4,
            polygonOffsetUnits: -4,
          })
        : surface({
            color: pal.runway,
            roughness: 0.95,
            metalness: 0,
            polygonOffset: true,
            polygonOffsetFactor: -4,
            polygonOffsetUnits: -4,
          });
    const mesh = new THREE.Mesh(asphaltGeo, asphaltMat);
    mesh.receiveShadow = true;
    mesh.layers.set(NO_OUTLINE_LAYER);
    mesh.raycast = () => undefined;
    group.add(mesh);
    geos.push(asphaltGeo);
    mats.push(asphaltMat);
  }

  const markGeo = makeFlatGeo(markPos);
  if (markGeo) {
    const markMat = new THREE.MeshBasicMaterial({
      color: pal.runwayMark,
      polygonOffset: true,
      polygonOffsetFactor: -5,
      polygonOffsetUnits: -5,
    });
    const mesh = new THREE.Mesh(markGeo, markMat);
    mesh.layers.set(NO_OUTLINE_LAYER);
    mesh.raycast = () => undefined;
    group.add(mesh);
    geos.push(markGeo);
    mats.push(markMat);
  }

  if (labelSpecs.length) {
    const labelGeo = new THREE.PlaneGeometry(34, 34);
    geos.push(labelGeo);
    const matCache = new Map<string, THREE.MeshBasicMaterial>();
    for (const spec of labelSpecs) {
      const key = `${spec.num}|${spec.letter}`;
      let mat = matCache.get(key);
      if (!mat) {
        const tex = makeDesignatorTexture(spec.num, spec.letter, pal.runwayMark, maxAnisotropy);
        if (!tex) continue;
        texs.push(tex);
        mat = new THREE.MeshBasicMaterial({
          map: tex,
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -6,
          polygonOffsetUnits: -6,
        });
        mats.push(mat);
        matCache.set(key, mat);
      }
      const mesh = new THREE.Mesh(labelGeo, mat);
      mesh.rotation.order = "YXZ";
      // Plane lies on XZ (-PI/2 around X) with +Y (top of canvas) pointing
      // along the runway direction (ux, uy) -> three.js (ux, 0, -uy).
      mesh.rotation.x = -Math.PI / 2;
      mesh.rotation.y = Math.atan2(-spec.ux, spec.uy);
      mesh.position.set(spec.x, RUNWAY_LABEL_Y, -spec.y);
      mesh.layers.set(NO_OUTLINE_LAYER);
      mesh.raycast = () => undefined;
      group.add(mesh);
    }
  }

  if (!group.children.length) return null;

  return {
    group,
    dispose() {
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
      for (const t of texs) t.dispose();
    },
  };
}
