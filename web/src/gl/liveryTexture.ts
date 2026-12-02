// Texturas de livery para los modelos 3D (Fase 5, detalle ampliado en
// la Fase 8.1): se GENERAN en canvas a partir de los specs de la Fase 4
// (web/src/liveries.ts es la unica fuente de verdad, incluidas las 12
// especiales por matricula y la variacion de cola de Frontier por
// matricula). Nada se descarga: cada textura es procedural, se cachea
// por clave de livery + LOD y se libera al cambiar de aeropuerto.
//
// Dos resoluciones por LOD (Fase 8.1):
//  - SIMPLE: lateral 1024x256 y cola 512x512 (como la Fase 5).
//  - FULL: lateral 2048x512 y cola 1024x1024, con el detalle del perfil
//    del tipo: cabina con la forma de su familia (angular 737, banda
//    A320, raked 787, mascara A350), puertas segun el perfil (2 en
//    narrowbody, 4 en widebody, 5 en A380), DOS filas de ventanillas en
//    el A380, puerta de carga en cargueros, escape del APU, lineas de
//    las puertas del tren de morro y sombreado de paneles (corona
//    iluminada, panza en sombra). El dibujo se hace en un espacio logico
//    de 1024x256 / 512x512 con ctx.scale, asi el mismo codigo sirve
//    para las dos resoluciones y el FULL sale mas nitido.
//  - El techo del fuselaje va con color plano fuselageTop (material).
import * as THREE from "three";
import type { Livery, LiverySpec, TailMotif } from "../liveries";
import { TextureByteLedger, textureBytes } from "../perfBudget";
import type { CockpitStyle } from "./modelParams";
import type { Lod } from "./lod";

export interface LiveryTextureOpts {
  reg: string | null;
  cargo: boolean;
  // Fase 12.2: lado maximo de la textura lateral segun el escalon de
  // calidad (Media genera la FULL a 1024 en vez de 2048). Entra en la
  // clave: la misma livery a dos resoluciones no se pisa.
  sideCap?: number;
  // Fase 8.1: nivel de detalle y datos del perfil del tipo (opcionales:
  // sin perfil se dibuja la version generica de la Fase 5).
  lod?: Lod;
  deckRows?: number;
  cockpit?: CockpitStyle;
  windowPitchM?: number;
  doorFracs?: readonly number[];
}

// Clave de cache: la livery por defecto de una aerolinea comparte
// textura entre matriculas, SALVO cuando la matricula cambia la pintura
// (especiales REG:..., y Frontier cuya cola varia por avion). La Fase
// 8.1 suma el LOD y la firma del perfil (puertas/pisos/cabina): un
// A320 y un B789 de la misma aerolinea ya no comparten textura.
export function liveryTextureKey(livery: Livery, opts: LiveryTextureOpts): string {
  // Fase 10.1: jetBlue tambien varia por matricula (el mosaico de
  // cola cambia de variante por avion, como en la flota real).
  const regMatters = livery.special || livery.prefix === "FFT" || livery.prefix === "JBU";
  return [
    livery.id,
    regMatters ? (opts.reg ?? "").toUpperCase() : "",
    opts.cargo ? "cargo" : "pax",
    livery.spec.tailPrimary,
    livery.spec.fuselageTop,
    opts.lod ?? "simple",
    opts.sideCap ?? "",
    opts.deckRows ?? 1,
    opts.cockpit ?? "",
    (opts.doorFracs ?? []).join(","),
  ].join("|");
}

// Cantidad de ventanillas de la banda lateral segun el largo del fuselaje
// (paso real ~0,76 m sobre el 62% central del avion). Funcion pura.
export function windowsAcross(lengthM: number, pitchM = 0.76, cap = 90): number {
  const usable = lengthM * 0.62;
  return Math.max(8, Math.min(cap, Math.round(usable / Math.max(0.3, pitchM))));
}

// Patron determinista de ventanillas ENCENDIDAS de noche (Fase 10):
// misma semilla (matricula; si no hay, la livery), mismo patron,
// siempre. No es un sorteo ventanilla a ventanilla: las luces de cabina
// van por grupos (secciones de cabina encendidas o a oscuras), asi que
// el generador alterna rachas con probabilidad de corte ~0,22 y despues
// corrige los extremos para que la fraccion encendida quede en una
// banda realista (nunca todas, nunca ninguna).
export function litWindowPattern(seed: string, count: number): boolean[] {
  if (count <= 0) return [];
  let h = 2166136261; // FNV-1a, igual que phaseForId
  const s = (seed ?? "").toUpperCase();
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
  const out: boolean[] = [];
  let lit = next() > 0.4;
  for (let i = 0; i < count; i++) {
    if (next() < 0.22) lit = !lit;
    out.push(lit);
  }
  let litCount = out.reduce((a, b) => a + (b ? 1 : 0), 0);
  if (count >= 8) {
    if (litCount > count * 0.85) {
      for (let i = 0; i < count && litCount > count * 0.7; i += 2) {
        if (out[i]) { out[i] = false; litCount--; }
      }
    }
    if (litCount < count * 0.2) {
      for (let i = 0; i < count && litCount < count * 0.4; i += 2) {
        if (!out[i]) { out[i] = true; litCount++; }
      }
    }
  }
  return out;
}

// Canvas emisivo nocturno (Fase 10): negro puro con las ventanillas
// encendidas en calido, en el MISMO espacio logico 1024x256 de la
// textura lateral, asi el mapa emisivo cae exactamente sobre las
// ventanillas diurnas. Resolucion fisica mitad que el FULL diurno: el
// brillo no necesita mas. Los cargueros quedan negros (sin cabina).
export function makeNightCanvas(
  livery: Livery,
  opts: LiveryTextureOpts & { lengthM: number }
): HTMLCanvasElement {
  const [c, ctx] = makeCanvas(1024, 256);
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, 1024, 256);
  if (opts.cargo) return c;
  const seed = (opts.reg ?? "").toUpperCase() || livery.id;
  const n = windowsAcross(opts.lengthM, opts.windowPitchM ?? 0.76, 120);
  const x0 = 150;
  const x1 = 868;
  const drawRow = (pattern: boolean[], winY: number, w: number, hgt: number, r: number) => {
    for (let i = 0; i < n; i++) {
      if (!pattern[i]) continue;
      const x = x0 + ((x1 - x0) * i) / Math.max(1, n - 1);
      // Halo suave + nucleo calido con variacion leve por ventanilla.
      ctx.fillStyle = "rgba(255,166,88,0.28)";
      roundRect(ctx, x - 2, winY - 2, w + 4, hgt + 4, r + 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255,${178 + ((i * 37) % 22)},110,0.96)`;
      roundRect(ctx, x, winY, w, hgt, r);
      ctx.fill();
    }
  };
  drawRow(litWindowPattern(seed, n), 92, 10, 15, 4);
  if ((opts.deckRows ?? 1) >= 2) {
    drawRow(litWindowPattern(`${seed}#upper`, n), 92 - 38, 8, 11, 3);
  }
  return c;
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const ctx = c.getContext("2d");
  if (!ctx) throw new Error("canvas 2d no disponible para texturas de livery");
  return [c, ctx];
}

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number, y: number, w: number, h: number, r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Cabina segun la familia (Fase 8.1): el rasgo que mas separa a un 737
// de un A320 de frente-lado. Se dibuja en el espacio logico 1024x256,
// morro a la derecha.
function drawCockpit(ctx: CanvasRenderingContext2D, style: CockpitStyle) {
  ctx.fillStyle = "#101a24";
  const panel = (x: number, y: number, w: number, h: number, rot: number, r = 4) => {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    roundRect(ctx, 0, 0, w, h, r);
    ctx.fill();
    ctx.restore();
  };
  switch (style) {
    case "angular": // 737: paneles angulosos, inclinados hacia adelante
      for (let i = 0; i < 4; i++) panel(934 + i * 19, 76 - i * 2, 14, 21, 0.5);
      break;
    case "raked": // 787: paneles grandes y muy barridos
      for (let i = 0; i < 4; i++) panel(928 + i * 21, 72 - i * 3, 17, 24, 0.62);
      break;
    case "mask": // A350: banda negra continua tipo gafas de sol
      ctx.beginPath();
      ctx.moveTo(918, 66);
      ctx.lineTo(1006, 74);
      ctx.lineTo(1002, 100);
      ctx.lineTo(926, 96);
      ctx.quadraticCurveTo(914, 82, 918, 66);
      ctx.closePath();
      ctx.fill();
      break;
    case "small": // CRJ: ventanillas chicas y altas
      for (let i = 0; i < 3; i++) panel(950 + i * 17, 70, 12, 16, 0.3);
      break;
    case "band": // A320 y widebody Airbus/Boeing clasicos: banda curva
      for (let i = 0; i < 4; i++) panel(938 + i * 19, 74 - Math.abs(i - 1.5) * -2, 15, 20, 0.34);
      break;
    case "rounded":
    default:
      for (let i = 0; i < 3; i++) panel(952 + i * 20, 74, 15, 20, 0.32);
      break;
  }
}

// Textura lateral del fuselaje. El morro va a la DERECHA (+x de textura).
export function makeSideCanvas(
  livery: Livery,
  opts: LiveryTextureOpts & { lengthM: number }
): HTMLCanvasElement {
  const spec = livery.spec;
  const full = (opts.lod ?? "simple") === "full";
  const W = Math.min(full ? 2048 : 1024, opts.sideCap ?? 2048);
  const H = W / 4;
  const [c, ctx] = makeCanvas(W, H);
  ctx.scale(W / 1024, H / 256);
  // Fondo: lado del fuselaje con degradado hacia el techo (arriba) y la
  // panza (abajo), para sugerir el cilindro en la banda plana. La
  // panza usa su color propio cuando el diseno real la diferencia
  // (Fase 10.1: BA y jetBlue la llevan azul, KLM tambien); si no, la
  // sombra clasica de la cara lateral.
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, spec.fuselageTop);
  grad.addColorStop(0.35, spec.fuselageSide);
  grad.addColorStop(0.85, spec.fuselageSide);
  grad.addColorStop(1, spec.belly ?? shade(spec.fuselageSide, 0.82));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 256);
  // Corona iluminada y panza en sombra (sombreado de paneles, Fase 8.1)
  const crown = ctx.createLinearGradient(0, 0, 0, 46);
  crown.addColorStop(0, "rgba(255,255,255,0.13)");
  crown.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = crown;
  ctx.fillRect(0, 0, 1024, 46);
  const belly = ctx.createLinearGradient(0, 208, 0, 256);
  belly.addColorStop(0, "rgba(10,16,22,0)");
  belly.addColorStop(1, "rgba(10,16,22,0.16)");
  ctx.fillStyle = belly;
  ctx.fillRect(0, 208, 1024, 48);
  if (full) {
    // Lineas de panel verticales muy sutiles y una longitudinal.
    ctx.strokeStyle = "rgba(20,28,36,0.05)";
    ctx.lineWidth = 1.4;
    for (let x = 96; x < 1000; x += 128) {
      ctx.beginPath();
      ctx.moveTo(x, 18);
      ctx.lineTo(x, 238);
      ctx.stroke();
    }
    ctx.strokeStyle = "rgba(20,28,36,0.04)";
    ctx.beginPath();
    ctx.moveTo(30, 152);
    ctx.lineTo(1000, 152);
    ctx.stroke();
  }

  const winY = 92; // linea de ventanillas
  if (spec.cheatline) {
    ctx.fillStyle = spec.cheatline;
    ctx.fillRect(0, winY - 7, 1024, 30);
  }

  // Puertas segun el perfil del tipo (contorno): narrowbody 2, widebody
  // 4, A380 5. Sin perfil, las dos clasicas de la Fase 5.
  const doors = opts.doorFracs && opts.doorFracs.length ? opts.doorFracs : [0.1, 0.86];
  ctx.strokeStyle = "rgba(20,28,36,0.4)";
  ctx.lineWidth = 2.5;
  for (const f of doors) {
    roundRect(ctx, f * 1024 - 15, 62, 30, 128, 9);
    ctx.stroke();
  }

  if (!opts.cargo) {
    // Ventanillas individuales (paso del perfil; 787/A350 mas grandes)
    const n = windowsAcross(opts.lengthM, opts.windowPitchM ?? 0.76, full ? 120 : 90);
    const x0 = 150;
    const x1 = 868;
    ctx.fillStyle = "#15222e";
    for (let i = 0; i < n; i++) {
      const x = x0 + ((x1 - x0) * i) / Math.max(1, n - 1);
      roundRect(ctx, x, winY, 10, 15, 4);
      ctx.fill();
    }
    // Segunda fila (piso superior del A380), mas chica y mas alta.
    if ((opts.deckRows ?? 1) >= 2) {
      for (let i = 0; i < n; i++) {
        const x = x0 + ((x1 - x0) * i) / Math.max(1, n - 1);
        roundRect(ctx, x, winY - 38, 8, 11, 3);
        ctx.fill();
      }
    }
    // Cabina con la forma de la familia
    drawCockpit(ctx, opts.cockpit ?? "rounded");
  } else {
    // Carguero: puerta de carga trasera con contorno punteado (Fase 8.1)
    ctx.save();
    ctx.strokeStyle = "rgba(20,28,36,0.45)";
    ctx.lineWidth = 2.5;
    ctx.setLineDash([10, 7]);
    roundRect(ctx, 545, 58, 330, 136, 6);
    ctx.stroke();
    ctx.restore();
  }

  // Escape del APU en el cono de cola y puertas del tren de morro.
  ctx.fillStyle = "rgba(15,20,26,0.55)";
  roundRect(ctx, 6, 148, 26, 13, 4);
  ctx.fill();
  ctx.strokeStyle = "rgba(20,28,36,0.3)";
  ctx.lineWidth = 1.8;
  for (const gx of [902, 916]) {
    ctx.beginPath();
    ctx.moveTo(gx, 208);
    ctx.lineTo(gx, 242);
    ctx.stroke();
  }

  // Titulos de la aerolinea al frente, con el texto TAL COMO va
  // pintado en el avion real (spec.titlesText: "United", "jetBlue",
  // "Southwest"...) y el tamano de la marca (billboard = gigantes
  // estilo Spirit/Frontier/Southwest; classic = contenidos). Sin
  // texto declarado (la generica) no se pinta nada. En cargo, el
  // mismo texto en mayusculas, grande y centrado.
  const titlesText = spec.titlesText;
  if (titlesText) {
    ctx.fillStyle = spec.titles;
    ctx.textBaseline = "alphabetic";
    if (opts.cargo) {
      ctx.font = "700 92px system-ui, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(titlesText.toUpperCase(), 512, 150);
    } else if (spec.titlesSize === "billboard") {
      ctx.font = "700 88px system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(titlesText, 140, 84);
    } else {
      ctx.font = "700 54px system-ui, sans-serif";
      ctx.textAlign = "left";
      ctx.fillText(titlesText, 148, 64);
    }
  }

  // Matricula atras, abajo, junto a la puerta trasera
  if (opts.reg) {
    ctx.font = "600 30px system-ui, sans-serif";
    ctx.textAlign = "right";
    ctx.fillStyle = spec.titles;
    ctx.globalAlpha = 0.85;
    ctx.fillText(opts.reg.toUpperCase(), 1000, 224);
    ctx.globalAlpha = 1;
  }
  // Detalle de bandera junto a la matricula (rectangulo bicolor simple)
  ctx.fillStyle = spec.tailSecondary;
  ctx.fillRect(958, 176, 42, 10);
  ctx.fillStyle = spec.tailPrimary;
  ctx.fillRect(958, 186, 42, 10);
  return c;
}
// Textura de la deriva vertical. FULL la genera a 1024x1024 (Fase
// 8.1); el dibujo vive en espacio 512x512. El borde de ataque va a
// la izquierda.
//
// Fase 10.1: el dibujo es por MOTIVO (spec.tailMotif): cada marca con
// su diseno real como rutina procedural parametrizada por la paleta
// del spec (primario/secundario/acento). Son homenajes geometricos
// dibujados por codigo propio desde los colores y la idea de cada
// diseno (el globo de United, el widget de Delta, el mosaico de
// jetBlue...), no copias de arte de nadie. El registro es cerrado:
// un motivo desconocido cae a "two-tone" en tailMotifFor, y un test
// garantiza que toda spec de la tabla declara un motivo del registro.
type MotifCtx = CanvasRenderingContext2D;
type MotifFn = (ctx: MotifCtx, spec: LiverySpec, seed: number) => void;

function motifSeed(key: string): number {
  let h = 2166136261;
  const s = key.toUpperCase();
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function motifRnd(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fillBase(ctx: MotifCtx, color: string): void {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 512, 512);
}

// Banda fluida (bezier) de (x0,y0) a (x1,y1) con grosor variable: el
// trazo comun de varias colas (cintas, franjas, auroras).
function flowBand(
  ctx: MotifCtx, color: string,
  yBase: number, yEnd: number, thickness: number, alpha = 1
): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(0, yBase);
  ctx.bezierCurveTo(170, yBase - 60, 340, yEnd + 40, 512, yEnd);
  ctx.lineTo(512, yEnd + thickness);
  ctx.bezierCurveTo(340, yEnd + 40 + thickness, 170, yBase - 60 + thickness, 0, yBase + thickness);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

export const TAIL_MOTIFS: Record<TailMotif, MotifFn> = {
  plain: (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
  },

  "two-tone": (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.fillStyle = spec.tailSecondary;
    ctx.beginPath();
    ctx.moveTo(0, 360);
    ctx.lineTo(512, 250);
    ctx.lineTo(512, 512);
    ctx.lineTo(0, 512);
    ctx.closePath();
    ctx.fill();
  },

  "stripe-band": (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.fillStyle = spec.tailSecondary;
    ctx.beginPath();
    ctx.moveTo(0, 330);
    ctx.lineTo(512, 210);
    ctx.lineTo(512, 330);
    ctx.lineTo(0, 450);
    ctx.closePath();
    ctx.fill();
  },

  waves: (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.fillStyle = spec.tailSecondary;
    for (let i = 0; i < 3; i++) {
      ctx.beginPath();
      const y0 = 300 + i * 70;
      ctx.moveTo(0, y0);
      ctx.bezierCurveTo(150, y0 - 70, 330, y0 + 70, 512, y0 - 20);
      ctx.lineTo(512, 512);
      ctx.lineTo(0, 512);
      ctx.closePath();
      ctx.globalAlpha = 0.55 - i * 0.13;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  },

  globe: (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.strokeStyle = spec.tailSecondary;
    ctx.lineWidth = 13;
    ctx.beginPath();
    ctx.arc(256, 250, 150, 0, Math.PI * 2);
    ctx.stroke();
    for (const rx of [58, 108]) {
      ctx.beginPath();
      ctx.ellipse(256, 250, rx, 150, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(106, 250);
    ctx.lineTo(406, 250);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(130, 160);
    ctx.lineTo(382, 160);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(130, 340);
    ctx.lineTo(382, 340);
    ctx.stroke();
  },

  // American: cola clara con las franjas de la bandera fluyendo
  // (roja y azul, curvas hacia el borde de salida).
  "flag-stripes": (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    flowBand(ctx, spec.tailAccent ?? "#004b8d", 400, 210, 64);
    flowBand(ctx, spec.tailSecondary, 300, 130, 64);
    flowBand(ctx, "#f4f4f0", 350, 170, 30, 0.9);
  },

  // Delta: el widget, triangulo rojo sobre triangulo azul claro,
  // sobre el azul oscuro de la marca.
  widget: (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.fillStyle = spec.tailAccent ?? spec.tailSecondary;
    ctx.beginPath();
    ctx.moveTo(256, 190);
    ctx.lineTo(420, 430);
    ctx.lineTo(92, 430);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = spec.tailSecondary;
    ctx.beginPath();
    ctx.moveTo(256, 96);
    ctx.lineTo(372, 268);
    ctx.lineTo(140, 268);
    ctx.closePath();
    ctx.fill();
  },

  // jetBlue: mosaico de cuadrados en la paleta de la marca; la
  // semilla (matricula) cambia la variante, como en la flota real.
  mosaic: (ctx, spec, seed) => {
    fillBase(ctx, spec.tailPrimary);
    const palette = [
      spec.tailSecondary,
      spec.tailAccent ?? "#7ac74f",
      "#8fd0f5",
      "#f58220",
      "#ffd200",
    ];
    const rnd = motifRnd(seed);
    const cell = 512 / 6;
    for (let gy = 0; gy < 6; gy++) {
      for (let gx = 0; gx < 6; gx++) {
        const r = rnd();
        if (r < 0.34) continue; // queda el azul de base
        ctx.fillStyle = palette[Math.floor(rnd() * palette.length)];
        ctx.globalAlpha = 0.75 + rnd() * 0.25;
        ctx.fillRect(gx * cell + 3, gy * cell + 3, cell - 6, cell - 6);
      }
    }
    ctx.globalAlpha = 1;
  },

  // Southwest: azul canon con las franjas amarilla/naranja/roja
  // fluyendo y el corazon tricolor en el centro.
  "heart-stripes": (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    flowBand(ctx, spec.tailSecondary, 430, 250, 52);
    flowBand(ctx, "#f26522", 380, 205, 48);
    flowBand(ctx, spec.tailAccent ?? "#d5152e", 330, 160, 46);
    // Corazon: dos arcos y una punta, relleno por franjas.
    const heart = new Path2D();
    heart.moveTo(256, 300);
    heart.bezierCurveTo(120, 190, 150, 70, 256, 120);
    heart.bezierCurveTo(362, 70, 392, 190, 256, 300);
    ctx.save();
    ctx.clip(heart);
    ctx.fillStyle = spec.tailSecondary;
    ctx.fillRect(110, 60, 300, 82);
    ctx.fillStyle = "#f26522";
    ctx.fillRect(110, 142, 300, 82);
    ctx.fillStyle = spec.tailAccent ?? "#d5152e";
    ctx.fillRect(110, 224, 300, 90);
    ctx.restore();
  },

  // Alaska: homenaje geometrico abstracto al rostro nativo (arcos
  // concentricos y un ojo), nunca una copia trazada.
  "native-face": (ctx, spec) => {
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, spec.tailPrimary);
    g.addColorStop(1, shade(spec.tailPrimary, 0.62));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    ctx.strokeStyle = spec.tailSecondary;
    ctx.lineWidth = 24;
    ctx.beginPath();
    ctx.arc(256, 268, 148, Math.PI * 0.95, Math.PI * 1.95);
    ctx.stroke();
    ctx.strokeStyle = spec.tailAccent ?? spec.tailSecondary;
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.arc(256, 268, 108, Math.PI * 1.05, Math.PI * 1.85);
    ctx.stroke();
    ctx.fillStyle = spec.tailSecondary;
    ctx.beginPath();
    ctx.arc(206, 218, 17, 0, Math.PI * 2);
    ctx.fill();
    flowBand(ctx, spec.tailAccent ?? "#7fb069", 452, 400, 60, 0.8);
  },

  // Frontier: campo de cielo con nubes y una silueta oscura abajo;
  // el color del campo hereda el corrimiento de tono por matricula
  // de la Fase 4 (cada avion, su "animal": aca, su campo).
  "animal-field": (ctx, spec) => {
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, "#eaf4fb");
    g.addColorStop(0.55, "#bcd8ea");
    g.addColorStop(1, spec.tailPrimary);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 512, 512);
    ctx.fillStyle = "rgba(255,255,255,0.75)";
    for (const [x, y, r] of [[120, 130, 52], [330, 90, 66], [430, 170, 44]] as const) {
      ctx.beginPath();
      ctx.ellipse(x, y, r, r * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = "rgba(18,28,38,0.88)";
    ctx.beginPath();
    ctx.moveTo(0, 512);
    ctx.lineTo(0, 428);
    ctx.bezierCurveTo(140, 372, 240, 452, 360, 402);
    ctx.bezierCurveTo(430, 376, 480, 408, 512, 392);
    ctx.lineTo(512, 512);
    ctx.closePath();
    ctx.fill();
  },

  // Spirit: amarillo pleno con las bandas negras diagonales.
  "spirit-stripes": (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.fillStyle = spec.tailSecondary;
    ctx.save();
    ctx.translate(256, 256);
    ctx.rotate(-0.5);
    ctx.fillRect(-360, 30, 720, 74);
    ctx.fillRect(-360, 150, 720, 40);
    ctx.restore();
    ctx.fillStyle = "rgba(120,120,120,0.55)";
    ctx.save();
    ctx.translate(256, 256);
    ctx.rotate(-0.5);
    ctx.fillRect(-360, 112, 720, 16);
    ctx.restore();
  },

  // British Airways: la cinta Speedmarque, roja y azul fluyendo
  // sobre blanco.
  ribbon: (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    flowBand(ctx, spec.tailAccent ?? "#075aaa", 372, 218, 66);
    flowBand(ctx, spec.tailSecondary, 300, 150, 62);
  },

  // Lufthansa: anillo blanco con la grulla abstracta (arco y trazo).
  "crane-circle": (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.strokeStyle = spec.tailSecondary;
    ctx.lineWidth = 17;
    ctx.beginPath();
    ctx.arc(256, 256, 152, 0, Math.PI * 2);
    ctx.stroke();
    ctx.lineWidth = 15;
    ctx.beginPath();
    ctx.arc(232, 268, 86, Math.PI * 1.15, Math.PI * 1.95);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(196, 306);
    ctx.quadraticCurveTo(282, 268, 330, 190);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(300, 322);
    ctx.lineTo(352, 322);
    ctx.stroke();
  },

  // JAL: el disco rojo tsurumaru con el arco blanco de la grulla.
  "crane-disc": (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.fillStyle = spec.tailSecondary;
    ctx.beginPath();
    ctx.arc(256, 256, 148, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = spec.tailPrimary;
    ctx.lineWidth = 21;
    ctx.beginPath();
    ctx.arc(238, 272, 92, Math.PI * 1.1, Math.PI * 2.0);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(210, 300);
    ctx.quadraticCurveTo(300, 262, 344, 196);
    ctx.stroke();
  },

  // Air France: blanco con banda azul abajo y franja roja diagonal.
  "af-stripes": (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.fillStyle = spec.tailSecondary;
    ctx.fillRect(0, 428, 512, 84);
    ctx.fillStyle = spec.tailAccent ?? "#e2001a";
    ctx.save();
    ctx.translate(256, 256);
    ctx.rotate(-0.42);
    ctx.fillRect(-360, -30, 720, 52);
    ctx.restore();
  },

  // KLM: la corona blanca sobre el azul de la marca.
  crown: (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.fillStyle = spec.tailSecondary;
    ctx.beginPath();
    ctx.moveTo(146, 300);
    ctx.lineTo(146, 196);
    ctx.lineTo(208, 248);
    ctx.lineTo(256, 168);
    ctx.lineTo(304, 248);
    ctx.lineTo(366, 196);
    ctx.lineTo(366, 300);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(146, 322, 220, 26);
    for (const x of [146, 256, 366]) {
      ctx.beginPath();
      ctx.arc(x, 182, 15, 0, Math.PI * 2);
      ctx.fill();
    }
  },

  // Aer Lingus: el trebol (tres circulos y tallo) en verde claro.
  shamrock: (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.fillStyle = spec.tailSecondary;
    for (const [x, y] of [[256, 178], [196, 268], [316, 268]] as const) {
      ctx.beginPath();
      ctx.arc(x, y, 52, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = spec.tailSecondary;
    ctx.lineWidth = 17;
    ctx.beginPath();
    ctx.moveTo(256, 290);
    ctx.quadraticCurveTo(268, 360, 316, 402);
    ctx.stroke();
  },

  // Swiss: la cruz blanca sobre rojo.
  cross: (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.fillStyle = spec.tailSecondary;
    ctx.fillRect(216, 116, 80, 280);
    ctx.fillRect(116, 216, 280, 80);
  },

  // Air Canada: la hoja de arce roja estilizada sobre negro.
  maple: (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.fillStyle = spec.tailSecondary;
    const cx = 256, cy = 246;
    const spikes: [number, number][] = [
      [0, -118], [26, -64], [66, -92], [62, -34], [112, -44], [76, 6],
      [108, 22], [52, 40], [58, 96], [18, 62], [0, 104], [-18, 62],
      [-58, 96], [-52, 40], [-108, 22], [-76, 6], [-112, -44], [-62, -34],
      [-66, -92], [-26, -64],
    ];
    ctx.beginPath();
    spikes.forEach(([dx, dy], i) => {
      if (i === 0) ctx.moveTo(cx + dx, cy + dy);
      else ctx.lineTo(cx + dx, cy + dy);
    });
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(cx - 9, cy + 96, 18, 62);
  },

  // Turkish: media luna blanca y estrella sobre rojo.
  crescent: (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.fillStyle = spec.tailSecondary;
    ctx.beginPath();
    ctx.arc(238, 256, 128, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = spec.tailPrimary;
    ctx.beginPath();
    ctx.arc(282, 256, 104, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = spec.tailSecondary;
    ctx.beginPath();
    ctx.arc(402, 256, 17, 0, Math.PI * 2);
    ctx.fill();
  },

  // Korean: el taegeuk (circulo rojo/azul con curva en S).
  taegeuk: (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    const red = spec.tailSecondary;
    const blue = spec.tailAccent ?? "#0047a0";
    ctx.save();
    ctx.beginPath();
    ctx.arc(256, 256, 142, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = blue;
    ctx.fillRect(114, 114, 284, 284);
    ctx.fillStyle = red;
    ctx.fillRect(114, 114, 284, 142);
    ctx.beginPath();
    ctx.arc(185, 256, 71, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = blue;
    ctx.beginPath();
    ctx.arc(327, 256, 71, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  },

  // Emirates: la bandera (verde/blanco/negro con franja roja al
  // borde de ataque).
  "uae-flag": (ctx, spec) => {
    ctx.fillStyle = spec.tailPrimary;
    ctx.fillRect(0, 0, 512, 171);
    ctx.fillStyle = "#f4f4f0";
    ctx.fillRect(0, 171, 512, 170);
    ctx.fillStyle = spec.tailAccent ?? "#111111";
    ctx.fillRect(0, 341, 512, 171);
    ctx.fillStyle = spec.tailSecondary;
    ctx.fillRect(0, 0, 128, 512);
  },

  // Ethiopian: las tres bandas de la bandera.
  "tri-band": (ctx, spec) => {
    ctx.fillStyle = spec.tailPrimary;
    ctx.fillRect(0, 0, 512, 171);
    ctx.fillStyle = spec.tailSecondary;
    ctx.fillRect(0, 171, 512, 170);
    ctx.fillStyle = spec.tailAccent ?? spec.tailPrimary;
    ctx.fillRect(0, 341, 512, 171);
  },

  // Icelandair: la banda aurora (amarilla a blanca) sobre azul.
  aurora: (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    flowBand(ctx, spec.tailSecondary, 380, 210, 58, 0.95);
    flowBand(ctx, spec.tailAccent ?? "#ffffff", 322, 168, 30, 0.85);
  },

  // Qatar: el oryx abstracto (cuernos curvos y cabeza) en blanco
  // sobre el burdeos de la marca.
  oryx: (ctx, spec) => {
    fillBase(ctx, spec.tailPrimary);
    ctx.strokeStyle = spec.tailSecondary;
    ctx.lineWidth = 15;
    for (const s of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(256 + s * 26, 300);
      ctx.quadraticCurveTo(256 + s * 96, 190, 256 + s * 62, 66);
      ctx.stroke();
    }
    ctx.fillStyle = spec.tailSecondary;
    ctx.beginPath();
    ctx.moveTo(256, 392);
    ctx.lineTo(214, 268);
    ctx.lineTo(298, 268);
    ctx.closePath();
    ctx.fill();
  },
};

export const TAIL_MOTIF_IDS = Object.keys(TAIL_MOTIFS) as TailMotif[];

// Motivo efectivo de una spec: el declarado si existe en el registro;
// cualquier id desconocido cae a "two-tone" (el render nunca falla
// por un motivo; el test de specs es el que grita).
export function tailMotifFor(spec: LiverySpec): TailMotif {
  const m = spec.tailMotif as TailMotif;
  return Object.prototype.hasOwnProperty.call(TAIL_MOTIFS, m) ? m : "two-tone";
}

export function makeTailCanvas(
  livery: Livery,
  lod: Lod = "simple",
  seedKey?: string | null,
  sideCap?: number
): HTMLCanvasElement {
  const spec = livery.spec;
  // Fase 12.2: la cola acompana al capado lateral (mitad de lado).
  const S = Math.min(lod === "full" ? 1024 : 512, Math.floor((sideCap ?? 2048) / 2));
  const [c, ctx] = makeCanvas(S, S);
  ctx.scale(S / 512, S / 512);
  const seed = motifSeed(seedKey || livery.reg || livery.id);
  TAIL_MOTIFS[tailMotifFor(spec)](ctx, spec, seed);
  // Sombra suave en el borde de ataque
  const edge = ctx.createLinearGradient(0, 0, 70, 0);
  edge.addColorStop(0, "rgba(0,0,0,0.25)");
  edge.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = edge;
  ctx.fillRect(0, 0, 70, 512);
  return c;
}

function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  if (Number.isNaN(n)) return hex;
  const r = Math.round(((n >> 16) & 255) * k);
  const g = Math.round(((n >> 8) & 255) * k);
  const b = Math.round((n & 255) * k);
  return `rgb(${r},${g},${b})`;
}

export interface LiveryTextures {
  side: THREE.CanvasTexture;
  tail: THREE.CanvasTexture;
}

// Tope de la cache de emisivos nocturnos (Fase 10): la clave incluye
// la matricula, asi que sin tope crecería con cada avion distinto que
// pasa por la escena. Al superarlo se libera la mas vieja (FIFO); si
// un material la sigue referenciando, three la vuelve a subir desde el
// canvas al reusarla.
export const NIGHT_CACHE_CAP = 48;

// Cache de texturas por clave de livery + LOD: las variantes FULL (2048)
// solo se generan cuando un avion en FULL las pide; todas se liberan
// con disposeAll al cambiar de aeropuerto.
//
// Fase 12.2: la cache principal NO tenia tope (solo la nocturna, con
// su FIFO de 48): cada entrada FULL cuesta ~10,7 MB de GPU con
// mipmaps (lateral 2048x512 + cola 1024x1024) y las claves por
// matricula de las especiales/Frontier/jetBlue hacen crecer el
// conjunto sin limite en una sesion larga. Ahora TODO (lateral, cola
// y emisivo nocturno) se contabiliza en bytes en un solo libro LRU
// (perfBudget.TextureByteLedger) con el presupuesto del escalon
// (textureCacheMB: 128/96/48). Desalojar una textura que un material
// vivo sigue referenciando es seguro: three la vuelve a subir desde
// el canvas (el canvas no se libera con dispose, solo la copia GPU).
export class LiveryTextureCache {
  private map = new Map<string, LiveryTextures>();
  private nightMap = new Map<string, THREE.CanvasTexture>();
  private ledger = new TextureByteLedger();

  // Presupuesto vigente en MB (lo aplica el renderer al cambiar el
  // escalon). Bajarlo desaloja de inmediato lo que sobra.
  setBudgetMB(mb: number): void {
    for (const key of this.ledger.setCapMB(mb)) this.disposeKey(key);
  }

  get budgetMB(): number {
    return this.ledger.capMB;
  }

  get totalBytes(): number {
    return this.ledger.totalBytes;
  }

  private disposeKey(key: string): void {
    if (key.startsWith("n:")) {
      const nk = key.slice(2);
      this.nightMap.get(nk)?.dispose();
      this.nightMap.delete(nk);
      return;
    }
    const t = this.map.get(key);
    if (t) {
      t.side.dispose();
      t.tail.dispose();
      this.map.delete(key);
    }
  }

  private static canvasBytes(tex: THREE.CanvasTexture): number {
    const img = tex.image as { width?: number; height?: number } | undefined;
    return textureBytes(img?.width ?? 0, img?.height ?? 0);
  }

  get(livery: Livery, opts: LiveryTextureOpts & { lengthM: number }): LiveryTextures {
    const key = liveryTextureKey(livery, opts);
    const hit = this.map.get(key);
    if (hit) {
      this.ledger.touch(key);
      return hit;
    }
    const full = (opts.lod ?? "simple") === "full";
    const side = new THREE.CanvasTexture(makeSideCanvas(livery, opts));
    side.colorSpace = THREE.SRGBColorSpace;
    side.anisotropy = full ? 8 : 4;
    const tail = new THREE.CanvasTexture(
      makeTailCanvas(livery, opts.lod ?? "simple", opts.reg ?? livery.reg, opts.sideCap)
    );
    tail.colorSpace = THREE.SRGBColorSpace;
    tail.anisotropy = full ? 8 : 4;
    const out = { side, tail };
    this.map.set(key, out);
    const bytes =
      LiveryTextureCache.canvasBytes(side) + LiveryTextureCache.canvasBytes(tail);
    for (const evicted of this.ledger.add(key, bytes)) {
      if (evicted !== key) this.disposeKey(evicted);
    }
    return out;
  }

  // Emisivo nocturno por avion (Fase 10): la semilla es la matricula
  // (o la livery si no hay), asi dos aviones de la misma aerolinea no
  // comparten patron de ventanillas encendidas.
  getNight(livery: Livery, opts: LiveryTextureOpts & { lengthM: number }): THREE.CanvasTexture {
    const seed = (opts.reg ?? "").toUpperCase() || livery.id;
    const key = `${liveryTextureKey(livery, opts)}|night|${seed}`;
    const hit = this.nightMap.get(key);
    if (hit) {
      this.ledger.touch(`n:${key}`);
      return hit;
    }
    const tex = new THREE.CanvasTexture(makeNightCanvas(livery, opts));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.nightMap.set(key, tex);
    const evicted = this.ledger.add(`n:${key}`, LiveryTextureCache.canvasBytes(tex));
    for (const k of evicted) {
      if (k !== `n:${key}`) this.disposeKey(k);
    }
    // Guarda historica por cantidad, ademas del presupuesto en bytes.
    if (this.nightMap.size > NIGHT_CACHE_CAP) {
      const oldest = this.nightMap.keys().next().value as string;
      this.ledger.remove(`n:${oldest}`);
      this.nightMap.get(oldest)?.dispose();
      this.nightMap.delete(oldest);
    }
    return tex;
  }

  get size(): number {
    return this.map.size;
  }

  get nightSize(): number {
    return this.nightMap.size;
  }

  disposeAll(): void {
    for (const t of this.map.values()) {
      t.side.dispose();
      t.tail.dispose();
    }
    this.map.clear();
    for (const t of this.nightMap.values()) t.dispose();
    this.nightMap.clear();
    this.ledger.clear();
  }
}
