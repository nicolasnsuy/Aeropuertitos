// Renderer WebGL (Fase 5): vista inclinada con three.js, de un
// aeropuerto (IAD o DCA) o de la escena Regional completa (Fase 11).
// El modo TV sigue en el motor canvas 2D de las Fases 1-4, intacto; si
// WebGL no inicia o falla en runtime, GlView reporta el error y App
// vuelve al 2D.
//
// Fase 20: la vista CENITAL tambien es esta escena. El bridge avisa
// getTopDown() y el renderer usa la orbita sintetica CENITAL_ORBIT
// (camara sobre la vertical, norte arriba, up = -Z) con el shadow map
// apagado (effectiveShadowMapSize): la misma escena, los mismos
// anclajes y el mismo picking, sin sombras que ensucien el suelo. La
// orbita libre del usuario es solo de la inclinada: en cenital se
// ignora y al volver manda de nuevo, intacta.
//
// La escena se compone de PLACAS (gl/plates.ts): una por aeropuerto,
// todas en el marco comun que entrega el bridge (en Regional, la placa
// de DCA ya viene trasladada a ~36,0 km al este y ~11,3 km al sur de
// IAD). Cada placa tiene su textura de suelo, sus tiles, sus edificios,
// sus luces y sus jet bridges; los aviones, la camara y los topes de
// calidad son de la escena entera. Con una sola placa el comportamiento
// es exactamente el de las Fases 5-10.
//
// Composicion de la escena:
//  - SUELO: el render 2D de la capa de suelo (drawGroundLayer) como
//    textura de alta resolucion sobre un plano por placa (ver
//    groundTexture.ts).
//  - EDIFICIOS: prismas extruidos reales desde la geometria OSM y las
//    alturas de la Fase 4, fusionados por sector de grilla y tipo de
//    fachada (Fase 16: el frustum descarta los sectores fuera de
//    vista); el test de profundidad da oclusion REAL (los aviones
//    pasan detras de las terminales sin orden de pintor).
//  - AVIONES: modelos procedurales por tipo (aircraftModel.ts) con
//    texturas de livery generadas (liveryTexture.ts).
//  - JET BRIDGES por puerta (jetBridge.ts) cuando un avion esta parado.
//  - Luces del aerodromo estandar por cabecera (airfieldLights.ts)
//    como puntos 3D de noche, con el rabbit ALS animado y cajas PAPI.
//    Fase 20: ademas, cada luz estatica tiene su luminaria 3D
//    instanciada (lightFixtures.ts), visible de dia y de noche en las
//    dos vistas GL; el sprite queda como halo nocturno y como
//    representacion a zoom amplio.
//
// Camara ortografica con elevacion asin(0,55): la compresion vertical de
// la pantalla es exactamente TILT_FACTOR, asi que el encuadre coincide
// con worldToScreen del motor 2D y el estado de vista (centro + escala)
// se comparte entre ambos motores.
//
// Fase 9: la camara es LIBRE dentro de esta vista: el bridge entrega el
// estado de orbita (acimut y factor de inclinacion, cameraOrbit.ts) y la
// camara se ubica sobre la esfera alrededor del centro de la vista. Con
// la orbita en default (acimut 0, factor 0,55) la posicion y el encuadre
// son exactamente los de las fases anteriores.
//
// Ejes three: X = este, Y = arriba, Z = sur (el norte local es -Z).
import * as THREE from "three";
import { InkPass, NO_OUTLINE_LAYER, surface } from "./ink";
import { AircraftPreview, type PreviewJob } from "./preview";
import { EGG_FORCE, INK } from "../mode";
import { INK_DAY, INK_NIGHT, INK_ROOF, INK_ROOF_TERMINAL, NIGHT_MUL } from "../palette";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import type { GeoFeature, StandInfo } from "../types";
import type { PrecompBuilding } from "../buildings";
import type { ViewState } from "../view";
import {
  DEFAULT_ORBIT,
  effectiveOrbit,
  groundFootprintRect,
  sanitizeOrbit,
  type OrbitState,
} from "./cameraOrbit";
import { prefixForCallsign, resolveLivery } from "../liveries";
import {
  backdropRect,
  baseTextureMaxPx,
  groundExtent,
  sceneFrame,
  texturePlan,
  type GroundExtent,
} from "./groundTexture";
import {
  FLAT_BUILDING_HEIGHT_M,
  buildingsMode,
} from "./plates";
import {
  TILE_BLEED_M,
  TILE_SIZE_M,
  TILE_Y_OFFSET_M,
  FINE_CAP_SHARE,
  FINE_MIN_CAP,
  FINE_PREFIX,
  FINE_TILE_BLEED_M,
  FINE_TILE_PPM,
  FINE_TILE_SIZE_M,
  FINE_TILE_Y_OFFSET_M,
  TileGenBudget,
  TileLru,
  allocateTiles,
  expandRect,
  fineRange,
  nextFineActive,
  nextTilesActive,
  parseTileKey,
  tileCanvasPlan,
  tileRangeForRect,
  tileRect,
  tileUvTransform,
  type TileRange,
} from "./groundTiles";
import { geometryKey, modelParams, type ModelParams } from "./modelParams";
import { TIER_PARAMS, type TierParams } from "../quality";
import { effectiveShadowMapSize, type PerfStats } from "../perfBudget";
import {
  FIXTURE_DAY_HEAD_DIM,
  FIXTURE_SPECS,
  assignFixtures,
  fixtureOpacity,
  type FixtureForm,
} from "../lightFixtures";
import {
  buildAircraft,
  disposeAircraftCaches,
  applyLightsNightScale,
  disposeAircraftLights,
  liveryMaterials,
  setLiveryTextureBudgetMB,
  setNightWindows,
  type AircraftLights,
} from "./aircraftModel";
import { gearVisible, propMode } from "./modelDetails";
import { resolveLodsInto, wantFar, type Lod, type LodItem } from "./lod";
import {
  NIGHT_VIS,
  beaconIntensity,
  navFactor,
  phaseForId,
  strobeFactor,
  strobeIntensity,
  strobesActive,
} from "./lights";
import {
  BRIDGE_DOOR_REACH_M,
  JetBridgeFSM,
  doorPositionInto,
  minDoorDeviation,
  standBridgeAnchor,
  type Pt,
} from "./jetBridge";
import {
  aircraftAtStand,
  groundGeometryFor,
  type StandPose,
} from "../standMatch";
import {
  parkedAnchorTransformInto,
  shouldKeepStandLock,
  type ParkedAnchorInput,
  type ParkedAnchorResult,
} from "../parkedAnchor";
import { createLoungeFleet, type LoungeFleet } from "../lounges";
import { LoungeLayer, SERVICE_MIN_SCALE, ServiceLayer, VansLayer } from "./vehicles";
import { PUSHBACK_MAX_KT } from "../servicePlan";
import { vehicleScaleForAircraft } from "../vehicleModels";
import { aircraftSize } from "../aircraftTypes";
import type { ClearAircraft } from "../vehicleClear";
import { insideCloudClear } from "./fieldMarks";
import {
  FLASHER_MAX_PX,
  FLASHER_SIZE_WORLD_M,
  LIGHT_SIZE_WORLD_M,
  lightCategoryOf,
  lightCategoryOpacity,
  lightPointSizePx,
  rabbitIntensity,
  type AirfieldLight,
  type LightCategory,
} from "../airfieldLights";
import { buildingSeedKey, buildingTint } from "../buildings";
import {
  effectiveHeightM,
  facadeKindFor,
  pointInPoly,
  roofFittingsPlan,
  terminalSpineFor,
  type FacadeKind,
} from "../buildingStyle";
import {
  ROOF_MATERIAL_DAY,
  ROOF_MATERIAL_NIGHT,
  makeFacadeDayTexture,
  makeFacadeNightTexture,
  makeRoofTerminalTexture,
  makeRoofTexture,
} from "./facadeTexture";
import { collectBuildingGeos, mergeBuildingGeos } from "./buildingGeos";
import { buildHeroes, heroKind } from "../heroes";
import { isHouse } from "../heroes/models";
import { HeroKit } from "../heroes/kit";
import { inkRoof } from "../heroes/roofs";
import { JetBridgeLayer } from "./jetBridgeLayer";
import { LifeLayer } from "./lifeLayer";
import { EggLayer } from "./eggLayer";
import { CloudRing, HoldLamps, RouteRibbon } from "./fieldMarks";
import { WxLayer } from "./wxLayer";
import type { WxScene } from "../wx";
import { RadarLayer } from "./radarLayer";
import type { RadarSceneData } from "../radar";
import { buildRunwayMeshes, type RunwayMeshHandle } from "./runwayMesh";
import { buildHolds, occupiedRunways, type HoldModel } from "../holdLights";
import { standBoxes } from "../inkGround";
import { terminalLoopCanopy } from "../terminalFront";
import { streetlightPoints } from "../roads";
import {
  deriveStandOrientations,
  headingFromVector,
  renderedParkedHeading,
  standPointKey,
  type StandOrientation,
} from "../standOrientation";
import {
  cellIndex,
  cellKey,
  chooseBuildingCellM,
  chunkByCell,
  expandWorldRect,
  pointInRect,
  shouldUpdateNode,
  viewMarginM,
  type WorldRect,
} from "../viewCulling";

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
  // Recordado: estacionado sin transponder (Fase 22).
  remembered?: boolean;
  // Feed ADS-B fallido: se congela y se apaga el modelo.
  stale?: boolean;
  // Fase 19: la muestra viene en pushback (departure.ts): no se
  // ancla al stand ni se fuerza el rumbo de puerta, y el
  // remolcador de vehicles.ts queda enganchado toda la maniobra.
  pushback: boolean;
}

// Una placa de la escena tal como la entrega App: un aeropuerto con
// TODAS sus coordenadas ya en el marco comun de la escena (en la vista
// simple el offset es [0,0] y las coordenadas son las locales de
// siempre; en Regional, DCA viene trasladado). El renderer no conoce
// offsets: compone placas.
export interface GlPlateData {
  icao: string;
  elevationFt?: number;
  features: GeoFeature[];
  buildings: PrecompBuilding[];
  lights: AirfieldLight[];
  stands: StandInfo[];
}

// Puente de datos con App.tsx: el renderer no conoce React ni el estado
// interno; pide snapshots por frame y escribe las anclas en pantalla de
// los aviones (para el hit-testing y la regla de la coleccion).
export interface GlBridge {
  // Vistas previas pendientes o girando (Fase 23).
  previews: Set<PreviewJob>;
  anchors: Map<string, [number, number]>;
  getView(): ViewState;
  getNight(): boolean;
  // Fase 11: la escena como lista de placas (1 en vista simple, 2 en
  // Regional). Los stands se refrescan con cada poll en vivo sin que
  // cambie la firma de la escena (ver rebuildIfNeeded).
  getPlates(): GlPlateData[];
  getSelectedHex(): string | null;
  getAircraft(): GlAircraftState[];
  // Ruta de rodaje a dibujar (marco de la escena), o null (Fase 22).
  getRoute(): [number, number][] | null;
  // Fase 38: escena de clima ya proyectada al marco comun (wx.ts),
  // o null si las capas estan apagadas o todavia no hay datos. La
  // capa compara por identidad: devolver el mismo objeto entre
  // polls es lo que evita reconstruir geometria por frame.
  getWeather(): WxScene | null;
  // Fase 43: imagen de radar ya decodificada con su rectangulo en
  // metros de la escena, o null si la capa esta apagada o todavia
  // no llego ninguna imagen. Mismo trato que getWeather: la capa
  // compara por identidad y no reconstruye si nada cambio.
  getRadar(): RadarSceneData | null;
  // Fase 38: picking de clima por raycast (poligonos SIGMET y marcas
  // PIREP). GlView escribe aca la funcion del renderer vivo; App la
  // usa cuando el click no acierta ningun avion. Devuelve el id
  // ("sig:<id>" o el id del PIREP) o null.
  pickWeather: ((clientX: number, clientY: number) => string | null) | null;
  // maxPx (Fase 11): tope del lado largo de ESTA textura; en Regional
  // el renderer pide 2048 por placa para no duplicar memoria de GPU.
  // Sin el parametro manda el tope de calidad, como siempre.
  renderGroundCanvas(night: boolean, extent: GroundExtent, maxPx?: number): HTMLCanvasElement | null;
  // Fase 8.2: render de UNA region arbitraria del suelo a la resolucion
  // pedida (para los tiles de alta resolucion). Mismo dibujo que la
  // textura base, recortado al rectangulo. null si no se pudo renderizar.
  renderGroundCanvasRegion(night: boolean, rect: GroundExtent, ppm: number): HTMLCanvasElement | null;
  // Fase 6: parametros del escalon de calidad vigente (pixelRatio,
  // sombras, tope de FPS, resolucion de textura). El renderer los lee por
  // frame y aplica solo cuando cambian.
  getQuality(): TierParams;
  // Fase 6: aviso por frame efectivamente renderizado (medidor de FPS de
  // App). Opcional. Fase 12.2: lleva la duracion medida del frame (ms)
  // para el readout de tiempo de frame del panel.
  onFrame?: (frameMs: number) => void;
  // Called after updateAnchors each frame so LabelOverlay stays synced without its own rAF loop.
  onAnchorsUpdated?: (() => void) | null;
  // Fase 12.2: GlView escribe aca el lector de estadisticas del
  // renderer vivo (renderer.info: draw calls, triangulos, texturas y
  // geometrias en memoria) para el detalle de Rendimiento del panel.
  getPerfStats?: (() => PerfStats | null) | null;
  // Fase 6: picking por raycast. GlView escribe aca la funcion del
  // renderer vivo; App la usa en el click antes que el fallback por
  // anclas. null mientras no hay renderer.
  pick: ((clientX: number, clientY: number) => string | null) | null;
  // Fase 8.3: factor de dibujo del selector "Tamano de aviones"
  // (1,0 / 1,35 / 1,7). Solo escala lo dibujado: modelos, puerta del
  // jet bridge, umbrales de LOD y anillo de seleccion.
  getAircraftSizeFactor(): number;
  // Fase 9: estado de orbita de la camara libre (acimut e inclinacion).
  // App lo guarda en un ref de sesion; el renderer lo lee por frame y
  // lo sanea (sanitizeOrbit): un valor roto cae al default, nunca a una
  // vista rota.
  getOrbit(): OrbitState;
  // Fase 20: true cuando la vista vigente es la cenital. El renderer
  // cambia la camara a la vertical norte-arriba y apaga el shadow map;
  // la orbita del usuario no se toca (queda para la inclinada).
  getTopDown(): boolean;
  // True when playing back delayed fixes (retraso) so stand matching uses
  // delayed rendered positions instead of live T=now stand occupancy.
  getDelayed?(): boolean;
}

// Fase 10.1: calificacion nocturna de la escena. La luz de entorno
// (PMREM) a 1 de noche dejaba el agua azul de dia, los lounges
// blancos papel y el pasto saturado: bajo a 0,25 (el dia queda en 1).
// Fase 12 (rebalanceo): 0,25 resulto demasiado oscuro en la iPad de
// Nico (no se distinguia el suelo ni donde estaban los aviones). Sube
// a 0,5: la escena sigue siendo azul profunda y claramente nocturna,
// pero el suelo horneado (con sus charcos de luz de plataforma, ver
// groundLayer) y los fuselajes se leen como en la vista 2D nocturna,
// que es la referencia de legibilidad. El resto del balance acompana:
// hemisferica 0,3 -> 0,45 y luna 0,25 -> 0,35 en applyDayNight.
export const NIGHT_ENV_INTENSITY = 0.5;
// Intensidad del emisivo de fachada (ventanas de los edificios) de
// noche; de dia es 0.
export const NIGHT_FACADE_EMISSIVE = 0.85;
const CAM_DIST = 9000;
const MAX_ALT_Y_M = 900; // tope visual de altitud (los sobrevuelos no se van del cuadro)
const SHADOW_OFF_AIRCRAFT_OVER = 100;
// Fase 29: al hacer zoom muchos aviones cruzan el umbral de LOD en el
// mismo cuadro y cada uno arma geometria y texturas de librea nuevas
// (hasta 2048 px). Se rehacen a lo sumo estos por cuadro; el resto
// sigue con su modelo actual y le toca en los cuadros siguientes. Los
// aviones nuevos y el seleccionado no esperan.
export const MAX_REBUILDS_PER_FRAME = 8;

interface AircraftNode {
  outer: THREE.Group;
  inner: THREE.Group;
  props: THREE.Object3D[];
  // Fase 10: tren FULL (se muestra/oculta por la regla de altitud) y
  // palas de helice quietas de los turbohelices FULL.
  gear: THREE.Group | null;
  propBlades: THREE.Object3D[];
  paramsKey: string;
  heading: number;
  bank: number;
  pitch: number;
  lastSeenAt: number;
  // Fase 8.1: LOD vigente del nodo y luces (con su fase por hex).
  lod: Lod;
  // Fase 28: malla lejana de un solo draw (ver wantFar).
  far: boolean;
  phase: number;
  lights: AircraftLights;
  // Fase 8.3: factor de tamano de dibujo aplicado al grupo.
  sizeF: number;
  // Fase 12: charco de luz de plataforma bajo el avion estacionado de
  // noche (plano aditivo, hijo de outer: hereda posicion, rumbo y la
  // escala de dibujo). Se crea perezosamente la primera noche en
  // puerta y se muestra/oculta por frame.
  glow: THREE.Mesh | null;
  // Fase 12.1 (R2): ultimo estado dia/noche aplicado a la escala de
  // los sprites de luces del nodo (null = sin aplicar).
  lightsNight: boolean | null;
  // Fase 16: instante de la ultima actualizacion completa del nodo.
  // Los aviones fuera de vista se actualizan a cadencia reducida
  // (viewCulling.shouldUpdateNode): su estado es funcion pura del
  // tiempo, asi que al reentrar caen exactos con el dt acumulado.
  lastUpdateMs: number;
  // Fase 22: marca de parada vigente y cuanto pesa sobre la posicion
  // reportada (0 a 1), para entrar y salir del puesto sin saltos.
  stop: { x: number; y: number; room?: number } | null;
  park: number;
}

// Fase 16: un chunk de puntos de luz del aerodromo: todas las luces
// de UNA categoria dentro de UNA celda de la grilla de 600 m, en un
// solo THREE.Points con su esfera envolvente correcta. El culling
// de three.js es por objeto: con el set entero en un solo Points,
// el frustum no podia descartar nada y las ~8.800 luces se
// procesaban cada frame aunque la camara mirara una terminal. El
// material se comparte por categoria dentro de la placa (tamano y
// opacidad son por categoria, no por chunk).
interface LightChunk {
  cat: LightCategory;
  points: THREE.Points;
  count: number;
}

// Fase 20: un chunk de luminarias 3D: todas las de UNA categoria y
// UNA forma dentro de UNA celda de 600 m (la particion de
// lightFixtures.assignFixtures, la misma de los chunks de sprites).
// Dos InstancedMesh por chunk (postes/bases y cabezales) que comparten
// la geometria por forma y el material por categoria con toda la
// escena: el costo por chunk son dos draw calls solo cuando el chunk
// es visible Y la categoria esta dentro de su fundido de cercania.
interface FixtureChunkState {
  cat: LightCategory;
  posts: THREE.InstancedMesh;
  heads: THREE.InstancedMesh;
  count: number;
}

// Fase 16: un chunk de destelladores ALS (el rabbit). La animacion
// es funcion del tiempo absoluto y de (seq, total) por punto, asi
// que partirlos por celda no introduce deriva de fase: cada chunk
// guarda los datos de SUS puntos y se actualiza con el mismo tSec.
interface FlasherChunk {
  points: THREE.Points;
  data: { seq: number; total: number }[];
}

interface BridgeNode {
  fsm: JetBridgeFSM;
  index: number; // instancia en la capa de puentes de la placa
}

// Estado three.js de UNA placa (Fase 11): su suelo con su resolucion
// base y su rango de tiles (la histeresis de tiles es por placa, contra
// SU base), sus edificios, sus luces y sus jet bridges. Los vehiculos
// de la placa (lounges solo en IAD, camionetas en todas) viven aca
// tambien; el ServiceLayer es de la escena (tope compartido).
interface PlateState {
  icao: string;
  data: GlPlateData;
  groundMesh: THREE.Mesh | null;
  runwayMesh: RunwayMeshHandle | null;
  basePpm: number;
  tileRange: TileRange | null;
  tilesActive: boolean;
  buildingsMesh: THREE.Object3D | null;
  // Fase 16: tamano de celda de los sectores de edificios de esta
  // placa (regla adaptativa de viewCulling.chooseBuildingCellM).
  buildingCellM: number;
  // Fase 12.1 (R4): detalle de techo (unidades y parapetos) de la
  // placa. Fase 16: fusionado POR SECTOR (un grupo con una malla
  // por sector), para que el frustum lo descarte como a los muros.
  roofFittingsMesh: THREE.Group | null;
  // Fase 18: frente de la placa (marquesina del loop y postes de
  // alumbrado), un grupo con hasta dos mallas fusionadas.
  frontageMesh: THREE.Group | null;
  // Fase 10.1: los puntos estaticos van separados POR CATEGORIA
  // (tamano y fundido por escala son por categoria). Fase 16: dentro
  // de cada categoria van partidos por celda de grilla en chunks
  // (LightChunk), con UN material compartido por categoria.
  lightChunks: LightChunk[];
  // Fase 20: luminarias 3D de la placa (ver FixtureChunkState).
  fixtureChunks: FixtureChunkState[];
  lightMats: Map<LightCategory, THREE.PointsMaterial>;
  // Fase 12.2: categorias presentes, cacheadas al construir las luces
  // (updateLightStyle iteraba Object.keys por placa y por frame).
  lightCats: LightCategory[];
  flasherChunks: FlasherChunk[];
  flasherMat: THREE.PointsMaterial | null;
  papiMesh: THREE.Mesh | null;
  bridgeDefs: { key: string; standPt: Pt; anchorPt: Pt }[];
  bridges: Map<string, BridgeNode>;
  bridgeLayer: JetBridgeLayer | null;
  // Fase 35: cache del mapa de stands por clave de ESTA placa (la
  // lista de stands solo cambia con el poll; ver updatePlateBridges).
  standByKeyCache: { stands: StandInfo[] | null; map: Map<string, StandInfo> } | null;
  loungeFleet: LoungeFleet | null;
  loungeLayer: LoungeLayer | null;
  vansLayer: VansLayer | null;
  life: PlateLife | null;
}

// Vida de una placa (Fase 22): se rehace solo si cambia la geometria.
interface PlateLife {
  features: GeoFeature[];
  layer: LifeLayer;
  holds: HoldModel;
  lamps: HoldLamps;
  // Sorpresas, solo en IAD (Fase 26).
  eggs: EggLayer | null;
}

// Puntos de stands para derivar docks y rutas de servicio: los del vivo
// si ya llegaron; si no, las posiciones de estacionamiento de la
// geometria (mismo dato, sin ocupacion) alcanzan.
function plateStandPts(data: GlPlateData): { x: number; y: number }[] {
  if (data.stands.length) return data.stands;
  return data.features
    .filter((f) => f.kind === "parking_position" && f.path.length)
    .map((f) => ({ x: f.path[0][0], y: f.path[0][1] }));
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

// Material del suelo. De noche en tinta la textura ya trae la luz pintada
// (charcos de plataforma): va sin iluminar, o se oscureceria dos veces.
function groundMaterial(night: boolean, p: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  if (!INK || !night) return surface(p);
  const { roughness: _r, metalness: _m, ...rest } = p;
  return new THREE.MeshBasicMaterial(rest as THREE.MeshBasicMaterialParameters) as unknown as THREE.MeshStandardMaterial;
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
  // Fase 11: las placas de la escena (una por aeropuerto). El suelo,
  // los edificios, las luces y los puentes de cada una viven en su
  // PlateState; lo de la escena entera (aviones, camara, tiles como
  // presupuesto compartido) queda en esta clase.
  private plates: PlateState[] = [];
  // Fase 8.2: tiles de suelo de alta resolucion (ver groundTiles.ts).
  // El grupo cuelga de la escena sobre los planos base; cada tile es un
  // plano con su propia textura, generado perezosamente (maximo 1 por
  // frame) y residente segun la LRU con el tope del escalon de calidad.
  // Fase 11: la grilla es la del marco comun (las claves son de mundo,
  // disjuntas entre placas) y el tope/LRU son COMPARTIDOS por la
  // escena: el reparto entre placas lo hace allocateTiles.
  private tileGroup = new THREE.Group();
  private tileMeshes = new Map<
    string,
    { mesh: THREE.Mesh; mat: THREE.MeshStandardMaterial; tex: THREE.CanvasTexture }
  >();
  private tileLru = new TileLru();
  // Nivel fino (Fase 20): mismas colas y mallas, con LRU y geometria propias.
  private fineLru = new TileLru();
  private fineActive = false;
  private fineGeo: THREE.PlaneGeometry | null = null;
  private tileQueue: string[] = [];
  // Fase 12.2: presupuesto de tiempo de generacion de tiles (medido,
  // ver TileGenBudget), instantes de encolado (para la guarda
  // anti-inanicion), memo del ultimo conjunto objetivo (en reposo el
  // calculo de tiles no se repite por frame) y set de trabajo
  // reutilizable de updateAircraft (antes se asignaba por frame).
  private tileGen = new TileGenBudget();
  private tileQueueSince = new Map<string, number>();
  private tileTargetMemo = "";
  private seenScratch = new Set<string>();
  private tileFailed = new Set<string>();
  // Fase 12: en modo Satelital un tile sin canvas no es un fallo sino
  // una espera (la foto todavia esta bajando): se reintenta a los
  // TILE_SAT_RETRY_MS en vez de quedar marcado hasta el cambio de
  // escena.
  private tileError = false;
  private tileGeo: THREE.PlaneGeometry | null = null;
  private underMesh: THREE.Mesh;
  // Fase 10.1: los edificios llevan vertexColors (el tono por edificio
  // de buildings.buildingTint multiplica estos colores base de paleta)
  // y las paredes un mapa EMISIVO de fachada (ventanas que se prenden
  // de noche; de dia la intensidad emisiva es 0 y la pared es el color
  // solido). Se acabo el speckle como mapa difuso de la Fase 5: su
  // fondo oscuro multiplicaba la pared y dejaba la terminal como un
  // bloque marron con ruido de estatica.
  // Fase 18: el color del material de techo baja (ROOF_MATERIAL_DAY
  // de facadeTexture): medido, el techo renderizado quedaba a 0,033
  // de luminancia de la plataforma y el volumen se perdia.
  private roofMat = surface({ color: ROOF_MATERIAL_DAY, roughness: 0.95, vertexColors: true });
  // Fase 18: las terminales llevan su propia textura de techo
  // (paneles + franjas de tragaluces) sobre el mismo color.
  private roofTerminalMat = surface({ color: ROOF_MATERIAL_DAY, roughness: 0.95, vertexColors: true });
  private roofTerminalTex: THREE.Texture | null = null;
  // Fase 18: materiales del frente (marquesina y postes), propios
  // porque applyPalette los califica dia/noche como a los techos.
  private canopyMat = surface({ color: "#ded7c3", roughness: 0.85 });
  private poleMat = surface({ color: "#3f4448", roughness: 0.7, metalness: 0.35 });
  // Fase 12.1 (R3): materiales de pared POR TIPO DE FACHADA (cuatro
  // como maximo, compartidos por todos los edificios de la escena):
  // mapa difuso diurno con la estructura de la fachada (grilla de
  // ventanas, bandas de vidrio o chapa segun el tipo) y mapa emisivo
  // nocturno con las ventanas encendidas. Los edificios se fusionan
  // por tipo: a lo sumo un draw call extra por tipo presente, ningun
  // material por edificio. La textura de techo (costuras de panel)
  // va sobre roofMat, tambien compartida.
  private wallMats = new Map<FacadeKind, THREE.MeshStandardMaterial>();
  private facadeDayTex = new Map<FacadeKind, THREE.Texture>();
  private facadeNightTex = new Map<FacadeKind, THREE.Texture>();
  private roofTex: THREE.Texture | null = null;

  private wallMatFor(kind: FacadeKind): THREE.MeshStandardMaterial {
    let mat = this.wallMats.get(kind);
    if (mat) return mat;
    const day = makeFacadeDayTexture(kind);
    const nightTex = makeFacadeNightTexture(kind);
    this.facadeDayTex.set(kind, day);
    this.facadeNightTex.set(kind, nightTex);
    mat = surface({
      map: day, roughness: 0.95, vertexColors: true,
      emissive: "#ffffff", emissiveMap: nightTex, emissiveIntensity: 0,
    });
    mat.color.set(this.night ? "#8a857c" : "#ffffff");
    mat.emissiveIntensity = this.night ? NIGHT_FACADE_EMISSIVE : 0;
    this.wallMats.set(kind, mat);
    return mat;
  }
  // Fase 10.1: sprite redondo compartido de los puntos de luz (ver
  // makeLightSpriteTexture) y constantes de calificacion nocturna.
  private lightSpriteTex: THREE.Texture | null = null;
  private ink: InkPass | null = null;
  private preview: AircraftPreview | null = null;
  private route: RouteRibbon | null = null;
  private clouds: CloudRing | null = null;
  // Fase 38: capa de clima (SIGMET/PIREP), se crea siempre.
  private wx: WxLayer | null = null;
  // Fase 43: capa de radar NEXRAD (plano georreferenciado), idem.
  private radar: RadarLayer | null = null;
  private ring: THREE.Mesh;
  private aircraft = new Map<string, AircraftNode>();
  private sceneSig = "";
  private night = false;
  private disposables: { dispose(): void }[] = [];
  // Fase 6 (rendimiento): objetos reutilizados por frame (antes se
  // asignaban un Vector2, un Map y arrays nuevos en cada frame) y estado
  // de calidad/sombras.
  private scratchSize = new THREE.Vector2();
  private scratchV = new THREE.Vector3();
  private byHex = new Map<string, GlAircraftState>();
  private paramsByHexScratch = new Map<string, ModelParams>();
  private lodItemsScratch: LodItem[] = [];
  private standByHexScratch = new Map<string, { x: number; y: number; room?: number }>();
  private standHeadingByHexScratch = new Map<string, number>();
  private standByKeyScratch = new Map<string, StandInfo>();
  private svcByHexScratch = new Map<string, GlAircraftState>();
  private svcStandsScratch: StandInfo[] = [];
  // Fase 35: mas scratches del loop de frame (la auditoria de la fase
  // marco las asignaciones por frame que quedaban): items de LOD en
  // pool por indice, el Map de LODs reutilizado, el Set de stands
  // reclamados del modo con retraso, los resultados del anclaje por
  // tren de morro, las tuplas de puente, la cache del mapa de stands
  // por clave (solo se rearma si la lista de stands cambia, es decir
  // en un poll), la cache de pistas por placa y el pool de copias de
  // estado para la capa de servicio.
  private lodsScratch = new Map<string, Lod>();
  private claimedStandsScratch = new Set<string>();
  private anchorScratchA: ParkedAnchorResult = { x: 0, y: 0, snapped: false };
  private anchorScratchB: ParkedAnchorResult = { x: 0, y: 0, snapped: false };
  private anchorInputScratch: ParkedAnchorInput = {
    x: 0, y: 0, headingDeg: null, ground: true, lengthM: 0, sizeF: 1, stand: null,
  };
  private bridgeParkedScratch: Pt = [0, 0];
  private bridgeHeadScratch: Pt = [0, 0];
  private bridgeDoorScratch: Pt = [0, 0];
  private runwaysCache: { srcFeatures: GeoFeature[][]; list: GeoFeature[] } = { srcFeatures: [], list: [] };
  private svcCopyPool = new Map<string, GlAircraftState>();
  private raycaster = new THREE.Raycaster();
  private pickNdc = new THREE.Vector2();
  private qualitySig = "";
  private fpsCap = TIER_PARAMS.media.fpsCap;
  private fpsCapHigh = 60;
  private lastFpsHealthy = false;
  private standVerdictCache = new Map<string, { x: number; y: number; key: string; stop: { x: number; y: number }; heading: number | null }>();
  private lastFrameAt = 0;
  private shadowKey = "";
  // Fase 8.1: mapa de entorno para reflejos (RoomEnvironment via PMREM
  // o, si eso falla, un degradado procedural equirectangular).
  private envTex: THREE.Texture | null = null;
  private envKind: "room" | "gradient" | "none" = "none";
  private fullCount = 0;
  // Fase 16: contadores del ultimo frame para el detalle de
  // Rendimiento (puntos de luz que pasaron el frustum y aviones
  // actualizados contra totales): el ahorro se lee, no se promete.
  private lastLightPointsDrawn = 0;
  private lastAircraftUpdated = 0;
  private lastAircraftTotal = 0;
  // Fase 8.3: vehiculos de superficie (lounges de IAD, sets de
  // servicio, camionetas). Capa defensiva: si algo falla se apaga
  // (vehiclesError) y el render de aviones sigue como si no existiera.
  // Fase 11: lounges y camionetas viven por placa; el ServiceLayer es
  // unico para la escena (su tope se reparte entre las dos placas por
  // cercania al centro de la vista, como ya hacia entre stands).
  // vehicleSceneKey identifica el conjunto de placas ("KIAD",
  // "KIAD+KDCA"...): la capa se reinicia solo cuando cambia la escena,
  // no con la paleta dia/noche.
  private vehicleSceneKey: string | undefined = undefined;
  private serviceLayer: ServiceLayer | null = null;
  private vehiclesError = false;
  // Fase 9: orbita saneada vigente para el frame (se lee del bridge en
  // cada frame; ver readOrbit). Arranca en default.
  private orbit: OrbitState = { ...DEFAULT_ORBIT };
  // Fase 20: vista cenital vigente (del bridge, por frame). Con true
  // la orbita del frame es CENITAL_ORBIT y el shadow map queda fuera
  // (applyQuality lo resuelve con effectiveShadowMapSize).
  private topDown = false;
  // Fase 20: geometrias de luminaria COMPARTIDAS (una por forma y
  // parte: poste/base y cabezal) y materiales por categoria (poste
  // estandar oscuro, cabezal basico con color por instancia). Se crean
  // perezosamente y se liberan en dispose(); las placas solo aportan
  // las matrices de instancia de sus chunks.
  private fixturePostGeos = new Map<FixtureForm, THREE.BufferGeometry>();
  private fixtureHeadGeos = new Map<FixtureForm, THREE.BufferGeometry>();
  private fixtureMats = new Map<
    LightCategory,
    { post: THREE.MeshStandardMaterial; head: THREE.MeshBasicMaterial }
  >();
  // Fase 10.1: transform DIBUJADA de cada avion en tierra (centro y
  // rumbo tras el anclaje por tren de morro de parkedAnchor.ts). La
  // llena updateAircraft y la consumen los puentes (la puerta sale del
  // centro dibujado) y los sets de servicio: todo cuelga de la misma
  // posicion que se ve, no del punto crudo del ADS-B.
  private renderXforms = new Map<string, { x: number; y: number; headingDeg: number }>();

  constructor(canvas: HTMLCanvasElement, bridge: GlBridge) {
    this.bridge = bridge;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Fase 6: el shadow map NO se re-renderiza solo cada frame (ese era
    // uno de los costos grandes en la Pi: escena completa a 2048 px por
    // frame aunque nada se moviera). Se marca needsUpdate solo cuando la
    // vista, la luz o las posiciones cambiaron (ver frame()).
    this.renderer.shadowMap.autoUpdate = false;
    this.renderer.shadowMap.needsUpdate = true;

    if (INK) {
      // Tinta: color plano sin curva de tonos ni reflejos y sombra neta.
      this.renderer.toneMapping = THREE.NoToneMapping;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;
      this.ink = new InkPass();
      this.preview = new AircraftPreview();
      this.route = new RouteRibbon(this.scene);
      this.clouds = new CloudRing(this.scene);
    } else {
      this.setupEnvironment();
    }
    this.wx = new WxLayer(this.scene);
    this.radar = new RadarLayer(this.scene);

    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 100, 26000);
    this.camera.layers.enable(NO_OUTLINE_LAYER);
    this.hemi = new THREE.HemisphereLight("#cfe5ff", "#5a6a4a", 1.1);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight("#fff2dd", 2.4);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    // El bias va en profundidad normalizada: -0,2 eran ~3 km y ninguna
    // sombra llegaba a verse. La clasica queda como estaba.
    this.sun.shadow.bias = INK ? -0.00004 : -0.2;
    this.sun.shadow.normalBias = INK ? 0.4 : 1.5;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    // Fase 39: el plano de pasto es unitario y se escala a la escena en
    // layoutBackdrop() (antes: 140 x 140 km fijos para cualquier
    // aeropuerto, un mundo gigante sin nada que mirar).
    const underGeo = new THREE.PlaneGeometry(1, 1);
    this.underMesh = new THREE.Mesh(
      underGeo,
      surface({ color: "#749c49", roughness: 1 })
    );
    this.underMesh.rotation.x = -Math.PI / 2;
    this.underMesh.position.y = -0.6;
    this.underMesh.layers.set(NO_OUTLINE_LAYER);
    this.scene.add(this.underMesh);
    this.disposables.push(underGeo);

    this.tileGroup.visible = false;
    this.scene.add(this.tileGroup);

    const ringGeo = new THREE.RingGeometry(0.86, 1, 48);
    this.ring = new THREE.Mesh(
      ringGeo,
      new THREE.MeshBasicMaterial({ color: "#ffd54a", side: THREE.DoubleSide, depthWrite: false })
    );
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.4;
    this.ring.layers.set(NO_OUTLINE_LAYER);
    this.ring.visible = false;
    this.scene.add(this.ring);
    this.disposables.push(ringGeo);
  }

  // Entorno para reflejos (Fase 8.1): RoomEnvironment de three via
  // PMREM (sin archivos HDR, todo procedural). Si algo falla, cae a un
  // degradado cielo/horizonte/suelo generado en canvas como textura
  // equirectangular. envMapIntensity queda bajo (0.35-0.6) en los
  // materiales: es un brillo sutil, no un espejo.
  private setupEnvironment(): void {
    try {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const tex = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
      pmrem.dispose();
      this.envTex = tex;
      this.envKind = "room";
      this.scene.environment = tex;
      return;
    } catch (err) {
      console.warn("[Aeropuertitos] RoomEnvironment no disponible, entorno degradado:", err);
    }
    try {
      const c = document.createElement("canvas");
      c.width = 512;
      c.height = 256;
      const ctx = c.getContext("2d")!;
      const g = ctx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, "#9db8d6");
      g.addColorStop(0.48, "#dfe4da");
      g.addColorStop(0.52, "#8b9077");
      g.addColorStop(1, "#565d49");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 512, 256);
      const tex = new THREE.CanvasTexture(c);
      tex.mapping = THREE.EquirectangularReflectionMapping;
      tex.colorSpace = THREE.SRGBColorSpace;
      this.envTex = tex;
      this.envKind = "gradient";
      this.scene.environment = tex;
    } catch {
      this.envKind = "none";
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastT = performance.now();
    const loop = () => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      // Fase 6: tope de FPS del escalon de calidad (30 en Media/Baja).
      // Los datos de aviacion no necesitan 60 fps y en la Pi cada frame
      // WebGL a pantalla completa es fill-rate puro.
      const nowMs = performance.now();
      const cap = this.lastFpsHealthy ? this.fpsCapHigh : this.fpsCap;
      if (cap > 0 && nowMs - this.lastFrameAt < 1000 / cap - 1) return;
      this.lastFrameAt = nowMs;
      try {
        this.frame();
        // Fase 12.2: el aviso lleva la duracion real del frame para
        // el medidor (fps + ms) y para el presupuesto de tiles.
        const durMs = performance.now() - nowMs;
        this.tileGen.noteFrame(durMs);
        this.bridge.onFrame?.(durMs);
        this.lastFpsHealthy = durMs < 12;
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
    for (const node of this.aircraft.values()) {
      this.scene.remove(node.outer);
      disposeAircraftLights(node.lights);
    }
    this.aircraft.clear();
    if (this.envTex) {
      this.envTex.dispose();
      this.envTex = null;
      this.scene.environment = null;
    }
    this.ink?.dispose();
    this.preview?.dispose();
    this.route?.dispose();
    this.clouds?.dispose();
    this.wx?.dispose();
    this.radar?.dispose();
    this.disposePlates(true);
    this.clearVehicles();
    this.clearTiles();
    if (this.tileGeo) {
      this.tileGeo.dispose();
      this.tileGeo = null;
      this.fineGeo?.dispose();
      this.fineGeo = null;
    }
    for (const d of this.disposables) {
      try { d.dispose(); } catch { /* ya liberado */ }
    }
    this.disposables = [];
    disposeAircraftCaches();
    this.roofMat.dispose();
    this.roofTex?.dispose();
    this.roofTerminalMat.dispose();
    this.roofTerminalTex?.dispose();
    this.canopyMat.dispose();
    this.poleMat.dispose();
    for (const mat of this.wallMats.values()) mat.dispose();
    for (const tex of this.facadeDayTex.values()) tex.dispose();
    for (const tex of this.facadeNightTex.values()) tex.dispose();
    this.roofFittingsMat.dispose();
    this.lightSpriteTex?.dispose();
    // Fase 20: geometrias y materiales compartidos de luminarias.
    for (const g of this.fixturePostGeos.values()) g.dispose();
    for (const g of this.fixtureHeadGeos.values()) g.dispose();
    this.fixturePostGeos.clear();
    this.fixtureHeadGeos.clear();
    for (const m of this.fixtureMats.values()) {
      m.post.dispose();
      m.head.dispose();
    }
    this.fixtureMats.clear();
    (this.underMesh.material as THREE.Material).dispose();
    (this.ring.material as THREE.Material).dispose();
    this.renderer.dispose();
  }

  // ---------- calidad (Fase 6) ----------

  // Aplica los parametros del escalon vigente solo cuando cambian:
  // pixelRatio, tamanio/existencia del shadow map y tope de FPS. Al
  // cambiar la resolucion de textura se invalida la escena para que el
  // suelo se regenere con el nuevo tope.
  private applyQuality(): void {
    const q = this.bridge.getQuality();
    // Fase 20: en cenital el shadow map no corre (regla pura de
    // perfBudget): el tamanio efectivo manda en la firma y en las
    // ramas de abajo, asi entrar/salir de la cenital reaplica por el
    // mismo camino que un cambio de escalon.
    const shadowSize = effectiveShadowMapSize(q.shadowMapSize, this.topDown);
    const sig = [
      q.pixelRatioCap, shadowSize, q.fpsCap, q.groundTextureMaxPx,
      q.fullLodCap, q.envReflections, q.strobes, q.groundTileCap,
      q.serviceCap, q.loungeRaise,
      // Fase 12.2: los presupuestos nuevos tambien disparan reaplicado
      // (el factor de sprites entra por frame en updateLightStyle,
      // pero el presupuesto de texturas y el capado de liveries
      // conviene aplicarlos aca, una sola vez por cambio).
      q.lightPointScale, q.textureCacheMB, q.liverySideMaxPx, q.inkSamples, q.inkDprFloor,
    ].join("|");
    if (sig === this.qualitySig) return;
    this.qualitySig = sig;
    // Fase 12.2: presupuesto en MB de la cache de texturas de
    // liveries del escalon (desaloja de inmediato si bajo).
    try { setLiveryTextureBudgetMB(q.textureCacheMB); } catch { /* defensivo */ }
    // Fase 8.1: reflejos de entorno segun el escalon (Baja los apaga).
    if (this.envTex) {
      this.scene.environment = q.envReflections ? this.envTex : null;
    }
    this.fpsCap = q.fpsCap;
    this.fpsCapHigh = q.fpsCap >= 60 && q.inkSamples >= 4 ? 120 : q.fpsCap;
    if (this.ink) this.ink.setSamples(q.inkSamples);
    // Tinta: el piso de DPR sale del escalon (Alta 2, Media 1.5, Baja 1).
    const floor = INK ? q.inkDprFloor : 1;
    const pr = Math.min(Math.max(window.devicePixelRatio || 1, floor), q.pixelRatioCap);
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    if (shadowSize <= 0) {
      if (this.renderer.shadowMap.enabled) {
        this.renderer.shadowMap.enabled = false;
        this.sun.castShadow = false;
        this.scene.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
          if (Array.isArray(m)) m.forEach((x) => (x.needsUpdate = true));
          else if (m) m.needsUpdate = true;
        });
      }
    } else {
      if (!this.renderer.shadowMap.enabled) {
        this.renderer.shadowMap.enabled = true;
        this.sun.castShadow = true;
        this.scene.traverse((o) => {
          const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
          if (Array.isArray(m)) m.forEach((x) => (x.needsUpdate = true));
          else if (m) m.needsUpdate = true;
        });
      }
      if (this.sun.shadow.mapSize.x !== shadowSize) {
        if (this.sun.shadow.map) {
          this.sun.shadow.map.dispose();
          this.sun.shadow.map = null;
        }
        this.sun.shadow.mapSize.set(shadowSize, shadowSize);
      }
      this.renderer.shadowMap.needsUpdate = true;
      this.shadowKey = "";
    }
    // Fase 32: aca se vaciaba sceneSig y cada cambio de calidad rearmaba
    // la escena entera (~1 s). La calidad automatica cambia sola cada
    // pocos segundos (alivio por fps), y ese segundo congelado bajaba los
    // fps, que volvian a cambiar la calidad: un rearmado cada ~8 s, con
    // zoom o sin el. Nada de lo de arriba necesita rearmar: sombras,
    // densidad de pixel, reflejos y topes se aplican en el lugar.
  }

  // Fase 12.2: estadisticas del renderer vivo para el detalle de
  // Rendimiento del panel. renderer.info se lee DESPUES del render
  // (autoReset deja los contadores del ultimo render); la memoria
  // (texturas/geometrias) es acumulada del contexto. Sin GL no hay
  // nada que leer: App muestra "-" en el motor 2D.
  getPerfStats(): PerfStats | null {
    try {
      const info = this.renderer.info; // en tinta suma los pases del frame
      this.lastLightPointsDrawn = this.countVisibleLights();
      return {
        fps: 0,
        frameMs: 0,
        tier: "media",
        reliefLevel: 0,
        dpr: this.renderer.getPixelRatio(),
        drawCalls: info.render.calls,
        triangles: info.render.triangles,
        textures: info.memory.textures,
        geometries: info.memory.geometries,
        lightPointsDrawn: this.lastLightPointsDrawn,
        aircraftUpdated: this.lastAircraftUpdated,
        aircraftTotal: this.lastAircraftTotal,
      };
    } catch {
      return null;
    }
  }

  // Picking por raycast (Fase 6): el click se resuelve contra los modelos
  // 3D reales, no contra anclas proyectadas. Los clicks son raros, asi que
  // el costo del raycast es irrelevante. Devuelve el hex o null.
  pick(clientX: number, clientY: number): string | null {
    try {
      const W = window.innerWidth;
      const H = window.innerHeight;
      this.pickNdc.set((clientX / W) * 2 - 1, -(clientY / H) * 2 + 1);
      this.raycaster.setFromCamera(this.pickNdc, this.camera);
      const groups: THREE.Object3D[] = [];
      for (const node of this.aircraft.values()) groups.push(node.outer);
      if (!groups.length) return null;
      const hits = this.raycaster.intersectObjects(groups, true);
      for (const hit of hits) {
        let o: THREE.Object3D | null = hit.object;
        while (o) {
          const hex = (o.userData as { hex?: string }).hex;
          if (hex) return hex;
          o = o.parent;
        }
      }
      return null;
    } catch {
      return null;
    }
  }

  // Fase 38: picking de clima, el mismo raycast contra las mallas
  // pickables de la capa (rellenos SIGMET y discos PIREP).
  pickWeather(clientX: number, clientY: number): string | null {
    try {
      if (!this.wx) return null;
      const targets = this.wx.pickables();
      if (!targets.length) return null;
      const W = window.innerWidth;
      const H = window.innerHeight;
      this.pickNdc.set((clientX / W) * 2 - 1, -(clientY / H) * 2 + 1);
      this.raycaster.setFromCamera(this.pickNdc, this.camera);
      const hits = this.raycaster.intersectObjects(targets, false);
      for (const hit of hits) {
        const id = (hit.object.userData as { wxId?: string }).wxId;
        if (id) return id;
      }
      return null;
    } catch {
      return null;
    }
  }

  // ---------- escena por placas (Fase 11) ----------

  private rebuildIfNeeded(): void {
    const data = this.bridge.getPlates();
    const night = this.bridge.getNight();
    // Always bake the base ground plate at sharp alta resolution (regional plates
    // are capped separately inside buildGround) so a momentary autoPerf dip during
    // airport switching never leaves a blurry base plate behind.
    const texMax = TIER_PARAMS.alta.groundTextureMaxPx;
    // Los datos de cada placa se refrescan SIEMPRE (los stands llegan
    // con el poll en vivo y los puentes/vehiculos los leen por frame);
    // la firma de abajo decide solo el rearmado de meshes.
    for (const ps of this.plates) {
      const d = data.find((p) => p.icao === ps.icao);
      if (d) ps.data = d;
    }
    // Fase 32: el tope de textura del escalon de calidad ya no esta en la
    // firma. Al cambiar de escalon (la calidad automatica sube o baja
    // segun los fps) se rearmaba la escena entera: ~1 s congelado (960 ms
    // de rearmado mas ~470 ms del primer render) justo en medio del zoom.
    // La base conserva la resolucion con que se armo hasta el proximo
    // cambio real de escena; de cerca mandan los tiles.
    const sig = [
      data.map((p) => `${p.icao}:${p.features.length}:${p.lights.length}`).join("/"),
      night,
    ].join("|");
    if (sig === this.sceneSig) return;
    this.sceneSig = sig;
    this.night = night;
    // Fase 10: ventanillas encendidas de los modelos FULL al caer la
    // noche (intensidad del emisivo en los materiales de banda).
    setNightWindows(night);
    // Fase 8.3/11: la capa de vehiculos se reinicia solo cuando cambia
    // el conjunto de placas (la escena), no con la paleta dia/noche
    // (eso resetearia los tiempos de estacionado y el ciclo de los
    // lounges dos veces al dia). Sin cambio de escena, los vehiculos
    // de cada placa se TRASPASAN al PlateState nuevo.
    const sceneKey = data.map((p) => p.icao).join("+");
    const sceneChanged = sceneKey !== this.vehicleSceneKey;
    if (sceneChanged) {
      this.vehicleSceneKey = sceneKey;
      try { this.serviceLayer?.dispose(); } catch { /* defensivo */ }
      this.serviceLayer = null;
    }
    const carry = new Map<string, Pick<PlateState, "loungeFleet" | "loungeLayer" | "vansLayer" | "life">>();
    if (!sceneChanged) {
      for (const p of this.plates) {
        carry.set(p.icao, {
          loungeFleet: p.loungeFleet,
          loungeLayer: p.loungeLayer,
          vansLayer: p.vansLayer,
          life: p.life,
        });
      }
    }
    // Fase 8.2: un cambio de escena invalida los tiles. Fase 32: solo si
    // cambia lo que dibujan (geometria o dia/noche). Antes los borraba
    // tambien el escalon de calidad (tope de textura) o la llegada de las
    // luces NASR: al subir de Media a Alta el detalle del suelo
    // desaparecia y se volvia a generar entero.
    const tileSig = [data.map((p) => `${p.icao}:${p.features.length}`).join("/"), night].join("|");
    if (tileSig !== this.tileSig) {
      this.tileSig = tileSig;
      this.clearTiles();
    } else {
      this.tileTargetMemo = "";
    }
    this.tileError = false;
    this.disposePlates(sceneChanged);
    // Edificios: modo por escena segun el combinado (ver plates.ts).
    const flat =
      // Fase 30: las casas de barrio van en su propia malla barata y no cuentan.
      buildingsMode(data.reduce((n, p) => n + p.buildings.filter((b) => !isHouse(b.feature)).length, 0)) === "flat";
    this.plates = data.map((d) => {
      const plate = this.buildPlate(d, night, texMax, data.length, flat);
      const c = carry.get(d.icao);
      if (c) {
        plate.loungeFleet = c.loungeFleet;
        plate.loungeLayer = c.loungeLayer;
        plate.vansLayer = c.vansLayer;
        plate.life = c.life;
      }
      return plate;
    });
    this.applyPalette(night);
    const sceneExtents = this.plates.flatMap((p) => groundExtent(p.data.features) ?? []);
    this.layoutBackdrop(sceneExtents);
    this.clouds?.set(sceneExtents, night);
  }

  // Fase 39: el plano de pasto bajo la escena se estira hasta el rect
  // de fondo de la escena vigente (marco + expansión de backdropRect)
  // y nada más: fuera de ahí la vista cae al color de fondo de la
  // escena, el mismo pasto plano. El anillo de nubes se dimensiona con
  // el mismo rect en su propio set() (fieldMarks.ts).
  private layoutBackdrop(extents: GroundExtent[]): void {
    const frame = sceneFrame(extents);
    if (!frame) return;
    const bd = backdropRect(frame);
    this.underMesh.scale.set(bd.maxX - bd.minX, bd.maxY - bd.minY, 1);
    this.underMesh.position.set(
      (bd.minX + bd.maxX) / 2,
      -0.6,
      -(bd.minY + bd.maxY) / 2
    );
  }

  private buildPlate(
    data: GlPlateData,
    night: boolean,
    texMax: number,
    plateCount: number,
    flat: boolean
  ): PlateState {
    const plate: PlateState = {
      icao: data.icao,
      data,
      groundMesh: null,
      runwayMesh: null,
      basePpm: 0,
      tileRange: null,
      tilesActive: false,
      buildingsMesh: null,
      buildingCellM: 0,
      roofFittingsMesh: null,
      frontageMesh: null,
      lightChunks: [],
      fixtureChunks: [],
      lightMats: new Map(),
      lightCats: [],
      flasherChunks: [],
      flasherMat: null,
      papiMesh: null,
      bridgeDefs: [],
      bridges: new Map(),
      bridgeLayer: null,
      standByKeyCache: null,
      loungeFleet: null,
      loungeLayer: null,
      vansLayer: null,
      life: null,
    };
    this.buildGround(plate, night, texMax, plateCount);
    const rw = buildRunwayMeshes(
      plate.data.features,
      night,
      this.renderer.capabilities.getMaxAnisotropy()
    );
    if (rw) {
      this.scene.add(rw.group);
      plate.runwayMesh = rw;
    }
    this.buildBuildings(plate, flat);
    this.buildLights(plate);
    this.buildBridgeDefs(plate);
    return plate;
  }

  private disposePlate(plate: PlateState, withVehicles: boolean): void {
    if (plate.groundMesh) {
      this.scene.remove(plate.groundMesh);
      for (const o of [plate.groundMesh, ...plate.groundMesh.children] as THREE.Mesh[]) o.geometry.dispose();
      for (const o of plate.groundMesh.children as THREE.Mesh[]) (o.material as THREE.Material).dispose();
      (plate.groundMesh.material as THREE.MeshStandardMaterial).map?.dispose();
      (plate.groundMesh.material as THREE.Material).dispose();
      plate.groundMesh = null;
    }
    if (plate.runwayMesh) {
      this.scene.remove(plate.runwayMesh.group);
      plate.runwayMesh.dispose();
      plate.runwayMesh = null;
    }
    if (plate.buildingsMesh) {
      this.scene.remove(plate.buildingsMesh);
      plate.buildingsMesh.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
      });
      plate.buildingsMesh = null;
    }
    if (plate.roofFittingsMesh) {
      this.scene.remove(plate.roofFittingsMesh);
      plate.roofFittingsMesh.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
      });
      plate.roofFittingsMesh = null;
    }
    if (plate.frontageMesh) {
      this.scene.remove(plate.frontageMesh);
      plate.frontageMesh.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).geometry.dispose();
      });
      plate.frontageMesh = null;
    }
    // Fase 16: las geometrias son por chunk; los materiales, uno por
    // categoria (compartido entre chunks) y uno de destelladores.
    for (const chunk of plate.lightChunks) {
      this.scene.remove(chunk.points);
      chunk.points.geometry.dispose();
    }
    plate.lightChunks = [];
    // Fase 20: las luminarias liberan solo sus buffers de instancia
    // (InstancedMesh.dispose): geometria y materiales son compartidos
    // de la escena y viven hasta el dispose del renderer.
    for (const chunk of plate.fixtureChunks) {
      this.scene.remove(chunk.posts);
      this.scene.remove(chunk.heads);
      chunk.posts.dispose();
      chunk.heads.dispose();
    }
    plate.fixtureChunks = [];
    for (const mat of plate.lightMats.values()) mat.dispose();
    plate.lightMats.clear();
    plate.lightCats = [];
    for (const chunk of plate.flasherChunks) {
      this.scene.remove(chunk.points);
      chunk.points.geometry.dispose();
    }
    plate.flasherChunks = [];
    if (plate.flasherMat) {
      plate.flasherMat.dispose();
      plate.flasherMat = null;
    }
    if (plate.papiMesh) {
      this.scene.remove(plate.papiMesh);
      plate.papiMesh.geometry.dispose();
      (plate.papiMesh.material as THREE.Material).dispose();
      plate.papiMesh = null;
    }
    plate.bridgeLayer?.dispose();
    plate.bridgeLayer = null;
    plate.bridges.clear();
    plate.bridgeDefs = [];
    if (withVehicles) {
      this.clearPlateVehicles(plate);
      this.clearLife(plate);
    }
  }

  private disposePlates(withVehicles: boolean): void {
    for (const p of this.plates) this.disposePlate(p, withVehicles);
    this.plates = [];
  }

  private buildGround(
    plate: PlateState,
    night: boolean,
    texMax: number,
    plateCount: number
  ): void {
    const extent = groundExtent(plate.data.features);
    if (!extent) return;
    // Fase 11: con mas de una placa, cada base se capa a 2048 px (ver
    // baseTextureMaxPx): dos texturas de 4096 residentes en la Pi
    // serian memoria de GPU sin beneficio visible en la vista amplia.
    const maxPx = baseTextureMaxPx(texMax, plateCount);
    const plan = texturePlan(extent, maxPx);
    const canvas = this.bridge.renderGroundCanvas(night, extent, maxPx);
    if (!canvas) return;
    // Fase 8.2: la resolucion de esta base manda la histeresis de los
    // tiles DE ESTA PLACA, y su extension acota su grilla (fuera no se
    // generan tiles: serian pasto puro sin informacion). Se publica
    // solo si la base existe: sin plano base no hay tiles flotando
    // sobre el pasto.
    plate.basePpm = plan.ppm;
    plate.tileRange = tileRangeForRect(extent);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());
    const geo = new THREE.PlaneGeometry(plan.widthM, plan.heightM);
    const mat = groundMaterial(this.night, { map: tex, roughness: 1, metalness: 0 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.layers.set(NO_OUTLINE_LAYER);
    mesh.rotation.x = -Math.PI / 2;
    // El plano three (X este, Z sur) con la textura del render 2D: el
    // canvas 2D tiene el norte arriba; tras rotar -90 en X, el borde
    // superior de la textura (v=1) queda hacia -Z (norte). Centro en el
    // centro de la extension, con Z = -centroY. En Regional la
    // extension ya viene en el marco comun: la placa cae en su sitio.
    mesh.position.set(plan.centerX, 0, -plan.centerY);
    mesh.receiveShadow = true;
    // Fase 24: fuera de la textura el rio sigue, plano, bajo las nubes.
    if (INK) {
      const pal = night ? INK_NIGHT : INK_DAY;
      for (const [kind, color, z] of [["water", pal.water, -0.4], ["land", pal.grass, -0.2]] as const) {
        const shapes = plate.data.features
          .filter((f) => f.kind === kind && f.polygon && f.path.length > 3)
          .map((f) => new THREE.Shape(f.path.map(([x, y]) => new THREE.Vector2(x - plan.centerX, y - plan.centerY))));
        if (!shapes.length) continue;
        const far = new THREE.Mesh(new THREE.ShapeGeometry(shapes), groundMaterial(night, { color, roughness: 1, metalness: 0 }));
        far.layers.set(NO_OUTLINE_LAYER);
        far.position.z = z;
        mesh.add(far);
      }
    }
    this.scene.add(mesh);
    plate.groundMesh = mesh;
  }

  // ---------- tiles de suelo de alta resolucion (Fase 8.2) ----------

  private tileSig = "";

  private clearTiles(): void {
    for (const { mesh, mat, tex } of this.tileMeshes.values()) {
      this.tileGroup.remove(mesh);
      mat.dispose();
      tex.dispose();
    }
    this.tileMeshes.clear();
    this.tileLru.clear();
    this.fineLru.clear();
    this.fineActive = false;
    this.tileQueue = [];
    this.tileQueueSince.clear();
    this.tileTargetMemo = "";
    this.tileFailed.clear();
    for (const p of this.plates) p.tilesActive = false;
    this.tileGroup.visible = false;
  }

  private evictTile(key: string): void {
    const entry = this.tileMeshes.get(key);
    if (!entry) return;
    this.tileGroup.remove(entry.mesh);
    entry.mat.dispose();
    entry.tex.dispose();
    this.tileMeshes.delete(key);
    this.tileLru.remove(key);
    this.fineLru.remove(key);
  }

  // Fase 39: guarda dura de la grilla. Un tile solo existe si su índice
  // cae dentro del rango de alguna placa (el rango sale de la extensión
  // con detalle en buildGround): fuera de ahí no hay textura que valga
  // la pena generar, así la cola venga de allocateTiles o de cualquier
  // llamador futuro. La asignación ya filtraba por estos rangos; esta
  // guarda hace el límite imposible de saltear en el punto de gasto.
  private tileKeyAllowed(key: string): boolean {
    const fine = key.startsWith(FINE_PREFIX);
    const parsed = parseTileKey(fine ? key.slice(FINE_PREFIX.length) : key);
    if (!parsed) return false;
    for (const p of this.plates) {
      if (!p.tileRange) continue;
      const r = fine ? fineRange(p.tileRange) : p.tileRange;
      if (parsed.i >= r.i0 && parsed.i <= r.i1 && parsed.j >= r.j0 && parsed.j <= r.j1) {
        return true;
      }
    }
    return false;
  }

  // Genera UN tile: pide al bridge el canvas de su rectangulo expandido
  // por el sangrado y lo monta como plano sobre la base. Cualquier fallo
  // marca la clave como fallida (no se reintenta hasta el proximo cambio
  // de escena) y la base sigue visible debajo: nunca un hueco.
  private generateTile(key: string): void {
    const fine = key.startsWith(FINE_PREFIX);
    const parsed = parseTileKey(fine ? key.slice(FINE_PREFIX.length) : key);
    if (!parsed) return;
    if (!this.tileKeyAllowed(key)) {
      this.tileFailed.add(key);
      return;
    }
    const size = fine ? FINE_TILE_SIZE_M : TILE_SIZE_M;
    const bleed = fine ? FINE_TILE_BLEED_M : TILE_BLEED_M;
    try {
      const rect = tileRect(parsed.i, parsed.j, size);
      const plan = fine ? tileCanvasPlan(size, bleed, FINE_TILE_PPM) : tileCanvasPlan();
      const canvas = this.bridge.renderGroundCanvasRegion(
        this.night,
        expandRect(rect, bleed),
        plan.ppm
      );
      if (!canvas) {
        this.tileFailed.add(key);
        return;
      }
      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = Math.min(16, this.renderer.capabilities.getMaxAnisotropy());
      const uv = tileUvTransform(size, bleed);
      tex.repeat.set(uv.repeat, uv.repeat);
      tex.offset.set(uv.offset, uv.offset);
      const mat = groundMaterial(this.night, {
        map: tex,
        roughness: 1,
        metalness: 0,
        polygonOffset: true,
        polygonOffsetFactor: fine ? -3 : -2,
        polygonOffsetUnits: fine ? -3 : -2,
      });
      if (!this.tileGeo) this.tileGeo = new THREE.PlaneGeometry(TILE_SIZE_M, TILE_SIZE_M);
      if (fine && !this.fineGeo) this.fineGeo = new THREE.PlaneGeometry(FINE_TILE_SIZE_M, FINE_TILE_SIZE_M);
      const mesh = new THREE.Mesh(fine ? this.fineGeo! : this.tileGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(
        (rect.minX + rect.maxX) / 2,
        fine ? FINE_TILE_Y_OFFSET_M : TILE_Y_OFFSET_M,
        -(rect.minY + rect.maxY) / 2
      );
      mesh.receiveShadow = true;
      mesh.layers.set(NO_OUTLINE_LAYER);
      this.tileGroup.add(mesh);
      this.tileMeshes.set(key, { mesh, mat, tex });
      (fine ? this.fineLru : this.tileLru).touch(key);
    } catch {
      this.tileFailed.add(key);
    }
  }

  // Por frame: decide si los tiles estan activos (histeresis contra la
  // resolucion de la base), encola los que faltan para la huella visible
  // y genera a lo sumo UNO (el render 2D de un tile es trabajo de CPU:
  // repartirlo en frames evita tirones al hacer zoom). Debajo siempre
  // queda la textura base, asi que un tile que todavia no llego no se
  // nota como hueco, solo como zona menos nitida por unos frames.
  // Fase 11: la histeresis es POR PLACA (cada base tiene su resolucion:
  // en Regional la de IAD es mas gruesa que la de DCA y pide tiles
  // antes), pero el tope de residencia y la LRU son de la ESCENA: el
  // reparto entre placas lo hace allocateTiles por distancia al centro
  // de la huella (la placa cercana se sirve primero).
  private updateTiles(view: ViewState, footprint: GroundExtent): void {
    if (this.tileError) return;
    try {
      const cap = this.bridge.getQuality().groundTileCap;
      for (const p of this.plates) {
        p.tilesActive =
          cap > 0 && p.basePpm > 0 && p.tileRange !== null
            ? nextTilesActive(p.tilesActive, view.scale, p.basePpm)
            : false;
      }
      const ranges: TileRange[] = [];
      for (const p of this.plates) {
        if (p.tilesActive && p.tileRange) ranges.push(p.tileRange);
      }
      if (!ranges.length) {
        this.tileGroup.visible = false;
        this.tileQueue = [];
        this.tileQueueSince.clear();
        this.tileTargetMemo = "";
        return;
      }
      // Huella visible sobre el suelo: la calcula frame() con la
      // proyeccion de orbita (cameraOrbit.groundFootprintRect). Fase 9:
      // con acimut libre la huella real es un ROMBO (las esquinas de
      // pantalla proyectadas al suelo); usar la caja alineada clasica
      // dejaria las esquinas de la pantalla sin tiles al girar. La caja
      // envolvente del rombo es conservadora (puede pedir un anillo de
      // tiles de mas, nunca de menos) y en default coincide con la
      // huella de siempre.
      //
      // Fase 12.2: allocateTiles ordena y asigna arrays por llamada;
      // en reposo (misma huella cuantizada, misma escala, mismo tope
      // y mismas placas activas) el conjunto objetivo no cambia y el
      // calculo se salta entero: el memo corta las asignaciones por
      // frame del estado estacionario. La generacion y el desalojo
      // siguen corriendo por frame (la cola puede tener trabajo).
      const memoKey = [
        Math.round(footprint.minX / 50), Math.round(footprint.minY / 50),
        Math.round(footprint.maxX / 50), Math.round(footprint.maxY / 50),
        Math.round(view.scale * 2000), cap,
        ranges.map((r) => `${r.i0},${r.i1},${r.j0},${r.j1}`).join(";"),
        this.tileMeshes.size,
      ].join("|");
      const memoHit =
        memoKey === this.tileTargetMemo &&
        this.tileQueue.length === 0;
      if (!memoHit) {
        const coarse = allocateTiles(footprint, ranges, cap);
        this.fineActive = INK && nextFineActive(this.fineActive, view.scale);
        const fineCap = this.fineActive ? Math.max(FINE_MIN_CAP, Math.floor(cap * FINE_CAP_SHARE)) : 0;
        // El memo cuantiza la huella a 50 m: 30 m de aire evitan franjas.
        // Los finos van primero: el anillo grueso puede esperar.
        const target = allocateTiles(expandRect(footprint, 30), ranges.map(fineRange), fineCap, FINE_TILE_SIZE_M, 0)
          .map((k) => FINE_PREFIX + k)
          .concat(coarse);
        const targetSet = new Set(target);
        this.tileQueue = this.tileQueue.filter((k) => !k.startsWith(FINE_PREFIX) || targetSet.has(k));
        this.tileGroup.visible = this.tileMeshes.size > 0 || target.length > 0;
        const nowMs = performance.now();
        for (const key of target) {
          if (this.tileMeshes.has(key)) {
            (key.startsWith(FINE_PREFIX) ? this.fineLru : this.tileLru).touch(key);
          } else if (!this.tileFailed.has(key) && !this.tileQueue.includes(key)) {
            this.tileQueue.push(key);
            this.tileQueueSince.set(key, nowMs);
          }
        }
        // Desalojo LRU por encima del tope del escalon, protegiendo el
        // conjunto vigente. Los residentes fuera de la huella quedan
        // visibles (al panear aparecen al instante) hasta que el tope
        // obliga a soltarlos.
        for (const key of this.tileLru.evictable(cap, targetSet)) {
          this.evictTile(key);
        }
        for (const key of this.fineLru.evictable(fineCap, targetSet)) this.evictTile(key);
        // El memo solo vale si no quedo trabajo encolado: con cola, el
        // proximo frame reevalua.
        this.tileTargetMemo = this.tileQueue.length === 0 ? memoKey : "";
      }
      // Generacion con presupuesto de TIEMPO (Fase 12.2): la regla
      // vieja era 1 tile por frame, pero un tile cuesta decenas de ms
      // en una CPU debil y eso era una fabrica de tirones al panear.
      // Ahora TileGenBudget decide segun el costo medido de los tiles
      // anteriores y la duracion del ultimo frame; la clave mas vieja
      // de la cola marca la espera para la guarda anti-inanicion.
      if (this.tileQueue.length) {
        const nowMs = performance.now();
        let oldestWait = 0;
        for (const key of this.tileQueue) {
          const since = this.tileQueueSince.get(key);
          if (since !== undefined) oldestWait = Math.max(oldestWait, nowMs - since);
        }
        let allowance = this.tileGen.allowance(oldestWait);
        while (allowance > 0 && this.tileQueue.length) {
          const key = this.tileQueue.shift()!;
          this.tileQueueSince.delete(key);
          if (this.tileMeshes.has(key)) continue;
          const t0 = performance.now();
          this.generateTile(key);
          this.tileGen.noteGeneration(performance.now() - t0);
          allowance--;
        }
        // Claves que salieron de la cola sin generarse (ya residentes
        // o fallidas) no dejan entradas huerfanas en el mapa de espera.
        if (this.tileQueue.length === 0) this.tileQueueSince.clear();
      }
    } catch (err) {
      // Los tiles son un realce de nitidez, nunca un requisito: ante un
      // error inesperado se apagan hasta el proximo cambio de escena y
      // la vista sigue con la textura base.
      console.warn("[Aeropuertitos] Tiles de suelo desactivados por error:", err);
      this.tileError = true;
      this.clearTiles();
    }
  }

  private buildBuildings(plate: PlateState, flat: boolean): void {
    let buildings = plate.data.buildings;
    const ground = INK ? groundExtent(plate.data.features) : null;
    // Tinta: fuera de la textura de suelo no hay calles ni lotes, y los
    // edificios sueltos quedaban flotando sobre el pasto.
    if (ground) {
      buildings = buildings.filter((b) => insideCloudClear(ground, b.cx, b.cy));
    }
    if (!buildings.length) return;
    if (!this.roofTex) {
      this.roofTex = makeRoofTexture();
      this.roofMat.map = this.roofTex;
      this.roofMat.needsUpdate = true;
    }
    if (!this.roofTerminalTex) {
      this.roofTerminalTex = makeRoofTerminalTexture();
      this.roofTerminalMat.map = this.roofTerminalTex;
      this.roofTerminalMat.needsUpdate = true;
    }
    // Fase 12.1 (R3): cada edificio se clasifica por tipo de fachada
    // y los extruidos se fusionan, cada grupo con su material de
    // pared texturado. Fase 16: la fusion es por SECTOR de grilla y
    // tipo (celda adaptativa de chooseBuildingCellM), para que el
    // frustum descarte los sectores fuera de vista. Fase 18: la
    // coleccion de geometrias (alturas por clase con piso de
    // terminal, espina central de las terminales grandes fusionada
    // en el mismo grupo, tono por edificio) vive en
    // gl/buildingGeos.ts, pura y testeable sin WebGL; aca solo se
    // fusiona y se viste cada grupo con sus materiales. Las
    // terminales llevan la textura de techo con tragaluces.
    if (INK && !flat) buildings = this.buildHeroMeshes(plate, buildings);
    const { cellM, groups } = collectBuildingGeos(buildings, plateStandPts(plate.data), flat);
    plate.buildingCellM = cellM;
    if (!groups.length) return;
    const group = new THREE.Group();
    for (const g of groups) {
      const merged = mergeBuildingGeos(g.geos);
      for (const geo of g.geos) geo.dispose();
      if (!merged) continue;
      const roof = g.kind === "terminal" ? this.roofTerminalMat : this.roofMat;
      const mesh = new THREE.Mesh(merged, [roof, this.wallMatFor(g.kind)]);
      mesh.castShadow = !flat;
      mesh.receiveShadow = true;
      group.add(mesh);
    }
    if (!group.children.length) return;
    this.scene.add(group);
    plate.buildingsMesh = group;
    // Fase 12.1 (R4): detalle de techo fusionado (unidades HVAC y
    // parapetos). En modo plano (fallback regional) no aplica: los
    // prismas son huellas, no edificios. Fase 18: el frente de la
    // placa (marquesina y postes) tampoco aplica en plano.
    if (!flat) {
      if (!INK) this.buildRoofFittings(plate);
      this.buildFrontage(plate);
    }
  }

  // Modelos a mano y azoteas de la tinta (Fase 21): una malla de solidos y
  // una de vidrio por sector. Devuelve los edificios que siguen siendo caja.
  private heroMat = surface({ vertexColors: true, roughness: 0.9 });
  private buildHeroMeshes(plate: PlateState, buildings: PrecompBuilding[]): PrecompBuilding[] {
    const { kit, replaced } = buildHeroes(plate.data.features, groundExtent(plate.data.features));
    const left = buildings.filter((b) => !replaced.has(b.feature));
    const stands = plateStandPts(plate.data);
    for (const b of buildings) {
      const hero = replaced.has(b.feature);
      if (hero && !["concourse", "domes", "curved"].includes(heroKind(b.feature) ?? "")) continue;
      const near = stands.reduce((d, s) => Math.min(d, Math.hypot(s.x - b.cx, s.y - b.cy)), Infinity);
      const kind = facadeKindFor(b, near);
      if (hero) inkRoof(kit, b.feature.path, Math.max(13, Math.min(16, b.heightM)), "concourse");
      else inkRoof(kit, b.feature.path, Math.max(2.5, effectiveHeightM(b, kind)), kind);
    }
    const group = new THREE.Group();
    const add = (geos: HeroKit["solid"], mat: THREE.Material) => {
      const bySector = new Map<string, THREE.BufferGeometry[]>();
      for (const g of geos) {
        g.computeBoundingBox();
        const c = g.boundingBox!.getCenter(new THREE.Vector3());
        const key = cellKey(cellIndex(c.x, 600), cellIndex(c.z, 600));
        const arr = bySector.get(key);
        if (arr) arr.push(g); else bySector.set(key, [g]);
      }
      for (const list of bySector.values()) {
        const merged = mergeGeometries(list);
        for (const g of list) g.dispose();
        if (!merged) continue;
        const mesh = new THREE.Mesh(merged, mat);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        group.add(mesh);
      }
    };
    add(kit.solid, this.heroMat);
    add(kit.glass, this.wallMatFor("terminal"));
    this.scene.add(group);
    plate.roofFittingsMesh = group;
    return left;
  }

  // Fase 12.1: orientaciones de stand derivadas por placa (cache por
  // identidad de datos de geometria: se derivan una sola vez).
  private standOrientationCache = new WeakMap<GeoFeature[], Map<string, StandOrientation>>();
  private standOrientationsFor(data: GlPlateData): Map<string, StandOrientation> {
    let table = this.standOrientationCache.get(data.features);
    if (!table) {
      table = deriveStandOrientations(data.features).byPoint;
      this.standOrientationCache.set(data.features, table);
    }
    return table;
  }

  // Marca de parada de cada puesto por su punto (Fase 22): la punta de la
  // linea de guia, la misma que usa la caja pintada.
  private standStopCache = new WeakMap<GeoFeature[], Map<string, { x: number; y: number; headingDeg: number; room: number }>>();
  private standStopsFor(data: GlPlateData): Map<string, { x: number; y: number; headingDeg: number; room: number }> {
    let table = this.standStopCache.get(data.features);
    if (!table) {
      table = new Map(standBoxes(data.features).map((b) => [standPointKey(b.mid[0], b.mid[1]), {
        x: b.nose[0], y: b.nose[1], headingDeg: headingFromVector(b.ux, b.uy), room: b.room,
      }]));
      this.standStopCache.set(data.features, table);
    }
    return table;
  }

  // Fase 36: poses de un stand (la marca de parada de la caja y el
  // punto del stand con su orientacion derivada) en un scratch de 2
  // huecos siempre poblado (sin asignaciones por frame, Fase 35): si
  // no hay marca, los dos huecos llevan la pose del punto. El
  // veredicto de "en el stand" es el compartido de standMatch.ts y
  // lo usan el anclaje, el matching con retraso, los puentes y los
  // servicios: un avion detenido sobre una calle de rodaje ya no es
  // un estacionado aunque la ocupacion del server lo haya asignado
  // por cercania (40 m) a un stand.
  private poseScratch: StandPose[] = [
    { x: 0, y: 0, headingDeg: null },
    { x: 0, y: 0, headingDeg: null },
  ];

  private fillStandPoses(
    standX: number,
    standY: number,
    stops: Map<string, { x: number; y: number; headingDeg: number; room: number }> | null,
    orientations: Map<string, StandOrientation>
  ): StandPose[] {
    const poses = this.poseScratch;
    const key = standPointKey(standX, standY);
    const stop = stops?.get(key);
    const standHeading = orientations.get(key)?.headingDeg ?? stop?.headingDeg ?? null;
    poses[0].x = stop ? stop.x : standX;
    poses[0].y = stop ? stop.y : standY;
    poses[0].headingDeg = stop ? stop.headingDeg : standHeading;
    poses[1].x = standX;
    poses[1].y = standY;
    poses[1].headingDeg = standHeading;
    return poses;
  }

  private atStandVerdict(
    plate: PlateState,
    ac: { x: number; y: number; headingDeg: number | null },
    standX: number,
    standY: number,
    stops: Map<string, { x: number; y: number; headingDeg: number; room: number }> | null,
    orientations: Map<string, StandOrientation>
  ): boolean {
    return aircraftAtStand({
      x: ac.x,
      y: ac.y,
      headingDeg: ac.headingDeg ?? orientations.get(standPointKey(standX, standY))?.headingDeg ?? stops?.get(standPointKey(standX, standY))?.headingDeg ?? null,
      poses: this.fillStandPoses(standX, standY, stops, orientations),
      geo: groundGeometryFor(plate.data.features),
    });
  }

  // Detalle de techo (Fase 12.1, R4): unidades de techo (cajas bajas)
  // y parapetos (tiras perimetrales de 0,45 m) segun el plan puro de
  // buildingStyle (topes duros por placa, prioridad por superficie).
  // Fusionado con un material propio; en el escalon Baja (sin
  // sombras de aviones, ver quality.ts) se omite.
  // Fase 16: la fusion es POR SECTOR (la misma celda elegida para
  // los muros de la placa), una malla por sector en un grupo: el
  // frustum descarta el detalle de los sectores fuera de vista
  // igual que los edificios.
  private roofFittingsMat = surface({ color: "#a9a294", roughness: 0.9 });
  private buildRoofFittings(plate: PlateState): void {
    try {
      if (!this.bridge.getQuality().aircraftShadows) return;
      const plan = roofFittingsPlan(plate.data.buildings);
      // Fase 18: las alturas de apoyo salen de la misma regla que
      // los extruidos (piso de terminal por clase). En las
      // terminales con espina, cada unidad apoya donde cae: sobre
      // la espina si el punto esta dentro de su huella, sobre el
      // cuerpo si no (nada flota). Los parapetos quedan en el borde
      // del cuerpo principal.
      const standPtsF = plateStandPts(plate.data);
      const nearestF = (cx: number, cy: number): number | null => {
        let best: number | null = null;
        for (const s of standPtsF) {
          const d = Math.hypot(s.x - cx, s.y - cy);
          if (best === null || d < best) best = d;
        }
        return best;
      };
      const bodyTopFor = (b: PrecompBuilding): number => {
        const kind = facadeKindFor(b, nearestF(b.cx, b.cy));
        return Math.max(2.5, effectiveHeightM(b, kind));
      };
      const spineFor = (b: PrecompBuilding) => {
        const kind = facadeKindFor(b, nearestF(b.cx, b.cy));
        return terminalSpineFor(b, kind, bodyTopFor(b));
      };
      const boxes: { geo: THREE.BufferGeometry; cx: number; cy: number }[] = [];
      const pushBox = (cx: number, cy: number, cz: number, w: number, d: number, h: number) => {
        const g = new THREE.BoxGeometry(w, h, d);
        g.translate(cx, cz + h / 2, -cy);
        boxes.push({ geo: g, cx, cy });
      };
      for (const [b, units] of plan.unitsByBuilding) {
        const bodyTop = bodyTopFor(b);
        const spine = spineFor(b);
        for (const u of units) {
          const top = spine && pointInPoly(u.x, u.y, spine.path) ? bodyTop + spine.extraM : bodyTop;
          pushBox(u.x, u.y, top, u.w, u.d, u.h);
        }
      }
      for (const b of plan.rimBuildings) {
        const top = bodyTopFor(b);
        const path = b.feature.path;
        for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
          const [x1, y1] = path[j];
          const [x2, y2] = path[i];
          const len = Math.hypot(x2 - x1, y2 - y1);
          if (len < 1.2) continue;
          const g = new THREE.BoxGeometry(len, 0.45, 0.35);
          // En three el borde va de (x1,-y1) a (x2,-y2): rotY(a)
          // lleva +X a (cos a, 0, -sin a); a = atan2(dy, dx) alinea
          // la caja con el borde.
          g.rotateY(Math.atan2(y2 - y1, x2 - x1));
          const mx = (x1 + x2) / 2;
          const my = (y1 + y2) / 2;
          g.translate(mx, top + 0.22, -my);
          boxes.push({ geo: g, cx: mx, cy: my });
        }
      }
      if (!boxes.length) return;
      const cellM = plate.buildingCellM > 0 ? plate.buildingCellM : 600;
      const bySector = new Map<string, THREE.BufferGeometry[]>();
      for (const b of boxes) {
        const key = cellKey(cellIndex(b.cx, cellM), cellIndex(b.cy, cellM));
        const arr = bySector.get(key);
        if (arr) arr.push(b.geo);
        else bySector.set(key, [b.geo]);
      }
      const group = new THREE.Group();
      for (const geos of bySector.values()) {
        const merged = mergeGeometries(geos);
        for (const g of geos) g.dispose();
        if (!merged) continue;
        const mesh = new THREE.Mesh(merged, this.roofFittingsMat);
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        group.add(mesh);
      }
      if (!group.children.length) return;
      this.scene.add(group);
      plate.roofFittingsMesh = group;
    } catch {
      // El detalle de techo es un realce: si algo falla, los
      // edificios quedan como estaban, sin romper la escena.
    }
  }

  // Frente de la placa (Fase 18): la marquesina del loop de la
  // terminal principal (losa corrida de 0,35 m a 5,4 m sobre postes,
  // siguiendo la traza derivada por terminalFront.terminalLoopCanopy)
  // y los postes de alumbrado de las avenidas de acceso
  // (roads.streetlightPoints, solo dentro de la extension de suelo
  // de la placa: fuera de ella la calle ni se dibuja en WebGL). Dos
  // mallas fusionadas como maximo por placa. Los postes NO suman
  // puntos de luz nocturnos: el sistema de luces es el del
  // aerodromo (airfieldLights, posiciones NASR); el alumbrado vial
  // es solo geometria, queda documentado.
  private buildFrontage(plate: PlateState): void {
    try {
      const group = new THREE.Group();
      const standPts = plateStandPts(plate.data).map((s) => [s.x, s.y] as [number, number]);
      const canopy = terminalLoopCanopy(plate.data.features, standPts);
      if (canopy) {
        const geos: THREE.BufferGeometry[] = [];
        const H = 5.4, T = 0.35;
        for (let i = 0; i < canopy.path.length - 1; i++) {
          const [x1, y1] = canopy.path[i];
          const [x2, y2] = canopy.path[i + 1];
          const len = Math.hypot(x2 - x1, y2 - y1);
          if (len < 2) continue;
          const g = new THREE.BoxGeometry(len + 1.2, T, canopy.widthM + 3);
          g.rotateY(Math.atan2(y2 - y1, x2 - x1));
          g.translate((x1 + x2) / 2, H + T / 2, -((y1 + y2) / 2));
          geos.push(g);
        }
        // Postes cada ~13 m a ambos lados de la losa.
        let acc = 6;
        for (let i = 0; i < canopy.path.length - 1; i++) {
          const [x1, y1] = canopy.path[i];
          const [x2, y2] = canopy.path[i + 1];
          const segLen = Math.hypot(x2 - x1, y2 - y1);
          if (segLen < 1) continue;
          const ux = (x2 - x1) / segLen, uy = (y2 - y1) / segLen;
          let d = acc;
          while (d < segLen) {
            for (const sideSign of [-1, 1]) {
              const off = sideSign * (canopy.widthM / 2 + 1.1);
              const post = new THREE.BoxGeometry(0.28, H, 0.28);
              post.translate(x1 + ux * d - uy * off, H / 2, -(y1 + uy * d + ux * off));
              geos.push(post);
            }
            d += 13;
          }
          acc = d - segLen;
          if (acc < 0) acc = 0;
        }
        if (geos.length) {
          const merged = mergeGeometries(geos);
          for (const g of geos) g.dispose();
          if (merged) {
            const mesh = new THREE.Mesh(merged, this.canopyMat);
            mesh.castShadow = false;
            mesh.receiveShadow = true;
            group.add(mesh);
          }
        }
      }
      const ext = groundExtent(plate.data.features);
      if (ext) {
        const pts = streetlightPoints(plate.data.features, ext).filter((p) => insideCloudClear(ext, p.x, p.y));
        if (pts.length) {
          const geos: THREE.BufferGeometry[] = [];
          for (const p of pts) {
            const post = new THREE.BoxGeometry(0.22, 9, 0.22);
            post.translate(p.x, 4.5, -p.y);
            geos.push(post);
            // Brazo de 1,8 m hacia la calzada (el poste esta
            // corrido `side` sobre la normal izquierda de la calle).
            const nx = -Math.sin(p.angleRad), ny = Math.cos(p.angleRad);
            const arm = new THREE.BoxGeometry(1.8, 0.18, 0.18);
            arm.rotateY(Math.atan2(ny, nx));
            arm.translate(p.x - nx * p.side * 0.9, 8.9, -(p.y - ny * p.side * 0.9));
            geos.push(arm);
          }
          const merged = mergeGeometries(geos);
          for (const g of geos) g.dispose();
          if (merged) {
            const mesh = new THREE.Mesh(merged, this.poleMat);
            mesh.castShadow = false;
            mesh.receiveShadow = false;
            group.add(mesh);
          }
        }
      }
      if (!group.children.length) return;
      this.scene.add(group);
      plate.frontageMesh = group;
    } catch {
      // El frente es un realce: si algo falla, la placa queda como
      // estaba, sin romper la escena.
    }
  }

  // Luces del aerodromo (Fase 10, estilo corregido en la 10.1): la
  // lista sale de airfieldLights.ts (sistema estandar por cabecera).
  // Objetos por placa: un Points POR CATEGORIA (pista, aproximacion,
  // TDZ, taxiway; el tamano y el fundido por zoom son por categoria,
  // ver updateLightStyle), los destelladores ALS con el color animado
  // por frame (el "rabbit") y las cajas PAPI fusionadas. Todo cuelga
  // sobre los tiles de suelo (puntos 3D en el mundo, no pintados en
  // la textura), visible solo de noche.
  //
  // Fase 10.1: los puntos usan UN sprite radial compartido (nucleo
  // brillante, caida suave) con blending NORMAL. La version anterior
  // no tenia sprite (puntos cuadrados) y sumaba en aditivo: al alejar
  // la vista los puntos se solapaban y saturaban a blanco, ahogando
  // el campo entero y borrando los colores (el verde de taxiway se
  // leia blanco). Con sprite + normal, cada luz es un punto redondo
  // de SU color a cualquier zoom.
  private buildLights(plate: PlateState): void {
    const lights = plate.data.lights;
    if (!lights.length) return;
    if (!this.lightSpriteTex) this.lightSpriteTex = this.makeLightSpriteTexture();
    const sprite = this.lightSpriteTex;
    const flashers = lights.filter((l) => l.kind === "flasher");
    const papis = lights.filter((l) => l.kind === "papi");
    const c = new THREE.Color();
    // Fase 16: la geometria de cada chunk lleva su esfera envolvente
    // EXPLICITA (centro y radio de la celda, de viewCulling): las
    // posiciones ya viven en coordenadas de mundo (el Points no
    // tiene transform), asi que la esfera de la celda ES la esfera
    // del objeto y el frustum descarta el chunk entero sin procesar
    // sus vertices. Fijarla a mano ahorra el calculo desde las
    // posiciones y garantiza que cubre la celda entera.
    const makePoints = (
      list: AirfieldLight[],
      y: number,
      mat: THREE.PointsMaterial,
      chunk: { centerX: number; centerY: number; radiusM: number }
    ): THREE.Points => {
      const pos = new Float32Array(list.length * 3);
      const col = new Float32Array(list.length * 3);
      list.forEach((p, i) => {
        pos[i * 3] = p.x;
        pos[i * 3 + 1] = y;
        pos[i * 3 + 2] = -p.y;
        c.set(p.c);
        col[i * 3] = c.r;
        col[i * 3 + 1] = c.g;
        col[i * 3 + 2] = c.b;
      });
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
      geo.boundingSphere = new THREE.Sphere(
        new THREE.Vector3(chunk.centerX, y, -chunk.centerY),
        chunk.radiusM
      );
      const points = new THREE.Points(geo, mat);
      points.layers.set(NO_OUTLINE_LAYER);
      points.visible = this.night;
      // El culling por frustum es EL mecanismo de esta fase: queda
      // explicito para que nadie lo apague creyendo que es un flag
      // decorativo (el default ya es true).
      points.frustumCulled = true;
      this.scene.add(points);
      return points;
    };
    const makeMat = (): THREE.PointsMaterial => new THREE.PointsMaterial({
      size: 6, sizeAttenuation: false, vertexColors: true,
      map: sprite, transparent: true, opacity: 0.92,
      depthWrite: false,
    });
    const byCategory = new Map<LightCategory, AirfieldLight[]>();
    for (const l of lights) {
      if (l.kind === "flasher" || l.kind === "papi") continue;
      const cat = lightCategoryOf(l.kind);
      const arr = byCategory.get(cat);
      if (arr) arr.push(l);
      else byCategory.set(cat, [l]);
    }
    for (const [cat, list] of byCategory) {
      const mat = makeMat();
      plate.lightMats.set(cat, mat);
      plate.lightCats.push(cat);
      for (const chunk of chunkByCell(list, (l) => l.x, (l) => l.y)) {
        plate.lightChunks.push({
          cat,
          points: makePoints(chunk.items, 1.4, mat, chunk),
          count: chunk.items.length,
        });
      }
    }
    if (flashers.length) {
      plate.flasherMat = makeMat();
      for (const chunk of chunkByCell(flashers, (l) => l.x, (l) => l.y)) {
        plate.flasherChunks.push({
          points: makePoints(chunk.items, 2.1, plate.flasherMat, chunk),
          data: chunk.items.map((f) => ({ seq: f.seq ?? 0, total: f.seqTotal ?? 1 })),
        });
      }
    }
    if (papis.length) {
      const boxes: THREE.BufferGeometry[] = [];
      for (const p of papis) {
        const box = new THREE.BoxGeometry(2.4, 1.1, 1.1);
        c.set(p.c);
        const n = box.getAttribute("position").count;
        const colArr = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) {
          colArr[i * 3] = c.r;
          colArr[i * 3 + 1] = c.g;
          colArr[i * 3 + 2] = c.b;
        }
        box.setAttribute("color", new THREE.BufferAttribute(colArr, 3));
        box.translate(p.x, 0.9, -p.y);
        boxes.push(box);
      }
      const merged = mergeGeometries(boxes);
      for (const b of boxes) b.dispose();
      if (merged) {
        const mesh = new THREE.Mesh(
          merged,
          // Fase 10.1: transparente para el fundido por zoom de la
          // categoria PAPI (updateLightStyle manda la opacidad).
          new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true })
        );
        mesh.visible = this.night;
        this.scene.add(mesh);
        plate.papiMesh = mesh;
        mesh.layers.set(NO_OUTLINE_LAYER);
      }
    }
    this.buildFixtures(plate);
  }

  // Geometria compartida de luminaria por forma y parte (Fase 20):
  // poste/base = cilindro abierto de 5 lados; cabezal = caja sobre el
  // poste. Se construye UNA vez por renderer y la comparten todos los
  // InstancedMesh de todas las placas (ver FIXTURE_SPECS: los
  // triangulos por luminaria son 22, auditados en lightFixtures).
  private fixtureGeos(form: FixtureForm): {
    post: THREE.BufferGeometry;
    head: THREE.BufferGeometry;
  } {
    let post = this.fixturePostGeos.get(form);
    let head = this.fixtureHeadGeos.get(form);
    if (!post || !head) {
      const s = FIXTURE_SPECS[form];
      post = new THREE.CylinderGeometry(
        s.postTopRadiusM, s.postBottomRadiusM, s.postHeightM, s.radialSegments, 1, true
      );
      post.translate(0, s.postHeightM / 2, 0);
      head = new THREE.BoxGeometry(s.headSizeM, s.headHeightM, s.headSizeM);
      head.translate(0, s.postHeightM + s.headHeightM / 2, 0);
      this.fixturePostGeos.set(form, post);
      this.fixtureHeadGeos.set(form, head);
    }
    return { post, head };
  }

  // Materiales de luminaria por categoria (compartidos por la
  // escena): poste estandar oscuro (recibe la luz del sol/luna como
  // cualquier hardware) y cabezal BASICO con color por instancia (el
  // color de la luz): sin iluminacion, de noche se lee prendido con el
  // halo sprite encima y de dia atenuado (FIXTURE_DAY_HEAD_DIM, en
  // updateFixtureStyle). El fundido por categoria maneja la opacidad
  // de ambos: transparent = true siempre, costo cero cuando vale 1.
  private fixtureMatsFor(
    cat: LightCategory
  ): { post: THREE.MeshStandardMaterial; head: THREE.MeshBasicMaterial } {
    let mats = this.fixtureMats.get(cat);
    if (!mats) {
      mats = {
        post: surface({
          color: "#2e3236", roughness: 0.75, metalness: 0.35, transparent: true,
        }),
        head: new THREE.MeshBasicMaterial({ transparent: true }),
      };
      this.fixtureMats.set(cat, mats);
    }
    return mats;
  }

  // Luminarias 3D de la placa (Fase 20): un par de InstancedMesh
  // (postes + cabezales) por chunk de lightFixtures.assignFixtures
  // (categoria x forma x celda de 600 m, la particion de la Fase 16).
  // Cada mesh lleva su esfera envolvente EXPLICITA de celda, como los
  // Points: el frustum descarta el chunk sin procesar sus instancias.
  // Sin sombra (son hardware de 0,4 m: el costo no compra nada) y sin
  // raycast propio (el picking es de los aviones).
  private buildFixtures(plate: PlateState): void {
    const chunks = assignFixtures(plate.data.lights);
    if (!chunks.length) return;
    const m = new THREE.Matrix4();
    const col = new THREE.Color();
    for (const chunk of chunks) {
      const geos = this.fixtureGeos(chunk.form);
      const mats = this.fixtureMatsFor(chunk.cat);
      const n = chunk.items.length;
      const posts = new THREE.InstancedMesh(geos.post, mats.post, n);
      const heads = new THREE.InstancedMesh(geos.head, mats.head, n);
      chunk.items.forEach((l, i) => {
        m.makeTranslation(l.x, 0, -l.y);
        posts.setMatrixAt(i, m);
        heads.setMatrixAt(i, m);
        col.set(l.c);
        heads.setColorAt(i, col);
      });
      posts.instanceMatrix.needsUpdate = true;
      heads.instanceMatrix.needsUpdate = true;
      if (heads.instanceColor) heads.instanceColor.needsUpdate = true;
      const sphere = new THREE.Sphere(
        new THREE.Vector3(chunk.centerX, 0, -chunk.centerY),
        chunk.radiusM + 1
      );
      posts.boundingSphere = sphere;
      heads.boundingSphere = sphere.clone();
      posts.frustumCulled = true;
      heads.frustumCulled = true;
      posts.castShadow = false;
      heads.castShadow = false;
      if (INK) {
        posts.layers.set(NO_OUTLINE_LAYER);
        heads.layers.set(NO_OUTLINE_LAYER);
      }
      posts.raycast = () => undefined;
      heads.raycast = () => undefined;
      // La visibilidad real la manda updateFixtureStyle por frame
      // (fundido por categoria); nacen ocultas para no dibujar un
      // frame fuera de fundido tras un rebuild.
      posts.visible = false;
      heads.visible = false;
      this.scene.add(posts);
      this.scene.add(heads);
      plate.fixtureChunks.push({ cat: chunk.cat, posts, heads, count: n });
    }
  }

  // Estilo de las luminarias por frame (Fase 20): opacidad por
  // categoria segun su fundido de cercania contra la escala efectiva
  // (fixtureOpacity: a zoom amplio las luminarias valen 0 y el halo
  // sprite representa la luz; al acercar aparecen y el halo queda
  // como brillo sobre el cabezal). Los materiales son por categoria
  // (compartidos): opacidad y atenuacion diurna del cabezal se fijan
  // una vez por categoria; la visibilidad se aplica por chunk. Costo:
  // unas pocas categorias por frame, sin asignaciones.
  private updateFixtureStyle(view: ViewState): void {
    const effS = view.scale * this.orbit.tiltFactor;
    const ops = new Map<LightCategory, number>();
    for (const [cat, mats] of this.fixtureMats) {
      const op = fixtureOpacity(cat, effS);
      ops.set(cat, op);
      mats.post.opacity = op;
      mats.head.opacity = op;
      mats.head.color.setScalar(this.night ? 1 : FIXTURE_DAY_HEAD_DIM);
    }
    if (!ops.size) return;
    for (const plate of this.plates) {
      for (const chunk of plate.fixtureChunks) {
        const vis = (ops.get(chunk.cat) ?? 0) > 0.02;
        chunk.posts.visible = vis;
        chunk.heads.visible = vis;
      }
    }
  }

  // Destelladores ALS por frame (Fase 10): el color de cada punto es
  // blanco por su intensidad en la secuencia (rabbitIntensity, pura).
  // Sin animacion (escalon Baja, que apaga `strobes`) quedan fijos a
  // intensidad media. Costo: un float por destellador y frame.
  private updateFlashers(tSec: number): void {
    if (!this.night) return;
    const animate = this.bridge.getQuality().strobes;
    // Fase 11: cada placa tiene sus destelladores (el rabbit corre en
    // los dos aeropuertos a la vez, con la misma fase de tiempo).
    // Fase 16: los destelladores van por chunks de celda, pero la
    // intensidad sigue siendo funcion pura de (seq, total, tSec
    // absoluto): partirlos no mueve la fase de ningun punto, el
    // rabbit cruza las celdas sincronizado como siempre.
    for (const plate of this.plates) {
      for (const chunk of plate.flasherChunks) {
        const attr = chunk.points.geometry.getAttribute("color") as THREE.BufferAttribute;
        for (let i = 0; i < chunk.data.length; i++) {
          const d = chunk.data[i];
          const v = animate ? 0.05 + 0.95 * rabbitIntensity(d.seq, d.total, tSec) : 0.8;
          attr.setXYZ(i, v, v, v);
        }
        attr.needsUpdate = true;
      }
    }
  }

  private applyPalette(night: boolean): void {
    const bg = new THREE.Color(night ? "#243528" : "#749c49");
    this.scene.background = bg;
    (this.underMesh.material as THREE.MeshStandardMaterial).color.set(night ? "#243528" : "#749c49");
    this.roofMat.color.set(night ? ROOF_MATERIAL_NIGHT : ROOF_MATERIAL_DAY);
    this.roofTerminalMat.color.set(night ? ROOF_MATERIAL_NIGHT : ROOF_MATERIAL_DAY);
    this.canopyMat.color.set(night ? "#4c4a44" : "#ded7c3");
    // Fase 12.1 (R3): cada material de pared lleva su fachada como
    // mapa difuso (la estructura se ve de dia) y su variante nocturna
    // como mapa EMISIVO (negro = sin emision): de dia la intensidad
    // emisiva es 0; de noche las ventanas prenden sin tocar el
    // difuso. El color del material califica el conjunto (de noche
    // multiplica a ~0,54 para que la pared no quede diurna).
    for (const mat of this.wallMats.values()) {
      mat.color.set(night ? "#8a857c" : "#ffffff");
      mat.emissiveIntensity = night ? NIGHT_FACADE_EMISSIVE : 0;
      mat.needsUpdate = true;
    }
    // Fase 10.1: la luz de entorno (RoomEnvironment via PMREM) no
    // distingue dia y noche: a intensidad plena dejaba todo lavado y
    // brillante a medianoche (el estanque salia azul de dia, los
    // lounges blancos papel, el pasto saturado). De noche baja a
    // NIGHT_ENV_INTENSITY y la escena entera se califica como en el
    // motor 2D: el agua de la textura de suelo oscurece igual que el
    // resto porque recibe la misma luz.
    this.scene.environmentIntensity = night ? NIGHT_ENV_INTENSITY : 1;
    this.hemi.intensity = night ? 0.45 : 1.1;
    this.hemi.color.set(night ? "#8fa8cc" : "#cfe5ff");
    // Fase 12.1 (R1): el sol diurno baja de 2,4 a 2,1 y la exposicion
    // de 1,05 a 1,0: con la paleta nueva (mas oscura) alcanza, y se
    // corta el resplandor que lavaba la textura de suelo en la iPad.
    this.sun.intensity = night ? 0.35 : 2.1;
    this.sun.color.set(night ? "#a8c0e8" : "#fff2dd");
    if (INK) this.applyInkLight(night);
    for (const p of this.plates) {
      for (const chunk of p.lightChunks) chunk.points.visible = night;
      for (const chunk of p.flasherChunks) chunk.points.visible = night;
      if (p.papiMesh) p.papiMesh.visible = night;
    }
  }

  // Luz de la tinta: ambiente + sol suman 1 sobre el plano horizontal, asi
  // la paleta sale tal cual al sol y la sombra queda azul grisacea.
  private applyInkLight(night: boolean): void {
    const grass = night ? INK_NIGHT.grass : INK_DAY.grass;
    this.scene.background = new THREE.Color(grass);
    (this.underMesh.material as THREE.MeshStandardMaterial).color.set(INK_DAY.grass);
    this.roofMat.color.set(INK_ROOF);
    this.roofTerminalMat.color.set(INK_ROOF_TERMINAL);
    this.canopyMat.color.set(INK_DAY.canopy);
    this.roofFittingsMat.color.set("#cfc8bd");
    for (const mat of this.wallMats.values()) mat.color.set("#ffffff");
    const k = night ? NIGHT_MUL.map((v) => v ** 2.2) : [1, 1, 1];
    this.hemi.intensity = Math.PI;
    this.hemi.color.setRGB(0.6 * k[0], 0.63 * k[1], 0.74 * k[2]);
    this.hemi.groundColor.copy(this.hemi.color);
    this.sun.intensity = Math.PI;
    this.sun.color.setRGB(0.4 * k[0], 0.37 * k[1], 0.26 * k[2]);
  }

  // Charco de luz de plataforma bajo un avion estacionado (Fase 12):
  // plano con el mismo gradiente radial suave de los sprites de luz,
  // material aditivo calido compartido por toda la flota (geometria
  // unitaria escalada por avion al diametro del modelo). No recibe
  // raycast de picking (el click es del avion, no del charco) ni
  // proyecta sombra, y va a 22 cm sobre el suelo: por encima de los
  // tiles de detalle (15 cm) para que el charco se vea tambien con el
  // zoom cercano, y por debajo de la carroceria de los vehiculos de
  // servicio.
  private glowTex: THREE.CanvasTexture | null = null;
  private glowGeo: THREE.PlaneGeometry | null = null;
  private glowMat: THREE.MeshBasicMaterial | null = null;
  private makeAircraftGlow(params: ModelParams): THREE.Mesh {
    if (!this.glowTex) this.glowTex = this.makeLightSpriteTexture();
    if (!this.glowGeo) this.glowGeo = new THREE.PlaneGeometry(1, 1);
    if (!this.glowMat) {
      this.glowMat = new THREE.MeshBasicMaterial({
        map: this.glowTex,
        color: "#ffc987",
        transparent: true,
        // Fase 12.1 (R2): charco mas presente (NIGHT_VIS): el avion
        // en tierra se ubica de un vistazo sin aclarar la escena.
        opacity: INK ? 0.3 : NIGHT_VIS.glowOpacity,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
    }
    const mesh = new THREE.Mesh(this.glowGeo, this.glowMat);
    mesh.name = "apronGlow";
    mesh.layers.set(NO_OUTLINE_LAYER);
    const d = Math.max(params.length, params.span) * NIGHT_VIS.glowDiameterFactor;
    mesh.scale.set(d, d, 1);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.y = 0.22;
    mesh.castShadow = false;
    mesh.raycast = () => undefined;
    return mesh;
  }

  // Sprite redondo de los puntos de luz (Fase 10.1): gradiente radial
  // blanco (nucleo pleno, halo que cae a transparente). El color lo
  // pone el vertex color de cada punto; el sprite solo da la FORMA.
  // Una sola textura compartida por todos los materiales de puntos.
  private makeLightSpriteTexture(): THREE.CanvasTexture {
    const S = 64;
    const c = document.createElement("canvas");
    c.width = S;
    c.height = S;
    const ctx = c.getContext("2d")!;
    const g = ctx.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.28, "rgba(255,255,255,0.9)");
    g.addColorStop(0.62, "rgba(255,255,255,0.30)");
    g.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, S, S);
    const tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // Estilo de los puntos de luz por frame (Fase 10.1): tamano y
  // opacidad por categoria segun la escala vigente. El tamano sale
  // del diametro de mundo de la categoria por la escala en X (px por
  // metro), capado a [LIGHT_MIN_PX, LIGHT_MAX_PX] px CSS (por el
  // pixelRatio del renderer: gl_PointSize trabaja en px de device).
  // La opacidad es el fundido de declutter contra la escala efectiva
  // (px por metro en Y, con el factor de inclinacion de la orbita:
  // la misma effScale que el motor 2D usa para sus puertas). Costo:
  // unos pocos materiales por placa y frame, sin asignaciones.
  private updateLightStyle(view: ViewState): void {
    const effS = view.scale * this.orbit.tiltFactor;
    const dpr = this.renderer.getPixelRatio();
    // Fase 12.2: ultimo paso de la escalera de alivio automatica:
    // sprites de luz mas chicos = menos overdraw en GPUs debiles.
    const lightScale = this.bridge.getQuality().lightPointScale;
    for (const plate of this.plates) {
      // Fase 16: el material es UNO por categoria (compartido por
      // los chunks de esa categoria): tamano y opacidad se ajustan
      // una vez por categoria y la visibilidad se aplica por chunk.
      for (const cat of plate.lightCats) {
        const mat = plate.lightMats.get(cat);
        if (!mat) continue;
        const op = lightCategoryOpacity(cat, effS);
        mat.size = lightPointSizePx(LIGHT_SIZE_WORLD_M[cat], view.scale) * dpr * lightScale;
        mat.opacity = 0.92 * op;
        // Las categorias fundidas por el declutter salen del dibujo
        // (visible=false), no quedan como puntos de opacidad 0:
        // verificado en la auditoria de la Fase 12.2.
        const vis = this.night && op > 0.02;
        for (const chunk of plate.lightChunks) {
          if (chunk.cat === cat) chunk.points.visible = vis;
        }
      }
      if (plate.flasherMat) {
        plate.flasherMat.size = lightPointSizePx(FLASHER_SIZE_WORLD_M, view.scale, 3, FLASHER_MAX_PX) * dpr * lightScale;
        for (const chunk of plate.flasherChunks) chunk.points.visible = this.night;
      }
      if (plate.papiMesh) {
        const op = lightCategoryOpacity("papi", effS);
        // Fase 20: el PAPI se alinea con el sistema de luminarias
        // (mismo material basico sin luz que los cabezales): hardware
        // visible tambien de dia, atenuado como un cabezal apagado;
        // de noche, pleno con su fundido de categoria de siempre.
        (plate.papiMesh.material as THREE.MeshBasicMaterial).opacity =
          op * (this.night ? 1 : FIXTURE_DAY_HEAD_DIM);
        plate.papiMesh.visible = op > 0.02;
      }
    }
  }

  // Fase 16: conteo de puntos de luz que el frustum deja pasar este
  // frame (suma de los chunks visibles de todas las placas, con el
  // mismo test que hace el renderer al dibujar). Alimenta el
  // detalle de Rendimiento: el ahorro del chunking se LEE en la Pi
  // (de noche a zoom amplio entra casi todo el campo; sobre una
  // terminal, una fraccion chica). De dia los sprites no dibujan.
  // Fase 20: el conteo suma ademas las LUMINARIAS 3D de los chunks
  // visibles que pasan el frustum (las luminarias si dibujan de dia):
  // el readout pasa a ser "luces dibujadas" (sprites + hardware).
  private scratchFrustum = new THREE.Frustum();
  private scratchProjMat = new THREE.Matrix4();
  private scratchInvMat = new THREE.Matrix4();
  private countVisibleLights(): number {
    this.camera.updateMatrixWorld();
    this.scratchInvMat.copy(this.camera.matrixWorld).invert();
    this.scratchProjMat.multiplyMatrices(this.camera.projectionMatrix, this.scratchInvMat);
    this.scratchFrustum.setFromProjectionMatrix(this.scratchProjMat);
    let n = 0;
    for (const plate of this.plates) {
      if (this.night) {
        for (const chunk of plate.lightChunks) {
          if (chunk.points.visible && this.scratchFrustum.intersectsObject(chunk.points)) {
            n += chunk.count;
          }
        }
        for (const chunk of plate.flasherChunks) {
          if (chunk.points.visible && this.scratchFrustum.intersectsObject(chunk.points)) {
            n += chunk.data.length;
          }
        }
      }
      for (const chunk of plate.fixtureChunks) {
        if (chunk.posts.visible && this.scratchFrustum.intersectsObject(chunk.posts)) {
          n += chunk.count;
        }
      }
    }
    return n;
  }

  // ---------- jet bridges ----------

  private buildBridgeDefs(plate: PlateState): void {
    plate.bridgeDefs = [];
    const polygons: Pt[][] = [];
    for (const f of plate.data.features) {
      if ((f.kind === "building" || f.kind === "terminal" || f.kind === "hangar") && f.polygon && f.path.length >= 3) {
        polygons.push(f.path);
      }
    }
    if (!polygons.length) return;
    for (const stand of plate.data.stands) {
      if (!stand.ref) continue;
      const anchor = standBridgeAnchor([stand.x, stand.y], polygons);
      if (!anchor) continue;
      // Puestos que comparten esquina: un solo puente, no un racimo.
      if (INK && plate.bridgeDefs.some((d) => Math.hypot(d.anchorPt[0] - anchor[0], d.anchorPt[1] - anchor[1]) < 9)) continue;
      const key = `${stand.ref}|${Math.round(stand.x)}|${Math.round(stand.y)}`;
      plate.bridgeDefs.push({ key, standPt: [stand.x, stand.y], anchorPt: anchor });
    }
  }

  private updateBridges(
    dt: number,
    nowMs: number,
    byHex: Map<string, GlAircraftState>
  ): void {
    // Fase 11: los puentes son por placa (cada una con sus stands y
    // sus edificios en el marco comun); la logica por puente no cambia.
    for (const plate of this.plates) {
      this.updatePlateBridges(plate, dt, nowMs, byHex);
    }
  }

  private updatePlateBridges(
    plate: PlateState,
    dt: number,
    nowMs: number,
    byHex: Map<string, GlAircraftState>
  ): void {
    const stands = plate.data.stands;
    if (!plate.bridgeDefs.length) {
      // Los stands llegan con el primer poll en vivo: reintentar la
      // definicion cuando ya hay stands con ref.
      if (stands.some((s) => s.ref)) this.buildBridgeDefs(plate);
      if (!plate.bridgeDefs.length) return;
    }
    // Fase 35: el mapa por clave se rearma solo cuando cambia la
    // lista de stands (llega con el poll, cada 5 s o mas): antes se
    // reconstruia por frame con una clave de string por stand. La
    // cache vive en la placa (en Regional cada placa tiene la suya).
    if (!plate.standByKeyCache) {
      plate.standByKeyCache = { stands: null, map: new Map<string, StandInfo>() };
    }
    const cache = plate.standByKeyCache;
    if (cache.stands !== stands) {
      cache.stands = stands;
      cache.map.clear();
      for (const s of stands) {
        if (!s.ref) continue;
        cache.map.set(`${s.ref}|${Math.round(s.x)}|${Math.round(s.y)}`, s);
      }
    }
    const standByKey = cache.map;
    if (!plate.bridgeLayer) plate.bridgeLayer = new JetBridgeLayer(this.scene, plate.bridgeDefs.length, makeRibbedMaterial());
    const layer = plate.bridgeLayer;
    // Fase 35: tuplas de trabajo reutilizables (layer.set solo las lee
    // en el acto): antes, dos tuplas nuevas por puente y frame.
    const parked = this.bridgeParkedScratch;
    const head = this.bridgeHeadScratch;
    const door = this.bridgeDoorScratch;
    for (const def of plate.bridgeDefs) {
      let node = plate.bridges.get(def.key);
      if (!node) {
        node = { fsm: new JetBridgeFSM(), index: plate.bridges.size };
        plate.bridges.set(def.key, node);
      }
      const stand = standByKey.get(def.key);
      const ac = stand?.hex ? byHex.get(stand.hex) : undefined;
      let present =
        !!stand?.occupied && !!ac && ac.ground && (ac.speedKt ?? 0) < 2;
      // Fase 36: "presente" para el puente exige estar EN el stand
      // (veredicto compartido de standMatch.ts) y con la puerta al
      // alcance fisico del puente (BRIDGE_DOOR_REACH_M). La ocupacion
      // por cercania del server (40 m al punto del stand) asignaba
      // las puertas B/C de KDCA a aviones detenidos sobre la taxilane
      // K, a 37,8 m, y el puente se estiraba sin tope hasta su puerta
      // real (mas de 80 m, cruzando la plataforma): la captura de
      // Nico del 2026-12-21. Con el avion bien estacionado, el
      // veredicto y el alcance pasan como siempre y el puente sale
      // identico.
      if (present && ac) {
        const stops = INK ? this.standStopsFor(plate.data) : null;
        const orientations = this.standOrientationsFor(plate.data);
        present = this.atStandVerdict(plate, ac, def.standPt[0], def.standPt[1], stops, orientations);
        if (present) {
          const params = modelParams(ac.type, ac.category, prefixForCallsign(ac.callsign));
          const sizeF = this.bridge.getAircraftSizeFactor();
          const xf = this.renderXforms.get(ac.hex);
          doorPositionInto(
            xf?.x ?? ac.x, xf?.y ?? ac.y, xf?.headingDeg ?? ac.headingDeg ?? 0,
            params.length * sizeF, params.fuselageRadius * sizeF, door
          );
          const poses = this.fillStandPoses(def.standPt[0], def.standPt[1], stops, orientations);
          const deviation = minDoorDeviation(door, poses, params.length, params.fuselageRadius, sizeF);
          // Sin ninguna pose con rumbo no hay puerta esperada contra
          // la que medir: no se veta por alcance (ya mando el
          // veredicto de posicion y rumbo).
          present = !Number.isFinite(deviation) || deviation <= BRIDGE_DOOR_REACH_M;
        }
      }
      node.fsm.update(dt, present, nowMs);
      const ext = node.fsm.extension;
      // Retraido: en la clasica no se dibuja; en la tinta queda recogido.
      parked[0] = def.anchorPt[0] + (def.standPt[0] - def.anchorPt[0]) * 0.22;
      parked[1] = def.anchorPt[1] + (def.standPt[1] - def.anchorPt[1]) * 0.22;
      if (ext <= 0.02 || !ac) {
        if (INK) layer.set(node.index, def.anchorPt, parked, 13);
        else layer.hide(node.index);
        continue;
      }
      const params = modelParams(ac.type, ac.category, prefixForCallsign(ac.callsign));
      // Fase 8.3: la puerta se calcula sobre el fuselaje DIBUJADO
      // (largo y radio por el factor de tamano), para que la cabina
      // del puente siga encontrando la puerta del modelo escalado.
      // Fase 10.1: el centro y el rumbo son los DIBUJADOS (anclaje por
      // tren de morro), no el punto crudo del ADS-B.
      const sizeF = this.bridge.getAircraftSizeFactor();
      const xf = this.renderXforms.get(ac.hex);
      doorPositionInto(
        xf?.x ?? ac.x, xf?.y ?? ac.y, xf?.headingDeg ?? ac.headingDeg ?? 0,
        params.length * sizeF, params.fuselageRadius * sizeF, door
      );
      head[0] = parked[0] + (door[0] - parked[0]) * ext;
      head[1] = parked[1] + (door[1] - parked[1]) * ext;
      layer.set(node.index, def.anchorPt, head, 2);
    }
    layer.commit();
  }

  // ---------- vehiculos de superficie (Fase 8.3) ----------

  private clearPlateVehicles(plate: PlateState): void {
    try {
      plate.loungeLayer?.dispose();
      plate.vansLayer?.dispose();
    } catch {
      // liberacion defensiva: nunca tumba el dispose general
    }
    plate.loungeLayer = null;
    plate.loungeFleet = null;
    plate.vansLayer = null;
  }

  private clearLife(plate: PlateState): void {
    plate.life?.layer.dispose();
    plate.life?.lamps.dispose();
    plate.life?.eggs?.dispose();
    plate.life = null;
  }

  private obstacleScratch: ClearAircraft[] = [];

  private groundObstacles(byHex: Map<string, GlAircraftState>): ClearAircraft[] {
    return this.groundObstaclesFrom(byHex.values());
  }

  private groundObstaclesFrom(list: Iterable<GlAircraftState>): ClearAircraft[] {
    const out = this.obstacleScratch;
    out.length = 0;
    for (const ac of list) {
      if (!ac.ground) continue;
      const size = aircraftSize(ac.type, ac.category);
      const xf = this.renderXforms.get(ac.hex);
      out.push({
        x: xf?.x ?? ac.x,
        y: xf?.y ?? ac.y,
        headingDeg: xf?.headingDeg ?? ac.headingDeg,
        lengthM: size.length,
        spanM: size.span,
        ground: true,
      });
    }
    return out;
  }

  // Arboles, autos, transito, tren y barras de espera (Fase 22).
  private updateLife(nowMs: number, view: ViewState, traffic: GlAircraftState[]): void {
    const tSec = nowMs / 1000;
    for (const plate of this.plates) {
      const features = plate.data.features;
      if (plate.life?.features !== features) {
        this.clearLife(plate);
        const holds = buildHolds(features);
        plate.life = {
          features, holds,
          layer: new LifeLayer(this.scene, features),
          lamps: new HoldLamps(this.scene, holds),
          eggs: plate.icao === "KIAD" ? new EggLayer(this.scene, features, EGG_FORCE) : null,
        };
        this.shadowKey = "";
      }
      plate.life.layer.update(tSec, view.scale, this.night, this.groundObstaclesFrom(traffic));
      plate.life.lamps.set(occupiedRunways(plate.life.holds, traffic), view.scale);
      // Reloj de pared: la sorpresa sale a la misma hora para todos.
      plate.life.eggs?.update(Date.now() / 1000, view.scale, this.night);
    }
    this.route?.set(this.bridge.getRoute(), view.scale);
    this.clouds?.update(tSec);
    // Fase 38: clima; el set es no-op si los datos no cambiaron.
    this.wx?.set(this.bridge.getWeather());
    // Fase 43: radar; idem, la textura solo se rehace cuando
    // llega una imagen nueva (cada ~5 min con la capa encendida).
    this.radar?.set(this.bridge.getRadar());
  }

  private clearVehicles(): void {
    for (const p of this.plates) this.clearPlateVehicles(p);
    try {
      this.serviceLayer?.dispose();
    } catch {
      // liberacion defensiva: nunca tumba el dispose general
    }
    this.serviceLayer = null;
  }

  // Lounges (solo la placa IAD), sets de servicio y camionetas. Todo
  // envuelto: un fallo en esta capa la apaga (vehiclesError) y el resto
  // de la escena sigue; nunca pantalla en blanco por un vehiculo.
  // Fase 11: lounges y camionetas corren por placa (cada aeropuerto con
  // sus rutas); los sets de servicio comparten UNA capa y UN tope para
  // toda la escena, repartido por cercania al centro de la vista entre
  // los stands de las dos placas (la seleccion pura ya ordenaba por
  // distancia: ahora los candidatos son de ambos aeropuertos).
  private updateVehicles(
    dt: number,
    nowMs: number,
    byHex: Map<string, GlAircraftState>,
    view: ViewState
  ): void {
    if (this.vehiclesError) return;
    try {
      const quality = this.bridge.getQuality();
      // Fase 15: los vehiculos escalan con la mitad del aumento de
      // los aviones (vehicleModels.vehicleScaleForAircraft), cada uno
      // sobre su ancla de suelo; posiciones y rutas no cambian.
      const vehF = vehicleScaleForAircraft(this.bridge.getAircraftSizeFactor());
      const obstacles = this.groundObstacles(byHex);
      for (const plate of this.plates) {
        const standPts = plateStandPts(plate.data);
        if (plate.icao === "KIAD") {
          if (!plate.loungeFleet) {
            plate.loungeFleet = createLoungeFleet(plate.data.features, standPts);
            plate.loungeLayer = new LoungeLayer(this.scene, plate.loungeFleet);
          }
          plate.loungeLayer?.update(dt, this.night, quality.loungeRaise, vehF, obstacles);
        }
        if (quality.serviceCap > 0) {
          if (!plate.vansLayer) plate.vansLayer = new VansLayer(this.scene);
          plate.vansLayer.ensure(plate.data.features, standPts);
          plate.vansLayer.update(dt, this.night, vehF, obstacles);
        } else {
          plate.vansLayer?.clear();
        }
      }
      if (quality.serviceCap > 0) {
        if (!this.serviceLayer) this.serviceLayer = new ServiceLayer(this.scene);
        const stands = this.svcStandsScratch;
        stands.length = 0;
        const isDelayed = this.bridge.getDelayed?.() === true;
        if (isDelayed) {
          for (const [hex, stop] of this.standByHexScratch) {
            stands.push({ ref: null, x: stop.x, y: stop.y, occupied: true, hex });
          }
        } else {
          // Fase 36: en vivo los sets heredan el veredicto compartido
          // (standMatch.ts): un stand cuyo ocupante asignado por
          // cercania no esta EN el stand (detenido en la taxilane de
          // enfrente) entra como libre y no recibe servicios. Con el
          // avion bien estacionado el veredicto pasa y el set es el
          // de siempre; la copia solo se asigna en el caso vetado.
          for (const p of this.plates) {
            const stops = INK ? this.standStopsFor(p.data) : null;
            const orientations = this.standOrientationsFor(p.data);
            for (const s of p.data.stands) {
              if (s.occupied && s.hex) {
                const ac = byHex.get(s.hex);
                if (ac && !this.atStandVerdict(p, ac, s.x, s.y, stops, orientations)) {
                  stands.push({ ...s, occupied: false, hex: null });
                  continue;
                }
              }
              stands.push(s);
            }
          }
        }
        // Fase 35: la lista de pistas se cachea por identidad de los
        // arrays de features de cada placa (solo cambian al cargar
        // geometria nueva): antes se rearmaba el array por frame.
        const rwCache = this.runwaysCache;
        let rwDirty = rwCache.srcFeatures.length !== this.plates.length;
        if (!rwDirty) {
          for (let i = 0; i < this.plates.length; i++) {
            if (rwCache.srcFeatures[i] !== this.plates[i].data.features) { rwDirty = true; break; }
          }
        }
        if (rwDirty) {
          const list: GeoFeature[] = [];
          const srcs: GeoFeature[][] = [];
          for (const p of this.plates) {
            srcs.push(p.data.features);
            for (const f of p.data.features) {
              if (f.kind === "runway") list.push(f);
            }
          }
          rwCache.srcFeatures = srcs;
          rwCache.list = list;
        }
        const runways = rwCache.list;
        // Fase 10.1: los sets (y el tractor de pushback) se ubican
        // contra la posicion DIBUJADA del avion (anclaje por tren de
        // morro), no contra el punto crudo: se pasa una vista del
        // mapa con x/y/rumbo ya corregidos para los aviones en tierra.
        // Fase 35: las copias corregidas salen de un pool por hex que
        // se muta en el lugar (antes, un spread {...ac} nuevo por
        // avion en tierra y frame). La capa de servicio solo lee el
        // mapa durante su update sincrono: compartir la copia es
        // seguro. Las entradas de aviones que ya no estan se podan al
        // final del barrido.
        const svcByHex = this.svcByHexScratch;
        svcByHex.clear();
        for (const [hex, ac] of byHex) {
          const xf = this.renderXforms.get(hex);
          if (xf && ac.ground) {
            let copy = this.svcCopyPool.get(hex);
            if (!copy) {
              copy = { ...ac };
              this.svcCopyPool.set(hex, copy);
            } else {
              Object.assign(copy, ac);
            }
            copy.x = xf.x;
            copy.y = xf.y;
            copy.headingDeg = xf.headingDeg;
            svcByHex.set(hex, copy);
          } else {
            svcByHex.set(hex, ac);
          }
        }
        for (const hex of this.svcCopyPool.keys()) {
          if (!byHex.has(hex)) this.svcCopyPool.delete(hex);
        }
        this.serviceLayer.update({
          stands,
          byHex: svcByHex,
          viewCx: view.cx,
          viewCy: view.cy,
          cap: quality.serviceCap,
          nowMs,
          vehicleScale: vehF,
          runways,
        });
        this.serviceLayer.setVisible(view.scale >= SERVICE_MIN_SCALE);
      } else {
        // Baja: sin sets ni camionetas (los lounges siguen, sin subir).
        this.serviceLayer?.clear();
      }
    } catch (err) {
      console.warn("[Aeropuertitos] Capa de vehiculos desactivada por error:", err);
      this.vehiclesError = true;
      this.clearVehicles();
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
    const size = this.renderer.getSize(this.scratchSize);
    if (size.x !== W || size.y !== H) {
      this.renderer.setSize(W, H, false);
    }

    // Fase 20: la vista vigente manda primero: en cenital la orbita
    // del frame es la sintetica (vertical, norte arriba) y el shadow
    // map queda fuera via applyQuality; la orbita del usuario no se
    // toca y vuelve a mandar al regresar a la inclinada.
    this.topDown = this.readTopDown();
    this.orbit = effectiveOrbit(this.readOrbit(), this.topDown);
    this.applyQuality();
    this.rebuildIfNeeded();
    const view = this.bridge.getView();
    // Fase 9: orbita del frame y huella de suelo REAL bajo la camara
    // (con acimut es un rombo; su caja envolvente alimenta los tiles y
    // la cobertura de sombras). En default la huella es el rectangulo
    // alineado de siempre.
    const footprint = groundFootprintRect(view, this.orbit, W, H);
    this.updateCamera(view, W, H, this.orbit);
    this.updateSun(view, footprint);
    this.updateTiles(view, footprint);

    const snapshot = this.bridge.getAircraft();
    const byHex = this.byHex;
    byHex.clear();
    for (const a of snapshot) byHex.set(a.hex, a);
    this.updateAircraft(snapshot, dt, nowMs, footprint);
    this.updateLightStyle(view);
    this.updateFixtureStyle(view);
    this.updateFlashers(nowMs / 1000);
    this.updateBridges(dt, nowMs, byHex);
    this.updateVehicles(dt, nowMs, byHex, view);
    if (INK) this.updateLife(nowMs, view, snapshot);
    this.updateRing(byHex);
    this.updateAnchors(W, H);

    // Sombras bajo demanda (Fase 6): con autoUpdate en false, el shadow
    // map solo se re-renderiza si cambio algo que lo afecta: la vista
    // (la luz sigue al centro), el modo noche, el conjunto de aviones o
    // sus posiciones cuantizadas a metros, o un puente a mitad de
    // animacion. Escena quieta = cero costo de sombras.
    if (this.renderer.shadowMap.enabled) {
      // Fase 12.2 (auditoria): la suma de posiciones incluia TODOS
      // los aviones del feed, asi que un avion moviendose a 30 km
      // (fuera de la camara de sombras, que cubre como maximo 6 km)
      // forzaba un re-render del shadow map sin cambiar una sola
      // sombra visible. Ahora solo cuentan los aviones dentro de la
      // cobertura (la misma cuenta que updateSun: lado de la huella
      // capado a [800, 6000]), cuantizados a 2 m, y el aporte de los
      // puentes en animacion es numerico (antes concatenaba un string
      // por frame).
      const fpSide = Math.max(footprint.maxX - footprint.minX, footprint.maxY - footprint.minY);
      const coverHalf = Math.min(6000, Math.max(800, fpSide)) / 2 + 100;
      let posSum = 0;
      for (const a of snapshot) {
        if (Math.abs(a.x - view.cx) > coverHalf || Math.abs(a.y - view.cy) > coverHalf) continue;
        posSum += Math.round(a.x / 2) * 3 + Math.round(a.y / 2) * 7;
      }
      let bridgeAnim = 0;
      for (const p of this.plates) {
        for (const b of p.bridges.values()) {
          const e = b.fsm.extension;
          if (e > 0.02 && e < 0.98) bridgeAnim += Math.round(e * 20);
        }
      }
      const key = [
        Math.round(view.cx), Math.round(view.cy), Math.round(view.scale * 1000),
        this.night, snapshot.length, posSum, bridgeAnim, this.fullCount,
        // Fase 9: girar o inclinar la camara cambia que sombras caen en
        // pantalla: la orbita entra en la clave (cuantizada para no
        // re-renderizar por ruido sub-pixel del gesto).
        Math.round(this.orbit.azimuthDeg * 2), Math.round(this.orbit.tiltFactor * 200),
      ].join("|");
      if (key !== this.shadowKey) {
        this.shadowKey = key;
        this.renderer.shadowMap.needsUpdate = true;
      }
    }

    this.preview?.run(this.renderer, this.bridge.previews, nowMs, this.night);
    this.renderer.info.autoReset = !this.ink;
    if (this.ink) this.renderer.info.reset();
    if (this.ink) this.ink.render(this.renderer, this.scene, this.camera, view.scale, this.night);
    else this.renderer.render(this.scene, this.camera);
  }

  // Fase 9: lee la orbita del bridge y la sanea. Cualquier error o
  // valor fuera de rango cae al default (acimut 0, factor 0,55): la
  // camara libre nunca puede dejar la vista en un estado roto.
  private readOrbit(): OrbitState {
    try {
      return sanitizeOrbit(this.bridge.getOrbit());
    } catch {
      return { ...DEFAULT_ORBIT };
    }
  }

  // Fase 20: lee la vista cenital del bridge. Cualquier error cae a
  // inclinada (la vista de siempre), nunca a una camara rota.
  private readTopDown(): boolean {
    try {
      return this.bridge.getTopDown() === true;
    } catch {
      return false;
    }
  }

  private updateCamera(view: ViewState, W: number, H: number, orbit: OrbitState): void {
    const halfW = W / 2 / view.scale;
    const halfH = H / 2 / view.scale;
    const cam = this.camera;
    cam.left = -halfW;
    cam.right = halfW;
    cam.top = halfH;
    cam.bottom = -halfH;
    const tx = view.cx;
    const tz = -view.cy;
    // Fase 11: el plano lejano se extiende con el alcance de la huella
    // visible: en la Regional la escena mide ~40 km y el far fijo de
    // las fases anteriores (26000) recortaria las esquinas al encuadrar
    // los dos aeropuertos. El near queda en 100 como siempre: a la
    // distancia de camara de 9 km la precision de profundidad es de
    // ~5 cm, suficiente para los tiles a +15 cm con polygonOffset.
    const reach = Math.hypot(halfW, halfH / Math.max(0.3, orbit.tiltFactor));
    cam.near = 100;
    // Posicion sobre la esfera alrededor del centro: el factor es el
    // seno de la elevacion y el acimut rota el desplazamiento horizontal
    // (en default: camara al sur y arriba, mirando al norte, como
    // siempre). La direccion del sol NO depende de esto: las sombras
    // quedan fijas al mundo y rotan con la escena, como debe ser.
    const sinEl = orbit.tiltFactor;
    const cosEl = Math.sqrt(Math.max(0, 1 - sinEl * sinEl));
    const az = (orbit.azimuthDeg * Math.PI) / 180;
    // Muy de lejos (Regional) el borde de abajo quedaba detras de la camara
    // y el plano cercano lo cortaba: la camara se aleja lo que haga falta.
    const dist = Math.max(CAM_DIST, (halfH * cosEl) / Math.max(0.3, sinEl) + 1500);
    cam.far = Math.max(26000, dist + reach + 2500);
    cam.position.set(
      tx + dist * cosEl * Math.sin(az),
      dist * sinEl,
      tz + dist * cosEl * Math.cos(az)
    );
    // Fase 20: en cenital la camara queda exactamente sobre la
    // vertical (cosEl = 0) y la direccion de vista es -Y: el up por
    // defecto (0,1,0) seria paralelo a la vista y el lookAt caeria en
    // su epsilon interno con una orientacion no garantizada. Con up
    // (0,0,-1) la pantalla queda norte arriba exacto (derecha = este,
    // arriba = norte), que es la proyeccion cenital de siempre. En
    // inclinada el up es el clasico (0,1,0).
    if (this.topDown) cam.up.set(0, 0, -1);
    else cam.up.set(0, 1, 0);
    cam.lookAt(tx, 0, tz);
    cam.updateProjectionMatrix();
  }

  private updateSun(view: ViewState, footprint: GroundExtent): void {
    // Cobertura del mapa de sombras: el lado de la huella visible real
    // (con orbita la huella crece en diagonal; sin orbita coincide con
    // el ancho de pantalla en metros de siempre, salvo retrato, donde
    // ahora tambien cubre el alto).
    const fpSide = Math.max(footprint.maxX - footprint.minX, footprint.maxY - footprint.minY);
    const cover = Math.min(6000, Math.max(800, fpSide));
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
      // En tinta el sol viene del SO: fachada sur clara, este en sombra.
      this.sun.position.set(view.cx + (INK ? -2200 : 2600), 4200, tz + (INK ? 2300 : 1800));
    }
    this.sun.target.position.set(view.cx, 0, tz);
    this.sun.target.updateMatrixWorld();
  }

  private lastCastShadows: boolean | null = null;

  private updateAircraft(
    snapshot: GlAircraftState[],
    dt: number,
    nowMs: number,
    footprint: GroundExtent
  ): void {
    // Fase 12.2: el set de vistos se reutiliza entre frames (antes se
    // asignaba uno nuevo por frame, como el resto de asignaciones que
    // la auditoria marco en el loop).
    const seen = this.seenScratch;
    seen.clear();
    const quality = this.bridge.getQuality();
    // Fase 16: rectangulo de cadencia = huella de suelo real de la
    // camara (la de la Fase 9, con orbita y todo) expandida por el
    // margen de viewCulling. Dentro: actualizacion por frame. Fuera:
    // cadencia de 500 ms (el nodo ni se toca; el frustum ya lo
    // descarta en GPU y su estado es funcion pura del tiempo).
    const viewRect: WorldRect = expandWorldRect(footprint, viewMarginM(footprint));
    const inViewOf = (ac: GlAircraftState): boolean => pointInRect(viewRect, ac.x, ac.y);
    const castShadows =
      quality.aircraftShadows &&
      snapshot.length <= SHADOW_OFF_AIRCRAFT_OVER;
    if (castShadows !== this.lastCastShadows) {
      this.lastCastShadows = castShadows;
      for (const node of this.aircraft.values()) {
        node.outer.traverse((o) => {
          // El charco de luz nocturno (Fase 12) nunca proyecta sombra.
          if (o.name === "apronGlow") { (o as THREE.Mesh).castShadow = false; return; }
          if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = castShadows;
        });
      }
    }
    // Fase 8.1: parametros una sola vez por avion y resolucion de LOD
    // de toda la flota (histeresis + tope del escalon, ver lod.ts). El
    // largo proyectado usa la escala de la vista compartida.
    const view = this.bridge.getView();
    const selectedHex = this.bridge.getSelectedHex();
    // Fase 8.3: factor de tamano de dibujo; el LOD se decide por el
    // largo PROYECTADO del modelo ya escalado.
    const sizeF = this.bridge.getAircraftSizeFactor();
    const paramsByHex = this.paramsByHexScratch;
    paramsByHex.clear();
    const lodItems = this.lodItemsScratch;
    // Fase 35: los items tambien salen de un pool por indice (antes se
    // asignaba un objeto por avion y frame solo para resolver el LOD).
    for (let i = 0; i < snapshot.length; i++) {
      const ac = snapshot[i];
      const params = modelParams(ac.type, ac.category, prefixForCallsign(ac.callsign));
      paramsByHex.set(ac.hex, params);
      // Fase 16: un avion fuera de vista no consume cupo FULL: su
      // largo proyectado entra como 0 (deseo SIMPLE por la regla de
      // siempre) y el tope se reparte entre los visibles, rankeados
      // por tamano como siempre. El seleccionado entra con su px
      // real este donde este (es siempre FULL y siempre se
      // actualiza). Al reentrar en vista, el avion recupera su px y
      // vuelve a competir por el cupo en el frame siguiente.
      const visible = ac.hex === selectedHex || inViewOf(ac);
      let item = lodItems[i];
      if (!item) {
        item = { hex: "", px: 0, selected: false, current: "simple" };
        lodItems[i] = item;
      }
      item.hex = ac.hex;
      item.px = visible ? params.length * view.scale * sizeF : 0;
      item.selected = ac.hex === selectedHex;
      item.current = this.aircraft.get(ac.hex)?.lod ?? "simple";
    }
    lodItems.length = snapshot.length;
    const lods = resolveLodsInto(lodItems, quality.fullLodCap, this.lodsScratch);
    let fulls = 0;
    for (const l of lods.values()) if (l === "full") fulls++;
    this.fullCount = fulls;
    // Fase 10.1: stands por ocupante (el matching de la Fase 2 viaja
    // en los datos en vivo: cada stand trae el hex de su avion). Es el
    // punto de parada al que se ancla el tren de morro del estacionado.
    // Fase 12.1: ademas, la ORIENTACION derivada del stand (ver
    // standOrientation.ts): el estacionado se dibuja con el rumbo de
    // la puerta, no con el rumbo ADS-B (a menudo el ultimo de rodaje
    // o un valor congelado, con el avion "mirando a la pista").
    const standByHex = this.standByHexScratch;
    standByHex.clear();
    const standHeadingByHex = this.standHeadingByHexScratch;
    standHeadingByHex.clear();
    const isDelayed = this.bridge.getDelayed?.() === true;
    for (const p of this.plates) {
      const orientations = this.standOrientationsFor(p.data);
      const stops = INK ? this.standStopsFor(p.data) : null;
      if (isDelayed) {
        // Delayed playback: match parked ground aircraft by their delayed
        // rendered position against stand stop marks rather than live T=now occupancy.
        // Fase 35: el Set de reclamados es un scratch (antes, uno nuevo por frame).
        const claimedStands = this.claimedStandsScratch;
        claimedStands.clear();
        for (const ac of snapshot) {
          if (!ac.ground || ac.pushback || (ac.speedKt ?? 0) >= 2) continue;
          if (standByHex.has(ac.hex)) continue;
          const cached = this.standVerdictCache.get(ac.hex);
          if (cached && Math.hypot(cached.x - ac.x, cached.y - ac.y) < 5 && !claimedStands.has(cached.key)) {
            claimedStands.add(cached.key);
            standByHex.set(ac.hex, cached.stop);
            if (cached.heading != null) standHeadingByHex.set(ac.hex, cached.heading);
            continue;
          }
          let bestKey: string | null = null;
          let bestD = Infinity;
          let bestStop: { x: number; y: number; room?: number } | null = null;
          let bestHeading: number | null = null;
          for (const s of p.data.stands) {
            const sk = standPointKey(s.x, s.y);
            if (claimedStands.has(sk)) continue;
            const stop = stops?.get(sk);
            const sx = stop ? stop.x : s.x;
            const sy = stop ? stop.y : s.y;
            const d = Math.hypot(sx - ac.x, sy - ac.y);
            if (d >= bestD) continue;
            // Fase 36: la cercania a la marca (antes 40 m pelados) no
            // alcanza: manda el veredicto compartido de standMatch.ts
            // (captura a la pose, rumbo y veto de pavimento). Un avion
            // detenido sobre la taxilane ya no matchea el stand de
            // enfrente.
            if (!this.atStandVerdict(p, ac, s.x, s.y, stops, orientations)) continue;
            bestD = d;
            bestKey = sk;
            bestStop = stop ?? { x: s.x, y: s.y };
            bestHeading = stop ? stop.headingDeg : orientations.get(sk)?.headingDeg ?? null;
          }
          if (bestKey && bestStop) {
            claimedStands.add(bestKey);
            standByHex.set(ac.hex, bestStop);
            if (bestHeading != null) standHeadingByHex.set(ac.hex, bestHeading);
            this.standVerdictCache.set(ac.hex, { x: ac.x, y: ac.y, key: bestKey, stop: bestStop, heading: bestHeading });
          } else {
            this.standVerdictCache.delete(ac.hex);
          }
        }
        continue;
      }
      for (const s of p.data.stands) {
        if (s.occupied && s.hex) {
          const stop = stops?.get(standPointKey(s.x, s.y));
          if (stops) {
            // Solo el que ya esta detenido cerca de la marca: al que
            // todavia entra, o ya sale, lo mueve el ADS-B.
            const ac = this.byHex.get(s.hex);
            if (!stop || !ac || (ac.speedKt ?? 0) >= 2) continue;
            // Fase 36: el "reach" viejo (max(45, |marca - punto| + 10),
            // hasta ~65 m) dejaba anclar como estacionado a un avion
            // detenido en la taxilane frente a la terminal; manda el
            // veredicto compartido de standMatch.ts (captura a las
            // poses del stand, rumbo y veto de pavimento).
            if (!this.atStandVerdict(p, ac, s.x, s.y, stops, orientations)) continue;
            standByHex.set(s.hex, stop);
            standHeadingByHex.set(s.hex, stop.headingDeg);
            continue;
          }
          // Sin marcas (clasica): el mismo veredicto contra el punto
          // del stand y su orientacion derivada.
          const ac = this.byHex.get(s.hex);
          if (!ac || !this.atStandVerdict(p, ac, s.x, s.y, stops, orientations)) continue;
          standByHex.set(s.hex, { x: s.x, y: s.y });
          const o = orientations.get(standPointKey(s.x, s.y));
          if (o) standHeadingByHex.set(s.hex, o.headingDeg);
        }
      }
    }
    this.renderXforms.clear();

    const tSec = nowMs / 1000;
    let updatedCount = 0;
    let rebuilds = 0;
    for (const ac of snapshot) {
      seen.add(ac.hex);
      // Fase 16: compuerta de cadencia. Un nodo fuera de vista que
      // no toca actualizar se salta ENTERO (matriz, luces, suavizados
      // y hasta el cambio de LOD quedan para su tick): el frustum ya
      // lo descarta en GPU, y como el estado muestreado es funcion
      // pura del tiempo, al reentrar el tick lo deja exacto con el
      // dt acumulado (dtN), sin deriva ni correccion. La creacion de
      // un nodo nuevo nunca se salta (costo unico).
      const prevNode = this.aircraft.get(ac.hex);
      if (
        prevNode &&
        !shouldUpdateNode({
          inView: inViewOf(ac),
          always: ac.hex === selectedHex,
          lastUpdateMs: prevNode.lastUpdateMs,
          nowMs,
        })
      ) {
        continue;
      }
      updatedCount++;
      const dtN =
        prevNode && prevNode.lastUpdateMs > 0
          ? Math.min(0.5, Math.max(dt, (nowMs - prevNode.lastUpdateMs) / 1000))
          : dt;
      const params = paramsByHex.get(ac.hex)!;
      const lod = lods.get(ac.hex) ?? "simple";
      const far = lod === "simple" && wantFar(params.length * view.scale * sizeF, prevNode?.far ?? false, ac.hex === selectedHex);
      const livery = resolveLivery(ac.callsign, ac.reg);
      const key = `${geometryKey(params, lod)}|${livery.id}|${params.cargo ? "cargo" : "pax"}${far ? "|far" : ""}`;
      let node = this.aircraft.get(ac.hex);
      const defer = !!node && node.paramsKey !== key && ac.hex !== selectedHex && rebuilds >= MAX_REBUILDS_PER_FRAME;
      if (!node || (node.paramsKey !== key && !defer)) {
        if (node) rebuilds++;
        if (node) {
          this.scene.remove(node.outer);
          disposeAircraftLights(node.lights);
        }
        const mats = liveryMaterials(livery, ac.reg, params, lod, quality.liverySideMaxPx);
        const built = buildAircraft(params, mats, lod, far);
        built.group.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = castShadows;
        });
        const outer = new THREE.Group();
        outer.userData.hex = ac.hex; // para el picking por raycast (Fase 6)
        const inner = new THREE.Group();
        inner.add(built.group);
        outer.add(inner);
        this.scene.add(outer);
        node = {
          outer, inner, props: built.props, gear: built.gear, propBlades: built.propBlades, paramsKey: key,
          heading: (INK ? standHeadingByHex.get(ac.hex) : null) ?? ac.headingDeg ?? 0, bank: 0, pitch: 0, lastSeenAt: nowMs,
          lod, far, phase: phaseForId(ac.hex), lights: built.lights,
          sizeF: 0, // se aplica abajo, junto con el resto del frame
          glow: null,
          lightsNight: null,
          lastUpdateMs: 0, // la pone el cierre de esta actualizacion
          stop: null, park: standByHex.has(ac.hex) ? 1 : 0,
        };
        this.aircraft.set(ac.hex, node);
      }
      // Fase 8.3: escala uniforme de dibujo sobre el grupo (la sombra
      // sale del propio modelo escalado). Se reaplica si el usuario
      // cambia el selector con el avion ya en escena.
      if (node.sizeF !== sizeF) {
        node.sizeF = sizeF;
        node.outer.scale.setScalar(sizeF);
      }
      node.outer.scale.setScalar(sizeF * (ac.stale ? 0.9 : ac.remembered ? 0.94 : 1));
      node.lastSeenAt = nowMs;
      if (!defer) node.lod = lod;
      // Fase 29: de dia, el avion lejano (un punto de pocos px) no lleva
      // luces: no se distinguian y eran draws de mas.
      node.lights.group.visible = this.night || !node.far;
      // Luces (Fase 8.1): opacidades por frame desde los patrones puros
      // de lights.ts. Baliza siempre; navegacion segun dia/noche;
      // strobes solo en el aire o rodando, y apagados en el escalon Baja.
      const lights = node.lights;
      // Fase 12.1 (R2): escala nocturna de los sprites de luces, solo
      // al cambiar dia/noche (una comparacion por frame, sin costo).
      if (node.lightsNight !== this.night) {
        node.lightsNight = this.night;
        applyLightsNightScale(lights, this.night);
      }
      const navO = 0.9 * navFactor(this.night);
      for (const m of lights.navMats) m.opacity = navO;
      lights.beaconMat.opacity = beaconIntensity(tSec, node.phase) * (this.night ? 1 : 0.8);
      lights.strobeMat.opacity =
        quality.strobes && strobesActive(ac.ground, ac.speedKt)
          ? strobeIntensity(tSec, node.phase) * strobeFactor(this.night)
          : 0;
      // Fase 28: un sprite apagado no se dibuja (de dia eran un tercio
      // de los draws del cuadro).
      for (let i = 0; i < lights.navMats.length; i++) {
        lights.navMats[i].visible = lights.navMats[i].opacity > 0.01;
      }
      lights.beaconMat.visible = lights.beaconMat.opacity > 0.01;
      lights.strobeMat.visible = lights.strobeMat.opacity > 0.01;
      // Rumbo suavizado + banqueo por velocidad de giro
      // Fase 12.1: si el avion ocupa un stand con orientacion
      // derivada, el rumbo objetivo es el de la puerta (el suavizado
      // del nodo lo gira en unos frames, sin saltos); en cualquier
      // otro caso manda el ADS-B, como siempre.
      let stopMark = ac.ground && !ac.pushback ? standByHex.get(ac.hex) ?? null : null;
      if (
        !stopMark &&
        ac.ground &&
        !ac.pushback &&
        node.stop &&
        shouldKeepStandLock(ac.x, ac.y, ac.speedKt, node.stop.x, node.stop.y)
      ) {
        stopMark = node.stop;
      }
      let targetHeading =
        renderedParkedHeading(
          ac.headingDeg,
          ac.ground && !ac.pushback
            ? standHeadingByHex.get(ac.hex) ?? null
            : null
        ) ?? node.heading;
      // Pushback: el avion va marcha atras y el feed da la direccion del
      // movimiento; no se da vuelta en el lugar.
      if (
        INK && ac.ground && !ac.pushback && !stopMark && (ac.speedKt ?? 0) < PUSHBACK_MAX_KT &&
        Math.abs(angleDeltaDeg(node.heading, targetHeading)) > 110
      ) targetHeading = (targetHeading + 180) % 360;
      const dHead = angleDeltaDeg(node.heading, targetHeading);
      const turnRate = dtN > 0 ? dHead / Math.max(dtN, 0.001) : 0;
      const nextHeading = node.heading + dHead * Math.min(1, dtN * 6);
      node.heading = Number.isFinite(nextHeading) ? nextHeading : 0;
      const targetBank = ac.ground ? 0 : Math.max(-25, Math.min(25, turnRate * 0.9));
      const nextBank = node.bank + (targetBank - node.bank) * Math.min(1, dtN * 3);
      node.bank = Number.isFinite(nextBank) ? nextBank : 0;
      // Pitch por velocidad vertical
      const rawVert = Number.isFinite(ac.vertRate) ? (ac.vertRate as number) : 0;
      const targetPitch = ac.ground
        ? 0
        : Math.max(-12, Math.min(12, (rawVert / 5000) * 10));
      const nextPitch = node.pitch + (targetPitch - node.pitch) * Math.min(1, dtN * 2);
      node.pitch = Number.isFinite(nextPitch) ? nextPitch : 0;

      // Convert MSL barometric altitude to AGL using the nearest plate's field
      // elevation so landing/departing planes touch down on the runway instead
      // of floating 100-900 m sideways over the grass in the tilted ortho view.
      const fieldElevFt = this.plates[0]?.data.elevationFt ?? 0;
      const aglFt = ac.altFt != null && Number.isFinite(ac.altFt) ? Math.max(0, ac.altFt - fieldElevFt) : 0;
      const rawAltY = ac.ground || aglFt <= 25 ? 0 : Math.min(MAX_ALT_Y_M, aglFt * 0.3048);
      const altY = Number.isFinite(rawAltY) ? rawAltY : 0;
      // Fase 10.1: en tierra el modelo NO se centra en el punto ADS-B
      // (el morro terminaba dentro de la terminal): se ancla por el
      // tren de morro, apoyado en el stand si lo ocupa o en el propio
      // punto reportado si no (ver parkedAnchor.ts). El rumbo de la
      // correccion es el suavizado del nodo, el mismo con el que se
      // dibuja. En el aire, la posicion es la reportada, sin tocar.
      // Fase 35: el anclaje escribe en scratches (entrada y dos
      // resultados): antes asignaba el objeto de entrada y 1-2
      // resultados por avion y frame.
      const anchorIn = this.anchorInputScratch;
      const anchorAt = (stand: { x: number; y: number } | null, out: ParkedAnchorResult) => {
        anchorIn.x = ac.x;
        anchorIn.y = ac.y;
        anchorIn.headingDeg = ac.headingDeg == null && !stand ? null : node.heading;
        anchorIn.ground = ac.ground;
        anchorIn.lengthM = params.length;
        anchorIn.sizeF = sizeF;
        anchorIn.stand = stand;
        return parkedAnchorTransformInto(anchorIn, out);
      };
      let xf = anchorAt(INK ? null : stopMark, this.anchorScratchA);
      if (INK) {
        if (stopMark) node.stop = stopMark;
        node.park += ((stopMark ? 1 : 0) - node.park) * Math.min(1, dtN * 0.9);
        if (node.park < 0.005 || !ac.ground) { node.park = 0; node.stop = null; }
        if (node.stop) {
          const at = anchorAt(node.stop, this.anchorScratchB);
          const bx = xf.x + (at.x - xf.x) * node.park;
          const by = xf.y + (at.y - xf.y) * node.park;
          xf.x = bx;
          xf.y = by;
          xf.snapped = at.snapped;
        }
      }
      if (!Number.isFinite(xf.x) || !Number.isFinite(xf.y)) continue;
      this.renderXforms.set(ac.hex, { x: xf.x, y: xf.y, headingDeg: node.heading });
      node.outer.position.set(xf.x, altY, -xf.y);
      node.outer.rotation.y = headingToRotY(node.heading);
      // Banqueo: girar a la derecha (rumbo creciente) inclina el ala
      // derecha (+Z local) hacia abajo = rotacion +X en el grupo interno.
      node.inner.rotation.x = (node.bank * Math.PI) / 180;
      node.inner.rotation.z = (node.pitch * Math.PI) / 180;
      // Fase 10: tren visible en tierra o bajo (< 1.500 ft); arriba se
      // asume retraido. Turbohelices FULL: disco girando en movimiento
      // o en el aire, palas quietas en puerta (propMode).
      if (node.gear) node.gear.visible = gearVisible(ac.ground, ac.altFt);
      // Fase 12: de noche, cada avion en puerta queda dentro de un
      // charco de luz calida de plataforma (los floodlights reales
      // iluminan el avion y el hormigon alrededor): es lo que permite
      // ubicar los aviones estacionados de un vistazo, sumado a los
      // charcos horneados en la textura de suelo. En el aire o de dia
      // no hay charco.
      const wantGlow = this.night && ac.ground;
      if (wantGlow && !node.glow) {
        node.glow = this.makeAircraftGlow(params);
        node.outer.add(node.glow);
      }
      if (node.glow) node.glow.visible = wantGlow;
      if (node.propBlades.length > 0) {
        const spinning = propMode(params.propellers, ac.ground, ac.speedKt) === "spin";
        for (const d of node.props) d.visible = spinning;
        for (const b of node.propBlades) b.visible = !spinning;
      }
      for (const prop of node.props) if (prop.visible) prop.rotation.x += dtN * 42;
      node.lastUpdateMs = nowMs;
    }
    this.lastAircraftUpdated = updatedCount;
    this.lastAircraftTotal = snapshot.length;
    // Fase 35: borrar durante la iteracion (antes se copiaba el Map
    // entero a un array por frame solo para este barrido).
    for (const [hex, node] of this.aircraft) {
      if (!seen.has(hex)) {
        this.scene.remove(node.outer);
        disposeAircraftLights(node.lights);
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
    // El anillo rodea al modelo DIBUJADO: tambien escala (Fase 8.3) y
    // se centra en la posicion DIBUJADA (Fase 10.1: con el anclaje por
    // tren de morro, el punto crudo del ADS-B ya no es el centro).
    const r = Math.max(params.length, params.span) * 0.72 * this.bridge.getAircraftSizeFactor();
    this.ring.scale.set(r, r, 1);
    const xf = this.renderXforms.get(ac.hex);
    this.ring.position.set(xf?.x ?? ac.x, 0.4, -(xf?.y ?? ac.y));
    this.ring.visible = true;
  }

  private updateAnchors(W: number, H: number): void {
    const anchors = this.bridge.anchors;
    const v = this.scratchV;
    // Fase 35: las tuplas de ancla se reusan por hex (antes, un array
    // [x, y] nuevo por avion y frame, y un clear() que los tiraba
    // todos). Los hex que salen de pantalla o de la escena se borran
    // al final del barrido, durante la propia iteracion.
    for (const [hex, node] of this.aircraft) {
      v.copy(node.outer.position);
      v.y += 4;
      v.project(this.camera);
      let keep = false;
      if (v.z <= 1) {
        const sx = (v.x * 0.5 + 0.5) * W;
        const sy = (-v.y * 0.5 + 0.5) * H;
        if (sx >= -90 && sy >= -90 && sx <= W + 90 && sy <= H + 90) {
          let tuple = anchors.get(hex);
          if (!tuple) {
            tuple = [0, 0];
            anchors.set(hex, tuple);
          }
          tuple[0] = sx;
          tuple[1] = sy;
          keep = true;
        }
      }
      if (!keep) anchors.delete(hex);
    }
    for (const hex of anchors.keys()) {
      if (!this.aircraft.has(hex)) anchors.delete(hex);
    }
    this.bridge.onAnchorsUpdated?.();
  }
}

// Textura acanalada clasica de jet bridge: bandas verticales y franja de
// ventanas, procedural en un canvas chico.
function makeRibbedMaterial(): THREE.Material {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  // Fase 18: la base baja de #ccd1d3 a un gris mas cerrado y el pie
  // lleva franja oscura: contra el muro cortina nuevo (vidrio mas
  // oscuro) el puente casi blanco se fundia con la fachada; ahora se
  // recorta por valor y por el borde inferior.
  ctx.fillStyle = "#b4babe";
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = "rgba(70,80,88,0.35)";
  for (let x = 0; x < 128; x += 10) ctx.fillRect(x, 0, 3, 64);
  ctx.fillStyle = "rgba(38,44,50,0.55)";
  ctx.fillRect(0, 56, 128, 8);
  ctx.fillStyle = "#22303c";
  ctx.fillRect(0, 14, 128, 15);
  ctx.fillStyle = "rgba(255,255,255,0.25)";
  ctx.fillRect(0, 44, 128, 4);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 1);
  tex.colorSpace = THREE.SRGBColorSpace;
  return surface({ map: tex, roughness: 0.8 });
}
