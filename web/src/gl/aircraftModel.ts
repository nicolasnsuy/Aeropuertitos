// Modelos 3D procedurales por tipo (Fase 5): cada avion se construye en
// codigo con three.js a partir de ModelParams (largo, envergadura, radio,
// motores, familia). Sin descargas: fuselaje por torno (lathe) con morro
// y cono de cola, alas extruidas con flecha y diedro, estabilizadores,
// deriva vertical con la textura de cola de la livery, motores como
// cilindros (alares o traseros), discos de helice en turbohelices y
// bandas laterales con la textura de fuselaje (ventanillas, titulos,
// matricula). Objetivo ~2.000-6.000 triangulos por avion; las geometrias
// se comparten por tipo y los materiales por livery.
//
// Ejes del modelo: +X = morro, +Y = arriba, Z = lateral. El origen esta
// en el suelo, bajo el centro del fuselaje.
import * as THREE from "three";
import type { Livery } from "../liveries";
import { geometryKey, type ModelParams } from "./modelParams";
import { LiveryTextureCache } from "./liveryTexture";

export const textureCache = new LiveryTextureCache();

interface LiveryMaterials {
  fuselage: THREE.Material;
  decal: THREE.Material;
  decalFlip: THREE.Material;
  tail: THREE.Material;
  engine: THREE.Material;
  winglet: THREE.Material;
}

const materialCache = new Map<string, LiveryMaterials>();
const geometryCache = new Map<string, THREE.BufferGeometry[]>();

const darkMat = new THREE.MeshStandardMaterial({ color: "#141c24", roughness: 0.6, metalness: 0.1 });
const wingMat = new THREE.MeshStandardMaterial({
  color: "#dde1e4", roughness: 0.7, metalness: 0.08, side: THREE.DoubleSide,
});
const propMat = new THREE.MeshStandardMaterial({
  color: "#1a2129", roughness: 0.4, metalness: 0.2,
  transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false,
});
const gearMat = new THREE.MeshStandardMaterial({ color: "#2c333a", roughness: 0.8 });

// Materiales por livery (compartidos por todos los aviones de esa
// pintura). La textura lateral se genera una vez por livery.
export function liveryMaterials(
  livery: Livery,
  reg: string | null,
  cargo: boolean,
  lengthM: number
): LiveryMaterials {
  const tex = textureCache.get(livery, { reg, cargo, lengthM });
  const key = `${livery.id}|${cargo ? "cargo" : "pax"}|${tex.side.uuid}`;
  const hit = materialCache.get(key);
  if (hit) return hit;
  const spec = livery.spec;
  const decal = new THREE.MeshStandardMaterial({
    map: tex.side, transparent: false, alphaTest: 0.08, roughness: 0.55, metalness: 0.05,
  });
  const sideFlip = tex.side.clone();
  sideFlip.wrapS = THREE.RepeatWrapping;
  sideFlip.repeat.x = -1;
  sideFlip.needsUpdate = true;
  const decalFlip = new THREE.MeshStandardMaterial({
    map: sideFlip, transparent: false, alphaTest: 0.08, roughness: 0.55, metalness: 0.05,
  });
  const mats: LiveryMaterials = {
    fuselage: new THREE.MeshStandardMaterial({
      color: spec.fuselageTop, roughness: 0.5, metalness: 0.08,
    }),
    decal,
    decalFlip,
    tail: new THREE.MeshStandardMaterial({
      map: tex.tail, roughness: 0.55, metalness: 0.05,
    }),
    engine: new THREE.MeshStandardMaterial({
      color: spec.engine, roughness: 0.45, metalness: 0.25,
    }),
    winglet: new THREE.MeshStandardMaterial({
      color: spec.winglet, roughness: 0.55, metalness: 0.05,
    }),
  };
  materialCache.set(key, mats);
  return mats;
}

// Perfil del fuselaje: radio en funcion de t (0 = cola, 1 = morro).
function fuselageProfile(p: ModelParams): THREE.Vector2[] {
  const R = p.fuselageRadius;
  const L = p.length;
  const pointed = p.noseStyle === "pointed";
  const stations: [number, number][] = [
    [0.0, 0.16], [0.05, 0.42], [0.12, 0.68], [0.22, 0.86], [0.34, 0.97],
    [0.5, 1.0], [0.68, 1.0], [0.8, 0.97], [0.88, 0.9],
    [0.94, pointed ? 0.62 : 0.74], [0.98, pointed ? 0.34 : 0.45], [1.0, 0.06],
  ];
  return stations.map(([t, r]) => new THREE.Vector2(Math.max(0.02, r * R), (t - 0.5) * L));
}

function buildGeometries(p: ModelParams): THREE.BufferGeometry[] {
  const key = geometryKey(p);
  const hit = geometryCache.get(key);
  if (hit) return hit;

  const L = p.length;
  const R = p.fuselageRadius;
  const span = p.span;
  const geos: THREE.BufferGeometry[] = [];

  // 0: fuselaje (torno rotado para que el eje quede en +X, morro +X)
  const fus = new THREE.LatheGeometry(fuselageProfile(p), 20);
  fus.rotateZ(-Math.PI / 2);
  fus.translate(0, p.centerHeight, 0);
  geos.push(fus);

  // 1: ala (una sola geometria para ambas semialas: forma en planta
  // extruida, espejada por escala en el armado)
  const rootLE = 0.16 * L;
  const rootTE = -0.17 * L;
  const tipLE = 0.03 * L;
  const tipTE = -0.09 * L;
  const halfSpan = span / 2;
  const wingShape = new THREE.Shape();
  wingShape.moveTo(rootLE, R * 0.55);
  wingShape.lineTo(tipLE, halfSpan);
  wingShape.lineTo(tipTE, halfSpan);
  wingShape.lineTo(rootTE, R * 0.55);
  wingShape.closePath();
  const wingThick = Math.max(0.14, (rootLE - rootTE) * 0.1);
  const wing = new THREE.ExtrudeGeometry(wingShape, { depth: wingThick, bevelEnabled: false });
  wing.rotateX(-Math.PI / 2); // planta al plano XZ, espesor a +Y
  geos.push(wing);

  // 2: estabilizador horizontal (misma idea, en la cola)
  const hRootLE = -0.36 * L;
  const hRootTE = -0.47 * L;
  const hTipLE = -0.4 * L;
  const hTipTE = -0.47 * L;
  const hHalf = span * 0.17;
  const hShape = new THREE.Shape();
  hShape.moveTo(hRootLE, R * 0.4);
  hShape.lineTo(hTipLE, hHalf);
  hShape.lineTo(hTipTE, hHalf);
  hShape.lineTo(hRootTE, R * 0.4);
  hShape.closePath();
  const hStab = new THREE.ExtrudeGeometry(hShape, { depth: wingThick * 0.8, bevelEnabled: false });
  hStab.rotateX(-Math.PI / 2);
  geos.push(hStab);

  // 3: deriva vertical (forma lateral extruida en Z, centrada). Las UV de
  // las tapas se normalizan al bbox para que la textura de cola cubra la
  // deriva completa.
  const finBaseY = p.centerHeight + R * 0.35;
  const finTopY = p.tailHeight;
  const finShape = new THREE.Shape();
  finShape.moveTo(-0.3 * L, finBaseY);
  finShape.lineTo(-0.4 * L, finTopY);
  finShape.lineTo(-0.47 * L, finTopY);
  finShape.lineTo(-0.485 * L, finBaseY);
  finShape.closePath();
  const finThick = Math.max(0.12, R * 0.16);
  const fin = new THREE.ExtrudeGeometry(finShape, { depth: finThick, bevelEnabled: false });
  fin.translate(0, 0, -finThick / 2);
  normalizeUVs(fin);
  geos.push(fin);

  // 4: motor (cilindro a lo largo de X + disco de admision oscuro)
  const engR = p.propellers ? R * 0.34 : R * 0.42;
  const engLen = p.propellers ? 0.1 * L : 0.11 * L;
  const eng = new THREE.CylinderGeometry(engR, engR * 0.92, engLen, 12);
  eng.rotateZ(Math.PI / 2);
  geos.push(eng);
  const intake = new THREE.CircleGeometry(engR * 0.82, 12);
  intake.rotateY(Math.PI / 2);
  intake.translate(engLen / 2 + 0.01, 0, 0);
  geos.push(intake);

  // 5: disco de helice (solo turbohelices)
  const prop = new THREE.CircleGeometry(Math.min(2.1, span * 0.075), 20);
  prop.rotateY(Math.PI / 2);
  geos.push(prop);

  // 6: winglet (cajita en la punta del ala)
  const wl = new THREE.BoxGeometry(0.05 * L, Math.max(0.7, R * 0.55), 0.09);
  geos.push(wl);

  // 7: banda lateral (plano con la textura de fuselaje)
  const band = new THREE.PlaneGeometry(0.68 * L, R * 1.12);
  geos.push(band);

  // 8: tren de aterrizaje simple (pata + ruedas) para que no flote
  const leg = new THREE.BoxGeometry(0.16, p.bellyClearance, 0.16);
  leg.translate(0, p.bellyClearance / 2, 0);
  geos.push(leg);
  const wheel = new THREE.CylinderGeometry(0.32, 0.32, 0.2, 8);
  wheel.rotateX(Math.PI / 2);
  wheel.translate(0, 0.32, 0);
  geos.push(wheel);

  geometryCache.set(key, geos);
  return geos;
}

function normalizeUVs(geo: THREE.BufferGeometry): void {
  const pos = geo.getAttribute("position");
  const uv = geo.getAttribute("uv");
  if (!pos || !uv) return;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const dx = Math.max(0.001, maxX - minX);
  const dy = Math.max(0.001, maxY - minY);
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) - minX) / dx, (pos.getY(i) - minY) / dy);
  }
  uv.needsUpdate = true;
}

// Indices del array de geometrias de buildGeometries (orden de push).
const GEO = {
  fuselage: 0,
  wing: 1,
  hstab: 2,
  fin: 3,
  engine: 4,
  intake: 5,
  prop: 6,
  winglet: 7,
  band: 8,
  leg: 9,
  wheel: 10,
} as const;

export interface BuiltAircraft {
  group: THREE.Group;
  props: THREE.Object3D[];
}

// Arma el grupo 3D de un avion. Los motores traseros van a los lados del
// fuselaje en la cola; los alares, bajo las alas. En turbohelice, los
// discos de helice quedan en userData para girarlos por frame.
export function buildAircraft(p: ModelParams, mats: LiveryMaterials): BuiltAircraft {
  const geos = buildGeometries(p);
  const g = new THREE.Group();
  const props: THREE.Object3D[] = [];
  const L = p.length;
  const R = p.fuselageRadius;
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    g.add(m);
    return m;
  };

  add(geos[GEO.fuselage], mats.fuselage); // fuselaje

  // Alas con diedro leve; la semiala +Z se espeja para -Z
  const wingY = p.highWing ? p.centerHeight + R * 0.72 : p.centerHeight - R * 0.5;
  for (const side of [1, -1]) {
    const w = add(geos[GEO.wing], wingMat, 0, wingY, 0);
    w.scale.z = side;
    w.rotation.x = side * 0.07; // diedro ~4 grados
  }
  // Estabilizador horizontal: en cola en T va sobre la deriva
  const hY = p.tTail ? p.tailHeight - 0.15 : p.centerHeight + R * 0.28;
  for (const side of [1, -1]) {
    const h = add(geos[GEO.hstab], wingMat, 0, hY, 0);
    h.scale.z = side;
  }

  // Deriva vertical: tapas con textura de cola, paredes con color
  const fin = new THREE.Mesh(geos[GEO.fin], [mats.tail, mats.fuselage]);
  fin.castShadow = true;
  g.add(fin);

  // Winglets en las puntas
  for (const side of [1, -1]) {
    add(geos[GEO.winglet], mats.winglet, -0.035 * L, wingY + Math.max(0.3, R * 0.22), side * (p.span / 2 - 0.1));
  }

  // Motores
  const engY = p.enginePosition === "rear" ? p.centerHeight + R * 0.3 : wingY - R * 0.42;
  const engX = p.enginePosition === "rear" ? -0.37 * L : 0.05 * L;
  const engZs =
    p.engineCount === 4
      ? [0.17, 0.36].map((f) => f * p.span)
      : [0.19 * p.span];
  for (const side of [1, -1]) {
    for (const zAbs of engZs) {
      const z = p.enginePosition === "rear" ? side * (R + R * 0.34) : side * zAbs;
      add(geos[GEO.engine], mats.engine, engX, engY, z);
      add(geos[GEO.intake], darkMat, engX, engY, z);
    }
  }

  // Turbohelice: discos al frente de cada motor alar
  if (p.propellers) {
    for (const side of [1, -1]) {
      const disc = new THREE.Mesh(geos[GEO.prop], propMat);
      disc.position.set(0.1 * L + 0.06 * L, wingY - R * 0.1, side * 0.19 * p.span);
      g.add(disc);
      props.push(disc);
    }
  }

  // Bandas laterales con la textura (la de -Z espejada para que los
  // titulos se lean bien de los dos lados)
  for (const side of [1, -1]) {
    const band = new THREE.Mesh(geos[GEO.band], side > 0 ? mats.decal : mats.decalFlip);
    band.position.set(0.01 * L, p.centerHeight + R * 0.08, side * (R + 0.04));
    if (side < 0) band.rotation.y = Math.PI;
    g.add(band);
  }

  // Tren: morro + dos principales (solo visual, apoya el modelo)
  add(geos[GEO.leg], gearMat, 0.34 * L, 0, 0);
  add(geos[GEO.wheel], gearMat, 0.34 * L, 0, 0);
  for (const side of [1, -1]) {
    add(geos[GEO.leg], gearMat, -0.02 * L, 0, side * R * 0.7);
    add(geos[GEO.wheel], gearMat, -0.02 * L, 0, side * R * 0.7);
  }

  return { group: g, props };
}

// Libera caches de geometria/materiales/texturas (cambio de escena o
// desmontaje del renderer).
export function disposeAircraftCaches(): void {
  for (const geos of geometryCache.values()) for (const geo of geos) geo.dispose();
  geometryCache.clear();
  for (const mats of materialCache.values()) {
    mats.fuselage.dispose();
    mats.decal.dispose();
    (mats.decalFlip as THREE.MeshStandardMaterial).map?.dispose();
    mats.decalFlip.dispose();
    mats.tail.dispose();
    mats.engine.dispose();
    mats.winglet.dispose();
  }
  materialCache.clear();
  textureCache.disposeAll();
}
