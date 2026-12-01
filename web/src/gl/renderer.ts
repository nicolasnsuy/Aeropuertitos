// Renderer WebGL (Fase 5): vista inclinada de UN aeropuerto (IAD o DCA)
// con three.js. La vista cenital, la escena Regional y el modo TV siguen
// en el motor canvas 2D de las Fases 1-4, intacto; si WebGL no inicia o
// falla en runtime, GlView reporta el error y App vuelve al 2D.
//
// Composicion de la escena:
//  - SUELO: el render 2D de la capa de suelo (drawGroundLayer) como
//    textura de alta resolucion sobre un plano (ver groundTexture.ts).
//  - EDIFICIOS: prismas extruidos reales desde la geometria OSM y las
//    alturas de la Fase 4, fusionados en un solo mesh; el test de
//    profundidad da oclusion REAL (los aviones pasan detras de las
//    terminales sin orden de pintor).
//  - AVIONES: modelos procedurales por tipo (aircraftModel.ts) con
//    texturas de livery generadas (liveryTexture.ts).
//  - JET BRIDGES por puerta (jetBridge.ts) cuando un avion esta parado.
//  - Luces NASR como puntos emisivos de noche.
//
// Camara ortografica con elevacion asin(0,55): la compresion vertical de
// la pantalla es exactamente TILT_FACTOR, asi que el encuadre coincide
// con worldToScreen del motor 2D y el estado de vista (centro + escala)
// se comparte entre ambos motores.
//
// Ejes three: X = este, Y = arriba, Z = sur (el norte local es -Z).
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { GeoFeature, StandInfo } from "../types";
import type { PrecompBuilding } from "../buildings";
import { TILT_FACTOR, type ViewState } from "../view";
import { prefixForCallsign, resolveLivery } from "../liveries";
import { groundExtent, texturePlan, type GroundExtent } from "./groundTexture";
import { geometryKey, modelParams, type ModelParams } from "./modelParams";
import { buildAircraft, disposeAircraftCaches, liveryMaterials } from "./aircraftModel";
import {
  JetBridgeFSM,
  doorPosition,
  standBridgeAnchor,
  type Pt,
} from "./jetBridge";

export interface GlAircraftState {
  hex: string;
  callsign: string | null;
  reg: string | null;
  type: string | null;
  category: string | null;
  x: number; // metros locales (marco del aeropuerto)
  y: number;
  headingDeg: number | null;
  altFt: number | null;
  ground: boolean;
  vertRate: number | null;
  speedKt: number | null;
}

// Puente de datos con App.tsx: el renderer no conoce React ni el estado
// interno; pide snapshots por frame y escribe las anclas en pantalla de
// los aviones (para el hit-testing y la regla de la coleccion).
export interface GlBridge {
  anchors: Map<string, [number, number]>;
  getView(): ViewState;
  getNight(): boolean;
  getAirportIcao(): string | null;
  getFeatures(): GeoFeature[];
  getBuildings(): PrecompBuilding[];
  getLights(): { x: number; y: number; c: string; r: number }[];
  getStands(): StandInfo[];
  getSelectedHex(): string | null;
  getAircraft(): GlAircraftState[];
  renderGroundCanvas(night: boolean, extent: GroundExtent): HTMLCanvasElement | null;
}

const SIN_ELEV = TILT_FACTOR; // sin(elevacion) = 0,55 -> compresion vertical
const COS_ELEV = Math.sqrt(1 - SIN_ELEV * SIN_ELEV);
const CAM_DIST = 9000;
const MAX_ALT_Y_M = 900; // tope visual de altitud (los sobrevuelos no se van del cuadro)
const SHADOW_OFF_AIRCRAFT_OVER = 100; // con mas aviones que esto, sin sombras de aviones

interface AircraftNode {
  outer: THREE.Group;
  inner: THREE.Group;
  props: THREE.Object3D[];
  paramsKey: string;
  heading: number;
  bank: number;
  pitch: number;
  lastSeenAt: number;
}

interface BridgeNode {
  fsm: JetBridgeFSM;
  group: THREE.Group;
  segA: THREE.Mesh;
  segB: THREE.Mesh;
  cab: THREE.Mesh;
  column: THREE.Group;
  standPt: Pt;
  anchorPt: Pt;
}

function angleDeltaDeg(a: number, b: number): number {
  let d = (b - a) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

function headingToRotY(headingDeg: number): number {
  // El modelo mira a +X; rotY(a) lleva +X a (cos a, 0, -sin a). El rumbo
  // en three (X este, Z sur) es (sin h, -cos h) en (x, z).
  return Math.PI / 2 - (headingDeg * Math.PI) / 180;
}

export class GlRenderer {
  onError: ((err: unknown) => void) | null = null;

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.OrthographicCamera;
  private bridge: GlBridge;
  private raf = 0;
  private running = false;
  private lastT = 0;
  private failed = false;

  private hemi: THREE.HemisphereLight;
  private sun: THREE.DirectionalLight;
  private groundMesh: THREE.Mesh | null = null;
  private underMesh: THREE.Mesh;
  private buildingsMesh: THREE.Mesh | null = null;
  private roofMat = new THREE.MeshStandardMaterial({ color: "#f0ead9", roughness: 0.95 });
  private wallMat = new THREE.MeshStandardMaterial({ color: "#b3aa97", roughness: 0.95 });
  private speckleTex: THREE.Texture | null = null;
  private lightsPoints: THREE.Points | null = null;
  private ring: THREE.Mesh;
  private aircraft = new Map<string, AircraftNode>();
  private bridges = new Map<string, BridgeNode>();
  private bridgeDefs: { key: string; standPt: Pt; anchorPt: Pt }[] = [];
  private sceneSig = "";
  private night = false;
  private disposables: { dispose(): void }[] = [];

  constructor(canvas: HTMLCanvasElement, bridge: GlBridge) {
    this.bridge = bridge;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 100, 26000);
    this.hemi = new THREE.HemisphereLight("#cfe5ff", "#5a6a4a", 1.1);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight("#fff2dd", 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.2;
    this.sun.shadow.normalBias = 1.5;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    const underGeo = new THREE.PlaneGeometry(140000, 140000);
    this.underMesh = new THREE.Mesh(
      underGeo,
      new THREE.MeshStandardMaterial({ color: "#b7c9a8", roughness: 1 })
    );
    this.underMesh.rotation.x = -Math.PI / 2;
    this.underMesh.position.y = -0.6;
    this.scene.add(this.underMesh);
    this.disposables.push(underGeo);

    const ringGeo = new THREE.RingGeometry(0.86, 1, 48);
    this.ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: "#ffd54a", side: THREE.DoubleSide, depthWrite: false })
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.4;
    this.ring.visible = false;
    this.scene.add(this.ring);
    this.disposables.push(ringGeo);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastT = performance.now();
    const loop = () => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      try {
        this.frame();
      } catch (err) {
        this.fail(err);
      }
    };
    loop();
  }

  private fail(err: unknown): void {
    if (this.failed) return;
    this.failed = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    console.error("[Aeropuertitos] WebGL fallo, se vuelve a la vista clasica 2D:", err);
    this.onError?.(err);
  }

  dispose(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    for (const node of this.aircraft.values()) this.scene.remove(node.outer);
    this.aircraft.clear();
    for (const b of this.bridges.values()) this.scene.remove(b.group);
    this.bridges.clear();
    for (const d of this.disposables) {
      try { d.dispose(); } catch { /* ya liberado */ }
    }
    this.disposables = [];
    disposeAircraftCaches();
    this.roofMat.dispose();
    this.wallMat.dispose();
    this.speckleTex?.dispose();
    (this.underMesh.material as THREE.Material).dispose();
    (this.ring.material as THREE.Material).dispose();
    this.renderer.dispose();
  }

  // ---------- escena por aeropuerto ----------

  private rebuildIfNeeded(): void {
    const icao = this.bridge.getAirportIcao();
    const features = this.bridge.getFeatures();
    const night = this.bridge.getNight();
    const lights = this.bridge.getLights();
    const sig = [icao ?? "", features.length, night, lights.length].join("|");
    if (sig === this.sceneSig) return;
    this.sceneSig = sig;
    this.night = night;
    this.buildGround(features, night);
    this.buildBuildings(night);
    this.buildLights(lights);
    this.buildBridgeDefs(features);
    this.applyPalette(night);
  }

  private buildGround(features: GeoFeature[], night: boolean): void {
    if (this.groundMesh) {
      this.scene.remove(this.groundMesh);
      this.groundMesh.geometry.dispose();
      (this.groundMesh.material as THREE.MeshStandardMaterial).map?.dispose();
      (this.groundMesh.material as THREE.Material).dispose();
      this.groundMesh = null;
    }
    const extent = groundExtent(features);
    if (!extent) return;
    const plan = texturePlan(extent);
    const canvas = this.bridge.renderGroundCanvas(night, extent);
    if (!canvas) return;
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy());
    const geo = new THREE.PlaneGeometry(plan.widthM, plan.heightM);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 1, metalness: 0 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.rotation.x = -Math.PI / 2;
    // El plano three (X este, Z sur) con la textura del render 2D: el
    // canvas 2D tiene el norte arriba; tras rotar -90 en X, el borde
    // superior de la textura (v=1) queda hacia -Z (norte). Centro en el
    // centro de la extension, con Z = -centroY.
    mesh.position.set(plan.centerX, 0, -plan.centerY);
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.groundMesh = mesh;
  }

  private buildBuildings(night: boolean): void {
    if (this.buildingsMesh) {
      this.scene.remove(this.buildingsMesh);
      this.buildingsMesh.geometry.dispose();
      this.buildingsMesh = null;
    }
    const buildings = this.bridge.getBuildings();
    if (!buildings.length) return;
    const geos: THREE.BufferGeometry[] = [];
    for (const b of buildings) {
      try {
        const shape = new THREE.Shape();
        b.feature.path.forEach(([x, y], i) => {
          if (i === 0) shape.moveTo(x, y);
          else shape.lineTo(x, y);
        });
        shape.closePath();
        const geo = new THREE.ExtrudeGeometry(shape, {
          depth: Math.max(2.5, b.heightM),
          bevelEnabled: false,
        });
        geo.rotateX(-Math.PI / 2); // huella a XZ (Z = -Y local), altura a +Y
        geos.push(geo);
      } catch {
        // un poligono roto no tumba el resto de los edificios
      }
    }
    if (!geos.length) return;
    const merged = mergeGeometries(geos, true);
    for (const g of geos) g.dispose();
    if (!merged) return;
    const mesh = new THREE.Mesh(merged, [this.roofMat, this.wallMat]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    this.buildingsMesh = mesh;
    void night;
  }

  private buildLights(lights: { x: number; y: number; c: string; r: number }[]): void {
    if (this.lightsPoints) {
      this.scene.remove(this.lightsPoints);
      this.lightsPoints.geometry.dispose();
      (this.lightsPoints.material as THREE.Material).dispose();
      this.lightsPoints = null;
    }
    if (!lights.length) return;
    const pos = new Float32Array(lights.length * 3);
    const col = new Float32Array(lights.length * 3);
    const c = new THREE.Color();
    lights.forEach((p, i) => {
      pos[i * 3] = p.x;
      pos[i * 3 + 1] = 1.4;
      pos[i * 3 + 2] = -p.y;
      c.set(p.c);
      col[i * 3] = c.r;
      col[i * 3 + 1] = c.g;
      col[i * 3 + 2] = c.b;
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    const mat = new THREE.PointsMaterial({
      size: 6, sizeAttenuation: false, vertexColors: true,
      transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const points = new THREE.Points(geo, mat);
    points.visible = this.night;
    this.scene.add(points);
    this.lightsPoints = points;
  }

  private applyPalette(night: boolean): void {
    const bg = new THREE.Color(night ? "#243528" : "#b7c9a8");
    this.scene.background = bg;
    (this.underMesh.material as THREE.MeshStandardMaterial).color.set(night ? "#243528" : "#b7c9a8");
    this.roofMat.color.set(night ? "#6b665b" : "#f0ead9");
    this.wallMat.color.set(night ? "#8a857c" : "#b3aa97");
    if (night) {
      if (!this.speckleTex) this.speckleTex = this.makeSpeckleTexture();
      this.wallMat.map = this.speckleTex;
    } else {
      this.wallMat.map = null;
    }
    this.wallMat.needsUpdate = true;
    this.hemi.intensity = night ? 0.3 : 1.1;
    this.hemi.color.set(night ? "#8fa8cc" : "#cfe5ff");
    this.sun.intensity = night ? 0.25 : 2.4;
    this.sun.color.set(night ? "#a8c0e8" : "#fff2dd");
    if (this.lightsPoints) this.lightsPoints.visible = night;
  }

  // Textura de ventanitas encendidas para las paredes de noche: canvas
  // procedural chico, repetido cada ~9 m por las UV del extruido.
  private makeSpeckleTexture(): THREE.CanvasTexture {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 128;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "#4c483f";
    ctx.fillRect(0, 0, 128, 128);
    let seed = 4242;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    for (let y = 6; y < 122; y += 10) {
      for (let x = 5; x < 122; x += 11) {
        if (rnd() > 0.42) continue;
        ctx.fillStyle = rnd() > 0.25 ? "rgba(255,214,140,0.95)" : "rgba(190,220,255,0.9)";
        ctx.fillRect(x, y, 5, 4);
      }
    }
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1 / 9, 1 / 9);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ---------- jet bridges ----------

  private buildBridgeDefs(features: GeoFeature[]): void {
    this.bridgeDefs = [];
    for (const b of this.bridges.values()) this.scene.remove(b.group);
    this.bridges.clear();
    const polygons: Pt[][] = [];
    for (const f of features) {
      if ((f.kind === "building" || f.kind === "terminal" || f.kind === "hangar") && f.polygon && f.path.length >= 3) {
        polygons.push(f.path);
      }
    }
    if (!polygons.length) return;
    for (const stand of this.bridge.getStands()) {
      if (!stand.ref) continue;
      const anchor = standBridgeAnchor([stand.x, stand.y], polygons);
      if (!anchor) continue;
      const key = `${stand.ref}|${Math.round(stand.x)}|${Math.round(stand.y)}`;
      this.bridgeDefs.push({ key, standPt: [stand.x, stand.y], anchorPt: anchor });
    }
  }

  private makeBridgeNode(def: { key: string; standPt: Pt; anchorPt: Pt }): BridgeNode {
    const group = new THREE.Group();
    const ribbed = makeRibbedMaterial();
    const solid = new THREE.MeshStandardMaterial({ color: "#b9bfc2", roughness: 0.8 });
    // Rotonda fija junto a la terminal
    const rotunda = new THREE.Mesh(new THREE.CylinderGeometry(2.3, 2.6, 4.9, 12), solid);
    rotunda.position.y = 2.45;
    rotunda.castShadow = true;
    group.add(rotunda);
    // Segmento A (fijo a la rotonda) y B (telescopico), origen al inicio
    const geoA = new THREE.BoxGeometry(1, 2.3, 2.05);
    geoA.translate(0.5, 0, 0);
    const segA = new THREE.Mesh(geoA, ribbed);
    segA.position.y = 3.55;
    segA.castShadow = true;
    group.add(segA);
    const geoB = new THREE.BoxGeometry(1, 2.05, 1.8);
    geoB.translate(0.5, 0, 0);
    const segB = new THREE.Mesh(geoB, ribbed);
    segB.position.y = 3.5;
    segB.castShadow = true;
    group.add(segB);
    // Cabina en la puerta
    const cab = new THREE.Mesh(new THREE.BoxGeometry(3.1, 2.5, 2.8), solid);
    cab.position.y = 3.5;
    cab.castShadow = true;
    group.add(cab);
    // Columna con bogie cerca de la cabina
    const column = new THREE.Group();
    const post = new THREE.Mesh(new THREE.BoxGeometry(0.55, 3.4, 0.55), solid);
    post.position.y = 1.7;
    column.add(post);
    const bogie = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.7, 1.15), solid);
    bogie.position.y = 0.35;
    column.add(bogie);
    group.add(column);
    group.position.set(def.anchorPt[0], 0, -def.anchorPt[1]);
    group.visible = false;
    this.scene.add(group);
    this.disposables.push(geoA, geoB);
    return {
      fsm: new JetBridgeFSM(),
      group, segA, segB, cab, column,
      standPt: def.standPt,
      anchorPt: def.anchorPt,
    };
  }

  private updateBridges(
    dt: number,
    nowMs: number,
    stands: StandInfo[],
    byHex: Map<string, GlAircraftState>
  ): void {
    if (!this.bridgeDefs.length) {
      // Los stands llegan con el primer poll en vivo: reintentar la
      // definicion cuando ya hay stands con ref.
      if (stands.some((s) => s.ref)) this.buildBridgeDefs(this.bridge.getFeatures());
      if (!this.bridgeDefs.length) return;
    }
    const standByKey = new Map<string, StandInfo>();
    for (const s of stands) {
      if (!s.ref) continue;
      standByKey.set(`${s.ref}|${Math.round(s.x)}|${Math.round(s.y)}`, s);
    }
    for (const def of this.bridgeDefs) {
      let node = this.bridges.get(def.key);
      if (!node) {
        node = this.makeBridgeNode(def);
        this.bridges.set(def.key, node);
      }
      const stand = standByKey.get(def.key);
      const ac = stand?.hex ? byHex.get(stand.hex) : undefined;
      const present =
        !!stand?.occupied && !!ac && ac.ground && (ac.speedKt ?? 0) < 2;
      node.fsm.update(dt, present, nowMs);
      const ext = node.fsm.extension;
      node.group.visible = ext > 0.02;
      if (!node.group.visible || !ac) continue;
      const params = modelParams(ac.type, ac.category, prefixForCallsign(ac.callsign));
      const door = doorPosition(ac.x, ac.y, ac.headingDeg ?? 0, params.length, params.fuselageRadius);
      // Posicion retraida: tocon corto apuntando al stand
      const parked: Pt = [
        def.anchorPt[0] + (def.standPt[0] - def.anchorPt[0]) * 0.22,
        def.anchorPt[1] + (def.standPt[1] - def.anchorPt[1]) * 0.22,
      ];
      const head: Pt = [
        parked[0] + (door[0] - parked[0]) * ext,
        parked[1] + (door[1] - parked[1]) * ext,
      ];
      const dx = head[0] - def.anchorPt[0];
      const dy = head[1] - def.anchorPt[1];
      const len = Math.max(2, Math.hypot(dx, dy));
      const dirZ = -dy; // a coordenadas three (Z = -Y local)
      node.group.rotation.y = Math.atan2(-dirZ, dx);
      node.segA.scale.x = len * 0.58;
      node.segB.position.x = len * 0.48;
      node.segB.scale.x = len * 0.54;
      node.cab.position.x = len;
      node.column.position.x = len * 0.74;
    }
  }

  // ---------- frame ----------

  private frame(): void {
    const nowMs = performance.now();
    const dt = Math.min(0.1, (nowMs - this.lastT) / 1000 || 0.016);
    this.lastT = nowMs;
    if (document.hidden) return;

    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (this.renderer.getSize(new THREE.Vector2()).x !== W || this.renderer.getSize(new THREE.Vector2()).y !== H) {
      this.renderer.setSize(W, H, false);
    }
    void dpr;

    this.rebuildIfNeeded();
    const view = this.bridge.getView();
    this.updateCamera(view, W, H);
    this.updateSun(view);

    const snapshot = this.bridge.getAircraft();
    const byHex = new Map(snapshot.map((a) => [a.hex, a]));
    this.updateAircraft(snapshot, dt, nowMs);
    this.updateBridges(dt, nowMs, this.bridge.getStands(), byHex);
    this.updateRing(byHex);
    this.updateAnchors(W, H);

    this.renderer.render(this.scene, this.camera);
  }

  private updateCamera(view: ViewState, W: number, H: number): void {
    const halfW = W / 2 / view.scale;
    const halfH = H / 2 / view.scale;
    const cam = this.camera;
    cam.left = -halfW;
    cam.right = halfW;
    cam.top = halfH;
    cam.bottom = -halfH;
    const tx = view.cx;
    const tz = -view.cy;
    cam.position.set(tx, CAM_DIST * SIN_ELEV, tz + CAM_DIST * COS_ELEV);
    cam.lookAt(tx, 0, tz);
    cam.updateProjectionMatrix();
  }

  private updateSun(view: ViewState): void {
    const cover = Math.min(4500, Math.max(800, window.innerWidth / view.scale));
    const sc = this.sun.shadow.camera;
    sc.left = -cover / 2;
    sc.right = cover / 2;
    sc.top = cover / 2;
    sc.bottom = -cover / 2;
    sc.near = 100;
    sc.far = 16000;
    sc.updateProjectionMatrix();
    const tz = -view.cy;
    if (this.night) {
      this.sun.position.set(view.cx - 2500, 4200, tz - 1500);
    } else {
      this.sun.position.set(view.cx + 2600, 4200, tz + 1800);
    }
    this.sun.target.position.set(view.cx, 0, tz);
    this.sun.target.updateMatrixWorld();
  }

  private lastCastShadows: boolean | null = null;

  private updateAircraft(snapshot: GlAircraftState[], dt: number, nowMs: number): void {
    const seen = new Set<string>();
    const castShadows = snapshot.length <= SHADOW_OFF_AIRCRAFT_OVER;
    if (castShadows !== this.lastCastShadows) {
      this.lastCastShadows = castShadows;
      for (const node of this.aircraft.values()) {
        node.outer.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = castShadows;
        });
      }
    }
    for (const ac of snapshot) {
      seen.add(ac.hex);
      const params = modelParams(ac.type, ac.category, prefixForCallsign(ac.callsign));
      const livery = resolveLivery(ac.callsign, ac.reg);
      const key = `${geometryKey(params)}|${livery.id}|${params.cargo ? "cargo" : "pax"}`;
      let node = this.aircraft.get(ac.hex);
      if (!node || node.paramsKey !== key) {
        if (node) this.scene.remove(node.outer);
        const mats = liveryMaterials(livery, ac.reg, params.cargo, params.length);
        const built = buildAircraft(params, mats);
        built.group.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = castShadows;
        });
        const outer = new THREE.Group();
        const inner = new THREE.Group();
        inner.add(built.group);
        outer.add(inner);
        this.scene.add(outer);
        node = {
          outer, inner, props: built.props, paramsKey: key,
          heading: ac.headingDeg ?? 0, bank: 0, pitch: 0, lastSeenAt: nowMs,
        };
        this.aircraft.set(ac.hex, node);
      }
      node.lastSeenAt = nowMs;
      // Rumbo suavizado + banqueo por velocidad de giro
      const targetHeading = ac.headingDeg ?? node.heading;
      const dHead = angleDeltaDeg(node.heading, targetHeading);
      const turnRate = dt > 0 ? dHead / Math.max(dt, 0.001) : 0;
      node.heading += dHead * Math.min(1, dt * 6);
      const targetBank = ac.ground ? 0 : Math.max(-25, Math.min(25, turnRate * 0.9));
      node.bank += (targetBank - node.bank) * Math.min(1, dt * 3);
      // Pitch por velocidad vertical
      const targetPitch = ac.ground
        ? 0
        : Math.max(-12, Math.min(12, ((ac.vertRate ?? 0) / 5000) * 10));
      node.pitch += (targetPitch - node.pitch) * Math.min(1, dt * 2);

      const altY = ac.ground ? 0 : Math.min(MAX_ALT_Y_M, Math.max(0, (ac.altFt ?? 0) * 0.3048));
      node.outer.position.set(ac.x, altY, -ac.y);
      node.outer.rotation.y = headingToRotY(node.heading);
      // Banqueo: girar a la derecha (rumbo creciente) inclina el ala
      // derecha (+Z local) hacia abajo = rotacion +X en el grupo interno.
      node.inner.rotation.x = (node.bank * Math.PI) / 180;
      node.inner.rotation.z = (node.pitch * Math.PI) / 180;
      for (const prop of node.props) prop.rotation.x += dt * 42;
    }
    for (const [hex, node] of [...this.aircraft]) {
      if (!seen.has(hex)) {
        this.scene.remove(node.outer);
        this.aircraft.delete(hex);
      }
    }
  }

  private updateRing(byHex: Map<string, GlAircraftState>): void {
    const hex = this.bridge.getSelectedHex();
    const ac = hex ? byHex.get(hex) : undefined;
    if (!ac) {
      this.ring.visible = false;
      return;
    }
    const params = modelParams(ac.type, ac.category, prefixForCallsign(ac.callsign));
    const r = Math.max(params.length, params.span) * 0.72;
    this.ring.scale.set(r, r, 1);
    this.ring.position.set(ac.x, 0.4, -ac.y);
    this.ring.visible = true;
  }

  private updateAnchors(W: number, H: number): void {
    const anchors = this.bridge.anchors;
    anchors.clear();
    const v = new THREE.Vector3();
    for (const [hex, node] of this.aircraft) {
      v.copy(node.outer.position);
      v.y += 4;
      v.project(this.camera);
      if (v.z > 1) continue;
      const sx = (v.x * 0.5 + 0.5) * W;
      const sy = (-v.y * 0.5 + 0.5) * H;
      if (sx < -90 || sy < -90 || sx > W + 90 || sy > H + 90) continue;
      anchors.set(hex, [sx, sy]);
    }
  }
}

// Textura acanalada clasica de jet bridge: bandas verticales y franja de
// ventanas, procedural en un canvas chico.
function makeRibbedMaterial(): THREE.Material {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#ccd1d3";
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = "rgba(70,80,88,0.35)";
  for (let x = 0; x < 128; x += 10) ctx.fillRect(x, 0, 3, 64);
  ctx.fillStyle = "#22303c";
  ctx.fillRect(0, 14, 128, 15);
  ctx.fillStyle = "rgba(255,255,255,0.25)";
  ctx.fillRect(0, 44, 128, 4);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 });
}
