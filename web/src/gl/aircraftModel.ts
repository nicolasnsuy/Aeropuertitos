// Modelos 3D procedurales por tipo (Fase 5; fidelidad por familia en
// la Fase 8.1): cada avion se construye en codigo con three.js a partir
// de ModelParams (largo, envergadura, radio, motores, familia, PERFIL
// de forma). Sin descargas: fuselaje por torno (lathe) con morro y cono
// de cola, alas extruidas con flecha y diedro, estabilizadores, deriva
// vertical con la textura de cola de la livery, motores como cilindros
// (alares o traseros), discos de helice en turbohelices y bandas
// laterales con la textura de fuselaje (ventanillas, titulos,
// matricula). Las geometrias se comparten por tipo+LOD y los materiales
// por livery+LOD.
//
// Fase 8.1: dos niveles de detalle (ver lod.ts). SIMPLE es la geometria
// generica de la Fase 5. FULL usa el perfil de la familia: morro con su
// largo/caida y seccion ovalada, planta alar con flecha y afinamiento
// propios, deriva con aleta dorsal donde corresponde, gondolas de motor
// con el radio real del tipo, winglets por estilo (blended, sharklet,
// split-scimitar del MAX, raked tip de 787/77W, fence de A320ceo) y
// joroba de piso superior en el 747. Ademas cada modelo lleva LUCES:
// navegacion roja/verde en las puntas, blanca de cola, balizas rojas
// arriba y abajo y strobes blancos de doble destello (sprites
// aditivos; los patrones temporales viven en lights.ts).
//
// Ejes del modelo: +X = morro, +Y = arriba, Z = lateral (+Z = estribor).
// El origen esta en el suelo, bajo el centro del fuselaje.
import * as THREE from "three";
import type { Livery } from "../liveries";
import { geometryKey, surfaceFinish, type ModelParams } from "./modelParams";
import { LiveryTextureCache } from "./liveryTexture";
import type { Lod } from "./lod";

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
  color: "#dde1e4", roughness: 0.55, metalness: 0.15, side: THREE.DoubleSide,
  envMapIntensity: 0.4,
});
const propMat = new THREE.MeshStandardMaterial({
  color: "#1a2129", roughness: 0.4, metalness: 0.2,
  transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false,
});
const gearMat = new THREE.MeshStandardMaterial({ color: "#2c333a", roughness: 0.8 });

// Materiales por livery (compartidos por todos los aviones de esa
// pintura). La textura lateral se genera una vez por livery+LOD+perfil.
export function liveryMaterials(
  livery: Livery,
  reg: string | null,
  params: ModelParams,
  lod: Lod
): LiveryMaterials {
  const tex = textureCache.get(livery, {
    reg,
    cargo: params.cargo,
    lengthM: params.length,
    lod,
    deckRows: params.profile.deckRows,
    cockpit: params.profile.cockpit,
    windowPitchM: params.profile.windowPitchM,
    doorFracs: params.profile.doorFracs,
  });
  const key = `${livery.id}|${params.cargo ? "cargo" : "pax"}|${tex.side.uuid}`;
  const hit = materialCache.get(key);
  if (hit) return hit;
  const spec = livery.spec;
  const finish = surfaceFinish(spec.fuselageTop);
  const decal = new THREE.MeshStandardMaterial({
    map: tex.side, transparent: false, alphaTest: 0.08,
    roughness: 0.42, metalness: 0.12, envMapIntensity: 0.45,
  });
  const sideFlip = tex.side.clone();
  sideFlip.wrapS = THREE.RepeatWrapping;
  sideFlip.repeat.x = -1;
  sideFlip.needsUpdate = true;
  const decalFlip = new THREE.MeshStandardMaterial({
    map: sideFlip, transparent: false, alphaTest: 0.08,
    roughness: 0.42, metalness: 0.12, envMapIntensity: 0.45,
  });
  const mats: LiveryMaterials = {
    fuselage: new THREE.MeshStandardMaterial({
      color: spec.fuselageTop,
      roughness: finish.roughness, metalness: finish.metalness,
      envMapIntensity: 0.5,
    }),
    decal,
    decalFlip,
    tail: new THREE.MeshStandardMaterial({
      map: tex.tail, roughness: 0.45, metalness: 0.1, envMapIntensity: 0.4,
    }),
    engine: new THREE.MeshStandardMaterial({
      color: spec.engine, roughness: 0.4, metalness: 0.35, envMapIntensity: 0.5,
    }),
    winglet: new THREE.MeshStandardMaterial({
      color: spec.winglet, roughness: 0.5, metalness: 0.08, envMapIntensity: 0.35,
    }),
  };
  materialCache.set(key, mats);
  return mats;
}

// Perfil del fuselaje SIMPLE (Fase 5): radio en funcion de t (0 = cola,
// 1 = morro).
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

// Geometrias SIMPLES (Fase 5, sin cambios): la forma generica que se ve
// de lejos o con el escalon Baja.
function buildSimpleGeometries(p: ModelParams): THREE.BufferGeometry[] {
  const key = geometryKey(p, "simple");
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

// Perfil del fuselaje FULL (Fase 8.1): la seccion constante llega hasta
// donde el perfil dice que empieza el morro, y la nariz cae con la forma
// de la familia (737 en punta y caida, A320 redonda y corta, 787 llena).
function fullFuselageProfile(p: ModelParams): THREE.Vector2[] {
  const R = p.fuselageRadius;
  const L = p.length;
  const prof = p.profile;
  const noseStart = 1 - prof.noseLenFrac;
  const stations: [number, number][] = [
    [0.0, 0.16], [0.05, 0.42], [0.12, 0.68], [0.22, 0.86], [0.34, 0.97],
    [0.5, 1.0], [0.68, 1.0],
  ];
  stations.push([Math.max(0.7, noseStart - 0.06), 0.99]);
  stations.push([noseStart, 0.97]);
  stations.push([noseStart + prof.noseLenFrac * 0.45, prof.pointed ? 0.76 : 0.85]);
  stations.push([noseStart + prof.noseLenFrac * 0.78, prof.pointed ? 0.48 : 0.6]);
  stations.push([noseStart + prof.noseLenFrac * 0.93, prof.pointed ? 0.24 : 0.34]);
  stations.push([1.0, 0.05]);
  stations.sort((a, b) => a[0] - b[0]);
  return stations.map(([t, r]) => new THREE.Vector2(Math.max(0.02, r * R), (t - 0.5) * L));
}

// Geometrias FULL (Fase 8.1): mismas ranuras 0..10 que SIMPLE mas
// 11 (winglet inferior: scimitar/fence), 12 (punta raked) y 13 (joroba
// 747, esfera unidad que se escala al armar).
function buildFullGeometries(p: ModelParams): THREE.BufferGeometry[] {
  const key = geometryKey(p, "full");
  const hit = geometryCache.get(key);
  if (hit) return hit;

  const L = p.length;
  const R = p.fuselageRadius;
  const span = p.span;
  const prof = p.profile;
  const geos: THREE.BufferGeometry[] = [];
  const halfSpan = span / 2;

  // 0: fuselaje con morro del perfil: torno de mas segmentos, seccion
  // ovalada si el perfil lo pide y caida de nariz aplicada a los
  // vertices delanteros (la punta baja respecto del eje).
  const fus = new THREE.LatheGeometry(fullFuselageProfile(p), 28);
  fus.rotateZ(-Math.PI / 2);
  if (prof.oval !== 1) fus.scale(1, prof.oval, 1);
  if (prof.noseDroop > 0) {
    const noseStartX = (0.94 - prof.noseLenFrac - 0.5) * L;
    const pos = fus.getAttribute("position");
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      if (x > noseStartX) {
        const f = (x - noseStartX) / Math.max(0.001, L / 2 - noseStartX);
        pos.setY(i, pos.getY(i) - prof.noseDroop * R * f * f);
      }
    }
    pos.needsUpdate = true;
    fus.computeVertexNormals();
  }
  fus.translate(0, p.centerHeight, 0);
  geos.push(fus);

  // 1: ala con la planta del perfil (cuerda raiz, posicion, flecha del
  // borde de ataque y afinamiento propios de la familia)
  const rootChord = prof.wingRootChordFrac * L;
  const rootLE = prof.wingPosFrac * L;
  const rootTE = rootLE - rootChord;
  const tipChord = rootChord * prof.wingTaper;
  const tipLE = rootLE - Math.tan((prof.wingLeSweepDeg * Math.PI) / 180) * (halfSpan - R * 0.55);
  const tipTE = tipLE - tipChord;
  const wingShape = new THREE.Shape();
  wingShape.moveTo(rootLE, R * 0.55);
  wingShape.lineTo(tipLE, halfSpan);
  wingShape.lineTo(tipTE, halfSpan);
  wingShape.lineTo(rootTE, R * 0.55);
  wingShape.closePath();
  const wingThick = Math.max(0.13, rootChord * 0.09);
  const wing = new THREE.ExtrudeGeometry(wingShape, { depth: wingThick, bevelEnabled: false });
  wing.rotateX(-Math.PI / 2);
  geos.push(wing);

  // 2: estabilizador horizontal con su flecha y tamano del perfil
  const hHalf = (span * prof.hstabSpanFrac) / 2;
  const hRootChord = 0.115 * L;
  const hRootLE = -0.355 * L;
  const hTipChord = hRootChord * 0.45;
  const hTipLE = hRootLE - Math.tan((prof.hstabSweepDeg * Math.PI) / 180) * (hHalf - R * 0.4);
  const hShape = new THREE.Shape();
  hShape.moveTo(hRootLE, R * 0.4);
  hShape.lineTo(hTipLE, hHalf);
  hShape.lineTo(hTipLE - hTipChord, hHalf);
  hShape.lineTo(hRootLE - hRootChord, R * 0.4);
  hShape.closePath();
  const hStab = new THREE.ExtrudeGeometry(hShape, { depth: wingThick * 0.8, bevelEnabled: false });
  hStab.rotateX(-Math.PI / 2);
  geos.push(hStab);

  // 3: deriva con flecha del perfil y aleta dorsal si corresponde
  const finBaseY = p.centerHeight + R * 0.35;
  const finTopY = p.tailHeight;
  const finH = Math.max(1, finTopY - finBaseY);
  const frontBaseX = -0.3 * L;
  const rearBaseX = -0.49 * L;
  const topFrontX = frontBaseX - Math.tan((prof.finSweepDeg * Math.PI) / 180) * finH * 0.82;
  const finShape = new THREE.Shape();
  finShape.moveTo(rearBaseX, finBaseY);
  finShape.lineTo(-0.465 * L, finTopY);
  finShape.lineTo(topFrontX, finTopY);
  if (prof.dorsal) {
    // La aleta dorsal estira el borde de ataque hasta abajo y adelante.
    finShape.lineTo(-0.2 * L, finBaseY + finH * 0.16);
  }
  finShape.lineTo(frontBaseX, finBaseY);
  finShape.closePath();
  const finThick = Math.max(0.12, R * 0.15);
  const fin = new THREE.ExtrudeGeometry(finShape, { depth: finThick, bevelEnabled: false });
  fin.translate(0, 0, -finThick / 2);
  normalizeUVs(fin);
  geos.push(fin);

  // 4: motor con el radio de gondola real del tipo (GE90 enorme, CFM
  // chico) y largo en proporcion
  const engR = p.engineRadius;
  const engLen = p.propellers ? 0.1 * L : engR * 2 * (p.enginePosition === "rear" ? 2.1 : 1.85);
  const eng = new THREE.CylinderGeometry(engR, engR * 0.93, engLen, 18);
  eng.rotateZ(Math.PI / 2);
  geos.push(eng);
  const intake = new THREE.CircleGeometry(engR * 0.84, 18);
  intake.rotateY(Math.PI / 2);
  intake.translate(engLen / 2 + 0.01, 0, 0);
  geos.push(intake);

  // 5: disco de helice (ATR: 3,93 m de diametro real)
  const prop = new THREE.CircleGeometry(Math.min(2.0, span * 0.075), 24);
  prop.rotateY(Math.PI / 2);
  geos.push(prop);

  // 6: winglet superior (blended/sharklet/fence/scimitar): la altura la
  // decide el estilo al armar via escala; la geometria es unitaria en Y.
  const wlUp = new THREE.BoxGeometry(0.042 * L, 1, 0.08);
  wlUp.translate(0, 0.5, 0);
  geos.push(wlUp);

  // 7: banda lateral (misma que SIMPLE)
  const band = new THREE.PlaneGeometry(0.68 * L, R * 1.12);
  geos.push(band);

  // 8 y 9: tren (idem SIMPLE)
  const leg = new THREE.BoxGeometry(0.16, p.bellyClearance, 0.16);
  leg.translate(0, p.bellyClearance / 2, 0);
  geos.push(leg);
  const wheel = new THREE.CylinderGeometry(0.32, 0.32, 0.2, 10);
  wheel.rotateX(Math.PI / 2);
  wheel.translate(0, 0.32, 0);
  geos.push(wheel);

  // 10: winglet inferior (split-scimitar del MAX, fence del A320ceo)
  const wlDown = new THREE.BoxGeometry(0.038 * L, 1, 0.07);
  wlDown.translate(0, -0.5, 0);
  geos.push(wlDown);

  // 11: punta raked (787/77W/747-8): extension fina y barrida que
  // reemplaza al winglet vertical; se rota al armar.
  const raked = new THREE.BoxGeometry(0.17 * L, wingThick * 0.9, span * 0.055);
  geos.push(raked);

  // 12: joroba del piso superior (747): esfera unidad, se escala al armar
  const hump = new THREE.SphereGeometry(1, 20, 12);
  geos.push(hump);

  geometryCache.set(key, geos);
  return geos;
}

function buildGeometries(p: ModelParams, lod: Lod): THREE.BufferGeometry[] {
  return lod === "full" ? buildFullGeometries(p) : buildSimpleGeometries(p);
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

// Indices de las geometrias SIMPLES (orden de push de la Fase 5).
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

// Indices de las geometrias FULL (Fase 8.1).
const FGEO = {
  fuselage: 0,
  wing: 1,
  hstab: 2,
  fin: 3,
  engine: 4,
  intake: 5,
  prop: 6,
  wingletUp: 7,
  band: 8,
  leg: 9,
  wheel: 10,
  wingletDown: 11,
  raked: 12,
  hump: 13,
} as const;

// ---------- luces del avion (Fase 8.1) ----------

export interface AircraftLights {
  group: THREE.Group;
  navMats: THREE.SpriteMaterial[];
  beaconMat: THREE.SpriteMaterial;
  strobeMat: THREE.SpriteMaterial;
}

let glowTexture: THREE.Texture | null = null;
function getGlowTexture(): THREE.Texture {
  if (glowTexture) return glowTexture;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, "rgba(255,255,255,1)");
  g.addColorStop(0.35, "rgba(255,255,255,0.55)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  glowTexture = new THREE.CanvasTexture(c);
  return glowTexture;
}

function makeSprite(color: string, scale: number): { sprite: THREE.Sprite; mat: THREE.SpriteMaterial } {
  const mat = new THREE.SpriteMaterial({
    map: getGlowTexture(),
    color,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(scale, scale, 1);
  return { sprite, mat };
}

// Luces en las posiciones reales: navegacion en las puntas de ala
// (babor -Z rojo, estribor +Z verde), blanca en el cono de cola,
// balizas rojas arriba y abajo del fuselaje, strobes en las puntas.
function buildLights(p: ModelParams, wingY: number): AircraftLights {
  const group = new THREE.Group();
  const L = p.length;
  const R = p.fuselageRadius;
  const halfSpan = p.span / 2;
  const navMats: THREE.SpriteMaterial[] = [];
  const addLight = (
    color: string,
    scale: number,
    x: number,
    y: number,
    z: number,
    shared?: THREE.SpriteMaterial
  ): THREE.SpriteMaterial => {
    const { sprite, mat } = shared
      ? { sprite: new THREE.Sprite(shared), mat: shared }
      : makeSprite(color, scale);
    sprite.scale.set(scale, scale, 1);
    sprite.position.set(x, y, z);
    group.add(sprite);
    return mat;
  };
  // Navegacion: cada punta con su material (color distinto)
  navMats.push(addLight("#ff2a22", 1.7, -0.05 * L, wingY + 0.1, -halfSpan));
  navMats.push(addLight("#2aff5a", 1.7, -0.05 * L, wingY + 0.1, halfSpan));
  navMats.push(addLight("#ffffff", 1.4, -0.5 * L, p.centerHeight + R * 0.25, 0));
  // Balizas: un solo material para las dos (misma fase)
  const beaconTop = makeSprite("#ff2213", 2.1);
  beaconTop.sprite.position.set(0.03 * L, p.centerHeight + R + 0.2, 0);
  group.add(beaconTop.sprite);
  const beaconBot = new THREE.Sprite(beaconTop.mat);
  beaconBot.scale.set(1.9, 1.9, 1);
  beaconBot.position.set(-0.03 * L, p.centerHeight - R - 0.15, 0);
  group.add(beaconBot);
  // Strobes: un material para ambas puntas (destellan juntas)
  const strobeL = makeSprite("#ffffff", 2.8);
  strobeL.sprite.position.set(-0.08 * L, wingY + 0.1, -halfSpan);
  group.add(strobeL.sprite);
  const strobeR = new THREE.Sprite(strobeL.mat);
  strobeR.scale.set(2.8, 2.8, 1);
  strobeR.position.set(-0.08 * L, wingY + 0.1, halfSpan);
  group.add(strobeR);
  return { group, navMats, beaconMat: beaconTop.mat, strobeMat: strobeL.mat };
}

export interface BuiltAircraft {
  group: THREE.Group;
  props: THREE.Object3D[];
  lights: AircraftLights;
}

// Arma el grupo 3D de un avion. Los motores traseros van a los lados del
// fuselaje en la cola; los alares, bajo las alas. En turbohelice, los
// discos de helice quedan en userData para girarlos por frame.
export function buildAircraft(p: ModelParams, mats: LiveryMaterials, lod: Lod = "simple"): BuiltAircraft {
  const geos = buildGeometries(p, lod);
  const full = lod === "full";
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

  // Joroba del piso superior (solo FULL, 747)
  if (full && p.profile.upperDeckHump) {
    const hump = add(geos[FGEO.hump], mats.fuselage, 0.31 * L, p.centerHeight + R * 0.52, 0);
    hump.scale.set(0.17 * L, R * 0.52, R * 0.8);
  }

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

  // Winglets: en SIMPLE, la cajita generica de la Fase 5; en FULL, el
  // estilo del tipo (modelParams.winglet).
  if (!full) {
    for (const side of [1, -1]) {
      add(geos[GEO.winglet], mats.winglet, -0.035 * L, wingY + Math.max(0.3, R * 0.22), side * (p.span / 2 - 0.1));
    }
  } else {
    const tipZ = p.span / 2 - 0.05;
    const tipX = -0.045 * L;
    for (const side of [1, -1]) {
      if (p.winglet === "blended" || p.winglet === "sharklet" || p.winglet === "scimitar" || p.winglet === "fence") {
        const h = (p.winglet === "sharklet" ? R * 0.85 : p.winglet === "fence" ? R * 0.42 : R * 0.62);
        const up = add(geos[FGEO.wingletUp], mats.winglet, tipX, wingY, side * tipZ);
        up.scale.y = h;
        up.rotation.x = side * -0.1;
      }
      if (p.winglet === "scimitar" || p.winglet === "fence") {
        const down = add(geos[FGEO.wingletDown], mats.winglet, tipX, wingY, side * tipZ);
        down.scale.y = p.winglet === "scimitar" ? R * 0.5 : R * 0.34;
        down.rotation.z = p.winglet === "scimitar" ? 0.35 : 0;
      }
      if (p.winglet === "raked") {
        const tip = add(geos[FGEO.raked], wingMat, -0.1 * L, wingY, side * (p.span / 2 + p.span * 0.02));
        tip.rotation.y = side * -0.5;
      }
    }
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
      const z = p.enginePosition === "rear" ? side * (R + (full ? p.engineRadius : R * 0.34)) : side * zAbs;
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

  // Luces (Fase 8.1): el renderer ajusta las opacidades por frame.
  const lights = buildLights(p, wingY);
  g.add(lights.group);

  return { group: g, props, lights };
}

// Libera los materiales de luces de UN avion (son por avion, no
// compartidos: si no se liberan al quitar el nodo o al cambiar su LOD,
// cada rebuild fugaría tres SpriteMaterial). La textura glow si es
// compartida y no se toca aca.
export function disposeAircraftLights(lights: AircraftLights): void {
  for (const m of lights.navMats) m.dispose();
  lights.beaconMat.dispose();
  lights.strobeMat.dispose();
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
  if (glowTexture) {
    glowTexture.dispose();
    glowTexture = null;
  }
}
