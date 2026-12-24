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
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { NO_OUTLINE_LAYER, surface } from "./ink";
import { INK } from "../mode";
import type { Livery } from "../liveries";
import { GEOMETRY_SEGMENTS, geometryKey, surfaceFinish, type ModelParams } from "./modelParams";
import {
  HSTAB_DIHEDRAL_DEG,
  WING_DIHEDRAL_DEG,
  gearConfigFor,
} from "./modelDetails";
import { LiveryTextureCache } from "./liveryTexture";
import type { Lod } from "./lod";
import { NIGHT_VIS } from "./lights";

export const textureCache = new LiveryTextureCache();

// Fase 12.2: el renderer aplica el presupuesto de texturas del
// escalon vigente (textureCacheMB) sobre la cache compartida.
export function setLiveryTextureBudgetMB(mb: number): void {
  textureCache.setBudgetMB(mb);
}

interface LiveryMaterials {
  // Fase 28: colores llanos para la malla lejana (cola y costado, que
  // en los materiales van como textura).
  farTail: string;
  farSide: string;
  fuselage: THREE.Material;
  decal: THREE.Material;
  decalFlip: THREE.Material;
  tail: THREE.Material;
  engine: THREE.Material;
  winglet: THREE.Material;
}

const MAX_MATERIAL_CACHE = 128;
const materialCache = new Map<string, LiveryMaterials>();
const geometryCache = new Map<string, THREE.BufferGeometry[]>();

function disposeLiveryMaterials(mats: LiveryMaterials): void {
  mats.fuselage.dispose();
  mats.decal.dispose();
  const flip = mats.decalFlip as THREE.MeshStandardMaterial;
  flip.map?.dispose();
  flip.emissiveMap?.dispose();
  mats.decalFlip.dispose();
  mats.tail.dispose();
  mats.engine.dispose();
  mats.winglet.dispose();
}

const darkMat = surface({ color: "#141c24", roughness: 0.6, metalness: 0.1 });
const wingMat = surface({
  color: "#dde1e4", roughness: 0.55, metalness: 0.15, side: THREE.DoubleSide,
  envMapIntensity: 0.4,
});
const propMat = surface({
  color: "#1a2129", roughness: 0.4, metalness: 0.2,
  transparent: true, opacity: 0.4, side: THREE.DoubleSide, depthWrite: false,
});
const gearMat = surface({ color: "#2c333a", roughness: 0.8 });
// Fase 10: patas del tren (acero claro) y cono del fan (spinner).
const gearStrutMat = surface({
  color: "#c9ced4", roughness: 0.45, metalness: 0.55,
});
const spinnerMat = surface({
  color: "#9aa2a9", roughness: 0.35, metalness: 0.6, envMapIntensity: 0.6,
});

// ---- texturas de detalle FULL (Fase 10), perezosas y compartidas ----
// Disco del fan dentro de la admision: aspas radiales oscuras sobre
// casi negro, con el buje claro en el centro. Una sola textura para
// todos los motores de todos los aviones.
let fanTexture: THREE.Texture | null = null;
let fanMat: THREE.Material | null = null;
function getFanMat(): THREE.Material {
  if (fanMat) return fanMat;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#0a0d10";
  ctx.fillRect(0, 0, 256, 256);
  ctx.save();
  ctx.translate(128, 128);
  for (let i = 0; i < 18; i++) {
    ctx.rotate((Math.PI * 2) / 18);
    const g = ctx.createLinearGradient(0, -20, 0, -118);
    g.addColorStop(0, "#454e57");
    g.addColorStop(1, "#171c21");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(0, -72, 13, 52, 0.35, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  ctx.strokeStyle = "#59626b";
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.arc(128, 128, 122, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#788089";
  ctx.beginPath();
  ctx.arc(128, 128, 21, 0, Math.PI * 2);
  ctx.fill();
  fanTexture = new THREE.CanvasTexture(c);
  fanTexture.colorSpace = THREE.SRGBColorSpace;
  fanMat = surface({
    map: fanTexture, roughness: 0.5, metalness: 0.5,
  });
  return fanMat;
}

// Disco de helice girando (Fase 10): velo translucido con dos manchas
// de pala borrosas; y palas quietas en cruz para el avion frio en
// puerta (puntas pintadas claras, como las reales).
let propDiscMat: THREE.Material | null = null;
let propBladesMat: THREE.Material | null = null;
function makePropTextures(): void {
  const disc = document.createElement("canvas");
  disc.width = 256;
  disc.height = 256;
  const dctx = disc.getContext("2d")!;
  const g = dctx.createRadialGradient(128, 128, 8, 128, 128, 128);
  g.addColorStop(0, "rgba(22,27,32,0.52)");
  g.addColorStop(0.78, "rgba(22,27,32,0.4)");
  g.addColorStop(1, "rgba(22,27,32,0.04)");
  dctx.fillStyle = g;
  dctx.beginPath();
  dctx.arc(128, 128, 128, 0, Math.PI * 2);
  dctx.fill();
  dctx.save();
  dctx.translate(128, 128);
  for (const a of [0.4, 0.4 + Math.PI]) {
    dctx.save();
    dctx.rotate(a);
    dctx.fillStyle = "rgba(10,12,15,0.28)";
    dctx.beginPath();
    dctx.ellipse(0, -66, 15, 58, 0, 0, Math.PI * 2);
    dctx.fill();
    dctx.restore();
  }
  dctx.restore();
  dctx.strokeStyle = "rgba(205,212,218,0.20)";
  dctx.lineWidth = 4;
  dctx.beginPath();
  dctx.arc(128, 128, 124, 0, Math.PI * 2);
  dctx.stroke();
  const discTex = new THREE.CanvasTexture(disc);
  discTex.colorSpace = THREE.SRGBColorSpace;
  propDiscMat = surface({
    map: discTex, transparent: true, opacity: 1, depthWrite: false,
    side: THREE.DoubleSide, roughness: 0.5, metalness: 0.1,
  });

  const blades = document.createElement("canvas");
  blades.width = 256;
  blades.height = 256;
  const bctx = blades.getContext("2d")!;
  bctx.save();
  bctx.translate(128, 128);
  for (const a of [0, Math.PI]) {
    bctx.save();
    bctx.rotate(a);
    bctx.fillStyle = "#14181d";
    bctx.beginPath();
    bctx.ellipse(0, -68, 10, 56, 0, 0, Math.PI * 2);
    bctx.fill();
    bctx.fillStyle = "#d7b13b"; // punta pintada (amarilla, tipica)
    bctx.beginPath();
    bctx.ellipse(0, -116, 9.4, 10, 0, 0, Math.PI * 2);
    bctx.fill();
    bctx.restore();
  }
  bctx.restore();
  bctx.fillStyle = "#22262c";
  bctx.beginPath();
  bctx.arc(128, 128, 17, 0, Math.PI * 2);
  bctx.fill();
  bctx.strokeStyle = "#454e57";
  bctx.lineWidth = 3;
  bctx.stroke();
  const bladesTex = new THREE.CanvasTexture(blades);
  bladesTex.colorSpace = THREE.SRGBColorSpace;
  propBladesMat = surface({
    map: bladesTex, transparent: true, alphaTest: 0.03, depthWrite: false,
    side: THREE.DoubleSide, roughness: 0.6, metalness: 0.1,
  });
}
function getPropDiscMat(): THREE.Material {
  if (!propDiscMat || !propBladesMat) makePropTextures();
  return propDiscMat!;
}
function getPropBladesMat(): THREE.Material {
  if (!propDiscMat || !propBladesMat) makePropTextures();
  return propBladesMat!;
}

// Intensidad del emisivo de ventanillas encendidas (Fase 10) cuando
// la app esta de noche. De dia vale 0: la textura diurna no cambia.
export const NIGHT_EMISSIVE_INTENSITY = 1.15;

let nightWindowsOn = false;

// Tinta: de noche el avion esta bajo los reflectores de plataforma; su
// color se levanta sobre la luz de la escena.
const INK_NIGHT_LIFT = 1.9;
function liftForNight(m: THREE.Material): void {
  if (!INK) return;
  const sm = m as THREE.MeshStandardMaterial;
  const base = (sm.userData.baseColor ??= sm.color.clone()) as THREE.Color;
  sm.color.copy(base).multiplyScalar(nightWindowsOn ? INK_NIGHT_LIFT : 1);
}

// El renderer avisa el cambio dia/noche: ajusta la intensidad del
// emisivo de TODOS los materiales de banda ya creados (los nuevos
// nacen con el valor vigente). Sin mapa emisivo (SIMPLE, cargueros)
// no hay nada que ajustar.
export function setNightWindows(on: boolean): void {
  nightWindowsOn = on;
  for (const m of [wingMat, gearStrutMat, spinnerMat]) liftForNight(m);
  for (const mats of materialCache.values()) {
    for (const m of [mats.decal, mats.decalFlip]) {
      const sm = m as THREE.MeshStandardMaterial;
      if (sm.emissiveMap) sm.emissiveIntensity = on ? NIGHT_EMISSIVE_INTENSITY : 0;
    }
    // Fase 12.1 (R2): realce nocturno de fuselaje. El entorno de la
    // escena baja a 0,5 de noche y los aviones quedaban apagados
    // contra el suelo iluminado por los floodlights; este realce es
    // solo de los materiales de avion (la escena no se aclara).
    for (const m of [mats.fuselage, mats.decal, mats.decalFlip, mats.tail, mats.engine, mats.winglet]) {
      const sm = m as THREE.MeshStandardMaterial;
      const base = typeof sm.userData.baseEnv === "number" ? sm.userData.baseEnv : sm.envMapIntensity;
      sm.envMapIntensity = base + (on ? NIGHT_VIS.fuselageEnvLift : 0);
      liftForNight(m);
    }
  }
}

// Materiales por livery (compartidos por todos los aviones de esa
// pintura). La textura lateral se genera una vez por livery+LOD+perfil.
// Fase 10: en FULL el material lleva ademas el mapa emisivo nocturno
// (ventanillas encendidas, patron por matricula): la clave de cache
// suma la semilla para que dos aviones de la misma aerolinea con
// distinta matricula no compartan patron.
export function liveryMaterials(
  livery: Livery,
  reg: string | null,
  params: ModelParams,
  lod: Lod,
  // Fase 12.2: lado maximo de la textura lateral segun el escalon
  // (Media genera la FULL a 1024). Sin parametro, el maximo de siempre.
  sideCap?: number
): LiveryMaterials {
  const texOpts = {
    reg,
    cargo: params.cargo,
    lengthM: params.length,
    lod,
    sideCap,
    deckRows: params.profile.deckRows,
    cockpit: params.profile.cockpit,
    windowPitchM: params.profile.windowPitchM,
    doorFracs: params.profile.doorFracs,
  };
  const tex = textureCache.get(livery, texOpts);
  const nightSeed = (reg ?? "").toUpperCase() || livery.id;
  const key = `${livery.id}|${params.cargo ? "cargo" : "pax"}|${tex.side.uuid}` +
    (lod === "full" ? `|n:${nightSeed}` : "");
  const hit = materialCache.get(key);
  if (hit) {
    // LRU touch: move to most-recently-used position.
    materialCache.delete(key);
    materialCache.set(key, hit);
    return hit;
  }
  const spec = livery.spec;
  const finish = surfaceFinish(spec.fuselageTop);
  // Emisivo nocturno solo en FULL y con cabina (los cargueros no
  // tienen ventanillas que encender).
  const nightTex = lod === "full" && !params.cargo ? textureCache.getNight(livery, texOpts) : null;
  const nightProps = nightTex
    ? {
        emissive: new THREE.Color("#ffffff"),
        emissiveMap: nightTex,
        emissiveIntensity: nightWindowsOn ? NIGHT_EMISSIVE_INTENSITY : 0,
      }
    : {};
  const decal = surface({
    map: tex.side, transparent: false, alphaTest: 0.08,
    roughness: 0.36, metalness: 0.18, envMapIntensity: 0.55,
    ...nightProps,
  });
  const sideFlip = tex.side.clone();
  sideFlip.wrapS = THREE.RepeatWrapping;
  sideFlip.repeat.x = -1;
  sideFlip.needsUpdate = true;
  let nightFlipProps = {};
  if (nightTex) {
    const nightFlip = nightTex.clone();
    nightFlip.wrapS = THREE.RepeatWrapping;
    nightFlip.repeat.x = -1;
    nightFlip.needsUpdate = true;
    nightFlipProps = {
      emissive: new THREE.Color("#ffffff"),
      emissiveMap: nightFlip,
      emissiveIntensity: nightWindowsOn ? NIGHT_EMISSIVE_INTENSITY : 0,
    };
  }
  const decalFlip = surface({
    map: sideFlip, transparent: false, alphaTest: 0.08,
    roughness: 0.36, metalness: 0.18, envMapIntensity: 0.55,
    ...nightFlipProps,
  });
  const mats: LiveryMaterials = {
    farTail: spec.tailPrimary,
    farSide: spec.fuselageSide,
    fuselage: surface({
      color: spec.fuselageTop,
      roughness: finish.roughness, metalness: finish.metalness,
      envMapIntensity: 0.65,
    }),
    decal,
    decalFlip,
    tail: surface({
      map: tex.tail, roughness: 0.45, metalness: 0.1, envMapIntensity: 0.4,
    }),
    engine: surface({
      color: spec.engine, roughness: 0.4, metalness: 0.35, envMapIntensity: 0.5,
    }),
    winglet: surface({
      color: spec.winglet, roughness: 0.5, metalness: 0.08, envMapIntensity: 0.35,
    }),
  };
  // Fase 12.1 (R2): cada material recuerda su envMapIntensity base
  // para el realce nocturno de fuselaje (setNightWindows suma
  // NIGHT_VIS.fuselageEnvLift de noche y restaura el base de dia).
  // Si nace de noche, nace ya realzado.
  for (const m of [mats.fuselage, mats.decal, mats.decalFlip, mats.tail, mats.engine, mats.winglet]) {
    const sm = m as THREE.MeshStandardMaterial;
    liftForNight(m);
    sm.userData.baseEnv = sm.envMapIntensity;
    if (nightWindowsOn) sm.envMapIntensity = sm.envMapIntensity + NIGHT_VIS.fuselageEnvLift;
  }
  if (materialCache.size >= MAX_MATERIAL_CACHE) {
    const oldestKey = materialCache.keys().next().value;
    if (oldestKey !== undefined) {
      const oldest = materialCache.get(oldestKey);
      materialCache.delete(oldestKey);
      if (oldest) disposeLiveryMaterials(oldest);
    }
  }
  materialCache.set(key, mats);
  return mats;
}

// Ala con perfil: el extruido plano se leia como una tabla. Cada estacion
// lleva un perfil simetrico, mas grueso en la raiz y fino en la punta.
// El semiala sin espejar crece hacia -Z, igual que el extruido anterior.
function airfoilWing(
  rootLE: number,
  rootTE: number,
  tipLE: number,
  tipTE: number,
  rootZ: number,
  tipZ: number,
  thickRoot: number,
  thickTip: number,
  stations = 7
): THREE.BufferGeometry {
  const ring = 14;
  const positions: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  // Coseno: mas puntos en borde de ataque y de fuga, asi el perfil
  // se lee redondeado y no como una tabla.
  const chordT = (i: number) => 0.5 - 0.5 * Math.cos((Math.PI * i) / ring);
  const section = (le: number, te: number, z: number, thick: number, s: number) => {
    const chord = Math.max(0.4, le - te);
    for (let i = 0; i <= ring; i++) {
      const t = chordT(i);
      const x = le - chord * t;
      const camber = thick * 0.08 * Math.sin(Math.PI * t);
      const yt = camber + thick * 0.58 * Math.sin(Math.PI * t) * (1 - 0.12 * t);
      positions.push(x, yt, z);
      uvs.push(t, s);
    }
    for (let i = 0; i <= ring; i++) {
      const t = chordT(i);
      const x = le - chord * t;
      const camber = thick * 0.08 * Math.sin(Math.PI * t);
      const yt = camber - thick * 0.36 * Math.sin(Math.PI * t);
      positions.push(x, yt, z);
      uvs.push(t, s);
    }
  };
  const stride = (ring + 1) * 2;
  for (let s = 0; s < stations; s++) {
    const k = s / (stations - 1);
    const le = rootLE + (tipLE - rootLE) * k;
    const te = rootTE + (tipTE - rootTE) * k;
    const z = -(rootZ + (tipZ - rootZ) * k);
    const thick = thickRoot + (thickTip - thickRoot) * k;
    section(le, te, z, thick, k);
  }
  for (let s = 0; s < stations - 1; s++) {
    const a = s * stride;
    const b = (s + 1) * stride;
    for (let i = 0; i < stride; i++) {
      const i2 = (i + 1) % stride;
      idx.push(a + i, b + i, b + i2, a + i, b + i2, a + i2);
    }
  }
  // Tapas de raiz y punta.
  const cap = (station: number, flip: boolean) => {
    const base = station * stride;
    let cx = 0, cy = 0, cz = 0;
    for (let i = 0; i < stride; i++) {
      cx += positions[(base + i) * 3];
      cy += positions[(base + i) * 3 + 1];
      cz += positions[(base + i) * 3 + 2];
    }
    const c = positions.length / 3;
    positions.push(cx / stride, cy / stride, cz / stride);
    uvs.push(0.5, station === 0 ? 0 : 1);
    for (let i = 0; i < stride; i++) {
      const i2 = (i + 1) % stride;
      if (flip) idx.push(c, base + i2, base + i);
      else idx.push(c, base + i, base + i2);
    }
  };
  cap(0, false);
  cap(stations - 1, true);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

function nacelleGeometry(radius: number, length: number, radial: number): THREE.BufferGeometry {
  // Tras rotateZ(PI/2), -Y queda en +X (morro): ahi va la admision.
  const pts = [
    new THREE.Vector2(radius * 0.74, -length / 2),
    new THREE.Vector2(radius * 0.98, -length / 2 + length * 0.08),
    new THREE.Vector2(radius, -length * 0.05),
    new THREE.Vector2(radius * 0.9, length * 0.28),
    new THREE.Vector2(radius * 0.64, length / 2),
  ];
  const geo = new THREE.LatheGeometry(pts, radial);
  geo.rotateZ(Math.PI / 2);
  return geo;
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
  const fus = new THREE.LatheGeometry(fuselageProfile(p), GEOMETRY_SEGMENTS.simple.fuselageRadial);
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
  const wingThick = Math.max(0.22, (rootLE - rootTE) * 0.14);
  const wing = airfoilWing(rootLE, rootTE, tipLE, tipTE, R * 0.55, halfSpan, wingThick, wingThick * 0.28);
  geos.push(wing);

  // 2: estabilizador horizontal (misma idea, en la cola)
  const hRootLE = -0.36 * L;
  const hRootTE = -0.47 * L;
  const hTipLE = -0.4 * L;
  const hTipTE = -0.47 * L;
  const hHalf = span * 0.17;
  const hStab = airfoilWing(hRootLE, hRootTE, hTipLE, hTipTE, R * 0.4, hHalf, wingThick * 0.7, wingThick * 0.22, 5);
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
  const eng = new THREE.CylinderGeometry(engR, engR * 0.92, engLen, GEOMETRY_SEGMENTS.simple.engineRadial);
  eng.rotateZ(Math.PI / 2);
  geos.push(eng);
  const intake = new THREE.CircleGeometry(engR * 0.82, GEOMETRY_SEGMENTS.simple.intakeRadial);
  intake.rotateY(Math.PI / 2);
  intake.translate(engLen / 2 + 0.01, 0, 0);
  geos.push(intake);

  // 5: disco de helice (solo turbohelices)
  const prop = new THREE.CircleGeometry(Math.min(2.1, span * 0.075), GEOMETRY_SEGMENTS.simple.propRadial);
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

// Perfil del fuselaje FULL (Fase 8.1; densificado en la Fase 10): la
// seccion constante llega hasta donde el perfil dice que empieza el
// morro, y la nariz cae con la forma de la familia (737 en punta y
// caida, A320 redonda y corta, 787 llena). La Fase 10 suma estaciones
// en el cono de cola y en el morro (19 en total) y el torno sube a 44
// segmentos radiales: la silueta deja de verse facetada de cerca.
function fullFuselageProfile(p: ModelParams): THREE.Vector2[] {
  const R = p.fuselageRadius;
  const L = p.length;
  const prof = p.profile;
  const noseStart = 1 - prof.noseLenFrac;
  const stations: [number, number][] = [
    [0.0, 0.14], [0.03, 0.3], [0.06, 0.47], [0.1, 0.63], [0.15, 0.76],
    [0.21, 0.86], [0.28, 0.93], [0.36, 0.98], [0.45, 1.0], [0.55, 1.0],
    [0.65, 1.0], [0.72, 0.995],
  ];
  stations.push([Math.max(0.74, noseStart - 0.06), 0.99]);
  stations.push([noseStart, 0.97]);
  stations.push([noseStart + prof.noseLenFrac * 0.3, prof.pointed ? 0.85 : 0.91]);
  stations.push([noseStart + prof.noseLenFrac * 0.55, prof.pointed ? 0.66 : 0.76]);
  stations.push([noseStart + prof.noseLenFrac * 0.78, prof.pointed ? 0.48 : 0.6]);
  stations.push([noseStart + prof.noseLenFrac * 0.93, prof.pointed ? 0.24 : 0.34]);
  stations.push([1.0, 0.05]);
  stations.sort((a, b) => a[0] - b[0]);
  return stations.map(([t, r]) => new THREE.Vector2(Math.max(0.02, r * R), (t - 0.5) * L));
}

// Diedro horneado (Fase 10): levanta los vertices del ala/estabilizador
// en proporcion a su distancia lateral a la raiz. La geometria extruida
// se extiende hacia -Z (el armado espeja con scale.z), por eso va el
// valor absoluto. Las normales quedan las del extruido (planas por
// cara): la cara superior sigue sombreada como superficie alar.
function bakeDihedral(geo: THREE.BufferGeometry, rootZ: number, deg: number): void {
  const tan = Math.tan((deg * Math.PI) / 180);
  const pos = geo.getAttribute("position");
  for (let i = 0; i < pos.count; i++) {
    const a = Math.abs(pos.getZ(i));
    if (a > rootZ) pos.setY(i, pos.getY(i) + tan * (a - rootZ));
  }
  pos.needsUpdate = true;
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

  // 0: fuselaje con morro del perfil: torno de 44 segmentos radiales
  // (Fase 10), seccion ovalada si el perfil lo pide y caida de nariz
  // aplicada a los vertices delanteros (la punta baja respecto del eje).
  const fus = new THREE.LatheGeometry(fullFuselageProfile(p), GEOMETRY_SEGMENTS.full.fuselageRadial);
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
  const wingThick = Math.max(0.22, rootChord * 0.13);
  const wing = airfoilWing(rootLE, rootTE, tipLE, tipTE, R * 0.55, halfSpan, wingThick, wingThick * 0.26);
  // Fase 10: diedro real horneado en la geometria (el armado ya no
  // rota la semiala en FULL; motores y winglets suben con wingYAt).
  bakeDihedral(wing, R * 0.55, WING_DIHEDRAL_DEG);
  geos.push(wing);

  // 2: estabilizador horizontal con su flecha y tamano del perfil
  const hHalf = (span * prof.hstabSpanFrac) / 2;
  const hRootChord = 0.115 * L;
  const hRootLE = -0.355 * L;
  const hTipChord = hRootChord * 0.45;
  const hTipLE = hRootLE - Math.tan((prof.hstabSweepDeg * Math.PI) / 180) * (hHalf - R * 0.4);
  const hStab = airfoilWing(
    hRootLE, hRootLE - hRootChord, hTipLE, hTipLE - hTipChord,
    R * 0.4, hHalf, wingThick * 0.72, wingThick * 0.22, 5
  );
  bakeDihedral(hStab, R * 0.4, HSTAB_DIHEDRAL_DEG);
  geos.push(hStab);

  // 3: deriva con flecha del perfil y aleta dorsal si corresponde.
  // Fase 10: el borde de ataque ya no es una recta, es una curva
  // cuadratica con panza hacia el morro (convexa, como la real); con
  // dorsal, la curva baja hasta el punto dorsal y de ahi otra curva
  // corta cierra contra la base.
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
    const dorsalX = -0.2 * L;
    const dorsalY = finBaseY + finH * 0.16;
    finShape.quadraticCurveTo(
      (topFrontX + dorsalX) / 2 + finH * 0.1, (finTopY + dorsalY) / 2,
      dorsalX, dorsalY
    );
    finShape.quadraticCurveTo(
      (dorsalX + frontBaseX) / 2 + finH * 0.03, (dorsalY + finBaseY) / 2,
      frontBaseX, finBaseY
    );
  } else {
    finShape.quadraticCurveTo(
      (topFrontX + frontBaseX) / 2 + finH * 0.12, (finTopY + finBaseY) / 2,
      frontBaseX, finBaseY
    );
  }
  finShape.closePath();
  const finThick = Math.max(0.12, R * 0.15);
  const fin = new THREE.ExtrudeGeometry(finShape, { depth: finThick, bevelEnabled: false });
  fin.translate(0, 0, -finThick / 2);
  normalizeUVs(fin);
  geos.push(fin);

  // 4: motor con el radio de gondola real del tipo (GE90 enorme, CFM
  // chico) y largo en proporcion. Fase 10: 28 segmentos radiales.
  const engR = p.engineRadius;
  const engLen = p.propellers ? 0.1 * L : engR * 2 * (p.enginePosition === "rear" ? 2.1 : 1.85);
  const eng = nacelleGeometry(engR, engLen, GEOMETRY_SEGMENTS.full.engineRadial);
  geos.push(eng);
  const intake = new THREE.CircleGeometry(engR * 0.84, GEOMETRY_SEGMENTS.full.intakeRadial);
  intake.rotateY(Math.PI / 2);
  intake.translate(engLen / 2 + 0.01, 0, 0);
  geos.push(intake);

  // 5: disco de helice (ATR: 3,93 m de diametro real)
  const prop = new THREE.CircleGeometry(Math.min(2.0, span * 0.075), GEOMETRY_SEGMENTS.full.propRadial);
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
  const hump = new THREE.SphereGeometry(1, 24, 14);
  geos.push(hump);

  // --- Fase 10: piezas de detalle, todas UNITARIAS y escaladas al
  // armar (la cache comparte la geometria entre tipos; las medidas
  // reales salen de gearConfigFor y de los parametros del tipo) ---
  // 14: pata de tren: cilindro unidad (r 1->0,85, alto 1) con el
  // origen en la base: position = eje de la rueda, scale.y = largo.
  const strut = new THREE.CylinderGeometry(1, 0.85, 1, 10);
  strut.translate(0, 0.5, 0);
  geos.push(strut);
  // 15: rueda: cilindro unidad con el eje en Z (rueda lista para rodar
  // en X): scale = (radio, radio, ancho).
  const gearWheel = new THREE.CylinderGeometry(1, 1, 1, 18);
  gearWheel.rotateX(Math.PI / 2);
  geos.push(gearWheel);
  // 16: viga de bogie: caja unidad.
  const beam = new THREE.BoxGeometry(1, 1, 1);
  geos.push(beam);
  // 17: cono spinner del fan: cono unidad con la base en el origen y
  // la punta en +X (scale = (largo, radio, radio)).
  const spinner = new THREE.ConeGeometry(1, 1, 20);
  spinner.rotateZ(-Math.PI / 2);
  spinner.translate(0.5, 0, 0);
  geos.push(spinner);
  // 18: palas de helice quietas: plano unidad (diametro 2) en el plano
  // YZ, con la textura en cruz de dos palas (scale = (1, r, r)).
  const blades = new THREE.PlaneGeometry(2, 2);
  blades.rotateY(Math.PI / 2);
  geos.push(blades);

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

// Indices de las geometrias FULL (Fase 8.1; detalle Fase 10).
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
  strut: 14,
  gearWheel: 15,
  beam: 16,
  spinner: 17,
  blades: 18,
} as const;

// ---------- luces del avion (Fase 8.1) ----------

export interface AircraftLights {
  group: THREE.Group;
  navMats: THREE.SpriteMaterial[];
  beaconMat: THREE.SpriteMaterial;
  strobeMat: THREE.SpriteMaterial;
  // Fase 12.1 (R2): todos los sprites con su escala base, para el
  // realce nocturno de tamano (applyLightsNightScale).
  sprites: { sprite: THREE.Sprite; base: number }[];
}

// Realce nocturno de los sprites de luces (Fase 12.1, R2): de noche
// los puntos de navegacion, baliza y strobes crecen segun
// NIGHT_VIS.spriteScale; de dia vuelven a su escala base. Se llama
// solo al cambiar dia/noche o al crear el nodo, nunca por frame.
export function applyLightsNightScale(lights: AircraftLights, on: boolean): void {
  const f = on ? NIGHT_VIS.spriteScale : 1;
  for (const s of lights.sprites) {
    s.sprite.scale.set(s.base * f, s.base * f, 1);
  }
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
  sprite.layers.set(NO_OUTLINE_LAYER);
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
    sprite.layers.set(NO_OUTLINE_LAYER);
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
  beaconBot.layers.set(NO_OUTLINE_LAYER);
  beaconBot.scale.set(1.9, 1.9, 1);
  beaconBot.position.set(-0.03 * L, p.centerHeight - R - 0.15, 0);
  group.add(beaconBot);
  // Strobes: un material para ambas puntas (destellan juntas)
  const strobeL = makeSprite("#ffffff", 2.8);
  strobeL.sprite.position.set(-0.08 * L, wingY + 0.1, -halfSpan);
  group.add(strobeL.sprite);
  const strobeR = new THREE.Sprite(strobeL.mat);
  strobeR.layers.set(NO_OUTLINE_LAYER);
  strobeR.scale.set(2.8, 2.8, 1);
  strobeR.position.set(-0.08 * L, wingY + 0.1, halfSpan);
  group.add(strobeR);
  const sprites = group.children
    .filter((o): o is THREE.Sprite => (o as THREE.Sprite).isSprite === true)
    .map((sprite) => ({ sprite, base: sprite.scale.x }));
  return { group, navMats, beaconMat: beaconTop.mat, strobeMat: strobeL.mat, sprites };
}

// Tren de aterrizaje FULL (Fase 10): patas cilindricas y ruedas de
// verdad segun gearConfigFor (morro con ruedas gemelas, principales
// de un eje en angostos/regionales y bogies de dos ejes en widebody,
// mas los bogies de fuselaje del 747/A380). Las ruedas tocan el plano
// del suelo (centro a wheelRadius) y la pata se mete en la panza hasta
// strutTopY: el fuselaje queda a la misma altura de siempre. Si algo
// falla, devuelve null y el avion vuela sin tren (nunca rompe).
function buildGear(p: ModelParams, geos: THREE.BufferGeometry[]): THREE.Group | null {
  try {
    const cfg = gearConfigFor(p);
    const grp = new THREE.Group();
    for (const st of cfg.stations) {
      const strutR = st.wheelRadius * 0.3;
      const strutLen = Math.max(0.15, st.strutTopY - st.axleY);
      const strut = new THREE.Mesh(geos[FGEO.strut], gearStrutMat);
      strut.scale.set(strutR, strutLen, strutR);
      strut.position.set(st.x, st.axleY, st.z);
      grp.add(strut);
      const spread = st.axles === 2 ? st.wheelRadius * 1.15 : 0;
      if (st.axles === 2) {
        const beam = new THREE.Mesh(geos[FGEO.beam], gearStrutMat);
        beam.scale.set(spread * 2 + st.wheelRadius * 1.2, st.wheelRadius * 0.32, st.wheelRadius * 0.42);
        beam.position.set(st.x, st.axleY + st.wheelRadius * 0.18, st.z);
        grp.add(beam);
      }
      for (const ax of st.axles === 2 ? [-spread, spread] : [0]) {
        for (const wz of [-1, 1]) {
          const wheel = new THREE.Mesh(geos[FGEO.gearWheel], gearMat);
          wheel.scale.set(st.wheelRadius, st.wheelRadius, st.wheelWidth);
          wheel.position.set(st.x + ax, st.axleY, st.z + wz * (st.wheelWidth * 0.55));
          grp.add(wheel);
        }
      }
    }
    return grp;
  } catch {
    return null;
  }
}

// Fase 19: un avion FULL son ~35 piezas, y cada una un draw call por pase.
// Las piezas fijas que comparten material se funden en una malla por
// material; la geometria fundida se comparte por tipo y LOD.
const mergedCache = new Map<THREE.BufferGeometry[], Map<string, THREE.BufferGeometry[]>>();

function bake(m: THREE.Mesh): THREE.BufferGeometry {
  m.updateMatrix();
  const src = m.geometry;
  const g = src.index ? src.toNonIndexed() : src.clone();
  for (const name of Object.keys(g.attributes)) {
    if (name !== "position" && name !== "normal" && name !== "uv") g.deleteAttribute(name);
  }
  const n = g.getAttribute("position").count;
  if (!g.getAttribute("uv")) g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
  g.clearGroups();
  g.applyMatrix4(m.matrix);
  if (m.matrix.determinant() < 0) {
    // Pieza espejada: se invierte el giro de cada triangulo.
    for (const a of Object.values(g.attributes) as THREE.BufferAttribute[]) {
      for (let t = 0; t < n; t += 3) {
        for (let c = 0; c < a.itemSize; c++) {
          const v = a.getComponent(t + 1, c);
          a.setComponent(t + 1, c, a.getComponent(t + 2, c));
          a.setComponent(t + 2, c, v);
        }
      }
    }
  }
  return g;
}

function collapse(group: THREE.Group, geos: THREE.BufferGeometry[], tag: string, keep: Set<THREE.Object3D>): void {
  const byMat = new Map<THREE.Material, THREE.Mesh[]>();
  for (const o of group.children) {
    const m = o as THREE.Mesh;
    if (!m.isMesh || keep.has(m) || Array.isArray(m.material)) continue;
    const arr = byMat.get(m.material);
    if (arr) arr.push(m);
    else byMat.set(m.material, [m]);
  }
  let cache = mergedCache.get(geos);
  if (!cache) mergedCache.set(geos, (cache = new Map()));
  let merged = cache.get(tag);
  if (!merged) {
    const built: (THREE.BufferGeometry | null)[] = [...byMat.values()].map((ms) => {
      const parts = ms.map(bake);
      const out = parts.length ? mergeGeometries(parts) : null;
      for (const p of parts) p.dispose();
      return out;
    });
    if (built.every((g): g is THREE.BufferGeometry => g !== null)) {
      merged = built;
      cache.set(tag, merged);
    } else {
      for (const g of built) g?.dispose();
      return;
    }
  }
  let i = 0;
  for (const [mat, ms] of byMat) {
    const geo = merged[i++];
    if (!geo) continue;
    const one = new THREE.Mesh(geo, mat);
    one.castShadow = ms.some((m) => m.castShadow);
    group.remove(...ms);
    group.add(one);
  }
}

// ---- malla lejana (Fase 28) ----
// Todo el avion en una sola geometria con color por vertice y un
// material compartido: de lejos no se ven texturas ni titulos, y asi
// cada avion cuesta un draw por pasada (antes, uno por material).
const farMat = surface({ color: "#ffffff", vertexColors: true, roughness: 0.5, metalness: 0.1, side: THREE.DoubleSide });
const farCache = new Map<THREE.BufferGeometry[], Map<LiveryMaterials, THREE.BufferGeometry>>();

function farColor(mat: THREE.Material, mats: LiveryMaterials): THREE.Color | null {
  if (mat === propMat) return null;
  if (mat === mats.tail) return new THREE.Color(mats.farTail);
  if (mat === mats.decal || mat === mats.decalFlip) return new THREE.Color(mats.farSide);
  const c = (mat as THREE.MeshStandardMaterial).color;
  return c ? c.clone() : null;
}

function flattenFar(g: THREE.Group, geos: THREE.BufferGeometry[], mats: LiveryMaterials): void {
  const meshes = g.children.filter((o) => (o as THREE.Mesh).isMesh) as THREE.Mesh[];
  let byMats = farCache.get(geos);
  if (!byMats) farCache.set(geos, (byMats = new Map()));
  let geo = byMats.get(mats);
  if (!geo) {
    const parts: THREE.BufferGeometry[] = [];
    for (const m of meshes) {
      const list = Array.isArray(m.material) ? m.material : [m.material];
      // Rangos por material: los grupos de la geometria indexada valen
      // igual en la no indexada (un vertice por indice).
      const groups = Array.isArray(m.material) && m.geometry.groups.length
        ? m.geometry.groups.map((gr) => ({ start: gr.start, count: gr.count, mat: list[gr.materialIndex ?? 0] }))
        : null;
      const part = bake(m);
      const n = part.getAttribute("position").count;
      const col = new Float32Array(n * 3);
      const paint = (from: number, to: number, c: THREE.Color) => {
        for (let i = from; i < Math.min(n, to); i++) col.set([c.r, c.g, c.b], i * 3);
      };
      let any = false;
      if (groups) {
        for (const gr of groups) {
          const c = gr.mat ? farColor(gr.mat, mats) : null;
          if (c) { paint(gr.start, gr.start + gr.count, c); any = true; }
        }
      } else {
        const c = farColor(list[0], mats);
        if (c) { paint(0, n, c); any = true; }
      }
      if (!any) { part.dispose(); continue; }
      part.setAttribute("color", new THREE.BufferAttribute(col, 3));
      parts.push(part);
    }
    const mergedFar = parts.length ? mergeGeometries(parts) : null;
    for (const p of parts) p.dispose();
    if (!mergedFar) return;
    geo = mergedFar;
    byMats.set(mats, geo);
  }
  g.remove(...meshes);
  const one = new THREE.Mesh(geo, farMat);
  one.castShadow = true;
  g.add(one);
}

export interface BuiltAircraft {
  group: THREE.Group;
  props: THREE.Object3D[];
  lights: AircraftLights;
  // Fase 10: tren FULL (null en SIMPLE o si el armado fallo) y palas
  // de helice quietas (solo turbohelices FULL; el renderer alterna
  // disco/palas segun propMode).
  gear: THREE.Group | null;
  propBlades: THREE.Object3D[];
}

// Arma el grupo 3D de un avion. Los motores traseros van a los lados del
// fuselaje en la cola; los alares, bajo las alas. En turbohelice, los
// discos de helice quedan en userData para girarlos por frame.
//
// Fase 10 (defensivo): si el armado FULL falla por cualquier motivo,
// se reintenta con el constructor SIMPLE de siempre: un avion con el
// modelo generico, nunca un avion ausente.
export function buildAircraft(p: ModelParams, mats: LiveryMaterials, lod: Lod = "simple", far = false): BuiltAircraft {
  if (far && lod === "simple") {
    try {
      const b = buildAircraftInner(p, mats, "simple");
      flattenFar(b.group, buildGeometries(p, "simple"), mats);
      return { ...b, props: [], propBlades: [] };
    } catch {
      return buildAircraftInner(p, mats, "simple");
    }
  }
  if (lod === "full") {
    try {
      return buildAircraftInner(p, mats, lod);
    } catch {
      return buildAircraftInner(p, mats, "simple");
    }
  }
  return buildAircraftInner(p, mats, lod);
}

function buildAircraftInner(p: ModelParams, mats: LiveryMaterials, lod: Lod): BuiltAircraft {
  const geos = buildGeometries(p, lod);
  const full = lod === "full";
  const g = new THREE.Group();
  const props: THREE.Object3D[] = [];
  const propBlades: THREE.Object3D[] = [];
  let gear: THREE.Group | null = null;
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

  // Alas con diedro leve; la semiala +Z se espeja para -Z. En FULL el
  // diedro ya viene horneado en la geometria (Fase 10) y wingYAt da la
  // altura local del ala a una distancia lateral z (para motores,
  // winglets y luces de punta, que suben con el ala).
  const wingY = p.highWing ? p.centerHeight + R * 0.72 : p.centerHeight - R * 0.5;
  const dihedralTan = Math.tan((WING_DIHEDRAL_DEG * Math.PI) / 180);
  const wingYAt = (z: number) =>
    wingY + (full && !p.highWing ? dihedralTan * Math.max(0, Math.abs(z) - R * 0.55) : 0);
  for (const side of [1, -1]) {
    const w = add(geos[GEO.wing], wingMat, 0, wingY, 0);
    w.scale.z = side;
    if (!full) w.rotation.x = side * 0.07; // diedro ~4 grados (SIMPLE)
  }
  // Carenado de raiz alar (solo FULL, ala baja): la panza que funde el
  // cajon alar con el fuselaje, reusando la esfera unidad de la joroba.
  if (full && !p.highWing) {
    const prof = p.profile;
    const fairing = add(
      geos[FGEO.hump], mats.fuselage,
      prof.wingPosFrac * L - (prof.wingRootChordFrac * L) / 2, wingY - R * 0.12, 0
    );
    fairing.scale.set(prof.wingRootChordFrac * L * 0.58, R * 0.4, R * 1.02);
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
    const tipY = wingYAt(tipZ); // la punta sube con el diedro (Fase 10)
    for (const side of [1, -1]) {
      if (p.winglet === "blended" || p.winglet === "sharklet" || p.winglet === "scimitar" || p.winglet === "fence") {
        const h = (p.winglet === "sharklet" ? R * 0.85 : p.winglet === "fence" ? R * 0.42 : R * 0.62);
        const up = add(geos[FGEO.wingletUp], mats.winglet, tipX, tipY, side * tipZ);
        up.scale.y = h;
        up.rotation.x = side * -0.1;
      }
      if (p.winglet === "scimitar" || p.winglet === "fence") {
        const down = add(geos[FGEO.wingletDown], mats.winglet, tipX, tipY, side * tipZ);
        down.scale.y = p.winglet === "scimitar" ? R * 0.5 : R * 0.34;
        down.rotation.z = p.winglet === "scimitar" ? 0.35 : 0;
      }
      if (p.winglet === "raked") {
        // Fase 28: la envergadura del tipo YA incluye la punta raked; antes
        // la punta iba afuera y el 787 media ~70 m en vez de 60. Ahora su
        // borde exterior (caja rotada 0,5 rad) cae justo en span / 2.
        const reach = p.span * 0.0275 * Math.cos(0.5) + 0.085 * L * Math.sin(0.5);
        const tip = add(geos[FGEO.raked], wingMat, -0.1 * L, tipY, side * (p.span / 2 - reach));
        tip.rotation.y = side * -0.5;
      }
    }
  }

  // Motores. En FULL el motor alar cuelga del ala a SU altura local
  // (diedro), la admision lleva el disco del fan con su cono spinner
  // y un pilon une la gondola con el ala (Fase 10).
  const engY = p.enginePosition === "rear" ? p.centerHeight + R * 0.3 : wingY - R * 0.42;
  const rearEngX = -0.37 * L;
  const engLen = p.propellers
    ? 0.1 * L
    : full
      ? p.engineRadius * 2 * (p.enginePosition === "rear" ? 2.1 : 1.85)
      : 0.11 * L;
  const engZs =
    p.engineCount === 4
      ? [0.17, 0.36].map((f) => f * p.span)
      : [0.19 * p.span];
  const wingThick = full
    ? Math.max(0.22, p.profile.wingRootChordFrac * L * 0.13)
    : Math.max(0.22, (0.16 * L - -0.17 * L) * 0.14);
  const localLe = (zAbs: number) => {
    const halfSpan = p.span / 2;
    const rootZ = R * 0.55;
    const rootLE = full ? p.profile.wingPosFrac * L : 0.16 * L;
    const tipLE = full
      ? rootLE - Math.tan((p.profile.wingLeSweepDeg * Math.PI) / 180) * (halfSpan - rootZ)
      : 0.03 * L;
    const k = Math.max(0, Math.min(1, (zAbs - rootZ) / Math.max(0.1, halfSpan - rootZ)));
    return rootLE + (tipLE - rootLE) * k;
  };
  for (const side of [1, -1]) {
    for (const zAbs of engZs) {
      const z = p.enginePosition === "rear" ? side * (R + (full ? p.engineRadius : R * 0.34)) : side * zAbs;
      // La admision queda por delante del borde de ataque: desde arriba
      // la gondola se ve, no queda escondida bajo el ala.
      const engX = p.enginePosition === "rear"
        ? rearEngX
        : localLe(zAbs) + engLen * 0.34 - engLen / 2;
      const underside = wingYAt(zAbs) - wingThick * 0.32;
      const hung = Math.max(p.engineRadius + 0.5, underside - p.engineRadius - 0.12);
      const y = p.enginePosition === "rear" ? engY : hung;
      add(geos[GEO.engine], mats.engine, engX, y, z);
      add(geos[GEO.intake], full && !p.propellers ? getFanMat() : darkMat, engX, y, z);
      if (full && !p.propellers) {
        // Cono spinner sobre el disco del fan.
        const spinner = add(geos[FGEO.spinner], spinnerMat, engX + engLen / 2 + 0.01, y, z);
        spinner.scale.set(p.engineRadius * 0.55, p.engineRadius * 0.3, p.engineRadius * 0.3);
        // Pilon: de la parte alta de la gondola al intrados del ala.
        if (p.enginePosition === "wing") {
          const wingUnderY = wingYAt(zAbs) - wingThick * 0.28;
          const engTopY = y + p.engineRadius * 0.82;
          const pylonH = Math.max(0.12, wingUnderY - engTopY);
          const pylon = add(geos[FGEO.beam], mats.engine, engX - engLen * 0.02, engTopY + pylonH / 2, z);
          pylon.scale.set(engLen * 0.46, pylonH, p.engineRadius * 0.28);
        }
      }
    }
  }

  // Turbohelice: en SIMPLE, el disco generico de siempre; en FULL, el
  // disco con textura de velo + las palas quietas en cruz, alineados
  // con el eje del motor (el renderer alterna segun propMode y gira
  // solo el disco).
  if (p.propellers) {
    for (const side of [1, -1]) {
      if (!full) {
        const disc = new THREE.Mesh(geos[GEO.prop], propMat);
        disc.position.set(0.1 * L + 0.06 * L, wingY - R * 0.1, side * 0.19 * p.span);
        g.add(disc);
        props.push(disc);
      } else {
        const z = side * 0.19 * p.span;
        const propEngX = localLe(0.19 * p.span) + engLen * 0.34 - engLen / 2;
        const propY = Math.max(
          p.engineRadius + 0.5,
          wingYAt(0.19 * p.span) - wingThick * 0.32 - p.engineRadius - 0.12
        );
        const frontX = propEngX + engLen / 2 + 0.3;
        const disc = new THREE.Mesh(geos[GEO.prop], getPropDiscMat());
        disc.layers.set(NO_OUTLINE_LAYER);
        disc.position.set(frontX, propY, z);
        g.add(disc);
        props.push(disc);
        const propR = Math.min(2.0, p.span * 0.075);
        const blades = new THREE.Mesh(geos[FGEO.blades], getPropBladesMat());
        blades.layers.set(NO_OUTLINE_LAYER);
        blades.scale.set(1, propR, propR);
        blades.position.set(frontX - 0.06, propY, z);
        blades.rotation.x = side > 0 ? 0.5 : 1.15;
        blades.visible = false; // arranca girando; el renderer decide
        g.add(blades);
        propBlades.push(blades);
      }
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

  // Tren: en SIMPLE, las patas genericas de la Fase 5; en FULL, el
  // tren de verdad de buildGear (el renderer lo muestra/oculta con
  // gearVisible: en tierra o por debajo de 1.500 ft).
  if (!full) {
    add(geos[GEO.leg], gearMat, 0.34 * L, 0, 0);
    add(geos[GEO.wheel], gearMat, 0.34 * L, 0, 0);
    for (const side of [1, -1]) {
      add(geos[GEO.leg], gearMat, -0.02 * L, 0, side * R * 0.7);
      add(geos[GEO.wheel], gearMat, -0.02 * L, 0, side * R * 0.7);
    }
  } else {
    gear = buildGear(p, geos);
    if (gear) g.add(gear);

    // Detalles chicos FULL (Fase 10): escape del APU en el cono de
    // cola y tres antenas sobre la corona del fuselaje.
    const apu = add(geos[FGEO.strut], darkMat, -0.47 * L, p.centerHeight + R * 0.28, 0);
    apu.rotation.z = Math.PI / 2;
    apu.scale.set(R * 0.09, R * 0.5, R * 0.09);
    const crownY = p.centerHeight + R * p.profile.oval;
    for (const fx of [0.16, -0.07, -0.3]) {
      const ant = add(geos[FGEO.hump], mats.fuselage, fx * L, crownY - R * 0.05, 0);
      ant.scale.set(R * 0.55, R * 0.17, R * 0.22);
    }
  }

  // Luces (Fase 8.1): el renderer ajusta las opacidades por frame. En
  // FULL las de punta de ala van a la altura de la punta con diedro.
  const lights = buildLights(p, full && !p.highWing ? wingYAt(p.span / 2) : wingY);
  g.add(lights.group);

  collapse(g, geos, "body", new Set([...props, ...propBlades]));
  if (gear) collapse(gear, geos, "gear", new Set());

  return { group: g, props, lights, gear, propBlades };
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
  for (const c of mergedCache.values()) for (const l of c.values()) for (const geo of l) geo.dispose();
  mergedCache.clear();
  for (const c of farCache.values()) for (const geo of c.values()) geo.dispose();
  farCache.clear();
  for (const mats of materialCache.values()) {
    mats.fuselage.dispose();
    mats.decal.dispose();
    const flip = mats.decalFlip as THREE.MeshStandardMaterial;
    flip.map?.dispose();
    // El clon espejado del emisivo nocturno es del material (el
    // original vive en la cache de texturas y lo libera disposeAll).
    flip.emissiveMap?.dispose();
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
  // Texturas de detalle compartidas (fan y helices, Fase 10).
  if (fanMat) {
    (fanMat as THREE.MeshStandardMaterial).map?.dispose();
    fanMat.dispose();
    fanMat = null;
    fanTexture = null;
  }
  for (const m of [propDiscMat, propBladesMat]) {
    if (m) {
      (m as THREE.MeshStandardMaterial).map?.dispose();
      m.dispose();
    }
  }
  propDiscMat = null;
  propBladesMat = null;
}
