// Fase 18: contraste medible de las texturas procedurales, sin
// canvas real: un rasterizador de grilla compone los fillRect de
// los pintores (con su alfa) sobre celdas y deja medir luminancias
// y dispersion como en el diagnostico de la fase. La afirmacion
// central: el techo renderizado (material x textura x tono por
// edificio) se separa de la plataforma por un margen claro; antes
// de la fase la separacion medida era 0,033 y la terminal se leia
// como un contorno plano.
import { describe, expect, it } from "vitest";
import {
  ROOF_MATERIAL_DAY,
  paintFacadeDay,
  paintRoof,
  paintRoofTerminal,
} from "./facadeTexture";

type Ctx = Parameters<typeof paintRoof>[0];
import { buildingTint } from "../buildings";
import { PALETTES } from "../groundLayer";

type RGB = [number, number, number];

function parseColor(style: string): { rgb: RGB; a: number } {
  if (style.startsWith("#")) {
    return {
      rgb: [
        parseInt(style.slice(1, 3), 16) / 255,
        parseInt(style.slice(3, 5), 16) / 255,
        parseInt(style.slice(5, 7), 16) / 255,
      ],
      a: 1,
    };
  }
  const m = style.match(/rgba?\(([^)]+)\)/);
  if (!m) throw new Error(`color no soportado: ${style}`);
  const parts = m[1].split(",").map((s) => parseFloat(s));
  return { rgb: [parts[0] / 255, parts[1] / 255, parts[2] / 255], a: parts.length > 3 ? parts[3] : 1 };
}

const lum = (c: RGB) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];

// Rasterizador minimo: celdas N x N sobre el canvas logico de
// `size` px; cada fillRect compone (source-over) sobre las celdas
// que toca.
class GridCtx {
  cells: RGB[][];
  fillStyle = "#000000";
  globalAlpha = 1;
  private pathCells = new Set<string>();
  constructor(public n: number, public size: number) {
    this.cells = Array.from({ length: n }, () =>
      Array.from({ length: n }, () => [0, 0, 0] as RGB)
    );
  }
  beginPath() {
    this.pathCells.clear();
  }
  ellipse(cx: number, cy: number, rx: number, ry: number) {
    const k = this.n / this.size;
    for (let j = 0; j < this.n; j++) {
      for (let i = 0; i < this.n; i++) {
        const px = ((i + 0.5) / k - cx) / Math.max(1, rx);
        const py = ((j + 0.5) / k - cy) / Math.max(1, ry);
        if (px * px + py * py <= 1) this.pathCells.add(`${i},${j}`);
      }
    }
  }
  fill() {
    const { rgb, a: rawA } = parseColor(this.fillStyle as string);
    const a = Math.max(0, Math.min(1, rawA * this.globalAlpha));
    if (a > 0) {
      for (const key of this.pathCells) {
        const [i, j] = key.split(",").map(Number);
        const d = this.cells[j][i];
        this.cells[j][i] = [
          rgb[0] * a + d[0] * (1 - a),
          rgb[1] * a + d[1] * (1 - a),
          rgb[2] * a + d[2] * (1 - a),
        ];
      }
    }
    this.pathCells.clear();
  }
  fillRect(x: number, y: number, w: number, h: number) {
    const { rgb, a: rawA } = parseColor(this.fillStyle as string);
    const a = Math.max(0, Math.min(1, rawA * this.globalAlpha));
    if (a <= 0) return;
    const k = this.n / this.size;
    const x0 = Math.max(0, Math.floor(x * k)), x1 = Math.min(this.n, Math.ceil((x + w) * k));
    const y0 = Math.max(0, Math.floor(y * k)), y1 = Math.min(this.n, Math.ceil((y + h) * k));
    for (let j = y0; j < y1; j++) {
      for (let i = x0; i < x1; i++) {
        const d = this.cells[j][i];
        this.cells[j][i] = [
          rgb[0] * a + d[0] * (1 - a),
          rgb[1] * a + d[1] * (1 - a),
          rgb[2] * a + d[2] * (1 - a),
        ];
      }
    }
  }
  asCtx(): Ctx {
    return this as unknown as Ctx;
  }
  meanRGB(): RGB {
    let r = 0, g = 0, b = 0, n = 0;
    for (const row of this.cells) for (const c of row) { r += c[0]; g += c[1]; b += c[2]; n++; }
    return [r / n, g / n, b / n];
  }
  lumStats(): { mean: number; sd: number } {
    const vals: number[] = [];
    for (const row of this.cells) for (const c of row) vals.push(lum(c));
    const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
    const sd = Math.sqrt(vals.reduce((s, v) => s + (v - mean) * (v - mean), 0) / vals.length);
    return { mean, sd };
  }
}

describe("Fase 18: techo contra plataforma", () => {
  it("la separacion de luminancia efectiva supera el umbral en media y en el peor tono", () => {
    const grid = new GridCtx(128, 256);
    paintRoof(grid.asCtx(), 256);
    const tex = grid.meanRGB();
    const mat = parseColor(ROOF_MATERIAL_DAY).rgb;
    const apron = parseColor(PALETTES.day.apron).rgb;
    const apronLum = lum(apron);
    const seps: number[] = [];
    for (let i = 0; i < 200; i++) {
      const tint = buildingTint(`terminal|t|${i * 13}|${i * 7}`);
      const eff: RGB = [
        mat[0] * tex[0] * tint.roof[0],
        mat[1] * tex[1] * tint.roof[1],
        mat[2] * tex[2] * tint.roof[2],
      ];
      seps.push(apronLum - lum(eff));
    }
    const mean = seps.reduce((s, v) => s + v, 0) / seps.length;
    const worst = Math.min(...seps);
    // Antes de la fase: 0,033. Umbrales de la fase: media >= 0,12 y
    // peor caso >= 0,07 (el techo siempre mas oscuro que la losa).
    expect(mean).toBeGreaterThanOrEqual(0.12);
    expect(worst).toBeGreaterThanOrEqual(0.07);
  });

  it("el techo de terminal lleva franjas de tragaluces visibles", () => {
    const grid = new GridCtx(128, 256);
    paintRoofTerminal(grid.asCtx(), 256);
    const glass = parseColor("#57666e").rgb;
    let hits = 0, total = 0;
    for (const row of grid.cells) {
      for (const c of row) {
        total++;
        if (Math.abs(c[0] - glass[0]) < 0.03 && Math.abs(c[1] - glass[1]) < 0.03 && Math.abs(c[2] - glass[2]) < 0.03) hits++;
      }
    }
    expect(hits / total).toBeGreaterThanOrEqual(0.03);
  });
});

describe("Fase 18: fachada de terminal a distancia", () => {
  it("el muro cortina tiene contraste de grilla y zocalo oscuro al pie", () => {
    const grid = new GridCtx(128, 256);
    paintFacadeDay(grid.asCtx(), "terminal", 256);
    const { sd } = grid.lumStats();
    // La dispersion es el contraste que sobrevive al promediar a
    // distancia; el diagnostico midio 0,125 y la fase lo mantiene o
    // lo sube (vidrio mas oscuro, montantes mas fuertes).
    expect(sd).toBeGreaterThanOrEqual(0.11);
    // Zocalo: las filas inferiores del canvas son la BASE del muro
    // (v = 0 en el extruido): su luminancia media es la del plinto.
    const n = grid.n;
    let sum = 0, count = 0;
    for (let j = Math.floor(n * 0.94); j < n; j++) {
      for (let i = 0; i < n; i++) { sum += lum(grid.cells[j][i]); count++; }
    }
    expect(sum / count).toBeLessThanOrEqual(0.3);
  });
});
