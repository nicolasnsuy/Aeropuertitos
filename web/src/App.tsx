import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { DEMO, DEMO_TIME, DEMO_VIEW, INK, demoLive } from "./mode";
import type { AirportConfig, GeoFeature, Geometry, LiveAircraft, LiveData, NasrData, StandInfo, TaxiRouteData } from "./types";
import { airlineForCallsign } from "./airlines";
import { buildAirfieldLights, lightDotOpacity, type AirfieldLight } from "./airfieldLights";
import { parkedAnchorTransform } from "./parkedAnchor";
import { rememberedAircraft } from "./parked";
import LabelOverlay from "./LabelOverlay";
import Panel from "./ui/Panel";
import { CLOUD_START_M } from "./gl/fieldMarks";
import { COLLECTION_V2_KEY, collectionId, loadInkCollection } from "./collectionInk";
import { pickTv, pushRecent, TV_HOLD_MS, TV_MOVE_MS, tvScale, tvView, type CameraView, type TvCandidate } from "./tv";
import { buildTaxiIndex, taxiOffset, type TaxiIndex } from "./taxiSnap";
import {
  KT_TO_MS,
  createMotionSample,
  createMotionState,
  motionOnFix,
  motionSample,
  type MotionSample,
  type MotionState,
} from "./motion";
import { PlaybackBuffer, sampleDelayed } from "./playback";
import {
  applyDeparture,
  createDepartureState,
  departureStandFromOrientation,
  type DepartureStand,
  type DepartureState,
} from "./departure";
import { enforceGroundSeparation, type SeparationItem } from "./traffic";
import { findShadowHexes, type DedupeEntry } from "./dedupe";
import {
  TILT_FACTOR,
  airportOffset,
  fitRectForFeatures,
  fitViewForRect,
  mergeAircraft,
  projectLatLon,
  screenToWorld,
  tiltFactor,
  worldToScreen,
  ZOOM,
  effScaleOf,
  type SourcedAircraft,
  type ViewState,
} from "./view";
import { aircraftSize } from "./aircraftTypes";
import { resolveLivery, allLiveries, type Livery } from "./liveries";
import {
  isSeenCandidate,
  loadCollection,
  markSeen,
  resetCollection,
  saveCollection,
  type CollectionState,
  type SeenEntry,
} from "./collection";
import {
  OCCLUSION_MAX_SORTED_BUILDINGS,
  OCCLUSION_MIN_EFF_SCALE,
  aircraftSortKey,
  altitudeRaisePx,
  buildingSortKey,
  compareSortKeys,
  precomputeBuildings,
  type PrecompBuilding,
} from "./buildings";
import { planStatic } from "./staticCache";
import { drawAircraftModel, paintLiveryPreview } from "./drawAircraft";
import GlView from "./gl/GlView";
import type { GlAircraftState, GlBridge, GlPlateData } from "./gl/renderer";
import { offsetStands } from "./gl/plates";
import { groundExtent, texturePlan, type GroundExtent } from "./gl/groundTexture";
import { SAT_ATTRIBUTION, SatGroundManager, type SatPlateInfo } from "./satGround";
import { ghostMuteZones, type WorldPolygon } from "./ghostMute";
import {
  angleDeltaDeg,
  deriveStandOrientations,
  standPointKey,
  type StandOrientation,
} from "./standOrientation";
import { resolveRenderer, shouldMountGl } from "./rendererSelect";
import {
  TIER_LABEL,
  TIER_PARAMS,
  aircraftSizeFactor,
  fpsGateAllows,
  loadAircraftSize,
  loadGroundSetting,
  loadMotor,
  loadQualitySetting,
  loadTimeMode,
  resolveTier,
  saveAircraftSize,
  saveGroundSetting,
  saveMotor,
  saveQualitySetting,
  saveTimeMode,
  type AircraftSizeSetting,
  type GroundSetting,
  type MotorSetting,
  type QualitySetting,
  type QualityTier,
  type TierParams,
  type TimeMode,
} from "./quality";
import {
  collectDeviceSignals,
  effectiveTierParams,
  initialAutoPerf,
  initialAutoTier,
  nextAutoPerf,
  perfOverlayEnabled,
  type AutoPerfState,
  type PerfStats,
} from "./perfBudget";
import { createLoungeFleet, type LoungeFleet } from "./lounges";
import { offscreenPx } from "./viewCulling";
import { formatServerHealth, type ServerHealth } from "./serverHealth";
import {
  PALETTES,
  drawGroundLayer,
  fillBackground,
  hash2,
  mulberry32,
  pointInPolygon,
  polyCentroid,
  type Palette,
  type SceneAirport,
  type ToScreen,
} from "./groundLayer";
import { selectServiceRoads } from "./servicePlan";
import {
  ROAD_CLASS_MODELS,
  VEHICLE_MODELS,
  roadClassForIndex,
  vehicleScaleForAircraft,
  type RoadClass,
  type VehicleModelSpec,
} from "./vehicleModels";
import {
  loadMenuHiddenSaved,
  resolveInitialMenuHidden,
  saveMenuHidden,
  toggleMenuHidden,
  MOBILE_BREAKPOINT_PX,
} from "./prefs";
import {
  DOUBLE_TAP_ZOOM_FACTOR,
  GestureTracker,
  clampScale,
  pinchView,
  twistDeltaDeg,
  zoomAtPoint,
} from "./gestures";
import {
  DEFAULT_ORBIT,
  ORBIT_TILT_STEP,
  applyAzimuthDelta,
  applyTiltDelta,
  effectiveOrbit,
  isDefaultOrbit,
  orbitFromDrag,
  panDeltaOrbit,
  resetOrbit,
  rotateOrbitStep,
  sanitizeOrbit,
  zoomAtPointOrbit,
  type OrbitState,
} from "./gl/cameraOrbit";
import {
  buildSelectedInfo,
  sameSelectedInfo,
  type SelectedInfo,
} from "./selectedInfo";


const REGIONAL = "REGIONAL";
const REGIONAL_ICAOS = ["KIAD", "KDCA"];
// Lista de stands vacia y ESTABLE: el bridge GL la usa como "sin datos
// todavia" sin cambiar de identidad entre frames (ver getPlates).
const EMPTY_STANDS: StandInfo[] = [];


interface Track {
  // Fase 13: el movimiento ya no es prev/curr interpolado lineal:
  // es el estado del modelo predictivo de motion.ts (velocidad,
  // aceleracion y giro estimados, correccion que decae, detenido
  // anclado). Todos los consumidores muestrean con sampleTrack.
  motion: MotionState;
  // Fase 19: muestra renderizada PROPIA del track (sampleTrack
  // escribe aca: muestreo + maniobra de pushback de departure.ts) y
  // el estado de esa maniobra. La separacion en tierra (traffic.ts)
  // ajusta render.x/y en los pases visuales antes de dibujar.
  render: MotionSample;
  departure: DepartureState;
  data: SourcedAircraft;
  // Copia scratch de data con el rumbo y la altitud SUAVIZADOS del
  // frame ya escritos: los pases de dibujo leen de aca sin asignar
  // objetos por frame (se sincroniza con data en cada poll).
  drawData: SourcedAircraft;
}

// Salida y puesta del sol (algoritmo NOAA simplificado), en minutos UTC.
// Regla de noche de la Fase 2: es de dia desde 30 min antes de la salida del
// sol hasta 30 min despues de la puesta (aprox. el crepusculo civil).
function sunMinutesUTC(date: Date, lat: number, lon: number): { sunrise: number; sunset: number } {
  const DEG = Math.PI / 180;
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const doy = Math.floor((date.getTime() - start) / 86400000);
  const lngHour = lon / 15;
  const calc = (isRise: boolean) => {
    const t = doy + ((isRise ? 6 : 18) - lngHour) / 24;
    const M = 0.9856 * t - 3.289;
    let L = M + 1.916 * Math.sin(M * DEG) + 0.02 * Math.sin(2 * M * DEG) + 282.634;
    L = ((L % 360) + 360) % 360;
    let RA = Math.atan(0.91764 * Math.tan(L * DEG)) / DEG;
    RA = ((RA % 360) + 360) % 360;
    RA += Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90;
    RA /= 15;
    const sinDec = 0.39782 * Math.sin(L * DEG);
    const cosDec = Math.cos(Math.asin(sinDec));
    const cosH = (Math.cos(90.833 * DEG) - sinDec * Math.sin(lat * DEG)) / (cosDec * Math.cos(lat * DEG));
    if (cosH > 1 || cosH < -1) return isRise ? 0 : 1439;
    let H = Math.acos(cosH) / DEG;
    if (isRise) H = 360 - H;
    H /= 15;
    const T = H + RA - 0.06571 * t - 6.622;
    let UT = T - lngHour;
    UT = ((UT % 24) + 24) % 24;
    return UT * 60;
  };
  return { sunrise: calc(true), sunset: calc(false) };
}

function isNightAtAirport(cfg: AirportConfig, now = new Date()): boolean {
  const { sunrise, sunset } = sunMinutesUTC(now, cfg.lat, cfg.lon);
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  return !(mins >= sunrise - 30 && mins <= sunset + 30);
}

function fmtAge(sec: number | null | undefined): string {
  if (sec == null) return "sin datos";
  if (sec < 5) return "ahora";
  if (sec < 90) return `hace ${sec} s`;
  if (sec < 5400) return `hace ${Math.round(sec / 60)} min`;
  return `hace ${Math.round(sec / 3600)} h`;
}

function localTime(cfg: AirportConfig): string {
  try {
    return new Intl.DateTimeFormat("es-ES", {
      timeZone: cfg.timezone, hour: "2-digit", minute: "2-digit", hour12: false,
    }).format(new Date());
  } catch {
    return "";
  }
}

// Eje de una pista: extremos del path, o el par mas lejano si es poligono.
// Edificio extruido para el pase ordenado (oclusores, Fase 4): paredes
// sombreadas y techo claro, misma paleta que la Fase 3 (de noche, la paleta
// nocturna). La geometria viene precalculada (buildings.ts); aca solo se
// transforma el poligono y se levantan las paredes.
function drawBuildingExtruded(
  ctx: CanvasRenderingContext2D,
  b: PrecompBuilding,
  toScreen: ToScreen,
  view: ViewState,
  pal: Palette,
  night: boolean
) {
  const f = b.feature;
  const ground = f.path.map(([x, y]) => toScreen(x, y));
  const lift = b.heightM * view.scale * 0.9;
  const roof = ground.map(([sx, sy]) => [sx, sy - lift] as [number, number]);
  const [, centSy] = toScreen(b.cx, b.cy);
  for (let i = 0; i + 1 < ground.length; i++) {
    const midSy = (ground[i][1] + ground[i + 1][1]) / 2;
    ctx.beginPath();
    ctx.moveTo(ground[i][0], ground[i][1]);
    ctx.lineTo(ground[i + 1][0], ground[i + 1][1]);
    ctx.lineTo(roof[i + 1][0], roof[i + 1][1]);
    ctx.lineTo(roof[i][0], roof[i][1]);
    ctx.closePath();
    ctx.fillStyle = midSy >= centSy - lift / 2 ? pal.wall : pal.wallDark;
    ctx.fill();
  }
  ctx.beginPath();
  roof.forEach(([sx, sy], i) => (i === 0 ? ctx.moveTo(sx, sy) : ctx.lineTo(sx, sy)));
  ctx.closePath();
  ctx.fillStyle = pal.roof;
  ctx.fill();
  ctx.strokeStyle = night ? "rgba(0,0,0,0.45)" : "rgba(61,71,83,0.4)";
  ctx.lineWidth = 0.7;
  ctx.stroke();
}

interface Car {
  path: [number, number][];
  cum: number[];
  len: number;
  dist: number;
  speed: number;
  dir: 1 | -1;
  light: boolean;
  // Fase 8.3: camioneta de servicio (blanca, mas grande, ida y vuelta
  // en vez de dar la vuelta completa).
  van?: boolean;
  pingpong?: boolean;
  // Fase 14: clase del trafico de rutas (sedan / SUV / bus), que
  // define el contorno y el tamanio al dibujar.
  cls?: RoadClass;
}

// Fase 14: contorno cenital de un vehiculo segun su modelo
// (vehicleModels.ts), en el marco local ya rotado del canvas
// (x = adelante, y = derecha), escalado por k px/m. Deja el path
// listo para rellenar; la banda de ventanillas la pone quien dibuja
// en las mismas coordenadas.
function vehicleOutlinePath(
  ctx: CanvasRenderingContext2D,
  spec: VehicleModelSpec,
  k: number
): void {
  const pts = spec.outline;
  ctx.beginPath();
  pts.forEach(([fx, ry], i) => {
    if (i === 0) ctx.moveTo(fx * k, ry * k);
    else ctx.lineTo(fx * k, ry * k);
  });
  ctx.closePath();
}

function carPosition(car: Car, distOverride?: number): { x: number; y: number; ang: number } {
  // Fase 6: distOverride evita el spread {...car} por auto en cada frame
  // que hacia el loop de dibujo para mirar unos metros mas adelante.
  const d = Math.min(car.len - 0.01, Math.max(0, distOverride ?? car.dist));
  let i = 0;
  while (i < car.cum.length - 1 && car.cum[i + 1] < d) i++;
  const segLen = Math.max(0.001, car.cum[i + 1] - car.cum[i]);
  const k = (d - car.cum[i]) / segLen;
  const [x1, y1] = car.path[i];
  const [x2, y2] = car.path[i + 1];
  return { x: x1 + (x2 - x1) * k, y: y1 + (y2 - y1) * k, ang: Math.atan2(y2 - y1, x2 - x1) };
}

export default function App() {
  const [tvMode, setTvMode] = useState(() => new URLSearchParams(location.search).get("tv") === "1");
  // En la vista de tinta la TV usa el mismo WebGL que el resto.
  const tv2d = tvMode && !INK;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [airports, setAirports] = useState<AirportConfig[]>([]);
  const [scene, setScene] = useState<string>("KIAD");
  const [focus, setFocus] = useState<string>("KIAD");
  const [geoMap, setGeoMap] = useState<Record<string, Geometry>>({});
  const [nasrMap, setNasrMap] = useState<Record<string, NasrData | null>>({});
  const [liveMap, setLiveMap] = useState<Record<string, LiveData>>({});
  const [search, setSearch] = useState("");
  const [selectedHex, setSelectedHex] = useState<string | null>(null);
  const [follow, setFollow] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [mode, setMode] = useState<"auto" | "dia" | "noche">(DEMO ? DEMO_TIME : "auto");
  const [tilt, setTilt] = useState(true);
  const [tick, setTick] = useState(0);
  const [taxiRoute, setTaxiRoute] = useState<TaxiRouteData | null>(null);
  const [collection, setCollection] = useState<CollectionState>(() => (INK ? loadInkCollection() : loadCollection()));
  const [showCollection, setShowCollection] = useState(false);
  const [onlySpecials, setOnlySpecials] = useState(false);
  // Fase 5 (WebGL): estado del renderer 3D de la vista inclinada.
  const [glStatus, setGlStatus] = useState<"unknown" | "ready" | "failed">("unknown");
  const [glNoteDismissed, setGlNoteDismissed] = useState(false);
  // Fase 6: selectores de rendimiento y menu plegable, persistidos.
  const [qualitySetting, setQualitySetting] = useState<QualitySetting>(() => (INK ? "auto" : loadQualitySetting()));
  // Fase 12.2: el modo automatico ahora es una maquina de estados con
  // escalon + nivel de alivio (perfBudget.nextAutoPerf). El escalon
  // inicial sale de las senales del dispositivo: una GPU debil
  // arranca en Baja en vez de arrancar alto y degradarse a la vista.
  const [autoPerf, setAutoPerf] = useState<AutoPerfState>(() =>
    initialAutoPerf(initialAutoTier(collectDeviceSignals()))
  );
  const autoTier = autoPerf.tier;
  const [motor, setMotor] = useState<MotorSetting>(() => (INK ? "auto" : loadMotor()));
  // Fase 8.3: tamano de dibujo de los aviones (Real/Grande/Extra),
  // persistido; default Grande (1,35x) a pedido del usuario.
  const [aircraftSizeSetting, setAircraftSizeSetting] = useState<AircraftSizeSetting>(() => loadAircraftSize());
  const aircraftSizeFactorRef = useRef(1.35);
  aircraftSizeFactorRef.current = INK ? 1 : aircraftSizeFactor(aircraftSizeSetting);
  // Fase 15: tiempo de reproduccion (real / con retraso de 60 s),
  // persistido. El buffer rodante de fixes corre SIEMPRE (el poll lo
  // alimenta en los dos modos), asi al pasar a retraso ya hay
  // historia acumulada; la profundidad vigente se publica a 1 Hz
  // para el readout del panel ("Retraso: NN s").
  const [timeMode, setTimeMode] = useState<TimeMode>(() => {
    if (DEMO) return "real";
    if (!INK) return loadTimeMode();
    return new URLSearchParams(location.search).get("tiempo") === "real" ? "real" : "retraso";
  });
  const timeModeRef = useRef<TimeMode>(timeMode);
  timeModeRef.current = timeMode;
  const [delaySec, setDelaySec] = useState(0);
  const playbackRef = useRef<PlaybackBuffer | null>(null);
  if (!playbackRef.current) playbackRef.current = new PlaybackBuffer();
  // Fase 12: modo de suelo (Detallado/Satelital), persistido. El gestor
  // satelital vive en un ref: compone los canvas de foto por placa y
  // avisa cuando un set de tiles se completa (satEpoch sube y el
  // renderer reconstruye el suelo con la foto) o cuando una placa cae
  // (satNotice en el panel y esa placa vuelve a Detallado).
  const [groundSetting, setGroundSetting] = useState<GroundSetting>(() => (INK ? "detallado" : loadGroundSetting()));
  const groundSettingRef = useRef<GroundSetting>(groundSetting);
  groundSettingRef.current = groundSetting;
  const [satEpoch, setSatEpoch] = useState(0);
  const satEpochRef = useRef(0);
  satEpochRef.current = satEpoch;
  const [satNotice, setSatNotice] = useState<string | null>(null);
  const satMgrRef = useRef<SatGroundManager | null>(null);
  if (!satMgrRef.current) {
    const mgr = new SatGroundManager();
    mgr.onChange = () => setSatEpoch((e) => e + 1);
    mgr.onPlateFailed = (icao) => {
      setSatNotice(`Satelital no disponible en ${icao}: se usa el suelo Detallado.`);
    };
    satMgrRef.current = mgr;
  }
  // Fase 7: en movil sin preferencia guardada el menu arranca oculto
  // (el panel fijo se comia la pantalla del celular). La preferencia
  // guardada manda siempre; el default movil no se persiste hasta que
  // el usuario toca el toggle (ver el efecto de guardado).
  const [menuHidden, setMenuHidden] = useState<boolean>(() => {
    if (DEMO) return true;
    let w = 0;
    let coarse = false;
    try {
      w = window.innerWidth;
      coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
    } catch {
      // sin ventana (tests): default de escritorio
    }
    return resolveInitialMenuHidden(loadMenuHiddenSaved(), w, coarse);
  });
  const [fps, setFps] = useState(0);
  // Fase 12.2: detalle de rendimiento (tiempo de frame, DPR y, en
  // WebGL, draw calls/triangulos/memoria de renderer.info). Se
  // publica a 1 Hz junto con el FPS, nunca por frame.
  const [perfStats, setPerfStats] = useState<PerfStats | null>(null);
  // Fase 17: salud del servidor (GET /api/health) para el detalle de
  // rendimiento. null = sin dato aun o fetch fallido: la linea se esconde.
  const [serverHealth, setServerHealth] = useState<ServerHealth | null>(null);
  const perfOverlay = useMemo(
    () => perfOverlayEnabled(typeof window !== "undefined" ? window.location.search : ""),
    []
  );
  // Fase 6: snapshot de la ficha del avion seleccionado (refresco 2 Hz).
  const [selInfo, setSelInfo] = useState<SelectedInfo | null>(null);
  const [routeOn, setRouteOn] = useState(true);

  const viewRef = useRef<ViewState>({ cx: 0, cy: 0, scale: 0.09, tilt: true });
  // Fase 7: gestos tactiles (pan de un dedo, pinza de dos, tap y doble
  // tap) con la maquina de estados pura de gestures.ts. Reemplaza al
  // viejo dragRef de un solo puntero, que en el celular dejaba el mapa
  // sin zoom y a merced de los gestos del navegador.
  const gestureRef = useRef<GestureTracker | null>(null);
  if (!gestureRef.current) gestureRef.current = new GestureTracker();
  // Pan: los deltas chicos se acumulan hasta superar el umbral (como
  // hacia el viejo moved) para que un tap con micro-jitter no mueva el
  // mapa ni cancele el seguimiento.
  const panPendingRef = useRef({ dx: 0, dy: 0, moved: false });
  const tracksRef = useRef<Map<string, Track>>(new Map());
  // Fase 15: fuente unica de estado renderizado. En tiempo real,
  // el predictor de motion.ts; con retraso, la interpolacion del
  // buffer en el reloj corrido (playback.ts).
  // Fase 19: la muestra vive EN el track (t.render): sobre el
  // muestreo corre el post-proceso de salida de puerta
  // (departure.ts: pushback sintetizado si el feed no lo trae), y
  // los pases visuales ajustan t.render con la separacion minima en
  // tierra (traffic.ts) antes de dibujar. Cada consumidor lee la
  // muestra de un track por vez, como antes con el scratch unico.
  const sampleTrack = (t: Track, now: number): MotionSample => {
    const out = t.render;
    if (timeModeRef.current === "retraso") {
      const pb = playbackRef.current!;
      const fixes = pb.fixesFor(t.data.hex);
      if (!fixes) {
        out.valid = false;
        out.pushback = false;
        return out;
      }
      sampleDelayed(fixes, pb.renderTimeMs(now), out);
    } else {
      motionSample(t.motion, now, out);
    }
    // Contexto de stand solo cuando la muestra esta detenida y la
    // maniobra no esta ya armada (el armado persiste en el estado).
    let ctx: DepartureStand | null = null;
    if (out.valid && out.stopped && t.departure.phase !== "armed") {
      ctx = standContextNear(out.x, out.y);
    }
    applyDeparture(t.departure, out, ctx, now);
    return out;
  };
  // Fase 19: el stand (punto + orientacion derivada + punto de
  // taxilane) mas cercano a una posicion de la escena, a menos de
  // 30 m: es el contexto con el que se arma la maniobra de pushback.
  // Vale para los dos modos: en tiempo real coincide con la
  // ocupacion del vivo y con retraso sale de la posicion corrida
  // (la ocupacion del vivo es de AHORA, no del instante corrido).
  const standContextNear = (x: number, y: number): DepartureStand | null => {
    let bestD = 30;
    let best: DepartureStand | null = null;
    for (const ap of sceneAirportsRef.current) {
      const list = liveMapRef.current[ap.icao]?.stands?.list ?? [];
      if (!list.length) continue;
      const orientations = orientationTableFor(ap);
      for (const s of list) {
        const sx = s.x + ap.offset[0];
        const sy = s.y + ap.offset[1];
        const d = Math.hypot(sx - x, sy - y);
        if (d > bestD) continue;
        const o = orientations.get(standPointKey(sx, sy));
        if (!o) continue;
        bestD = d;
        best = departureStandFromOrientation(o);
      }
    }
    return best;
  };
  // Fase 19: pasada de separacion minima en tierra (traffic.ts)
  // sobre las muestras ya calculadas de todos los tracks: retiene a
  // los seguidores en las colas para que los modelos dibujados
  // (escalados) no se superpongan. Los items y su orden se reusan
  // entre pasadas (pool), sin asignaciones por frame.
  const sepItemsRef = useRef<SeparationItem[]>([]);
  const sepTracksRef = useRef<Track[]>([]);
  const applySeparationPass = (): void => {
    const items = sepItemsRef.current;
    const owners = sepTracksRef.current;
    items.length = 0;
    owners.length = 0;
    for (const t of tracksRef.current.values()) {
      const smp = t.render;
      if (!smp.valid || !smp.ground) continue;
      items.push({
        x: smp.x,
        y: smp.y,
        headingDeg: smp.headingDeg,
        speedMs: smp.speedMs,
        ground: true,
        parked: t.departure.phase === "armed",
        pushback: smp.pushback,
        lengthM: aircraftSize(t.data.type, t.data.category).length,
      });
      owners.push(t);
    }
    if (items.length < 2) return;
    enforceGroundSeparation(items, aircraftSizeFactorRef.current);
    for (let i = 0; i < items.length; i++) {
      owners[i].render.x = items[i].x;
      owners[i].render.y = items[i].y;
    }
  };
  const selectedRef = useRef<string | null>(null);
  const followRef = useRef(false);
  const tvRef = useRef<{ hex: string | null; since: number; checked: number; from: CameraView | null }>({ hex: null, since: 0, checked: 0, from: null });
  const tvRecentRef = useRef<string[]>([]);
  const mapExtentsRef = useRef<GroundExtent[]>([]);
  // Dentro de lo que no tapan las nubes (el mismo rectangulo de CloudRing).
  const onMap = (x: number, y: number): boolean =>
    mapExtentsRef.current.some((e) =>
      x > e.minX - CLOUD_START_M && x < e.maxX + CLOUD_START_M &&
      y > e.minY - CLOUD_START_M && y < e.maxY + CLOUD_START_M);
  // Un paso de la TV: elige avion cuando toca y lleva la camara hacia el.
  const stepTvRef = useRef<(now: number) => void>(() => {});
  const tvLastRef = useRef(0);
  stepTvRef.current = (now: number) => {
    const dtMs = Math.min(1000, now - tvLastRef.current);
    tvLastRef.current = now;
    const view = viewRef.current;
    const tv = tvRef.current;
    let smp = tv.hex && tracksRef.current.has(tv.hex) ? sampleTrack(tracksRef.current.get(tv.hex)!, now) : null;
    // El que se va del mapa cede el turno; se mira cada tanto, no por cuadro.
    const gone = !smp?.valid || (now - tv.since > TV_MOVE_MS && tv.checked < now - 1000 && !onMap(smp.x, smp.y));
    if (now - tv.checked > 1000) tv.checked = now;
    if (gone || now - tv.since > TV_HOLD_MS) {
      const list: TvCandidate[] = [];
      for (const t of tracksRef.current.values()) {
        const s = sampleTrack(t, now);
        if (!s.valid) continue;
        const delayed = timeModeRef.current === "retraso";
        list.push({
          hex: t.data.hex,
          ground: delayed ? s.ground : t.data.ground,
          speedKt: s.speedMs / KT_TO_MS,
          altFt: s.altFt ?? t.data.altFt ?? 0,
          onMap: onMap(s.x, s.y),
          remembered: !!t.data.remembered,
          pushback: !!s.pushback,
          special: resolveLivery(t.data.callsign, t.data.reg).special,
        });
      }
      const hex = pickTv(list, tvRecentRef.current, Math.random());
      if (hex) {
        tvRecentRef.current = pushRecent(tvRecentRef.current, hex);
        // El que sigue solo en la lista se queda, sin volver a viajar.
        tvRef.current = hex === tv.hex ? { ...tv, since: now } : {
          hex, since: now, checked: now, from: { cx: view.cx, cy: view.cy, scale: view.scale },
        };
        smp = sampleTrack(tracksRef.current.get(hex)!, now);
      } else if (!smp?.valid) return;
    }
    const { from, since, hex } = tvRef.current;
    if (!smp || !hex) return;
    const ground = timeModeRef.current === "retraso" ? smp.ground : tracksRef.current.get(hex)!.data.ground;
    const to = { cx: smp.x, cy: smp.y, scale: tvScale(ground) };
    // Ya en viaje, la escala solo se acerca de a poco (despegues).
    const next = from && now - since < TV_MOVE_MS
      ? tvView(from, to, (now - since) / TV_MOVE_MS, Math.min(window.innerWidth, window.innerHeight))
      : { ...to, scale: view.scale + (to.scale - view.scale) * (1 - Math.exp(-dtMs / 1500)) };
    view.cx = next.cx;
    view.cy = next.cy;
    view.scale = next.scale;
  };
  const nightRef = useRef(false);
  const routeRef = useRef<TaxiRouteData | null>(null);
  const lightsRef = useRef<AirfieldLight[]>([]);
  const searchRef = useRef("");
  const tiltRef = useRef(true);
  const focusRef = useRef("KIAD");
  const sceneRef = useRef("KIAD");
  const liveMapRef = useRef<Record<string, LiveData>>({});
  const lastInteractRef = useRef(0);
  const fittedForRef = useRef<string | null>(null);
  const carsRef = useRef<Car[]>([]);
  const carsKeyRef = useRef("");
  // Fase 8.3: camionetas de servicio 2D y flota de mobile lounges de
  // IAD (la misma maquina de estados pura que usa el WebGL).
  const serviceVansRef = useRef<Car[]>([]);
  const loungeFleetRef = useRef<LoungeFleet | null>(null);
  const loungeFleetKeyRef = useRef("");
  const loungeErrorRef = useRef(false);
  const staticRef = useRef<{
    canvas: HTMLCanvasElement;
    key: string;
    view: ViewState;
  } | null>(null);
  const vignetteRef = useRef<{ canvas: HTMLCanvasElement; key: string } | null>(null);
  // Anclas en pantalla de los aviones tal como se dibujaron (con realce):
  // el hit-testing usa esto, no la posicion de suelo.
  const anchorsRef = useRef<Map<string, [number, number]>>(new Map());
  // Fase 6: calidad efectiva (escalon resuelto) leida por los loops sin
  // pasar por React; medidor de FPS y ventana del modo automatico.
  const resolvedTier: QualityTier = resolveTier(qualitySetting, autoTier);
  // Fase 12.2: los parametros efectivos suman el nivel de alivio SOLO
  // en modo automatico; con un escalon manual la eleccion del usuario
  // manda y el alivio no se aplica.
  const reliefLevel = qualitySetting === "auto" ? autoPerf.level : 0;
  const qualityRef = useRef<TierParams>(TIER_PARAMS.media);
  qualityRef.current = effectiveTierParams(resolvedTier, reliefLevel);
  const autoPerfRef = useRef<AutoPerfState>(autoPerf);
  autoPerfRef.current = autoPerf;
  const resolvedTierRef = useRef<QualityTier>(resolvedTier);
  resolvedTierRef.current = resolvedTier;
  // Fase 12.2: la cache de imagenes satelitales decodificadas sigue al
  // escalon (Alta 1600 desde la Fase 17, Media 600, Baja 300). El
  // modo Satelital no precarga nada fuera de lo pedido: las
  // composiciones piden solo los tiles de la extension/region
  // visible (ver satGround.ts), y en Baja los tiles de detalle GL
  // estan apagados por el propio escalon (groundTileCap 0): queda
  // solo la base.
  useEffect(() => {
    const cap = resolvedTier === "alta" ? 1600 : resolvedTier === "media" ? 600 : 300;
    satMgrRef.current?.setImageCap(cap);
  }, [resolvedTier]);
  const qualitySettingRef = useRef<QualitySetting>(qualitySetting);
  qualitySettingRef.current = qualitySetting;
  const fpsCountRef = useRef(0);
  // Fase 12.2: suma de duraciones de frame (ms) del mismo periodo que
  // fpsCountRef: el cociente es el tiempo de frame medio del readout.
  const frameMsSumRef = useRef(0);
  const fpsWindowRef = useRef<number[]>([]);
  const routeOnRef = useRef(true);
  routeOnRef.current = routeOn;
  const frameTickRef = useRef<(frameMs: number) => void>(() => {});
  frameTickRef.current = (frameMs: number) => {
    fpsCountRef.current++;
    if (Number.isFinite(frameMs) && frameMs > 0) frameMsSumRef.current += frameMs;
  };
  const collectionRef = useRef<CollectionState>(collection);
  // Ultima vez que cada livery sumo un avistamiento (para no inflar el
  // contador con un avion parado en puerta: maximo 1 cada 10 min por livery).
  const seenCountedRef = useRef<Map<string, number>>(new Map());
  collectionRef.current = collection;

  selectedRef.current = selectedHex;
  followRef.current = follow;
  routeRef.current = taxiRoute;
  searchRef.current = search;
  tiltRef.current = tilt;
  focusRef.current = focus;
  sceneRef.current = scene;
  liveMapRef.current = liveMap;
  viewRef.current.tilt = tilt;

  // Persistencia de los selectores y del menu (Fase 6).
  useEffect(() => { if (!INK) saveQualitySetting(qualitySetting); }, [qualitySetting]);
  useEffect(() => { if (!INK) saveMotor(motor); }, [motor]);
  useEffect(() => { if (!INK) saveAircraftSize(aircraftSizeSetting); }, [aircraftSizeSetting]);
  useEffect(() => { if (!INK) saveGroundSetting(groundSetting); }, [groundSetting]);
  useEffect(() => { if (!DEMO && !INK) saveTimeMode(timeMode); }, [timeMode]);
  // Fase 12: el aviso de caida a Detallado es breve (se va solo) y los
  // fallos satelitales se reintentan al cambiar de escena/aeropuerto.
  useEffect(() => {
    if (!satNotice) return;
    const id = setTimeout(() => setSatNotice(null), 8000);
    return () => clearTimeout(id);
  }, [satNotice]);
  useEffect(() => {
    satMgrRef.current?.resetFailures();
  }, [scene]);
  // Fase 7: la primera pasada no guarda: persistir el default movil
  // (menu oculto) convertiria un default en "preferencia elegida" y se
  // heredaria en el escritorio. Solo se guarda cuando el usuario toca
  // el toggle (el estado cambia despues del montaje).
  const menuSaveArmedRef = useRef(false);
  useEffect(() => {
    if (!menuSaveArmedRef.current) {
      menuSaveArmedRef.current = true;
      return;
    }
    saveMenuHidden(menuHidden);
  }, [menuHidden]);

  // Fase 5 (WebGL): la vista inclinada la dibuja el renderer 3D
  // (GlView) cuando esta disponible; la TV sigue en el motor 2D.
  // Fase 11: la Regional inclinada tambien es WebGL (dos placas).
  // Fase 20: la cenital tambien es WebGL (misma escena desde arriba);
  // el 2D queda para Motor clasico, TV y fallback.
  // glActiveRef decide por frame quien dibuja y que anclas se usan
  // para picking y coleccion.
  // Fase 6: el selector Motor manda: "2d" ni monta GlView; "auto"/"gl"
  // montan y si WebGL falla se cae al 2D con el aviso de siempre.
  // Fix Fase 6.1: la decision sale de la funcion pura de rendererSelect
  // (shouldMountGl / resolveRenderer, testeada sobre toda la matriz).
  // glActiveRef ya NO se escribe durante el render: escribir refs en el
  // render dejaba valores de pasadas descartadas por React, y con el ref
  // clavado en true el loop 2D hacia early-return para siempre al pasar
  // a cenital (pantalla en blanco y congelada en la Pi). El ref solo se
  // escribe desde el efecto de abajo (post-confirmacion) y desde el
  // cleanup de desmontaje de GlView (onGlUnmount), y glStatus vuelve a
  // "unknown" al desmontar: un montaje nuevo nunca hereda un "ready"
  // viejo de un renderer que ya no existe.
  const glEnabled = shouldMountGl({ tilt, scene, regionalScene: REGIONAL, tvMode: tv2d, motor });
  const glActiveRef = useRef(false);
  useEffect(() => {
    glActiveRef.current =
      resolveRenderer({ tilt, scene, regionalScene: REGIONAL, tvMode: tv2d, motor, glReady: glStatus === "ready" }) === "gl";
  }, [tilt, scene, motor, tv2d, glStatus]);
  const onGlUnmount = useCallback(() => {
    glActiveRef.current = false;
    setGlStatus("unknown");
  }, []);
  // Fix Fase 6.1: al cambiar vista/escena/motor, el proximo frame 2D se
  // dibuja SIEMPRE (sin esperar la compuerta de FPS) y las caches de
  // capa estatica y vineta se invalidan: ningun cambio de modo puede
  // dejar en pantalla el frame del renderer anterior.
  const forceDrawRef = useRef(true);
  useEffect(() => {
    forceDrawRef.current = true;
    staticRef.current = null;
    vignetteRef.current = null;
  }, [tilt, scene, motor]);
  // Fase 9: orbita de la camara libre WebGL (acimut e inclinacion). Es
  // estado de SESION: vive en un ref (el renderer GL lo lee por frame
  // via el bridge) y una copia en estado React solo para pintar la
  // brujula, sincronizada con throttle durante los gestos y al instante
  // en acciones discretas (botones, teclas, reset). NO se persiste:
  // cambiar de ESCENA vuelve al default (norte arriba, factor 0,55),
  // que es la vista clasica de siempre. El motor 2D ignora la orbita
  // por completo. Fase 20: la cenital WebGL tambien la ignora (usa la
  // sintetica), pero no la resetea: sobrevive al viaje de ida y vuelta
  // entre vistas (ver onTiltChange).
  const orbitRef = useRef<OrbitState>({ ...DEFAULT_ORBIT });
  const [orbitUi, setOrbitUi] = useState<OrbitState>({ ...DEFAULT_ORBIT });
  const orbitSyncRef = useRef(0);
  const applyOrbit = useCallback((next: OrbitState, forceSync = false) => {
    // Tinta: la camara es fija, ningun gesto la gira.
    if (INK) return;
    const clean = sanitizeOrbit(next);
    orbitRef.current = clean;
    const now = performance.now();
    if (forceSync || now - orbitSyncRef.current > 120) {
      orbitSyncRef.current = now;
      setOrbitUi((prev) =>
        prev.azimuthDeg === clean.azimuthDeg && prev.tiltFactor === clean.tiltFactor ? prev : clean
      );
    }
  }, []);
  const resetOrbitView = useCallback(() => {
    applyOrbit(resetOrbit(), true);
  }, [applyOrbit]);
  // Fase 6: el snapshot para el renderer GL reutiliza el array y los
  // objetos por hex (pool). Antes se creaban un array y un objeto nuevos
  // por avion en CADA frame: basura constante para el GC de la Pi.
  const glPoolRef = useRef<{ arr: GlAircraftState[]; byHex: Map<string, GlAircraftState> }>({
    arr: [],
    byHex: new Map(),
  });
  // Fase 22: corrimiento vigente hacia la linea de rodaje, por avion.
  const taxiIndexRef = useRef(new WeakMap<GeoFeature[], TaxiIndex>());
  const snapRef = useRef({ at: 0, off: new Map<string, [number, number]>() });
  const snapToTaxi = (s: GlAircraftState, dt: number) => {
    const off = snapRef.current.off;
    let tx = 0, ty = 0;
    if (s.ground && (s.speedKt ?? 0) >= 3 && s.headingDeg != null) {
      for (const ap of sceneAirportsRef.current) {
        let index = taxiIndexRef.current.get(ap.features);
        if (!index) taxiIndexRef.current.set(ap.features, (index = buildTaxiIndex(ap.features)));
        const [dx, dy] = taxiOffset(index, s.x, s.y, s.headingDeg);
        if (dx || dy) { tx = dx; ty = dy; break; }
      }
    }
    let cur = off.get(s.hex);
    if (!cur) {
      if (!tx && !ty) return;
      off.set(s.hex, (cur = [0, 0]));
    }
    const k = Math.min(1, dt * 1.5);
    cur[0] += (tx - cur[0]) * k;
    cur[1] += (ty - cur[1]) * k;
    if (!tx && !ty && Math.hypot(cur[0], cur[1]) < 0.05) { off.delete(s.hex); return; }
    s.x += cur[0];
    s.y += cur[1];
  };
  const glSnapshotRef = useRef<() => GlAircraftState[]>(() => []);
  glSnapshotRef.current = () => {
    const now = performance.now();
    const pool = glPoolRef.current;
    const out = pool.arr;
    out.length = 0;
    const seenHex = new Set<string>();
    const delayed = timeModeRef.current === "retraso";
    const snapDt = Math.min(0.5, (now - snapRef.current.at) / 1000);
    snapRef.current.at = now;
    // Fase 19: primero se muestrean TODOS los tracks (la muestra
    // queda en t.render, con la maniobra de pushback aplicada) y se
    // corre la pasada de separacion en tierra; el llenado del pool
    // lee esas muestras ya ajustadas.
    for (const t of tracksRef.current.values()) sampleTrack(t, now);
    applySeparationPass();
    for (const t of tracksRef.current.values()) {
      const a = t.data;
      // Fase 13: posicion, rumbo y altitud del modelo predictivo
      // (el renderer GL sigue aplicando su suavizado de rumbo y el
      // anclaje de estacionados sobre esta salida).
      const smp = t.render;
      // Fase 15: con retraso un avion puede todavia no haber
      // aparecido en el reloj corrido (o ya haber expirado): no
      // entra al snapshot.
      if (!smp.valid) continue;
      let s = pool.byHex.get(a.hex);
      if (!s) {
        s = {
          hex: a.hex, callsign: null, reg: null, type: null, category: null,
          x: 0, y: 0, headingDeg: null, altFt: null, ground: true,
          vertRate: null, speedKt: null, pushback: false,
        };
        pool.byHex.set(a.hex, s);
      }
      s.callsign = a.callsign;
      s.reg = a.reg;
      s.type = a.type;
      s.category = a.category;
      s.x = smp.x;
      s.y = smp.y;
      s.headingDeg = smp.headingDeg ?? a.track;
      s.altFt = smp.altFt ?? a.altFt;
      // Con retraso, tierra/velocidad/vertical salen de la muestra
      // corrida (los sets de servicio y la logica de estacionados
      // del renderer consumen el estado corrido, no el vivo).
      s.ground = delayed ? smp.ground : a.ground;
      s.vertRate = delayed ? smp.vertRateFpm : a.vertRate;
      s.remembered = !!a.remembered;
      s.speedKt = delayed ? Math.round(smp.speedMs / KT_TO_MS) : a.speedKt;
      // Fase 19: en pushback el renderer no ancla al stand y el
      // remolcador queda enganchado (vehicles.ts).
      s.pushback = smp.pushback;
      if (INK && !s.pushback) snapToTaxi(s, snapDt);
      out.push(s);
      seenHex.add(a.hex);
    }
    for (const hex of [...pool.byHex.keys()]) {
      if (!seenHex.has(hex)) { pool.byHex.delete(hex); snapRef.current.off.delete(hex); }
    }
    return out;
  };
  // Fase 12.1 (R4): zonas anti-fantasma de una placa en su marco
  // LOCAL (las features de la escena ya llevan el offset aplicado:
  // se deriva en el marco de la escena y se traslada restando el
  // offset). Memo por aeropuerto: la geometria no cambia en sesion.
  // Fase 12.1: orientaciones de stand derivadas por escena (cache
  // por identidad de features) y rumbo DIBUJADO suavizado de los
  // estacionados (el avion gira hacia el rumbo de la puerta en unos
  // frames, sin saltos; al dejar el stand se olvida y manda el ADS-B).
  const sceneOrientationCacheRef = useRef(new WeakMap<GeoFeature[], Map<string, StandOrientation>>());
  const orientationTableFor = (ap: SceneAirport): Map<string, StandOrientation> => {
    let table = sceneOrientationCacheRef.current.get(ap.features);
    if (!table) {
      table = deriveStandOrientations(ap.features).byPoint;
      sceneOrientationCacheRef.current.set(ap.features, table);
    }
    return table;
  };
  const parkedHeadingRef = useRef(new Map<string, number>());
  const ghostZonesCacheRef = useRef(new Map<string, WorldPolygon[]>());
  const muteZonesFor = (ap: SceneAirport): WorldPolygon[] => {
    let zones = ghostZonesCacheRef.current.get(ap.icao);
    if (!zones) {
      zones = ghostMuteZones(ap.features).map((poly) =>
        poly.map(([x, y]) => [x - ap.offset[0], y - ap.offset[1]] as [number, number])
      );
      ghostZonesCacheRef.current.set(ap.icao, zones);
    }
    return zones;
  };
  // Fase 12: placa satelital de una extension pedida por el renderer
  // (la base de cada placa se pide con SU extension de suelo: se busca
  // la placa cuya extension coincide) o de una region de detalle (la
  // placa cuya extension contiene el centro del rectangulo).
  const satPlateForExtent = (extent: GroundExtent): SatPlateInfo | null => {
    for (const ap of sceneAirportsRef.current) {
      if (!ap.cfg) continue;
      const ext = groundExtent(ap.features);
      if (!ext) continue;
      if (
        Math.abs(ext.minX - extent.minX) < 1 && Math.abs(ext.maxX - extent.maxX) < 1 &&
        Math.abs(ext.minY - extent.minY) < 1 && Math.abs(ext.maxY - extent.maxY) < 1
      ) {
        return { icao: ap.icao, origin: { lat: ap.cfg.lat, lon: ap.cfg.lon }, offset: ap.offset, muteZones: muteZonesFor(ap) };
      }
    }
    return null;
  };
  const satPlateForRegion = (rect: GroundExtent): SatPlateInfo | null => {
    const cx = (rect.minX + rect.maxX) / 2;
    const cy = (rect.minY + rect.maxY) / 2;
    for (const ap of sceneAirportsRef.current) {
      if (!ap.cfg) continue;
      const ext = groundExtent(ap.features);
      if (!ext) continue;
      if (cx >= ext.minX && cx <= ext.maxX && cy >= ext.minY && cy <= ext.maxY) {
        return { icao: ap.icao, origin: { lat: ap.cfg.lat, lon: ap.cfg.lon }, offset: ap.offset, muteZones: muteZonesFor(ap) };
      }
    }
    return null;
  };
  const glBridgeRef = useRef<GlBridge | null>(null);
  if (!glBridgeRef.current) {
    glBridgeRef.current = {
      anchors: new Map<string, [number, number]>(),
      previews: new Set(),
      getView: () => viewRef.current,
      getNight: () => nightRef.current,
      // Fase 12: modo de suelo y sello de frescura satelital. El sello
      // entra en la firma de escena del renderer: cambiar el ajuste o
      // que se complete un set de tiles reconstruye el suelo una vez.
      getGroundMode: () => groundSettingRef.current,
      getGroundStamp: () => `${groundSettingRef.current}|${satEpochRef.current}`,
      // Fase 11: la escena como placas (1 en vista simple, 2 en
      // Regional), todo en el marco comun. Los stands en vivo se
      // trasladan con el offset de su placa (offsetStands, puro) con
      // cache por identidad de la lista: entre polls el renderer
      // recibe siempre los mismos arrays.
      getPlates: () => {
        const out: GlPlateData[] = [];
        for (const p of scenePlatesRef.current) {
          const src = liveMapRef.current[p.icao]?.stands?.list ?? EMPTY_STANDS;
          let hit = glStandsCacheRef.current.get(p.icao);
          if (!hit || hit.src !== src) {
            hit = { src, out: offsetStands(src, p.offset) };
            glStandsCacheRef.current.set(p.icao, hit);
          }
          out.push({
            icao: p.icao,
            features: p.features,
            buildings: p.buildings,
            lights: p.lights,
            stands: hit.out,
          });
        }
        return out;
      },
      getSelectedHex: () => selectedRef.current,
      getAircraft: () => glSnapshotRef.current(),
      getRoute: () => (routeOnRef.current && selectedRef.current ? routeRef.current?.points ?? null : null),
      // Fase 6: calidad vigente y medidor de FPS para el renderer GL.
      getQuality: () => qualityRef.current,
      getAircraftSizeFactor: () => aircraftSizeFactorRef.current,
      // Fase 9: la orbita vive en App (ref de sesion); el renderer la
      // sanea al leerla, asi que aca alcanza con entregarla tal cual.
      getOrbit: () => orbitRef.current,
      // Fase 20: la cenital en WebGL se entera por aca (vista cenital
      // = tilt en false): el renderer pasa su camara a la vertical
      // norte-arriba y apaga el shadow map.
      getTopDown: () => !tiltRef.current,
      onFrame: (frameMs: number) => frameTickRef.current(frameMs),
      pick: null,
      getPerfStats: null,
      // La textura de suelo GL es ESTE mismo render 2D de la capa de
      // suelo, dibujado sobre la extension del campo de vuelo a la
      // resolucion del plan de textura (lado largo <= 4096 px; en
      // Regional el renderer pide 2048 por placa, Fase 11). El render
      // dibuja TODOS los aeropuertos de la escena, pero el canvas solo
      // cubre la extension pedida: la otra placa cae fuera del canvas.
      renderGroundCanvas: (night: boolean, extent: GroundExtent, maxPx?: number) => {
        const airportsNow = sceneAirportsRef.current;
        if (!airportsNow.length) return null;
        // Fase 12 (Satelital): si la foto de esta placa ya esta
        // compuesta, es la base; si todavia no (o la placa cayo), se
        // devuelve el procedural y el sello reconstruye cuando llegue.
        if (groundSettingRef.current === "satelital") {
          const mgr = satMgrRef.current;
          const plate = satPlateForExtent(extent);
          if (mgr && plate && !mgr.isFailed(plate.icao)) {
            const sat = mgr.composeBase(plate, extent, maxPx ?? qualityRef.current.groundTextureMaxPx, night);
            if (sat) return sat;
          }
        }
        const plan = texturePlan(extent, maxPx ?? qualityRef.current.groundTextureMaxPx);
        const c = document.createElement("canvas");
        c.width = plan.widthPx;
        c.height = plan.heightPx;
        const g = c.getContext("2d");
        if (!g) return null;
        const view: ViewState = {
          cx: plan.centerX,
          cy: plan.centerY,
          scale: plan.ppm,
          tilt: false,
        };
        drawGroundLayer(g, airportsNow, treesRef.current, view, plan.widthPx, plan.heightPx, night, false);
        return c;
      },
      // Fase 8.2: un tile de suelo de alta resolucion es ESTE mismo
      // render 2D recortado a un rectangulo chico a ~2,5 px/m. Las
      // compuertas de zoom del dibujo se evaluan contra la escala del
      // tile (effScaleOf con tilt:false = ppm), asi que en el tile
      // aparecen las marcas y rotulos de zoom cercano: designadores y
      // marcas de pista, centerlines y letras de taxiway. Las features
      // se filtran por bbox contra el rectangulo (expandido 90 m: un
      // trazo ancho o un rotulo anclado cerca del borde puede nacer
      // fuera y cruzar) para no recorrer las ~8000 features del
      // aeropuerto por cada tile.
      renderGroundCanvasRegion: (night: boolean, rect: GroundExtent, ppm: number) => {
        const airportsNow = sceneAirportsRef.current;
        if (!airportsNow.length) return null;
        // Fase 12 (Satelital): la region se compone de la foto a zoom
        // de detalle. Si los tiles todavia no llegaron se devuelve
        // null y el renderer reintenta (no se hornea el procedural en
        // un tile que despues quedaria distinto a sus vecinos).
        if (groundSettingRef.current === "satelital") {
          const mgr = satMgrRef.current;
          const plate = satPlateForRegion(rect);
          if (mgr && plate && !mgr.isFailed(plate.icao)) {
            return mgr.composeRegion(plate, rect, ppm, night);
          }
        }
        const widthPx = Math.max(1, Math.round((rect.maxX - rect.minX) * ppm));
        const heightPx = Math.max(1, Math.round((rect.maxY - rect.minY) * ppm));
        const c = document.createElement("canvas");
        c.width = widthPx;
        c.height = heightPx;
        const g = c.getContext("2d");
        if (!g) return null;
        const MARGIN = 90;
        const filtered = airportsNow.map((ap) => ({
          ...ap,
          allFeatures: ap.features,
          features: ap.features.filter((f) => {
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
            for (const [x, y] of f.path) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
            return (
              maxX >= rect.minX - MARGIN && minX <= rect.maxX + MARGIN &&
              maxY >= rect.minY - MARGIN && minY <= rect.maxY + MARGIN
            );
          }),
        }));
        const view: ViewState = {
          cx: (rect.minX + rect.maxX) / 2,
          cy: (rect.minY + rect.maxY) / 2,
          scale: ppm,
          tilt: false,
        };
        drawGroundLayer(g, filtered, treesRef.current, view, widthPx, heightPx, night, false);
        return c;
      },
    };
  }

  const sceneIcaos = scene === REGIONAL ? REGIONAL_ICAOS : [scene];
  const frameIcao = scene === REGIONAL ? "KIAD" : scene;
  const frameCfg = airports.find((a) => a.icao === frameIcao) ?? null;
  const focusCfg = airports.find((a) => a.icao === focus) ?? null;
  const focusLive = liveMap[focus] ?? null;
  const night = mode === "noche" ? true : mode === "dia" ? false : focusCfg ? isNightAtAirport(focusCfg) : false;
  nightRef.current = night;
  void tick;

  // Reloj: reevalua modo automatico y la hora local del panel
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 20000);
    return () => clearInterval(id);
  }, []);

  // Medidor de FPS (Fase 6): los loops de render cuentan frames en
  // fpsCountRef (el 2D en su loop; el GL via bridge.onFrame). Cada 1 s se
  // publica el valor (para el readout del panel) y se alimenta la ventana
  // de 4 s del modo automatico de calidad. Todo defensivo: si algo falla,
  // el render no se entera. Con la pestana oculta los rAF se pausan y el
  // conteo seria 0: se ignora la muestra para no bajar la calidad al
  // volver.
  useEffect(() => {
    const id = setInterval(() => {
      try {
        if (document.hidden) {
          fpsCountRef.current = 0;
          fpsWindowRef.current = [];
          return;
        }
        const frames = fpsCountRef.current;
        fpsCountRef.current = 0;
        const msSum = frameMsSumRef.current;
        frameMsSumRef.current = 0;
        setFps((prev) => (prev === frames ? prev : frames));
        // Fase 15: profundidad del retraso a 1 Hz para el panel
        // (mientras el buffer se llena muestra los segundos reales).
        if (timeModeRef.current === "retraso" && playbackRef.current) {
          const sec = Math.floor(playbackRef.current.depthMs(performance.now()) / 1000);
          setDelaySec((prev) => (prev === sec ? prev : sec));
        }
        // Fase 12.2: detalle de rendimiento a 1 Hz. En WebGL los
        // conteos salen del renderer vivo (bridge.getPerfStats); en
        // 2D quedan null y el panel muestra "-".
        try {
          const gl = glBridgeRef.current?.getPerfStats?.() ?? null;
          const eff = qualityRef.current;
          setPerfStats({
            fps: frames,
            frameMs: frames > 0 ? msSum / frames : 0,
            tier: resolvedTierRef.current,
            reliefLevel: qualitySettingRef.current === "auto" ? autoPerfRef.current.level : 0,
            dpr: gl?.dpr ?? Math.min(window.devicePixelRatio || 1, eff.pixelRatioCap),
            drawCalls: gl?.drawCalls ?? null,
            triangles: gl?.triangles ?? null,
            textures: gl?.textures ?? null,
            geometries: gl?.geometries ?? null,
            // Fase 16: ahorro del render guiado por la vista (solo
            // WebGL: en 2D quedan null y el panel muestra "-").
            lightPointsDrawn: gl?.lightPointsDrawn ?? null,
            aircraftUpdated: gl?.aircraftUpdated ?? null,
            aircraftTotal: gl?.aircraftTotal ?? null,
          });
        } catch {
          // el detalle es opcional: el FPS ya quedo publicado
        }
        if (qualitySettingRef.current !== "auto") {
          fpsWindowRef.current = [];
          return;
        }
        const win = fpsWindowRef.current;
        win.push(frames);
        if (win.length < 4) return;
        const avg = win.reduce((a, b) => a + b, 0) / win.length;
        fpsWindowRef.current = [];
        // Fase 12.2: la ventana de 4 s alimenta la maquina completa
        // (escalon + escalera de alivio con permanencia minima), no
        // solo el escalon como hasta la Fase 12.1.
        const prev = autoPerfRef.current;
        const step = nextAutoPerf(prev, avg, performance.now());
        if (
          step.tier !== prev.tier ||
          step.level !== prev.level ||
          step.goodStreak !== prev.goodStreak ||
          step.lastChangeMs !== prev.lastChangeMs
        ) {
          setAutoPerf(step);
        }
      } catch {
        // el medidor nunca puede romper la app
      }
    }, 1000);
    return () => clearInterval(id);
  }, []);

  // Ficha del avion seleccionado (Fase 6): snapshot refrescado a 2 Hz
  // desde los datos del track (que se actualizan con el poll de 5 s),
  // nunca por frame. Al cambiar la seleccion, la ruta vuelve a mostrarse.
  useEffect(() => {
    setRouteOn(true);
    if (!selectedHex) {
      setSelInfo(null);
      return;
    }
    const update = () => {
      const t = tracksRef.current.get(selectedHex);
      if (!t) {
        setSelInfo((prev) => (prev ? null : prev));
        return;
      }
      let a = t.data;
      // Fase 15: con retraso la ficha muestra los valores del reloj
      // corrido (altitud, velocidad, rumbo, vertical y tierra salen
      // de la muestra con retraso, no del feed vivo).
      if (timeModeRef.current === "retraso") {
        const smp = sampleTrack(t, performance.now());
        if (smp.valid) {
          a = {
            ...a,
            altFt: smp.altFt,
            speedKt: Math.round(smp.speedMs / KT_TO_MS),
            track: smp.headingDeg != null ? Math.round(smp.headingDeg) : null,
            vertRate: smp.vertRateFpm != null ? Math.round(smp.vertRateFpm) : null,
            ground: smp.ground,
          };
        }
      }
      const next = buildSelectedInfo(
        a,
        airlineForCallsign(a.callsign)?.name ?? null,
        resolveLivery(a.callsign, a.reg)
      );
      setSelInfo((prev) => (sameSelectedInfo(prev, next) ? prev : next));
    };
    update();
    const id = setInterval(update, 500);
    return () => clearInterval(id);
  }, [selectedHex]);

  useEffect(() => {
    fetch("/api/airports").then((r) => r.json()).then(setAirports).catch(() => {});
  }, []);

  // Carga geometria y NASR de los aeropuertos de la escena, a demanda
  useEffect(() => {
    for (const icao of sceneIcaos) {
      if (!geoMap[icao]) {
        fetch(`/api/geometry/${icao}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((g) => { if (g) setGeoMap((m) => ({ ...m, [icao]: g })); })
          .catch(() => {});
      }
      if (!(icao in nasrMap)) {
        fetch(`/geometry/${icao}-nasr.json`)
          .then((r) => (r.ok ? r.json() : null))
          .then((n) => setNasrMap((m) => ({ ...m, [icao]: n })))
          .catch(() => setNasrMap((m) => ({ ...m, [icao]: null })));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, geoMap, nasrMap]);

  // Aeropuertos de la escena con features ya trasladadas al marco comun
  const sceneAirports = useMemo<SceneAirport[]>(() => {
    if (!frameCfg) return [];
    return sceneIcaos.map((icao) => {
      const cfg = airports.find((a) => a.icao === icao) ?? null;
      const geo = geoMap[icao];
      const offset: [number, number] = cfg ? airportOffset(frameCfg, cfg) : [0, 0];
      const isFrame = Math.abs(offset[0]) < 0.05 && Math.abs(offset[1]) < 0.05;
      const features = !geo
        ? []
        : isFrame
          ? geo.features
          : geo.features.map((f) => ({
              ...f,
              path: f.path.map(([x, y]) => [x + offset[0], y + offset[1]] as [number, number]),
            }));
      return { icao, cfg, features, offset };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [airports, geoMap, scene, frameCfg]);
  const sceneAirportsRef = useRef<SceneAirport[]>([]);
  sceneAirportsRef.current = sceneAirports;

  // Edificios de la escena con la extrusion precalculada (Fase 4): se
  // recalcula solo cuando cambia la geometria de la escena.
  const sceneBuildings = useMemo<PrecompBuilding[]>(() => {
    const out: PrecompBuilding[] = [];
    for (const ap of sceneAirports) out.push(...precomputeBuildings(ap.features));
    return out;
  }, [sceneAirports]);
  const sceneBuildingsRef = useRef<PrecompBuilding[]>([]);
  sceneBuildingsRef.current = sceneBuildings;

  // Placas de la escena para el renderer WebGL (Fase 11): por
  // aeropuerto, sus features (ya en el marco comun), sus edificios
  // precalculados y sus luces (la misma lista por aeropuerto que el
  // memo combinado de abajo, pero separada por placa). Los stands no
  // viven aca: llegan con el poll en vivo y el bridge los suma con su
  // offset al entregar las placas (con cache por lista, ver getPlates).
  const scenePlatesStatic = useMemo(() => {
    return sceneAirports.map((ap) => ({
      icao: ap.icao,
      offset: ap.offset,
      features: ap.features,
      buildings: precomputeBuildings(ap.features),
      lights: geoMap[ap.icao]
        ? buildAirfieldLights(geoMap[ap.icao]!.features, nasrMap[ap.icao] ?? null, ap.offset)
        : [],
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneAirports, geoMap, nasrMap]);
  const scenePlatesRef = useRef<typeof scenePlatesStatic>([]);
  scenePlatesRef.current = scenePlatesStatic;
  mapExtentsRef.current = useMemo(() => scenePlatesStatic.flatMap((p) => groundExtent(p.features) ?? []), [scenePlatesStatic]);
  // Cache de stands trasladados por aeropuerto: la lista en vivo solo
  // cambia con el poll (5 s); entre polls se devuelve el MISMO array
  // trasladado para que el renderer no vea datos "nuevos" por frame.
  const glStandsCacheRef = useRef(new Map<string, { src: StandInfo[]; out: StandInfo[] }>());

  // Encuadre inicial al cambiar de escena (cuando ya cargo la
  // geometria). La matematica vive en view.ts (fitRectForFeatures /
  // fitViewForRect, puras y testeadas): en Regional el rectangulo
  // abarca las features de TODAS las placas, asi que el encuadre
  // inicial muestra los dos aeropuertos en 2D y en WebGL por igual
  // (el estado de vista es compartido).
  useEffect(() => {
    if (fittedForRef.current === scene) return;
    const ready = sceneIcaos.every((i) => geoMap[i]);
    if (!ready || !sceneAirports.length) return;
    // Tinta: el encuadre son las pistas (la geometria trae contexto lejano).
    const rect = fitRectForFeatures(
      sceneAirports.flatMap((ap) => (INK ? ap.features.filter((f) => f.kind === "runway") : ap.features))
    );
    if (!rect) return;
    viewRef.current = fitViewForRect(
      rect,
      window.innerWidth,
      window.innerHeight,
      tiltRef.current
    );
    if (INK) {
      // El mapa se ve girado: se encuadra la caja girada y con la
      // compresion vertical de la camara fija.
      const a = (DEFAULT_ORBIT.azimuthDeg * Math.PI) / 180;
      const w = (rect.maxX - rect.minX) * 1.1, h = (rect.maxY - rect.minY) * 1.1;
      // En pantallas anchas la tarjeta ocupa la izquierda.
      const card = window.innerWidth > MOBILE_BREAKPOINT_PX && !tvMode ? 284 : 0;
      const v = viewRef.current;
      v.scale = clampScale(Math.min(
        (window.innerWidth - card) / (w * Math.cos(a) + h * Math.sin(a)),
        window.innerHeight / ((w * Math.sin(a) + h * Math.cos(a)) * DEFAULT_ORBIT.tiltFactor)
      ));
      const d = panDeltaOrbit(card / 2, 0, v, DEFAULT_ORBIT);
      v.cx -= d.dx;
      v.cy -= d.dy;
    }
    if (DEMO_VIEW) Object.assign(viewRef.current, DEMO_VIEW);
    fittedForRef.current = scene;
    lastInteractRef.current = 0;
    staticRef.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, geoMap, sceneAirports]);

  // Al cambiar de escena: limpiar seleccion y tracks
  useEffect(() => {
    setSelectedHex(null);
    setFollow(false);
    setTaxiRoute(null);
    tracksRef.current.clear();
    // Fase 15: el buffer de retraso guarda posiciones en el marco de
    // la escena: al cambiar de escena se resetea igual que los tracks
    // (la profundidad del retraso vuelve a crecer desde cero).
    playbackRef.current?.reset();
    tvRef.current = { hex: null, since: 0, checked: 0, from: null };
  }, [scene]);

  // Coleccion de liveries (Fase 4): cada 1,5 s se revisa que aviones estan
  // realmente dentro del viewport a zoom suficiente (regla en
  // collection.ts: escala efectiva minima + margen) y se marca su livery.
  // No alcanza con que el avion este en el feed ADS-B fuera de pantalla.
  useEffect(() => {
    // Los aviones de la demo son inventados: no cuentan.
    if (tvMode || (INK && DEMO)) return;
    const id = setInterval(() => {
      const view = viewRef.current;
      const W = window.innerWidth, H = window.innerHeight;
      const eff = effScaleOf(view);
      const nowMs = performance.now();
      let state = collectionRef.current;
      let changed = false;
      const consider = (a: SourcedAircraft, sx: number, sy: number) => {
        if (!isSeenCandidate({ effScale: eff, sx, sy, W, H })) return;
        const liv = resolveLivery(a.callsign, a.reg);
        if (liv.id === "PLAIN") return;
        const id = INK ? collectionId(liv, a.type) : liv.id;
        const last = seenCountedRef.current.get(id) ?? 0;
        if (state[id] && nowMs - last < 10 * 60 * 1000) return;
        seenCountedRef.current.set(id, nowMs);
        state = markSeen(state, id, a.reg, new Date().toISOString()).state;
        changed = true;
      };
      if (glActiveRef.current && glBridgeRef.current) {
        // Fase 5: en WebGL la posicion en pantalla sale de las anclas
        // proyectadas por el renderer 3D; la regla (isSeenCandidate) es
        // la misma de la Fase 4.
        for (const [hex, [sx, sy]] of glBridgeRef.current.anchors) {
          const t = tracksRef.current.get(hex);
          if (t) consider(t.data, sx, sy);
        }
      } else {
        for (const t of tracksRef.current.values()) {
          const a = t.data;
          const smp = sampleTrack(t, nowMs);
          if (!smp.valid) continue; // Fase 15: fuera del reloj corrido
          const [gx, gy] = worldToScreen(smp.x, smp.y, view, W, H);
          const raise = view.tilt ? altitudeRaisePx(smp.altFt ?? a.altFt, timeModeRef.current === "retraso" ? smp.ground : a.ground) : 0;
          consider(a, gx, gy - raise);
        }
      }
      if (changed) {
        setCollection(state);
        saveCollection(state, undefined, INK ? COLLECTION_V2_KEY : undefined);
      }
    }, 1500);
    return () => clearInterval(id);
  }, [tvMode]);

  // Poll de datos en vivo de los aeropuertos de la escena cada 5 s.
  // En regional se fusionan cliente-side deduplicando por hex (mergeAircraft).
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const origin = frameCfg ?? focusCfg;
      if (!origin) return;
      const results = await Promise.allSettled(
        sceneIcaos.map((icao) =>
          DEMO && icao === "KIAD"
            ? demoLive()
            : (fetch(`/api/live/${icao}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error("live")))) as Promise<LiveData>)
        )
      );
      if (!alive) return;
      const lists: { icao: string; aircraft: LiveAircraft[] }[] = [];
      const newMap: Record<string, LiveData> = { ...liveMapRef.current };
      results.forEach((res, i) => {
        if (res.status === "fulfilled") {
          const aircraft = [...res.value.aircraft, ...rememberedAircraft(res.value)];
          newMap[sceneIcaos[i]] = { ...res.value, aircraft };
          lists.push({ icao: sceneIcaos[i], aircraft });
        }
      });
      if (!lists.length) return;
      setLiveMap(newMap);
      const merged = mergeAircraft(lists);
      const now = performance.now();
      const map = tracksRef.current;
      const seen = new Set<string>();
      const pb = playbackRef.current!;
      for (const a of merged) {
        seen.add(a.hex);
        const pos = projectLatLon(a.lat, a.lon, origin.lat, origin.lon);
        // Fase 13: el fix alimenta el modelo predictivo (motion.ts);
        // la posicion renderizada sale de muestrear ese estado, no
        // de interpolar entre los dos ultimos fixes.
        const fix = {
          x: pos[0], y: pos[1],
          altFt: a.altFt, ground: a.ground,
          gsKt: a.speedKt, trackDeg: a.track, vrFpm: a.vertRate,
        };
        // Fase 15: el mismo fix alimenta el buffer rodante del modo
        // con retraso (siempre, en los dos modos), con la hora de
        // recepcion de este snapshot como su timestamp.
        pb.push(a.hex, fix, now);
        const t = map.get(a.hex);
        if (t) {
          motionOnFix(t.motion, fix, now);
          t.data = a;
          Object.assign(t.drawData, a);
        } else {
          const motion = createMotionState();
          motionOnFix(motion, fix, now);
          map.set(a.hex, {
            motion,
            render: createMotionSample(),
            departure: createDepartureState(),
            data: a,
            drawData: { ...a },
          });
        }
      }
      // Fase 19: supresion de duplicados del feed (dedupe.ts): el
      // mismo avion puede venir con su hex real y una sombra
      // TIS-B/MLAT con otro codigo; si sus fixes coinciden en los
      // ultimos snapshots, la sombra se descarta (track y buffer)
      // y no se dibuja dos veces, en ninguno de los dos modos.
      {
        const entries: DedupeEntry[] = [];
        for (const t of map.values()) {
          // Un recordado quieto junto a su vecino no es una sombra.
          if (t.data.remembered) continue;
          const fixes = pb.fixesFor(t.data.hex);
          if (!fixes || fixes.length < 2) continue;
          entries.push({
            hex: t.data.hex,
            srcType: t.data.srcType ?? null,
            callsign: t.data.callsign,
            reg: t.data.reg,
            fixes,
          });
        }
        if (entries.length > 1) {
          const shadows = findShadowHexes(entries);
          for (const hex of shadows) {
            map.delete(hex);
            pb.forget(hex);
            seen.delete(hex);
          }
        }
      }
      if (timeModeRef.current === "retraso") {
        // Con retraso la desaparicion corre por el reloj corrido: un
        // avion que salio del feed sigue existiendo hasta que el
        // instante de render pasa su ultimo fix + la gracia.
        const renderMs = pb.renderTimeMs(now);
        for (const hex of [...map.keys()]) {
          if (!seen.has(hex) && !pb.delayedAlive(hex, renderMs)) map.delete(hex);
        }
      } else {
        for (const hex of [...map.keys()]) if (!seen.has(hex)) map.delete(hex);
      }
    };
    load();
    const id = setInterval(load, 5000);
    return () => { alive = false; clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, frameCfg?.icao, airports.length]);

  // Fase 17: salud del servidor cada 10 s (cadencia baja, no hace falta
  // el ritmo del poll en vivo). Si el fetch falla, la linea del panel se
  // esconde sola; la app sigue exactamente como antes.
  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const r = await fetch("/api/health");
        if (!alive || !r.ok) { if (alive) setServerHealth(null); return; }
        const h = (await r.json()) as ServerHealth;
        if (alive) setServerHealth(h);
      } catch {
        if (alive) setServerHealth(null);
      }
    };
    load();
    const id = setInterval(load, 10000);
    return () => { alive = false; clearInterval(id); };
  }, []);

  const selected = useMemo<SourcedAircraft | null>(() => {
    if (!selectedHex) return null;
    for (const icao of sceneIcaos) {
      const a = liveMap[icao]?.aircraft.find((x) => x.hex === selectedHex);
      if (a) return { ...a, srcIcao: icao };
    }
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveMap, selectedHex, scene]);

  // Aeropuerto de contexto del avion seleccionado: el de su fuente si esta
  // cerca, si no el mas cercano de la escena.
  const ctxIcaoFor = (a: SourcedAircraft): string => {
    const pos = projectLatLon(a.lat, a.lon, frameCfg?.lat ?? a.lat, frameCfg?.lon ?? a.lon);
    let best = a.srcIcao;
    let bestD = Infinity;
    for (const ap of sceneAirports) {
      const d = Math.hypot(pos[0] - ap.offset[0], pos[1] - ap.offset[1]);
      if (d < bestD) { bestD = d; best = ap.icao; }
    }
    return best;
  };

  // Ruta de rodaje predicha del avion seleccionado (solo en tierra).
  const selectedCtxIcao = selected ? ctxIcaoFor(selected) : null;
  const departingKey = (selectedCtxIcao ? liveMap[selectedCtxIcao]?.atis?.departing.join(",") : "") ?? "";
  useEffect(() => {
    if (!selected || !selected.ground || !selectedCtxIcao) {
      setTaxiRoute(null);
      return;
    }
    const to = selected.stand || (selected.speedKt ?? 0) > 2 ? "dep" : "arr";
    let alive = true;
    fetch(`/api/taxi-route/${selectedCtxIcao}?fromLat=${selected.lat}&fromLon=${selected.lon}&to=${to}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: TaxiRouteData | null) => {
        if (!alive) return;
        if (!d) { setTaxiRoute(null); return; }
        const ap = sceneAirportsRef.current.find((x) => x.icao === selectedCtxIcao);
        const off = ap?.offset ?? [0, 0];
        setTaxiRoute({
          ...d,
          points: d.points.map(([x, y]) => [x + off[0], y + off[1]] as [number, number]),
        });
      })
      .catch(() => { if (alive) setTaxiRoute(null); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.hex, selected?.ground, selected?.stand, selectedCtxIcao, departingKey]);

  // Luces del aerodromo precalculadas por aeropuerto de la escena
  // (Fase 10): el sistema estandar completo por cabecera vive en
  // airfieldLights.ts (borde con zona amarilla, umbrales, centerline
  // con zonas rojas, TDZ, ALS con rabbit, PAPI y taxiways con nombre).
  // La misma lista alimenta el motor 2D y el WebGL.
  const lights = useMemo(() => {
    const pts: AirfieldLight[] = [];
    for (const ap of sceneAirports) {
      const geo = geoMap[ap.icao];
      if (!geo) continue;
      pts.push(...buildAirfieldLights(geo.features, nasrMap[ap.icao] ?? null, ap.offset));
    }
    return pts;
  }, [sceneAirports, nasrMap, geoMap]);
  lightsRef.current = lights;

  // Arboles procedurales: puntos deterministas dentro de poligonos de bosque
  // y pasto (semilla por centroide, sin parpadeo entre cargas).
  const trees = useMemo(() => {
    const out: { x: number; y: number; r: number; forest: boolean }[] = [];
    for (const ap of sceneAirports) {
      for (const f of ap.features) {
        if (f.kind !== "forest" && f.kind !== "grass") continue;
        if (!f.polygon || f.path.length < 3) continue;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        for (const [x, y] of f.path) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        const area = (maxX - minX) * (maxY - minY);
        const forest = f.kind === "forest";
        const want = Math.min(forest ? 90 : 30, Math.floor(area / (forest ? 12000 : 45000)));
        if (want <= 0) continue;
        const [cx, cy] = polyCentroid(f.path);
        const rnd = mulberry32(hash2(cx, cy));
        let placed = 0;
        for (let tries = 0; tries < want * 6 && placed < want; tries++) {
          const x = minX + rnd() * (maxX - minX);
          const y = minY + rnd() * (maxY - minY);
          if (!pointInPolygon(x, y, f.path)) continue;
          out.push({ x, y, r: 2.5 + rnd() * 3.5, forest });
          placed++;
        }
        if (out.length > 2600) return out;
      }
    }
    return out;
  }, [sceneAirports]);
  const treesRef = useRef<typeof trees>([]);
  treesRef.current = trees;

  // Autos animados sobre las rutas mas largas de la escena
  useEffect(() => {
    const key = scene + ":" + sceneAirports.map((a) => a.features.length).join(",");
    if (carsKeyRef.current === key) return;
    carsKeyRef.current = key;
    const roads: { path: [number, number][]; cum: number[]; len: number }[] = [];
    for (const ap of sceneAirports) {
      for (const f of ap.features) {
        if (f.kind !== "road" || f.path.length < 2) continue;
        const cum = [0];
        for (let i = 1; i < f.path.length; i++) {
          cum.push(cum[i - 1] + Math.hypot(f.path[i][0] - f.path[i - 1][0], f.path[i][1] - f.path[i - 1][1]));
        }
        const len = cum[cum.length - 1];
        if (len > 700) roads.push({ path: f.path, cum, len });
      }
    }
    roads.sort((a, b) => b.len - a.len);
    const top = roads.slice(0, 14);
    const rnd = mulberry32(hash2(top.length, scene.length * 31));
    const cars: Car[] = [];
    for (let i = 0; i < 40 && top.length; i++) {
      const road = top[i % top.length];
      cars.push({
        path: road.path, cum: road.cum, len: road.len,
        dist: rnd() * road.len,
        speed: 9 + rnd() * 13,
        dir: i % 2 === 0 ? 1 : -1,
        light: i % 3 !== 0,
        cls: roadClassForIndex(i),
      });
    }
    carsRef.current = cars;
    // Fase 8.3: camionetas de servicio en las vias de plataforma junto
    // a las terminales (solo escenas de un aeropuerto; en Regional las
    // rutas no llevan el offset aplicado y se omiten). Blancas, mas
    // lentas, ida y vuelta sobre la misma via.
    const vans: Car[] = [];
    if (scene !== REGIONAL) {
      const ap = sceneAirports.find((a) => a.icao === scene) ?? sceneAirports[0];
      if (ap) {
        const parkingPts = ap.features
          .filter((f) => f.kind === "parking_position" && f.path.length)
          .map((f) => ({ x: f.path[0][0], y: f.path[0][1] }));
        const serviceRoads = selectServiceRoads(ap.features, parkingPts, 6);
        for (let i = 0; i < 5 && serviceRoads.length; i++) {
          const road = serviceRoads[i % serviceRoads.length];
          vans.push({
            path: road.path, cum: road.cum, len: road.len,
            dist: road.len * ((i * 0.37 + 0.11) % 1),
            speed: 6.5 * (0.85 + (i % 3) * 0.15),
            dir: i % 2 === 0 ? 1 : -1,
            light: true,
            van: true,
            pingpong: true,
          });
        }
      }
    }
    serviceVansRef.current = vans;
  }, [scene, sceneAirports]);

  // Loop de dibujo
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    let raf = 0;
    let lastFrame = performance.now();
    let lastDraw = 0;
    // Fix Fase 6.1: ultimo frame 2D completado sin excepciones y ultimo
    // aviso de error (para el watchdog y no inundar la consola).
    let lastOkAt = 0;
    let lastErrLogAt = 0;

    const renderGround = (view: ViewState, W: number, H: number, dpr: number, key: string, flatBuildings: boolean) => {
      const off = document.createElement("canvas");
      off.width = Math.max(1, Math.round(W * dpr));
      off.height = Math.max(1, Math.round(H * dpr));
      const octx = off.getContext("2d")!;
      octx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawGroundLayer(octx, sceneAirportsRef.current, treesRef.current, view, W, H, nightRef.current, flatBuildings);
      staticRef.current = { canvas: off, key, view: { ...view } };
      return off;
    };

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const nowMs = performance.now();
      const dt = Math.min(0.1, (nowMs - lastFrame) / 1000);
      lastFrame = nowMs;
      // Fase 6: el pixelRatio del canvas 2D tambien respeta el tope del
      // escalon de calidad.
      const qual = qualityRef.current;
      const dpr = Math.min(window.devicePixelRatio || 1, qual.pixelRatioCap);
      const W = window.innerWidth, H = window.innerHeight;
      // Fase 6 (fix): la comparacion va redondeada. Sin redondear, con un
      // devicePixelRatio fraccionario (1.25/1.5) W*dpr nunca igualaba al
      // entero truncado de canvas.width y la cache estatica y la vineta
      // se invalidaban EN CADA FRAME: la capa de suelo se re-renderizaba
      // completa a 60 fps.
      if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
        canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
        staticRef.current = null;
        vignetteRef.current = null;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const isNight = nightRef.current;
      const view = viewRef.current;
      const tiltF = view.tilt ? TILT_FACTOR : 1;
      const now = nowMs;

      // Modo TV / seguir: centrar en el avion elegido
      let followHex: string | null = null;
      if (tvMode && INK) {
        stepTvRef.current(now);
      } else if (tvMode) {
        if (!tvRef.current.hex || now - tvRef.current.since > 45000 || !tracksRef.current.has(tvRef.current.hex)) {
          // Fase 12.2: la lista de aviones en el aire solo se arma al
          // elegir (antes se filtraba el mapa entero en CADA frame).
          const air = [...tracksRef.current.values()].filter((t) => !t.data.ground);
          const pick = air[Math.floor(Math.random() * Math.max(air.length, 1))];
          tvRef.current = { hex: pick?.data.hex ?? null, since: now, checked: 0, from: null };
        }
        followHex = tvRef.current.hex;
        if (view.scale < 0.35) view.scale = 0.35;
      } else if (followRef.current) {
        followHex = selectedRef.current;
      }
      if (followHex) {
        const t = tracksRef.current.get(followHex);
        if (t) {
          const smp = sampleTrack(t, now);
          view.cx = smp.x;
          view.cy = smp.y;
          if (INK && !tvMode && W <= MOBILE_BREAKPOINT_PX) {
            // En el celular la hoja tapa la mitad de abajo.
            const d = panDeltaOrbit(0, -0.26 * H, view, effectiveOrbit(orbitRef.current, false));
            view.cx -= d.dx;
            view.cy -= d.dy;
          }
        }
      }

      // Fase 5: con el renderer WebGL activo, este loop solo mantiene el
      // centrado de seguir/TV sobre viewRef (estado compartido con GL) y
      // no dibuja el canvas 2D, que queda tapado por el canvas GL. El
      // watchdog de abajo no corre en este modo: lastOkAt se refresca
      // para que al volver al 2D no dispare un reseteo espurio.
      if (glActiveRef.current) { lastOkAt = nowMs; return; }

      // Fix Fase 6.1: watchdog del motor 2D. Si ningun frame 2D se
      // completo en mas de 2 s (una excepcion persistente en un pase, una
      // cache trabada), se invalidan la capa estatica y la vineta y se
      // fuerza un re-render completo en el proximo frame: el canvas 2D
      // nunca puede quedar en blanco de forma permanente.
      if (lastOkAt > 0 && nowMs - lastOkAt > 2000) {
        staticRef.current = null;
        vignetteRef.current = null;
        forceDrawRef.current = true;
        lastOkAt = nowMs;
        console.warn("[Aeropuertitos] Watchdog 2D: 2 s sin frames completos, se resetea la capa estatica.");
      }

      // Fase 6: tope de FPS del escalon de calidad para el dibujo 2D (el
      // centrado de arriba corre siempre; lo caro, que es dibujar, se
      // saltea los frames sobrantes). El frame dibujado cuenta para el
      // medidor de FPS.
      // Fix Fase 6.1: la compuerta es la funcion pura fpsGateAllows (el
      // primer frame siempre dibuja) y tras un cambio de vista, escena o
      // motor el primer frame se fuerza sin esperar la compuerta
      // (forceDrawRef, seteado por el efecto de cambios de modo).
      if (!forceDrawRef.current && !fpsGateAllows(lastDraw, nowMs, qual.fpsCap)) return;
      forceDrawRef.current = false;
      lastDraw = nowMs;
      // Fase 12.2: el frame cuenta para el medidor al COMPLETAR, con
      // su duracion medida (antes contaba al empezar, sin duracion).
      const tickStart = performance.now();

      // Fix Fase 6.1: todo el cuerpo de dibujo va envuelto. El rAF ya
      // quedo agendado al entrar (primera linea de draw), asi que el
      // loop sobrevive igual; el try/catch evita que una excepcion en un
      // pase deje el frame a mitad de forma silenciosa y sin registro, y
      // lastOkAt solo avanza si el frame se completo entero (si la
      // excepcion persiste, el watchdog resetea las caches).
      try {
      const toScreen: ToScreen = (x, y) => worldToScreen(x, y, view, W, H);
      const effS = effScaleOf(view);
      // Los edificios van como techos planos dentro de la capa de suelo en
      // cenital, o en inclinada a zoom tan amplio que la oclusion no se
      // aprecia (regional). Si no, van extruidos por frame (oclusores).
      const flatBuildings = !view.tilt || effS < OCCLUSION_MIN_EFF_SCALE;

      // Capa de suelo con cache (fix Fase 4): pegar o re-renderizar lo
      // decide planStatic (staticCache.ts, con tests). Al pegar, SIEMPRE
      // se rellena el fondo completo antes: ningun pixel de un frame
      // anterior sobrevive en los bordes que el pegado no cubre. Eso era
      // el smearing de la Fase 3 (bandas diagonales y estelas al mover).
      const geoKey = sceneAirportsRef.current.map((a) => `${a.icao}:${a.features.length}`).join("/");
      const staticKey = [sceneRef.current, isNight, view.tilt, flatBuildings, W, H, dpr, geoKey].join("|");
      try {
        const cache = staticRef.current;
        const settled = nowMs - lastInteractRef.current > 160;
        const plan = planStatic(cache, view, staticKey, settled, W, H, tiltF);
        if (plan.mode === "blit" && cache) {
          fillBackground(ctx, W, H, isNight);
          ctx.save();
          ctx.translate(plan.tx, plan.ty);
          ctx.scale(plan.ratio, plan.ratio);
          ctx.drawImage(cache.canvas, 0, 0, W, H);
          ctx.restore();
        } else {
          const off = renderGround(view, W, H, dpr, staticKey, flatBuildings);
          ctx.drawImage(off, 0, 0, W, H);
        }
      } catch {
        ctx.fillStyle = isNight ? "#243528" : "#b7c9a8";
        ctx.fillRect(0, 0, W, H);
      }

      // De noche: las luces del aerodromo de airfieldLights.ts (la
      // MISMA lista que el WebGL). La Fase 10 retiro el trazo verde
      // generico sobre todas las taxiways de las Fases 3/4: ahora el
      // centerline de taxiway son los puntos verdes reglamentarios
      // sobre las taxiways con nombre, sin doble dibujo. Los
      // destelladores ALS se dibujan estaticos y tenues (el rabbit
      // animado es solo del WebGL).
      if (isNight && effS >= 0.04) {
        ctx.save();
        for (const p of lightsRef.current) {
          // Fase 10.1: declutter por categoria, el mismo de WebGL
          // (airfieldLights.lightDotOpacity): de lejos solo quedan
          // pista y aproximacion; TDZ/PAPI y el rodaje entran al
          // acercar, con fundido suave en vez de un corte.
          const catOp = lightDotOpacity(p.kind, effS);
          if (catOp <= 0.02) continue;
          const [sx, sy] = toScreen(p.x, p.y);
          if (sx < -20 || sy < -20 || sx > W + 20 || sy > H + 20) continue;
          const r = Math.max(1.2, Math.min(3.4, p.r * effS));
          ctx.fillStyle = p.c;
          // Halo solo en luces de pista/aproximacion: las de taxiway
          // son miles y en 2D alcanza con el punto (costo por frame).
          if (p.kind !== "twyCenter" && p.kind !== "twyEdge") {
            ctx.globalAlpha = 0.18 * catOp;
            ctx.beginPath(); ctx.arc(sx, sy, r * 2.1, 0, Math.PI * 2); ctx.fill();
          }
          ctx.globalAlpha = (p.kind === "flasher" ? 0.35 : 0.9) * catOp;
          ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }

      // Vineta de nubes suave en los bordes (tenue de noche). En calidad
      // Baja se omite: es un drawImage a pantalla completa por frame.
      if (qual.vignette) {
        const vkey = [W, H, isNight].join("|");
        if (!vignetteRef.current || vignetteRef.current.key !== vkey) {
          const vc = document.createElement("canvas");
          vc.width = Math.max(1, Math.round(W * dpr));
          vc.height = Math.max(1, Math.round(H * dpr));
          const vctx = vc.getContext("2d")!;
          vctx.setTransform(dpr, 0, 0, dpr, 0, 0);
          const grad = vctx.createRadialGradient(
            W / 2, H / 2, Math.min(W, H) * 0.42,
            W / 2, H / 2, Math.max(W, H) * 0.74
          );
          grad.addColorStop(0, "rgba(255,255,255,0)");
          grad.addColorStop(1, isNight ? "rgba(255,255,255,0.07)" : "rgba(255,255,255,0.34)");
          vctx.fillStyle = grad;
          vctx.fillRect(0, 0, W, H);
          vignetteRef.current = { canvas: vc, key: vkey };
        }
        ctx.drawImage(vignetteRef.current.canvas, 0, 0, W, H);
      }

      // Stands de todos los aeropuertos de la escena (con su offset)
      if (effS > ZOOM.STAND_DOTS) {
        for (const ap of sceneAirportsRef.current) {
          const standsList = liveMapRef.current[ap.icao]?.stands?.list ?? [];
          for (const sd of standsList) {
            const [sx, sy] = toScreen(sd.x + ap.offset[0], sd.y + ap.offset[1]);
            // Fase 16: margen segun el radio dibujado (a zoom cercano
            // el punto ocupado mide 9*effS px, mas que el fijo viejo).
            if (offscreenPx(sx, sy, Math.max(10, 9 * effS + 4), W, H)) continue;
            if (sd.occupied) {
              ctx.fillStyle = "#e67e22";
              ctx.strokeStyle = "#1d2733";
              ctx.lineWidth = 1;
              ctx.beginPath(); ctx.arc(sx, sy, Math.max(3, 9 * effS), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
            } else {
              ctx.fillStyle = isNight ? "rgba(255,255,255,0.20)" : "rgba(29,39,51,0.20)";
              ctx.beginPath(); ctx.arc(sx, sy, Math.max(1.5, 5 * effS), 0, Math.PI * 2); ctx.fill();
            }
            if (effS > ZOOM.STAND_LABELS && sd.ref) {
              ctx.font = "600 8.5px system-ui, sans-serif";
              ctx.textAlign = "center";
              ctx.textBaseline = "bottom";
              ctx.fillStyle = isNight ? "rgba(255,255,255,0.65)" : "rgba(29,39,51,0.6)";
              ctx.fillText(sd.ref, sx, sy - Math.max(3, 9 * effS) - 1);
            }
          }
        }
      }

      // Ruta de rodaje predicha del avion seleccionado (punteada).
      // Fase 6: el boton "Ruta" de la tarjeta flotante la muestra/oculta.
      const route = routeOnRef.current ? routeRef.current : null;
      if (route && selectedRef.current) {
        ctx.save();
        ctx.strokeStyle = "#ffd54a";
        ctx.lineWidth = 2.5;
        ctx.setLineDash([9, 8]);
        ctx.beginPath();
        route.points.forEach(([x, y], i) => {
          const [sx, sy] = toScreen(x, y);
          if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        });
        ctx.stroke();
        ctx.restore();
      }

      // Autos animados sobre las rutas (sutiles, no en modo TV; en
      // calidad Baja la animacion se apaga, Fase 6). Fase 8.3: la
      // misma pasada dibuja las camionetas de servicio (blancas, en
      // ida y vuelta por las vias de plataforma).
      if (!tvMode && qual.cars && effS >= ZOOM.CARS_MIN) {
        for (const car of [...carsRef.current, ...serviceVansRef.current]) {
          car.dist += car.speed * car.dir * dt;
          if (car.pingpong) {
            if (car.dist >= car.len) { car.dist = car.len; car.dir = -1; }
            else if (car.dist <= 0) { car.dist = 0; car.dir = 1; }
          } else {
            if (car.dist > car.len) car.dist = 0;
            if (car.dist < 0) car.dist = car.len;
          }
          const pos = carPosition(car);
          const [sx, sy] = toScreen(pos.x, pos.y);
          // Fase 14: cada clase con su contorno y tamanio del registro
          // (el sedan se afina en los extremos, la SUV lleva el
          // escalon del capot, el bus es una caja de 11 m y la
          // camioneta su propia forma con banda de ventanillas).
          // Fase 15: los autos y camionetas escalan con la mitad del
          // aumento de los aviones, como los vehiculos WebGL.
          const spec = VEHICLE_MODELS[car.van ? "van" : ROAD_CLASS_MODELS[car.cls ?? "sedan"]];
          const k = Math.max(2.6 / spec.lengthM, view.scale) * vehicleScaleForAircraft(aircraftSizeFactorRef.current);
          // Fase 16: recorte con el margen DE LA ENTIDAD (media
          // diagonal del contorno en px): con el fijo viejo de 6 px
          // un bus a zoom cercano desaparecia todavia visible.
          if (offscreenPx(sx, sy, (Math.hypot(spec.lengthM, spec.widthM) / 2) * k + 4, W, H)) continue;
          const p2 = carPosition(car, car.dist + car.dir * 4);
          const [tx2, ty2] = toScreen(p2.x, p2.y);
          const ang = Math.atan2(ty2 - sy, tx2 - sx);
          let body: string;
          let band: string;
          let bandRect: [number, number, number]; // x0, x1, semiancho (m)
          if (car.van) {
            body = isNight ? "#d8dde2" : "#f2f3ef";
            band = isNight ? "#2c3844" : "#22303c";
            bandRect = [-2.55, 1.95, 0.8];
          } else if (car.cls === "bus") {
            body = isNight ? "#b9c1c8" : "#e8ebee";
            band = isNight ? "#31485e" : "#33506b";
            bandRect = [-5.2, 4.55, 0.92];
          } else if (car.cls === "suv") {
            body = car.light
              ? (isNight ? "#c3cad1" : "#dde3e8")
              : (isNight ? "#23282c" : "#454c52");
            band = isNight ? "#2c3844" : "#22303c";
            bandRect = [-2.3, 0.85, 0.78];
          } else {
            body = car.light
              ? (isNight ? "#cfd4d8" : "#eef0ee")
              : (isNight ? "#22262a" : "#3a3f45");
            band = isNight ? "#2c3844" : "#22303c";
            bandRect = [-1.25, 0.85, 0.56];
          }
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(ang);
          ctx.fillStyle = body;
          vehicleOutlinePath(ctx, spec, k);
          ctx.fill();
          ctx.fillStyle = band;
          ctx.fillRect(
            bandRect[0] * k,
            -bandRect[2] * k,
            (bandRect[1] - bandRect[0]) * k,
            bandRect[2] * 2 * k
          );
          ctx.restore();
        }
      }

      // Mobile lounges de IAD (Fase 8.3, solo escena IAD): contorno
      // del modelo (Fase 14: frente chaflanado y collar de atraque
      // atras) con la banda de ventanillas, moviendose con la misma
      // maquina de estados pura que el WebGL (lounges.ts).
      // En cenital la elevacion de la cabina no se lee; el viaje si.
      if (!tvMode && sceneRef.current === "KIAD" && !loungeErrorRef.current) {
        try {
          const ap = sceneAirportsRef.current.find((a) => a.icao === "KIAD");
          if (ap) {
            const key = `KIAD:${ap.features.length}`;
            if (loungeFleetKeyRef.current !== key) {
              const liveStands = liveMapRef.current["KIAD"]?.stands?.list ?? [];
              const pts = liveStands.length
                ? liveStands
                : ap.features
                    .filter((f) => f.kind === "parking_position" && f.path.length)
                    .map((f) => ({ x: f.path[0][0], y: f.path[0][1] }));
              loungeFleetRef.current = createLoungeFleet(ap.features, pts);
              loungeFleetKeyRef.current = key;
            }
            const fleet = loungeFleetRef.current;
            if (fleet) {
              fleet.update(dt);
              for (const s of effS >= ZOOM.CARS_MIN ? fleet.snapshots() : []) {
                const hRad = (s.headingDeg * Math.PI) / 180;
                const fx = Math.sin(hRad), fy = Math.cos(hRad);
                const [ax, ay] = toScreen(s.x - fx * 7.5, s.y - fy * 7.5);
                const [bx, by] = toScreen(s.x + fx * 7.5, s.y + fy * 7.5);
                const ang = Math.atan2(by - ay, bx - ax);
                const lenPx = Math.max(6, Math.hypot(bx - ax, by - ay));
                const loungeSpec = VEHICLE_MODELS.lounge;
                // Fase 15: el lounge 2D escala como el 3D (mitad del
                // aumento de los aviones), sobre su propio centro.
                const k = Math.max(lenPx / loungeSpec.lengthM, 2.5 / loungeSpec.widthM) * vehicleScaleForAircraft(aircraftSizeFactorRef.current);
                // Fase 16: los lounges no tenian recorte: se dibujaban
                // siempre, estuvieran donde estuvieran. Margen = media
                // diagonal del contorno en px.
                if (offscreenPx((ax + bx) / 2, (ay + by) / 2, Math.hypot(lenPx, loungeSpec.widthM * k) / 2 + 4, W, H)) continue;
                ctx.save();
                ctx.translate((ax + bx) / 2, (ay + by) / 2);
                ctx.rotate(ang);
                ctx.fillStyle = isNight ? "#d8dde2" : "#f4f4ef";
                ctx.strokeStyle = "rgba(29,39,51,0.55)";
                ctx.lineWidth = 1;
                vehicleOutlinePath(ctx, loungeSpec, k);
                ctx.fill();
                ctx.stroke();
                // Banda de ventanillas y collar de atraque trasero.
                ctx.fillStyle = isNight ? "#3a4a5a" : "#22303c";
                ctx.fillRect(-7.5 * k, -0.75 * k, 15 * k, 1.5 * k);
                ctx.fillStyle = isNight ? "#59636c" : "#4a545e";
                ctx.fillRect(-7.5 * k, -2.05 * k, 0.65 * k, 4.1 * k);
                ctx.restore();
              }
            }
          }
        } catch (err) {
          // Un fallo de los lounges no puede tumbar el frame: se apaga
          // la capa 2D de lounges y el resto sigue.
          console.warn("[Aeropuertitos] Lounges 2D desactivados por error:", err);
          loungeErrorRef.current = true;
        }
      }

      // Pase ordenado (Fase 4): edificios elevados y aviones en UNA sola
      // lista por clave de pintor (ver buildings.ts), para que los aviones
      // pasen DETRAS de las terminales y sobre los techos cuando vuelan
      // alto. La ruta de rodaje y los stands ya se dibujaron con el suelo,
      // asi que tambien quedan bajo los edificios. Las etiquetas van al
      // final, siempre encima y alineadas a pantalla.
      const pal = isNight ? PALETTES.night : PALETTES.day;
      const q = searchRef.current.trim().toUpperCase();
      type DrawItem =
        | { kind: "building"; key: number; b: PrecompBuilding }
        | { kind: "aircraft"; key: number; data: SourcedAircraft; x: number; y: number };
      const items: DrawItem[] = [];
      // Fase 6: el mapa de anclas se reutiliza entre frames (clear en
      // vez de asignar uno nuevo por frame).
      const anchors = anchorsRef.current;
      anchors.clear();
      // Fase 10.1: stands por ocupante en el marco de la escena (el
      // matching de ocupacion de la Fase 2 viaja en el vivo), para el
      // anclaje de estacionados de parkedAnchor.ts: el mismo que usa
      // el WebGL, asi un avion estacionado se dibuja en el mismo
      // lugar en los dos motores.
      const standSceneByHex = new Map<string, { x: number; y: number }>();
      const standHeadingSceneByHex = new Map<string, number>();
      for (const ap of sceneAirportsRef.current) {
        const list = liveMapRef.current[ap.icao]?.stands?.list ?? [];
        const orientations = orientationTableFor(ap);
        for (const s of list) {
          if (s.occupied && s.hex) {
            const sx = s.x + ap.offset[0];
            const sy = s.y + ap.offset[1];
            standSceneByHex.set(s.hex, { x: sx, y: sy });
            const o = orientations.get(standPointKey(sx, sy));
            if (o) standHeadingSceneByHex.set(s.hex, o.headingDeg);
          }
        }
      }
      const delayed2d = timeModeRef.current === "retraso";
      // Fase 19: muestreo completo de los tracks y pasada de
      // separacion en tierra ANTES de dibujar: el loop de abajo lee
      // t.render ya ajustado (con pushback y retenciones aplicadas).
      for (const t of tracksRef.current.values()) sampleTrack(t, now);
      applySeparationPass();
      for (const t of tracksRef.current.values()) {
        const a = t.data;
        if (q && !(a.callsign || "").toUpperCase().includes(q) && !(a.reg || "").toUpperCase().includes(q) && !(a.type || "").toUpperCase().includes(q)) continue;
        // Fase 13: posicion, rumbo y altitud salen del modelo
        // predictivo (motion.ts). drawData es la copia scratch del
        // track con esos dos campos ya suavizados para este frame.
        const smp = t.render;
        // Fase 15: con retraso, fuera del reloj corrido no se dibuja.
        if (!smp.valid) continue;
        let x = smp.x;
        let y = smp.y;
        const dd = t.drawData;
        dd.track = smp.headingDeg ?? a.track;
        dd.altFt = smp.altFt ?? a.altFt;
        // Con retraso, el "en tierra" que manda es el del instante
        // corrido (la logica de estacionados consume la muestra).
        const aGround = delayed2d ? smp.ground : a.ground;
        if (delayed2d) dd.ground = smp.ground;
        // Fase 12.1: rumbo DIBUJADO de los estacionados. Si el avion
        // ocupa un stand con orientacion derivada, se dibuja con el
        // rumbo de la puerta (suavizado frame a frame hacia el
        // objetivo), no con el rumbo ADS-B: ver standOrientation.ts.
        if (aGround) {
          // Fase 19: en pushback no hay rumbo de puerta ni anclaje
          // al stand: la muestra ya retrocede sobre su eje con el
          // rumbo del stand, y el punto reportado manda como tren de
          // morro (la rama sin stand de parkedAnchorTransform).
          const target = smp.pushback
            ? null
            : standHeadingSceneByHex.get(a.hex) ?? null;
          if (smp.pushback) dd.track = smp.headingDeg ?? dd.track;
          if (target != null) {
            const prevH = parkedHeadingRef.current.get(a.hex);
            const rendered =
              prevH == null ? target : prevH + angleDeltaDeg(prevH, target) * 0.18;
            parkedHeadingRef.current.set(a.hex, rendered);
            dd.track = rendered;
            // Anclaje por tren de morro (parkedAnchor.ts): la silueta
            // deja de centrarse en el punto reportado y el morro ya no
            // se mete en la terminal.
            const pt = parkedAnchorTransform({
              x, y,
              headingDeg: rendered,
              ground: true,
              lengthM: aircraftSize(a.type, a.category).length,
              sizeF: aircraftSizeFactorRef.current,
              stand: standSceneByHex.get(a.hex) ?? null,
            });
            x = pt.x;
            y = pt.y;
          } else {
            if (parkedHeadingRef.current.has(a.hex)) parkedHeadingRef.current.delete(a.hex);
            const pt = parkedAnchorTransform({
              x, y,
              headingDeg: dd.track,
              ground: true,
              lengthM: aircraftSize(a.type, a.category).length,
              sizeF: aircraftSizeFactorRef.current,
              stand: smp.pushback ? null : standSceneByHex.get(a.hex) ?? null,
            });
            x = pt.x;
            y = pt.y;
          }
        }
        const [gx, gy] = toScreen(x, y);
        const raise = view.tilt ? altitudeRaisePx(dd.altFt, dd.ground) : 0;
        // Fase 16: recorte con el margen DEL MODELO (media diagonal
        // dibujada en px + holgura para el charco nocturno), no un
        // fijo de 90 px que a zoom extremo quedaba corto para un
        // widebody en Extra. El avion seguido (TV / seguir) nunca se
        // recorta: la vista lo centra por construccion y la regla
        // queda explicita para que el modo TV no dependa de eso.
        if (a.hex !== followHex) {
          const sz = aircraftSize(a.type, a.category);
          const halfDiag = (Math.hypot(sz.length, sz.span) / 2) * aircraftSizeFactorRef.current * view.scale;
          if (offscreenPx(gx, gy - raise, halfDiag + 48, W, H)) continue;
        }
        anchors.set(a.hex, [gx, gy - raise]);
        items.push({ kind: "aircraft", key: aircraftSortKey(gy, raise), data: dd, x, y });
      }
      anchorsRef.current = anchors;

      if (view.tilt && !flatBuildings) {
        const visible: PrecompBuilding[] = [];
        for (const b of sceneBuildingsRef.current) {
          const [bx, by] = toScreen(b.cx, b.cy);
          const rPx = b.radius * view.scale + b.heightM * view.scale + 30;
          if (bx < -rPx || by < -rPx || bx > W + rPx || by > H + rPx) continue;
          visible.push(b);
        }
        if (visible.length > OCCLUSION_MAX_SORTED_BUILDINGS) {
          // Fallback Fase 3: demasiados edificios en pantalla (DCA denso);
          // se dibujan todos primero y los aviones quedan encima.
          for (const b of visible) {
            try { drawBuildingExtruded(ctx, b, toScreen, view, pal, isNight); } catch { /* un edificio no tumba el frame */ }
          }
        } else {
          for (const b of visible) {
            items.push({ kind: "building", key: buildingSortKey(b, view, W, H), b });
          }
        }
      }
      items.sort((m, n) => compareSortKeys(m.key, n.key));

      const labelJobs: { sx: number; sy: number; a: SourcedAircraft }[] = [];
      for (const item of items) {
        if (item.kind === "building") {
          try { drawBuildingExtruded(ctx, item.b, toScreen, view, pal, isNight); } catch { /* idem */ }
          continue;
        }
        const a = item.data;
        const isSel = selectedRef.current === a.hex;
        let anchor: [number, number] | null = null;
        // Fase 12: de noche, charco de luz de plataforma bajo cada
        // avion en tierra tambien en 2D (en WebGL lo pone el renderer
        // y en la textura van los charcos de los stands): el avion
        // estacionado se ubica de un vistazo.
        if (isNight && a.ground) {
          const [gx, gy] = toScreen(item.x, item.y);
          const gr = 38 * view.scale;
          if (gr > 3) {
            const g = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
            g.addColorStop(0, "rgba(255,206,132,0.26)");
            g.addColorStop(1, "rgba(255,206,132,0)");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(gx, gy, gr, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        try {
          anchor = drawAircraftModel(ctx, toScreen, item.x, item.y, a, view, {
            selected: isSel,
            night: isNight,
            livery: resolveLivery(a.callsign, a.reg),
            nowMs: now,
            sizeFactor: aircraftSizeFactorRef.current,
          });
        } catch {
          // Un tipo raro no tiene que tumbar el loop de dibujo.
          ctx.fillStyle = "#fff";
          const [fx2, fy2] = toScreen(item.x, item.y);
          ctx.beginPath(); ctx.arc(fx2, fy2, 4, 0, Math.PI * 2); ctx.fill();
        }
        if (anchor) anchors.set(a.hex, anchor);
        if (effS > ZOOM.AIRCRAFT_LABELS || isSel) {
          const [lx, ly] = anchor ?? toScreen(item.x, item.y);
          labelJobs.push({ sx: lx, sy: ly, a });
        }
      }
      // Etiquetas al final, alineadas a pantalla como siempre
      for (const job of labelJobs) {
        const size = aircraftSize(job.a.type, job.a.category);
        // El offset sale del modelo DIBUJADO (con el factor de tamano).
        const off = Math.max(size.length, size.span) * aircraftSizeFactorRef.current * view.scale * 0.55 + 6;
        // Fase 16: una etiqueta cuyo arranque cae fuera del canvas
        // no se mide ni se dibuja (el avion del borde puede estar
        // visible con su etiqueta ya fuera de pantalla).
        if (offscreenPx(job.sx + off, job.sy, 14, W, H)) continue;
        ctx.font = "600 10px system-ui, sans-serif";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        const label = job.a.callsign || job.a.reg || job.a.hex;
        ctx.fillStyle = isNight ? "rgba(20,26,22,0.78)" : "rgba(255,255,255,0.78)";
        const w = ctx.measureText(label).width;
        ctx.fillRect(job.sx + off, job.sy - 7, w + 4, 14);
        ctx.fillStyle = isNight ? "#e8ece8" : "#1d2733";
        ctx.fillText(label, job.sx + off + 2, job.sy);
      }
      // El frame se completo entero: recien ahora el watchdog queda
      // satisfecho (fix Fase 6.1).
      lastOkAt = nowMs;
      frameTickRef.current(performance.now() - tickStart);
      } catch (err) {
        if (nowMs - lastErrLogAt > 5000) {
          lastErrLogAt = nowMs;
          console.error("[Aeropuertitos] Error en el loop 2D (se reintenta en el proximo frame):", err);
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tvMode]);

  // Interaccion: gestos (Fase 7). Una sola capa de eventos Pointer
  // sirve para el canvas 2D y para el WebGL (el canvas GL es
  // pointer-events: none, los eventos llegan siempre aca):
  //  - un puntero: pan, con la misma aritmetica de siempre;
  //  - dos punteros: pinza (zoom anclado en el punto medio + pan del
  //    punto medio), matematica pura de gestures.ts;
  //  - tap: seleccionar / limpiar, igual que el click de antes;
  //  - doble tap: zoom de un paso anclado en el tap, sin seleccionar.
  // iOS Safari es objetivo de primera clase: Pointer Events existe
  // desde iOS 13, pero Safari ademas tiene sus gestos propios de pagina
  // (pinza para zoom de pagina y doble tap para zoom). Se neutralizan
  // por tres vias redundantes: touch-action: none en el canvas (CSS),
  // preventDefault en gesturestart/gesturechange (eventos propios de
  // Safari) y preventDefault en touchmove a nivel documento cuando el
  // toque cae sobre el mapa (passive: false, porque Safari ignora el
  // preventDefault en listeners pasivos).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const tracker = gestureRef.current!;
    const markInteracted = () => {
      lastInteractRef.current = performance.now();
      if (followRef.current) setFollow(false);
    };
    const applyView = (nv: { cx: number; cy: number; scale: number }) => {
      const v = viewRef.current;
      v.cx = nv.cx;
      v.cy = nv.cy;
      v.scale = nv.scale;
    };
    // Fase 9: puntero que esta arrastrando la ORBITA (Alt + arrastrar o
    // boton derecho) con WebGL activo. Vive en la clausura del efecto:
    // un solo puntero de orbita a la vez, y su tap al soltar se ignora.
    let orbitPointerId: number | null = null;
    const onDown = (e: PointerEvent) => {
      tracker.down(e.pointerId, e.clientX, e.clientY, performance.now());
      if (tracker.activeCount === 1) {
        panPendingRef.current = { dx: 0, dy: 0, moved: false };
      }
      // Arranque de orbita: solo con el renderer WebGL activo (en 2D
      // estos mismos gestos conservan su significado: pan y click).
      // Fase 20: y solo en la INCLINADA: la cenital es norte arriba
      // fija, la orbita libre no existe ahi (el arrastre panea).
      if (tracker.activeCount === 1 && glActiveRef.current && tiltRef.current && (e.altKey || e.button === 2)) {
        orbitPointerId = e.pointerId;
      }
      canvas.classList.add("dragging");
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Safari puede lanzar si el puntero ya no esta activo: el gesto
        // sigue funcionando sin captura.
      }
    };
    const onMove = (e: PointerEvent) => {
      const g = tracker.move(e.pointerId, e.clientX, e.clientY);
      if (!g) return;
      const v = viewRef.current;
      if (g.type === "pan") {
        // Fase 9: el puntero de orbita gira e inclina la camara con los
        // deltas crudos del evento; no panea ni acumula para el tap.
        if (orbitPointerId === e.pointerId) {
          panPendingRef.current.moved = true;
          applyOrbit(orbitFromDrag(orbitRef.current, g.dx, g.dy));
          markInteracted();
          return;
        }
        const p = panPendingRef.current;
        p.dx += g.dx;
        p.dy += g.dy;
        if (!p.moved && Math.abs(p.dx) + Math.abs(p.dy) > 3) p.moved = true;
        if (p.moved) {
          if (glActiveRef.current) {
            // Con WebGL el pan sigue la proyeccion real de la camara:
            // con la orbita en default es la misma cuenta de siempre;
            // girada, el mapa acompana al dedo en la direccion vista.
            // Fase 20: en cenital la camara es la sintetica (factor 1,
            // norte arriba): la cuenta usa la orbita EFECTIVA, no la
            // del usuario, o el pan saldria con la velocidad inclinada.
            const d = panDeltaOrbit(p.dx, p.dy, v, effectiveOrbit(orbitRef.current, !tiltRef.current));
            v.cx -= d.dx;
            v.cy -= d.dy;
          } else {
            const tiltF = v.tilt ? TILT_FACTOR : 1;
            v.cx -= p.dx / v.scale;
            v.cy += p.dy / (v.scale * tiltF);
          }
          p.dx = 0;
          p.dy = 0;
          markInteracted();
        }
      } else {
        panPendingRef.current.moved = true;
        if (glActiveRef.current) {
          // Pinza con WebGL, gestos separados (Fase 9): el cambio de
          // DISTANCIA zoomea anclado en el punto medio (proyeccion de
          // orbita), el movimiento del punto medio panea, y el cambio
          // de ANGULO entre los dedos (twist) gira el acimut. En 2D la
          // pinza es la de siempre y el twist se ignora.
          const W = window.innerWidth, H = window.innerHeight;
          const factor = g.prevDist > 0 ? g.nextDist / g.prevDist : 1;
          // Fase 20: zoom y pan de la pinza con la orbita efectiva
          // (cenital = sintetica); el twist sigue siendo solo de la
          // inclinada (en cenital no hay acimut que girar).
          const camOrbit = effectiveOrbit(orbitRef.current, !tiltRef.current);
          const zoomed = zoomAtPointOrbit(v, camOrbit, g.prevMid.x, g.prevMid.y, factor, W, H);
          const d = panDeltaOrbit(g.nextMid.x - g.prevMid.x, g.nextMid.y - g.prevMid.y, zoomed, camOrbit);
          applyView({ cx: zoomed.cx - d.dx, cy: zoomed.cy - d.dy, scale: zoomed.scale });
          const twist = twistDeltaDeg(g.prevAngleDeg, g.nextAngleDeg);
          if (twist !== 0 && tiltRef.current) applyOrbit(applyAzimuthDelta(orbitRef.current, twist));
        } else {
          applyView(
            pinchView(v, g.prevMid, g.prevDist, g.nextMid, g.nextDist, window.innerWidth, window.innerHeight)
          );
        }
        markInteracted();
      }
    };
    const onCancel = (e: PointerEvent) => {
      if (orbitPointerId === e.pointerId) orbitPointerId = null;
      tracker.cancel(e.pointerId);
      if (tracker.activeCount === 0) canvas.classList.remove("dragging");
    };
    const onUp = (e: PointerEvent) => {
      const wasOrbitPointer = orbitPointerId === e.pointerId;
      if (wasOrbitPointer) orbitPointerId = null;
      const tap = tracker.up(e.pointerId, performance.now());
      if (tracker.activeCount === 0) canvas.classList.remove("dragging");
      if (!tap) return;
      // Un click con Alt o con boton derecho no selecciona: era orbita.
      if (wasOrbitPointer) return;
      if (tap.doubleTap) {
        if (glActiveRef.current) {
          applyView(
            zoomAtPointOrbit(viewRef.current, effectiveOrbit(orbitRef.current, !tiltRef.current), tap.x, tap.y, DOUBLE_TAP_ZOOM_FACTOR, window.innerWidth, window.innerHeight)
          );
        } else {
          applyView(
            zoomAtPoint(viewRef.current, tap.x, tap.y, DOUBLE_TAP_ZOOM_FACTOR, window.innerWidth, window.innerHeight)
          );
        }
        lastInteractRef.current = performance.now();
        return;
      }
      const v = viewRef.current;
      const W = window.innerWidth, H = window.innerHeight;
      // Hit test (Fase 6): en modo WebGL manda el RAYCAST contra los
      // modelos 3D (renderer.pick, registrado por GlView en el bridge):
      // es la posicion real del modelo, con su realce por altitud. Si el
      // raycast no acierta ningun modelo, se cae al clasico por anclas:
      // avion mas cercano a 26 px de su ANCLA DIBUJADA (el modelo con
      // realce, que es lo que el usuario ve y clickea); si todavia no
      // hay anclas (primer frame), cae a la posicion de suelo.
      let best: string | null = null;
      let bestDist = 26;
      if (glActiveRef.current && glBridgeRef.current?.pick) {
        try {
          best = glBridgeRef.current.pick(tap.x, tap.y);
        } catch {
          best = null;
        }
      }
      // En modo WebGL las anclas las escribe el renderer 3D (posicion
      // proyectada del modelo); en 2D, el pase ordenado de la Fase 4.
      // Solo se usa si el raycast no acerto ningun modelo.
      if (!best) {
        const anchorMap =
          glActiveRef.current && glBridgeRef.current ? glBridgeRef.current.anchors : anchorsRef.current;
        for (const [hex, [sx, sy]] of anchorMap) {
          const dist = Math.hypot(sx - tap.x, sy - tap.y);
          if (dist < bestDist) { bestDist = dist; best = hex; }
        }
      }
      if (!best) {
        const nowTap = performance.now();
        for (const t of tracksRef.current.values()) {
          const smp = sampleTrack(t, nowTap);
          const [sx, sy] = worldToScreen(smp.x, smp.y, v, W, H);
          const dist = Math.hypot(sx - tap.x, sy - tap.y);
          if (dist < bestDist) { bestDist = dist; best = t.data.hex; }
        }
      }
      setSelectedHex(best);
      if (!best) setFollow(false);
      // En regional, el click tambien define el aeropuerto de enfoque:
      // el del avion elegido o el mas cercano al punto clickeado.
      if (sceneRef.current === REGIONAL) {
        const [wx, wy] = screenToWorld(tap.x, tap.y, v, W, H);
        let bestAp: string | null = null;
        let bestApD = Infinity;
        for (const ap of sceneAirportsRef.current) {
          const dd = Math.hypot(wx - ap.offset[0], wy - ap.offset[1]);
          if (dd < bestApD) { bestApD = dd; bestAp = ap.icao; }
        }
        if (best) {
          const t = tracksRef.current.get(best);
          if (t) {
            const smp = sampleTrack(t, performance.now());
            let bd = Infinity;
            for (const ap of sceneAirportsRef.current) {
              const dd = Math.hypot(smp.x - ap.offset[0], smp.y - ap.offset[1]);
              if (dd < bd) { bd = dd; bestAp = ap.icao; }
            }
          }
        }
        if (bestAp && bestApD < 12000) setFocus(bestAp);
        else if (bestAp && best) setFocus(bestAp);
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      const W = window.innerWidth, H = window.innerHeight;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      if (glActiveRef.current) {
        // Zoom anclado con la proyeccion de la camara libre (con la
        // orbita en default coincide con la cuenta clasica de abajo).
        // Fase 20: en cenital, con la orbita efectiva (sintetica).
        const nv = zoomAtPointOrbit(v, effectiveOrbit(orbitRef.current, !tiltRef.current), e.clientX, e.clientY, factor, W, H);
        v.cx = nv.cx;
        v.cy = nv.cy;
        v.scale = nv.scale;
        lastInteractRef.current = performance.now();
        return;
      }
      const [wx, wy] = screenToWorld(e.clientX, e.clientY, v, W, H);
      const newScale = Math.min(2.5, Math.max(0.012, v.scale * factor));
      const tiltF = v.tilt ? TILT_FACTOR : 1;
      v.scale = newScale;
      v.cx = wx - (e.clientX - W / 2) / newScale;
      v.cy = wy + (e.clientY - H / 2) / (newScale * tiltF);
      lastInteractRef.current = performance.now();
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onCancel);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    // Fase 9: el menu contextual sobre el mapa se suprime siempre: el
    // arrastre con boton derecho es gesto de orbita y un menu que se
    // abre a mitad de gesto lo arruina. Solo afecta al canvas del mapa.
    const onContextMenu = (e: Event) => e.preventDefault();
    canvas.addEventListener("contextmenu", onContextMenu);
    // Guardas especificas de Safari iOS (Fase 7): gesturestart y
    // gesturechange son los eventos propietarios con los que Safari
    // hace zoom de pagina ante una pinza; cancelarlos sobre el mapa
    // deja la pinza entera para el mapa. Y el touchmove a nivel
    // documento con passive: false frena el scroll/zoom de pagina
    // cuando el toque empezo sobre el canvas (el panel y sus listas
    // siguen scrolleando normal: el target no es el canvas).
    const stopGesture = (e: Event) => e.preventDefault();
    const onDocTouchMove = (e: TouchEvent) => {
      if (e.target === canvas) e.preventDefault();
    };
    canvas.addEventListener("gesturestart", stopGesture, { passive: false });
    canvas.addEventListener("gesturechange", stopGesture, { passive: false });
    document.addEventListener("touchmove", onDocTouchMove, { passive: false });
    return () => {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onCancel);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("contextmenu", onContextMenu);
      canvas.removeEventListener("gesturestart", stopGesture);
      canvas.removeEventListener("gesturechange", stopGesture);
      document.removeEventListener("touchmove", onDocTouchMove);
    };
  }, []);

  // Teclado (Fase 6): Esc cierra la tarjeta del avion (o la coleccion si
  // esta abierta); M muestra/oculta el menu lateral. Se ignora mientras
  // se escribe en un input/select/textarea.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "Escape") {
        if (INK && tvMode) setTvMode(false);
        else if (showCollection) setShowCollection(false);
        else {
          setSelectedHex(null);
          setFollow(false);
        }
      } else if (e.key === "m" || e.key === "M") {
        setMenuHidden((h) => toggleMenuHidden(h));
      } else if (glActiveRef.current && tiltRef.current && (e.key === "r" || e.key === "R")) {
        // Fase 9: R restablece la orientacion de la camara libre
        // (acimut 0, inclinacion clasica). Solo con WebGL activo: en
        // 2D la orbita no existe y la tecla no hace nada.
        // Fase 20: en cenital tampoco (no hay orbita que restablecer).
        resetOrbitView();
      } else if (glActiveRef.current && tiltRef.current && (e.key === "q" || e.key === "Q")) {
        applyOrbit(rotateOrbitStep(orbitRef.current, -1), true);
      } else if (glActiveRef.current && tiltRef.current && (e.key === "e" || e.key === "E")) {
        applyOrbit(rotateOrbitStep(orbitRef.current, 1), true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showCollection, applyOrbit, resetOrbitView, tvMode]);

  const ALL_LIVERIES = useMemo(() => allLiveries(), []);
  const seenCount = ALL_LIVERIES.filter((l) => collection[l.id]).length;
  const selectedLivery = selected ? resolveLivery(selected.callsign, selected.reg) : null;

  const focusAirborne = focusLive?.aircraft.filter((a) => !a.ground).length ?? 0;
  const focusGround = (focusLive?.aircraft.length ?? 0) - focusAirborne;
  const focusNasr = focus ? nasrMap[focus] : null;
  const selectedCtxCfg = selectedCtxIcao ? airports.find((a) => a.icao === selectedCtxIcao) : null;

  const sceneAircraft = useMemo(
    () => sceneIcaos.flatMap((icao) => liveMap[icao]?.aircraft ?? [])
      .filter((a, i, all) => all.findIndex((b) => b.hex === a.hex) === i),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liveMap, scene]
  );

  const onSceneChange = (v: string) => {
    setScene(v);
    // Fase 9: la orbita es de la vista, no del usuario: cambiar de
    // escena vuelve a la orientacion clasica.
    resetOrbitView();
    if (v !== REGIONAL) setFocus(v);
  };

  // Fase 9: alternar inclinada/cenital restablecia la orbita (la
  // cenital era 2D norte arriba y al volver se arrancaba de la vista
  // clasica). Fase 20: la cenital WebGL IGNORA la orbita (camara
  // sintetica norte arriba) pero no la borra: la orbita del usuario
  // queda en su ref y vuelve a mandar, intacta, al regresar a la
  // inclinada. Cambiar de ESCENA si sigue restableciendo (onSceneChange).
  const onTiltChange = (t: boolean) => {
    setTilt(t);
  };

  // Fase 7: botones flotantes + / - (visibles en pantallas tactiles,
  // ver CSS): zoom de un paso anclado en el centro de la pantalla, la
  // misma cuenta que el doble tap pero sin depender del gesto.
  const zoomStep = (factor: number) => {
    const W = window.innerWidth, H = window.innerHeight;
    const nv = glActiveRef.current
      ? zoomAtPointOrbit(viewRef.current, effectiveOrbit(orbitRef.current, !tiltRef.current), W / 2, H / 2, factor, W, H)
      : zoomAtPoint(viewRef.current, W / 2, H / 2, factor, W, H);
    const v = viewRef.current;
    v.cx = nv.cx;
    v.cy = nv.cy;
    v.scale = nv.scale;
    lastInteractRef.current = performance.now();
  };

  return (
    <>
      <canvas ref={canvasRef} className="map" />
      {glEnabled && glBridgeRef.current && (
        <GlView bridge={glBridgeRef.current} onStatus={setGlStatus} onUnmount={onGlUnmount} />
      )}
      {INK && glEnabled && glStatus === "ready" && glBridgeRef.current && (
        <LabelOverlay bridge={glBridgeRef.current} byHex={glPoolRef.current.byHex} />
      )}
      {glEnabled && glStatus === "failed" && !glNoteDismissed && (
        <div className="gl-note">
          <span>WebGL no disponible, vista clásica</span>
          <button onClick={() => setGlNoteDismissed(true)} aria-label="Cerrar aviso">×</button>
        </div>
      )}
      {INK && tvMode && (
        <div className="tv-exit" onClick={() => setTvMode(false)}><span>Esc o un toque para salir</span></div>
      )}
      {INK && !tvMode && glBridgeRef.current && (
        <Panel
          bridge={glBridgeRef.current}
          airports={airports} scene={scene} regional={REGIONAL} onScene={onSceneChange}
          focus={focus} regionalIcaos={REGIONAL_ICAOS} onFocus={setFocus}
          live={focusLive} localTime={focusCfg ? localTime(focusCfg) : null}
          delaySec={timeMode === "retraso" ? delaySec : null}
          light={mode} onLight={setMode}
          aircraft={sceneAircraft}
          collection={collection}
          onResetCollection={() => {
            saveCollection({}, undefined, COLLECTION_V2_KEY);
            setCollection({});
            seenCountedRef.current.clear();
          }}
          collapsed={menuHidden} onCollapsed={setMenuHidden}
          sel={selInfo} follow={follow} onFollow={setFollow}
          onPick={(hex) => {
            const t = tracksRef.current.get(hex);
            const s = t && sampleTrack(t, performance.now());
            const seen = !!s && s.valid && onMap(s.x, s.y);
            if (seen) viewRef.current.scale = Math.max(viewRef.current.scale, 1.2);
            setSelectedHex(hex);
            setFollow(seen);
          }}
          onClear={() => { setSelectedHex(null); setFollow(false); }}
          onTv={() => {
            setSelectedHex(null);
            setFollow(false);
            tvRef.current = { hex: null, since: 0, checked: 0, from: null };
            setTvMode(true);
          }}
          fmtAge={fmtAge}
        />
      )}
      {glEnabled && groundSetting === "satelital" && (
        <div className="sat-attribution">{SAT_ATTRIBUTION}</div>
      )}
      {perfOverlay && perfStats && (
        <div className="perf-overlay" aria-hidden="true">
          {perfStats.fps} fps · {perfStats.frameMs.toFixed(1)} ms · {TIER_LABEL[perfStats.tier]}
          {perfStats.reliefLevel > 0 ? ` · alivio ${perfStats.reliefLevel}` : ""} · DPR {perfStats.dpr.toFixed(2)}
          {perfStats.drawCalls !== null ? ` · ${perfStats.drawCalls} calls · ${(perfStats.triangles ?? 0).toLocaleString()} tris · ${perfStats.textures} tex · ${perfStats.geometries} geo` : " · 2D"}
          {perfStats.lightPointsDrawn !== null ? ` · luces ${perfStats.lightPointsDrawn.toLocaleString()}` : ""}
          {perfStats.aircraftUpdated !== null ? ` · aviones ${perfStats.aircraftUpdated}/${perfStats.aircraftTotal}` : ""}
          {formatServerHealth(serverHealth) ? ` · servidor ${formatServerHealth(serverHealth)}` : ""}
        </div>
      )}
      {!INK && !tvMode && menuHidden && (
        <div className="map-tools">
          <button className="tool-btn" onClick={() => setMenuHidden(false)} title="Mostrar menú (M)" aria-label="Mostrar menú">☰</button>
          <select value={scene} onChange={(e) => onSceneChange(e.target.value)} aria-label="Escena">
            {airports.map((a) => (
              <option key={a.icao} value={a.icao}>
                {a.iata} · {a.name}
              </option>
            ))}
            <option value={REGIONAL}>Regional · IAD + DCA</option>
          </select>
          <div className="seg">
            <button className={tilt ? "on" : ""} onClick={() => onTiltChange(true)}>Inclinada</button>
            <button className={!tilt ? "on" : ""} onClick={() => onTiltChange(false)}>Cenital</button>
          </div>
        </div>
      )}
      {!tvMode && (
        <div className="zoom-btns" role="group" aria-label="Zoom del mapa">
          <button onClick={() => zoomStep(1.35)} aria-label="Acercar">+</button>
          <button onClick={() => zoomStep(1 / 1.35)} aria-label="Alejar">−</button>
        </div>
      )}
      {!INK && !tvMode && tilt && glEnabled && glStatus === "ready" && (
        <div className="orbit-tools" role="group" aria-label="Cámara 3D">
          <div className="orbit-col">
            <button onClick={() => applyOrbit(applyTiltDelta(orbitRef.current, ORBIT_TILT_STEP), true)} aria-label="Cámara más cenital" title="Cámara más cenital">▲</button>
            <button onClick={() => applyOrbit(applyTiltDelta(orbitRef.current, -ORBIT_TILT_STEP), true)} aria-label="Cámara más rasante" title="Cámara más rasante">▼</button>
          </div>
          <div className="orbit-col">
            <button onClick={() => applyOrbit(rotateOrbitStep(orbitRef.current, -1), true)} aria-label="Girar la cámara a la izquierda (Q)" title="Girar a la izquierda (Q)">⟲</button>
            <button onClick={() => applyOrbit(rotateOrbitStep(orbitRef.current, 1), true)} aria-label="Girar la cámara a la derecha (E)" title="Girar a la derecha (E)">⟳</button>
          </div>
          <button
            className="orbit-compass"
            onClick={resetOrbitView}
            aria-label="Restablecer orientación de la cámara (R)"
            title="Restablecer orientación (R)"
          >
            <span
              className="orbit-dial"
              style={{ transform: `rotate(${orbitUi.azimuthDeg}deg)` }}
            >
              <span className="orbit-n">N</span>
            </span>
          </button>
        </div>
      )}
      {!INK && !tvMode && !menuHidden && (
        <div className="panel">
          <div className="sheet-handle" aria-hidden="true" />
          <div className="panel-head">
            <h1>Aeropuertitos</h1>
            <button className="tool-btn" onClick={() => setMenuHidden(true)} title="Ocultar menú (M)" aria-label="Ocultar menú">«</button>
          </div>
          {focusCfg && <p className="sub" style={{ margin: "0 0 6px" }}>Hora local en {focusCfg.iata}: <b>{localTime(focusCfg)}</b></p>}
          <select value={scene} onChange={(e) => onSceneChange(e.target.value)} aria-label="Escena">
            {airports.map((a) => (
              <option key={a.icao} value={a.icao}>
                {a.iata} · {a.name}
              </option>
            ))}
            <option value={REGIONAL}>Regional · IAD + DCA</option>
          </select>
          {scene === REGIONAL && (
            <>
              <h2>Enfoque del panel</h2>
              <div className="seg">
                {REGIONAL_ICAOS.map((icao) => {
                  const cfg = airports.find((a) => a.icao === icao);
                  return (
                    <button key={icao} className={focus === icao ? "on" : ""} onClick={() => setFocus(icao)}>
                      {cfg?.iata ?? icao}
                    </button>
                  );
                })}
              </div>
              <p className="sub">El panel sigue al aeropuerto de enfoque; un click en el mapa o en un avión también lo cambia.</p>
            </>
          )}

          <h2>Detalle del aeropuerto{focusCfg ? ` · ${focusCfg.iata}` : ""}</h2>
          <div className="row"><span>Aterrizan</span><b>{focusLive?.atis?.landing.join(", ") || "sin datos"}</b></div>
          <div className="row"><span>Despegan</span><b>{focusLive?.atis?.departing.join(", ") || "sin datos"}</b></div>
          <div className="row"><span>En el aire</span><b>{focusAirborne}</b></div>
          <div className="row"><span>En tierra</span><b>{focusGround}</b></div>
          <div className="row"><span>Puertas ocupadas</span><b>{focusLive?.stands ? `${focusLive.stands.occupied} de ${focusLive.stands.total}` : "sin datos"}</b></div>
          <div className="row"><span>Rendimiento</span><b>{fps} fps · {TIER_LABEL[resolvedTier]}{qualitySetting === "auto" ? " (auto)" : ""}</b></div>
          <details className="perf-details">
            <summary>Detalle de rendimiento</summary>
            <div className="row"><span>Tiempo de frame</span><b>{perfStats ? `${perfStats.frameMs.toFixed(1)} ms` : "-"}</b></div>
            <div className="row"><span>Escalón aplicado</span><b>{TIER_LABEL[resolvedTier]}{reliefLevel > 0 ? ` · alivio ${reliefLevel}` : ""}</b></div>
            <div className="row"><span>DPR en uso</span><b>{perfStats ? perfStats.dpr.toFixed(2) : "-"}</b></div>
            <div className="row"><span>Draw calls (WebGL)</span><b>{perfStats?.drawCalls ?? "-"}</b></div>
            <div className="row"><span>Triángulos</span><b>{perfStats?.triangles ?? "-"}</b></div>
            <div className="row"><span>Texturas en GPU</span><b>{perfStats?.textures ?? "-"}</b></div>
            <div className="row"><span>Geometrías en GPU</span><b>{perfStats?.geometries ?? "-"}</b></div>
            <div className="row"><span>Luces dibujadas (puntos + luminarias)</span><b>{perfStats?.lightPointsDrawn != null ? perfStats.lightPointsDrawn.toLocaleString() : "-"}</b></div>
            <div className="row"><span>Aviones actualizados</span><b>{perfStats?.aircraftUpdated != null ? `${perfStats.aircraftUpdated} de ${perfStats.aircraftTotal}` : "-"}</b></div>
            {formatServerHealth(serverHealth) && (
              <div className="row"><span>Servidor</span><b>{formatServerHealth(serverHealth)}</b></div>
            )}
            <p className="sub">Con estos números (fps, ms y escalón) se puede afinar el rendimiento de tu pantalla sin adivinar. La Automática busca sostener 60 fps: si la ventana cae bajo 50 aplica alivio paso a paso antes de bajar el escalón. Con ?perf=1 en la URL quedan fijos en una esquina.</p>
          </details>

          <h2>Modo visual</h2>
          <div className="seg" style={{ marginBottom: 6 }}>
            <button className={tilt ? "on" : ""} onClick={() => onTiltChange(true)}>Inclinada</button>
            <button className={!tilt ? "on" : ""} onClick={() => onTiltChange(false)}>Cenital</button>
          </div>
          {tilt && glStatus === "ready" && (
            <p className="sub" style={{ margin: "0 0 6px" }}>Inclinada en 3D (WebGL): modelos por tipo, liveries con textura y jet bridges por puerta{scene === REGIONAL ? ", en los dos aeropuertos a la vez" : ""}.</p>
          )}
          {tilt && glStatus === "ready" && (
            <p className="sub" style={{ margin: "0 0 6px" }}>
              Cámara libre: Alt + arrastrar (o botón derecho) gira e inclina; en el celular, girá dos dedos sobre el mapa.
              La brújula o la tecla R vuelven a la vista clásica{isDefaultOrbit(orbitUi) ? "" : ` (ahora: ${Math.round(orbitUi.azimuthDeg)}°)`}.
            </p>
          )}
          {tilt && glStatus === "failed" && (
            <p className="sub" style={{ margin: "0 0 6px" }}>WebGL no disponible en este navegador: inclinada en 2D clásico.</p>
          )}
          {!tilt && glStatus === "ready" && motor !== "2d" && (
            <p className="sub" style={{ margin: "0 0 6px" }}>Cenital en 3D (WebGL): la misma escena desde arriba, norte arriba y sin sombras; los techos, los modelos y las luminarias son los de la inclinada{scene === REGIONAL ? ", en los dos aeropuertos a la vez" : ""}. La cámara libre es solo de la inclinada: tu órbita queda guardada y vuelve al regresar.</p>
          )}
          {!tilt && glStatus === "failed" && (
            <p className="sub" style={{ margin: "0 0 6px" }}>WebGL no disponible en este navegador: cenital en 2D clásico.</p>
          )}
          <select value={mode} onChange={(e) => setMode(e.target.value as "auto" | "dia" | "noche")} aria-label="Modo dia/noche">
            <option value="auto">Automático ({night ? "noche" : "día"} en {focusCfg?.iata ?? ""})</option>
            <option value="dia">Día</option>
            <option value="noche">Noche</option>
          </select>
          {night && focusNasr && <p className="sub">Luces del aeródromo según FAA NASR y el estándar: borde con zona amarilla final, centerline con aviso rojo, TDZ, aproximación con destelladores secuenciados, PAPI y centerline verde de taxiways con nombre.</p>}

          <h2>Rendimiento</h2>
          <div className="row"><span>Calidad</span></div>
          <select value={qualitySetting} onChange={(e) => setQualitySetting(e.target.value as QualitySetting)} aria-label="Calidad">
            <option value="auto">Automática (ahora: {TIER_LABEL[resolvedTier]})</option>
            <option value="alta">Alta</option>
            <option value="media">Media</option>
            <option value="baja">Baja</option>
          </select>
          <div className="row" style={{ marginTop: 6 }}><span>Motor</span></div>
          <select value={motor} onChange={(e) => setMotor(e.target.value as MotorSetting)} aria-label="Motor de render">
            <option value="auto">Automático</option>
            <option value="gl">3D WebGL</option>
            <option value="2d">Clásico 2D</option>
          </select>
          <p className="sub" style={{ margin: "6px 0 0" }}>
            {motor === "2d"
              ? "Motor clásico 2D forzado: WebGL no se usa."
              : "La calidad ajusta FPS, sombras y resolución; en Automática busca sostener 60 fps y sube y baja sola según lo medido."}
          </p>
          <div className="row" style={{ marginTop: 6 }}><span>Tamaño de aviones</span></div>
          <select value={aircraftSizeSetting} onChange={(e) => setAircraftSizeSetting(e.target.value as AircraftSizeSetting)} aria-label="Tamaño de aviones">
            <option value="real">Real (1,0×)</option>
            <option value="grande">Grande (1,35×)</option>
            <option value="extra">Extra (1,7×)</option>
          </select>
          <p className="sub" style={{ margin: "6px 0 0" }}>
            A escala real los aviones se leen chicos: Grande y Extra exageran solo el dibujo (como el ejemplo), sin tocar posiciones ni rutas. Los vehículos y autos acompañan con la mitad del aumento (Grande: 1,18×; Extra: 1,35×), cada uno sobre su lugar.
          </p>
          <div className="row" style={{ marginTop: 6 }}><span>Tiempo</span></div>
          <div className="seg" style={{ marginBottom: 6 }}>
            <button className={timeMode === "real" ? "on" : ""} onClick={() => setTimeMode("real")}>Tiempo real</button>
            <button className={timeMode === "retraso" ? "on" : ""} onClick={() => setTimeMode("retraso")}>Con retraso</button>
          </div>
          <p className="sub" style={{ margin: "0 0 6px" }}>
            {timeMode === "retraso"
              ? `Retraso: ${delaySec} s. Se ve lo que pasó hace ${delaySec} s, interpolado entre datos conocidos de ambos lados: sin saltos ni vueltas para atrás.`
              : "En vivo, con predicción entre actualizaciones (cada 5 s). Con retraso se ve todo 60 s atrás, mucho más suave."}
          </p>
          <div className="row" style={{ marginTop: 6 }}><span>Suelo</span></div>
          <select value={groundSetting} onChange={(e) => setGroundSetting(e.target.value as GroundSetting)} aria-label="Modo de suelo">
            <option value="detallado">Detallado (dibujo propio)</option>
            <option value="satelital">Satelital (foto Esri)</option>
          </select>
          <p className="sub" style={{ margin: "6px 0 0" }}>
            {groundSetting === "satelital"
              ? "Foto satelital en vivo (Esri World Imagery) cacheada en este equipo; si no hay red, vuelve solo a Detallado. Solo afecta la vista 3D."
              : "Suelo dibujado por la app con el detalle de la Fase 12: losas, goma en las zonas de contacto, manchas y líneas de puerta."}
          </p>
          {satNotice && <p className="sub" style={{ margin: "6px 0 0", color: "#b3543f" }}>{satNotice}</p>}

          <h2>Buscar</h2>
          <input type="text" placeholder="Callsign, matrícula o tipo..." value={search} onChange={(e) => setSearch(e.target.value)} />

          <h2>Colección de liveries</h2>
          <p className="sub" style={{ margin: "0 0 6px" }}>{seenCount} de {ALL_LIVERIES.length} liveries vistas</p>
          <button onClick={() => setShowCollection(true)}>Ver colección</button>

          <h2>ATIS {focusLive?.atis?.code ? `· Info ${focusLive.atis.code}` : ""}</h2>
          {focusLive?.atis ? (
            <>
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <span className="atis-code">{focusLive.atis.code ?? "?"}</span>
                <span className="sub">
                  {focusLive.atis.time ? `${focusLive.atis.time}Z` : ""}
                  <br />Actualizado {fmtAge(focusLive.feeds.atis?.ageSec)}
                </span>
              </div>
              <p className="atis-text">{focusLive.atis.text}</p>
            </>
          ) : (
            <p className="sub">Sin ATIS todavía.</p>
          )}

          <h2>METAR</h2>
          {focusLive?.metar ? (
            <>
              <div className="row"><span>Viento</span><b>{focusLive.metar.windDir ?? "VRB"}° a {focusLive.metar.windKt ?? "?"} kt{focusLive.metar.gustKt ? `, ráfagas ${focusLive.metar.gustKt} kt` : ""}</b></div>
              <div className="row"><span>Visibilidad</span><b>{focusLive.metar.visibility ?? "?"} SM</b></div>
              <div className="row"><span>Temperatura</span><b>{focusLive.metar.tempC ?? "?"} °C</b></div>
              <div className="row"><span>Categoría</span><b>{focusLive.metar.flightCategory ?? "?"}</b></div>
            </>
          ) : (
            <p className="sub">Sin METAR todavía.</p>
          )}

          <h2>Fuentes en vivo</h2>
          {focusLive &&
            Object.entries(focusLive.feeds).map(([name, f]) => (
              <div className="row" key={name}>
                <span>{name}</span>
                <b className={f.ok ? "feed-ok" : "feed-bad"}>{f.ok ? fmtAge(f.ageSec) : "con error"}</b>
              </div>
            ))}

          {selected && (
            <div className="detail">
              <h3>{selected.callsign || selected.reg || selected.hex}</h3>
              {scene === REGIONAL && selectedCtxCfg && (
                <div className="row"><span>Aeropuerto</span><b>{selectedCtxCfg.iata} · {selectedCtxCfg.name}</b></div>
              )}
              {airlineForCallsign(selected.callsign) && (
                <div className="row">
                  <span>Aerolínea</span>
                  <b>
                    <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, background: airlineForCallsign(selected.callsign)!.color, marginRight: 5, border: "1px solid #1d2733" }} />
                    {airlineForCallsign(selected.callsign)!.name}
                  </b>
                </div>
              )}
              {selectedLivery && selectedLivery.id !== "PLAIN" && (
                <div className="row"><span>Livery</span><b>{selectedLivery.special ? "★ " : ""}{selectedLivery.name}</b></div>
              )}
              <div className="row"><span>Matrícula</span><b>{selected.reg ?? "?"}</b></div>
              {selected.ground && <div className="row"><span>Stand/Puerta</span><b>{selected.stand ?? "fuera de stand"}</b></div>}
              {selected.ground && taxiRoute && (
                <div className="row">
                  <span>Ruta predicha</span>
                  <b>{Math.round(taxiRoute.lengthM)} m{taxiRoute.target.type === "dep" ? ` a pista ${taxiRoute.target.runway ?? ""}` : " a terminales"}</b>
                </div>
              )}
              <div className="row"><span>Tipo</span><b>{selected.type ?? "?"} {selected.desc ? `· ${selected.desc}` : ""}</b></div>
              <div className="row"><span>Año</span><b>{selected.year ?? "?"}</b></div>
              <div className="row"><span>Altitud</span><b>{selected.ground ? "en tierra" : `${selected.altFt ?? "?"} ft`}</b></div>
              <div className="row"><span>Velocidad</span><b>{selected.speedKt ?? "?"} kt</b></div>
              <div className="row"><span>Rumbo</span><b>{selected.track ?? "?"}°</b></div>
              <div className="row"><span>Vertical</span><b>{selected.vertRate ?? "?"} ft/min</b></div>
              <div className="row"><span>Squawk</span><b>{selected.squawk ?? "?"}</b></div>
              <div className="row"><span>Posición</span><b>{fmtAge(selected.seenSec)}</b></div>
              <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
                <button className={follow ? "on" : ""} onClick={() => setFollow(!follow)}>
                  {follow ? "Siguiendo" : "Seguir"}
                </button>
                <button onClick={() => { setSelectedHex(null); setFollow(false); }}>Cerrar</button>
              </div>
            </div>
          )}

          <h2>Créditos</h2>
          <p className="sub">
            <button onClick={() => setShowAbout(!showAbout)}>{showAbout ? "Ocultar" : "Ver atribuciones"}</button>
          </p>
          {showAbout && (
            <div className="sub">
              <p>Mapa: © OpenStreetMap contributors (ODbL). Aviones: adsb.fi (uso personal, no comercial) con respaldo de adsb.lol. ATIS: atis.info. Datos de pistas y luces: FAA NASR. METAR: aviationweather.gov. Trenes, autos, camiones y mobile lounges: simulados.</p>
              <p>Proyecto interno de fan, sin afiliación con IAD, DCA, MWAA, adsb.fi, atis.info ni ninguna de las fuentes. Sin login, para uso en la red local.</p>
            </div>
          )}
        </div>
      )}
      {!INK && !tvMode && selInfo && (
        <div className="acard" role="dialog" aria-label={`Ficha de ${selInfo.title}`}>
          <div className="acard-head">
            <span className="acard-title">{selInfo.title}</span>
            <button
              className="tool-btn"
              onClick={() => { setSelectedHex(null); setFollow(false); }}
              aria-label="Cerrar ficha"
            >×</button>
          </div>
          {(selInfo.airlineName || selInfo.liveryName) && (
            <div className="acard-sub">
              {selInfo.airlineName ?? selInfo.liveryAirline ?? ""}
              {selInfo.liveryName
                ? ` · ${selInfo.liverySpecial ? "★ " : ""}${selInfo.liveryName}`
                : ""}
            </div>
          )}
          <div className="row"><span>Tipo</span><b>{selInfo.type ?? "?"}{selInfo.typeDesc ? ` · ${selInfo.typeDesc}` : ""}</b></div>
          <div className="row"><span>Matrícula</span><b>{selInfo.reg ?? "?"}</b></div>
          <div className="row"><span>Altitud</span><b>{selInfo.ground ? "En tierra" : selInfo.altFt != null ? `${selInfo.altFt} ft` : "?"}</b></div>
          <div className="row"><span>Velocidad</span><b>{selInfo.speedKt != null ? `${selInfo.speedKt} kt` : "?"}</b></div>
          <div className="row"><span>Rumbo</span><b>{selInfo.headingDeg != null ? `${selInfo.headingDeg}°` : "?"}</b></div>
          {selInfo.vertRateFpm != null && (
            <div className="row"><span>Vertical</span><b>{selInfo.vertRateFpm} ft/min</b></div>
          )}
          {selInfo.lastHeardSec != null && (
            <div className="row"><span>Última señal</span><b>{fmtAge(selInfo.lastHeardSec)}</b></div>
          )}
          {selInfo.squawk && (
            <div className="row"><span>Squawk</span><b>{selInfo.squawk}</b></div>
          )}
          {selInfo.ground && (
            <div className="row"><span>Stand/Puerta</span><b>{selInfo.stand ?? "fuera de stand"}</b></div>
          )}
          <div className="acard-actions">
            <button className={follow ? "on" : ""} onClick={() => setFollow(!follow)}>
              {follow ? "Siguiendo" : "Seguir"}
            </button>
            {selInfo.ground && (
              <button className={routeOn ? "on" : ""} onClick={() => setRouteOn(!routeOn)}>
                Ruta
              </button>
            )}
          </div>
        </div>
      )}
      {!INK && showCollection && !tvMode && (
        <div className="collection-overlay">
          <div className="collection-head">
            <h2>Colección de liveries</h2>
            <span className="collection-count">{seenCount} de {ALL_LIVERIES.length} vistas</span>
            <label className="collection-filter">
              <input type="checkbox" checked={onlySpecials} onChange={(e) => setOnlySpecials(e.target.checked)} /> Solo especiales
            </label>
            <button
              onClick={() => {
                if (window.confirm("¿Reiniciar la colección? Se borran todas las liveries vistas.")) {
                  setCollection(resetCollection());
                  seenCountedRef.current.clear();
                }
              }}
            >
              Reiniciar
            </button>
            <button onClick={() => setShowCollection(false)}>Cerrar</button>
          </div>
          <div className="collection-grid">
            {ALL_LIVERIES.filter((l) => !onlySpecials || l.special).map((l) => (
              <LiveryCard key={l.id} livery={l} entry={collection[l.id]} />
            ))}
          </div>
          <p className="collection-note">
            Una livery cuenta como vista cuando un avión con esa pintura se ve en el mapa con zoom cercano,
            no por estar en el feed fuera de pantalla. Las especiales (★) se resuelven por matrícula;
            la tabla es editable en <code>web/src/liveries.ts</code>.
          </p>
        </div>
      )}
    </>
  );
}

// Tarjeta de la coleccion: la miniatura se pinta con la MISMA funcion de
// dibujo del mapa (drawAircraftModel via paintLiveryPreview). Sin ver, se
// pinta la silueta en gris con "?".
function LiveryCard({ livery, entry }: { livery: Livery; entry: SeenEntry | undefined }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const seen = !!entry;
  useEffect(() => {
    if (ref.current) paintLiveryPreview(ref.current, livery, !seen);
  }, [livery, seen]);
  return (
    <div className={`livery-card${seen ? " seen" : ""}`}>
      <canvas ref={ref} width={168} height={104} />
      <div className="livery-name">{livery.special ? "★ " : ""}{livery.airline}</div>
      <div className="livery-sub">{livery.name} · {livery.exampleType}</div>
      {seen ? (
        <div className="livery-meta">
          Vista {entry!.count} {entry!.count === 1 ? "vez" : "veces"}
          <br />Primera: {new Date(entry!.firstSeenAt).toLocaleDateString("es-ES")}
          {entry!.lastReg ? (
            <>
              <br />Última: {entry!.lastReg}
            </>
          ) : null}
        </div>
      ) : (
        <div className="livery-meta">? Sin ver todavía</div>
      )}
    </div>
  );
}
