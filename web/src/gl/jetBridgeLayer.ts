// Puentes de embarque de una placa (Fase 21): cada pieza es una malla
// instanciada, asi todos los puentes cuestan una docena de draw calls.
import * as THREE from "three";
import { surface } from "./ink";
import type { Pt } from "./jetBridge";

interface Piece {
  mesh: THREE.InstancedMesh;
  // Posicion a lo largo del puente (fraccion del largo + metros), altura y
  // escala en x (0 = pieza rigida; si no, fraccion del largo).
  at: number;
  off: number;
  stretch: number;
  side: number;
}

const FLOOR_M = 3.5;

export class JetBridgeLayer {
  private group = new THREE.Group();
  private pieces: Piece[] = [];
  private keys: string[] = [];
  private dirty = false;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private up = new THREE.Vector3(0, 1, 0);
  private mats: THREE.Material[] = [];

  constructor(private scene: THREE.Scene, count: number, ribbed: THREE.Material) {
    const solid = surface({ color: "#cfd3d6", roughness: 0.8 });
    const roof = surface({ color: "#eef0f1", roughness: 0.8 });
    const dark = surface({ color: "#6a7185", roughness: 0.8 });
    const glass = surface({ color: "#8fc0dc", roughness: 0.4 });
    const warn = surface({ color: "#f2c230", roughness: 0.8 });
    this.mats = [ribbed, solid, roof, dark, glass, warn];
    const add = (
      geo: THREE.BufferGeometry, mat: THREE.Material, y: number,
      at: number, off: number, stretch = 0, side = 0
    ) => {
      geo.translate(0, y, 0);
      const mesh = new THREE.InstancedMesh(geo, mat, count);
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      this.group.add(mesh);
      this.pieces.push({ mesh, at, off, stretch, side });
    };
    const tunnel = (h: number, w: number) => {
      const g = new THREE.BoxGeometry(1, h, w);
      g.translate(0.5, 0, 0);
      return g;
    };
    // Rotonda con cubierta, sobre su pilar.
    add(new THREE.CylinderGeometry(0.8, 1, 2.3, 10), solid, 1.15, 0, 0);
    add(new THREE.CylinderGeometry(2.3, 2.3, 2.9, 14), solid, FLOOR_M + 0.1, 0, 0);
    add(new THREE.CylinderGeometry(2.5, 2.5, 0.25, 14), roof, FLOOR_M + 1.65, 0, 0);
    // Tres tramos telescopicos, del mas grueso al mas fino.
    add(tunnel(2.9, 2.7), ribbed, FLOOR_M, 0, 1, 0.42);
    add(tunnel(2.65, 2.4), ribbed, FLOOR_M, 0.36, 0, 0.36);
    add(tunnel(2.4, 2.1), ribbed, FLOOR_M, 0.66, 0, 0.33);
    // Cabina con ventana y fuelle amarillo hacia el avion.
    add(new THREE.CylinderGeometry(1.75, 1.75, 2.7, 12), solid, FLOOR_M, 1, -0.6);
    add(new THREE.CylinderGeometry(1.8, 1.8, 0.7, 12), glass, FLOOR_M + 0.5, 1, -0.6);
    add(new THREE.CylinderGeometry(1.95, 1.95, 0.22, 12), roof, FLOOR_M + 1.45, 1, -0.6);
    add(new THREE.BoxGeometry(1.2, 2.5, 2.6), dark, FLOOR_M, 1, 0.8);
    // Columna, travesano y ruedas.
    for (const side of [-1, 1]) {
      add(new THREE.BoxGeometry(0.35, 2.6, 0.35), warn, 1.5, 0.78, 0, 0, side * 1.1);
      const wheel = new THREE.CylinderGeometry(0.55, 0.55, 0.45, 12);
      wheel.rotateX(Math.PI / 2);
      add(wheel, dark, 0.55, 0.78, 0, 0, side * 1.1);
    }
    add(new THREE.BoxGeometry(0.5, 0.4, 2.8), solid, 2.2, 0.78, 0);
    // Escalera de servicio al costado de la cabina.
    const stair = new THREE.BoxGeometry(3.4, 0.3, 0.8);
    stair.rotateZ(0.8);
    add(stair, solid, 1.5, 0.88, 0, 0, 2.1);
    for (let i = 0; i < count; i++) this.hide(i);
    this.commit();
    scene.add(this.group);
  }

  hide(i: number): void {
    if (this.keys[i] === "") return;
    this.keys[i] = "";
    this.m.makeScale(0, 0, 0);
    for (const p of this.pieces) p.mesh.setMatrixAt(i, this.m);
    this.dirty = true;
  }

  // Puente de `from` (rotonda) a `head` (puerta), de al menos minLen metros.
  set(i: number, from: Pt, head: Pt, minLen: number): void {
    const dx = head[0] - from[0], dy = head[1] - from[1];
    const len = Math.max(minLen, Math.hypot(dx, dy));
    const a = Math.atan2(dy, dx);
    const key = `${from[0]},${from[1]},${len.toFixed(2)},${a.toFixed(3)}`;
    if (this.keys[i] === key) return;
    this.keys[i] = key;
    this.q.setFromAxisAngle(this.up, a);
    const ux = Math.cos(a), uy = Math.sin(a);
    for (const p of this.pieces) {
      const d = len * p.at + p.off;
      this.m.compose(
        new THREE.Vector3(from[0] + ux * d + uy * p.side, 0, -(from[1] + uy * d - ux * p.side)),
        this.q,
        new THREE.Vector3(p.stretch ? len * p.stretch : 1, 1, 1)
      );
      p.mesh.setMatrixAt(i, this.m);
    }
    this.dirty = true;
  }

  commit(): void {
    if (!this.dirty) return;
    this.dirty = false;
    for (const p of this.pieces) p.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.scene.remove(this.group);
    for (const p of this.pieces) {
      p.mesh.geometry.dispose();
      p.mesh.dispose();
    }
    for (const m of this.mats) m.dispose();
  }
}
