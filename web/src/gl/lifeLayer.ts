// Arboles, autos, torres de luz, transito y tren de una placa (Fase 22): todo
// instanciado. El plan es puro y vive en life.ts.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { along, planLife, trainAt, TRAIN_LEN, type LifePlan, type Lane } from "../life";
import { hitsAnyAircraft, type ClearAircraft } from "../vehicleClear";
import { RAIL_DECK_M, roadDeckZ } from "../heroes/models";
import { chunkByCell } from "../viewCulling";
import type { GeoFeature } from "../types";
import { NO_OUTLINE_LAYER, surface } from "./ink";

const TREE_MIN_SCALE = 0.3; // px por metro
const CAR_MIN_SCALE = 0.6;
const TRAFFIC_MIN_SCALE = 0.25;
// Mas lejos el trazo tapa el auto entero y el lote se vuelve negro.
const CAR_OUTLINE_SCALE = 1.8;
// Fase 32: menos transito. Un auto cada 320 m de carril y un vehiculo de
// rampa cada 1,2 km, con un tope por aeropuerto (antes IAD movia ~430
// autos y ~190 camionetas a la vez).
const CAR_SPACING_M = 320;
const TRUCK_SPACING_M = 1200;
const MAX_CARS = 160;
const MAX_TRUCKS = 28;
const TRAIN_CARS = 6;

function tint(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(color);
  const n = geo.getAttribute("position").count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  return geo;
}

function box(l: number, h: number, w: number, x: number, y: number, z: number, color: string): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(l, h, w);
  g.translate(x, y, z);
  return tint(g, color);
}

// Arboles de alto 1: se escalan por instancia.
function roundTree(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.035, 0.05, 0.35, 5);
  trunk.translate(0, 0.17, 0);
  const big = new THREE.IcosahedronGeometry(0.34, 1);
  big.scale(1, 0.95, 1);
  big.translate(0, 0.64, 0);
  const small = new THREE.IcosahedronGeometry(0.22, 0);
  small.translate(0.2, 0.48, 0.12);
  return mergeGeometries([tint(trunk, "#8a7460"), tint(big, "#8fb07f"), tint(small, "#84a676")])!;
}

function coniferTree(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.03, 0.04, 0.2, 5);
  trunk.translate(0, 0.1, 0);
  const low = new THREE.ConeGeometry(0.26, 0.55, 8);
  low.translate(0, 0.42, 0);
  const top = new THREE.ConeGeometry(0.18, 0.45, 8);
  top.translate(0, 0.77, 0);
  return mergeGeometries([tint(trunk, "#8a7460"), tint(low, "#6f9072"), tint(top, "#7a9b7b")])!;
}

const carGeo = () => mergeGeometries([
  box(4.4, 0.75, 1.8, 0, 0.72, 0, "#ffffff"),
  box(2.3, 0.6, 1.6, -0.2, 1.38, 0, "#7d8ba0"),
  box(4.1, 0.3, 1.7, 0, 0.22, 0, "#4a5064"),
])!;

const truckGeo = () => mergeGeometries([
  box(1.7, 1.6, 2.1, 2, 1.2, 0, "#f2c230"),
  box(0.2, 0.7, 1.8, 2.8, 1.6, 0, "#5f7088"),
  box(3.9, 2.1, 2.2, -0.9, 1.55, 0, "#ffffff"),
  box(5.4, 0.4, 1.9, 0, 0.35, 0, "#4a5064"),
])!;

const trainGeo = () => mergeGeometries([
  box(22.3, 2.7, 3, 0, 1.75, 0, "#e4e6e8"),
  box(22.35, 0.8, 3.05, 0, 2.1, 0, "#5f7088"),
  box(22.4, 0.3, 3.06, 0, 0.95, 0, "#9c8fb0"),
  box(21, 0.3, 2.2, 0, 3.25, 0, "#c3c7cc"),
])!;

const CAR_TONES = ["#fbf7ee", "#fbf7ee", "#c9ccd2", "#8b92a1", "#565c70", "#c9553f", "#5f8fb0", "#a9b98a", "#e2c27a"];

export class LifeLayer {
  private group = new THREE.Group();
  private trees: THREE.InstancedMesh[] = [];
  private cars: THREE.InstancedMesh[] = [];
  private traffic: { mesh: THREE.InstancedMesh; lamps: THREE.InstancedMesh; items: { lane: Lane; at: number; d: number }[] }[] = [];
  private lastT = 0;
  private train: THREE.InstancedMesh | null = null;
  private mastLamps: THREE.Mesh | null = null;
  private plan: LifePlan;
  private disposables: { dispose(): void }[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private p = new THREE.Vector3();
  private s = new THREE.Vector3(1, 1, 1);
  private up = new THREE.Vector3(0, 1, 0);

  constructor(private scene: THREE.Scene, features: GeoFeature[]) {
    this.plan = planLife(features);
    const mat = this.keep(surface({ vertexColors: true, roughness: 0.95 }));
    const lampMat = this.keep(new THREE.MeshBasicMaterial({ color: "#fff0c2" }));
    this.buildTrees(mat);
    this.buildCars(mat);
    this.buildMasts(mat, lampMat);
    const beamMat = this.keep(new THREE.MeshBasicMaterial({
      color: "#ffe9b0", transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    for (const truck of [false, true]) this.buildTraffic(truck, mat, beamMat);
    if (this.plan.trains.length) {
      this.train = this.instanced(this.keep(trainGeo()), mat, this.plan.trains.length * TRAIN_CARS);
      this.train.frustumCulled = false;
    }
    scene.add(this.group);
  }

  private keep<T extends { dispose(): void }>(o: T): T {
    this.disposables.push(o);
    return o;
  }

  private instanced(geo: THREE.BufferGeometry, mat: THREE.Material, n: number): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, n);
    mesh.receiveShadow = true;
    this.group.add(mesh);
    return mesh;
  }

  private place(mesh: THREE.InstancedMesh, i: number, x: number, y: number, z: number, ang: number, s = 1): void {
    this.q.setFromAxisAngle(this.up, ang);
    this.m.compose(this.p.set(x, z, -y), this.q, this.s.setScalar(s));
    mesh.setMatrixAt(i, this.m);
  }

  private buildTrees(mat: THREE.Material): void {
    const c = new THREE.Color();
    for (const conifer of [false, true]) {
      const geo = this.keep(conifer ? coniferTree() : roundTree());
      const list = this.plan.trees.filter((t) => t.conifer === conifer);
      for (const chunk of chunkByCell(list, (t) => t.x, (t) => t.y)) {
        const mesh = this.instanced(geo, mat, chunk.items.length);
        mesh.castShadow = true;
        chunk.items.forEach((t, i) => {
          this.place(mesh, i, t.x, t.y, 0, t.tone * 6.28, t.h);
          mesh.setColorAt(i, c.setHSL(0.24 + t.tone * 0.05, 0.12, 0.8 + t.tone * 0.18));
        });
        mesh.computeBoundingSphere();
        this.trees.push(mesh);
      }
    }
  }

  private buildCars(mat: THREE.Material): void {
    const geo = this.keep(carGeo());
    const c = new THREE.Color();
    for (const chunk of chunkByCell(this.plan.cars, (t) => t.x, (t) => t.y)) {
      const mesh = this.instanced(geo, mat, chunk.items.length);
      mesh.castShadow = true;
      chunk.items.forEach((t, i) => {
        this.place(mesh, i, t.x, t.y, 0, t.ang);
        mesh.setColorAt(i, c.set(CAR_TONES[Math.floor(t.tone * CAR_TONES.length)]));
      });
      mesh.computeBoundingSphere();
      this.cars.push(mesh);
    }
  }

  private buildMasts(mat: THREE.Material, lampMat: THREE.Material): void {
    const solid: THREE.BufferGeometry[] = [], lamps: THREE.BufferGeometry[] = [];
    for (const t of this.plan.masts) {
      const pole = new THREE.CylinderGeometry(0.22, 0.4, 26, 8);
      pole.translate(0, 13, 0);
      const head = [tint(pole, "#b8bcc4"), box(1, 0.5, 5, 0.3, 26, 0, "#565c70")];
      const lamp = new THREE.BoxGeometry(0.6, 1.4, 5.6);
      lamp.translate(1.1, 25.9, 0);
      for (const g of [...head, lamp]) {
        g.rotateY(t.ang);
        g.translate(t.x, 0, -t.y);
      }
      solid.push(...head);
      lamps.push(lamp);
    }
    if (!solid.length) return;
    const mesh = new THREE.Mesh(this.keep(mergeGeometries(solid)!), mat);
    mesh.castShadow = true;
    this.group.add(mesh);
    this.mastLamps = new THREE.Mesh(this.keep(mergeGeometries(lamps)!), lampMat);
    this.mastLamps.layers.set(NO_OUTLINE_LAYER);
    this.group.add(this.mastLamps);
    for (const g of [...solid, ...lamps]) g.dispose();
  }

  private buildTraffic(truck: boolean, mat: THREE.Material, lampMat: THREE.Material): void {
    const items: { lane: Lane; at: number; d: number }[] = [];
    const lanes = this.plan.lanes.filter((l) => l.truck === truck);
    const cap = truck ? MAX_TRUCKS : MAX_CARS;
    const total = lanes.reduce((s, l) => s + l.len, 0);
    // Si el tope corta, se reparte en proporcion al largo de cada carril.
    const step = Math.max(truck ? TRUCK_SPACING_M : CAR_SPACING_M, total / cap);
    lanes.forEach((lane, k) => {
      const n = Math.max(lane.len >= step / 2 ? k % 2 : 0, Math.round(lane.len / step));
      for (let i = 0; i < n; i++) {
        const at = ((i + ((k * 0.37) % 1)) * lane.len) / n;
        items.push({ lane, at, d: at });
      }
    });
    if (!items.length) return;
    const mesh = this.instanced(this.keep(truck ? truckGeo() : carGeo()), mat, items.length);
    mesh.frustumCulled = false;
    const c = new THREE.Color();
    items.forEach((_, i) => mesh.setColorAt(i, c.set(truck ? "#ffffff" : CAR_TONES[(i * 7) % CAR_TONES.length])));
    // Faros y su charco en el asfalto, solo de noche.
    const front = truck ? 2.95 : 2.25;
    const lampGeo = new THREE.BoxGeometry(0.3, 0.4, 1.7);
    lampGeo.translate(front, 0.75, 0);
    const beam = new THREE.PlaneGeometry(9, 2.6);
    beam.rotateX(-Math.PI / 2);
    beam.translate(front + 5, 0.25, 0);
    const lamps = this.instanced(this.keep(mergeGeometries([lampGeo, beam])!), lampMat, items.length);
    lamps.frustumCulled = false;
    lamps.layers.set(NO_OUTLINE_LAYER);
    this.traffic.push({ mesh, lamps, items });
  }

  update(tSec: number, scale: number, night: boolean, aircraft: readonly ClearAircraft[] = []): void {
    const dt = this.lastT > 0 ? Math.min(0.1, Math.max(0, tSec - this.lastT)) : 0.016;
    this.lastT = tSec;
    for (const t of this.trees) t.visible = scale >= TREE_MIN_SCALE;
    const carLayer = scale >= CAR_OUTLINE_SCALE ? 0 : NO_OUTLINE_LAYER;
    for (const t of this.cars) {
      t.visible = scale >= CAR_MIN_SCALE;
      t.layers.set(carLayer);
    }
    if (this.mastLamps) this.mastLamps.visible = night;
    for (const { mesh, lamps, items } of this.traffic) {
      mesh.visible = scale >= TRAFFIC_MIN_SCALE;
      mesh.layers.set(carLayer);
      lamps.visible = mesh.visible && night;
      if (!mesh.visible) continue;
      items.forEach((item, i) => {
        const { lane } = item;
        const next = (item.d + dt * lane.mps) % lane.len;
        const probe = along(lane.path, lane.cum, lane.dir === 1 ? next : lane.len - next);
        const px = probe.x - probe.uy * lane.off;
        const py = probe.y + probe.ux * lane.off;
        // Si el paso siguiente pisa un avion, el vehiculo espera.
        if (!hitsAnyAircraft(px, py, aircraft, lane.truck ? 8 : 5)) item.d = next;
        const d = item.d;
        const p = along(lane.path, lane.cum, lane.dir === 1 ? d : lane.len - d);
        const ux = p.ux * lane.dir, uy = p.uy * lane.dir;
        // off se mide sobre el sentido de la via, no del auto.
        const z = lane.bridge ? roadDeckZ(d, lane.len) : 0;
        this.place(mesh, i, p.x - p.uy * lane.off, p.y + p.ux * lane.off, z, Math.atan2(uy, ux));
        lamps.setMatrixAt(i, this.m);
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (night) lamps.instanceMatrix.needsUpdate = true;
    }
    if (this.train) {
      this.train.visible = scale >= TRAFFIC_MIN_SCALE;
      if (!this.train.visible) return;
      this.plan.trains.forEach((line, k) => {
        // La segunda via corre en contra y desfasada.
        const s = trainAt({ len: line.len, stop: k === 1 && line.stop !== null ? line.len - line.stop : line.stop }, tSec + k * 110);
        const mid = k === 1 ? line.len - s : s;
        for (let c = 0; c < TRAIN_CARS; c++) {
          const d = mid + (c - (TRAIN_CARS - 1) / 2) * (TRAIN_LEN / TRAIN_CARS);
          const off = d < 11 || d > line.len - 11;
          const p = along(line.path, line.cum, Math.min(line.len, Math.max(0, d)));
          this.place(this.train!, k * TRAIN_CARS + c, p.x, p.y, RAIL_DECK_M + 0.2, Math.atan2(p.uy, p.ux), off ? 0 : 1);
        }
      });
      this.train.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    this.scene.remove(this.group);
    this.group.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); });
    for (const d of this.disposables) d.dispose();
  }
}
