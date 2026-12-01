import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AirportConfig, GeoFeature, Geometry, LiveAircraft, LiveData, NasrData, StandInfo, TaxiRouteData } from "./types";
import { airlineForCallsign } from "./airlines";
import { buildAirfieldLights, lightDotOpacity, type AirfieldLight } from "./airfieldLights";
import { parkedAnchorTransform } from "./parkedAnchor";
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
import { texturePlan, type GroundExtent } from "./gl/groundTexture";
import { resolveRenderer, shouldMountGl } from "./rendererSelect";
import {
  TIER_LABEL,
  TIER_PARAMS,
  aircraftSizeFactor,
  fpsGateAllows,
  loadAircraftSize,
  loadMotor,
  loadQualitySetting,
  nextAutoTier,
  resolveTier,
  saveAircraftSize,
  saveMotor,
  saveQualitySetting,
  type AircraftSizeSetting,
  type MotorSetting,
  type QualitySetting,
  type QualityTier,
  type TierParams,
} from "./quality";
import { createLoungeFleet, type LoungeFleet } from "./lounges";
import { selectServiceRoads } from "./servicePlan";
import {
  loadMenuHiddenSaved,
  resolveInitialMenuHidden,
  saveMenuHidden,
  toggleMenuHidden,
} from "./prefs";
import {
  DOUBLE_TAP_ZOOM_FACTOR,
  GestureTracker,
  pinchView,
  twistDeltaDeg,
  zoomAtPoint,
} from "./gestures";
import {
  DEFAULT_ORBIT,
  ORBIT_TILT_STEP,
  applyAzimuthDelta,
  applyTiltDelta,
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

// Umbrales de zoom para detalle y etiquetas: la vista amplia queda limpia
// y el detalle aparece al acercar. Fases 3-4: TODOS los umbrales se
// comparan contra la escala EFECTIVA (effScale = scale * factor de
// inclinacion), no contra la escala cruda. Con la vista inclinada la
// escala cruda de encuadre vale ~1,8x mas para el mismo tamanio aparente
// (el eje Y se comprime 0,55), y comparar contra la cruda hacia que las
// etiquetas de stands y las letras de taxiway se prendieran ya en la
// vista inicial ajustada (bug de la Fase 3 corregido en la Fase 4).
// Los anchos de linea en metros si usan la escala cruda (son geometria).
const ZOOM = {
  RUNWAY_MARKINGS: 0.1, // barras de umbral y centerline de pista
  RUNWAY_EDGE_LINES: 0.06,
  RUNWAY_LABELS: 0.05, // designadores de pista
  TAXI_LABELS: 0.3, // letras de taxiway
  TAXI_CENTERLINE: 0.06,
  STAND_DOTS: 0.05,
  STAND_LABELS: 0.28,
  BUILDING_EXTRUDE: 0.05, // por debajo, techos planos (vista regional)
  CARS_MIN: 0.03,
  AIRCRAFT_LABELS: 0.05,
  AIRPORT_NAME_LABELS: 0.07, // por debajo de esto se rotulan IAD / DCA
};

const REGIONAL = "REGIONAL";
const REGIONAL_ICAOS = ["KIAD", "KDCA"];
// Lista de stands vacia y ESTABLE: el bridge GL la usa como "sin datos
// todavia" sin cambiar de identidad entre frames (ver getPlates).
const EMPTY_STANDS: StandInfo[] = [];

// Escala efectiva en pantalla: lo que realmente mide un metro en el eje Y.
function effScaleOf(view: ViewState): number {
  return view.scale * tiltFactor(view.tilt);
}

interface Track {
  prev: [number, number];
  curr: [number, number];
  prevAt: number;
  currAt: number;
  data: SourcedAircraft;
}

// Aeropuerto ya ubicado en el marco de la escena: features con el offset
// aplicado (en vista simple el offset es [0,0] y se reusa el array original).
interface SceneAirport {
  icao: string;
  cfg: AirportConfig | null;
  features: GeoFeature[];
  offset: [number, number];
}

const PALETTES = {
  day: {
    grass: "#c0d0aa", forest: "#8cab6d", water: "#7fb3c8",
    parking: "#c7c7c0", road: "#a3a6ab", roadDash: "rgba(255,255,255,0.55)",
    apron: "#c8c0aa", taxiway: "#babab3", taxiCenter: "#d9ba3c",
    runway: "#565a5f", runwayMark: "#f4f4f0",
    roof: "#f0ead9", wall: "#b3aa97", wallDark: "#9a917c",
    label: "#3d4753", taxiLabel: "#5c5322", tree: "#5d7d43",
    airportName: "rgba(29,39,51,0.35)",
  },
  night: {
    grass: "#2a3d2a", forest: "#1e3020", water: "#274b5c",
    parking: "#454540", road: "#3d4348", roadDash: "rgba(255,255,255,0.16)",
    apron: "#4c4c45", taxiway: "#40464a", taxiCenter: "rgba(217,186,60,0.45)",
    runway: "#33373b", runwayMark: "rgba(255,255,255,0.7)",
    roof: "#6b665b", wall: "#4c483f", wallDark: "#3a372e",
    label: "#cfd6cf", taxiLabel: "#c8a832", tree: "#16241a",
    airportName: "rgba(255,255,255,0.30)",
  },
};
type Palette = (typeof PALETTES)["day"];

// RNG determinista (mulberry32) para arboles y textura: misma semilla por
// poligono en cada carga, sin parpadeo entre frames ni entre visitas.
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash2(x: number, y: number): number {
  let h = Math.round(x) * 374761393 + Math.round(y) * 668265263;
  h = (h ^ (h >>> 13)) * 1274126177;
  return (h ^ (h >>> 16)) >>> 0;
}
function pointInPolygon(x: number, y: number, path: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const [xi, yi] = path[i];
    const [xj, yj] = path[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function polyCentroid(path: [number, number][]): [number, number] {
  let x = 0, y = 0;
  for (const p of path) { x += p[0]; y += p[1]; }
  return [x / path.length, y / path.length];
}

// Textura de pasto: dos tonos con moteado, pre-renderizada una vez por modo.
const grassPatterns: Partial<Record<"day" | "night", HTMLCanvasElement>> = {};
function grassPatternCanvas(night: boolean): HTMLCanvasElement {
  const key = night ? "night" : "day";
  const hit = grassPatterns[key];
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = 128; c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = night ? "#243528" : "#b7c9a8";
  g.fillRect(0, 0, 128, 128);
  const rnd = mulberry32(night ? 777 : 1234);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = rnd() > 0.5
      ? (night ? "rgba(255,255,255,0.03)" : "rgba(70,100,50,0.10)")
      : (night ? "rgba(0,0,0,0.10)" : "rgba(255,255,240,0.08)");
    g.fillRect(rnd() * 128, rnd() * 128, 2, 2);
  }
  grassPatterns[key] = c;
  return c;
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
  return `hace ${Math.round(sec / 60)} min`;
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
function runwayAxis(path: [number, number][]): [[number, number], [number, number]] {
  let a = path[0];
  let b = path[path.length - 1];
  if (a[0] === b[0] && a[1] === b[1] && path.length > 3) {
    let best = 0;
    for (let i = 0; i < path.length; i++) {
      for (let j = i + 1; j < path.length; j++) {
        const d = Math.hypot(path[i][0] - path[j][0], path[i][1] - path[j][1]);
        if (d > best) { best = d; a = path[i]; b = path[j]; }
      }
    }
  }
  return [a, b];
}

type ToScreen = (x: number, y: number) => [number, number];

function tracePath(ctx: CanvasRenderingContext2D, path: [number, number][], toScreen: ToScreen) {
  ctx.beginPath();
  path.forEach(([x, y], i) => {
    const [sx, sy] = toScreen(x, y);
    if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
  });
}

// Marcas de pista (Fase 3): lineas de borde, centerline punteada, barras de
// umbral y designadores rotados en ambos extremos, segun umbrales de zoom.
function drawRunwayDetail(
  ctx: CanvasRenderingContext2D,
  f: GeoFeature,
  toScreen: ToScreen,
  view: ViewState,
  pal: Palette,
  W: number,
  H: number
) {
  if (f.path.length < 2) return;
  const [a, b] = runwayAxis(f.path);
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len < 100) return;
  const ux = dx / len, uy = dy / len;
  const nx = -uy, ny = ux;
  const w = f.width && f.width > 0 ? f.width : 45;
  const s = view.scale;
  const zs = effScaleOf(view); // umbrales contra escala efectiva (Fase 4)

  if (zs >= ZOOM.RUNWAY_EDGE_LINES) {
    ctx.strokeStyle = pal.runwayMark;
    ctx.lineWidth = Math.max(0.8, 0.9 * s);
    for (const side of [-1, 1]) {
      const off = (w / 2 - 2) * side;
      ctx.beginPath();
      const [x1, y1] = toScreen(a[0] + nx * off, a[1] + ny * off);
      const [x2, y2] = toScreen(b[0] + nx * off, b[1] + ny * off);
      ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  if (zs >= ZOOM.RUNWAY_MARKINGS) {
    // Centerline punteada
    ctx.strokeStyle = pal.runwayMark;
    ctx.lineWidth = Math.max(1, 1.6 * s);
    ctx.setLineDash([Math.max(6, 16 * s), Math.max(5, 12 * s)]);
    ctx.beginPath();
    const [cx1, cy1] = toScreen(a[0], a[1]);
    const [cx2, cy2] = toScreen(b[0], b[1]);
    ctx.moveTo(cx1, cy1); ctx.lineTo(cx2, cy2);
    ctx.stroke();
    ctx.setLineDash([]);
    // Barras de umbral en ambos extremos
    const bars = w >= 40 ? 6 : 4;
    ctx.lineWidth = Math.max(1, 1.8 * s);
    ctx.lineCap = "butt";
    for (const end of [0, 1]) {
      const ex = end === 0 ? a[0] : b[0];
      const ey = end === 0 ? a[1] : b[1];
      const dir = end === 0 ? 1 : -1;
      for (let i = 0; i < bars; i++) {
        const off = -w * 0.36 + (i * w * 0.72) / Math.max(1, bars - 1);
        const [x1, y1] = toScreen(ex + ux * dir * 5 + nx * off, ey + uy * dir * 5 + ny * off);
        const [x2, y2] = toScreen(ex + ux * dir * 16 + nx * off, ey + uy * dir * 16 + ny * off);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      }
    }
  }

  if (zs >= ZOOM.RUNWAY_LABELS && f.ref) {
    const parts = f.ref.split("/");
    const fontPx = Math.min(34, Math.max(10, 30 * zs));
    ctx.font = `700 ${fontPx}px system-ui, sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = pal.runwayMark;
    const ends: { p: [number, number]; dir: number; label: string | undefined }[] = [
      { p: a, dir: 1, label: parts[0] },
      { p: b, dir: -1, label: parts[1] || parts[0] },
    ];
    for (const e of ends) {
      if (!e.label) continue;
      const anchor: [number, number] = [e.p[0] + ux * e.dir * 30, e.p[1] + uy * e.dir * 30];
      const [sx, sy] = toScreen(anchor[0], anchor[1]);
      if (sx < -60 || sy < -60 || sx > W + 60 || sy > H + 60) continue;
      const tip: [number, number] = [anchor[0] + ux * e.dir * 10, anchor[1] + uy * e.dir * 10];
      const [tx, ty] = toScreen(tip[0], tip[1]);
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(Math.atan2(ty - sy, tx - sx) + Math.PI / 2);
      ctx.fillText(e.label.trim(), 0, 0);
      ctx.restore();
    }
  }
}

// Fondo completo del frame: textura de pasto. Se usa dentro de la capa de
// suelo y tambien como relleno fresco ANTES de pegar el cache en el loop:
// ningun pixel de un frame anterior sobrevive (fix de smearing, Fase 4).
// Fase 6: el CanvasPattern se cachea por modo (antes se creaba uno nuevo
// en cada frame del camino de pegado).
const bgPatterns: Partial<Record<"day" | "night", CanvasPattern | null>> = {};
function fillBackground(ctx: CanvasRenderingContext2D, W: number, H: number, night: boolean) {
  const key = night ? "night" : "day";
  let pattern = bgPatterns[key];
  if (pattern === undefined) {
    try {
      pattern = ctx.createPattern(grassPatternCanvas(night), "repeat");
    } catch {
      pattern = null;
    }
    bgPatterns[key] = pattern;
  }
  ctx.fillStyle = pattern ?? (night ? "#243528" : "#b7c9a8");
  ctx.fillRect(0, 0, W, H);
}

// Capa de SUELO (Fase 4): todo lo plano: fondo, landuse, agua, rutas, campo
// de vuelo y arboles. Los edificios elevados NO viven mas aca en vista
// inclinada: se dibujan por frame en el pase ordenado con los aviones para
// que los aviones pasen DETRAS de las terminales (oclusores). Solo en
// cenital, o en inclinada a zoom muy amplio (fallback), los edificios
// entran como techos planos (flatBuildings), igual que en la Fase 3.
// Se renderiza a un canvas offscreen y se cachea (ver loop de dibujo).
function drawGroundLayer(
  ctx: CanvasRenderingContext2D,
  airports: SceneAirport[],
  trees: { x: number; y: number; r: number; forest: boolean }[],
  view: ViewState,
  W: number,
  H: number,
  night: boolean,
  flatBuildings: boolean
) {
  const pal = night ? PALETTES.night : PALETTES.day;
  const toScreen: ToScreen = (x, y) => worldToScreen(x, y, view, W, H);
  const s = view.scale;
  const zs = effScaleOf(view);

  fillBackground(ctx, W, H, night);

  const byKind = (kinds: string[]) => {
    const out: GeoFeature[] = [];
    for (const ap of airports) for (const f of ap.features) if (kinds.includes(f.kind)) out.push(f);
    return out;
  };
  const fillPolys = (features: GeoFeature[], fill: string) => {
    ctx.fillStyle = fill;
    for (const f of features) {
      if (!f.polygon) continue;
      tracePath(ctx, f.path, toScreen);
      ctx.closePath();
      ctx.fill();
    }
  };

  // Contexto: pasto, bosque, agua, playas
  fillPolys(byKind(["grass"]), pal.grass);
  fillPolys(byKind(["forest"]), pal.forest);
  fillPolys(byKind(["water"]), pal.water);
  fillPolys(byKind(["parking"]), pal.parking);

  // Arboles procedurales sobre bosque y pasto (solo en esta capa cacheada,
  // nunca en el pase por frame: con el cache roto de la Fase 3 eran parte
  // de las estelas punteadas al mover el mapa)
  if (zs >= 0.02) {
    for (const t of trees) {
      const [sx, sy] = toScreen(t.x, t.y);
      if (sx < -8 || sy < -8 || sx > W + 8 || sy > H + 8) continue;
      ctx.fillStyle = pal.tree;
      ctx.globalAlpha = t.forest ? 0.85 : 0.5;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(0.8, t.r * s), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // Rutas: banda gris y raya central al acercar
  for (const f of byKind(["road"])) {
    const wMeters = f.width && f.width > 0 ? f.width : 10;
    tracePath(ctx, f.path, toScreen);
    ctx.strokeStyle = pal.road;
    ctx.lineWidth = Math.max(1, wMeters * s);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    if (zs >= 0.05) {
      tracePath(ctx, f.path, toScreen);
      ctx.strokeStyle = pal.roadDash;
      ctx.lineWidth = 1;
      ctx.setLineDash([8, 9]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  // Plataformas (poligonos rellenos; lineas como banda)
  fillPolys(byKind(["apron"]), pal.apron);
  for (const f of byKind(["apron"])) {
    if (f.polygon) continue;
    tracePath(ctx, f.path, toScreen);
    ctx.strokeStyle = pal.apron;
    ctx.lineWidth = Math.max(1, (f.width && f.width > 0 ? f.width : 20) * s);
    ctx.lineCap = "round";
    ctx.stroke();
  }

  // Taxiways: banda y centerline amarilla
  for (const f of byKind(["taxiway"])) {
    if (f.polygon) {
      tracePath(ctx, f.path, toScreen);
      ctx.closePath();
      ctx.fillStyle = pal.taxiway;
      ctx.fill();
      continue;
    }
    const wMeters = f.width && f.width > 0 ? f.width : 18;
    tracePath(ctx, f.path, toScreen);
    ctx.strokeStyle = pal.taxiway;
    ctx.lineWidth = Math.max(1, wMeters * s);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    if (zs >= ZOOM.TAXI_CENTERLINE) {
      tracePath(ctx, f.path, toScreen);
      ctx.strokeStyle = pal.taxiCenter;
      ctx.lineWidth = Math.max(0.8, 1.1 * s);
      ctx.stroke();
    }
  }

  // Pistas: banda y detalle
  for (const f of byKind(["runway"])) {
    if (f.polygon) {
      tracePath(ctx, f.path, toScreen);
      ctx.closePath();
      ctx.fillStyle = pal.runway;
      ctx.fill();
    } else {
      const wMeters = f.width && f.width > 0 ? f.width : 45;
      tracePath(ctx, f.path, toScreen);
      ctx.strokeStyle = pal.runway;
      ctx.lineWidth = Math.max(1.5, wMeters * s);
      ctx.lineCap = "butt";
      ctx.stroke();
    }
    drawRunwayDetail(ctx, f, toScreen, view, pal, W, H);
  }

  // Letras de taxiway solo con zoom cercano (escala efectiva)
  if (zs >= ZOOM.TAXI_LABELS) {
    ctx.font = "600 9px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const f of byKind(["taxiway"])) {
      if (!f.ref || f.polygon || f.path.length < 2) continue;
      const mid = f.path[Math.floor(f.path.length / 2)];
      const [sx, sy] = toScreen(mid[0], mid[1]);
      if (sx < -20 || sy < -20 || sx > W + 20 || sy > H + 20) continue;
      ctx.strokeStyle = night ? "rgba(20,26,20,0.8)" : "rgba(240,240,230,0.8)";
      ctx.lineWidth = 2.5;
      ctx.strokeText(f.ref, sx, sy);
      ctx.fillStyle = pal.taxiLabel;
      ctx.fillText(f.ref, sx, sy);
    }
  }

  // Edificios como techos planos: solo cuando flatBuildings (cenital o
  // fallback de zoom amplio). En inclinada normal NO se dibujan aca: van
  // extruidos en el pase ordenado por frame (oclusores, Fase 4).
  if (flatBuildings) {
    for (const ap of airports) {
      for (const f of ap.features) {
        if (f.kind !== "building" && f.kind !== "terminal" && f.kind !== "hangar") continue;
        if (!f.polygon || f.path.length < 3) continue;
        tracePath(ctx, f.path, toScreen);
        ctx.closePath();
        ctx.fillStyle = pal.roof;
        ctx.fill();
        ctx.strokeStyle = night ? "rgba(0,0,0,0.4)" : "rgba(61,71,83,0.35)";
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
    }
  }

  // Rotulos de aeropuerto en vista amplia (regional)
  if (zs < ZOOM.AIRPORT_NAME_LABELS) {
    ctx.font = "700 30px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = pal.airportName;
    for (const ap of airports) {
      if (!ap.cfg) continue;
      const [sx, sy] = toScreen(ap.offset[0], ap.offset[1] - 2600);
      ctx.fillText(ap.cfg.iata, sx, sy);
    }
  }
}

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
  const tvMode = new URLSearchParams(location.search).get("tv") === "1";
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
  const [mode, setMode] = useState<"auto" | "dia" | "noche">("auto");
  const [tilt, setTilt] = useState(true);
  const [tick, setTick] = useState(0);
  const [taxiRoute, setTaxiRoute] = useState<TaxiRouteData | null>(null);
  const [collection, setCollection] = useState<CollectionState>(() => loadCollection());
  const [showCollection, setShowCollection] = useState(false);
  const [onlySpecials, setOnlySpecials] = useState(false);
  // Fase 5 (WebGL): estado del renderer 3D de la vista inclinada.
  const [glStatus, setGlStatus] = useState<"unknown" | "ready" | "failed">("unknown");
  const [glNoteDismissed, setGlNoteDismissed] = useState(false);
  // Fase 6: selectores de rendimiento y menu plegable, persistidos.
  const [qualitySetting, setQualitySetting] = useState<QualitySetting>(() => loadQualitySetting());
  const [autoTier, setAutoTier] = useState<QualityTier>("media");
  const [motor, setMotor] = useState<MotorSetting>(() => loadMotor());
  // Fase 8.3: tamano de dibujo de los aviones (Real/Grande/Extra),
  // persistido; default Grande (1,35x) a pedido del usuario.
  const [aircraftSizeSetting, setAircraftSizeSetting] = useState<AircraftSizeSetting>(() => loadAircraftSize());
  const aircraftSizeFactorRef = useRef(1.35);
  aircraftSizeFactorRef.current = aircraftSizeFactor(aircraftSizeSetting);
  // Fase 7: en movil sin preferencia guardada el menu arranca oculto
  // (el panel fijo se comia la pantalla del celular). La preferencia
  // guardada manda siempre; el default movil no se persiste hasta que
  // el usuario toca el toggle (ver el efecto de guardado).
  const [menuHidden, setMenuHidden] = useState<boolean>(() => {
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
  const selectedRef = useRef<string | null>(null);
  const followRef = useRef(false);
  const tvRef = useRef<{ hex: string | null; since: number }>({ hex: null, since: 0 });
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
  const qualityRef = useRef<TierParams>(TIER_PARAMS.media);
  qualityRef.current = TIER_PARAMS[resolvedTier];
  const autoTierRef = useRef<QualityTier>(autoTier);
  autoTierRef.current = autoTier;
  const qualitySettingRef = useRef<QualitySetting>(qualitySetting);
  qualitySettingRef.current = qualitySetting;
  const goodWindowsRef = useRef(0);
  const fpsCountRef = useRef(0);
  const fpsWindowRef = useRef<number[]>([]);
  const routeOnRef = useRef(true);
  routeOnRef.current = routeOn;
  const frameTickRef = useRef<() => void>(() => {});
  frameTickRef.current = () => {
    fpsCountRef.current++;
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
  useEffect(() => { saveQualitySetting(qualitySetting); }, [qualitySetting]);
  useEffect(() => { saveMotor(motor); }, [motor]);
  useEffect(() => { saveAircraftSize(aircraftSizeSetting); }, [aircraftSizeSetting]);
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
  // (GlView) cuando esta disponible; cenital y TV siguen en el motor
  // 2D. Fase 11: la Regional inclinada tambien es WebGL (dos placas).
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
  const glEnabled = shouldMountGl({ tilt, scene, regionalScene: REGIONAL, tvMode, motor });
  const glActiveRef = useRef(false);
  useEffect(() => {
    glActiveRef.current =
      resolveRenderer({ tilt, scene, regionalScene: REGIONAL, tvMode, motor, glReady: glStatus === "ready" }) === "gl";
  }, [tilt, scene, motor, tvMode, glStatus]);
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
  // cambiar de escena o de vista (inclinada/cenital) vuelve al default
  // (norte arriba, factor 0,55), que es la vista clasica de siempre. El
  // motor 2D ignora la orbita por completo.
  const orbitRef = useRef<OrbitState>({ ...DEFAULT_ORBIT });
  const [orbitUi, setOrbitUi] = useState<OrbitState>({ ...DEFAULT_ORBIT });
  const orbitSyncRef = useRef(0);
  const applyOrbit = useCallback((next: OrbitState, forceSync = false) => {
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
  const glSnapshotRef = useRef<() => GlAircraftState[]>(() => []);
  glSnapshotRef.current = () => {
    const now = performance.now();
    const pool = glPoolRef.current;
    const out = pool.arr;
    out.length = 0;
    const seenHex = new Set<string>();
    for (const t of tracksRef.current.values()) {
      const a = t.data;
      const k = Math.min(1, Math.max(0, (now - t.prevAt) / Math.max(1, t.currAt - t.prevAt)));
      let s = pool.byHex.get(a.hex);
      if (!s) {
        s = {
          hex: a.hex, callsign: null, reg: null, type: null, category: null,
          x: 0, y: 0, headingDeg: null, altFt: null, ground: true,
          vertRate: null, speedKt: null,
        };
        pool.byHex.set(a.hex, s);
      }
      s.callsign = a.callsign;
      s.reg = a.reg;
      s.type = a.type;
      s.category = a.category;
      s.x = t.prev[0] + (t.curr[0] - t.prev[0]) * k;
      s.y = t.prev[1] + (t.curr[1] - t.prev[1]) * k;
      s.headingDeg = a.track;
      s.altFt = a.altFt;
      s.ground = a.ground;
      s.vertRate = a.vertRate;
      s.speedKt = a.speedKt;
      out.push(s);
      seenHex.add(a.hex);
    }
    for (const hex of [...pool.byHex.keys()]) {
      if (!seenHex.has(hex)) pool.byHex.delete(hex);
    }
    return out;
  };
  const glBridgeRef = useRef<GlBridge | null>(null);
  if (!glBridgeRef.current) {
    glBridgeRef.current = {
      anchors: new Map<string, [number, number]>(),
      getView: () => viewRef.current,
      getNight: () => nightRef.current,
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
      // Fase 6: calidad vigente y medidor de FPS para el renderer GL.
      getQuality: () => qualityRef.current,
      getAircraftSizeFactor: () => aircraftSizeFactorRef.current,
      // Fase 9: la orbita vive en App (ref de sesion); el renderer la
      // sanea al leerla, asi que aca alcanza con entregarla tal cual.
      getOrbit: () => orbitRef.current,
      onFrame: () => frameTickRef.current(),
      pick: null,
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
        const filtered = airportsNow.map((ap) => ({
          ...ap,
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
        setFps((prev) => (prev === frames ? prev : frames));
        if (qualitySettingRef.current !== "auto") {
          fpsWindowRef.current = [];
          goodWindowsRef.current = 0;
          return;
        }
        const win = fpsWindowRef.current;
        win.push(frames);
        if (win.length < 4) return;
        const avg = win.reduce((a, b) => a + b, 0) / win.length;
        fpsWindowRef.current = [];
        const step = nextAutoTier(autoTierRef.current, avg, goodWindowsRef.current);
        goodWindowsRef.current = step.goodWindows;
        if (step.tier !== autoTierRef.current) setAutoTier(step.tier);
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
      const a = t.data;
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
    const rect = fitRectForFeatures(sceneAirports.flatMap((ap) => ap.features));
    if (!rect) return;
    viewRef.current = fitViewForRect(
      rect,
      window.innerWidth,
      window.innerHeight,
      tiltRef.current
    );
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
    tvRef.current = { hex: null, since: 0 };
  }, [scene]);

  // Coleccion de liveries (Fase 4): cada 1,5 s se revisa que aviones estan
  // realmente dentro del viewport a zoom suficiente (regla en
  // collection.ts: escala efectiva minima + margen) y se marca su livery.
  // No alcanza con que el avion este en el feed ADS-B fuera de pantalla.
  useEffect(() => {
    if (tvMode) return;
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
        const last = seenCountedRef.current.get(liv.id) ?? 0;
        if (state[liv.id] && nowMs - last < 10 * 60 * 1000) return;
        seenCountedRef.current.set(liv.id, nowMs);
        state = markSeen(state, liv.id, a.reg, new Date().toISOString()).state;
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
          const [gx, gy] = worldToScreen(t.curr[0], t.curr[1], view, W, H);
          const raise = view.tilt ? altitudeRaisePx(a.altFt, a.ground) : 0;
          consider(a, gx, gy - raise);
        }
      }
      if (changed) {
        setCollection(state);
        saveCollection(state);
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
          fetch(`/api/live/${icao}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error("live")))) as Promise<LiveData>
        )
      );
      if (!alive) return;
      const lists: { icao: string; aircraft: LiveAircraft[] }[] = [];
      const newMap: Record<string, LiveData> = { ...liveMapRef.current };
      results.forEach((res, i) => {
        if (res.status === "fulfilled") {
          newMap[sceneIcaos[i]] = res.value;
          lists.push({ icao: sceneIcaos[i], aircraft: res.value.aircraft });
        }
      });
      if (!lists.length) return;
      setLiveMap(newMap);
      const merged = mergeAircraft(lists);
      const now = performance.now();
      const map = tracksRef.current;
      const seen = new Set<string>();
      for (const a of merged) {
        seen.add(a.hex);
        const pos = projectLatLon(a.lat, a.lon, origin.lat, origin.lon);
        const t = map.get(a.hex);
        if (t) {
          t.prev = t.curr;
          t.prevAt = t.currAt;
          t.curr = pos;
          t.currAt = now;
          t.data = a;
        } else {
          map.set(a.hex, { prev: pos, curr: pos, prevAt: now, currAt: now, data: a });
        }
      }
      for (const hex of [...map.keys()]) if (!seen.has(hex)) map.delete(hex);
    };
    load();
    const id = setInterval(load, 5000);
    return () => { alive = false; clearInterval(id); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, frameCfg?.icao, airports.length]);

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
      if (tvMode) {
        const air = [...tracksRef.current.values()].filter((t) => !t.data.ground);
        if (!tvRef.current.hex || now - tvRef.current.since > 45000 || !tracksRef.current.has(tvRef.current.hex)) {
          const pick = air[Math.floor(Math.random() * Math.max(air.length, 1))];
          tvRef.current = { hex: pick?.data.hex ?? null, since: now };
        }
        followHex = tvRef.current.hex;
        if (view.scale < 0.35) view.scale = 0.35;
      } else if (followRef.current) {
        followHex = selectedRef.current;
      }
      if (followHex) {
        const t = tracksRef.current.get(followHex);
        if (t) {
          const k = Math.min(1, Math.max(0, (now - t.prevAt) / Math.max(1, t.currAt - t.prevAt)));
          view.cx = t.prev[0] + (t.curr[0] - t.prev[0]) * k;
          view.cy = t.prev[1] + (t.curr[1] - t.prev[1]) * k;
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
      frameTickRef.current();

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
            if (sx < -10 || sy < -10 || sx > W + 10 || sy > H + 10) continue;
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
          if (sx < -6 || sy < -6 || sx > W + 6 || sy > H + 6) continue;
          const p2 = carPosition(car, car.dist + car.dir * 4);
          const [tx2, ty2] = toScreen(p2.x, p2.y);
          const ang = Math.atan2(ty2 - sy, tx2 - sx);
          const carLen = Math.max(2.6, (car.van ? 5.4 : 4.6) * view.scale);
          ctx.save();
          ctx.translate(sx, sy);
          ctx.rotate(ang);
          ctx.fillStyle = car.van
            ? (isNight ? "#d8dde2" : "#f2f3ef")
            : car.light
              ? (isNight ? "#cfd4d8" : "#eef0ee")
              : (isNight ? "#22262a" : "#3a3f45");
          ctx.fillRect(-carLen / 2, -carLen / 4, carLen, carLen / 2);
          if (car.van) {
            // Banda de ventanillas de la camioneta
            ctx.fillStyle = isNight ? "#2c3844" : "#22303c";
            ctx.fillRect(-carLen / 2, -carLen / 8, carLen, carLen / 4);
          }
          ctx.restore();
        }
      }

      // Mobile lounges de IAD (Fase 8.3, solo escena IAD): rectangulo
      // redondeado blanco con la banda de ventanillas, moviendose con
      // la misma maquina de estados pura que el WebGL (lounges.ts).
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
                const widPx = Math.max(2.5, 4.5 * view.scale);
                ctx.save();
                ctx.translate((ax + bx) / 2, (ay + by) / 2);
                ctx.rotate(ang);
                ctx.fillStyle = isNight ? "#d8dde2" : "#f4f4ef";
                ctx.strokeStyle = "rgba(29,39,51,0.55)";
                ctx.lineWidth = 1;
                ctx.beginPath();
                if (typeof ctx.roundRect === "function") {
                  ctx.roundRect(-lenPx / 2, -widPx / 2, lenPx, widPx, Math.min(4, widPx / 2));
                } else {
                  ctx.rect(-lenPx / 2, -widPx / 2, lenPx, widPx);
                }
                ctx.fill();
                ctx.stroke();
                ctx.fillStyle = isNight ? "#3a4a5a" : "#22303c";
                ctx.fillRect(-lenPx / 2, -widPx / 6, lenPx, widPx / 3);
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
        | { kind: "aircraft"; key: number; t: Track; x: number; y: number };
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
      for (const ap of sceneAirportsRef.current) {
        const list = liveMapRef.current[ap.icao]?.stands?.list ?? [];
        for (const s of list) {
          if (s.occupied && s.hex) {
            standSceneByHex.set(s.hex, { x: s.x + ap.offset[0], y: s.y + ap.offset[1] });
          }
        }
      }
      for (const t of tracksRef.current.values()) {
        const a = t.data;
        if (q && !(a.callsign || "").toUpperCase().includes(q) && !(a.reg || "").toUpperCase().includes(q) && !(a.type || "").toUpperCase().includes(q)) continue;
        const k = Math.min(1, Math.max(0, (now - t.prevAt) / Math.max(1, t.currAt - t.prevAt)));
        let x = t.prev[0] + (t.curr[0] - t.prev[0]) * k;
        let y = t.prev[1] + (t.curr[1] - t.prev[1]) * k;
        if (a.ground) {
          // Anclaje por tren de morro (parkedAnchor.ts): la silueta
          // deja de centrarse en el punto reportado y el morro ya no
          // se mete en la terminal.
          const pt = parkedAnchorTransform({
            x, y,
            headingDeg: a.track,
            ground: true,
            lengthM: aircraftSize(a.type, a.category).length,
            sizeF: aircraftSizeFactorRef.current,
            stand: standSceneByHex.get(a.hex) ?? null,
          });
          x = pt.x;
          y = pt.y;
        }
        const [gx, gy] = toScreen(x, y);
        const raise = view.tilt ? altitudeRaisePx(a.altFt, a.ground) : 0;
        if (gx < -90 || gy - raise < -90 || gx > W + 90 || gy - raise > H + 90) continue;
        anchors.set(a.hex, [gx, gy - raise]);
        items.push({ kind: "aircraft", key: aircraftSortKey(gy, raise), t, x, y });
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
        const a = item.t.data;
        const isSel = selectedRef.current === a.hex;
        let anchor: [number, number] | null = null;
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
      if (tracker.activeCount === 1 && glActiveRef.current && (e.altKey || e.button === 2)) {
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
            const d = panDeltaOrbit(p.dx, p.dy, v, orbitRef.current);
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
          const zoomed = zoomAtPointOrbit(v, orbitRef.current, g.prevMid.x, g.prevMid.y, factor, W, H);
          const d = panDeltaOrbit(g.nextMid.x - g.prevMid.x, g.nextMid.y - g.prevMid.y, zoomed, orbitRef.current);
          applyView({ cx: zoomed.cx - d.dx, cy: zoomed.cy - d.dy, scale: zoomed.scale });
          const twist = twistDeltaDeg(g.prevAngleDeg, g.nextAngleDeg);
          if (twist !== 0) applyOrbit(applyAzimuthDelta(orbitRef.current, twist));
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
            zoomAtPointOrbit(viewRef.current, orbitRef.current, tap.x, tap.y, DOUBLE_TAP_ZOOM_FACTOR, window.innerWidth, window.innerHeight)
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
        for (const t of tracksRef.current.values()) {
          const [sx, sy] = worldToScreen(t.curr[0], t.curr[1], v, W, H);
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
            let bd = Infinity;
            for (const ap of sceneAirportsRef.current) {
              const dd = Math.hypot(t.curr[0] - ap.offset[0], t.curr[1] - ap.offset[1]);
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
        const nv = zoomAtPointOrbit(v, orbitRef.current, e.clientX, e.clientY, factor, W, H);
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
        if (showCollection) setShowCollection(false);
        else {
          setSelectedHex(null);
          setFollow(false);
        }
      } else if (e.key === "m" || e.key === "M") {
        setMenuHidden((h) => toggleMenuHidden(h));
      } else if (glActiveRef.current && (e.key === "r" || e.key === "R")) {
        // Fase 9: R restablece la orientacion de la camara libre
        // (acimut 0, inclinacion clasica). Solo con WebGL activo: en
        // 2D la orbita no existe y la tecla no hace nada.
        resetOrbitView();
      } else if (glActiveRef.current && (e.key === "q" || e.key === "Q")) {
        applyOrbit(rotateOrbitStep(orbitRef.current, -1), true);
      } else if (glActiveRef.current && (e.key === "e" || e.key === "E")) {
        applyOrbit(rotateOrbitStep(orbitRef.current, 1), true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [showCollection, applyOrbit, resetOrbitView]);

  const ALL_LIVERIES = useMemo(() => allLiveries(), []);
  const seenCount = ALL_LIVERIES.filter((l) => collection[l.id]).length;
  const selectedLivery = selected ? resolveLivery(selected.callsign, selected.reg) : null;

  const focusAirborne = focusLive?.aircraft.filter((a) => !a.ground).length ?? 0;
  const focusGround = (focusLive?.aircraft.length ?? 0) - focusAirborne;
  const focusNasr = focus ? nasrMap[focus] : null;
  const selectedCtxCfg = selectedCtxIcao ? airports.find((a) => a.icao === selectedCtxIcao) : null;

  const onSceneChange = (v: string) => {
    setScene(v);
    // Fase 9: la orbita es de la vista, no del usuario: cambiar de
    // escena vuelve a la orientacion clasica.
    resetOrbitView();
    if (v !== REGIONAL) setFocus(v);
  };

  // Fase 9: alternar inclinada/cenital tambien restablece la orbita
  // (la cenital es 2D norte arriba; al volver a la inclinada se arranca
  // de la vista clasica y se gira de nuevo si se quiere).
  const onTiltChange = (t: boolean) => {
    setTilt(t);
    resetOrbitView();
  };

  // Fase 7: botones flotantes + / - (visibles en pantallas tactiles,
  // ver CSS): zoom de un paso anclado en el centro de la pantalla, la
  // misma cuenta que el doble tap pero sin depender del gesto.
  const zoomStep = (factor: number) => {
    const W = window.innerWidth, H = window.innerHeight;
    const nv = glActiveRef.current
      ? zoomAtPointOrbit(viewRef.current, orbitRef.current, W / 2, H / 2, factor, W, H)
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
      {glEnabled && glStatus === "failed" && !glNoteDismissed && (
        <div className="gl-note">
          <span>WebGL no disponible, vista clásica</span>
          <button onClick={() => setGlNoteDismissed(true)} aria-label="Cerrar aviso">×</button>
        </div>
      )}
      {!tvMode && menuHidden && (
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
      {!tvMode && glEnabled && glStatus === "ready" && (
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
      {!tvMode && !menuHidden && (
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
              : "La calidad ajusta FPS, sombras y resolución; en Automática sube y baja sola según los fps medidos."}
          </p>
          <div className="row" style={{ marginTop: 6 }}><span>Tamaño de aviones</span></div>
          <select value={aircraftSizeSetting} onChange={(e) => setAircraftSizeSetting(e.target.value as AircraftSizeSetting)} aria-label="Tamaño de aviones">
            <option value="real">Real (1,0×)</option>
            <option value="grande">Grande (1,35×)</option>
            <option value="extra">Extra (1,7×)</option>
          </select>
          <p className="sub" style={{ margin: "6px 0 0" }}>
            A escala real los aviones se leen chicos: Grande y Extra exageran solo el dibujo (como el ejemplo), sin tocar posiciones ni rutas. Los vehículos de servicio van siempre a escala real.
          </p>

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
              <p>Mapa: © OpenStreetMap contributors (ODbL). Aviones: adsb.fi (uso personal, no comercial) con respaldo de adsb.lol. ATIS: atis.info. Datos de pistas y luces: FAA NASR. METAR: aviationweather.gov.</p>
              <p>Proyecto interno de fan, sin afiliación con IAD, DCA, MWAA, adsb.fi, atis.info ni ninguna de las fuentes. Sin login, para uso en la red local.</p>
            </div>
          )}
        </div>
      )}
      {!tvMode && selInfo && (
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
      {showCollection && !tvMode && (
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
