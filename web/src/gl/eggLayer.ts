// Dibujo de las sorpresas de IAD (Fase 26): el 747 de la NASA con el orbitador
// encima y el zorro nocturno. Cuando y por donde lo decide easterEggs.ts.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { foxAt, planEggs, shuttleAt, type EggPlan, type EggPose } from "../easterEggs";
import { PLAIN_LIVERY, type Livery } from "../liveries";
import type { GeoFeature } from "../types";
import { buildAircraft, disposeAircraftLights, liveryMaterials, type AircraftLights } from "./aircraftModel";
import { NO_OUTLINE_LAYER, surface } from "./ink";
import { modelParams } from "./modelParams";

// El zorro real mide un metro: se agranda para que se lea de cerca.
const FOX_SCALE = 1.7;
const FOX_MIN_SCALE = 1.2; // px por metro
const FOX_OUTLINE_SCALE = 3;

const WHITE = "#f4f3ee";
const TILE = "#2b2d33";

// Livery del Shuttle Carrier Aircraft N905NA: blanco con franja azul.
const SCA_LIVERY: Livery = {
  id: "EGG:SCA", prefix: "NASA", airline: "NASA", name: "Shuttle Carrier Aircraft",
  special: true, reg: "N905NA", exampleType: "B744",
  spec: {
    ...PLAIN_LIVERY,
    fuselageTop: "#f6f6f2", fuselageSide: "#f6f6f2", cheatline: "#2d4f9e",
    tailPrimary: "#f6f6f2", tailSecondary: "#2d4f9e", winglet: "#f6f6f2",
    titles: "#2d4f9e", titlesText: "NASA",
  },
};

function tint(g: THREE.BufferGeometry, color: string): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  const c = new THREE.Color(color);
  const n = geo.getAttribute("position").count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
  geo.setAttribute("color", new THREE.BufferAttribute(arr, 3));
  geo.deleteAttribute("uv");
  return geo;
}

function box(l: number, h: number, w: number, x: number, y: number, z: number, color: string): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(l, h, w);
  g.translate(x, y, z);
  return tint(g, color);
}

// Placa plana (x, z) extruida hacia arriba `t` metros desde y.
function plate(pts: [number, number][], t: number, y: number, color: string): THREE.BufferGeometry {
  const s = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  return tint(g, color);
}

// Aleta vertical en el plano (x, y), centrada en z.
function fin(pts: [number, number][], t: number, color: string): THREE.BufferGeometry {
  const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: false });
  g.translate(0, 0, -t / 2);
  return tint(g, color);
}

// Orbitador de 37 m, morro +X, base del fuselaje en y = 0, con el cono de
// cola que llevaba en los traslados.
function orbiterGeo(): THREE.BufferGeometry {
  const nose = new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2);
  nose.rotateZ(-Math.PI / 2);
  nose.scale(6, 2.5, 2.6);
  nose.translate(11.5, 2.5, 0);
  const cone = new THREE.ConeGeometry(2.5, 7, 16);
  cone.rotateZ(Math.PI / 2);
  cone.translate(-20, 2.6, 0);
  const wing = (s: number): [number, number][] => [[7, 2.4 * s], [-4, 4 * s], [-15, 11.9 * s], [-17.5, 11.9 * s], [-17.5, 2.4 * s]];
  return mergeGeometries([
    box(29, 4.6, 5.2, -2.5, 2.5, 0, WHITE),
    box(29, 0.5, 5.25, -2.5, 0.25, 0, TILE),
    tint(nose, WHITE),
    box(1.2, 0.8, 3.6, 13.4, 4.1, 0, "#3a4358"),
    box(2.2, 0.6, 2.6, 15.2, 1.2, 0, TILE),
    tint(cone, WHITE),
    plate(wing(1), 0.7, 0.4, WHITE),
    plate(wing(-1).reverse(), 0.7, 0.4, WHITE),
    plate([[7, 2.4], [-4, 4], [-15, 11.9], [-15, 11.6], [-4.2, 3.6], [6.6, 2.4]], 0.72, 0.4, TILE),
    plate([[7, -2.4], [6.6, -2.4], [-4.2, -3.6], [-15, -11.6], [-15, -11.9], [-4, -4]], 0.72, 0.4, TILE),
    fin([[-9.5, 4.6], [-15.8, 12.6], [-18.3, 12.6], [-17.6, 4.6]], 0.6, WHITE),
    box(4.6, 1.4, 1.5, -14.8, 5.2, 2.1, WHITE),
    box(4.6, 1.4, 1.5, -14.8, 5.2, -2.1, WHITE),
  ])!;
}

// Zorro de un metro, morro +X, patas en y = 0.
function foxGeo(): THREE.BufferGeometry {
  const ORANGE = "#d9772e", DARK = "#3b2f2a", CREAM = "#f1e6d4";
  const ear = (z: number) => {
    const g = new THREE.ConeGeometry(0.06, 0.13, 4);
    g.translate(0.36, 0.69, z);
    return tint(g, DARK);
  };
  const tail = new THREE.BoxGeometry(0.46, 0.15, 0.15);
  tail.rotateZ(0.35);
  tail.translate(-0.49, 0.5, 0);
  return mergeGeometries([
    box(0.62, 0.28, 0.24, 0, 0.44, 0, ORANGE),
    box(0.5, 0.06, 0.2, 0.02, 0.29, 0, CREAM),
    box(0.22, 0.2, 0.2, 0.37, 0.54, 0, ORANGE),
    box(0.14, 0.09, 0.1, 0.53, 0.5, 0, CREAM),
    box(0.03, 0.04, 0.04, 0.61, 0.52, 0, DARK),
    ear(0.06), ear(-0.06),
    tint(tail, ORANGE),
    box(0.12, 0.12, 0.13, -0.72, 0.6, 0, CREAM),
    ...[[0.22, 0.08], [0.22, -0.08], [-0.22, 0.08], [-0.22, -0.08]].map(([x, z]) => box(0.06, 0.32, 0.06, x, 0.15, z, DARK)),
  ])!;
}

export class EggLayer {
  private plan: EggPlan;
  private group = new THREE.Group();
  private disposables: { dispose(): void }[] = [];
  private carrier = new THREE.Group();
  private fox = new THREE.Group();
  private foxBody: THREE.Mesh;
  private eyes: THREE.Mesh;
  private lights: AircraftLights;

  constructor(private scene: THREE.Scene, features: GeoFeature[], private forced: string | null) {
    this.plan = planEggs(features);
    const mat = this.keep(surface({ vertexColors: true, roughness: 0.9 }));

    const params = modelParams("B744", "A5", null);
    const built = buildAircraft(params, liveryMaterials(SCA_LIVERY, SCA_LIVERY.reg, params, "full"), "full");
    if (built.gear) built.gear.visible = false;
    this.lights = built.lights;
    built.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
    this.carrier.add(built.group);
    // El orbitador va sobre tres patas, con el morro sobre las alas del 747.
    const top = params.centerHeight + params.fuselageRadius;
    const orbiter = new THREE.Mesh(this.keep(orbiterGeo()), mat);
    orbiter.position.set(-params.length * 0.08, top + 2.6, 0);
    orbiter.castShadow = true;
    const struts = new THREE.Mesh(this.keep(mergeGeometries([
      box(0.5, 2.9, 0.5, 6, top + 1.2, 0, "#9aa0aa"),
      box(0.5, 2.9, 0.5, -14, top + 1.2, 1.6, "#9aa0aa"),
      box(0.5, 2.9, 0.5, -14, top + 1.2, -1.6, "#9aa0aa"),
    ])!), mat);
    struts.position.x = orbiter.position.x;
    this.carrier.add(orbiter, struts);
    this.carrier.visible = false;

    this.foxBody = new THREE.Mesh(this.keep(foxGeo()), mat);
    this.foxBody.castShadow = true;
    const eyeGeo = this.keep(mergeGeometries([
      new THREE.BoxGeometry(0.035, 0.035, 0.035).translate(0.48, 0.58, 0.05),
      new THREE.BoxGeometry(0.035, 0.035, 0.035).translate(0.48, 0.58, -0.05),
    ])!);
    this.eyes = new THREE.Mesh(eyeGeo, this.keep(new THREE.MeshBasicMaterial({ color: "#eaff9c" })));
    this.eyes.layers.set(NO_OUTLINE_LAYER);
    this.fox.add(this.foxBody, this.eyes);
    this.fox.scale.setScalar(FOX_SCALE);
    this.fox.visible = false;

    this.group.add(this.carrier, this.fox);
    scene.add(this.group);
  }

  private keep<T extends { dispose(): void }>(o: T): T {
    this.disposables.push(o);
    return o;
  }

  private put(o: THREE.Object3D, p: EggPose): void {
    o.position.set(p.x, p.z, -p.y);
    o.rotation.y = Math.atan2(p.uy, p.ux);
  }

  // Lo que se ve ahora mismo, para los tests en el navegador.
  state(): { shuttle: boolean; fox: boolean } {
    return { shuttle: this.carrier.visible, fox: this.fox.visible };
  }

  update(nowS: number, scale: number, night: boolean): void {
    const s = shuttleAt(this.plan, nowS, this.forced === "transbordador");
    this.carrier.visible = s !== null;
    if (s) this.put(this.carrier, s);
    // Las luces son sprites fijos: de dia se ven como manchas sueltas.
    this.lights.group.visible = night;

    const f = foxAt(this.plan, nowS, night, this.forced === "zorro");
    this.fox.visible = f !== null && scale >= FOX_MIN_SCALE;
    if (f && this.fox.visible) {
      this.put(this.fox, f);
      // Trote: el cuerpo sube y baja dos veces por zancada.
      this.fox.position.y = Math.abs(Math.sin(nowS * 9)) * 0.06 * FOX_SCALE;
      this.foxBody.layers.set(scale >= FOX_OUTLINE_SCALE ? 0 : NO_OUTLINE_LAYER);
      this.eyes.visible = night;
    }
  }

  dispose(): void {
    // El 747 usa geometria y materiales de las caches de aircraftModel: no se liberan.
    this.scene.remove(this.group);
    disposeAircraftLights(this.lights);
    for (const d of this.disposables) d.dispose();
  }
}
