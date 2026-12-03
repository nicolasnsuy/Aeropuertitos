// Kit de los edificios modelados a mano (Fase 21). Trabaja en metros locales
// (x este, y norte, z arriba) y junta todo en dos mallas por placa: solidos
// con color por vertice y vidrio con la textura de fachada.
import * as THREE from "three";

export type P2 = [number, number];
export type P3 = [number, number, number];

export const C = {
  concrete: "#e9dcc6", base: "#cfc2ae", roof: "#f7efe0", fascia: "#d8ccb8",
  metal: "#cfc8bd", dark: "#565c70", glass: "#8fc0dc", deepGlass: "#5f8fb0",
  solar: "#45608c", plant: "#b8b4ae", red: "#c9553f", deck: "#d9d2c6", white: "#fbf7ee",
};

export function signedArea(path: P2[]): number {
  let a = 0;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    a += path[j][0] * path[i][1] - path[i][0] * path[j][1];
  }
  return a / 2;
}

// Anillo abierto (sin repetir el primer punto) y antihorario.
export function ccw(path: P2[]): P2[] {
  const open = path.length > 1 && path[0][0] === path[path.length - 1][0] && path[0][1] === path[path.length - 1][1]
    ? path.slice(0, -1) : [...path];
  return signedArea(open) < 0 ? open.reverse() : open;
}

export function inside(x: number, y: number, path: P2[]): boolean {
  let hit = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const [xi, yi] = path[i], [xj, yj] = path[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

// Marco local: s a lo largo de u, t a su izquierda.
export class Frame {
  readonly vx: number;
  readonly vy: number;
  constructor(readonly o: P2, readonly ux: number, readonly uy: number) {
    this.vx = -uy;
    this.vy = ux;
  }
  at(s: number, t: number): P2 {
    return [this.o[0] + this.ux * s + this.vx * t, this.o[1] + this.uy * s + this.vy * t];
  }
  to(p: P2): P2 {
    const dx = p[0] - this.o[0], dy = p[1] - this.o[1];
    return [dx * this.ux + dy * this.uy, dx * this.vx + dy * this.vy];
  }
  get angle(): number {
    return Math.atan2(this.uy, this.ux);
  }
}

// Marco con u paralelo al lado mas largo del poligono, y su caja.
export function frameOf(path: P2[]): { f: Frame; len: number; wid: number } {
  const ring = ccw(path);
  let best = 0, ux = 1, uy = 0;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l > best) { best = l; ux = (b[0] - a[0]) / l; uy = (b[1] - a[1]) / l; }
  }
  const probe = new Frame([0, 0], ux, uy);
  let s0 = Infinity, s1 = -Infinity, t0 = Infinity, t1 = -Infinity;
  for (const p of ring) {
    const [s, t] = probe.to(p);
    s0 = Math.min(s0, s); s1 = Math.max(s1, s); t0 = Math.min(t0, t); t1 = Math.max(t1, t);
  }
  return { f: new Frame(probe.at(s0, t0), ux, uy), len: s1 - s0, wid: t1 - t0 };
}

export class HeroKit {
  solid: THREE.BufferGeometry[] = [];
  glass: THREE.BufferGeometry[] = [];

  private push(list: THREE.BufferGeometry[], geo: THREE.BufferGeometry, color: (ny: number) => string) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const n = g.getAttribute("position").count;
    const nor = g.getAttribute("normal");
    const arr = new Float32Array(n * 3);
    const c = new THREE.Color();
    for (let i = 0; i < n; i++) {
      c.set(color(nor.getY(i)));
      arr.set([c.r, c.g, c.b], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    g.clearGroups();
    list.push(g);
  }

  // Malla cruda ya armada (Fase 30): triangulos y color por vertice, en
  // UNA geometria (miles de casas sin miles de objetos).
  raw(pos: number[], col: number[]) {
    if (!pos.length) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pos), 3));
    g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array((pos.length / 3) * 2), 2));
    g.setAttribute("color", new THREE.BufferAttribute(new Float32Array(col), 3));
    g.computeVertexNormals();
    this.solid.push(g);
  }

  // Cuadrilatero, antihorario visto desde afuera.
  quad(a: P3, b: P3, c: P3, d: P3, color: string, uv?: [P2, P2, P2, P2]) {
    const g = new THREE.BufferGeometry();
    const tri = [a, b, c, a, c, d];
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(tri.flatMap((p) => [p[0], p[2], -p[1]])), 3));
    const t = uv ? [uv[0], uv[1], uv[2], uv[0], uv[2], uv[3]] : tri.map(() => [0, 0] as P2);
    g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(t.flat()), 2));
    g.computeVertexNormals();
    this.push(uv ? this.glass : this.solid, g, () => color);
  }

  prism(path: P2[], z0: number, z1: number, wall: string, roof = wall) {
    const shape = new THREE.Shape(ccw(path).map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(shape, { depth: z1 - z0, bevelEnabled: false });
    g.rotateX(-Math.PI / 2);
    g.translate(0, z0, 0);
    this.push(this.solid, g, (ny) => (ny > 0.5 ? roof : wall));
  }

  box(x: number, y: number, z0: number, len: number, wid: number, h: number, angle: number, color: string, top = color) {
    const g = new THREE.BoxGeometry(len, h, wid);
    g.rotateY(angle);
    g.translate(x, z0 + h / 2, -y);
    this.push(this.solid, g, (ny) => (ny > 0.5 ? top : color));
  }

  cyl(x: number, y: number, z0: number, h: number, r0: number, r1: number, color: string, sides = 12) {
    const g = new THREE.CylinderGeometry(r1, r0, h, sides);
    g.translate(x, z0 + h / 2, -y);
    this.push(this.solid, g, () => color);
  }

  // Seis caras entre dos cuadrados (abajo y arriba, antihorarios desde arriba).
  hexa(bot: [P3, P3, P3, P3], top: [P3, P3, P3, P3], color: string) {
    this.quad(top[0], top[1], top[2], top[3], color);
    this.quad(bot[3], bot[2], bot[1], bot[0], color);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      this.quad(bot[i], bot[j], top[j], top[i], color);
    }
  }

  // Muro de vidrio a lo largo del anillo. UV en metros, como los extruidos.
  glassWall(path: P2[], z0: number, z1: number) {
    const ring = ccw(path);
    for (let i = 0; i < ring.length; i++) this.glassEdge(ring[i], ring[(i + 1) % ring.length], z0, z1, z1);
  }

  // Panel de vidrio con alto distinto en cada punta; afuera a la derecha.
  glassEdge(a: P2, b: P2, z0: number, za: number, zb: number) {
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 0.05) return;
    this.quad([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], zb], [a[0], a[1], za], "#ffffff",
      [[0, z0], [l, z0], [l, zb], [0, za]]);
  }

  // Parapeto: una tira por lado.
  rim(path: P2[], z: number, h = 0.7, color = C.fascia, w = 0.5) {
    const ring = ccw(path);
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 0.6) return;
      this.box((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z, l + w, w, h, Math.atan2(b[1] - a[1], b[0] - a[0]), color, C.white);
    });
  }
}
