// Texturas de fachada y techo de edificios (Fase 12.1, R3/R4): los
// pintores dibujan sobre cualquier contexto 2D (el navegador para las
// CanvasTexture del renderer, @napi-rs/canvas para el harness que las
// puntua). UNA textura compartida por tipo de fachada, con repeat en
// metros como la fachada emisiva de la Fase 10.1: ningun material ni
// textura por edificio.
//
// Cada tile de fachada cubre FACADE_TILE_M x FACADE_TILE_M metros de
// pared (las UV laterales del extruido vienen en metros). El tile de
// techo cubre ROOF_TILE_M y lleva costuras de panel y manchas suaves.
import * as THREE from "three";
import type { FacadeKind } from "../buildingStyle";

export const FACADE_TILE_M = 12;
export const ROOF_TILE_M = 24;
const TEX_PX = 256;

// RNG determinista local (mulberry32): la misma textura en cada carga.
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Ctx = CanvasRenderingContext2D;

// ---------- Fachadas de dia ----------
// Tonos claros y neutros a proposito: el color final sale de
// textura x color del material x tono por edificio (vertexColors),
// igual que el resto de la escena. Lo que la textura aporta es la
// ESTRUCTURA: grilla de ventanas, bandas de piso, juntas de panel.
export function paintFacadeDay(ctx: Ctx, kind: FacadeKind, size = TEX_PX): void {
  const u = size / 64; // 64 px = 3 m de pared
  if (kind === "terminal") {
    // Muro cortina: bandas de vidrio por piso (3 m) con antepecho
    // metalico, montantes verticales cada 1,5 m.
    ctx.fillStyle = "#aeb6b4";
    ctx.fillRect(0, 0, size, size);
    for (let band = 0; band < size / (16 * u); band++) {
      const y = band * 16 * u;
      ctx.fillStyle = "#5d707a";
      ctx.fillRect(0, y + 2 * u, size, 10 * u);
      ctx.fillStyle = "rgba(255,255,255,0.20)";
      ctx.fillRect(0, y + 2 * u, size, 2 * u);
      ctx.fillStyle = "rgba(30,40,46,0.55)";
      for (let x = 0; x < size; x += 4 * u) ctx.fillRect(x, y + 2 * u, Math.max(1, u * 0.5), 10 * u);
      ctx.fillStyle = "#8f9794";
      ctx.fillRect(0, y + 13 * u, size, 3 * u);
    }
    return;
  }
  if (kind === "hangar") {
    // Chapa acanalada: fondo claro, juntas verticales de panel cada
    // 3 m, un riel horizontal y vetas suaves de uso.
    ctx.fillStyle = "#b3aea1";
    ctx.fillRect(0, 0, size, size);
    const rnd = rng(91);
    for (let x = 0; x < size; x += 8 * u) {
      ctx.fillStyle = "rgba(60,58,50,0.35)";
      ctx.fillRect(x, 0, Math.max(1, u * 0.6), size);
      ctx.fillStyle = "rgba(255,255,255,0.13)";
      ctx.fillRect(x + u * 0.6, 0, Math.max(1, u * 0.5), size);
    }
    ctx.fillStyle = "rgba(60,58,50,0.4)";
    ctx.fillRect(0, size * 0.36, size, Math.max(1, u * 0.7));
    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = `rgba(70,66,58,${0.03 + rnd() * 0.05})`;
      const w = 2 + rnd() * 5;
      ctx.fillRect(rnd() * size, rnd() * size * 0.5, w, size * (0.3 + rnd() * 0.4));
    }
    return;
  }
  if (kind === "office") {
    // Hormigon con grilla de ventanas: ventana de 1,9 x 1,4 m cada
    // 3 m en X y en Y, marco claro, losa marcada por piso.
    ctx.fillStyle = "#bcb098";
    ctx.fillRect(0, 0, size, size);
    const rnd = rng(57);
    for (let y = 0; y < size; y += 16 * u) {
      ctx.fillStyle = "rgba(80,72,58,0.5)";
      ctx.fillRect(0, y, size, Math.max(1, u * 0.6));
      for (let x = 2 * u; x + 5 * u <= size; x += 8 * u) {
        ctx.fillStyle = "#e3dcc8";
        ctx.fillRect(x - u * 0.4, y + 3.6 * u, 5.8 * u, 4.6 * u);
        const lit = rnd();
        ctx.fillStyle = lit > 0.85 ? "#77828a" : "#4c5a60";
        ctx.fillRect(x, y + 4 * u, 5 * u, 3.8 * u);
        ctx.fillStyle = "rgba(255,255,255,0.25)";
        ctx.fillRect(x, y + 4 * u, 5 * u, u);
      }
    }
    return;
  }
  // lowrise: pared sobria, ventanas chicas y espaciadas, junta por piso.
  ctx.fillStyle = "#c2b8a4";
  ctx.fillRect(0, 0, size, size);
  const rnd = rng(23);
  for (let y = 0; y < size; y += 16 * u) {
    ctx.fillStyle = "rgba(80,72,58,0.35)";
    ctx.fillRect(0, y, size, Math.max(1, u * 0.5));
    for (let x = 3 * u; x + 4 * u <= size; x += 12 * u) {
      if (rnd() > 0.8) continue;
      ctx.fillStyle = "#54606a";
      ctx.fillRect(x, y + 5 * u, 3.6 * u, 3 * u);
      ctx.fillStyle = "rgba(255,255,255,0.22)";
      ctx.fillRect(x, y + 5 * u, 3.6 * u, u * 0.7);
    }
  }
}

// ---------- Fachadas de noche (mapa emisivo) ----------
// Negro = sin emision. Ventanas encendidas calidas (alguna fria) con
// fraccion por tipo: la terminal brilla en bandas, el hangar casi no.
export function paintFacadeNight(ctx: Ctx, kind: FacadeKind, size = TEX_PX): void {
  const u = size / 64;
  ctx.fillStyle = "#000000";
  ctx.fillRect(0, 0, size, size);
  const warm = "rgba(255,205,130,0.95)";
  const cool = "rgba(185,215,255,0.9)";
  if (kind === "terminal") {
    const rnd = rng(313);
    for (let band = 0; band < size / (16 * u); band++) {
      const y = band * 16 * u;
      for (let x = 0; x < size; x += 4 * u) {
        if (rnd() > 0.52) continue;
        ctx.fillStyle = rnd() > 0.15 ? warm : cool;
        ctx.fillRect(x + u * 0.4, y + 3 * u, 3.2 * u, 8 * u);
      }
    }
    return;
  }
  if (kind === "hangar") {
    const rnd = rng(97);
    // Una franja baja de porton iluminado y dos ventanitas altas.
    ctx.fillStyle = "rgba(255,214,150,0.85)";
    ctx.fillRect(size * 0.18, size * 0.78, size * 0.3, size * 0.1);
    for (let i = 0; i < 3; i++) {
      if (rnd() > 0.6) continue;
      ctx.fillStyle = warm;
      ctx.fillRect(size * (0.15 + rnd() * 0.7), size * 0.16, 4 * u, 3 * u);
    }
    return;
  }
  const litFrac = kind === "office" ? 0.4 : 0.2;
  const rnd = rng(kind === "office" ? 61 : 29);
  for (let y = 0; y < size; y += 16 * u) {
    for (let x = 2 * u; x + 5 * u <= size; x += 8 * u) {
      if (rnd() > litFrac) continue;
      ctx.fillStyle = rnd() > 0.18 ? warm : cool;
      if (kind === "office") ctx.fillRect(x, y + 4 * u, 5 * u, 3.8 * u);
      else ctx.fillRect(x + u, y + 5 * u, 3.6 * u, 3 * u);
    }
  }
}

// ---------- Techo ----------
// Paneles de membrana con costuras cada 6 m, variacion de tono por
// panel y manchas suaves de suciedad. Tono claro: el color final lo
// dan el color del material (dia/noche) y el tono por edificio.
export function paintRoof(ctx: Ctx, size = TEX_PX): void {
  const u = size / 96; // 96 px = 6 m
  ctx.fillStyle = "#eae3d0";
  ctx.fillRect(0, 0, size, size);
  const rnd = rng(1234);
  for (let py = 0; py < size / (24 * u); py++) {
    for (let px = 0; px < size / (24 * u); px++) {
      const t = (rnd() - 0.5) * 0.09;
      ctx.fillStyle = t > 0 ? `rgba(255,255,248,${t})` : `rgba(52,48,40,${-t})`;
      ctx.fillRect(px * 24 * u, py * 24 * u, 24 * u, 24 * u);
    }
  }
  ctx.fillStyle = "rgba(88,82,68,0.4)";
  for (let x = 0; x <= size; x += 24 * u) ctx.fillRect(x, 0, Math.max(1, u * 0.5), size);
  for (let y = 0; y <= size; y += 24 * u) ctx.fillRect(0, y, size, Math.max(1, u * 0.5));
  for (let i = 0; i < 14; i++) {
    ctx.fillStyle = `rgba(70,64,52,${0.03 + rnd() * 0.05})`;
    ctx.beginPath();
    ctx.ellipse(rnd() * size, rnd() * size, (4 + rnd() * 14) * u, (3 + rnd() * 9) * u, rnd() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
}

// ---------- Fabricas three (compartidas, cache del renderer) ----------
function canvasTexture(paint: (ctx: Ctx, size: number) => void, tileM: number): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = TEX_PX;
  c.height = TEX_PX;
  const ctx = c.getContext("2d")!;
  paint(ctx, TEX_PX);
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1 / tileM, 1 / tileM);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

export function makeFacadeDayTexture(kind: FacadeKind): THREE.CanvasTexture {
  return canvasTexture((ctx, size) => paintFacadeDay(ctx, kind, size), FACADE_TILE_M);
}
export function makeFacadeNightTexture(kind: FacadeKind): THREE.CanvasTexture {
  return canvasTexture((ctx, size) => paintFacadeNight(ctx, kind, size), FACADE_TILE_M);
}
export function makeRoofTexture(): THREE.CanvasTexture {
  return canvasTexture((ctx, size) => paintRoof(ctx, size), ROOF_TILE_M);
}
