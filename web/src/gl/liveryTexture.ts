// Texturas de livery para los modelos 3D (Fase 5): se GENERAN en canvas
// a partir de los specs de la Fase 4 (web/src/liveries.ts es la unica
// fuente de verdad, incluidas las 12 especiales por matricula y la
// variacion de cola de Frontier por matricula). Nada se descarga: cada
// textura es procedural, se cachea por clave de livery y se libera al
// cambiar de aeropuerto si hace falta.
//
//  - Textura lateral 1024x256: color de fuselaje, panza, cheatline,
//    banda de ventanillas (con ventanillas individuales), puertas,
//    TITULOS de la aerolinea al frente y matricula atras. En cargo, sin
//    ventanillas y titulos grandes.
//  - Textura de cola 512x512: el patron de cola de la Fase 4 (solido,
//    degradado, franjas, globo, bandera, ondas) en alta definicion.
//  - El techo del fuselaje va con color plano fuselageTop (material).
import * as THREE from "three";
import type { Livery } from "../liveries";

export interface LiveryTextureOpts {
  reg: string | null;
  cargo: boolean;
}

// Clave de cache: la livery por defecto de una aerolinea comparte
// textura entre matriculas, SALVO cuando la matricula cambia la pintura
// (especiales REG:..., y Frontier cuya cola varia por avion).
export function liveryTextureKey(livery: Livery, opts: LiveryTextureOpts): string {
  const regMatters = livery.special || livery.prefix === "FFT";
  return [
    livery.id,
    regMatters ? (opts.reg ?? "").toUpperCase() : "",
    opts.cargo ? "cargo" : "pax",
    livery.spec.tailPrimary,
    livery.spec.fuselageTop,
  ].join("|");
}

// Cantidad de ventanillas de la banda lateral segun el largo del fuselaje
// (paso real ~0,76 m sobre el 62% central del avion). Funcion pura.
export function windowsAcross(lengthM: number): number {
  const usable = lengthM * 0.62;
  return Math.max(8, Math.min(90, Math.round(usable / 0.76)));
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

// Textura lateral del fuselaje. El morro va a la DERECHA (+x de textura).
export function makeSideCanvas(
  livery: Livery,
  opts: LiveryTextureOpts & { lengthM: number }
): HTMLCanvasElement {
  const spec = livery.spec;
  const [c, ctx] = makeCanvas(1024, 256);
  // Fondo: lado del fuselaje con degradado hacia el techo (arriba) y la
  // panza (abajo), para sugerir el cilindro en la banda plana.
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, spec.fuselageTop);
  grad.addColorStop(0.35, spec.fuselageSide);
  grad.addColorStop(0.85, spec.fuselageSide);
  grad.addColorStop(1, shade(spec.fuselageSide, 0.82));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 256);

  const winY = 92; // linea de ventanillas
  if (spec.cheatline) {
    ctx.fillStyle = spec.cheatline;
    ctx.fillRect(0, winY - 7, 1024, 30);
  }

  // Puertas (delantera y trasera), solo contorno
  ctx.strokeStyle = "rgba(20,28,36,0.4)";
  ctx.lineWidth = 2.5;
  for (const dx of [104, 884]) {
    roundRect(ctx, dx, 62, 30, 128, 9);
    ctx.stroke();
  }

  if (!opts.cargo) {
    // Ventanillas individuales
    const n = windowsAcross(opts.lengthM);
    const x0 = 150;
    const x1 = 868;
    ctx.fillStyle = "#15222e";
    for (let i = 0; i < n; i++) {
      const x = x0 + ((x1 - x0) * i) / Math.max(1, n - 1);
      roundRect(ctx, x, winY, 10, 15, 4);
      ctx.fill();
    }
    // Cabina: tres paneles oscuros al frente
    ctx.fillStyle = "#101a24";
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.translate(952 + i * 20, 74);
      ctx.rotate(0.32);
      roundRect(ctx, 0, 0, 15, 20, 4);
      ctx.fill();
      ctx.restore();
    }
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

  // Matricula atras, abajo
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

// Textura de la deriva vertical: patron de cola de la Fase 4 en 512x512.
// El borde de ataque va a la izquierda.
export function makeTailCanvas(livery: Livery): HTMLCanvasElement {
  const spec = livery.spec;
  const [c, ctx] = makeCanvas(512, 512);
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

// Cache de texturas por clave de livery: cada textura se genera una sola
// vez por sesion/aeropuerto y se libera con disposeAll.
export class LiveryTextureCache {
  private map = new Map<string, LiveryTextures>();

  get(livery: Livery, opts: LiveryTextureOpts & { lengthM: number }): LiveryTextures {
    const key = liveryTextureKey(livery, opts);
    const hit = this.map.get(key);
    if (hit) return hit;
    const side = new THREE.CanvasTexture(makeSideCanvas(livery, opts));
    side.colorSpace = THREE.SRGBColorSpace;
    side.anisotropy = 4;
    const tail = new THREE.CanvasTexture(makeTailCanvas(livery));
    tail.colorSpace = THREE.SRGBColorSpace;
    tail.anisotropy = 4;
    const out = { side, tail };
    this.map.set(key, out);
    return out;
  }

  get size(): number {
    return this.map.size;
  }

  disposeAll(): void {
    for (const t of this.map.values()) {
      t.side.dispose();
      t.tail.dispose();
    }
    this.map.clear();
  }
}
