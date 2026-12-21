// Fase 43: capa de radar NEXRAD en la escena WebGL. Un plano con
// la imagen georreferenciada que sirve el proxy (/api/radar), a
// ras del suelo (sobre el plano base y los tiles, debajo de los
// poligonos de clima de la Fase 38 y de cualquier avion). Sigue el
// patron de wxLayer.ts: el set() es un no-op si la identidad de
// los datos no cambio, asi que no hay trabajo por frame; la
// textura se crea solo cuando llega una imagen nueva (cada
// ~5 min con la capa encendida).
import * as THREE from "three";
import { RADAR_OPACITY, type RadarSceneData } from "../radar";
import { NO_OUTLINE_LAYER } from "./ink";

// Altura de dibujo: sobre el suelo horneado (y=0) y sus tiles,
// debajo de la capa de clima (2,5 m) y de los puentes/aviones.
const RADAR_Y = 1.2;

export class RadarLayer {
  private group = new THREE.Group();
  private data: RadarSceneData | null = null;
  private tex: THREE.Texture | null = null;
  private mesh: THREE.Mesh | null = null;

  constructor(private scene: THREE.Scene) {
    this.group.layers.set(NO_OUTLINE_LAYER);
    scene.add(this.group);
  }

  private clear(): void {
    if (this.mesh) {
      this.group.remove(this.mesh);
      this.mesh.geometry.dispose();
      (this.mesh.material as THREE.Material).dispose();
      this.mesh = null;
    }
    if (this.tex) {
      this.tex.dispose();
      this.tex = null;
    }
  }

  set(data: RadarSceneData | null): void {
    if (data === this.data) return;
    this.data = data;
    this.clear();
    if (!data) return;
    const { rect } = data;
    const w = rect.maxX - rect.minX;
    const h = rect.maxY - rect.minY;
    if (!(w > 0) || !(h > 0)) return;
    const tex = new THREE.Texture(data.image);
    tex.needsUpdate = true;
    tex.colorSpace = THREE.SRGBColorSpace;
    this.tex = tex;
    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: RADAR_OPACITY,
        depthWrite: false,
      })
    );
    // El mismo convenio que el plano de suelo (renderer.ts): tras
    // rotar -90 en X, el borde superior de la imagen (v=1, el
    // norte de la caja) queda hacia -Z. Centro en el centro del
    // rectangulo, con Z = -centroY.
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set((rect.minX + rect.maxX) / 2, RADAR_Y, -(rect.minY + rect.maxY) / 2);
    mesh.renderOrder = 3;
    mesh.layers.set(NO_OUTLINE_LAYER);
    this.mesh = mesh;
    this.group.add(mesh);
  }

  dispose(): void {
    this.clear();
    this.scene.remove(this.group);
  }
}
