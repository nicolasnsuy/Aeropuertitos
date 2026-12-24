// Vehiculos de superficie en WebGL (Fase 8.3; modelos por tipo en la
// Fase 14): mobile lounges de IAD, sets de servicio junto a aviones
// estacionados, remolcador de pushback y camionetas de servicio
// circulando por las vias de plataforma.
// Fase 14: cada TIPO de vehiculo tiene su propio modelo procedural
// reconocible (antes casi todos eran la misma caja): el lounge con su
// cabina de conduccion, collar de atraque y tijera; el remolcador bajo
// y ancho con su barra hacia el tren de nariz; el tren de equipaje
// articulado (tractor + dollys con lona arqueada, poses de
// vehicleModels.articulateChain); el catering con tijera bajo la caja;
// la cisterna con tanque, escotilla y gabinete de bomba; la cinta con
// la pluma a la altura de bodega; la camioneta con parabrisas
// inclinado. Las dimensiones, ruedas y contornos salen del registro
// puro vehicleModels.ts (el mismo que dibuja el motor 2D).
// Rendimiento: UNA plantilla por tipo construida una sola vez con
// geometrias cacheadas y materiales compartidos; cada vehiculo en
// escena es un CLON de la plantilla (three comparte geometria y
// material al clonar), asi que crear/sacar sets no genera geometria
// nueva ni se libera nada por vehiculo. NINGUN vehiculo proyecta
// sombra (ver la politica de sombras de la Fase 6 en renderer.ts).
// La logica (cuando aparece cada cosa, donde va, topes) vive en los
// modulos puros lounges.ts y servicePlan.ts; esto es solo dibujo.
// Los vehiculos NO entran al picking: el raycast de renderer.ts solo
// apunta a los grupos de aviones.
import * as THREE from "three";
import { NO_OUTLINE_LAYER, surface } from "./ink";
import { INK } from "../mode";
import { prefixForCallsign } from "../liveries";
import {
  LOUNGE_TRAVEL_FLOOR_M,
  type LoungeFleet,
} from "../lounges";
import {
  PUSHBACK_MAX_KT,
  PushbackTracker,
  SERVICE_BASE_SEC,
  isOnRunway,
  roadPosition,
  selectServiceRoads,
  selectServiceSets,
  serviceKindVisible,
  serviceKindsFor,
  vehiclePlacement,
  type RunwayLike,
  type ServiceKind,
  type ServiceRoad,
} from "../servicePlan";
import {
  VEHICLE_MODELS,
  baggageTrainPoses,
  type VehicleModelId,
  type VehicleModelSpec,
} from "../vehicleModels";
import { modelParams, type ModelParams } from "./modelParams";
import type { StandInfo } from "../types";
import type { GlAircraftState } from "./renderer";
import { hitsAnyAircraft, type ClearAircraft } from "../vehicleClear";

function headingToRotY(headingDeg: number): number {
  // Igual que en renderer.ts: el modelo mira a +X.
  return Math.PI / 2 - (headingDeg * Math.PI) / 180;
}

// Materiales compartidos por capa (no se liberan por vehiculo).
const MAT = {
  white: surface({ color: "#e9eae6", roughness: 0.7 }),
  grey: surface({ color: "#9aa0a3", roughness: 0.85 }),
  // En tinta el gris oscuro de la clasica se volvia una mancha negra.
  dark: surface({ color: INK ? "#565c70" : "#2c3136", roughness: 0.9 }),
  glass: surface({ color: INK ? "#5f7d9c" : "#22303c", roughness: 0.35, metalness: 0.2 }),
  accent: surface({ color: "#d97b29", roughness: 0.7 }),
  canvasCover: surface({ color: "#7a7f6d", roughness: 1 }),
  tank: surface({ color: "#c8cbcc", roughness: 0.35, metalness: 0.45 }),
  belt: surface({ color: "#3a3f45", roughness: 0.9 }),
};

// Faros compartidos (lounges, remolcador en pushback y camionetas: los
// vehiculos que se mueven). De dia quedan tenues; de noche prenden.
// Los vehiculos de servicio estacionados no llevan faros.
const HEADLIGHT_MAT = surface({
  color: "#fff6d8",
  emissive: "#ffedb5",
  emissiveIntensity: 0.25,
});

// Materiales propios del lounge (Fase 10.1): cuerpo gris claro con
// menos reflejo de entorno, TECHO mas oscuro, franja de acento bajo la
// banda y banda de ventanillas con emision nocturna.
const LOUNGE_BODY = surface({ color: "#d6d8d2", roughness: 0.65, envMapIntensity: 0.5 });
const LOUNGE_ROOF = surface({ color: INK ? "#e6e2d6" : "#9ea29c", roughness: 0.85, envMapIntensity: 0.4 });
const LOUNGE_STRIPE = surface({ color: "#3f5a78", roughness: 0.6, envMapIntensity: 0.5 });
const LOUNGE_BAND = surface({
  color: INK ? "#5f7d9c" : "#22303c",
  roughness: 0.4,
  emissive: "#ffb45e",
  emissiveIntensity: 0.04,
});

let vehicleNight: boolean | null = null;
// Ajusta los materiales compartidos segun el ciclo dia/noche (una sola
// vez por cambio; lo llaman las capas de vehiculos en movimiento).
export function setVehicleNight(night: boolean): void {
  if (night === vehicleNight) return;
  vehicleNight = night;
  LOUNGE_BAND.emissiveIntensity = night ? 0.6 : 0.04;
  HEADLIGHT_MAT.emissiveIntensity = night ? 2.2 : 0.25;
}

// ---------- geometrias compartidas ----------

const boxGeoCache = new Map<string, THREE.BoxGeometry>();
function boxGeo(w: number, h: number, d: number): THREE.BoxGeometry {
  const k = `${w}|${h}|${d}`;
  let g = boxGeoCache.get(k);
  if (!g) {
    g = new THREE.BoxGeometry(w, h, d);
    boxGeoCache.set(k, g);
  }
  return g;
}

const cylGeoCache = new Map<string, THREE.CylinderGeometry>();
function cylGeo(r: number, h: number, seg: number): THREE.CylinderGeometry {
  const k = `${r}|${h}|${seg}`;
  let g = cylGeoCache.get(k);
  if (!g) {
    g = new THREE.CylinderGeometry(r, r, h, seg);
    cylGeoCache.set(k, g);
  }
  return g;
}

// Geometria de rueda por (radio, ancho): cilindro acostado (eje en Z).
const wheelGeoCache = new Map<string, THREE.CylinderGeometry>();
function wheelGeo(radius: number, width: number): THREE.CylinderGeometry {
  const k = `${radius}|${width}`;
  let g = wheelGeoCache.get(k);
  if (!g) {
    g = new THREE.CylinderGeometry(radius, radius, width, 12);
    g.rotateX(Math.PI / 2);
    wheelGeoCache.set(k, g);
  }
  return g;
}

const sphereGeoCache = new Map<number, THREE.SphereGeometry>();
function sphereGeo(r: number): THREE.SphereGeometry {
  let g = sphereGeoCache.get(r);
  if (!g) {
    g = new THREE.SphereGeometry(r, 8, 8);
    sphereGeoCache.set(r, g);
  }
  return g;
}

function box(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number
): THREE.Mesh {
  const m = new THREE.Mesh(boxGeo(w, h, d), mat);
  m.position.set(x, y, z);
  m.receiveShadow = true;
  return m;
}

// Fusiona geometrias ya transformadas en una sola (concatena los
// atributos no indexados): las ruedas de un vehiculo son UNA malla y
// el par de faros otra, para que cada tipo cueste pocas draw calls
// aunque tenga muchas piezas chicas.
function mergeGeos(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let total = 0;
  const nonIndexed = parts.map((p) => {
    const g = p.index ? p.toNonIndexed() : p;
    total += g.attributes.position.count;
    return g;
  });
  const pos = new Float32Array(total * 3);
  const nor = new Float32Array(total * 3);
  const uv = new Float32Array(total * 2);
  let vo = 0;
  let uo = 0;
  for (const g of nonIndexed) {
    pos.set(g.attributes.position.array as Float32Array, vo * 3);
    nor.set(g.attributes.normal.array as Float32Array, vo * 3);
    if (g.attributes.uv) uv.set(g.attributes.uv.array as Float32Array, uo * 2);
    vo += g.attributes.position.count;
    uo += g.attributes.position.count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  out.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  out.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  return out;
}

// Ruedas segun la especificacion del tipo (vehicleModels.ts), en una
// sola malla fusionada: el centro de cada rueda queda a su radio
// sobre el suelo.
function addWheels(g: THREE.Group, spec: VehicleModelSpec): void {
  const parts = spec.wheels.map((w) => {
    const geo = wheelGeo(w.radius, w.width).clone();
    geo.translate(w.x, w.radius, w.z);
    return geo;
  });
  const mesh = new THREE.Mesh(mergeGeos(parts), MAT.dark);
  mesh.receiveShadow = true;
  g.add(mesh);
}

// Par de faros en una sola malla fusionada (material emisivo
// compartido que prende de noche).
function addHeadlights(g: THREE.Group, r: number, pts: [number, number, number][]): void {
  const parts = pts.map(([x, y, z]) => {
    const geo = sphereGeo(r).clone();
    geo.translate(x, y, z);
    return geo;
  });
  g.add(new THREE.Mesh(mergeGeos(parts), HEADLIGHT_MAT));
}

// Sombra de contacto suave bajo el lounge (Fase 10.1): gradiente
// radial calculado en un DataTexture (sin canvas, asi el modulo se
// puede importar en tests sin DOM).
let contactShadowTex: THREE.DataTexture | null = null;
function getContactShadowTex(): THREE.DataTexture {
  if (contactShadowTex) return contactShadowTex;
  const S = 128;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = (x / (S - 1)) * 2 - 1;
      const dy = (y / (S - 1)) * 2 - 1;
      const r = Math.min(1, Math.hypot(dx, dy));
      // Mismos cortes que el gradiente original: 0,85 al centro,
      // 0,45 al 70% y 0 en el borde.
      const a = r < 0.7 ? 0.85 + (0.45 - 0.85) * (r / 0.7) : 0.45 * (1 - (r - 0.7) / 0.3);
      const i = (y * S + x) * 4;
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = Math.round(255 * Math.max(0, a));
    }
  }
  contactShadowTex = new THREE.DataTexture(data, S, S);
  contactShadowTex.needsUpdate = true;
  return contactShadowTex;
}

// ---------- constructores por tipo (miran a +X) ----------

// El lounge clasico: cabina larga de pasajeros (15 m) con banda de
// ventanillas, frente inclinado con la cabina de conduccion abajo y
// collar de atraque atras, sobre un chasis con ruedas grandes en las
// esquinas y tijera de elevacion; la cabina sube desde 1,2 m (viaje)
// hasta 5,5 m (atracado). La cabina y la tijera van con nombre para
// que LoungeLayer las anime en cada clon.
function buildLounge(): THREE.Group {
  const spec = VEHICLE_MODELS.lounge;
  const group = new THREE.Group();
  // Chasis y ruedas grandes de esquina
  group.add(box(13.4, 0.5, 4.0, MAT.dark, 0, 0.85, 0));
  addWheels(group, spec);
  // Tijera de elevacion: columna central mas dos pares de brazos en X
  // laterales; el grupo se escala en Y entre el chasis y la cabina.
  const lift = new THREE.Group();
  lift.name = "loungeLift";
  const liftColGeo = new THREE.BoxGeometry(6.5, 1, 3.3);
  liftColGeo.translate(0, 0.5, 0);
  const liftCol = new THREE.Mesh(liftColGeo, MAT.grey);
  liftCol.receiveShadow = true;
  lift.add(liftCol);
  for (const s of [-1, 1]) {
    for (const r of [-0.55, 0.55]) {
      const brace = box(5.8, 0.16, 0.1, MAT.dark, 0, 0.5, s * 1.58);
      brace.rotation.z = r;
      lift.add(brace);
    }
  }
  lift.position.y = 0.95;
  group.add(lift);
  // Sombra de contacto: ancla el lounge al piso (los tiles van a
  // +0,15 m) y deja de flotar como una losa blanca.
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(17.5, 7),
    new THREE.MeshBasicMaterial({
      map: getContactShadowTex(), transparent: true, opacity: 0.34, depthWrite: false,
    })
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.22;
  shadow.renderOrder = 1;
  shadow.layers.set(NO_OUTLINE_LAYER);
  group.add(shadow);
  // Cabina (grupo que sube)
  const cabin = new THREE.Group();
  cabin.name = "loungeCabin";
  cabin.add(box(15, 0.85, 4.5, LOUNGE_BODY, 0, 0.43, 0));
  const band = new THREE.Mesh(boxGeo(15.06, 1.15, 4.56), LOUNGE_BAND);
  band.position.y = 1.55;
  band.receiveShadow = true;
  cabin.add(band);
  cabin.add(box(15.04, 0.16, 4.54, LOUNGE_STRIPE, 0, 0.9, 0));
  cabin.add(box(15, 0.8, 4.5, LOUNGE_ROOF, 0, 2.5, 0));
  const nose = box(1.7, 1.9, 4.3, LOUNGE_BODY, 7.9, 1.15, 0);
  nose.rotation.z = -0.42;
  cabin.add(nose);
  const noseGlass = box(1.2, 0.8, 4.0, MAT.glass, 8.35, 1.75, 0);
  noseGlass.rotation.z = -0.42;
  cabin.add(noseGlass);
  // Parabrisas de la cabina de conduccion, en la cara baja del frente.
  cabin.add(box(0.08, 0.6, 3.4, MAT.glass, 7.53, 0.45, 0));
  // Collar de atraque en el extremo trasero: marco oscuro con panel.
  cabin.add(box(0.45, 2.3, 4.1, MAT.dark, -7.65, 1.5, 0));
  cabin.add(box(0.1, 1.7, 3.2, MAT.grey, -7.9, 1.5, 0));
  cabin.position.y = LOUNGE_TRAVEL_FLOOR_M;
  group.add(cabin);
  // Faros delanteros en el chasis.
  addHeadlights(group, 0.16, [
    [6.75, 0.85, 1.45],
    [6.75, 0.85, -1.45],
  ]);
  return group;
}

// Remolcador de pushback: cuerpo bajo y ancho, cubierta plana, cabina
// chica y la barra de remolque extendida hacia ATRAS (-X), hacia el
// tren de nariz del avion al que esta enganchado.
function buildTug(): THREE.Group {
  const spec = VEHICLE_MODELS.tug;
  const g = new THREE.Group();
  g.add(box(3.6, 0.55, 2.2, MAT.accent, 0, 0.58, 0));
  g.add(box(3.1, 0.3, 1.9, MAT.dark, -0.1, 1.0, 0));
  g.add(box(1.4, 0.55, 1.6, MAT.glass, -0.5, 1.38, 0));
  g.add(box(2.8, 0.1, 0.18, MAT.dark, -3.0, 0.35, 0)); // barra al avion
  g.add(box(0.5, 0.18, 0.3, MAT.dark, 1.95, 0.35, 0)); // enganche delantero
  addWheels(g, spec);
  addHeadlights(g, 0.11, [
    [1.82, 0.62, 0.7],
    [1.82, 0.62, -0.7],
  ]);
  return g;
}

function buildBaggageTug(): THREE.Group {
  const spec = VEHICLE_MODELS.baggageTug;
  const g = new THREE.Group();
  g.add(box(2.6, 0.62, 1.4, MAT.white, 0, 0.62, 0));
  g.add(box(1.1, 0.55, 1.28, MAT.glass, -0.25, 1.2, 0));
  g.add(box(2.62, 0.14, 1.42, MAT.accent, 0, 0.3, 0));
  g.add(box(0.4, 0.12, 0.16, MAT.dark, -1.45, 0.4, 0)); // enganche trasero
  addWheels(g, spec);
  return g;
}

// Arco de la lona del dolly: medio cilindro aplastado a lo largo.
let archGeo: THREE.BufferGeometry | null = null;
function coverArchGeo(): THREE.BufferGeometry {
  if (!archGeo) {
    const g = new THREE.CylinderGeometry(0.8, 0.8, 2.3, 14);
    g.rotateZ(Math.PI / 2);
    g.scale(1, 0.55, 1);
    archGeo = g;
  }
  return archGeo;
}

function buildBaggageDolly(): THREE.Group {
  const spec = VEHICLE_MODELS.baggageDolly;
  const g = new THREE.Group();
  g.add(box(2.7, 0.16, 1.8, MAT.grey, 0, 0.52, 0));
  g.add(box(2.3, 0.7, 1.6, MAT.canvasCover, 0, 0.95, 0));
  const arch = new THREE.Mesh(coverArchGeo(), MAT.canvasCover);
  arch.position.set(0, 1.28, 0);
  arch.receiveShadow = true;
  g.add(arch);
  g.add(box(0.7, 0.08, 0.12, MAT.dark, 1.6, 0.4, 0)); // lanza delantera
  addWheels(g, spec);
  return g;
}

// El tren completo: tractor + dollys ubicados con la cadena articulada
// pura (vehicleModels.baggageTrainPoses) en el marco local del tren
// (frente +X). La cadena se calcula en el marco de metros con rumbo 90
// para que el frente caiga en +X, y se espeja a Z al pasar a three.
export function buildBaggageTrain(): THREE.Group {
  const g = new THREE.Group();
  const poses = baggageTrainPoses({ x: 3.4, y: 0, headingDeg: 90 });
  const tug = instantiateVehicle("baggageTug");
  tug.position.set(poses[0].x, 0, -poses[0].y);
  g.add(tug);
  for (let i = 1; i < poses.length; i++) {
    const dolly = instantiateVehicle("baggageDolly");
    dolly.position.set(poses[i].x, 0, -poses[i].y);
    dolly.rotation.y = ((90 - poses[i].headingDeg) * Math.PI) / 180;
    g.add(dolly);
  }
  return g;
}

function buildCatering(): THREE.Group {
  const spec = VEHICLE_MODELS.catering;
  const g = new THREE.Group();
  g.add(box(1.9, 1.15, 1.95, MAT.white, 3.4, 0.95, 0));
  g.add(box(1.0, 0.6, 1.8, MAT.glass, 3.75, 1.75, 0));
  g.add(box(7.6, 0.35, 2.2, MAT.grey, 0, 0.62, 0));
  // Caja elevadora con nombre: ServiceLayer la escala a la altura de
  // la puerta del avion (configureCatering). Adentro lleva las dos
  // cruces de la tijera, que se estiran con ella.
  const lift = new THREE.Group();
  lift.name = "cateringLift";
  const liftBoxGeo = new THREE.BoxGeometry(4.8, 1, 2.35);
  liftBoxGeo.translate(0, 0.5, 0);
  const liftBox = new THREE.Mesh(liftBoxGeo, MAT.white);
  liftBox.receiveShadow = true;
  lift.add(liftBox);
  for (const s of [-1, 1]) {
    for (const r of [-0.5, 0.5]) {
      const brace = box(4.0, 0.13, 0.09, MAT.dark, 0, 0.3, s * 1.05);
      brace.rotation.z = r;
      lift.add(brace);
    }
  }
  lift.position.set(-0.9, 0.8, 0);
  g.add(lift);
  const top = box(4.8, 0.18, 2.35, MAT.accent, -0.9, 3.0, 0);
  top.name = "cateringLiftTop";
  g.add(top);
  addWheels(g, spec);
  return g;
}

// Ajusta la caja del catering a la altura de puerta del avion: la
// misma matematica de la Fase 8.3 (sill desde el centro del fuselaje).
export function configureCatering(g: THREE.Group, params: ModelParams): void {
  const sill = Math.max(2.2, params.centerHeight + params.fuselageRadius * 0.3);
  const lift = g.getObjectByName("cateringLift");
  if (lift) lift.scale.y = Math.max(0.6, sill - 0.8);
  const top = g.getObjectByName("cateringLiftTop");
  if (top) top.position.y = sill + 0.02;
}

// Tanque de la cisterna: cilindro a lo largo, aplastado en Z (ovalado).
let tankGeo: THREE.BufferGeometry | null = null;
function fuelTankGeo(): THREE.BufferGeometry {
  if (!tankGeo) {
    const g = new THREE.CylinderGeometry(1.02, 1.02, 4.6, 16);
    g.rotateZ(Math.PI / 2);
    g.scale(1, 1, 0.88);
    tankGeo = g;
  }
  return tankGeo;
}

function buildFuel(): THREE.Group {
  const spec = VEHICLE_MODELS.fuel;
  const g = new THREE.Group();
  g.add(box(1.9, 1.15, 1.95, MAT.white, 3.1, 0.95, 0));
  g.add(box(1.0, 0.6, 1.8, MAT.glass, 3.45, 1.75, 0));
  g.add(box(7.4, 0.35, 2.2, MAT.grey, 0, 0.6, 0));
  const tank = new THREE.Mesh(fuelTankGeo(), MAT.tank);
  tank.position.set(-0.9, 1.55, 0);
  tank.receiveShadow = true;
  g.add(tank);
  // Escotilla superior, gabinete de bomba lateral y carrete de manguera.
  const hatch = new THREE.Mesh(cylGeo(0.28, 0.22, 10), MAT.grey);
  hatch.position.set(-0.9, 2.62, 0);
  g.add(hatch);
  g.add(box(1.5, 0.95, 0.45, MAT.grey, -0.1, 0.95, 1.12));
  const reel = new THREE.Mesh(cylGeo(0.42, 0.16, 14), MAT.dark);
  reel.rotation.x = Math.PI / 2;
  reel.position.set(-1.9, 0.95, 1.16);
  g.add(reel);
  addWheels(g, spec);
  return g;
}

function buildBelt(): THREE.Group {
  const spec = VEHICLE_MODELS.belt;
  const g = new THREE.Group();
  g.add(box(3.2, 0.5, 1.5, MAT.white, -0.1, 0.5, 0));
  g.add(box(3.22, 0.13, 1.52, MAT.accent, -0.1, 0.24, 0));
  // Pluma inclinada al angulo del registro: pivota en el frente de la
  // base y el extremo queda a la altura de bodega de un narrowbody.
  const boom = new THREE.Group();
  const boomAngle = ((spec.boom?.angleDeg ?? 27) * Math.PI) / 180;
  boom.position.set(1.05, spec.boom?.pivotM ?? 0.95, 0);
  boom.rotation.z = boomAngle;
  const boomLen = spec.boom?.lengthM ?? 5.4;
  const beltGeo = new THREE.BoxGeometry(boomLen, 0.26, 0.9);
  beltGeo.translate(boomLen / 2, 0, 0);
  const beltMesh = new THREE.Mesh(beltGeo, MAT.belt);
  beltMesh.receiveShadow = true;
  boom.add(beltMesh);
  for (const s of [-1, 1]) {
    const railGeo = new THREE.BoxGeometry(boomLen, 0.1, 0.08);
    railGeo.translate(boomLen / 2, 0, 0);
    const rail = new THREE.Mesh(railGeo, MAT.grey);
    rail.position.set(0, 0.18, s * 0.49);
    boom.add(rail);
  }
  const endPlate = box(0.25, 0.4, 0.95, MAT.dark, boomLen - 0.1, 0, 0);
  boom.add(endPlate);
  g.add(boom);
  addWheels(g, spec);
  return g;
}

// Camioneta de servicio / follow-me: caja alta, banda de ventanillas y
// parabrisas inclinado (la SUV y el sedan de las rutas son solo 2D).
function buildVan(): THREE.Group {
  const spec = VEHICLE_MODELS.van;
  const g = new THREE.Group();
  g.add(box(5.2, 1.5, 2.0, MAT.white, 0, 1.22, 0));
  g.add(box(5.24, 0.5, 2.04, MAT.glass, -0.2, 1.62, 0));
  const windshield = box(0.85, 0.62, 1.9, MAT.glass, 2.5, 1.45, 0);
  windshield.rotation.z = -0.32;
  g.add(windshield);
  g.add(box(5.22, 0.18, 2.02, MAT.accent, 0, 0.52, 0));
  addWheels(g, spec);
  addHeadlights(g, 0.13, [
    [2.62, 0.72, 0.65],
    [2.62, 0.72, -0.65],
  ]);
  return g;
}

// ---------- plantillas compartidas ----------

const BUILDERS: Partial<Record<VehicleModelId, () => THREE.Group>> = {
  lounge: buildLounge,
  tug: buildTug,
  baggageTug: buildBaggageTug,
  baggageDolly: buildBaggageDolly,
  catering: buildCatering,
  fuel: buildFuel,
  belt: buildBelt,
  van: buildVan,
};

const templateCache = new Map<VehicleModelId, THREE.Group>();

// La plantilla de un tipo, construida una unica vez. Los clones
// comparten geometria y materiales (three no los duplica al clonar),
// por eso sacar un vehiculo de escena no libera nada.
export function vehicleTemplate(id: VehicleModelId): THREE.Group {
  let t = templateCache.get(id);
  if (!t) {
    const build = BUILDERS[id];
    if (!build) throw new Error(`Sin constructor 3D para el vehiculo ${id}`);
    t = build();
    templateCache.set(id, t);
  }
  return t;
}

export function instantiateVehicle(id: VehicleModelId): THREE.Group {
  return vehicleTemplate(id).clone(true);
}

// Mallas y triangulos de una plantilla (para los tests de presupuesto
// y la documentacion de la fase).
export function vehicleMeshStats(id: VehicleModelId): { meshes: number; triangles: number } {
  let meshes = 0;
  let triangles = 0;
  vehicleTemplate(id).traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    meshes++;
    const geo = mesh.geometry as THREE.BufferGeometry;
    const count = geo.index ? geo.index.count : geo.attributes.position.count;
    triangles += count / 3;
  });
  return { meshes, triangles };
}

// ---------- mobile lounges ----------

interface LoungeNode {
  group: THREE.Group;
  cabin: THREE.Group;
  lift: THREE.Group;
}

export class LoungeLayer {
  private fleet: LoungeFleet;
  private nodes: LoungeNode[] = [];
  private scene: THREE.Scene;

  constructor(scene: THREE.Scene, fleet: LoungeFleet) {
    this.scene = scene;
    this.fleet = fleet;
    for (let i = 0; i < fleet.size; i++) {
      const group = instantiateVehicle("lounge");
      this.scene.add(group);
      this.nodes.push({
        group,
        cabin: group.getObjectByName("loungeCabin") as THREE.Group,
        lift: group.getObjectByName("loungeLift") as THREE.Group,
      });
    }
  }

  update(dt: number, night: boolean, raiseEnabled: boolean, scaleF = 1, aircraft: readonly ClearAircraft[] = []): void {
    this.fleet.update(dt, aircraft);
    setVehicleNight(night);
    const snaps = this.fleet.snapshots();
    for (let i = 0; i < this.nodes.length; i++) {
      const s = snaps[i];
      if (!s) continue;
      const n = this.nodes[i];
      n.group.position.set(s.x, 0, -s.y);
      n.group.rotation.y = headingToRotY(s.headingDeg);
      // Fase 15: escala parcial de vehiculos sobre el ancla de suelo
      // del propio lounge (el origen del grupo): la ruta no cambia.
      n.group.scale.setScalar(scaleF);
      const floor = raiseEnabled ? s.cabinM : LOUNGE_TRAVEL_FLOOR_M;
      n.cabin.position.y = floor;
      n.lift.scale.y = Math.max(0.05, floor - 0.95);
    }
  }

  dispose(): void {
    for (const n of this.nodes) this.scene.remove(n.group);
    this.nodes = [];
  }
}

// ---------- vehiculos de servicio en puerta ----------

function buildServiceVehicle(kind: ServiceKind, params: ModelParams): THREE.Group {
  switch (kind) {
    case "baggage":
      return buildBaggageTrain();
    case "catering": {
      const g = instantiateVehicle("catering");
      configureCatering(g, params);
      return g;
    }
    case "fuel":
      return instantiateVehicle("fuel");
    case "belt":
      return instantiateVehicle("belt");
  }
}

interface SetNode {
  hex: string;
  group: THREE.Group;
  kinds: Set<ServiceKind>;
  meshes: Map<ServiceKind, THREE.Group>;
}

// Fase 15: escala parcial de los vehiculos de un set, sobre el ancla
// de suelo de CADA vehiculo (su propio origen): las posiciones de
// ubicacion (servicePlan.vehiclePlacement, contra el avion) no se
// tocan. El tren de equipaje escala unidad por unidad (cada dolly
// sobre su centro, sin cambiar los enganches ni la cadena).
export function applyVehicleScale(mesh: THREE.Group, kind: ServiceKind, f: number): void {
  if (kind === "baggage") {
    for (const unit of mesh.children) unit.scale.setScalar(f);
  } else {
    mesh.scale.setScalar(f);
  }
}

interface TugNode {
  tracker: PushbackTracker;
  mesh: THREE.Group | null;
  walkers: THREE.Group[];
}

const HI_VIS = surface({ color: "#d9e84a", roughness: 0.9 });
const LEGS = surface({ color: "#3f4a6b", roughness: 0.9 });
const SKIN = surface({ color: "#d8a988", roughness: 0.9 });
const walkerGeo = {
  legs: new THREE.CylinderGeometry(0.2, 0.18, 0.85, 8),
  vest: new THREE.CylinderGeometry(0.28, 0.24, 0.65, 8),
  head: new THREE.SphereGeometry(0.17, 10, 8),
  wand: new THREE.CylinderGeometry(0.05, 0.05, 0.7, 6),
};

// Senalero de punta de ala: persona con chaleco y baston.
function buildWalker(): THREE.Group {
  const g = new THREE.Group();
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, 0);
    g.add(m);
  };
  add(walkerGeo.legs, LEGS, 0, 0.43);
  add(walkerGeo.vest, HI_VIS, 0, 1.17);
  add(walkerGeo.head, SKIN, 0, 1.68);
  add(walkerGeo.wand, MAT.accent, 0.36, 1.5);
  return g;
}

// Fase 35: la clave se cachea por identidad del stand (la lista se
// reconstruye en cada poll, pero entre polls el mismo objeto se
// consulta por frame desde el update de la capa).
const standKeyCache = new WeakMap<StandInfo, string>();

function standKey(s: StandInfo): string {
  const hit = standKeyCache.get(s);
  if (hit !== undefined) return hit;
  const key = `${s.ref}|${Math.round(s.x)}|${Math.round(s.y)}`;
  standKeyCache.set(s, key);
  return key;
}

// Fase 32: debajo de esta escala (px por metro) los sets de servicio no
// se dibujan. Con 24 sets de ~45 mallas eran ~1.000 mallas y, con la
// pasada de tinta y la de sombras, ~2.000 draw calls de camiones de 2 px:
// la vista del campo entero pasaba de 4 a 53 ms por frame.
export const SERVICE_MIN_SCALE = 1.2;

export class ServiceLayer {
  private scene: THREE.Scene;
  private sets = new Map<string, SetNode>();
  private parked = new Map<string, { hex: string; sinceMs: number }>();
  private tugs = new Map<string, TugNode>();
  // Fase 35: scratches del update por frame (antes: un Map nuevo con
  // una entrada por stand ocupado, el array de candidatos con sus
  // objetos, tres spreads de claves y un array de valores por
  // remolcador, todo por frame).
  private nowParkedScratch = new Map<string, { stand: StandInfo; ac: GlAircraftState }>();
  private nowParkedPool = new Map<string, { stand: StandInfo; ac: GlAircraftState }>();
  private candidatesScratch: { key: string; distM: number }[] = [];
  private setHexesScratch = new Set<string>();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  // Muestra u oculta sets, tractores y operarios (los tiempos siguen).
  setVisible(v: boolean): void {
    for (const s of this.sets.values()) s.group.visible = v;
    for (const t of this.tugs.values()) {
      if (t.mesh) t.mesh.visible = v;
      for (const w of t.walkers) w.visible = v;
    }
  }

  update(args: {
    stands: StandInfo[];
    byHex: Map<string, GlAircraftState>;
    viewCx: number;
    viewCy: number;
    cap: number;
    nowMs: number;
    // Fase 15: escala parcial de vehiculos (vehicleModels.ts).
    vehicleScale?: number;
    runways?: readonly RunwayLike[];
  }): void {
    const { stands, byHex, nowMs, runways } = args;
    const vehF = args.vehicleScale ?? 1;
    // 1) Presencia continua por stand (para los tiempos de aparicion).
    // Fase 35: el mapa del frame es un scratch y sus entradas salen
    // de un pool por clave (se mutan stand/ac en el lugar).
    const nowParked = this.nowParkedScratch;
    nowParked.clear();
    for (const s of stands) {
      if (!s.occupied || !s.hex) continue;
      const ac = byHex.get(s.hex);
      // Un recordado puede llevar horas apagado: sin camiones alrededor.
      if (!ac || !ac.ground || ac.remembered || (ac.speedKt ?? 0) >= 2) continue;
      // Debe estar realmente cerca del stand y nunca sobre una pista
      // (los stands remotos estan en plataformas fuera de la pista).
      if (Math.hypot(ac.x - s.x, ac.y - s.y) > 45) continue;
      if (runways?.length && isOnRunway(ac.x, ac.y, runways)) continue;
      const key = standKey(s);
      let entry = this.nowParkedPool.get(key);
      if (!entry) {
        entry = { stand: s, ac };
        this.nowParkedPool.set(key, entry);
      } else {
        entry.stand = s;
        entry.ac = ac;
      }
      nowParked.set(key, entry);
    }
    for (const [key, v] of nowParked) {
      const prev = this.parked.get(key);
      if (!prev || prev.hex !== v.ac.hex) {
        this.parked.set(key, { hex: v.ac.hex, sinceMs: nowMs });
      }
    }
    // Fase 35: borrar durante la iteracion, sin el array de claves.
    for (const key of this.parked.keys()) {
      if (!nowParked.has(key)) this.parked.delete(key);
    }
    // 2) Candidatos y tope: los mas cercanos al centro de la vista.
    // Los objetos candidato tambien son de pool por indice
    // (selectServiceSets los lee en el acto y devuelve claves).
    const candidates = this.candidatesScratch;
    let candN = 0;
    for (const [key, v] of nowParked) {
      const pk = this.parked.get(key);
      if (!pk) continue;
      if ((nowMs - pk.sinceMs) / 1000 < SERVICE_BASE_SEC) continue;
      let cand = candidates[candN];
      if (!cand) {
        cand = { key: "", distM: 0 };
        candidates[candN] = cand;
      }
      cand.key = key;
      cand.distM = Math.hypot(v.stand.x - args.viewCx, v.stand.y - args.viewCy);
      candN++;
    }
    candidates.length = candN;
    const chosen = selectServiceSets(candidates, args.cap);
    // 3) Crear/actualizar los sets elegidos; soltar los demas.
    for (const key of this.sets.keys()) {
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
        node = { hex: v.ac.hex, group: new THREE.Group(), kinds: new Set(), meshes: new Map() };
        this.scene.add(node.group);
        this.sets.set(key, node);
      }
      const ref = v.stand.ref ?? "";
      for (const kind of serviceKindsFor(params)) {
        if (!serviceKindVisible(parkedSec, ref, kind)) continue;
        const existing = node.meshes.get(kind);
        if (existing) {
          // El ajuste de tamano pudo cambiar con el set ya en escena.
          applyVehicleScale(existing, kind, vehF);
          continue;
        }
        const mesh = buildServiceVehicle(kind, params);
        const pl = vehiclePlacement(
          kind,
          { x: v.ac.x, y: v.ac.y, headingDeg: v.ac.headingDeg ?? 0 },
          params
        );
        mesh.position.set(pl.x, 0, -pl.y);
        mesh.rotation.y = headingToRotY(pl.headingDeg);
        applyVehicleScale(mesh, kind, vehF);
        node.group.add(mesh);
        node.kinds.add(kind);
        node.meshes.set(kind, mesh);
      }
    }
    // 4) Pushback: un tracker por avion que tuvo set.
    for (const node of this.sets.values()) {
      if (!this.tugs.has(node.hex)) {
        this.tugs.set(node.hex, { tracker: new PushbackTracker(), mesh: null, walkers: [] });
      }
      this.tugs.get(node.hex)!.tracker.update(true, false, nowMs);
    }
    // Fase 35: el conjunto de hexes con set se arma una vez por
    // update (antes: un array de valores nuevo por remolcador), y el
    // barrido de remolcadores borra durante la iteracion, sin spread.
    const setHexes = this.setHexesScratch;
    setHexes.clear();
    for (const n of this.sets.values()) setHexes.add(n.hex);
    for (const [hex, tug] of this.tugs) {
      const ac = byHex.get(hex);
      const hasSet = setHexes.has(hex);
      if (!ac) {
        this.removeCrew(tug);
        this.tugs.delete(hex);
        continue;
      }
      if (hasSet) continue;
      const moving = ac.ground && (ac.speedKt ?? 0) >= 2;
      const tracked = tug.tracker.update(false, moving, nowMs);
      // Fase 19: con la maniobra de pushback activa (departure.ts,
      // via la muestra) el remolcador queda enganchado TODO el
      // empuje, no solo los PUSHBACK_SEC del tracker: la ventana
      // clasica queda como respaldo para salidas sin stand armado.
      const visible = (tracked && (ac.speedKt ?? 0) < PUSHBACK_MAX_KT) || ac.pushback === true;
      if (visible) {
        if (!tug.mesh) {
          tug.mesh = instantiateVehicle("tug");
          tug.walkers = [buildWalker(), buildWalker()];
          this.scene.add(tug.mesh, ...tug.walkers);
        }
        tug.mesh.scale.setScalar(vehF);
        const params = modelParams(ac.type, ac.category, prefixForCallsign(ac.callsign));
        const h = ((ac.headingDeg ?? 0) * Math.PI) / 180;
        const nx = ac.x + Math.sin(h) * (params.length / 2 + 2.6);
        const ny = ac.y + Math.cos(h) * (params.length / 2 + 2.6);
        tug.mesh.position.set(nx, 0, -ny);
        tug.mesh.rotation.y = headingToRotY(ac.headingDeg ?? 0);
        tug.walkers.forEach((w, i) => {
          const side = (i ? 1 : -1) * (params.span / 2 + 2.5);
          const back = params.length * 0.08;
          w.position.set(
            ac.x - Math.sin(h) * back + Math.cos(h) * side, 0,
            -(ac.y - Math.cos(h) * back - Math.sin(h) * side));
          w.rotation.y = headingToRotY(ac.headingDeg ?? 0);
        });
      } else {
        this.removeCrew(tug);
        if (!moving) this.tugs.delete(hex);
      }
    }
  }

  private removeCrew(tug: TugNode): void {
    for (const o of [tug.mesh, ...tug.walkers]) if (o) this.scene.remove(o);
    tug.mesh = null;
    tug.walkers = [];
  }

  private removeSet(key: string): void {
    const node = this.sets.get(key);
    if (!node) return;
    this.scene.remove(node.group);
    this.sets.delete(key);
  }

  clear(): void {
    // Fase 35: removeSet borra la clave en curso; iterar el Map
    // directamente es seguro y no copia las claves.
    for (const key of this.sets.keys()) this.removeSet(key);
    for (const tug of this.tugs.values()) this.removeCrew(tug);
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
  // Fase 32: entradas de la ultima seleccion. selectServiceRoads cruza
  // todas las calles de servicio con todos los stands y se llamaba en
  // CADA frame para descubrir que nada habia cambiado: ~50 ms por frame
  // en IAD (era casi todo el costo del frame en la vista de terminal).
  private lastFeatures: unknown = null;
  private lastStandsKey = "";

  constructor(scene: THREE.Scene) {
    this.scene = scene;
  }

  // Crea las camionetas cuando cambian las rutas disponibles (una vez
  // por aeropuerto): 5 camionetas repartidas en las rutas de servicio
  // mas largas junto a las terminales, en ida y vuelta (ping-pong).
  ensure(features: Parameters<typeof selectServiceRoads>[0], stands: { x: number; y: number }[]): void {
    // Solo importan las posiciones de los stands, no su ocupacion.
    let standsKey = String(stands.length);
    if (stands.length) {
      const a = stands[0], b = stands[stands.length - 1];
      standsKey += `:${Math.round(a.x)},${Math.round(a.y)}:${Math.round(b.x)},${Math.round(b.y)}`;
    }
    if (features === this.lastFeatures && standsKey === this.lastStandsKey) return;
    this.lastFeatures = features;
    this.lastStandsKey = standsKey;
    const roads = selectServiceRoads(features, stands, 6);
    const key = roads.map((r) => `${Math.round(r.len)}`).join(",");
    if (key === this.key) return;
    this.key = key;
    for (const v of this.vans) this.scene.remove(v.mesh);
    this.vans = [];
    if (!roads.length) return;
    for (let i = 0; i < VAN_COUNT; i++) {
      const road = roads[i % roads.length];
      const mesh = instantiateVehicle("van");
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

  update(dt: number, night: boolean, scaleF = 1, aircraft: readonly ClearAircraft[] = []): void {
    setVehicleNight(night);
    for (const v of this.vans) {
      v.mesh.scale.setScalar(scaleF);
      const next = v.dist + v.speed * v.dir * dt;
      const probe = roadPosition(v.road, Math.max(0, Math.min(v.road.len, next)));
      if (!hitsAnyAircraft(probe.x, probe.y, aircraft, 7)) v.dist = next;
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
    this.lastFeatures = null;
    this.lastStandsKey = "";
    for (const v of this.vans) this.scene.remove(v.mesh);
    this.vans = [];
  }

  dispose(): void {
    this.clear();
  }
}
