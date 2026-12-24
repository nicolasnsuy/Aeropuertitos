// Capa de suelo 2D (extraida de App.tsx en la Fase 12): todo lo plano del
// mapa (fondo, landuse, agua, rutas, campo de vuelo, detalle de suelo y
// arboles) en un modulo propio. La usan el loop 2D de App, el bridge que
// alimenta las texturas WebGL (base y tiles) y el harness de snapshots
// de la Fase 12, que la renderiza en Node para puntuar el detalle.
import type { AirportConfig, GeoFeature } from "./types";
import { INK } from "./mode";
import { INK_DAY, INK_LINE, INK_NIGHT } from "./palette";
import { ZOOM, effScaleOf, screenToWorld, worldToScreen, type ViewState } from "./view";
import {
  DETAIL_GATES,
  FLOODLIGHT,
  SLAB_STEP_M,
  floodlightRadiusM,
  hash01,
  rubberProfile,
  rubberWidth,
  runwayUsage,
  slabIndexRange,
  slabTone,
  standStain,
  valueNoise,
} from "./groundDetail";
import {
  drawInkCrossings, drawInkHolds, drawInkIslands, drawInkParkingBays, drawInkRail,
  drawInkRunwayMarks, drawInkServiceRoads, drawInkStandBoxes, drawInkTaxiways,
  paintedIslands, standBoxes, taxiRuns, type InkGround,
} from "./inkGround";
import { offsetPolyline, parkingStripeLines, roadMarkings } from "./roads";
import { groundExtent, type GroundExtent } from "./gl/groundTexture";
import { cloudClearRing } from "./gl/fieldMarks";
import {
  SERVICE_ROAD_WIDTH_M,
  distToPolygon,
  polygonArea,
  serviceRoadSegments,
  terminalLoopCanopy,
  type Pt,
} from "./terminalFront";

// Aeropuerto ya ubicado en el marco de la escena: features con el offset
// aplicado (en vista simple el offset es [0,0] y se reusa el array original).
export interface SceneAirport {
  icao: string;
  cfg: AirportConfig | null;
  features: GeoFeature[];
  offset: [number, number];
  // Lista completa cuando features viene recortada a un tile.
  allFeatures?: GeoFeature[];
}

// Frente de terminal (marquesina y calle de servicio) por lista completa de
// features: es caro, y derivarlo del recorte de cada tile lo repetia entero
// (tirones) y daba trazas distintas segun el tile.
const frontCache = new WeakMap<GeoFeature[], {
  canopy: ReturnType<typeof terminalLoopCanopy>;
  runs: ReturnType<typeof serviceRoadSegments>;
}>();
function terminalFrontOf(ap: SceneAirport) {
  const features = ap.allFeatures ?? ap.features;
  let hit = frontCache.get(features);
  if (!hit) {
    const standPts: Pt[] = features
      .filter((f) => f.kind === "parking_position" && f.path.length)
      .map((f) => f.path[Math.floor(f.path.length / 2)] as Pt);
    hit = {
      canopy: terminalLoopCanopy(features, standPts),
      runs: serviceRoadSegments(features, standPts),
    };
    frontCache.set(features, hit);
  }
  return hit;
}

// Ancho de la franja de agua baja (Fase 24).
const SHORE_M = 22;

export const PALETTES = {
  day: {
    // Fase 12 (ajuste): la primera version salia palida y anemica en la
    // captura diurna de Nico (beige-verde lavado, sin vida). La paleta
    // sube en saturacion y calidez hacia la referencia ilustrada:
    // pasto mas verde, hormigon mas calido, agua mas azul.
    // Fase 12.1 (R1): esa subida se paso de rosca: en la iPad el dia
    // salia con "muchisimo brillo e ilegible" (el harness media
    // luminancia media 173-178 con dispersion 27-37: todo claro y
    // plano). La paleta baja en luminancia y se enriquece: superficies
    // mas oscuras y saturadas, y el detalle se lee por CONTRASTE
    // (juntas, goma y parches mas marcados, ver groundDetail), no por
    // brillo general. Banda objetivo medida por el harness: media del
    // encuadre 88-140, dispersion p90-p10 >= 52.
    grass: "#749c49", forest: "#4f7a34", water: "#3d7d9b", waterEdge: "#7fb2c9",
    parking: "#71736a", road: "#767b84", roadDash: "rgba(255,255,255,0.55)",
    // Fase 18: vialidades y frente de terminal.
    roadEdge: "rgba(242,240,232,0.5)", curb: "#b7ae99",
    serviceRoad: "#d8d1bc", serviceRoadEdge: "rgba(62,58,48,0.55)",
    canopy: "#ded7c3", canopyEdge: "rgba(61,71,83,0.45)",
    parkingStripe: "rgba(238,236,228,0.32)",
    apron: "#a6956e", taxiway: "#736a56", taxiCenter: "#d9ba3c",
    runway: "#4c5054", runwayMark: "#f4f4f0",
    roof: "#e9e1cd", wall: "#a3987f", wallDark: "#877d66",
    label: "#3d4753", taxiLabel: "#5c5322", tree: "#4c7038",
    airportName: "rgba(29,39,51,0.35)",
  },
  night: {
    grass: "#2a3d2a", forest: "#1e3020", water: "#274b5c", waterEdge: "#31586a",
    parking: "#454540", road: "#3d4348", roadDash: "rgba(255,255,255,0.16)",
    roadEdge: "rgba(242,240,232,0.16)", curb: "#403f39",
    serviceRoad: "#53514a", serviceRoadEdge: "rgba(0,0,0,0.5)",
    canopy: "#4c4a44", canopyEdge: "rgba(0,0,0,0.5)",
    parkingStripe: "rgba(238,236,228,0.10)",
    apron: "#4c4c45", taxiway: "#40464a", taxiCenter: "rgba(217,186,60,0.45)",
    runway: "#33373b", runwayMark: "rgba(255,255,255,0.7)",
    roof: "#6b665b", wall: "#4c483f", wallDark: "#3a372e",
    label: "#cfd6cf", taxiLabel: "#c8a832", tree: "#16241a",
    airportName: "rgba(255,255,255,0.30)",
  },
};
export type Palette = (typeof PALETTES)["day"];

// RNG determinista (mulberry32) para arboles y textura: misma semilla por
// poligono en cada carga, sin parpadeo entre frames ni entre visitas.
export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function hash2(x: number, y: number): number {
  let h = Math.round(x) * 374761393 + Math.round(y) * 668265263;
  h = (h ^ (h >>> 13)) * 1274126177;
  return (h ^ (h >>> 16)) >>> 0;
}
export function pointInPolygon(x: number, y: number, path: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = path.length - 1; i < path.length; j = i++) {
    const [xi, yi] = path[i];
    const [xj, yj] = path[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
export function polyCentroid(path: [number, number][]): [number, number] {
  let x = 0, y = 0;
  for (const p of path) { x += p[0]; y += p[1]; }
  return [x / path.length, y / path.length];
}

// Textura de pasto: dos tonos con moteado, pre-renderizada una vez por modo.
const grassPatterns: Partial<Record<"day" | "night", HTMLCanvasElement>> = {};
export function grassPatternCanvas(night: boolean): HTMLCanvasElement {
  const key = night ? "night" : "day";
  const hit = grassPatterns[key];
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = 128; c.height = 128;
  const g = c.getContext("2d")!;
  g.fillStyle = night ? "#243528" : "#749c49";
  g.fillRect(0, 0, 128, 128);
  const rnd = mulberry32(night ? 777 : 1234);
  for (let i = 0; i < 900; i++) {
    g.fillStyle = rnd() > 0.5
      ? (night ? "rgba(255,255,255,0.03)" : "rgba(70,100,50,0.13)")
      : (night ? "rgba(0,0,0,0.10)" : "rgba(255,255,240,0.10)");
    g.fillRect(rnd() * 128, rnd() * 128, 2, 2);
  }
  grassPatterns[key] = c;
  return c;
}

export function runwayAxis(path: [number, number][]): [[number, number], [number, number]] {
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

// Borde de linea del suelo en la vista de tinta.
const INK_EDGE = `${INK_LINE}99`;

export type ToScreen = (x: number, y: number) => [number, number];

export function tracePath(ctx: CanvasRenderingContext2D, path: [number, number][], toScreen: ToScreen) {
  ctx.beginPath();
  path.forEach(([x, y], i) => {
    const [sx, sy] = toScreen(x, y);
    if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
  });
}

// Marcas de pista (Fase 3): lineas de borde, centerline punteada, barras de
// umbral y designadores rotados en ambos extremos, segun umbrales de zoom.
export function drawRunwayDetail(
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
export function fillBackground(ctx: CanvasRenderingContext2D, W: number, H: number, night: boolean) {
  const key = night ? "night" : "day";
  if (INK) {
    ctx.fillStyle = night ? INK_NIGHT.grass : INK_DAY.grass;
    ctx.fillRect(0, 0, W, H);
    return;
  }
  let pattern = bgPatterns[key];
  if (pattern === undefined) {
    try {
      pattern = ctx.createPattern(grassPatternCanvas(night), "repeat");
    } catch {
      pattern = null;
    }
    bgPatterns[key] = pattern;
  }
  ctx.fillStyle = pattern ?? (night ? "#243528" : "#749c49");
  ctx.fillRect(0, 0, W, H);
}

// Capa de SUELO (Fase 4): todo lo plano: fondo, landuse, agua, rutas, campo
// de vuelo y arboles. Los edificios elevados NO viven mas aca en vista
// inclinada: se dibujan por frame en el pase ordenado con los aviones para
// que los aviones pasen DETRAS de las terminales (oclusores). Solo en
// cenital, o en inclinada a zoom muy amplio (fallback), los edificios
// entran como techos planos (flatBuildings), igual que en la Fase 3.
// Se renderiza a un canvas offscreen y se cachea (ver loop de dibujo).
export function drawGroundLayer(
  ctx: CanvasRenderingContext2D,
  airports: SceneAirport[],
  trees: { x: number; y: number; r: number; forest: boolean }[],
  view: ViewState,
  W: number,
  H: number,
  night: boolean,
  flatBuildings: boolean
) {
  const pal = INK ? (night ? INK_NIGHT : INK_DAY) : night ? PALETTES.night : PALETTES.day;
  const toScreen: ToScreen = (x, y) => worldToScreen(x, y, view, W, H);
  const s = view.scale;
  const zs = effScaleOf(view);

  fillBackground(ctx, W, H, night);
  // Fuera del hueco de nubes no queda dibujo: el anillo tapa el pasto.
  const clearRings = airports
    .map((ap) => groundExtent(ap.allFeatures ?? ap.features))
    .filter((ext): ext is GroundExtent => !!ext)
    .map((ext) => cloudClearRing(ext));
  if (clearRings.length) {
    ctx.save();
    ctx.beginPath();
    for (const ring of clearRings) {
      ring.forEach(([x, y], i) => {
        const [sx, sy] = toScreen(x, y);
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      });
      ctx.closePath();
    }
    ctx.clip();
  }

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

  // ---- Detalle de suelo (Fase 12): helpers en coordenadas de mundo ----
  // Rectangulo de mundo visible (para acotar las pasadas caras a lo que
  // el canvas realmente muestra: en los tiles es el rectangulo del tile).
  const [visMinX, visMaxY] = screenToWorld(0, 0, view, W, H);
  const [visMaxX, visMinY] = screenToWorld(W, H, view, W, H);
  const visRect = { minX: visMinX - 40, maxX: visMaxX + 40, minY: visMinY - 40, maxY: visMaxY + 40 };
  const bboxOf = (path: [number, number][]) => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of path) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    return { minX, maxX, minY, maxY };
  };
  const hitsVis = (b: { minX: number; maxX: number; minY: number; maxY: number }) =>
    b.maxX >= visRect.minX && b.minX <= visRect.maxX && b.maxY >= visRect.minY && b.minY <= visRect.maxY;
  // Elipse en metros de mundo (rx a lo largo de `ang`, ry transversal).
  const worldEllipse = (x: number, y: number, rxM: number, ryM: number, ang: number, fill: string) => {
    const [cx, cy] = toScreen(x, y);
    const [tx, ty] = toScreen(x + Math.cos(ang), y + Math.sin(ang));
    ctx.beginPath();
    ctx.ellipse(
      cx, cy,
      Math.max(0.6, rxM * s),
      Math.max(0.6, ryM * s * (view.tilt ? 0.55 : 1)),
      Math.atan2(ty - cy, tx - cx),
      0, Math.PI * 2
    );
    ctx.fillStyle = fill;
    ctx.fill();
  };

  const inkG: InkGround = {
    ctx, toScreen, s, ink: night ? INK_NIGHT : INK_DAY, hits: (path) => hitsVis(bboxOf(path)),
  };
  const allOf = (ap: SceneAirport) => ap.allFeatures ?? ap.features;

  // Agua con borde propio (Fase 12): la costa se lee como linea clara
  // sobre el pasto, de dia y de noche, en vez de un corte seco.
  // En tinta es una franja de agua baja pegada a la orilla.
  if (INK) {
    const shore = (w: number) => {
      ctx.lineJoin = "round";
      for (const [m, color] of [[w, (night ? INK_NIGHT : INK_DAY).shallow], [w * 0.25, pal.waterEdge]] as const) {
        ctx.strokeStyle = color;
        ctx.lineWidth = Math.max(1, 2 * m * s);
        ctx.stroke();
      }
    };
    for (const f of byKind(["water"])) {
      if (!f.polygon || f.path.length < 3) continue;
      const b = bboxOf(f.path);
      if (!hitsVis(b)) continue;
      // Un estanque chico no queda todo orilla.
      const w = Math.min(SHORE_M, Math.min(b.maxX - b.minX, b.maxY - b.minY) * 0.12);
      ctx.save();
      tracePath(ctx, f.path, toScreen);
      ctx.closePath();
      ctx.clip();
      shore(w);
      ctx.restore();
    }
    for (const f of byKind(["land"])) {
      if (!f.polygon || !hitsVis(bboxOf(f.path))) continue;
      tracePath(ctx, f.path, toScreen);
      ctx.closePath();
      shore(SHORE_M * 0.6);
      ctx.fillStyle = pal.grass;
      ctx.fill();
    }
  }
  for (const f of INK ? [] : byKind(["water"])) {
    if (!f.polygon) continue;
    tracePath(ctx, f.path, toScreen);
    ctx.closePath();
    ctx.strokeStyle = pal.waterEdge;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = Math.max(0.8, 1.5 * s);
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  // Variacion de pasto (Fase 12): parches secos y manchones mas verdes
  // por ruido de valor, recortados a cada poligono. Sin esto el pasto es
  // un relleno plano y es lo primero que delata al render procedural.
  if (!INK && zs >= DETAIL_GATES.GRASS_PATCH) {
    const CELL = 150;
    for (const f of byKind(["grass", "forest"])) {
      if (!f.polygon || f.path.length < 3) continue;
      const b = bboxOf(f.path);
      if (!hitsVis(b)) continue;
      ctx.save();
      tracePath(ctx, f.path, toScreen);
      ctx.closePath();
      ctx.clip();
      const x0 = Math.max(b.minX, visRect.minX), x1 = Math.min(b.maxX, visRect.maxX);
      const y0 = Math.max(b.minY, visRect.minY), y1 = Math.min(b.maxY, visRect.maxY);
      // Lavado por poligono: cada mancha de pasto tiene su propio tono
      // base (en la realidad ningun lote es identico al vecino).
      const [pcx, pcy] = polyCentroid(f.path);
      const wash = valueNoise(pcx, pcy, 500, 3) - 0.5;
      tracePath(ctx, f.path, toScreen);
      ctx.closePath();
      ctx.fillStyle = wash > 0
        ? `rgba(255,250,220,${(wash * 0.30).toFixed(3)})`
        : `rgba(20,40,16,${(-wash * 0.30).toFixed(3)})`;
      ctx.fill();
      for (let gx = Math.floor(x0 / CELL); gx * CELL < x1; gx++) {
        for (let gy = Math.floor(y0 / CELL); gy * CELL < y1; gy++) {
          const cxm = gx * CELL + CELL / 2, cym = gy * CELL + CELL / 2;
          const n = valueNoise(cxm, cym, 260, f.kind === "forest" ? 21 : 7);
          if (n > 0.58) {
            worldEllipse(cxm, cym, CELL * 0.72, CELL * 0.55, 0,
              night ? `rgba(120,110,60,${(n - 0.58) * 0.3})` : `rgba(199,181,118,${(n - 0.58) * 1.5})`);
          } else if (n < 0.36) {
            worldEllipse(cxm, cym, CELL * 0.7, CELL * 0.52, 0,
              night ? `rgba(10,26,12,${(0.36 - n) * 0.5})` : `rgba(86,112,54,${(0.36 - n) * 1.6})`);
          }
          // Segunda octava fina: manchones chicos que rompen la
          // uniformidad al mirar de cerca.
          if (zs >= DETAIL_GATES.PATCH) {
            const n2 = valueNoise(cxm + 40, cym - 30, 90, 13);
            if (n2 > 0.66) {
              worldEllipse(cxm + 30, cym - 20, CELL * 0.3, CELL * 0.22, 0,
                night ? "rgba(0,0,0,0.10)" : `rgba(120,130,70,${(n2 - 0.66) * 0.5})`);
            }
          }
          // Moteado de escala media (45 m): parches de tono que se leen
          // ya en la vista amplia, donde las octavas grandes suavizan
          // demasiado y el pasto vuelve a verse plano.
          for (let mx = 0; mx < 3; mx++) {
            for (let my = 0; my < 3; my++) {
              const pxm = gx * CELL + (mx + 0.5) * (CELL / 3);
              const pym = gy * CELL + (my + 0.5) * (CELL / 3);
              if (pxm < x0 || pxm > x1 || pym < y0 || pym > y1) continue;
              const n3 = valueNoise(pxm, pym, 70, 29);
              if (Math.abs(n3 - 0.5) < 0.17) continue;
              worldEllipse(pxm, pym, CELL * 0.21, CELL * 0.16, 0,
                n3 > 0.5
                  ? (night ? `rgba(150,140,80,${(n3 - 0.5) * 0.14})` : `rgba(206,190,128,${(n3 - 0.5) * 0.9})`)
                  : (night ? `rgba(8,20,10,${(0.5 - n3) * 0.2})` : `rgba(80,106,50,${(0.5 - n3) * 0.9})`));
            }
          }
        }
      }
      ctx.restore();
    }
  }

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

  // Rayado de lotes (Fase 18): los lotes grandes llevan filas de
  // boxes al acercar (en la base quedan como relleno: a 0,5 px/m el
  // rayado seria ruido). Las lineas salen de roads.parkingStripeLines
  // y se recortan al poligono del lote.
  if (zs >= DETAIL_GATES.JOINT) {
    ctx.strokeStyle = pal.parkingStripe;
    ctx.lineWidth = Math.max(0.6, 0.15 * s);
    for (const f of byKind(["parking"])) {
      if (!f.polygon || f.path.length < 3) continue;
      if (!hitsVis(bboxOf(f.path))) continue;
      const lines = parkingStripeLines(f.path, polygonArea(f.path));
      if (!lines.length) continue;
      ctx.save();
      tracePath(ctx, f.path, toScreen);
      ctx.closePath();
      ctx.clip();
      if (INK) {
        drawInkParkingBays(inkG, lines);
        ctx.restore();
        continue;
      }
      ctx.beginPath();
      for (const ln of lines) {
        const [ax, ay] = toScreen(ln.a[0], ln.a[1]);
        const [bx, by] = toScreen(ln.b[0], ln.b[1]);
        ctx.moveTo(ax, ay);
        ctx.lineTo(bx, by);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  // Rutas (Fase 18): la cinta gris gana estructura por clase. El
  // loop de la terminal lleva cordon (banda clara bajo el asfalto);
  // las marcas se graduan por ancho OSM (roads.roadMarkings): bordes
  // solidos en las anchas, raya central solo desde 10 m (las calles
  // de barrio de 8 m quedan lisas, como en la foto satelital).
  const terminalPolys: { path: Pt[]; minX: number; maxX: number; minY: number; maxY: number }[] = [];
  for (const ap of airports) {
    for (const f of ap.features) {
      if (f.kind === "terminal" && f.polygon && f.path.length >= 3) {
        terminalPolys.push({ path: f.path, ...bboxOf(f.path) });
      }
    }
  }
  const isLoopRoad = (f: GeoFeature): boolean => {
    if (/arrivals|departures/i.test(f.name ?? "")) return true;
    for (const p of f.path) {
      for (const tp of terminalPolys) {
        if (p[0] < tp.minX - 60 || p[0] > tp.maxX + 60 || p[1] < tp.minY - 60 || p[1] > tp.maxY + 60) continue;
        if (distToPolygon(p, tp.path) <= 60) return true;
      }
    }
    return false;
  };
  const roadW = (f: GeoFeature) => (f.width && f.width > 0 ? f.width : 10);
  // Skip narrow residential streets outside the tightened airport perimeter
  // so distant city grids don't slow down base/tile generation.
  const airportExtents: GroundExtent[] = [];
  for (const ap of airports) {
    const ext = groundExtent(ap.features, 260);
    if (ext) airportExtents.push(ext);
  }
  const inAirportExtent = (f: GeoFeature): boolean => {
    if (!airportExtents.length) return true;
    for (const p of f.path) {
      for (const e of airportExtents) {
        if (p[0] >= e.minX && p[0] <= e.maxX && p[1] >= e.minY && p[1] <= e.maxY) return true;
      }
    }
    return false;
  };
  const visibleRoads = byKind(["road"]).filter((f) => {
    if (isLoopRoad(f)) return true;
    if (roadW(f) < 10 && !inAirportExtent(f)) return false;
    return inAirportExtent(f) || roadW(f) >= 12;
  });
  // Cordon del loop, bajo el asfalto.
  for (const f of visibleRoads) {
    if (!isLoopRoad(f)) continue;
    tracePath(ctx, f.path, toScreen);
    ctx.strokeStyle = pal.curb;
    ctx.lineWidth = Math.max(1, (roadW(f) + 2.6) * s);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
  }
  // Asfalto.
  for (const f of visibleRoads) {
    const wMeters = roadW(f);
    tracePath(ctx, f.path, toScreen);
    ctx.strokeStyle = pal.road;
    ctx.lineWidth = Math.max(1, wMeters * s);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
  }
  // Bordes solidos en las calles anchas.
  if (zs >= DETAIL_GATES.PATCH) {
    ctx.strokeStyle = pal.roadEdge;
    ctx.lineWidth = Math.max(0.6, 0.35 * s);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const f of visibleRoads) {
      const wMeters = roadW(f);
      if (!roadMarkings(wMeters).edges) continue;
      for (const off of [-(wMeters / 2 - 0.6), wMeters / 2 - 0.6]) {
        tracePath(ctx, offsetPolyline(f.path, off), toScreen);
        ctx.stroke();
      }
    }
  }
  // Raya central, graduada por ancho.
  if (zs >= 0.05) {
    ctx.strokeStyle = pal.roadDash;
    ctx.lineWidth = INK ? Math.max(0.8, 0.25 * s) : 1;
    ctx.setLineDash(INK ? [Math.max(4, 3 * s), Math.max(5, 6 * s)] : [8, 9]);
    for (const f of visibleRoads) {
      if (!roadMarkings(roadW(f)).dash) continue;
      tracePath(ctx, f.path, toScreen);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  if (INK) {
    for (const ap of airports) drawInkIslands(inkG, paintedIslands(allOf(ap)));
    drawInkRail(inkG, byKind(["rail"]).filter((f) => !f.bridge));
  }

  // Marquesina del loop (Fase 18, banda 2D): la traza derivada de
  // terminalFront se pinta como banda clara sobre la calle, con sus
  // dos bordes. En WebGL la misma traza se levanta como losa.
  for (const ap of airports) {
    const { canopy } = terminalFrontOf(ap);
    if (!canopy) continue;
    tracePath(ctx, canopy.path, toScreen);
    ctx.strokeStyle = pal.canopy;
    ctx.lineWidth = Math.max(1, (canopy.widthM + 3) * s);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.stroke();
    ctx.strokeStyle = pal.canopyEdge;
    ctx.lineWidth = Math.max(0.6, 0.3 * s);
    for (const off of [-(canopy.widthM / 2 + 1.2), canopy.widthM / 2 + 1.2]) {
      tracePath(ctx, offsetPolyline(canopy.path, off), toScreen);
      ctx.stroke();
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

  // Detalle de plataforma (Fase 12): borde con suciedad acumulada y, al
  // acercar, losas de hormigon con tono propio y juntas. Las losas se
  // dibujan solo dentro del rectangulo visible (una plataforma entera
  // son miles de losas; el tile solo necesita las suyas).
  const apronPolys = byKind(["apron"]).filter((f) => f.polygon && f.path.length >= 3);
  if (zs >= DETAIL_GATES.DIRT_EDGE) {
    ctx.strokeStyle = INK ? INK_EDGE : night ? "rgba(0,0,0,0.32)" : "rgba(58,52,38,0.30)";
    ctx.lineWidth = Math.max(0.8, 1.7 * s);
    for (const f of apronPolys) {
      if (!hitsVis(bboxOf(f.path))) continue;
      tracePath(ctx, f.path, toScreen);
      ctx.closePath();
      ctx.stroke();
    }
  }
  if (zs >= DETAIL_GATES.JOINT) {
    for (const f of apronPolys) {
      const b = bboxOf(f.path);
      if (!hitsVis(b)) continue;
      const [ccx, ccy] = polyCentroid(f.path);
      const seed = Math.round(hash01(ccx, ccy, 5) * 1000);
      const x0 = Math.max(b.minX, visRect.minX), x1 = Math.min(b.maxX, visRect.maxX);
      const y0 = Math.max(b.minY, visRect.minY), y1 = Math.min(b.maxY, visRect.maxY);
      const [i0, i1] = slabIndexRange(x0, x1);
      const [j0, j1] = slabIndexRange(y0, y1);
      ctx.save();
      tracePath(ctx, f.path, toScreen);
      ctx.closePath();
      ctx.clip();
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const tone = slabTone(i, j, seed) * (INK ? 0.4 : 1);
          if (Math.abs(tone) < 0.3) continue;
          const [sx0, sy0] = toScreen(i * SLAB_STEP_M, (j + 1) * SLAB_STEP_M);
          const [sx1, sy1] = toScreen((i + 1) * SLAB_STEP_M, j * SLAB_STEP_M);
          ctx.fillStyle = tone > 0
            ? `rgba(255,252,240,${(tone * 0.088).toFixed(3)})`
            : `rgba(24,22,18,${(-tone * 0.098).toFixed(3)})`;
          ctx.fillRect(sx0, sy0, sx1 - sx0, sy1 - sy0);
        }
      }
      ctx.strokeStyle = INK ? "rgba(120,84,60,0.2)" : night ? "rgba(0,0,0,0.4)" : "rgba(43,39,29,0.38)";
      ctx.lineWidth = Math.max(0.7, 0.13 * s);
      ctx.beginPath();
      for (let i = i0; i <= i1 + 1; i++) {
        const [lx0, ly0] = toScreen(i * SLAB_STEP_M, y0);
        const [lx1, ly1] = toScreen(i * SLAB_STEP_M, y1);
        ctx.moveTo(lx0, ly0);
        ctx.lineTo(lx1, ly1);
      }
      for (let j = j0; j <= j1 + 1; j++) {
        const [lx0, ly0] = toScreen(x0, j * SLAB_STEP_M);
        const [lx1, ly1] = toScreen(x1, j * SLAB_STEP_M);
        ctx.moveTo(lx0, ly0);
        ctx.lineTo(lx1, ly1);
      }
      ctx.stroke();
      ctx.restore();
    }
  }

  // Calle de servicio del frente (Fase 18): la calle blanca que
  // corre entre la fachada de las terminales y los stands, derivada
  // por terminalFront (borde de clase terminal corrido hacia la
  // plataforma, recortado a la plataforma misma). Banda clara con
  // bordes tenues; en WebGL es parte de la textura de suelo igual
  // que aca.
  for (const ap of airports) {
    const { runs } = terminalFrontOf(ap);
    if (!runs.length) continue;
    ctx.lineCap = "round";
    ctx.strokeStyle = pal.serviceRoad;
    ctx.lineWidth = Math.max(1, SERVICE_ROAD_WIDTH_M * s);
    ctx.beginPath();
    for (const r of runs) {
      const [ax, ay] = toScreen(r.a[0], r.a[1]);
      const [bx, by] = toScreen(r.b[0], r.b[1]);
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
    }
    ctx.stroke();
    if (zs >= DETAIL_GATES.PATCH) {
      ctx.strokeStyle = pal.serviceRoadEdge;
      ctx.lineWidth = Math.max(0.6, 0.3 * s);
      ctx.beginPath();
      for (const r of runs) {
        for (const off of [-(SERVICE_ROAD_WIDTH_M / 2 - 0.3), SERVICE_ROAD_WIDTH_M / 2 - 0.3]) {
          const [p0, p1] = offsetPolyline([r.a, r.b], off);
          const [ax, ay] = toScreen(p0[0], p0[1]);
          const [bx, by] = toScreen(p1[0], p1[1]);
          ctx.moveTo(ax, ay);
          ctx.lineTo(bx, by);
        }
      }
      ctx.stroke();
    }
  }

  if (INK) {
    drawInkServiceRoads(inkG, byKind(["service"]));
    drawInkCrossings(inkG, byKind(["crossing"]));
  }

  // Tinta: borde de linea bajo las cintas (la banda de arriba lo recorta).
  if (INK) {
    ctx.strokeStyle = INK_EDGE;
    ctx.lineJoin = "round";
    for (const f of byKind(["taxiway", "runway"])) {
      if (f.kind === "taxiway" && !f.polygon) continue;
      tracePath(ctx, f.path, toScreen);
      if (f.polygon) ctx.closePath();
      const band = f.polygon ? 0 : f.width && f.width > 0 ? f.width : f.kind === "runway" ? 45 : 18;
      ctx.lineCap = f.kind === "runway" ? "butt" : "round";
      ctx.lineWidth = band * s + Math.max(1.2, 1.2 * s);
      ctx.stroke();
    }
  }
  if (INK) {
    const runs = airports.flatMap((ap) => {
      const m = taxiRuns(allOf(ap));
      return ap.features.flatMap((f) => m.get(f) ?? []);
    });
    ctx.strokeStyle = INK_EDGE;
    ctx.lineCap = "round";
    for (const r of runs) {
      if (r.concrete) continue;
      tracePath(ctx, r.path, toScreen);
      ctx.lineWidth = r.w * s + Math.max(1.2, 1.2 * s);
      ctx.stroke();
    }
    drawInkTaxiways(inkG, runs, byKind(["taxiway"]).filter((f) => f.polygon), zs >= ZOOM.TAXI_CENTERLINE);
  }
  // Taxiways: banda y centerline amarilla
  for (const f of INK ? [] : byKind(["taxiway"])) {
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

  // Parches de taxiway (Fase 12): reparaciones mas oscuras sobre la
  // banda, deterministicas por feature. En poligonos van recortados; en
  // lineas van centrados sobre el trazo, siguiendo su direccion.
  if (!INK && zs >= DETAIL_GATES.PATCH) {
    for (const f of byKind(["taxiway"])) {
      if (!hitsVis(bboxOf(f.path))) continue;
      const [ccx, ccy] = polyCentroid(f.path);
      const rnd = mulberry32(hash2(ccx, ccy) + 77);
      if (f.polygon) {
        const b = bboxOf(f.path);
        ctx.save();
        tracePath(ctx, f.path, toScreen);
        ctx.closePath();
        ctx.clip();
        const n = 2 + Math.floor(rnd() * 3);
        for (let k = 0; k < n; k++) {
          const px = b.minX + rnd() * (b.maxX - b.minX);
          const py = b.minY + rnd() * (b.maxY - b.minY);
          worldEllipse(px, py, 9 + rnd() * 13, 6 + rnd() * 8, rnd() * Math.PI,
            night ? "rgba(0,0,0,0.16)" : "rgba(32,32,30,0.13)");
        }
        ctx.restore();
      } else if (f.path.length >= 2) {
        const wMeters = f.width && f.width > 0 ? f.width : 18;
        const n = 1 + Math.floor(rnd() * 2);
        for (let k = 0; k < n; k++) {
          const seg = Math.floor(rnd() * (f.path.length - 1));
          const t = rnd();
          const px = f.path[seg][0] + (f.path[seg + 1][0] - f.path[seg][0]) * t;
          const py = f.path[seg][1] + (f.path[seg + 1][1] - f.path[seg][1]) * t;
          const ang = Math.atan2(f.path[seg + 1][1] - f.path[seg][1], f.path[seg + 1][0] - f.path[seg][0]);
          worldEllipse(px, py, 8 + rnd() * 10, wMeters * 0.34, ang,
            night ? "rgba(0,0,0,0.16)" : "rgba(32,32,30,0.13)");
        }
      }
    }
  }

  // Pistas: banda, detalle de desgaste (Fase 12) y marcas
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
  }
  // Parches de pista y goma de la zona de contacto (Fase 12): van sobre
  // el asfalto y bajo las marcas blancas, como en una pista real.
  if (zs >= DETAIL_GATES.PATCH || zs >= DETAIL_GATES.RUBBER) {
    for (const f of byKind(["runway"])) {
      if (f.path.length < 2) continue;
      const [a, b] = runwayAxis(f.path);
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 100) continue;
      const ux = dx / len, uy = dy / len;
      const nx = -uy, ny = ux;
      const ang = Math.atan2(dy, dx);
      const w = f.width && f.width > 0 ? f.width : 45;
      if (zs >= DETAIL_GATES.PATCH && f.polygon) {
        ctx.save();
        tracePath(ctx, f.path, toScreen);
        ctx.closePath();
        ctx.clip();
        const rnd = mulberry32(hash2(a[0], a[1]) + 31);
        for (let k = 0; k < 4; k++) {
          const d = len * (0.15 + rnd() * 0.7);
          const off = (rnd() - 0.5) * w * 0.5;
          worldEllipse(a[0] + ux * d + nx * off, a[1] + uy * d + ny * off,
            14 + rnd() * 18, w * (0.16 + rnd() * 0.12), ang,
            night ? "rgba(0,0,0,0.2)" : "rgba(22,22,22,0.14)");
        }
        ctx.restore();
      }
      if (zs >= DETAIL_GATES.RUBBER) {
        const usage = runwayUsage(f.ref);
        for (const end of [0, 1]) {
          const ox = end === 0 ? a[0] : b[0];
          const oy = end === 0 ? a[1] : b[1];
          const dir = end === 0 ? 1 : -1;
          const maxD = Math.min(900, len * 0.46);
          for (let d = 24; d < maxD; d += 9) {
            const prof = rubberProfile(d) * usage;
            if (prof <= 0.03) continue;
            const cxm = ox + ux * dir * d, cym = oy + uy * dir * d;
            const alpha = prof * (night ? 0.34 : 0.37);
            const fill = `rgba(20,19,17,${alpha.toFixed(3)})`;
            for (const off of [-3.1, 3.1]) {
              worldEllipse(cxm + nx * off, cym + ny * off, 6.5, 2.4, ang, fill);
            }
            worldEllipse(cxm, cym, 6.5, 3.6, ang,
              `rgba(20,19,17,${(alpha * 0.45).toFixed(3)})`);
          }
        }
      }
    }
  }
  for (const f of byKind(["runway"])) {
    if (INK) drawInkRunwayMarks(inkG, f, ...runwayAxis(f.path));
    else drawRunwayDetail(ctx, f, toScreen, view, pal, W, H);
  }
  if (INK) drawInkHolds(inkG, byKind(["hold"]));

  // Letras de taxiway solo con zoom cercano (escala efectiva)
  if (zs >= ZOOM.TAXI_LABELS) {
    ctx.font = INK ? `700 ${5.5 * s}px Arial, sans-serif` : "600 9px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const f of byKind(["taxiway"])) {
      if (!f.ref || f.polygon || f.path.length < 2) continue;
      const mid = f.path[Math.floor(f.path.length / 2)];
      const [sx, sy] = toScreen(mid[0], mid[1]);
      if (sx < -20 || sy < -20 || sx > W + 20 || sy > H + 20) continue;
      ctx.strokeStyle = INK ? pal.taxiway : night ? "rgba(20,26,20,0.8)" : "rgba(240,240,230,0.8)";
      ctx.lineWidth = INK ? 1.6 * s : 2.5;
      ctx.lineJoin = "round";
      ctx.strokeText(f.ref, sx, sy);
      ctx.fillStyle = INK ? pal.taxiCenter : pal.taxiLabel;
      ctx.fillText(f.ref, sx, sy);
    }
  }

  // Stands (Fase 12): mancha de desgaste bajo cada posicion, y al
  // acercar mucho, la linea de ingreso pintada (el path OSM del stand ya
  // es la lead-in real), su barra de parada y el numero de puerta sobre
  // el pavimento, en amarillo/blanco gastados.
  const standFeats = byKind(["parking_position"]).filter((f) => f.path.length >= 1);
  if (!INK && zs >= DETAIL_GATES.STAIN) {
    for (const f of standFeats) {
      const pt = f.path[Math.floor(f.path.length / 2)];
      if (pt[0] < visRect.minX || pt[0] > visRect.maxX || pt[1] < visRect.minY || pt[1] > visRect.maxY) continue;
      const st = standStain(pt[0], pt[1]);
      worldEllipse(pt[0], pt[1], st.r, st.r * 0.8, 0,
        `rgba(26,24,20,${(st.alpha * (night ? 1.25 : 1)).toFixed(3)})`);
      worldEllipse(pt[0], pt[1], st.r * 0.45, st.r * 0.36, 0,
        `rgba(18,17,15,${((st.alpha + 0.05) * (night ? 1.25 : 1)).toFixed(3)})`);
    }
  }
  if (INK && zs >= 2) for (const ap of airports) drawInkStandBoxes(inkG, standBoxes(allOf(ap)));
  if (zs >= DETAIL_GATES.LEADIN) {
    for (const f of standFeats) {
      if (f.path.length < 2) continue;
      const pt = f.path[Math.floor(f.path.length / 2)];
      if (pt[0] < visRect.minX || pt[0] > visRect.maxX || pt[1] < visRect.minY || pt[1] > visRect.maxY) continue;
      const prev = f.path[Math.max(0, Math.floor(f.path.length / 2) - 1)];
      const dirx = pt[0] - prev[0], diry = pt[1] - prev[1];
      const dl = Math.hypot(dirx, diry) || 1;
      const ux = dirx / dl, uy = diry / dl;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      tracePath(ctx, f.path, toScreen);
      if (INK) {
        ctx.strokeStyle = INK_LINE;
        ctx.lineWidth = Math.max(1.2, 0.85 * s);
        ctx.stroke();
      }
      ctx.strokeStyle = INK ? pal.taxiCenter : night ? "rgba(216,186,60,0.42)" : "rgba(203,166,54,0.78)";
      ctx.lineWidth = Math.max(0.8, (INK ? 0.5 : 0.35) * s);
      ctx.stroke();
      // Barra de parada perpendicular en el punto del stand
      ctx.lineWidth = Math.max(0.8, 0.5 * s);
      ctx.beginPath();
      const [bx0, by0] = toScreen(pt[0] - uy * 1.9, pt[1] + ux * 1.9);
      const [bx1, by1] = toScreen(pt[0] + uy * 1.9, pt[1] - ux * 1.9);
      ctx.moveTo(bx0, by0);
      ctx.lineTo(bx1, by1);
      ctx.stroke();
      // Numero de puerta pintado, alineado con la direccion de ingreso
      if (f.ref) {
        const gx = pt[0] + ux * 8, gy = pt[1] + uy * 8;
        const [sx, sy] = toScreen(gx, gy);
        const [tx2, ty2] = toScreen(gx + ux, gy + uy);
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(Math.atan2(ty2 - sy, tx2 - sx) + Math.PI / 2);
        ctx.font = `700 ${Math.max(6, 4.1 * s)}px system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        if (INK) {
          ctx.strokeStyle = INK_LINE;
          ctx.lineWidth = 0.9 * s;
          ctx.strokeText(f.ref, 0, 0);
        }
        ctx.fillStyle = INK ? pal.runwayMark : night ? "rgba(232,230,218,0.5)" : "rgba(240,238,226,0.85)";
        ctx.fillText(f.ref, 0, 0);
        ctx.restore();
      }
    }
  }

  // Iluminacion de plataforma (Fase 12, solo de noche): charcos de luz
  // calida de los mastiles de floodlight, horneados sobre el pavimento
  // ya dibujado (la luz cae sobre marcas y manchas tambien, como en la
  // realidad, sin taparlas: el alfa central es bajo). Uno por stand
  // (cada puerta iluminada: el avion estacionado queda dentro del
  // charco y se ubica de un vistazo) y uno por frente de edificio de
  // terminal o hangar grande. En el motor 2D es la misma textura, asi
  // la noche se lee igual en los dos motores.
  if (night) {
    const pool = (x: number, y: number, rM: number, alpha: number) => {
      if (x + rM < visRect.minX || x - rM > visRect.maxX || y + rM < visRect.minY || y - rM > visRect.maxY) return;
      const [cx, cy] = toScreen(x, y);
      const R = Math.max(2, rM * s);
      ctx.save();
      ctx.translate(cx, cy);
      // La inclinada aplasta el circulo de mundo igual que el resto
      // del suelo (factor 0.55): el gradiente se crea y se rellena
      // bajo la misma transformacion, asi sale la elipse correcta.
      ctx.scale(1, view.tilt ? 0.55 : 1);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, R);
      g.addColorStop(0, `rgba(${FLOODLIGHT.COLOR},${alpha})`);
      g.addColorStop(0.55, `rgba(${FLOODLIGHT.COLOR},${(alpha * 0.55).toFixed(3)})`);
      g.addColorStop(1, `rgba(${FLOODLIGHT.COLOR},0)`);
      ctx.fillStyle = g;
      ctx.fillRect(-R, -R, R * 2, R * 2);
      ctx.restore();
    };
    for (const f of standFeats) {
      const pt = f.path[Math.floor(f.path.length / 2)];
      pool(pt[0], pt[1], FLOODLIGHT.STAND_RADIUS_M, FLOODLIGHT.STAND_ALPHA);
    }
    for (const ap of airports) {
      for (const f of ap.features) {
        if (f.kind !== "terminal" && f.kind !== "building" && f.kind !== "hangar") continue;
        if (!f.polygon || f.path.length < 3) continue;
        let area = 0;
        for (let i = 0, j = f.path.length - 1; i < f.path.length; j = i++) {
          area += (f.path[j][0] + f.path[i][0]) * (f.path[j][1] - f.path[i][1]);
        }
        area = Math.abs(area / 2);
        if (area < FLOODLIGHT.TERMINAL_MIN_AREA_M2) continue;
        const [bx, by] = polyCentroid(f.path);
        pool(bx, by, floodlightRadiusM(area), FLOODLIGHT.TERMINAL_ALPHA);
      }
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
  if (clearRings.length) ctx.restore();
}
