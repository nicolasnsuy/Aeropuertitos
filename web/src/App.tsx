import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AIRPORT_FORCE, DEMO, DEMO_TIME, TIME_FORCE, DEMO_VIEW, VIEW_FORCE, demoLive } from "./mode";
import { PLACEHOLDER_AIRPORTS, resolveSceneIcao } from "./scene";
import {
  createAirportMotionCache,
  restoreAirportMotion,
  snapshotStillFresh,
  stashAirportMotion,
} from "./sceneCache";
import type { AirportConfig, GeoFeature, Geometry, LiveAircraft, LiveData, NasrData, StandInfo, TaxiRouteData, WxData, WxPirep, WxSigmet } from "./types";
import { buildWxScene, formatWxAltitude, formatWxBand, pirepId, type WxLayers, type WxScene } from "./wx";
import { loadRadarLayer, loadWxLayers, saveRadarLayer, saveWxLayers } from "./wxPrefs";
import { parseRadarBbox, radarAppliesToScene, radarRect, RADAR_REFRESH_MS, type RadarSceneData } from "./radar";
import { airlineForCallsign } from "./airlines";
import { buildAirfieldLights } from "./airfieldLights";
import { lightingProfileFor } from "./lightingProfiles";
import { rememberedAircraft } from "./parked";
import LabelOverlay from "./LabelOverlay";
import Panel from "./ui/Panel";
import { CLOUD_START_M } from "./gl/fieldMarks";
import { COLLECTION_V2_KEY, collectionId, loadInkCollection } from "./collectionInk";
import { pickTv, pushRecent, TV_HOLD_MS, TV_MOVE_MS, tvScale, tvView, type CameraView, type TvCandidate } from "./tv";
import { buildGroundNav, buildTaxiIndex, groundSegmentPath, taxiSnap, type GroundNav, type TaxiIndex } from "./taxiSnap";
import { assignHolds, holdStops, lerpDeg, type HoldStop } from "./holdShort";
import { NOSE_GEAR_FROM_NOSE_FRAC } from "./parkedAnchor";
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
import { createFixGateState, gateFix, type FixGateState } from "./fixGate";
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
  airportOffset,
  fitRectForFeatures,
  fitViewForRect,
  projectLatLon,
  unprojectLatLon,
  effScaleOf,
  type SourcedAircraft,
  type ViewState,
} from "./view";
import { aircraftSize } from "./aircraftTypes";
import { resolveLivery } from "./liveries";
import { isSeenCandidate, markSeen, saveCollection, type CollectionState } from "./collection";
import { precomputeBuildings } from "./buildings";
import GlView from "./gl/GlView";
import type { GlAircraftState, GlBridge, GlPlateData } from "./gl/renderer";
import { offsetStands } from "./gl/plates";
import { frameMinScale, groundExtent, sceneFrame, texturePlan, type GroundExtent } from "./gl/groundTexture";
import { angleDeltaDeg, deriveStandOrientations, standPointKey, type StandOrientation } from "./standOrientation";
import {
  STAND_HEADING_TOL_DEG,
  STAND_TIGHT_CAPTURE_M,
  STAND_TIGHT_HEADING_TOL_DEG,
  groundGeometryFor,
  onPavement,
} from "./standMatch";
import { TIER_PARAMS, type QualityTier, type TierParams, type TimeMode } from "./quality";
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
import { formatServerHealth, type ServerHealth } from "./serverHealth";
import { drawGroundLayer, hash2, mulberry32, pointInPolygon, polyCentroid, type SceneAirport } from "./groundLayer";
import {
  loadMenuHiddenSaved,
  resolveInitialMenuHidden,
  saveMenuHidden,
  toggleMenuHidden,
  MOBILE_BREAKPOINT_PX,
} from "./prefs";
import { getLang, intlLocale, t, translate } from "./i18n";
import { useLang } from "./useLang";
import { deriveMissingAprons } from "./derivedAprons";
import { DOUBLE_TAP_ZOOM_FACTOR, GestureTracker, clampScale } from "./gestures";
import { DEFAULT_ORBIT, panDeltaOrbit, zoomAtPointOrbit } from "./gl/cameraOrbit";
import {
  buildSelectedInfo,
  sameSelectedInfo,
  type SelectedInfo,
} from "./selectedInfo";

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
  // Fase 40: puerta de cordura de fixes en tierra (fixGate.ts): un
  // spike solitario de posicion no entra ni al modelo ni al buffer.
  gate: FixGateState;
  data: SourcedAircraft;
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
  if (sec == null) return t("common.noData");
  if (sec < 5) return t("age.now");
  if (sec < 90) return t("age.secAgo", { n: sec });
  if (sec < 5400) return t("age.minAgo", { n: Math.round(sec / 60) });
  return t("age.hourAgo", { n: Math.round(sec / 3600) });
}

// Fase 38: hora UTC corta para la lectura de clima (vigencias de
// SIGMET y hora del PIREP), con el mismo formateador cacheado.
const wxTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  hour12: false,
});
function fmtWxTime(ms: number): string {
  return `${wxTimeFormatter.format(new Date(ms))}Z`;
}

// Fase 35: el formateador se construye una vez por zona horaria (la
// funcion se llama en cada render de App y construir un
// Intl.DateTimeFormat es de lo mas caro de la Intl API).
// Fase 37: la clave de la cache suma el idioma (el locale de Intl
// sale del idioma activo) para no servir formatos del otro idioma.
const timeFormatters = new Map<string, Intl.DateTimeFormat | null>();

function localTime(cfg: AirportConfig): string {
  const lang = getLang();
  const cacheKey = `${lang}|${cfg.timezone}`;
  let fmt = timeFormatters.get(cacheKey);
  if (fmt === undefined) {
    try {
      fmt = new Intl.DateTimeFormat(intlLocale(lang), {
        timeZone: cfg.timezone, hour: "2-digit", minute: "2-digit", hour12: false,
      });
    } catch {
      fmt = null;
    }
    timeFormatters.set(cacheKey, fmt);
  }
  return fmt ? fmt.format(new Date()) : "";
}

export default function App() {
  // Fase 37: idioma activo de la interfaz; la suscripcion hace que
  // los textos propios de App se re-rendericen al cambiar, y el
  // efecto mantiene <html lang> en el idioma elegido.
  const lang = useLang();
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  const [tvMode, setTvMode] = useState(() => new URLSearchParams(location.search).get("tv") === "1");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [airports, setAirports] = useState<AirportConfig[]>([]);
  const [scene, setScene] = useState<string>(() => resolveSceneIcao(AIRPORT_FORCE ?? "KIAD"));
  const [focus, setFocus] = useState<string>(() => resolveSceneIcao(AIRPORT_FORCE ?? "KIAD"));
  const [airportsError, setAirportsError] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [liveError, setLiveError] = useState(false);
  const [loadNonce, setLoadNonce] = useState(0);
  const liveFailRef = useRef(0);
  const liveStaleRef = useRef(false);
  const frozenAircraftRef = useRef<GlAircraftState[] | null>(null);
  const [hintOn, setHintOn] = useState(() => {
    try { return localStorage.getItem("aeropuertitos-hint") !== "1"; } catch { return false; }
  });
  const [tvLabel, setTvLabel] = useState<string | null>(null);
  const reducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const [geoMap, setGeoMap] = useState<Record<string, Geometry>>({});
  const [nasrMap, setNasrMap] = useState<Record<string, NasrData | null>>({});
  const [liveMap, setLiveMap] = useState<Record<string, LiveData>>({});
  // Fase 38: clima AWC por aeropuerto (poll propio de 60 s al
  // endpoint del server, que cachea con las cadencias de AWC) y
  // seleccion de clima (un aviso o un PIREP tocado en el mapa).
  const [wxMap, setWxMap] = useState<Record<string, WxData>>({});
  const [wxLayers, setWxLayers] = useState<WxLayers>(() => loadWxLayers());
  // Fase 43: radar NEXRAD (toggle persistido, apagado por defecto)
  // y la hora de la imagen vigente para la linea del panel.
  const [radarOn, setRadarOn] = useState<boolean>(() => loadRadarLayer());
  const [radarAt, setRadarAt] = useState<number | null>(null);
  const [wxSel, setWxSel] = useState<
    | { kind: "sigmet"; data: WxSigmet }
    | { kind: "pirep"; data: WxPirep }
    | null
  >(null);
  const [selectedHex, setSelectedHex] = useState<string | null>(null);
  const [follow, setFollow] = useState(false);
  const [mode, setMode] = useState<"auto" | "dia" | "noche">(DEMO ? DEMO_TIME : TIME_FORCE ?? "auto");
  const [tick, setTick] = useState(0);
  const [taxiRoute, setTaxiRoute] = useState<TaxiRouteData | null>(null);
  const [collection, setCollection] = useState<CollectionState>(() => loadInkCollection());
  // Fase 5 (WebGL): estado del renderer 3D de la vista inclinada.
  const [glStatus, setGlStatus] = useState<"unknown" | "ready" | "failed">("unknown");
  // Fase 12.2: el modo automatico ahora es una maquina de estados con
  // escalon + nivel de alivio (perfBudget.nextAutoPerf). El escalon
  // inicial sale de las senales del dispositivo: una GPU debil
  // arranca en Baja en vez de arrancar alto y degradarse a la vista.
  const [autoPerf, setAutoPerf] = useState<AutoPerfState>(() =>
    initialAutoPerf(initialAutoTier(collectDeviceSignals()))
  );
  // Fase 15: tiempo de reproduccion (real / con retraso de 60 s),
  // persistido. El buffer rodante de fixes corre SIEMPRE (el poll lo
  // alimenta en los dos modos), asi al pasar a retraso ya hay
  // historia acumulada; la profundidad vigente se publica a 1 Hz
  // para el readout del panel ("Retraso: NN s").
  const [timeMode] = useState<TimeMode>(() => {
    if (DEMO) return "real";
    return new URLSearchParams(location.search).get("tiempo") === "real" ? "real" : "retraso";
  });
  const timeModeRef = useRef<TimeMode>(timeMode);
  timeModeRef.current = timeMode;
  const [delaySec, setDelaySec] = useState(0);
  const playbackRef = useRef<PlaybackBuffer | null>(null);
  if (!playbackRef.current) playbackRef.current = new PlaybackBuffer();
  const motionCacheRef = useRef(createAirportMotionCache<Track>());
  const sceneMotionIcaoRef = useRef(resolveSceneIcao(AIRPORT_FORCE ?? "KIAD"));
  // Fase 29: ultima hora de dato ADS-B vista por aeropuerto.
  const adsbAtRef = useRef(new Map<string, number>());
  const radarCacheRef = useRef(new Map<string, RadarSceneData>());
  const wxFetchedAtRef = useRef(new Map<string, number>());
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
  const groundNavRef = useRef(new WeakMap<GeoFeature[], GroundNav>());
  const cornerPathCacheRef = useRef(new Map<string, [number, number][] | null>());
  const resolveGroundCorner = (
    hex: string,
    a: { x: number; y: number; atMs: number },
    b: { x: number; y: number; atMs: number }
  ): readonly [number, number][] | null => {
    const key = `${hex}:${a.atMs}:${b.atMs}`;
    const cache = cornerPathCacheRef.current;
    if (cache.has(key)) return cache.get(key) ?? null;
    if (cache.size > 600) cache.clear();
    let res: [number, number][] | null = null;
    for (const ap of sceneAirportsRef.current) {
      let nav = groundNavRef.current.get(ap.features);
      if (!nav) {
        nav = buildGroundNav(ap.features);
        groundNavRef.current.set(ap.features, nav);
      }
      res = groundSegmentPath(nav, a.x, a.y, b.x, b.y);
      if (res) break;
    }
    cache.set(key, res);
    return res;
  };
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
      sampleDelayed(fixes, pb.renderTimeMs(now), out, (a, b) =>
        resolveGroundCorner(t.data.hex, a, b)
      );
    } else {
      motionSample(t.motion, now, out);
    }
    // Contexto de stand solo cuando la muestra esta detenida y la
    // maniobra no esta ya armada (el armado persiste en el estado).
    let ctx: DepartureStand | null = null;
    if (out.valid && out.stopped && t.departure.phase !== "armed") {
      ctx = standContextNear(out.x, out.y, out.headingDeg);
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
  const standContextNear = (x: number, y: number, headingDeg: number | null): DepartureStand | null => {
    let bestD = 30;
    let best: DepartureStand | null = null;
    for (const ap of sceneAirportsRef.current) {
      const list = liveMapRef.current[ap.icao]?.stands?.list ?? [];
      if (!list.length) continue;
      const orientations = orientationTableFor(ap);
      const geo = groundGeometryFor(ap.features);
      const paved = onPavement(x, y, geo);
      for (const s of list) {
        const sx = s.x + ap.offset[0];
        const sy = s.y + ap.offset[1];
        const d = Math.hypot(sx - x, sy - y);
        if (d > bestD) continue;
        const o = orientations.get(standPointKey(sx, sy));
        if (!o) continue;
        // Fase 36: el contexto de pushback tambien exige estar EN el
        // stand (mismos criterios que standMatch.ts): rumbo alineado
        // con el de la puerta y, si la muestra cae sobre una calle o
        // pista, solo la excepcion ajustada. Sin esto, un avion
        // detenido en la taxilane frente a un stand se armaba y al
        // salir rodando recibia un pushback sintetizado hacia atras.
        const delta =
          headingDeg != null ? Math.abs(angleDeltaDeg(headingDeg, o.headingDeg)) : null;
        if (paved) {
          if (d > STAND_TIGHT_CAPTURE_M) continue;
          if (delta == null || delta > STAND_TIGHT_HEADING_TOL_DEG) continue;
        } else if (delta != null && delta > STAND_HEADING_TOL_DEG) {
          continue;
        }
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
  const sepPoolRef = useRef<SeparationItem[]>([]);
  const sepTracksRef = useRef<Track[]>([]);
  const applySeparationPass = (): void => {
    const items = sepItemsRef.current;
    const pool = sepPoolRef.current;
    const owners = sepTracksRef.current;
    items.length = 0;
    owners.length = 0;
    let idx = 0;
    for (const t of tracksRef.current.values()) {
      const smp = t.render;
      if (!smp.valid || !smp.ground) continue;
      let item = pool[idx];
      if (!item) {
        item = {
          x: 0, y: 0, headingDeg: null, speedMs: 0,
          ground: true, parked: false, pushback: false, lengthM: 0,
        };
        pool[idx] = item;
      }
      item.x = smp.x;
      item.y = smp.y;
      item.headingDeg = smp.headingDeg;
      item.speedMs = smp.speedMs;
      item.ground = true;
      item.parked = t.departure.phase === "armed";
      item.pushback = smp.pushback;
      item.lengthM = aircraftSize(t.data.type, t.data.category).length;
      items.push(item);
      owners.push(t);
      idx++;
    }
    if (items.length < 2) return;
    enforceGroundSeparation(items, 1);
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
    const gone = !smp?.valid || (now - tv.since > (reducedMotion ? 800 : TV_MOVE_MS) && tv.checked < now - 1000 && !onMap(smp.x, smp.y));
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
        const picked = tracksRef.current.get(hex)?.data;
        setTvLabel(picked?.callsign || picked?.reg || hex);
        smp = sampleTrack(tracksRef.current.get(hex)!, now);
      } else if (!smp?.valid) return;
    }
    const { from, since, hex } = tvRef.current;
    if (!smp || !hex) return;
    const ground = timeModeRef.current === "retraso" ? smp.ground : tracksRef.current.get(hex)!.data.ground;
    const to = { cx: smp.x, cy: smp.y, scale: tvScale(ground) };
    // Ya en viaje, la escala solo se acerca de a poco (despegues).
    const moveMs = reducedMotion ? 800 : TV_MOVE_MS;
    const next = from && now - since < moveMs
      ? tvView(from, to, (now - since) / moveMs, Math.min(window.innerWidth, window.innerHeight))
      : { ...to, scale: view.scale + (to.scale - view.scale) * (1 - Math.exp(-dtMs / 1500)) };
    view.cx = next.cx;
    view.cy = next.cy;
    view.scale = next.scale;
  };
  const nightRef = useRef(false);
  const routeRef = useRef<TaxiRouteData | null>(null);
  const sceneRef = useRef("KIAD");
  const liveMapRef = useRef<Record<string, LiveData>>({});
  const fittedForRef = useRef<string | null>(null);
  // Fase 6: calidad efectiva (escalon resuelto) leida por los loops sin
  // pasar por React; medidor de FPS y ventana del modo automatico.
  const resolvedTier: QualityTier = autoPerf.tier;
  const qualityRef = useRef<TierParams>(TIER_PARAMS.media);
  qualityRef.current = effectiveTierParams(resolvedTier, autoPerf.level);
  const autoPerfRef = useRef<AutoPerfState>(autoPerf);
  autoPerfRef.current = autoPerf;
  const resolvedTierRef = useRef<QualityTier>(resolvedTier);
  resolvedTierRef.current = resolvedTier;
  const fpsCountRef = useRef(0);
  // Fase 12.2: suma de duraciones de frame (ms) del mismo periodo que
  // fpsCountRef: el cociente es el tiempo de frame medio del readout.
  const frameMsSumRef = useRef(0);
  const fpsWindowRef = useRef<number[]>([]);
  const fpsIgnoreUntilRef = useRef<number>(0);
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
  sceneRef.current = scene;
  liveMapRef.current = liveMap;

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

  // El mapa lo dibuja siempre el WebGL; esto dice si ya hay renderer vivo.
  const glActiveRef = useRef(false);
  useEffect(() => { glActiveRef.current = glStatus === "ready"; }, [glStatus]);
  const onGlUnmount = useCallback(() => {
    glActiveRef.current = false;
    setGlStatus("unknown");
  }, []);
  // Fase 6: el snapshot para el renderer GL reutiliza el array y los
  // objetos por hex (pool). Antes se creaban un array y un objeto nuevos
  // por avion en CADA frame: basura constante para el GC de la Pi.
  const glPoolRef = useRef<{ arr: GlAircraftState[]; byHex: Map<string, GlAircraftState> }>({
    arr: [],
    byHex: new Map(),
  });
  // Fase 22: corrimiento vigente hacia la linea de rodaje, por avion.
  const taxiIndexRef = useRef(new WeakMap<GeoFeature[], TaxiIndex>());
  // Fase 31: cur = [dx, dy, peso del rumbo de la linea, rumbo de la linea].
  const snapRef = useRef({ at: 0, off: new Map<string, [number, number, number, number]>() });
  const snapToTaxi = (s: GlAircraftState, dt: number, parkedAtStand: boolean) => {
    const off = snapRef.current.off;
    let tx = 0, ty = 0, tw = 0, th = 0;
    if (s.ground && !parkedAtStand && (s.speedKt ?? 0) >= 0.5 && s.headingDeg != null) {
      for (const ap of sceneAirportsRef.current) {
        let index = taxiIndexRef.current.get(ap.features);
        if (!index) taxiIndexRef.current.set(ap.features, (index = buildTaxiIndex(ap.features)));
        const hit = taxiSnap(index, s.x, s.y, s.headingDeg);
        if (hit) { tx = hit.dx; ty = hit.dy; tw = hit.k; th = hit.headingDeg; break; }
      }
    }
    let cur = off.get(s.hex);
    if (!cur) {
      if (!tw) return;
      off.set(s.hex, (cur = [0, 0, 0, th]));
    }
    const k = Math.min(1, dt * 1.5);
    cur[0] += (tx - cur[0]) * k;
    cur[1] += (ty - cur[1]) * k;
    cur[2] += (tw - cur[2]) * k;
    if (tw) cur[3] = th;
    if (!tw && Math.hypot(cur[0], cur[1]) < 0.05 && cur[2] < 0.02) { off.delete(s.hex); return; }
    s.x += cur[0];
    s.y += cur[1];
    // El rumbo sigue la linea (las curvas de la calle se ven en el giro).
    if (s.headingDeg != null) s.headingDeg = lerpDeg(s.headingDeg, cur[3], cur[2]);
  };
  // Fase 31: espera antes de la barra. Barras por escena (cache por
  // identidad de features) y corrimiento suavizado por avion, como el de
  // la linea: cur = [dx, dy, peso, rumbo de la calle].
  const holdStopsRef = useRef(new WeakMap<GeoFeature[], HoldStop[]>());
  const holdRef = useRef(new Map<string, [number, number, number, number]>());
  // Fase 35: applyHolds corre por frame (desde el snapshot GL) y
  // asignaba un Set, un Map, el array de paradas y el de candidatos en
  // cada llamada. Ahora: Set y candidatos en scratches reutilizables,
  // las paradas concatenadas se cachean por identidad de la escena
  // (solo cambian al cambiar de escena o de geometria) y el mapa por
  // hex es el pool del propio snapshot (los mismos objetos).
  const holdOccupantsRef = useRef(new Set<string>());
  const holdCandsRef = useRef<GlAircraftState[]>([]);
  const holdStopsCacheRef = useRef<{ src: SceneAirport[] | null; stops: HoldStop[] }>({
    src: null,
    stops: [],
  });
  const applyHolds = (list: GlAircraftState[], dt: number) => {
    const occupants = holdOccupantsRef.current;
    occupants.clear();
    if (timeModeRef.current === "retraso") {
      for (const t of tracksRef.current.values()) {
        if (t.departure.phase === "armed") occupants.add(t.data.hex);
      }
    } else {
      for (const live of Object.values(liveMapRef.current)) {
        for (const st of live?.stands?.list ?? []) if (st.hex) occupants.add(st.hex);
      }
    }
    const sceneAps = sceneAirportsRef.current;
    const stopsCache = holdStopsCacheRef.current;
    if (stopsCache.src !== sceneAps) {
      const stops: HoldStop[] = [];
      for (const ap of sceneAps) {
        let got = holdStopsRef.current.get(ap.features);
        if (!got) holdStopsRef.current.set(ap.features, (got = holdStops(ap.features)));
        stops.push(...got);
      }
      stopsCache.src = sceneAps;
      stopsCache.stops = stops;
    }
    const stops = stopsCache.stops;
    const byHex = glPoolRef.current.byHex;
    const cands = holdCandsRef.current;
    cands.length = 0;
    if (stops.length) {
      for (const s of list) {
        if (s.ground && !s.pushback && !s.remembered && !occupants.has(s.hex)) cands.push(s);
      }
    }
    const placed = assignHolds(cands, stops, (hex) => {
      const s = byHex.get(hex);
      return NOSE_GEAR_FROM_NOSE_FRAC * aircraftSize(s?.type, s?.category).length;
    });
    const k = Math.min(1, dt * 1.2);
    for (const s of list) {
      const p = placed.get(s.hex);
      let cur = holdRef.current.get(s.hex);
      if (!cur) {
        if (!p) continue;
        holdRef.current.set(s.hex, (cur = [0, 0, 0, p.headingDeg]));
      }
      const tx = p ? p.x - s.x : 0, ty = p ? p.y - s.y : 0;
      cur[0] += (tx - cur[0]) * k;
      cur[1] += (ty - cur[1]) * k;
      cur[2] += ((p ? 1 : 0) - cur[2]) * k;
      if (p) cur[3] = p.headingDeg;
      if (!p && cur[2] < 0.02) { holdRef.current.delete(s.hex); continue; }
      s.x += cur[0];
      s.y += cur[1];
      s.headingDeg = s.headingDeg == null ? cur[3] : lerpDeg(s.headingDeg, cur[3], cur[2]);
    }
  };
  const seenHexScratchRef = useRef(new Set<string>());
  const prevGroundPosRef = useRef(new Map<string, { x: number; y: number }>());
  const glSnapshotRef = useRef<() => GlAircraftState[]>(() => []);
  glSnapshotRef.current = () => {
    if (liveStaleRef.current && frozenAircraftRef.current) return frozenAircraftRef.current;
    const now = performance.now();
    const pool = glPoolRef.current;
    const out = pool.arr;
    out.length = 0;
    const seenHex = seenHexScratchRef.current;
    seenHex.clear();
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
      s.stale = liveStaleRef.current;
      s.speedKt = delayed ? Math.round(smp.speedMs / KT_TO_MS) : a.speedKt;
      // Fase 19: en pushback el renderer no ancla al stand y el
      // remolcador queda enganchado (vehicles.ts).
      s.pushback = smp.pushback;
      if (!s.pushback) snapToTaxi(s, snapDt, t.departure.phase === "armed");
      out.push(s);
      seenHex.add(a.hex);
    }
    applyHolds(out, snapDt);
    // Forward-progress guard for non-pushback ground aircraft: prevents
    // separation + taxi snap + hold-short offsets from sliding a plane backward.
    const prevGround = prevGroundPosRef.current;
    for (const s of out) {
      if (!s.ground || s.pushback || s.headingDeg == null || !Number.isFinite(s.headingDeg)) {
        prevGround.delete(s.hex);
        continue;
      }
      const prev = prevGround.get(s.hex);
      if (prev) {
        const dx = s.x - prev.x;
        const dy = s.y - prev.y;
        const stepDist = Math.hypot(dx, dy);
        if (stepDist > 0.05 && stepDist < 400) {
          const rad = (s.headingDeg * Math.PI) / 180;
          const hx = Math.sin(rad);
          const hy = Math.cos(rad);
          const fwd = dx * hx + dy * hy;
          if (fwd < -0.25) {
            s.x -= fwd * hx;
            s.y -= fwd * hy;
          }
        }
        // Fase 35: la posicion previa se muta en el lugar (antes se
        // asignaba un objeto {x, y} nuevo por avion y por frame).
        prev.x = s.x;
        prev.y = s.y;
      } else {
        prevGround.set(s.hex, { x: s.x, y: s.y });
      }
    }
    // Fase 35: borrar durante la iteracion del Map es seguro y evita
    // el array intermedio de claves por frame.
    for (const hex of pool.byHex.keys()) {
      if (!seenHex.has(hex)) {
        pool.byHex.delete(hex);
        snapRef.current.off.delete(hex);
        holdRef.current.delete(hex);
        prevGround.delete(hex);
      }
    }
    if (liveStaleRef.current) frozenAircraftRef.current = out.map((s) => ({ ...s, stale: true }));
    else frozenAircraftRef.current = null;
    return liveStaleRef.current && frozenAircraftRef.current ? frozenAircraftRef.current : out;
  };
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
  const featureBboxCacheRef = useRef(
    new WeakMap<GeoFeature[], [number, number, number, number][]>()
  );
  const glBridgeRef = useRef<GlBridge | null>(null);
  // Fase 38: escena de clima vigente para el bridge (identidad
  // estable entre polls: la capa GL no reconstruye si no cambio).
  const wxSceneRef = useRef<WxScene | null>(null);
  // Fase 43: imagen de radar vigente para el bridge (identidad
  // estable entre frames: la capa GL solo rehace la textura
  // cuando llega una imagen nueva) y su object URL a revocar.
  const radarRef = useRef<RadarSceneData | null>(null);
  const radarUrlRef = useRef<string | null>(null);
  if (!glBridgeRef.current) {
    glBridgeRef.current = {
      anchors: new Map<string, [number, number]>(),
      previews: new Set(),
      getView: () => viewRef.current,
      getNight: () => nightRef.current,
      // Fase 11: la escena como placas (1 en vista simple, 2 en
      // Regional), todo en el marco comun. Los stands en vivo se
      // trasladan con el offset de su placa (offsetStands, puro) con
      // cache por identidad de la lista: entre polls el renderer
      // recibe siempre los mismos arrays.
      getPlates: () => {
        const platesStatic = scenePlatesRef.current;
        const cache = glPlatesOutRef.current;
        let dirty = cache.staticRef !== platesStatic || cache.out.length !== platesStatic.length;
        if (!dirty) {
          for (let i = 0; i < platesStatic.length; i++) {
            const p = platesStatic[i];
            const src = liveMapRef.current[p.icao]?.stands?.list ?? EMPTY_STANDS;
            const hit = glStandsCacheRef.current.get(p.icao);
            if (!hit || hit.src !== src) { dirty = true; break; }
          }
        }
        if (!dirty) return cache.out;
        const out: GlPlateData[] = [];
        for (const p of platesStatic) {
          const src = liveMapRef.current[p.icao]?.stands?.list ?? EMPTY_STANDS;
          let hit = glStandsCacheRef.current.get(p.icao);
          if (!hit || hit.src !== src) {
            hit = { src, out: offsetStands(src, p.offset) };
            glStandsCacheRef.current.set(p.icao, hit);
          }
          out.push({
            icao: p.icao,
            elevationFt: p.elevationFt,
            features: p.features,
            buildings: p.buildings,
            lights: p.lights,
            stands: hit.out,
          });
        }
        cache.staticRef = platesStatic;
        cache.out = out;
        return out;
      },
      getSelectedHex: () => selectedRef.current,
      getAircraft: () => glSnapshotRef.current(),
      getRoute: () => {
        if (!routeOnRef.current || !selectedRef.current) return null;
        const hex = selectedRef.current;
        const base = routeRef.current?.points ?? null;
        const t = tracksRef.current.get(hex);
        if (!t || !t.render.valid || !t.render.ground) return base;
        const acX = t.render.x;
        const acY = t.render.y;
        const out: [number, number][] = [[acX, acY]];
        // In delayed mode, stitch the known upcoming buffered ground fixes
        // (with corner routing) ahead of the rendered position so the aircraft
        // visibly follows the marked ribbon.
        if (timeModeRef.current === "retraso" && playbackRef.current) {
          const fixes = playbackRef.current.fixesFor(hex);
          const rMs = playbackRef.current.renderTimeMs(performance.now());
          if (fixes && fixes.length >= 2) {
            let prevX = acX;
            let prevY = acY;
            let prevAt = rMs;
            for (const f of fixes) {
              if (!f.ground || f.atMs <= rMs) continue;
              const corner = resolveGroundCorner(
                hex,
                { x: prevX, y: prevY, atMs: prevAt },
                { x: f.x, y: f.y, atMs: f.atMs }
              );
              if (corner && corner.length >= 2) {
                for (let ci = 1; ci < corner.length; ci++) {
                  const pt = corner[ci];
                  const last = out[out.length - 1];
                  if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) > 2) out.push([pt[0], pt[1]]);
                }
              } else {
                const last = out[out.length - 1];
                if (Math.hypot(f.x - last[0], f.y - last[1]) > 2) out.push([f.x, f.y]);
              }
              prevX = f.x;
              prevY = f.y;
              prevAt = f.atMs;
            }
          }
        }
        // Attach the remaining forward portion of the server-predicted taxi route.
        if (base && base.length >= 2) {
          const anchor = out[out.length - 1];
          let bestIdx = 0;
          let bestD2 = Infinity;
          let bestPx = base[0][0];
          let bestPy = base[0][1];
          for (let i = 0; i < base.length - 1; i++) {
            const [ax, ay] = base[i];
            const [bx, by] = base[i + 1];
            const dx = bx - ax;
            const dy = by - ay;
            const len2 = dx * dx + dy * dy;
            const u = len2 > 1e-6 ? Math.max(0, Math.min(1, ((anchor[0] - ax) * dx + (anchor[1] - ay) * dy) / len2)) : 0;
            const px = ax + u * dx;
            const py = ay + u * dy;
            const d2 = (anchor[0] - px) ** 2 + (anchor[1] - py) ** 2;
            if (d2 < bestD2) {
              bestD2 = d2;
              bestIdx = i;
              bestPx = px;
              bestPy = py;
            }
          }
          if (Math.hypot(bestPx - anchor[0], bestPy - anchor[1]) > 2) {
            out.push([bestPx, bestPy]);
          }
          for (let i = bestIdx + 1; i < base.length; i++) {
            const last = out[out.length - 1];
            if (Math.hypot(base[i][0] - last[0], base[i][1] - last[1]) > 2) {
              out.push(base[i]);
            }
          }
        }
        return out.length >= 2 ? out : base;
      },
      // Fase 6: calidad vigente y medidor de FPS para el renderer GL.
      getQuality: () => qualityRef.current,
      getAircraftSizeFactor: () => 1,
      getOrbit: () => DEFAULT_ORBIT,
      getTopDown: () => false,
      getDelayed: () => timeModeRef.current === "retraso",
      onFrame: (frameMs: number) => frameTickRef.current(frameMs),
      pick: null,
      // Fase 38: clima proyectado de la escena (lo llena el memo
      // wxScene mas abajo via wxSceneRef) y picking de clima, que
      // GlView conecta con el renderer vivo como hace con pick.
      getWeather: () => wxSceneRef.current,
      // Fase 43: radar vigente (lo llena el efecto de radar).
      getRadar: () => radarRef.current,
      pickWeather: null,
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
        const widthPx = Math.max(1, Math.round((rect.maxX - rect.minX) * ppm));
        const heightPx = Math.max(1, Math.round((rect.maxY - rect.minY) * ppm));
        const c = document.createElement("canvas");
        c.width = widthPx;
        c.height = heightPx;
        const g = c.getContext("2d");
        if (!g) return null;
        const MARGIN = 90;
        const filtered = airportsNow.map((ap) => {
          let boxes = featureBboxCacheRef.current.get(ap.features);
          if (!boxes) {
            boxes = ap.features.map((f) => {
              let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
              for (const [x, y] of f.path) {
                if (x < minX) minX = x;
                if (x > maxX) maxX = x;
                if (y < minY) minY = y;
                if (y > maxY) maxY = y;
              }
              return [minX, maxX, minY, maxY] as [number, number, number, number];
            });
            featureBboxCacheRef.current.set(ap.features, boxes);
          }
          const rx0 = rect.minX - MARGIN;
          const rx1 = rect.maxX + MARGIN;
          const ry0 = rect.minY - MARGIN;
          const ry1 = rect.maxY + MARGIN;
          const subset: GeoFeature[] = [];
          for (let i = 0; i < ap.features.length; i++) {
            const b = boxes[i];
            if (b[1] >= rx0 && b[0] <= rx1 && b[3] >= ry0 && b[2] <= ry1) {
              subset.push(ap.features[i]);
            }
          }
          return {
            ...ap,
            allFeatures: ap.features,
            features: subset,
          };
        });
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

  const sceneIcaos = [scene];
  const frameIcao = scene;
  const frameCfg = airports.find((a) => a.icao === frameIcao) ?? null;
  const focusCfg = airports.find((a) => a.icao === scene) ?? frameCfg;
  const focusLive = liveMap[scene] ?? null;
  const focusWx = wxMap[scene] ?? null;
  // Fase 38: escena de clima de la vista: fusiona los aeropuertos
  // de la escena, proyecta al marco comun y aplica los toggles. El
  // memo devuelve el MISMO objeto mientras no cambien los datos ni
  // las capas (la capa GL compara por identidad).
  const wxScene = useMemo<WxScene | null>(() => {
    if (!frameCfg) return null;
    if (!wxLayers.sigmet && !wxLayers.pirep) return null;
    return buildWxScene(sceneIcaos.map((i) => wxMap[i]), frameCfg, wxLayers);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wxMap, scene, frameCfg, wxLayers]);
  wxSceneRef.current = wxScene;
  // Listas fusionadas para resolver el picking de clima a su dato.
  const wxMerged = useMemo(() => {
    const sigmets = new Map<string, WxSigmet>();
    const pireps = new Map<string, WxPirep>();
    for (const icao of sceneIcaos) {
      const w = wxMap[icao];
      if (!w) continue;
      for (const s of w.sigmets) if (!sigmets.has(s.id)) sigmets.set(s.id, s);
      for (const p of w.pireps) {
        const id = pirepId(p);
        if (!pireps.has(id)) pireps.set(id, p);
      }
    }
    return { sigmets, pireps };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wxMap, scene]);
  const wxMergedRef = useRef(wxMerged);
  wxMergedRef.current = wxMerged;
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
        // Fase 15: profundidad del retraso a 1 Hz para el panel
        // (mientras el buffer se llena muestra los segundos reales).
        if (timeModeRef.current === "retraso" && playbackRef.current) {
          const sec = Math.floor(playbackRef.current.depthMs(performance.now()) / 1000);
          setDelaySec((prev) => (prev === sec ? prev : sec));
        }
        // Fase 12.2: detalle de rendimiento a 1 Hz solo cuando ?perf=1 esta
        // activo (evita re-renderizar todo React cada segundo en sesiones normales).
        if (perfOverlay) {
          try {
            const gl = glBridgeRef.current?.getPerfStats?.() ?? null;
            const eff = qualityRef.current;
            setPerfStats({
              fps: frames,
              frameMs: frames > 0 ? msSum / frames : 0,
              tier: resolvedTierRef.current,
              reliefLevel: autoPerfRef.current.level,
              dpr: gl?.dpr ?? Math.min(window.devicePixelRatio || 1, eff.pixelRatioCap),
              drawCalls: gl?.drawCalls ?? null,
              triangles: gl?.triangles ?? null,
              textures: gl?.textures ?? null,
              geometries: gl?.geometries ?? null,
              lightPointsDrawn: gl?.lightPointsDrawn ?? null,
              aircraftUpdated: gl?.aircraftUpdated ?? null,
              aircraftTotal: gl?.aircraftTotal ?? null,
            });
          } catch {
            // el detalle es opcional: el FPS ya quedo publicado
          }
        }
        const nowPerf = performance.now();
        if (nowPerf < fpsIgnoreUntilRef.current) return;
        const win = fpsWindowRef.current;
        win.push(frames);
        if (win.length < 4) return;
        const avg = win.reduce((a, b) => a + b, 0) / win.length;
        fpsWindowRef.current = [];
        // Fase 12.2: la ventana de 4 s alimenta la maquina completa
        // (escalon + escalera de alivio con permanencia minima), no
        // solo el escalon como hasta la Fase 12.1.
        const prev = autoPerfRef.current;
        const step = nextAutoPerf(prev, avg, nowPerf);
        // En modo TV, no bajar calidad por picos transitorios de tiles durante
        // el vuelo de camara entre aviones; si permitir recuperacion al estabilizar.
        const tvInFlight =
          tvRef.current.from !== null &&
          nowPerf - tvRef.current.since < TV_MOVE_MS + 1500;
        const isStepDown =
          step.tier !== prev.tier
            ? (prev.tier === "alta" && step.tier !== "alta") || (prev.tier === "media" && step.tier === "baja")
            : step.level > prev.level;
        if (tvInFlight && isStepDown) return;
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
    setAirportsError(false);
    fetch("/api/airports")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("airports"))))
      .then((list: AirportConfig[]) => { setAirports(list); setAirportsError(false); })
      .catch(() => setAirportsError(true));
  }, [loadNonce]);

  // Carga geometria y NASR de los aeropuertos de la escena, a demanda
  // Fase 30: un pedido de geometria por aeropuerto. El efecto vuelve a correr
  // cuando llega el NASR, y sin esto se bajaba el mismo archivo dos o tres
  // veces (5 MB en Montevideo).
  const geoPendingRef = useRef(new Set<string>());
  useEffect(() => {
    for (const icao of sceneIcaos) {
      if (!geoMap[icao] && !geoPendingRef.current.has(icao)) {
        geoPendingRef.current.add(icao);
        fetch(`/api/geometry/${icao}`)
          .then((r) => (r.ok ? r.json() : Promise.reject(new Error("geometry"))))
          // Fase 28: plataformas que OSM no trae (Concourse E de IAD).
          .then((g) => {
            setGeoError((prev) => (prev === icao ? null : prev));
            setGeoMap((m) => ({ ...m, [icao]: { ...g, features: deriveMissingAprons(g.features) } }));
          })
          .catch(() => setGeoError(icao))
          .finally(() => geoPendingRef.current.delete(icao));
      }
      // La FAA solo publica EEUU (prefijo K): afuera ni se pide, sin 404.
      if (!(icao in nasrMap) && !icao.startsWith("K")) {
        setNasrMap((m) => ({ ...m, [icao]: lightingProfileFor(icao) }));
      } else if (!(icao in nasrMap)) {
        fetch(`/geometry/${icao}-nasr.json`)
          .then((r) => (r.ok ? r.json() : null))
          // Sin archivo NASR (la FAA solo publica EEUU): el perfil de
          // iluminacion declarado en lightingProfiles.ts, si lo hay.
          .then((n) => setNasrMap((m) => ({ ...m, [icao]: n ?? lightingProfileFor(icao) })))
          .catch(() => setNasrMap((m) => ({ ...m, [icao]: lightingProfileFor(icao) })));
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, geoMap, nasrMap, loadNonce]);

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

  // Fase 39: piso de zoom de la escena vigente. El marco (extensión
  // con detalle + 1,5 km) es el encuadre más abierto útil: más afuera
  // no hay geometría, solo fondo. Se calcula al momento de cada gesto
  // con el tamaño actual de la ventana y la órbita vigente del bridge
  // (DEFAULT_ORBIT), así nunca queda viejo al redimensionar o cambiar
  // de escena. Sin extensiones todavía (geometría cargando) devuelve 0
  // y clampScale cae al piso global de siempre.
  const zoomFloor = (): number => {
    const frame = sceneFrame(mapExtentsRef.current);
    if (!frame) return 0;
    return frameMinScale(frame, window.innerWidth, window.innerHeight, DEFAULT_ORBIT);
  };

  // Placas de la escena para el renderer WebGL (Fase 11): por
  // aeropuerto, sus features (ya en el marco comun), sus edificios
  // precalculados y sus luces (la misma lista por aeropuerto que el
  // memo combinado de abajo, pero separada por placa). Los stands no
  // viven aca: llegan con el poll en vivo y el bridge los suma con su
  // offset al entregar las placas (con cache por lista, ver getPlates).
  const scenePlatesStatic = useMemo(() => {
    return sceneAirports.map((ap) => ({
      icao: ap.icao,
      elevationFt: ap.cfg?.elevationFt ?? 0,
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
  const glPlatesOutRef = useRef<{ staticRef: unknown; out: GlPlateData[] }>({
    staticRef: null,
    out: [],
  });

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
      sceneAirports.flatMap((ap) => ap.features.filter((f) => f.kind === "runway"))
    );
    if (!rect) return;
    viewRef.current = fitViewForRect(
      rect,
      window.innerWidth,
      window.innerHeight,
      true
    );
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
    ), zoomFloor());
    const d = panDeltaOrbit(card / 2, 0, v, DEFAULT_ORBIT);
    v.cx -= d.dx;
    v.cy -= d.dy;
    if (VIEW_FORCE ?? DEMO_VIEW) Object.assign(viewRef.current, VIEW_FORCE ?? DEMO_VIEW);
    fittedForRef.current = scene;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, geoMap, sceneAirports]);

  // Al cambiar de escena: limpiar seleccion. Tracks y playback del
  // aeropuerto anterior se guardan; al volver se restauran.
  useEffect(() => {
    const prev = sceneMotionIcaoRef.current;
    if (prev !== scene) {
      stashAirportMotion(motionCacheRef.current, prev, tracksRef.current, playbackRef.current!);
      const restored = restoreAirportMotion(motionCacheRef.current, scene);
      tracksRef.current = restored.tracks;
      playbackRef.current = restored.playback;
      sceneMotionIcaoRef.current = scene;
    }
    setSelectedHex(null);
    setFollow(false);
    setTaxiRoute(null);
    setFocus(scene);
    liveStaleRef.current = liveMapRef.current[scene]?.feeds?.adsb?.ok === false;
    frozenAircraftRef.current = null;
    prevGroundPosRef.current.clear();
    fpsWindowRef.current = [];
    fpsCountRef.current = 0;
    frameMsSumRef.current = 0;
    fpsIgnoreUntilRef.current = performance.now() + 2500;
    tvRef.current = { hex: null, since: 0, checked: 0, from: null };
  }, [scene]);

  // Coleccion de liveries (Fase 4): cada 1,5 s se revisa que aviones estan
  // realmente dentro del viewport a zoom suficiente (regla en
  // collection.ts: escala efectiva minima + margen) y se marca su livery.
  // No alcanza con que el avion este en el feed ADS-B fuera de pantalla.
  useEffect(() => {
    // Los aviones de la demo son inventados: no cuentan.
    if (tvMode || DEMO) return;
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
        const id = collectionId(liv, a.type);
        const last = seenCountedRef.current.get(id) ?? 0;
        if (state[id] && nowMs - last < 10 * 60 * 1000) return;
        seenCountedRef.current.set(id, nowMs);
        state = markSeen(state, id, a.reg, new Date().toISOString()).state;
        changed = true;
      };
      // La posicion en pantalla sale de las anclas proyectadas por el
      // renderer 3D; la regla (isSeenCandidate) es la de la Fase 4.
      for (const [hex, [sx, sy]] of glBridgeRef.current?.anchors ?? []) {
        const t = tracksRef.current.get(hex);
        if (t) consider(t.data, sx, sy);
      }
      if (changed) {
        setCollection(state);
        saveCollection(state, undefined, COLLECTION_V2_KEY);
      }
    }, 1500);
    return () => clearInterval(id);
  }, [tvMode]);

  // Poll de datos en vivo del aeropuerto activo. Al volver a uno ya
  // visto, si el snapshot cacheado sigue dentro del intervalo de poll
  // no se pide de nuevo: tracks y playback ya se restauraron.
  useEffect(() => {
    let alive = true;
    const load = async () => {
      const origin = frameCfg ?? focusCfg;
      if (!origin) return;
      const icao = scene;
      const cached = liveMapRef.current[icao];
      const pollSec = cached?.feeds?.adsb?.pollSec ?? 10;
      const skipFetch = !DEMO && snapshotStillFresh(cached?.feeds?.adsb?.at, Date.now(), pollSec)
        && tracksRef.current.size > 0;
      if (skipFetch) {
        liveFailRef.current = 0;
        setLiveError(false);
        liveStaleRef.current = false;
        frozenAircraftRef.current = null;
        return;
      }
      let value: LiveData;
      try {
        value = DEMO && icao === "KIAD"
          ? await demoLive()
          : await (fetch(`/api/live/${icao}?focus=1`).then((r) => (r.ok ? r.json() : Promise.reject(new Error("live")))) as Promise<LiveData>);
      } catch {
        liveFailRef.current += 1;
        if (alive && liveFailRef.current > 1) {
          setLiveError(true);
          liveStaleRef.current = true;
        }
        return;
      }
      if (!alive) return;
      if (value.feeds?.adsb && value.feeds.adsb.ok === false) {
        liveFailRef.current += 1;
        if (liveFailRef.current > 1) {
          setLiveError(true);
          liveStaleRef.current = true;
        }
      } else {
        liveFailRef.current = 0;
        setLiveError(false);
        liveStaleRef.current = false;
        frozenAircraftRef.current = null;
      }
      const liveAc = value.aircraft.filter((a) => {
        const cat = a.category?.trim().toUpperCase() ?? "";
        if (cat.startsWith("C") || cat.startsWith("B")) return false;
        const typ = a.type?.trim().toUpperCase() ?? "";
        if (typ === "GND" || typ === "TWR" || typ === "SERV" || typ === "VEH") return false;
        return true;
      });
      const aircraft = [...liveAc, ...rememberedAircraft({ ...value, aircraft: liveAc })];
      const newMap: Record<string, LiveData> = { ...liveMapRef.current, [icao]: { ...value, aircraft } };
      const prevLive = liveMapRef.current[icao];
      liveMapRef.current = newMap;
      const nextAt = value.feeds?.adsb?.at ?? null;
      const sameAdsb = prevLive?.feeds?.adsb?.at != null && prevLive.feeds.adsb.at === nextAt;
      const sameAtis = (prevLive?.atis?.time ?? null) === (value.atis?.time ?? null);
      if (!sameAdsb || !sameAtis) setLiveMap(newMap);
      // Fase 29: el server renueva el ADS-B cada 5-30 s y solo del
      // aeropuerto elegido. Si el dato no es nuevo, no se empuja nada
      // (antes se repetia el fix viejo con hora nueva y el avion
      // quedaba quieto y despues saltaba). El fix se fecha con la
      // edad del dato, no con la hora de llegada.
      const feed = value.feeds?.adsb;
      const at = feed?.at ?? null;
      const fresh = DEMO || at == null || adsbAtRef.current.get(icao) !== at;
      if (at != null) adsbAtRef.current.set(icao, at);
      if (!fresh) return;
      const feedAgeMs = feed?.ageMs ?? 0;
      const merged = aircraft.map((a) => ({ ...a, srcIcao: icao }));
      const nowBase = performance.now();
      const map = tracksRef.current;
      const seen = new Set<string>();
      const pb = playbackRef.current!;
      for (const a of merged) {
        seen.add(a.hex);
        const pos = projectLatLon(a.lat, a.lon, origin.lat, origin.lon);
        // Fase 13: el fix alimenta el modelo predictivo (motion.ts);
        // la posicion renderizada sale de muestrear ese estado, no
        // de interpolar entre los dos ultimos fixes.
        const seenMs = Math.max(0, (a.seenSec ?? 0) * 1000);
        const now = nowBase - Math.max(feedAgeMs, seenMs);
        const fix = {
          x: pos[0], y: pos[1],
          altFt: a.altFt, ground: a.ground,
          gsKt: a.speedKt, trackDeg: a.track, vrFpm: a.vertRate,
        };
        const t = map.get(a.hex);
        // Fase 40: puerta de cordura (fixGate.ts) ANTES de los dos
        // consumidores: un spike solitario de posicion en tierra no
        // entra ni al modelo ni al buffer (los dos modos heredaban
        // el mismo fix malo). El dato del track (ficha, etiquetas)
        // se actualiza igual; lo que se retiene es solo la posicion.
        const gate = t ? t.gate : createFixGateState();
        if (!gateFix(gate, fix, now)) {
          if (t) t.data = a;
          continue;
        }
        // Fase 15: el mismo fix alimenta el buffer rodante del modo
        // con retraso (siempre, en los dos modos), con la hora de
        // recepcion de este snapshot como su timestamp.
        pb.push(a.hex, fix, now);
        if (t) {
          motionOnFix(t.motion, fix, now);
          t.data = a;
        } else {
          const motion = createMotionState();
          motionOnFix(motion, fix, now);
          map.set(a.hex, {
            motion,
            render: createMotionSample(),
            departure: createDepartureState(),
            gate,
            data: a,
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
        const renderMs = pb.renderTimeMs(performance.now());
        for (const hex of [...map.keys()]) {
          if (!seen.has(hex) && !pb.delayedAlive(hex, renderMs)) map.delete(hex);
        }
      } else {
        for (const hex of [...map.keys()]) if (!seen.has(hex)) map.delete(hex);
      }
    };
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pollMs = 5000;
    const schedule = () => {
      if (!alive || document.hidden) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(tick, pollMs);
    };
    const tick = async () => {
      if (!alive || document.hidden) return;
      await load();
      // Align client poll interval with the server's ADS-B pollSec so we don't
      // over-poll when the server only refreshes every 10-30 s.
      const focusLive = liveMapRef.current[scene];
      const serverPollSec = focusLive?.feeds?.adsb?.pollSec;
      pollMs = DEMO
        ? 5000
        : Math.max(5000, (serverPollSec && serverPollSec > 0 ? serverPollSec : 5) * 1000);
      schedule();
    };
    const onVis = () => {
      if (document.hidden) {
        if (timer) { clearTimeout(timer); timer = null; }
      } else {
        tick();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    tick();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVis);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, frameCfg?.icao, airports.length, loadNonce]);

  // Fase 38: poll de clima del cliente, 60 s por aeropuerto de la
  // escena. El server cachea AWC con sus cadencias (TAF 10 min,
  // SIGMET 5 min, PIREP 5 min, vientos 1 h): este poll solo lee la
  // cache del server, nunca pega a AWC. Fallo = se conserva el dato
  // anterior y el resto de la app no se entera.
  useEffect(() => {
    if (DEMO) return;
    let alive = true;
    const load = async () => {
      const icao = scene;
      const fetchedAt = wxFetchedAtRef.current.get(icao);
      if (fetchedAt && Date.now() - fetchedAt < 60_000) return;
      try {
        const r = await fetch(`/api/weather/${icao}`);
        if (!r.ok || !alive) return;
        const data = (await r.json()) as WxData;
        wxFetchedAtRef.current.set(icao, Date.now());
        setWxMap((prev) => ({ ...prev, [icao]: data }));
      } catch {
        // se conserva el dato anterior
      }
    };
    load();
    const id = setInterval(load, 60000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [scene]);

  // Fase 38: persistencia de los toggles de capa de clima.
  useEffect(() => {
    saveWxLayers(wxLayers);
  }, [wxLayers]);

  // Fase 43: persistencia del toggle de radar.
  useEffect(() => {
    saveRadarLayer(radarOn);
  }, [radarOn]);

  // Fase 43: radar NEXRAD. Con la capa encendida y una escena con
  // cobertura (EEUU o Regional) se lee /api/radar/<escena> al
  // montar y cada 5 min (la cadencia del mosaico y del TTL del
  // proxy): el cliente nunca le pega a IEM directo. La imagen se
  // decodifica una vez y viaja al renderer por el bridge con su
  // rectangulo ya proyectado desde la caja que devolvio el server
  // (X-Radar-Bbox), asi la alineacion no depende del marco local.
  // Un fallo deja la imagen anterior (o ninguna): la escena sigue.
  useEffect(() => {
    const cachedRadar = radarCacheRef.current.get(scene);
    if (cachedRadar && Date.now() - cachedRadar.at < RADAR_REFRESH_MS) {
      radarRef.current = cachedRadar;
      setRadarAt(cachedRadar.at);
    } else {
      radarRef.current = cachedRadar ?? null;
      setRadarAt(cachedRadar?.at ?? null);
    }
    if (!radarOn || !radarAppliesToScene(scene) || !frameCfg) return;
    const origin = { lat: frameCfg.lat, lon: frameCfg.lon };
    let alive = true;
    const load = async () => {
      const hit = radarCacheRef.current.get(scene);
      if (hit && Date.now() - hit.at < RADAR_REFRESH_MS) {
        radarRef.current = hit;
        setRadarAt(hit.at);
        return;
      }
      try {
        const res = await fetch(`/api/radar/${scene}`);
        if (!res.ok || !alive) return;
        const bbox = parseRadarBbox(res.headers.get("x-radar-bbox"));
        const at = Date.parse(res.headers.get("x-radar-time") ?? "");
        const blob = await res.blob();
        if (!alive || !bbox || !Number.isFinite(at)) return;
        const url = URL.createObjectURL(blob);
        const img = new Image();
        img.onload = () => {
          if (!alive) {
            URL.revokeObjectURL(url);
            return;
          }
          if (radarUrlRef.current) URL.revokeObjectURL(radarUrlRef.current);
          radarUrlRef.current = url;
          const data = { image: img, at, rect: radarRect(bbox, origin.lat, origin.lon) };
          radarRef.current = data;
          radarCacheRef.current.set(scene, data);
          setRadarAt(at);
        };
        img.onerror = () => URL.revokeObjectURL(url);
        img.src = url;
      } catch {
        // sin radar esta vuelta: la escena sigue como esta
      }
    };
    void load();
    const id = setInterval(() => void load(), RADAR_REFRESH_MS);
    return () => {
      alive = false;
      clearInterval(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [radarOn, scene, frameCfg]);

  // Fase 17: salud del servidor cada 10 s — solo cuando el overlay de
  // rendimiento esta activo (?perf=1), para no generar trafico innecesario.
  useEffect(() => {
    if (!perfOverlay) {
      setServerHealth(null);
      return;
    }
    let alive = true;
    const load = async () => {
      if (document.hidden) return;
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
  }, [perfOverlay]);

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
  // Anchored to rendered position + heading, and throttled so normal progress
  // trims locally without over-polling /api/taxi-route.
  const selectedCtxIcao = selected ? ctxIcaoFor(selected) : null;
  const departingKey = (selectedCtxIcao ? liveMap[selectedCtxIcao]?.atis?.departing.join(",") : "") ?? "";
  const lastRouteFetchRef = useRef<{ hex: string; to: string; depKey: string; atMs: number } | null>(null);
  useEffect(() => {
    if (!selected || !selected.ground || !selectedCtxIcao) {
      setTaxiRoute(null);
      lastRouteFetchRef.current = null;
      return;
    }
    const ap = sceneAirportsRef.current.find((x) => x.icao === selectedCtxIcao);
    const origin = frameCfg ?? focusCfg;
    const to = selected.stand ? "dep" : "auto";
    const track = tracksRef.current.get(selected.hex);
    const hasRendered = track != null && track.render.valid;
    const rx = hasRendered ? track.render.x : null;
    const ry = hasRendered ? track.render.y : null;

    // Throttle refetches for the same aircraft/intent: only re-query if it
    // deviated > 45 m from the current route polyline AND >= 15 s elapsed.
    const prev = lastRouteFetchRef.current;
    const nowMs = Date.now();
    if (
      prev &&
      prev.hex === selected.hex &&
      prev.to === to &&
      prev.depKey === departingKey &&
      routeRef.current &&
      routeRef.current.points.length >= 2 &&
      rx != null &&
      ry != null
    ) {
      let minD2 = Infinity;
      const pts = routeRef.current.points;
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, ay] = pts[i];
        const [bx, by] = pts[i + 1];
        const dx = bx - ax;
        const dy = by - ay;
        const len2 = dx * dx + dy * dy;
        const u = len2 > 1e-6 ? Math.max(0, Math.min(1, ((rx - ax) * dx + (ry - ay) * dy) / len2)) : 0;
        const d2 = (rx - (ax + u * dx)) ** 2 + (ry - (ay + u * dy)) ** 2;
        if (d2 < minD2) minD2 = d2;
      }
      if (minD2 <= 45 * 45 || nowMs - prev.atMs < 15_000) return;
    }

    let fromLat = selected.lat;
    let fromLon = selected.lon;
    if (rx != null && ry != null && origin) {
      const ll = unprojectLatLon(rx, ry, origin.lat, origin.lon);
      fromLat = ll.lat;
      fromLon = ll.lon;
    }
    const heading = hasRendered && track.render.headingDeg != null
      ? track.render.headingDeg
      : selected.track;
    const headingQ = heading != null && Number.isFinite(heading) ? `&heading=${Math.round(heading)}` : "";
    lastRouteFetchRef.current = { hex: selected.hex, to, depKey: departingKey, atMs: nowMs };

    let alive = true;
    fetch(`/api/taxi-route/${selectedCtxIcao}?fromLat=${fromLat}&fromLon=${fromLon}&to=${to}${headingQ}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: TaxiRouteData | null) => {
        if (!alive) return;
        if (!d) { setTaxiRoute(null); return; }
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

  // Camara que se mueve sola: modo TV y seguir. Only schedules rAF when active.
  useEffect(() => {
    if (!tvMode && !follow) return;
    let raf = 0;
    const step = () => {
      raf = requestAnimationFrame(step);
      const now = performance.now();
      if (tvMode) {
        stepTvRef.current(now);
        return;
      }
      const t = followRef.current && selectedRef.current ? tracksRef.current.get(selectedRef.current) : null;
      if (!t) return;
      const view = viewRef.current;
      const smp = sampleTrack(t, now);
      view.cx = smp.x;
      view.cy = smp.y;
      if (window.innerWidth <= MOBILE_BREAKPOINT_PX) {
        // En el celular la hoja tapa la mitad de abajo.
        const d = panDeltaOrbit(0, -0.26 * window.innerHeight, view, DEFAULT_ORBIT);
        view.cx -= d.dx;
        view.cy -= d.dy;
      } else if (!tvMode) {
        // En escritorio la tarjeta ocupa la izquierda: el avion queda a la derecha.
        const d = panDeltaOrbit(142, 0, view, DEFAULT_ORBIT);
        view.cx -= d.dx;
        view.cy -= d.dy;
      }
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tvMode, follow]);

  // Interaccion: gestos (Fase 7). Una sola capa de eventos Pointer
  // sobre el mapa (el canvas GL es pointer-events: none):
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
      if (followRef.current) setFollow(false);
    };
    const applyView = (nv: { cx: number; cy: number; scale: number }) => {
      const v = viewRef.current;
      v.cx = nv.cx;
      v.cy = nv.cy;
      v.scale = nv.scale;
    };
    const onDown = (e: PointerEvent) => {
      tracker.down(e.pointerId, e.clientX, e.clientY, performance.now());
      if (tracker.activeCount === 1) {
        panPendingRef.current = { dx: 0, dy: 0, moved: false };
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
        const p = panPendingRef.current;
        p.dx += g.dx;
        p.dy += g.dy;
        if (!p.moved && Math.abs(p.dx) + Math.abs(p.dy) > 3) p.moved = true;
        if (p.moved) {
          const d = panDeltaOrbit(p.dx, p.dy, v, DEFAULT_ORBIT);
          v.cx -= d.dx;
          v.cy -= d.dy;
          p.dx = 0;
          p.dy = 0;
          markInteracted();
        }
      } else {
        panPendingRef.current.moved = true;
        // El cambio de distancia zoomea anclado en el punto medio; su
        // movimiento panea.
        const factor = g.prevDist > 0 ? g.nextDist / g.prevDist : 1;
        const zoomed = zoomAtPointOrbit(v, DEFAULT_ORBIT, g.prevMid.x, g.prevMid.y, factor, window.innerWidth, window.innerHeight, zoomFloor());
        const d = panDeltaOrbit(g.nextMid.x - g.prevMid.x, g.nextMid.y - g.prevMid.y, zoomed, DEFAULT_ORBIT);
        applyView({ cx: zoomed.cx - d.dx, cy: zoomed.cy - d.dy, scale: zoomed.scale });
        markInteracted();
      }
    };
    const onCancel = (e: PointerEvent) => {
      tracker.cancel(e.pointerId);
      if (tracker.activeCount === 0) canvas.classList.remove("dragging");
    };
    const onUp = (e: PointerEvent) => {
      const tap = tracker.up(e.pointerId, performance.now());
      if (tracker.activeCount === 0) canvas.classList.remove("dragging");
      if (!tap) return;
      // El boton derecho no selecciona.
      if (e.button === 2) return;
      if (tap.doubleTap) {
        applyView(
          zoomAtPointOrbit(viewRef.current, DEFAULT_ORBIT, tap.x, tap.y, DOUBLE_TAP_ZOOM_FACTOR, window.innerWidth, window.innerHeight, zoomFloor())
        );
        return;
      }
      const v = viewRef.current;
      const W = window.innerWidth, H = window.innerHeight;
      // Hit test: primero el raycast contra los modelos 3D (renderer.pick);
      // si no acierta, el avion mas cercano a 26 px de su ancla dibujada.
      let best: string | null = null;
      let bestDist = viewRef.current.scale < 0.28 ? 40 : 26;
      if (glActiveRef.current && glBridgeRef.current?.pick) {
        try {
          best = glBridgeRef.current.pick(tap.x, tap.y);
        } catch {
          best = null;
        }
      }
      if (!best) {
        for (const [hex, [sx, sy]] of glBridgeRef.current?.anchors ?? []) {
          const dist = Math.hypot(sx - tap.x, sy - tap.y);
          if (dist < bestDist) { bestDist = dist; best = hex; }
        }
      }
      setSelectedHex(best);
      if (!best) setFollow(false);
      else {
        const t = tracksRef.current.get(best);
        const s = t && sampleTrack(t, performance.now());
        setFollow(!!s && s.valid && onMap(s.x, s.y));
        if (hintOn) {
          setHintOn(false);
          try { localStorage.setItem("aeropuertitos-hint", "1"); } catch { /* ignore */ }
        }
      }
      // Fase 38: con avion acertado se cierra la lectura de clima;
      // sin avion, el tap prueba contra los poligonos SIGMET y las
      // marcas PIREP (pickWeather del bridge) y un tap en vacio la
      // cierra.
      if (best) {
        setWxSel(null);
      } else {
        let wxId: string | null = null;
        try {
          wxId = glBridgeRef.current?.pickWeather?.(tap.x, tap.y) ?? null;
        } catch {
          wxId = null;
        }
        if (wxId?.startsWith("sig:")) {
          const s = wxMergedRef.current.sigmets.get(wxId.slice(4));
          setWxSel(s ? { kind: "sigmet", data: s } : null);
        } else if (wxId) {
          const p = wxMergedRef.current.pireps.get(wxId);
          setWxSel(p ? { kind: "pirep", data: p } : null);
        } else {
          setWxSel(null);
        }
      }
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      const W = window.innerWidth, H = window.innerHeight;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      applyView(zoomAtPointOrbit(v, DEFAULT_ORBIT, e.clientX, e.clientY, factor, W, H, zoomFloor()));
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

  // Teclado: Esc sale de la TV o suelta el avion; M pliega la tarjeta.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName ?? "";
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.key === "Escape") {
        if (tvMode) setTvMode(false);
        else if (wxSel) setWxSel(null);
        else {
          setSelectedHex(null);
          setFollow(false);
        }
      } else if (e.key === "m" || e.key === "M") {
        setMenuHidden((h) => toggleMenuHidden(h));
      } else if (e.key === "ArrowLeft" || e.key === "ArrowRight" || e.key === "ArrowUp" || e.key === "ArrowDown") {
        const step = 48;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        const d = panDeltaOrbit(dx, dy, viewRef.current, DEFAULT_ORBIT);
        viewRef.current.cx -= d.dx;
        viewRef.current.cy -= d.dy;
      } else if (e.key === "+" || e.key === "=") {
        zoomStep(1.35);
      } else if (e.key === "-" || e.key === "_") {
        zoomStep(1 / 1.35);
      } else if (e.key === "[" || e.key === "]") {
        const list = [...tracksRef.current.keys()].sort();
        if (!list.length) return;
        const i = selectedHex ? list.indexOf(selectedHex) : -1;
        const next = e.key === "]"
          ? list[(i + 1) % list.length]
          : list[(i <= 0 ? list.length : i) - 1];
        const t = tracksRef.current.get(next);
        const s = t && sampleTrack(t, performance.now());
        setSelectedHex(next);
        setFollow(!!s && s.valid && onMap(s.x, s.y));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tvMode, wxSel, selectedHex]);

  const sceneAircraft = useMemo(
    () => sceneIcaos.flatMap((icao) => liveMap[icao]?.aircraft ?? [])
      .filter((a, i, all) => all.findIndex((b) => b.hex === a.hex) === i),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [liveMap, scene]
  );

  const onSceneChange = (v: string) => {
    const next = resolveSceneIcao(v);
    setScene(next);
    setFocus(next);
    setWxSel(null);
  };

  // Fase 7: botones flotantes + / - (visibles en pantallas tactiles,
  // ver CSS): zoom de un paso anclado en el centro de la pantalla, la
  // misma cuenta que el doble tap pero sin depender del gesto.
  const zoomStep = (factor: number) => {
    const W = window.innerWidth, H = window.innerHeight;
    const nv = zoomAtPointOrbit(viewRef.current, DEFAULT_ORBIT, W / 2, H / 2, factor, W, H, zoomFloor());
    const v = viewRef.current;
    v.cx = nv.cx;
    v.cy = nv.cy;
    v.scale = nv.scale;
  };

  return (
    <>
      <canvas ref={canvasRef} className="map" tabIndex={0} aria-label={translate(lang, "map.aria")} />
      {glBridgeRef.current && (
        <GlView bridge={glBridgeRef.current} onStatus={setGlStatus} onUnmount={onGlUnmount} />
      )}
      {glStatus === "ready" && glBridgeRef.current && (
        <LabelOverlay bridge={glBridgeRef.current} byHex={glPoolRef.current.byHex} stale={liveError} />
      )}
      {glStatus === "failed" && (
        <div className="gl-failed" role="alert">
          <b>{translate(lang, "gl.failedTitle")}</b>
          <p>{translate(lang, "gl.failedBody")}</p>
          <button onClick={() => location.reload()}>{translate(lang, "gl.reload")}</button>
        </div>
      )}
      {tvMode && (
        <div className="tv-exit" onClick={() => setTvMode(false)}>
          <span>{tvLabel ? translate(lang, "tv.now", { id: tvLabel }) : translate(lang, "tv.exit")}</span>
        </div>
      )}
      {!tvMode && (airportsError || geoError === scene || liveError) && (
        <div className="map-banner" role="alert">
          <p>{airportsError ? translate(lang, "load.airports") : geoError === scene ? translate(lang, "load.geometry") : translate(lang, "load.live")}</p>
          <button onClick={() => { setLoadNonce((n) => n + 1); setGeoError(null); setLiveError(false); liveFailRef.current = 0; }}>{translate(lang, "load.retry")}</button>
        </div>
      )}
      {!tvMode && !liveError && focusLive?.feeds?.adsb?.ageSec != null && (focusLive.feeds.adsb.ageSec ?? 0) > (focusLive.feeds.adsb.pollSec ?? 10) * 2 && (
        <div className="map-banner map-banner-stale" role="status">
          {translate(lang, "load.stale", { n: focusLive.feeds.adsb.ageSec })}
        </div>
      )}
      {!tvMode && hintOn && (
        <div className="map-banner map-banner-hint" role="status">{translate(lang, "home.hint")}</div>
      )}
      <div className="sr-only" aria-live="polite">{selInfo ? selInfo.title : ""}</div>
      {!tvMode && glBridgeRef.current && (
        <Panel
          bridge={glBridgeRef.current}
          airports={airports.length ? airports : PLACEHOLDER_AIRPORTS.map((a) => ({ ...a, name: a.iata, lat: 0, lon: 0, adsbRadiusNm: 25, timezone: "UTC" }))}
          scene={scene} onScene={onSceneChange}
          focus={scene}
          live={focusLive} localTime={focusCfg ? localTime(focusCfg) : null}
          osmTimestamp={geoMap[scene]?.osmTimestamp ?? null}
          wx={focusWx} wxLayers={wxLayers} onWxLayers={setWxLayers}
          radarOn={radarOn} onRadar={setRadarOn} radarAt={radarAt}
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
            if (hintOn) {
              setHintOn(false);
              try { localStorage.setItem("aeropuertitos-hint", "1"); } catch { /* ignore */ }
            }
          }}
          onClear={() => { setSelectedHex(null); setFollow(false); }}
          onTv={() => {
            setSelectedHex(null);
            setFollow(false);
            tvRef.current = { hex: null, since: 0, checked: 0, from: null };
        setTvLabel(null);
            setTvMode(true);
          }}
          fmtAge={fmtAge}
          routeOn={routeOn} onRouteOn={setRouteOn}
        />
      )}
      {wxSel && (
        <div className="wx-card" role="dialog" aria-modal="true">
          <button
            className="wx-card-close"
            onClick={() => setWxSel(null)}
            aria-label={translate(lang, "wx.sel.close")}
          >
            ×
          </button>
          {wxSel.kind === "sigmet"
            ? (() => {
                const s = wxSel.data as WxSigmet;
                const hazKey = `wx.haz.${s.hazard}`;
                const hazName =
                  translate(lang, hazKey) !== hazKey ? translate(lang, hazKey) : s.label;
                const band = formatWxBand(s.baseFt, s.topFt);
                return (
                  <>
                    <div className="wx-card-title">{hazName}</div>
                    <div className="wx-card-sub">
                      {translate(lang, `wx.kind.${s.kind}`)} · {translate(lang, `wx.src.${s.source}`)}
                    </div>
                    {band && (
                      <div className="wx-card-row">
                        <span>{translate(lang, "wx.sel.altitude")}</span>
                        <b>{band}</b>
                      </div>
                    )}
                    <div className="wx-card-row">
                      <span>{translate(lang, "wx.sel.validity")}</span>
                      <b>
                        {fmtWxTime(s.from)} – {fmtWxTime(s.to)}
                      </b>
                    </div>
                    {s.raw && <div className="wx-card-rawtext">{s.raw}</div>}
                  </>
                );
              })()
            : (() => {
                const p = wxSel.data as WxPirep;
                const alt = formatWxAltitude(p.fltLvlFt);
                const turb = [p.tbInt, p.tbType].filter(Boolean).join(" ");
                const icg = [p.icgInt, p.icgType].filter(Boolean).join(" ");
                return (
                  <>
                    <div className="wx-card-title">{translate(lang, "wx.pirepTitle")}</div>
                    <div className="wx-card-sub">{fmtWxTime(p.at)}</div>
                    {p.acType && (
                      <div className="wx-card-row">
                        <span>{translate(lang, "wx.sel.aircraft")}</span>
                        <b>{p.acType}</b>
                      </div>
                    )}
                    {alt && (
                      <div className="wx-card-row">
                        <span>{translate(lang, "wx.sel.altitude")}</span>
                        <b>{alt}</b>
                      </div>
                    )}
                    {turb && (
                      <div className="wx-card-row">
                        <span>{translate(lang, "wx.sel.turb")}</span>
                        <b>{turb}</b>
                      </div>
                    )}
                    {icg && (
                      <div className="wx-card-row">
                        <span>{translate(lang, "wx.sel.icing")}</span>
                        <b>{icg}</b>
                      </div>
                    )}
                    {p.tempC != null && (
                      <div className="wx-card-row">
                        <span>{translate(lang, "wx.sel.temp")}</span>
                        <b>{p.tempC}°C</b>
                      </div>
                    )}
                    {p.windDir != null && p.windKt != null && (
                      <div className="wx-card-row">
                        <span>{translate(lang, "wx.sel.wind")}</span>
                        <b>
                          {String(p.windDir).padStart(3, "0")}° / {p.windKt} kt
                        </b>
                      </div>
                    )}
                  </>
                );
              })()}
        </div>
      )}
      {perfOverlay && perfStats && (
        <div className="perf-overlay" aria-hidden="true">
          {perfStats.fps} fps · {perfStats.frameMs.toFixed(1)} ms · {translate(lang, `tier.${perfStats.tier}`)}
          {perfStats.reliefLevel > 0 ? ` · ${translate(lang, "perf.relief")} ${perfStats.reliefLevel}` : ""} · DPR {perfStats.dpr.toFixed(2)}
          {perfStats.drawCalls !== null ? ` · ${perfStats.drawCalls} calls · ${(perfStats.triangles ?? 0).toLocaleString(intlLocale(lang))} tris · ${perfStats.textures} tex · ${perfStats.geometries} geo` : " · 2D"}
          {perfStats.lightPointsDrawn !== null ? ` · ${translate(lang, "perf.lights")} ${perfStats.lightPointsDrawn.toLocaleString(intlLocale(lang))}` : ""}
          {perfStats.aircraftUpdated !== null ? ` · ${translate(lang, "perf.aircraft")} ${perfStats.aircraftUpdated}/${perfStats.aircraftTotal}` : ""}
          {formatServerHealth(serverHealth) ? ` · ${translate(lang, "perf.server")} ${formatServerHealth(serverHealth)}` : ""}
        </div>
      )}
      {!tvMode && (
        <div className="zoom-btns" role="group" aria-label={translate(lang, "zoom.group")}>
          <button onClick={() => zoomStep(1.35)} aria-label={translate(lang, "zoom.in")}>+</button>
          <button onClick={() => zoomStep(1 / 1.35)} aria-label={translate(lang, "zoom.out")}>−</button>
        </div>
      )}
    </>
  );
}
