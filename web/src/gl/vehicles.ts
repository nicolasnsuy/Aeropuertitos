// Vehiculos de superficie en WebGL (Fase 8.3): mobile lounges de IAD,
// sets de servicio junto a aviones estacionados, remolcador de pushback
// y camionetas de servicio circulando por las vias de plataforma.
// Todo procedural con primitivas de three, geometrias compartidas por
// tipo de vehiculo y materiales simples; NINGUN vehiculo proyecta
// sombra (son chicos y asi el shadow map no se re-renderiza por su
// movimiento: ver la politica de sombras de la Fase 6 en renderer.ts).
// La logica (cuando aparece cada cosa, donde va, topes) vive en los
// modulos puros lounges.ts y servicePlan.ts; esto es solo dibujo.
// Los vehiculos NO entran al picking: el raycast de renderer.ts solo
// apunta a los grupos de aviones.
import * as THREE from "three";
import { prefixForCallsign } from "../liveries";
import {
  LOUNGE_TRAVEL_FLOOR_M,
  type LoungeFleet,
} from "../lounges";
import {
  PushbackTracker,
  SERVICE_BASE_SEC,
  roadPosition,
  selectServiceRoads,
  selectServiceSets,
  serviceKindVisible,
  serviceKindsFor,
  vehiclePlacement,
  type ServiceKind,
  type ServiceRoad,
} from "../servicePlan";
import { modelParams, type ModelParams } from "./modelParams";
import type { StandInfo } from "../types";
import type { GlAircraftState } from "./renderer";

function headingToRotY(headingDeg: number): number {
  // Igual que en renderer.ts: el modelo mira a +X.
  return Math.PI / 2 - (headingDeg * Math.PI) / 180;
}

// Materiales compartidos por capa (no se liberan por vehiculo).
const MAT = {
  white: new THREE.MeshStandardMaterial({ color: "#e9eae6", roughness: 0.7 }),
  grey: new THREE.MeshStandardMaterial({ color: "#9aa0a3", roughness: 0.85 }),
  dark: new THREE.MeshStandardMaterial({ color: "#2c3136", roughness: 0.9 }),
  glass: new THREE.MeshStandardMaterial({ color: "#22303c", roughness: 0.35, metalness: 0.2 }),
  accent: new THREE.MeshStandardMaterial({ color: "#d97b29", roughness: 0.7 }),
  canvasCover: new THREE.MeshStandardMaterial({ color: "#7a7f6d", roughness: 1 }),
  tank: new THREE.MeshStandardMaterial({ color: "#c8cbcc", roughness: 0.35, metalness: 0.45 }),
  belt: new THREE.MeshStandardMaterial({ color: "#3a3f45", roughness: 0.9 }),
};

const wheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.3, 10);
wheelGeo.rotateX(Math.PI / 2);

function box(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.receiveShadow = true;
  return m;
}

function wheels(g: THREE.Group, xs: number[], halfD: number, y = 0.42): void {
  for (const x of xs) {
    for (const s of [-1, 1]) {
      const w = new THREE.Mesh(wheelGeo, MAT.dark);
      w.position.set(x, y, s * halfD);
      g.add(w);
    }
  }
}

function disposeGroup(g: THREE.Object3D): void {
  g.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.isMesh && mesh.geometry !== wheelGeo) mesh.geometry.dispose();
  });
}

// ---------- mobile lounge ----------

export interface LoungeMesh {
  group: THREE.Group;
  cabin: THREE.Group;
  lift: THREE.Mesh;
  bandMat: THREE.MeshStandardMaterial;
  lightMat: THREE.MeshStandardMaterial;
}

// Materiales propios del lounge (Fase 10.1): en las capturas del
// usuario los lounges se leian como losas blancas de papel (blanco
// casi puro compartido con todos los vehiculos, sin techo diferenciado
// ni sombra de contacto, y la luz de entorno a plena intensidad de
// noche los dejaba brillantes). Ahora: cuerpo gris claro con menos
// reflejo de entorno, TECHO mas oscuro, franja de acento bajo la banda
// y sombra de contacto suave bajo el vehiculo.
const LOUNGE_BODY = new THREE.MeshStandardMaterial({ color: "#d6d8d2", roughness: 0.65, envMapIntensity: 0.5 });
const LOUNGE_ROOF = new THREE.MeshStandardMaterial({ color: "#9ea29c", roughness: 0.85, envMapIntensity: 0.4 });
const LOUNGE_STRIPE = new THREE.MeshStandardMaterial({ color: "#3f5a78", roughness: 0.6, envMapIntensity: 0.5 });

let loungeShadowTex: THREE.CanvasTexture | null = null;
function getLoungeShadowTex(): THREE.CanvasTexture {
  if (loungeShadowTex) return loungeShadowTex;
  const S = 128;
  const c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, "rgba(0,0,0,0.85)");
  g.addColorStop(0.7, "rgba(0,0,0,0.45)");
  g.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  loungeShadowTex = new THREE.CanvasTexture(c);
  return loungeShadowTex;
}

// El lounge clasico: cabina larga de pasajeros (15 m) con banda de
// ventanillas y frente inclinado, sobre un chasis con ruedas; la cabina
// sube con la tijera desde 1,2 m (viaje) hasta 5,5 m (atracado). Mira a
// +X, como los aviones.
export function buildLoungeMesh(): LoungeMesh {
  const group = new THREE.Group();
  const bandMat = new THREE.MeshStandardMaterial({
    color: "#22303c",
    roughness: 0.4,
    emissive: "#ffb45e",
    emissiveIntensity: 0.04,
  });
  const lightMat = new THREE.MeshStandardMaterial({
    color: "#fff6d8",
    emissive: "#ffedb5",
    emissiveIntensity: 0.25,
  });
  // Chasis y ruedas
  const chassis = box(13.2, 0.5, 4.1, MAT.dark, 0, 0.78, 0);
  group.add(chassis);
  wheels(group, [-5.2, 0, 5.2], 2.0, 0.42);
  // Tijera/columna de elevacion: caja unitaria escalada entre el chasis
  // y el piso de la cabina (se escala por frame segun la altura).
  const liftGeo = new THREE.BoxGeometry(6.5, 1, 3.3);
  liftGeo.translate(0, 0.5, 0);
  const lift = new THREE.Mesh(liftGeo, MAT.grey);
  lift.position.y = 0.95;
  group.add(lift);
  // Sombra de contacto (Fase 10.1): elipse suave bajo el vehiculo,
  // sobre los tiles de suelo (que van a +0,15 m): ancla el lounge al
  // piso y deja de flotar como una losa blanca.
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(17.5, 7),
    new THREE.MeshBasicMaterial({
      map: getLoungeShadowTex(), transparent: true, opacity: 0.34, depthWrite: false,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.22;
  shadow.renderOrder = 1;
  group.add(shadow);
  // Cabina (grupo que sube): piso gris claro, banda de ventanillas
  // oscura con franja de acento debajo y techo mas oscuro; frente
  // inclinado hacia +X.
  const cabin = new THREE.Group();
  cabin.add(box(15, 0.85, 4.5, LOUNGE_BODY, 0, 0.43, 0));
  const band = new THREE.Mesh(new THREE.BoxGeometry(15.06, 1.15, 4.56), bandMat);
  band.position.y = 1.55;
  band.receiveShadow = true;
  cabin.add(band);
  const stripe = box(15.04, 0.16, 4.54, LOUNGE_STRIPE, 0, 0.9, 0);
  cabin.add(stripe);
  cabin.add(box(15, 0.8, 4.5, LOUNGE_ROOF, 0, 2.5, 0));
  const nose = box(1.7, 1.9, 4.3, LOUNGE_BODY, 7.9, 1.15, 0);
  nose.rotation.z = -0.42;
  cabin.add(nose);
  const noseGlass = box(1.2, 0.8, 4.0, MAT.glass, 8.35, 1.75, 0);
  noseGlass.rotation.z = -0.42;
  cabin.add(noseGlass);
  cabin.position.y = LOUNGE_TRAVEL_FLOOR_M;
  group.add(cabin);
  // Faros delanteros en el chasis (emisivos, se prenden de noche).
  for (const s of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), lightMat);
    hl.position.set(6.75, 0.85, s * 1.45);
    group.add(hl);
  }
  return { group, cabin, lift, bandMat, lightMat };
}

export class LoungeLayer {
  private fleet: LoungeFleet;
  private meshes: LoungeMesh[] = [];
  private scene: THREE.Scene;
  private night: boolean | null = null;

  constructor(scene: THREE.Scene, fleet: LoungeFleet) {
    this.scene = scene;
    this.fleet = fleet;
    for (let i = 0; i < fleet.size; i++) {
      const m = buildLoungeMesh();
      this.scene.add(m.group);
      this.meshes.push(m);
    }
  }

  update(dt: number, night: boolean, raiseEnabled: boolean): void {
    this.fleet.update(dt);
    if (night !== this.night) {
      this.night = night;
      for (const m of this.meshes) {
        m.bandMat.emissiveIntensity = night ? 0.6 : 0.04;
        m.lightMat.emissiveIntensity = night ? 2.2 : 0.25;
      }
    }
    const snaps = this.fleet.snapshots();
    for (let i = 0; i < this.meshes.length; i++) {
      const s = snaps[i];
      if (!s) continue;
      const m = this.meshes[i];
      m.group.position.set(s.x, 0, -s.y);
      m.group.rotation.y = headingToRotY(s.headingDeg);
      const floor = raiseEnabled ? s.cabinM : LOUNGE_TRAVEL_FLOOR_M;
      m.cabin.position.y = floor;
      m.lift.scale.y = Math.max(0.05, floor - 0.95);
    }
  }

  dispose(): void {
    for (const m of this.meshes) {
      this.scene.remove(m.group);
      disposeGroup(m.group);
      m.bandMat.dispose();
      m.lightMat.dispose();
    }
    this.meshes = [];
  }
}

// ---------- vehiculos de servicio en puerta ----------

function buildBaggageTrain(): THREE.Group {
  const g = new THREE.Group();
  // Tractor en el frente (+X)
  g.add(box(2.3, 0.75, 1.45, MAT.white, 3.6, 0.68, 0));
  g.add(box(1.15, 0.65, 1.35, MAT.glass, 3.3, 1.35, 0));
  g.add(box(2.3, 0.16, 1.5, MAT.accent, 3.6, 0.28, 0));
  wheels(g, [2.9, 4.3], 0.72);
  // Dos dollys con carga atras
  for (const cx of [-0.6, -3.9]) {
    g.add(box(2.5, 0.22, 1.8, MAT.grey, cx, 0.72, 0));
    g.add(box(2.1, 0.95, 1.6, MAT.canvasCover, cx, 1.32, 0));
    wheels(g, [cx - 0.85, cx + 0.85], 0.9, 0.35);
  }
  return g;
}

function buildCateringTruck(params: ModelParams): THREE.Group {
  const g = new THREE.Group();
  // Cabina y chasis
  g.add(box(1.9, 1.15, 1.95, MAT.white, 3.4, 0.95, 0));
  g.add(box(1.0, 0.6, 1.8, MAT.glass, 3.75, 1.75, 0));
  g.add(box(7.6, 0.35, 2.2, MAT.grey, 0, 0.62, 0));
  wheels(g, [-2.9, 2.9], 1.05);
  // Caja elevadora: llega hasta la altura de la puerta del avion.
  const sill = Math.max(2.2, params.centerHeight + params.fuselageRadius * 0.3);
  const liftGeo = new THREE.BoxGeometry(4.8, 1, 2.35);
  liftGeo.translate(0, 0.5, 0);
  const lift = new THREE.Mesh(liftGeo, MAT.white);
  lift.position.set(-0.9, 0.8, 0);
  lift.scale.y = Math.max(0.6, sill - 0.8);
  lift.receiveShadow = true;
  g.add(lift);
  g.add(box(4.8, 0.18, 2.35, MAT.accent, -0.9, sill + 0.02, 0));
  return g;
}

function buildFuelTruck(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(1.9, 1.15, 1.95, MAT.white, 3.1, 0.95, 0));
  g.add(box(1.0, 0.6, 1.8, MAT.glass, 3.45, 1.75, 0));
  g.add(box(7.0, 0.35, 2.1, MAT.grey, 0, 0.6, 0));
  const tankGeo = new THREE.CylinderGeometry(1.0, 1.0, 4.6, 14);
  tankGeo.rotateZ(Math.PI / 2);
  const tank = new THREE.Mesh(tankGeo, MAT.tank);
  tank.position.set(-0.9, 1.55, 0);
  tank.receiveShadow = true;
  g.add(tank);
  wheels(g, [-2.7, 2.7], 1.0);
  return g;
}

function buildBeltLoader(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(2.7, 0.55, 1.3, MAT.white, 0, 0.55, 0));
  const conv = box(4.8, 0.32, 0.95, MAT.belt, 0.9, 1.55, 0);
  conv.rotation.z = 0.42;
  g.add(conv);
  g.add(box(2.7, 0.14, 1.35, MAT.accent, 0, 0.22, 0));
  wheels(g, [-0.95, 0.95], 0.65, 0.35);
  return g;
}

function buildVehicle(kind: ServiceKind, params: ModelParams): THREE.Group {
  switch (kind) {
    case "baggage":
      return buildBaggageTrain();
    case "catering":
      return buildCateringTruck(params);
    case "fuel":
      return buildFuelTruck();
    case "belt":
      return buildBeltLoader();
  }
}

function buildPushbackTug(): THREE.Group {
  const g = new THREE.Group();
  g.add(box(3.3, 0.72, 2.05, MAT.accent, 0, 0.58, 0));
  g.add(box(1.5, 0.5, 1.7, MAT.glass, -0.3, 1.15, 0));
  const bar = box(2.6, 0.12, 0.2, MAT.dark, 2.9, 0.35, 0);
  g.add(bar);
  wheels(g, [-1.2, 1.2], 1.0, 0.4);
  return g;
}

export function buildServiceVan(lightMat: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  g.add(box(5.0, 1.55, 2.0, MAT.white, 0, 1.2, 0));
  g.add(box(5.04, 0.55, 2.04, MAT.glass, 0, 1.62, 0));
  g.add(box(5.02, 0.2, 2.02, MAT.accent, 0, 0.5, 0));
  wheels(g, [-1.7, 1.7], 0.98, 0.4);
  for (const s of [-1, 1]) {
    const hl = new THREE.Mesh(new THREE.SphereGeometry(0.13, 8, 8), lightMat);
    hl.position.set(2.55, 0.75, s * 0.65);
    g.add(hl);
  }
  return g;
}

interface SetNode {
  hex: string;
  group: THREE.Group;
  kinds: Set<ServiceKind>;
}

interface TugNode {
  tracker: PushbackTracker;
  mesh: THREE.Group | null;
}

function standKey(s: StandInfo): string {
  return `${s.ref}|${Math.round(s.x)}|${Math.round(s.y)}`;
}

export class ServiceLayer {
  private scene: THREE.Scene;
  private sets = new Map<string, SetNode>();
  private parked = new Map<string, { hex: string; sinceMs: number }>();
  private tugs = new Map<string, TugNode>();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  update(args: {
    stands: StandInfo[];
    byHex: Map<string, GlAircraftState>;
    viewCx: number;
    viewCy: number;
    cap: number;
    nowMs: number;
  }): void {
    const { stands, byHex, nowMs } = args;
    // 1) Presencia continua por stand (para los tiempos de aparicion).
    const nowParked = new Map<string, { stand: StandInfo; ac: GlAircraftState }>();
    for (const s of stands) {
      if (!s.occupied || !s.hex) continue;
      const ac = byHex.get(s.hex);
      if (!ac || !ac.ground || (ac.speedKt ?? 0) >= 2) continue;
      nowParked.set(standKey(s), { stand: s, ac });
    }
    for (const [key, v] of nowParked) {
      const prev = this.parked.get(key);
      if (!prev || prev.hex !== v.ac.hex) {
        this.parked.set(key, { hex: v.ac.hex, sinceMs: nowMs });
      }
    }
    for (const key of [...this.parked.keys()]) {
      if (!nowParked.has(key)) this.parked.delete(key);
    }
    // 2) Candidatos y tope: los mas cercanos al centro de la vista.
    const candidates: { key: string; distM: number }[] = [];
    for (const [key, v] of nowParked) {
      const pk = this.parked.get(key);
      if (!pk) continue;
      if ((nowMs - pk.sinceMs) / 1000 < SERVICE_BASE_SEC) continue;
      candidates.push({
        key,
        distM: Math.hypot(v.stand.x - args.viewCx, v.stand.y - args.viewCy),
      });
    }
    const chosen = selectServiceSets(candidates, args.cap);
    // 3) Crear/actualizar los sets elegidos; soltar los demas.
    for (const key of [...this.sets.keys()]) {
      if (!chosen.has(key)) this.removeSet(key);
    }
    for (const key of chosen) {
      const v = nowParked.get(key);
      const pk = this.parked.get(key);
      if (!v || !pk) continue;
      const parkedSec = (nowMs - pk.sinceMs) / 1000;
      const params = modelParams(
        v.ac.type,
        v.ac.category,
        prefixForCallsign(v.ac.callsign)
      );
      let node = this.sets.get(key);
      if (!node || node.hex !== v.ac.hex) {
        if (node) this.removeSet(key);
        node = { hex: v.ac.hex, group: new THREE.Group(), kinds: new Set() };
        this.scene.add(node.group);
        this.sets.set(key, node);
      }
      const ref = v.stand.ref ?? "";
      for (const kind of serviceKindsFor(params)) {
        if (!serviceKindVisible(parkedSec, ref, kind)) continue;
        if (node.kinds.has(kind)) continue;
        const mesh = buildVehicle(kind, params);
        const pl = vehiclePlacement(
          kind,
          { x: v.ac.x, y: v.ac.y, headingDeg: v.ac.headingDeg ?? 0 },
          params
        );
        mesh.position.set(pl.x, 0, -pl.y);
        mesh.rotation.y = headingToRotY(pl.headingDeg);
        node.group.add(mesh);
        node.kinds.add(kind);
      }
    }
    // 4) Pushback: un tracker por avion que tuvo set.
    for (const node of this.sets.values()) {
      if (!this.tugs.has(node.hex)) {
        this.tugs.set(node.hex, { tracker: new PushbackTracker(), mesh: null });
      }
      this.tugs.get(node.hex)!.tracker.update(true, false, nowMs);
    }
    for (const [hex, tug] of [...this.tugs]) {
      const ac = byHex.get(hex);
      const hasSet = [...this.sets.values()].some((n) => n.hex === hex);
      if (!ac) {
        if (tug.mesh) {
          this.scene.remove(tug.mesh);
          disposeGroup(tug.mesh);
        }
        this.tugs.delete(hex);
        continue;
      }
      if (hasSet) continue;
      const moving = ac.ground && (ac.speedKt ?? 0) >= 2;
      const visible = tug.tracker.update(false, moving, nowMs);
      if (visible) {
        if (!tug.mesh) {
          tug.mesh = buildPushbackTug();
          this.scene.add(tug.mesh);
        }
        const params = modelParams(ac.type, ac.category, prefixForCallsign(ac.callsign));
        const h = ((ac.headingDeg ?? 0) * Math.PI) / 180;
        const nx = ac.x + Math.sin(h) * (params.length / 2 + 2.6);
        const ny = ac.y + Math.cos(h) * (params.length / 2 + 2.6);
        tug.mesh.position.set(nx, 0, -ny);
        tug.mesh.rotation.y = headingToRotY(ac.headingDeg ?? 0);
      } else {
        if (tug.mesh) {
          this.scene.remove(tug.mesh);
          disposeGroup(tug.mesh);
          tug.mesh = null;
        }
        if (!moving) this.tugs.delete(hex);
      }
    }
  }

  private removeSet(key: string): void {
    const node = this.sets.get(key);
    if (!node) return;
    this.scene.remove(node.group);
    disposeGroup(node.group);
    this.sets.delete(key);
  }

  clear(): void {
    for (const key of [...this.sets.keys()]) this.removeSet(key);
    for (const tug of this.tugs.values()) {
      if (tug.mesh) {
        this.scene.remove(tug.mesh);
        disposeGroup(tug.mesh);
      }
    }
    this.tugs.clear();
    this.parked.clear();
  }

  dispose(): void {
    this.clear();
  }
}

// ---------- camionetas de servicio circulando ----------

const VAN_COUNT = 5;
const VAN_SPEED_MPS = 6.5;

interface VanNode {
  mesh: THREE.Group;
  road: ServiceRoad;
  dist: number;
  dir: 1 | -1;
  speed: number;
}

export class VansLayer {
  private scene: THREE.Scene;
  private vans: VanNode[] = [];
  private key = "";
  private lightMat = new THREE.MeshStandardMaterial({
    color: "#fff6d8",
    emissive: "#ffedb5",
    emissiveIntensity: 0.25,
  });
  private night: boolean | null = null;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  // Crea las camionetas cuando cambian las rutas disponibles (una vez
  // por aeropuerto): 5 camionetas repartidas en las rutas de servicio
  // mas largas junto a las terminales, en ida y vuelta (ping-pong).
  ensure(features: Parameters<typeof selectServiceRoads>[0], stands: { x: number; y: number }[]): void {
    const roads = selectServiceRoads(features, stands, 6);
    const key = roads.map((r) => `${Math.round(r.len)}`).join(",");
    if (key === this.key) return;
    this.key = key;
    for (const v of this.vans) {
      this.scene.remove(v.mesh);
      disposeGroup(v.mesh);
    }
    this.vans = [];
    if (!roads.length) return;
    for (let i = 0; i < VAN_COUNT; i++) {
      const road = roads[i % roads.length];
      const mesh = buildServiceVan(this.lightMat);
      this.scene.add(mesh);
      this.vans.push({
        mesh,
        road,
        dist: road.len * ((i * 0.37 + 0.11) % 1),
        dir: i % 2 === 0 ? 1 : -1,
        speed: VAN_SPEED_MPS * (0.85 + (i % 3) * 0.15),
      });
    }
  }

  update(dt: number, night: boolean): void {
    if (night !== this.night) {
      this.night = night;
      this.lightMat.emissiveIntensity = night ? 2.2 : 0.25;
    }
    for (const v of this.vans) {
      v.dist += v.speed * v.dir * dt;
      if (v.dist >= v.road.len) {
        v.dist = v.road.len;
        v.dir = -1;
      } else if (v.dist <= 0) {
        v.dist = 0;
        v.dir = 1;
      }
      const pos = roadPosition(v.road, v.dist);
      const heading = v.dir === 1 ? pos.headingDeg : pos.headingDeg + 180;
      v.mesh.position.set(pos.x, 0, -pos.y);
      v.mesh.rotation.y = headingToRotY(heading);
    }
  }

  clear(): void {
    this.key = "";
    for (const v of this.vans) {
      this.scene.remove(v.mesh);
      disposeGroup(v.mesh);
    }
    this.vans = [];
  }

  dispose(): void {
    this.clear();
    this.lightMat.dispose();
  }
}
