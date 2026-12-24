// Barras de espera encendidas, ruta de rodaje predicha y anillo de nubes de
// la vista de tinta (Fase 22).
import * as THREE from "three";
import type { HoldModel } from "../holdLights";
import { backdropRect, sceneFrame, type GroundExtent } from "./groundTexture";
import { NO_OUTLINE_LAYER } from "./ink";

const LAMPS = 9;

export class HoldLamps {
  private mesh: THREE.InstancedMesh;
  private geo = new THREE.SphereGeometry(0.55, 8, 6);
  private mat = new THREE.MeshBasicMaterial({ color: "#ff3b2f" });
  private key = "";

  constructor(private scene: THREE.Scene, private model: HoldModel) {
    this.mesh = new THREE.InstancedMesh(this.geo, this.mat, model.bars.length * LAMPS);
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(NO_OUTLINE_LAYER);
    this.set(new Set(), 1);
    scene.add(this.mesh);
  }

  set(occupied: Set<number>, scale: number): void {
    // De lejos la lampara crece para seguir midiendo un par de pixeles.
    const size = Math.min(5, Math.max(1, Math.round(5 / scale) / 2));
    const key = [...occupied].sort().join(",") + "|" + (occupied.size ? size : 0);
    if (key === this.key) return;
    this.key = key;
    const m = new THREE.Matrix4();
    this.model.bars.forEach((b, k) => {
      const s = occupied.has(b.runway) ? size : 0;
      for (let i = 0; i < LAMPS; i++) {
        const t = (i + 0.5) / LAMPS;
        m.makeScale(s, s, s).setPosition(b.a[0] + (b.b[0] - b.a[0]) * t, 0.5, -(b.a[1] + (b.b[1] - b.a[1]) * t));
        this.mesh.setMatrixAt(k * LAMPS + i, m);
      }
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.dispose();
    this.geo.dispose();
    this.mat.dispose();
  }
}

const DASH_M = 14;
const GAP_M = 9;

// Trazos de la ruta como cuadrilateros horizontales de ancho w.
export function routeDashes(points: [number, number][], w: number): Float32Array {
  const out: number[] = [];
  let phase = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const [ax, ay] = points[i], [bx, by] = points[i + 1];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 0.01) continue;
    const ux = (bx - ax) / len, uy = (by - ay) / len;
    for (let d = 0; d < len;) {
      const inDash = phase < DASH_M;
      const step = Math.min(len - d, (inDash ? DASH_M : DASH_M + GAP_M) - phase);
      if (inDash) {
        const q = (s: number, t: number) => [ax + ux * s - uy * t, 0.4, -(ay + uy * s + ux * t)];
        const [p0, p1, p2, p3] = [q(d, -w / 2), q(d + step, -w / 2), q(d + step, w / 2), q(d, w / 2)];
        out.push(...p0, ...p1, ...p2, ...p0, ...p2, ...p3);
      }
      d += step;
      phase += step;
      if (phase >= DASH_M + GAP_M - 1e-6) phase = 0;
    }
  }
  return new Float32Array(out);
}

export class RouteRibbon {
  private mat = new THREE.MeshBasicMaterial({ color: "#ff4f9a", depthWrite: false, transparent: true, opacity: 0.95 });
  private mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
  private last: [number, number][] | null = null;
  private lastW = 0;

  constructor(private scene: THREE.Scene) {
    this.mesh.frustumCulled = false;
    this.mesh.layers.set(NO_OUTLINE_LAYER);
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  set(points: [number, number][] | null, scale: number): void {
    this.mesh.visible = !!points && points.length > 1;
    if (!points) { this.last = null; return; }
    const w = Math.min(16, Math.max(2.4, 3.6 / scale));
    if (points === this.last && Math.abs(w - this.lastW) < this.lastW * 0.15) return;
    this.last = points;
    this.lastW = w;
    this.mesh.geometry.dispose();
    this.mesh.geometry = new THREE.BufferGeometry();
    this.mesh.geometry.setAttribute("position", new THREE.BufferAttribute(routeDashes(points, w), 3));
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}

// Nubes desde el borde del mapa hacia afuera. Van con el resto de la escena:
// los aviones que vuelan mas alto quedan por encima.
const CLOUD_Y = 130;
export const CLOUD_START_M = -40;
// El suelo se corta un poco antes de donde la nube ya es opaca.
export const CLOUD_CLEAR_INSET_M = 52;

// Distancia con signo al rectangulo de esquinas redondeadas del anillo.
// Negativa adentro, igual que el shader de CloudRing.
export function cloudRectDist(
  extent: { minX: number; maxX: number; minY: number; maxY: number },
  x: number,
  y: number
): number {
  const cx = (extent.minX + extent.maxX) / 2;
  const cy = (extent.minY + extent.maxY) / 2;
  const hx = (extent.maxX - extent.minX) / 2;
  const hy = (extent.maxY - extent.minY) / 2;
  const radius = 0.35 * Math.min(hx, hy);
  const qx = Math.abs(x - cx) - hx + radius;
  const qy = Math.abs(y - cy) - hy + radius;
  const ox = Math.max(qx, 0);
  const oy = Math.max(qy, 0);
  return Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - radius;
}

// El mismo hueco que deja libre el anillo de nubes. Fuera de el no
// se dibuja suelo, casas, autos ni arboles: quedarian debajo de la nube.
export function insideCloudClear(
  extent: { minX: number; maxX: number; minY: number; maxY: number },
  x: number,
  y: number
): boolean {
  return cloudRectDist(extent, x, y) < -CLOUD_CLEAR_INSET_M;
}

// Contorno del hueco, para recortar el dibujo del suelo.
export function cloudClearRing(
  extent: { minX: number; maxX: number; minY: number; maxY: number },
  steps = 10
): [number, number][] {
  const cx = (extent.minX + extent.maxX) / 2;
  const cy = (extent.minY + extent.maxY) / 2;
  const hx = Math.max(1, (extent.maxX - extent.minX) / 2 - CLOUD_CLEAR_INSET_M);
  const hy = Math.max(1, (extent.maxY - extent.minY) / 2 - CLOUD_CLEAR_INSET_M);
  const radius = Math.max(0, 0.35 * Math.min(
    (extent.maxX - extent.minX) / 2,
    (extent.maxY - extent.minY) / 2
  ) - CLOUD_CLEAR_INSET_M);
  const ix = Math.max(0, hx - radius);
  const iy = Math.max(0, hy - radius);
  const pts: [number, number][] = [];
  const corner = (ox: number, oy: number, a0: number) => {
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (Math.PI / 2) * (i / steps);
      pts.push([cx + ox + Math.cos(a) * radius, cy + oy + Math.sin(a) * radius]);
    }
  };
  if (radius < 1) {
    return [
      [cx - hx, cy - hy],
      [cx + hx, cy - hy],
      [cx + hx, cy + hy],
      [cx - hx, cy + hy],
    ];
  }
  corner(ix, iy, 0);
  corner(-ix, iy, Math.PI / 2);
  corner(-ix, -iy, Math.PI);
  corner(ix, -iy, Math.PI * 1.5);
  return pts;
}

export class CloudRing {
  private mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    depthTest: true,
    alphaTest: 0.45,
    uniforms: {
      rectA: { value: new THREE.Vector4() },
      rectB: { value: new THREE.Vector4() },
      time: { value: 0 },
      cell: { value: 620 },
      lit: { value: new THREE.Color() },
      shade: { value: new THREE.Color() },
    },
    vertexShader: `varying vec2 w;
void main() {
  vec4 p = modelMatrix * vec4(position, 1.0);
  w = p.xz;
  gl_Position = projectionMatrix * viewMatrix * p;
}`,
    fragmentShader: `varying vec2 w;
uniform vec4 rectA, rectB; // minX, minZ, maxX, maxZ
uniform float time, cell;
uniform vec3 lit, shade;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) { return noise(p) * 0.5 + noise(p * 2.1) * 0.3 + noise(p * 4.3) * 0.2; }
// Distancia a la caja con esquinas muy redondeadas.
float rectDist(vec4 r) {
  vec2 c = (r.xy + r.zw) * 0.5, h = (r.zw - r.xy) * 0.5;
  float R = 0.35 * min(h.x, h.y);
  vec2 q = abs(w - c) - h + R;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - R;
}
void main() {
  float d = min(rectDist(rectA), rectDist(rectB));
  vec2 p = w + vec2(time * 4.0, time * 1.5);
  float n = fbm(p / 620.0);
  float edge = d - ${CLOUD_START_M.toFixed(1)} + (n - 0.5) * 8.0;
  float a = smoothstep(-2.0, 12.0, edge);
  if (a < 0.55) discard;
  float m = fbm(p / cell), body = fbm(p / cell + vec2(0.29, -0.19));
  // Dos tonos, como el resto de la tinta. Opaca: no se ve nada debajo.
  float t = smoothstep(0.02, 0.06, m - body + 0.05) * 0.55 + 0.25 * smoothstep(0.5, 0.56, m);
  gl_FragColor = vec4(mix(shade, lit, t), 1.0);
}`,
  });
  // Fase 39: el plano es unitario y set() lo escala al rect de fondo
  // de la escena (antes: 140 x 140 km de ruido fbm sombreado por píxel
  // sobre toda la pantalla al alejar la vista).
  private geo = new THREE.PlaneGeometry(1, 1);
  private mesh = new THREE.Mesh(this.geo, this.mat);

  constructor(private scene: THREE.Scene) {
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.y = CLOUD_Y;
    this.mesh.layers.set(NO_OUTLINE_LAYER);
    this.mesh.renderOrder = 5;
    scene.add(this.mesh);
  }

  set(extents: GroundExtent[], night: boolean): void {
    this.mesh.visible = extents.length > 0;
    if (!extents.length) return;
    const frame = sceneFrame(extents);
    if (frame) {
      const bd = backdropRect(frame);
      this.mesh.scale.set(bd.maxX - bd.minX, bd.maxY - bd.minY, 1);
      this.mesh.position.set(
        (bd.minX + bd.maxX) / 2,
        CLOUD_Y,
        -(bd.minY + bd.maxY) / 2
      );
    }
    // La Regional se mira de lejos: nubes mas grandes.
    this.mat.uniforms.cell.value = extents.length > 1 ? 2600 : 620;
    const v = (u: string, e: GroundExtent) => (this.mat.uniforms[u].value as THREE.Vector4).set(e.minX, -e.maxY, e.maxX, -e.minY);
    v("rectA", extents[0]);
    v("rectB", extents[1] ?? extents[0]);
    (this.mat.uniforms.lit.value as THREE.Color).set(night ? "#59648c" : "#fdfbf5");
    (this.mat.uniforms.shade.value as THREE.Color).set(night ? "#465078" : "#dfe6ec");
  }

  update(tSec: number): void {
    this.mat.uniforms.time.value = tSec;
  }

  dispose(): void {
    this.scene.remove(this.mesh);
    this.geo.dispose();
    this.mat.dispose();
  }
}
