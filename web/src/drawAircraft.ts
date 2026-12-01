// Dibujo de aviones con livery (Fase 4). Dos modos:
//  - Cenital: silueta plana desde arriba con los colores de la livery
//    (fuselaje, cheatline, cola simplificada, motores, winglets).
//  - Inclinada: modelo pseudo 3D en el plano del suelo: fuselaje con
//    sombreado cilindrico (luz arriba, panza oscura), deriva vertical
//    pintada con el patron de cola de la livery, y realce por altitud
//    (el modelo sube en pantalla y la sombra queda en el suelo).
// Todo procedural con canvas 2D; las formas salen de la silueta generica
// escalada por el tamano real del tipo (aircraftTypes.ts).
import { FOUR_ENGINE, aircraftSize } from "./aircraftTypes";
import type { Livery, LiverySpec } from "./liveries";
import { altitudeRaisePx } from "./buildings";
import { beaconLit, phaseForId } from "./gl/lights";
import type { ViewState } from "./view";

export interface AircraftLike {
  type: string | null;
  category: string | null;
  track: number | null;
  ground: boolean;
  altFt: number | null;
  // Fase 8.1: hex para la fase de la baliza nocturna (opcional).
  hex?: string | null;
}

type ToScreen = (x: number, y: number) => [number, number];

// Silueta desde arriba en fracciones [largo, envergadura]: nariz en +0.5 de
// largo, puntas de ala en +-0.5 de envergadura.
export const SILHOUETTE: [number, number][] = [
  [0.5, 0.0], [0.45, 0.03], [0.34, 0.05], [0.14, 0.058],
  [0.08, 0.5], [-0.04, 0.5], [-0.08, 0.062],
  [-0.32, 0.052], [-0.38, 0.2], [-0.485, 0.2], [-0.5, 0.1], [-0.5, 0.0],
  [-0.5, -0.1], [-0.485, -0.2], [-0.38, -0.2],
  [-0.32, -0.052], [-0.08, -0.062], [-0.04, -0.5], [0.08, -0.5],
  [0.14, -0.058], [0.34, -0.05], [0.45, -0.03],
];
// Estabilizador horizontal + base de deriva, en el color de cola.
export const TAIL_SHAPE: [number, number][] = [
  [-0.37, 0.19], [-0.49, 0.19], [-0.5, 0.03], [-0.5, -0.03], [-0.49, -0.19], [-0.37, -0.19], [-0.43, 0.0],
];

// Pinta el patron de cola dentro del rectangulo dado (el llamador ya hizo
// clip a la forma de la deriva o de la cola). Estilizado, no fotoreal.
export function paintTailPattern(
  ctx: CanvasRenderingContext2D,
  spec: LiverySpec,
  x0: number,
  y0: number,
  w: number,
  h: number
) {
  const { tailPrimary: p, tailSecondary: s } = spec;
  switch (spec.tailPattern) {
    case "gradient": {
      const g = ctx.createLinearGradient(x0, y0 + h, x0, y0);
      g.addColorStop(0, p);
      g.addColorStop(1, s);
      ctx.fillStyle = g;
      ctx.fillRect(x0, y0, w, h);
      break;
    }
    case "cheatline-stripe": {
      ctx.fillStyle = p;
      ctx.fillRect(x0, y0, w, h);
      ctx.fillStyle = s;
      ctx.fillRect(x0, y0 + h * 0.4, w, h * 0.22);
      break;
    }
    case "globe-abstract": {
      ctx.fillStyle = p;
      ctx.fillRect(x0, y0, w, h);
      ctx.strokeStyle = s;
      ctx.globalAlpha = 0.85;
      ctx.lineWidth = Math.max(1, h * 0.035);
      const cx = x0 + w * 0.5, cy = y0 + h * 0.45;
      for (const r of [0.16, 0.3, 0.44]) {
        ctx.beginPath();
        ctx.arc(cx, cy, h * r, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.moveTo(cx - h * 0.44, cy); ctx.lineTo(cx + h * 0.44, cy);
      ctx.moveTo(cx, cy - h * 0.44); ctx.lineTo(cx, cy + h * 0.44);
      ctx.stroke();
      ctx.globalAlpha = 1;
      break;
    }
    case "flag": {
      ctx.fillStyle = "#f4f4f0";
      ctx.fillRect(x0, y0, w, h);
      const stripes = [s, "#f4f4f0", spec.titles, "#f4f4f0", s];
      const sw = w / stripes.length;
      stripes.forEach((c, i) => {
        ctx.fillStyle = c;
        ctx.fillRect(x0 + i * sw, y0, sw + 1, h);
      });
      break;
    }
    case "waves": {
      ctx.fillStyle = p;
      ctx.fillRect(x0, y0, w, h);
      ctx.strokeStyle = s;
      ctx.lineWidth = Math.max(1.2, h * 0.06);
      ctx.globalAlpha = 0.9;
      for (let i = 0; i < 3; i++) {
        const yy = y0 + h * (0.3 + i * 0.22);
        ctx.beginPath();
        ctx.moveTo(x0 - 2, yy);
        ctx.bezierCurveTo(x0 + w * 0.3, yy - h * 0.14, x0 + w * 0.6, yy + h * 0.14, x0 + w + 2, yy - h * 0.05);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
      break;
    }
    default: {
      ctx.fillStyle = p;
      ctx.fillRect(x0, y0, w, h);
    }
  }
}

export interface DrawAircraftOpts {
  selected: boolean;
  night: boolean;
  livery: Livery;
  // Fase 8.1: reloj del frame para el pulso de la baliza nocturna.
  nowMs?: number;
  // Fase 8.3: factor de dibujo del selector "Tamano de aviones"
  // (1,0 real / 1,35 / 1,7). Escala silueta, deriva y sombra; las
  // miniaturas de la coleccion no lo pasan (escala propia, fija).
  sizeFactor?: number;
}

// Dibuja el avion y devuelve su ancla en pantalla (centro del modelo, con
// el realce aplicado): es el punto que ve el usuario, y se usa para la
// etiqueta y el hit-testing.
export function drawAircraftModel(
  ctx: CanvasRenderingContext2D,
  toScreen: ToScreen,
  x: number,
  y: number,
  a: AircraftLike,
  view: ViewState,
  opts: DrawAircraftOpts
): [number, number] {
  const spec = opts.livery.spec;
  const size = aircraftSize(a.type, a.category);
  const sizeF = opts.sizeFactor ?? 1;
  const L = size.length * sizeF;
  const S = size.span * sizeF;
  const boost = Math.max(1, 11 / Math.max(1, L * view.scale));
  const Ld = L * boost;
  const Sd = S * boost;
  const raise = view.tilt ? altitudeRaisePx(a.altFt, a.ground) : 0;
  const th = ((a.track ?? 0) * Math.PI) / 180;
  const fx = Math.sin(th), fy = Math.cos(th);
  const rx = Math.cos(th), ry = -Math.sin(th);
  const pt = (along: number, across: number, r = 0): [number, number] => {
    const [sx, sy] = toScreen(x + fx * along + rx * across, y + fy * along + ry * across);
    return [sx, sy - r];
  };
  const trace = (shape: [number, number][], r = 0, offX = 0, offY = 0) => {
    ctx.beginPath();
    shape.forEach(([al, ac], i) => {
      const [sx, sy] = pt(al * Ld, ac * Sd, r);
      if (i === 0) ctx.moveTo(sx + offX, sy + offY); else ctx.lineTo(sx + offX, sy + offY);
    });
    ctx.closePath();
  };
  const anchor = pt(0, 0, raise);
  const fuselage = opts.night && !opts.selected ? shade(spec.fuselageTop, -18) : spec.fuselageTop;
  const side = opts.night ? shade(spec.fuselageSide, -18) : spec.fuselageSide;

  // Sombra en el suelo (sin realce): mas lejos y suave si esta en el aire.
  const altFt = a.ground ? 0 : a.altFt ?? 0;
  const shX = a.ground ? 4 : 9 + Math.min(26, altFt / 350);
  const shY = a.ground ? 3 : 7 + Math.min(18, altFt / 500);
  trace(SILHOUETTE, 0, shX, shY);
  ctx.fillStyle = opts.night ? "rgba(0,0,0,0.35)" : "rgba(25,35,25,0.25)";
  ctx.fill();

  // Estabilizador trasero en color de cola (patron simplificado en cenital,
  // color pleno como base de la deriva en inclinada).
  trace(TAIL_SHAPE, raise);
  if (view.tilt) {
    ctx.fillStyle = spec.tailPrimary;
    ctx.fill();
  } else {
    ctx.save();
    trace(TAIL_SHAPE, raise);
    ctx.clip();
    const corners = [
      pt(-0.5 * Ld, -0.2 * Sd, raise),
      pt(-0.5 * Ld, 0.2 * Sd, raise),
      pt(-0.36 * Ld, -0.2 * Sd, raise),
      pt(-0.36 * Ld, 0.2 * Sd, raise),
    ];
    const xs = corners.map((c) => c[0]);
    const ys = corners.map((c) => c[1]);
    const bx = Math.min(...xs) - 2, by = Math.min(...ys) - 2;
    paintTailPattern(ctx, spec, bx, by, Math.max(...xs) - bx + 2, Math.max(...ys) - by + 2);
    ctx.restore();
  }

  // Fuselaje y alas
  trace(SILHOUETTE, raise);
  ctx.globalAlpha = a.ground ? 0.92 : 1;
  ctx.fillStyle = fuselage;
  ctx.fill();
  ctx.globalAlpha = 1;
  if (view.tilt) {
    // Sombreado cilindrico: banda inferior con el color de panza.
    ctx.save();
    trace(SILHOUETTE, raise);
    ctx.clip();
    trace(SILHOUETTE, raise, 0, Math.max(1.5, Sd * view.scale * boost * 0.045));
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = side;
    ctx.fill();
    ctx.restore();
    ctx.globalAlpha = 1;
  }
  ctx.lineWidth = opts.selected ? 2 : 1.1;
  ctx.strokeStyle = opts.selected ? "#b8860b" : "#1d2733";
  trace(SILHOUETTE, raise);
  ctx.stroke();

  // Cheatline: dos lineas a los lados del fuselaje.
  if (spec.cheatline) {
    ctx.strokeStyle = spec.cheatline;
    ctx.lineWidth = Math.max(1, Sd * view.scale * boost * 0.014);
    for (const sideSign of [-1, 1]) {
      ctx.beginPath();
      const [x1, y1] = pt(0.36 * Ld, sideSign * 0.052 * Sd, raise);
      const [x2, y2] = pt(-0.34 * Ld, sideSign * 0.05 * Sd, raise);
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }

  // Motores en color de livery (2 o 4 segun el tipo)
  const engines = a.type && FOUR_ENGINE.has(a.type.toUpperCase()) ? [-0.36, -0.19, 0.19, 0.36] : [-0.21, 0.21];
  for (const ac of engines) {
    const [sx, sy] = pt(0.0 * Ld, ac * Sd, raise);
    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(1.1, Sd * view.scale * 0.022 * boost), 0, Math.PI * 2);
    ctx.fillStyle = spec.engine;
    ctx.fill();
    ctx.lineWidth = 0.7;
    ctx.strokeStyle = "rgba(29,39,51,0.6)";
    ctx.stroke();
  }

  // Winglets en las puntas de ala
  ctx.fillStyle = spec.winglet;
  for (const sideSign of [-1, 1]) {
    const [sx, sy] = pt(0.0 * Ld, sideSign * 0.5 * Sd, raise);
    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(1, Sd * view.scale * 0.016 * boost), 0, Math.PI * 2);
    ctx.fill();
  }

  // Deriva vertical (solo inclinada): se levanta desde la cola con la
  // altura real de cola del tipo, pintada con el patron de la livery.
  if (view.tilt) {
    const finH = Math.max(3, size.tailHeight * sizeF * view.scale * boost * 0.95);
    const frontBase = pt(-0.335 * Ld, 0, raise);
    const rearBase = pt(-0.5 * Ld, 0, raise);
    const topFront: [number, number] = [frontBase[0] + finH * 0.34, frontBase[1] - finH];
    const topRear: [number, number] = [rearBase[0] + finH * 0.22, rearBase[1] - finH];
    ctx.beginPath();
    ctx.moveTo(rearBase[0], rearBase[1]);
    ctx.lineTo(frontBase[0], frontBase[1]);
    ctx.lineTo(topFront[0], topFront[1]);
    ctx.lineTo(topRear[0], topRear[1]);
    ctx.closePath();
    ctx.save();
    ctx.clip();
    const minX = Math.min(rearBase[0], frontBase[0], topFront[0], topRear[0]) - 1;
    const minY = Math.min(rearBase[1], frontBase[1], topFront[1], topRear[1]) - 1;
    const maxX = Math.max(rearBase[0], frontBase[0], topFront[0], topRear[0]) + 1;
    const maxY = Math.max(rearBase[1], frontBase[1], topFront[1], topRear[1]) + 1;
    paintTailPattern(ctx, spec, minX, minY, maxX - minX, maxY - minY);
    ctx.restore();
    ctx.beginPath();
    ctx.moveTo(rearBase[0], rearBase[1]);
    ctx.lineTo(frontBase[0], frontBase[1]);
    ctx.lineTo(topFront[0], topFront[1]);
    ctx.lineTo(topRear[0], topRear[1]);
    ctx.closePath();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(29,39,51,0.75)";
    ctx.stroke();
  }

  // Baliza anticollision nocturna (Fase 8.1): un punto rojo que pulsa
  // sobre el fuselaje, con la fase del avion (mismo patron puro que
  // usa el WebGL, lights.ts). Solo de noche y con el avion lo bastante
  // grande en pantalla; es el unico guiño de luces del motor 2D.
  if (opts.night && opts.nowMs != null && L * view.scale * boost >= 24) {
    if (beaconLit(opts.nowMs / 1000, phaseForId(a.hex))) {
      const [bx, by] = pt(0, 0, raise);
      ctx.beginPath();
      ctx.arc(bx, by - 2, 2.1, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,42,32,0.95)";
      ctx.fill();
    }
  }

  // Anillo de seleccion alrededor del modelo
  if (opts.selected) {
    const r = Math.max(Ld, Sd) * view.scale * 0.62;
    ctx.beginPath();
    ctx.ellipse(anchor[0], anchor[1], r, r * (view.tilt ? 0.55 : 1), 0, 0, Math.PI * 2);
    ctx.strokeStyle = "#ffd54a";
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  return anchor;
}

// Oscurece o aclara un color hex en pasos de -100..100 (para la noche).
export function shade(hex: string, amt: number): string {
  const n = parseInt(hex.slice(1), 16);
  if (Number.isNaN(n)) return hex;
  const f = (v: number) => Math.max(0, Math.min(255, v + amt));
  const to = (v: number) => f(v).toString(16).padStart(2, "0");
  return `#${to(n >> 16)}${to((n >> 8) & 255)}${to(n & 255)}`;
}

const GREY_SPEC: LiverySpec = {
  fuselageTop: "#c9ccd0",
  fuselageSide: "#a8adb3",
  belly: null,
  tailPrimary: "#9aa0a6",
  tailSecondary: "#c3c7cb",
  tailAccent: null,
  tailPattern: "solid",
  tailMotif: "plain",
  cheatline: null,
  engine: "#b4b9be",
  winglet: "#9aa0a6",
  titles: "#7c8288",
  titlesText: "",
  titlesSize: "classic",
};

// Miniatura para las tarjetas de la coleccion: el mismo dibujo del mapa, en
// cenital, con el tipo de ejemplo de la livery. Si grey, silueta gris de
// "todavia no vista".
export function paintLiveryPreview(
  canvas: HTMLCanvasElement,
  livery: Livery,
  grey: boolean
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);
  const size = aircraftSize(livery.exampleType, null);
  const scale = (Math.min(W, H) * 0.92) / Math.max(size.length, size.span);
  const view: ViewState = { cx: 0, cy: 0, scale, tilt: false };
  const toScreen: ToScreen = (x, y) => [W / 2 + x * scale, H / 2 - y * scale];
  const fake: AircraftLike = { type: livery.exampleType, category: null, track: 90, ground: true, altFt: 0 };
  const liv: Livery = grey ? { ...livery, spec: GREY_SPEC } : livery;
  try {
    drawAircraftModel(ctx, toScreen, 0, 0, fake, view, { selected: false, night: false, livery: liv });
  } catch {
    ctx.fillStyle = "#9aa0a6";
    ctx.beginPath();
    ctx.arc(W / 2, H / 2, 10, 0, Math.PI * 2);
    ctx.fill();
  }
}
