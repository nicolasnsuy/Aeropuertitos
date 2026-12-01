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
import type { Livery } from "../liveries";
import type { CockpitStyle } from "./modelParams";
import type { Lod } from "./lod";

export interface LiveryTextureOpts {
  reg: string | null;
  cargo: boolean;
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
  const regMatters = livery.special || livery.prefix === "FFT";
  return [
    livery.id,
    regMatters ? (opts.reg ?? "").toUpperCase() : "",
    opts.cargo ? "cargo" : "pax",
    livery.spec.tailPrimary,
    livery.spec.fuselageTop,
    opts.lod ?? "simple",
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
  const W = full ? 2048 : 1024;
  const H = full ? 512 : 256;
  const [c, ctx] = makeCanvas(W, H);
  ctx.scale(W / 1024, H / 256);
  // Fondo: lado del fuselaje con degradado hacia el techo (arriba) y la
  // panza (abajo), para sugerir el cilindro en la banda plana.
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, spec.fuselageTop);
  grad.addColorStop(0.35, spec.fuselageSide);
  grad.addColorStop(0.85, spec.fuselageSide);
  grad.addColorStop(1, shade(spec.fuselageSide, 0.82));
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

  // Titulos de la aerolinea al frente (en cargo, grandes y centrados)
  ctx.fillStyle = spec.titles;
  ctx.textBaseline = "alphabetic";
  if (opts.cargo) {
    ctx.font = "700 92px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(livery.airline.toUpperCase(), 512, 150);
  } else {
    ctx.font = "700 56px system-ui, sans-serif";
    ctx.textAlign = "left";
    ctx.fillText(livery.airline, 148, 66);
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

// Textura de la deriva vertical: patron de cola de la Fase 4. FULL la
// genera a 1024x1024 (Fase 8.1); el dibujo vive en espacio 512x512.
// El borde de ataque va a la izquierda.
export function makeTailCanvas(livery: Livery, lod: Lod = "simple"): HTMLCanvasElement {
  const spec = livery.spec;
  const S = lod === "full" ? 1024 : 512;
  const [c, ctx] = makeCanvas(S, S);
  ctx.scale(S / 512, S / 512);
  ctx.fillStyle = spec.tailPrimary;
  ctx.fillRect(0, 0, 512, 512);
  switch (spec.tailPattern) {
    case "gradient": {
      const g = ctx.createLinearGradient(0, 512, 512, 0);
      g.addColorStop(0, spec.tailPrimary);
      g.addColorStop(1, spec.tailSecondary);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, 512, 512);
      break;
    }
    case "waves": {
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
      break;
    }
    case "flag": {
      // Franjas horizontales tipo bandera (AAL/UAE estilizado)
      const cols = [spec.tailSecondary, "#f4f4f0", spec.tailPrimary, "#f4f4f0", spec.tailSecondary];
      cols.forEach((col, i) => {
        ctx.fillStyle = col;
        ctx.fillRect(0, (512 / cols.length) * i, 512, 512 / cols.length + 1);
      });
      ctx.fillStyle = spec.tailPrimary;
      ctx.fillRect(0, 0, 190, 150);
      break;
    }
    case "globe-abstract": {
      // Globo estilizado: circulo y meridianos en el color secundario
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
      break;
    }
    case "cheatline-stripe": {
      ctx.fillStyle = spec.tailSecondary;
      ctx.beginPath();
      ctx.moveTo(0, 330);
      ctx.lineTo(512, 210);
      ctx.lineTo(512, 330);
      ctx.lineTo(0, 450);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case "solid":
    default:
      break;
  }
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
export class LiveryTextureCache {
  private map = new Map<string, LiveryTextures>();
  private nightMap = new Map<string, THREE.CanvasTexture>();

  get(livery: Livery, opts: LiveryTextureOpts & { lengthM: number }): LiveryTextures {
    const key = liveryTextureKey(livery, opts);
    const hit = this.map.get(key);
    if (hit) return hit;
    const full = (opts.lod ?? "simple") === "full";
    const side = new THREE.CanvasTexture(makeSideCanvas(livery, opts));
    side.colorSpace = THREE.SRGBColorSpace;
    side.anisotropy = full ? 8 : 4;
    const tail = new THREE.CanvasTexture(makeTailCanvas(livery, opts.lod ?? "simple"));
    tail.colorSpace = THREE.SRGBColorSpace;
    tail.anisotropy = full ? 8 : 4;
    const out = { side, tail };
    this.map.set(key, out);
    return out;
  }

  // Emisivo nocturno por avion (Fase 10): la semilla es la matricula
  // (o la livery si no hay), asi dos aviones de la misma aerolinea no
  // comparten patron de ventanillas encendidas.
  getNight(livery: Livery, opts: LiveryTextureOpts & { lengthM: number }): THREE.CanvasTexture {
    const seed = (opts.reg ?? "").toUpperCase() || livery.id;
    const key = `${liveryTextureKey(livery, opts)}|night|${seed}`;
    const hit = this.nightMap.get(key);
    if (hit) return hit;
    const tex = new THREE.CanvasTexture(makeNightCanvas(livery, opts));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 4;
    this.nightMap.set(key, tex);
    if (this.nightMap.size > NIGHT_CACHE_CAP) {
      const oldest = this.nightMap.keys().next().value as string;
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
  }
}
