// Fase 38: capa de clima en la escena WebGL. Poligonos SIGMET /
// G-AIRMET translucidos con borde, por familia de peligro, y marcas
// de PIREP (disco + anillo) por severidad. Sigue el patron de
// fieldMarks.ts: la capa se reconstruye SOLO cuando cambia la
// identidad de los datos (el poll de clima, cada minutos); por
// frame el set() es un no-op y no hay trabajo nuevo en el loop
// (regla de la Fase 35).
import * as THREE from "three";
import { HAZARD_COLORS, PIREP_LEVEL_COLORS, type WxScene } from "../wx";
import { NO_OUTLINE_LAYER } from "./ink";

// Altura de dibujo: apenas sobre el suelo horneado para no pelear
// con los tiles, muy por debajo de cualquier avion en el aire.
const WX_Y = 2.5;

export class WxLayer {
  private group = new THREE.Group();
  private data: WxScene | null = null;
  private pickablesList: THREE.Object3D[] = [];

  constructor(private scene: THREE.Scene) {
    this.group.layers.set(NO_OUTLINE_LAYER);
    scene.add(this.group);
  }

  pickables(): THREE.Object3D[] {
    return this.pickablesList;
  }

  private clear(): void {
    for (const child of [...this.group.children]) {
      this.group.remove(child);
      child.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = (mesh as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
    }
    this.pickablesList = [];
  }

  set(data: WxScene | null): void {
    if (data === this.data) return;
    this.data = data;
    this.clear();
    if (!data) return;
    for (const s of data.sigmet) {
      if (s.ring.length < 3) continue;
      const color = HAZARD_COLORS[s.kind];
      const shape = new THREE.Shape(s.ring.map(([x, y]) => new THREE.Vector2(x, y)));
      const fill = new THREE.Mesh(
        new THREE.ShapeGeometry(shape),
        new THREE.MeshBasicMaterial({
          color,
          transparent: true,
          opacity: 0.15,
          depthWrite: false,
          side: THREE.DoubleSide,
        })
      );
      fill.rotation.x = -Math.PI / 2;
      fill.position.y = WX_Y;
      fill.renderOrder = 4;
      fill.layers.set(NO_OUTLINE_LAYER);
      fill.userData.wxId = `sig:${s.id}`;
      this.group.add(fill);
      this.pickablesList.push(fill);

      const linePts = [...s.ring, s.ring[0]].map(
        ([x, y]) => new THREE.Vector3(x, y, 0)
      );
      const line = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints(linePts),
        new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.9 })
      );
      line.rotation.x = -Math.PI / 2;
      line.position.y = WX_Y;
      line.renderOrder = 5;
      line.layers.set(NO_OUTLINE_LAYER);
      this.group.add(line);
    }
    for (const p of data.pireps) {
      const color = PIREP_LEVEL_COLORS[p.level];
      const disc = new THREE.Mesh(
        new THREE.CircleGeometry(120, 24),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, depthWrite: false })
      );
      disc.rotation.x = -Math.PI / 2;
      disc.position.set(p.x, WX_Y, -p.y);
      disc.renderOrder = 6;
      disc.layers.set(NO_OUTLINE_LAYER);
      disc.userData.wxId = p.id;
      this.group.add(disc);
      this.pickablesList.push(disc);

      const ring = new THREE.Mesh(
        new THREE.RingGeometry(165, 215, 24),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide })
      );
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(p.x, WX_Y, -p.y);
      ring.renderOrder = 6;
      ring.layers.set(NO_OUTLINE_LAYER);
      this.group.add(ring);
    }
  }

  dispose(): void {
    this.clear();
    this.scene.remove(this.group);
  }
}
