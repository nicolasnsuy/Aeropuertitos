// Edificios modelados a mano (Fase 21). Cada uno reemplaza una huella OSM,
// asi queda ubicado con ella (tambien en Regional, donde la placa se corre).
import * as THREE from "three";
import type { GeoFeature } from "../types";
import { C, ccw, Frame, frameOf, HeroKit, inside, signedArea, type P2, type P3 } from "./kit";

// ---------- casas (Fase 30) ----------
// Casas de barrio: paredes claras y techo a dos aguas (teja o chapa) o
// plano con pretil. Todas en una sola malla por llamada.
export const HOUSE_MAX_M2 = 300;
export const HOUSE_MAX_H = 6;
const WALLS = ["#f4ecdf", "#efe3cf", "#e9e4da", "#f2dccb", "#e6dccb", "#f6f1e7"];
const TILES = ["#b4553e", "#a14b3a", "#c26a4b", "#8f4636", "#7d8590", "#5f6670", "#9aa0a6"];

export const isHouse = (f: GeoFeature) => {
  if (f.kind !== "building" || !f.polygon || f.path.length < 4 || f.name) return false;
  if ((f.height ?? 8) > HOUSE_MAX_H) return false;
  return Math.abs(signedArea(f.path)) < HOUSE_MAX_M2;
};

function hashStr(x: number, y: number, k: number): number {
  let h = Math.imul(Math.round(x * 3) | 0, 374761393) ^ Math.imul(Math.round(y * 3) | 0, 668265263) ^ Math.imul(k, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// Una malla por sector de HOUSE_SECTOR_M: el renderer recorta por sector,
// y una sola malla de 7 km quedaba asignada al sector del medio.
export const HOUSE_SECTOR_M = 600;

export function houses(k: HeroKit, feats: GeoFeature[]): void {
  const buckets = new Map<string, { pos: number[]; col: number[] }>();
  let pos: number[] = [], col: number[] = [];
  const c = new THREE.Color();
  // Triangulo en metros locales (x este, y norte, z arriba) -> three.
  const tri = (a: P3, b: P3, d: P3, hex: string) => {
    c.set(hex);
    for (const p of [a, b, d]) { pos.push(p[0], p[2], -p[1]); col.push(c.r, c.g, c.b); }
  };
  const quad = (a: P3, b: P3, d: P3, e: P3, hex: string) => { tri(a, b, d, hex); tri(a, d, e, hex); };
  for (const f of feats) {
    const { f: fr, len, wid } = frameOf(f.path);
    if (len < 2 || wid < 2) continue;
    const [ox, oy] = fr.at(len / 2, wid / 2);
    const key = `${Math.floor(ox / HOUSE_SECTOR_M)},${Math.floor(oy / HOUSE_SECTOR_M)}`;
    let b = buckets.get(key);
    if (!b) buckets.set(key, (b = { pos: [], col: [] }));
    pos = b.pos;
    col = b.col;
    const r = (n: number) => hashStr(ox, oy, n);
    const h = f.height ?? 5.5;
    const two = h > 4.2;
    const eave = two ? 5.2 : 2.9;
    const wall = WALLS[Math.floor(r(1) * WALLS.length)];
    const roofHex = TILES[Math.floor(r(2) * TILES.length)];
    const P = (s: number, t: number, z: number): P3 => [...fr.at(s, t), z];
    // Paredes (antihorario visto desde afuera: el marco deja t a la izquierda).
    const ring: [number, number][] = [[0, 0], [len, 0], [len, wid], [0, wid]];
    for (let i = 0; i < 4; i++) {
      const [s0, t0] = ring[i], [s1, t1] = ring[(i + 1) % 4];
      quad(P(s0, t0, 0), P(s1, t1, 0), P(s1, t1, eave), P(s0, t0, eave), wall);
    }
    if (r(3) < 0.25) {
      // Techo plano con pretil bajo.
      quad(P(0, 0, eave + 0.5), P(len, 0, eave + 0.5), P(len, wid, eave + 0.5), P(0, wid, eave + 0.5), "#d9d2c6");
      for (let i = 0; i < 4; i++) {
        const [s0, t0] = ring[i], [s1, t1] = ring[(i + 1) % 4];
        quad(P(s0, t0, eave), P(s1, t1, eave), P(s1, t1, eave + 0.5), P(s0, t0, eave + 0.5), wall);
      }
      continue;
    }
    // Dos aguas: cumbrera sobre el lado largo, alero de 0,4 m.
    const o = 0.4, rise = Math.min(3.2, wid * 0.32);
    const top = eave + rise;
    quad(P(-o, -o, eave - 0.15), P(len + o, -o, eave - 0.15), P(len + o, wid / 2, top), P(-o, wid / 2, top), roofHex);
    quad(P(len + o, wid + o, eave - 0.15), P(-o, wid + o, eave - 0.15), P(-o, wid / 2, top), P(len + o, wid / 2, top), roofHex);
    // Hastiales.
    tri(P(0, 0, eave), P(0, wid, eave), P(0, wid / 2, top), wall);
    tri(P(len, wid, eave), P(len, 0, eave), P(len, wid / 2, top), wall);
  }
  for (const b of buckets.values()) k.raw(b.pos, b.col);
}

// ---------- terminal principal de Dulles ----------
// Columnas de 20 m del lado tierra y 12 m del lado aire, cada 40 pies
// (12,2 m); entre ellas cuelga el techo curvo. Detras, el cuerpo bajo.
const BAY_M = 12.2;

export function mainTerminal(k: HeroKit, path: P2[]) {
  const { f, len, wid } = frameOf(path);
  const hall0 = wid * 0.45, hall1 = wid - 4;
  const e0 = hall0 - 7, e1 = hall1 + 10;
  const z = (t: number) => {
    const q = (t - e0) / (e1 - e0);
    return 15 + 8.5 * q - 22 * q * (1 - q);
  };
  const p = (s: number, t: number, h: number): P3 => [...f.at(s, t), h];

  // Cuerpo bajo del lado aire.
  const low: P2[] = [f.at(4, 0), f.at(len - 4, 0), f.at(len - 4, hall0), f.at(4, hall0)];
  k.prism(low, 0, 3.6, C.base);
  k.glassWall(low, 3.6, 8.2);
  k.prism(low, 8.2, 9, C.fascia, C.roof);
  k.rim(low, 9, 0.6);
  for (let s = 24; s < len - 20; s += 36) {
    k.box(...f.at(s, hall0 * 0.32), 9, 12, 5, 2, f.angle, C.plant, C.metal);
    k.box(...f.at(s + 16, hall0 * 0.62), 9, 14, 3, 0.8, f.angle, C.metal, C.glass);
  }

  // Salon: vidrio en las cuatro caras, hasta la curva del techo.
  k.glassEdge(f.at(0, hall0), f.at(len, hall0), 8, z(hall0) - 0.9, z(hall0) - 0.9);
  k.glassEdge(f.at(len, hall1), f.at(0, hall1), 0, z(hall1) - 0.9, z(hall1) - 0.9);
  const N = 24;
  for (let i = 0; i < N; i++) {
    const ta = hall0 + ((hall1 - hall0) * i) / N, tb = hall0 + ((hall1 - hall0) * (i + 1)) / N;
    k.glassEdge(f.at(len, ta), f.at(len, tb), 0, z(ta) - 0.9, z(tb) - 0.9);
    k.glassEdge(f.at(0, tb), f.at(0, ta), 0, z(tb) - 0.9, z(ta) - 0.9);
  }

  // Techo colgante de 1,1 m de canto, con un nervio por columna.
  const s0 = -3, s1 = len + 3, T = 1.1;
  for (let i = 0; i < N; i++) {
    const ta = e0 + ((e1 - e0) * i) / N, tb = e0 + ((e1 - e0) * (i + 1)) / N;
    k.quad(p(s0, ta, z(ta)), p(s1, ta, z(ta)), p(s1, tb, z(tb)), p(s0, tb, z(tb)), C.roof);
    k.quad(p(s0, tb, z(tb) - T), p(s1, tb, z(tb) - T), p(s1, ta, z(ta) - T), p(s0, ta, z(ta) - T), C.concrete);
    k.quad(p(s1, ta, z(ta) - T), p(s1, tb, z(tb) - T), p(s1, tb, z(tb)), p(s1, ta, z(ta)), C.fascia);
    k.quad(p(s0, tb, z(tb) - T), p(s0, ta, z(ta) - T), p(s0, ta, z(ta)), p(s0, tb, z(tb)), C.fascia);
  }
  k.quad(p(s0, e0, z(e0) - T), p(s1, e0, z(e0) - T), p(s1, e0, z(e0)), p(s0, e0, z(e0)), C.fascia);
  k.quad(p(s1, e1, z(e1) - T), p(s0, e1, z(e1) - T), p(s0, e1, z(e1)), p(s1, e1, z(e1)), C.fascia);

  const bays = Math.round(len / BAY_M);
  for (let i = 0; i <= bays; i++) {
    const s = (len * i) / bays;
    for (let n = 0; n < N; n++) {
      const ta = e0 + ((e1 - e0) * n) / N, tb = e0 + ((e1 - e0) * (n + 1)) / N;
      const za = z(ta) + 0.18, zb = z(tb) + 0.18;
      k.quad(p(s - 0.25, ta, za), p(s + 0.25, ta, za), p(s + 0.25, tb, zb), p(s - 0.25, tb, zb), C.fascia);
    }
    // Columna inclinada hacia afuera que atraviesa el techo.
    const column = (tb: number, tt: number, z0: number, w0: number, w1: number) => {
      const zt = z(tt) + 1.2;
      const ring = (t: number, h: number, ws: number, wt: number): [P3, P3, P3, P3] =>
        [p(s - ws, t - wt, h), p(s + ws, t - wt, h), p(s + ws, t + wt, h), p(s - ws, t + wt, h)];
      k.hexa(ring(tb, z0, w0, w0 * 1.3), ring(tt, zt, w1, w1), C.white);
    };
    column(hall1 + 3.5, hall1 + 7.5, 0, 1.2, 0.7);
    column(hall0 - 2, hall0 - 5, 8, 0.9, 0.6);
  }
}

// ---------- terminal de Carrasco (Montevideo) ----------
// Un solo techo largo que se arquea a lo largo del edificio, mas alto en el
// medio, con voladizos en las puntas y a los costados; abajo, vidrio de
// piso a techo sobre una base baja (Fase 28).
export const ARCH_LOW_M = 11;
export const ARCH_HIGH_M = 23;

export function archTerminal(k: HeroKit, path: P2[]): void {
  const ring = ccw(path);
  const { f, len, wid } = frameOf(ring);
  const over = 10, side = 7, T = 1.2;
  const s0 = -over, s1 = len + over;
  const z = (s: number) => ARCH_LOW_M + (ARCH_HIGH_M - ARCH_LOW_M) * Math.sin(Math.PI * Math.min(1, Math.max(0, (s - s0) / (s1 - s0))));
  const p = (s: number, t: number, h: number): P3 => [...f.at(s, t), h];

  k.prism(ring, 0, 4.5, C.base);
  // Vidrio de la base al techo: cada lado sube hasta la curva en sus puntas.
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    k.glassEdge(a, b, 4.5, z(f.to(a)[0]) - T, z(f.to(b)[0]) - T);
  });

  const N = 36;
  const t0 = -side, t1 = wid + side;
  for (let i = 0; i < N; i++) {
    const sa = s0 + ((s1 - s0) * i) / N, sb = s0 + ((s1 - s0) * (i + 1)) / N;
    const za = z(sa), zb = z(sb);
    k.quad(p(sa, t0, za), p(sb, t0, zb), p(sb, t1, zb), p(sa, t1, za), C.roof);
    k.quad(p(sa, t1, za - T), p(sb, t1, zb - T), p(sb, t0, zb - T), p(sa, t0, za - T), C.concrete);
    k.quad(p(sa, t0, za - T), p(sb, t0, zb - T), p(sb, t0, zb), p(sa, t0, za), C.fascia);
    k.quad(p(sb, t1, zb - T), p(sa, t1, za - T), p(sa, t1, za), p(sb, t1, zb), C.fascia);
    // Nervio claro cada tres paños, como las juntas del techo real.
    if (i % 3 === 0) k.quad(p(sa - 0.4, t0, za + 0.06), p(sa + 0.4, t0, za + 0.06), p(sa + 0.4, t1, za + 0.06), p(sa - 0.4, t1, za + 0.06), C.white);
  }
  k.quad(p(s0, t1, z(s0) - T), p(s0, t0, z(s0) - T), p(s0, t0, z(s0)), p(s0, t1, z(s0)), C.fascia);
  k.quad(p(s1, t0, z(s1) - T), p(s1, t1, z(s1) - T), p(s1, t1, z(s1)), p(s1, t0, z(s1)), C.fascia);
  // Columnas finas bajo los voladizos de las puntas.
  for (const s of [s0 + 3, s1 - 3]) for (const t of [wid * 0.2, wid * 0.5, wid * 0.8]) k.cyl(...f.at(s, t), 0, z(s) - T, 0.5, 0.4, C.white, 8);
}

// ---------- concourses ----------
// Planta baja de servicio, piso de salas vidriado, cornisa y lucernario
// corrido sobre el eje.
export function concourse(k: HeroKit, path: P2[], h: number, vault = true) {
  const ring = ccw(path);
  k.prism(ring, 0, 4, C.base);
  k.glassWall(ring, 4, h - 1);
  k.prism(ring, h - 1, h, C.fascia, C.roof);
  k.rim(ring, h, 0.6);
  if (!vault) return;
  const { f, len, wid } = frameOf(ring);
  const STEP = 8;
  for (let s = STEP; s < len - STEP; s += STEP) {
    // Tramo mas ancho del corte a esta altura del eje.
    let best: [number, number] | null = null, from: number | null = null;
    for (let t = 0; t <= wid + 1; t += 1) {
      const on = t <= wid && inside(...f.at(s + STEP / 2, t), ring) && inside(...f.at(s, t), ring) && inside(...f.at(s + STEP, t), ring);
      if (on && from === null) from = t;
      if (!on && from !== null) {
        if (!best || t - from > best[1] - best[0]) best = [from, t];
        from = null;
      }
    }
    if (!best || best[1] - best[0] < 14) continue;
    const mid = Math.round((best[0] + best[1]) / 2);
    const half = Math.min(9, Math.max(3, Math.round(((best[1] - best[0]) * 0.2) / 2) * 2));
    const M = 6;
    const arc = (i: number): [number, number] => {
      const a = Math.PI - (Math.PI * i) / M;
      return [mid + Math.cos(a) * -half, h + 0.6 + Math.sin(a) * half * 0.42];
    };
    for (let i = 0; i < M; i++) {
      const [tb, zb] = arc(i), [ta, za] = arc(i + 1);
      const q = (sv: number, t: number, zz: number): P3 => [...f.at(sv, t), zz];
      k.quad(q(s, ta, za), q(s + STEP, ta, za), q(s + STEP, tb, zb), q(s, tb, zb),
        i % 3 === 1 ? C.glass : C.white);
    }
    k.box(...f.at(s + STEP / 2, mid), h, STEP, half * 2, 0.6, f.angle, C.fascia);
  }
}

// Direccion dominante: la de los lados, pesada por su largo (los lados en
// escuadra cuentan como la misma).
function mainAxis(ring: P2[]): number {
  let c = 0, s = 0;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), g = 4 * Math.atan2(b[1] - a[1], b[0] - a[0]);
    c += l * Math.cos(g);
    s += l * Math.sin(g);
  });
  return Math.atan2(s, c) / 4;
}

// ---------- Terminal 2 de National ----------
// Salon alto vidriado con cupulas en modulos de 13,7 m (45 pies) y un ojo de
// vidrio en cada una. Va sobre la franja mas larga y continua de la huella:
// la espina, aunque OSM la parta en dos poligonos. Devuelve cuantas cupulas puso.
const DOME_M = 13.7;

export function terminalDomes(k: HeroKit, paths: P2[][], h: number): number {
  const rings = paths.map(ccw);
  const ang = mainAxis(rings.reduce((b, r) => (Math.abs(signedArea(r)) > Math.abs(signedArea(b)) ? r : b)));
  let best: { f: Frame; runs: [number, number][]; n: number } | null = null;
  for (const a of [ang, ang + Math.PI / 2]) {
    const probe = new Frame([0, 0], Math.cos(a), Math.sin(a));
    const pts = rings.flat().map((p) => probe.to(p));
    const s0 = Math.min(...pts.map((p) => p[0])), s1 = Math.max(...pts.map((p) => p[0]));
    const t0 = Math.min(...pts.map((p) => p[1])), t1 = Math.max(...pts.map((p) => p[1]));
    const cells = Math.floor((s1 - s0) / DOME_M);
    for (let t = t0; t + 2 * DOME_M <= t1; t += 2) {
      const ok = (i: number) => [0, 0.5, 1].every((u) => [0, 0.25, 0.5, 0.75, 1].every((v) =>
        rings.some((r) => inside(...probe.at(s0 + (i + u) * DOME_M, t + v * 2 * DOME_M), r))));
      const runs: [number, number][] = [];
      for (let i = 0; i < cells; i++) {
        if (!ok(i)) continue;
        const last = runs[runs.length - 1];
        if (last && last[1] === i) last[1] = i + 1;
        else runs.push([i, i + 1]);
      }
      const keep = runs.filter(([p, q]) => q - p >= 4);
      const n = keep.reduce((m, [p, q]) => m + q - p, 0);
      if (n && (!best || n > best.n)) best = { f: new Frame(probe.at(s0, t), probe.ux, probe.uy), runs: keep, n };
    }
  }
  if (!best) return 0;
  const { f, runs, n } = best;
  const top = h + 5;
  for (const [p, q] of runs) {
    const box: P2[] = [f.at(p * DOME_M, 0), f.at(q * DOME_M, 0), f.at(q * DOME_M, 2 * DOME_M), f.at(p * DOME_M, 2 * DOME_M)];
    k.glassWall(box, h, top - 0.8);
    k.prism(box, top - 0.8, top, C.fascia, C.roof);
    for (let i = p; i < q; i++) for (const row of [0.5, 1.5]) {
      const [x, y] = f.at((i + 0.5) * DOME_M, row * DOME_M);
      k.box(x, y, top, DOME_M - 0.6, DOME_M - 0.6, 0.5, f.angle, C.white);
      k.cyl(x, y, top + 0.5, 1.6, 6.2, 5, C.metal, 16);
      k.cyl(x, y, top + 2.1, 1.1, 5, 3, C.metal, 16);
      k.cyl(x, y, top + 3.2, 0.5, 3, 1.5, C.metal, 16);
      k.cyl(x, y, top + 3.7, 0.4, 1.5, 1.1, C.deepGlass, 12);
    }
  }
  return n * 2;
}

// ---------- Terminal 1 de National (1941) ----------
// La curva de siempre, y la rotonda en la punta sur del muelle.
export function curvedTerminal(k: HeroKit, path: P2[], h: number) {
  concourse(k, path, h);
  const tip = path.reduce((b, p) => (p[1] < b[1] ? p : b));
  const c: P2 = [tip[0], tip[1] + 26];
  k.cyl(c[0], c[1], h, 3, 13, 13, C.deepGlass, 24);
  k.cyl(c[0], c[1], h + 3, 0.8, 14.5, 14.5, C.white, 24);
  k.cyl(c[0], c[1], h + 3.8, 2, 13, 2, C.metal, 24);
}

// ---------- garajes ----------
export function garage(k: HeroKit, path: P2[], h: number) {
  const ring = ccw(path);
  const levels = Math.max(2, Math.round(h / 3.2));
  const lv = h / levels;
  for (let i = 0; i < levels; i++) {
    // Hueco oscuro y, encima, antepecho claro de cada piso.
    k.prism(ring, i * lv, i * lv + lv * 0.55, C.dark);
    k.prism(ring, i * lv + lv * 0.55, (i + 1) * lv, C.concrete, "#c9c4bd");
  }
  k.rim(ring, h, 1, C.concrete, 0.4);
  const { f, len, wid } = frameOf(ring);
  // Filas de boxes pintadas en la azotea.
  for (let t = 8; t < wid - 6; t += 17) {
    for (let s = 6; s < len - 6; s += 2.7) {
      const [x, y] = f.at(s, t);
      if (inside(...f.at(s, t - 6), ring) && inside(...f.at(s, t + 6), ring)) k.box(x, y, h, 0.14, 10.4, 0.05, f.angle, C.white);
    }
  }
  for (const s of [10, len - 10]) {
    const q = f.at(s, wid / 2);
    if (inside(...q, ring)) k.box(...q, h, 7, 6, 3.4, f.angle, C.concrete, C.roof);
  }
}

// ---------- hangares ----------
// Portones en el lado largo que mira a la plataforma y techo a dos aguas
// bajo; las huellas muy recortadas quedan con techo plano.
export function hangar(k: HeroKit, path: P2[], h: number, doorsTo: P2 | null) {
  const ring = ccw(path);
  k.prism(ring, 0, h, "#e2ddd6", C.roof);
  k.rim(ring, h, 0.5, C.metal);
  const { f, len, wid } = frameOf(ring);
  const full = Math.abs(signedArea(ring)) / (len * wid);
  if (full > 0.82) {
    const rise = Math.min(4.5, wid * 0.06);
    const p = (s: number, t: number, zz: number): P3 => [...f.at(s, t), zz];
    k.quad(p(0, 0, h), p(len, 0, h), p(len, wid / 2, h + rise), p(0, wid / 2, h + rise), C.roof);
    k.quad(p(0, wid / 2, h + rise), p(len, wid / 2, h + rise), p(len, wid, h), p(0, wid, h), C.fascia);
    for (const s of [0, len]) {
      const a = p(s, 0, h), b = p(s, wid, h), c = p(s, wid / 2, h + rise);
      if (s === 0) k.quad(b, a, c, c, "#e2ddd6");
      else k.quad(a, b, c, c, "#e2ddd6");
    }
  }
  let door: { a: P2; b: P2; l: number; score: number } | null = null;
  ring.forEach((a, i) => {
    const b = ring[(i + 1) % ring.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    // Afuera queda a la derecha de a->b.
    const face = doorsTo ? ((doorsTo[0] - mx) * (b[1] - a[1]) - (doorsTo[1] - my) * (b[0] - a[0])) / (l || 1) : 1;
    const score = l * (face > 0 ? 1 : 0.2);
    if (!door || score > door.score) door = { a, b, l, score };
  });
  const d = door as { a: P2; b: P2; l: number } | null;
  if (!d || d.l < 24) return;
  const ux = (d.b[0] - d.a[0]) / d.l, uy = (d.b[1] - d.a[1]) / d.l;
  const n = Math.floor((d.l - 8) / 9);
  const off = (d.l - n * 9) / 2;
  for (let i = 0; i < n; i++) {
    const s = off + i * 9 + 4.5;
    k.box(d.a[0] + ux * s + uy * 0.25, d.a[1] + uy * s - ux * 0.25, 0, 8.6, 0.7, h * 0.78,
      Math.atan2(uy, ux), i % 2 ? "#b9c3cf" : "#c9d2db");
  }
}

// ---------- torres ----------
// Por partes OSM (altura y base de cada cuerpo): el tramo vidriado es el
// ultimo, la cabina.
const SHAFT_MIN_M = 14;
const CAB_M = 9;

export function towerFromParts(k: HeroKit, parts: GeoFeature[]) {
  const top = Math.max(...parts.map((p) => p.height ?? 0));
  for (const p of parts) {
    let z0 = p.minHeight ?? 0;
    const z1 = p.height ?? 0;
    // Fuste que llega hasta arriba sin cabina aparte: la cabina es lo ultimo.
    if (z1 === top && z1 - z0 > SHAFT_MIN_M) {
      k.prism(p.path, z0, z1 - CAB_M, C.concrete, C.roof);
      z0 = z1 - CAB_M;
    }
    if (z1 === top) {
      k.prism(p.path, z0, z0 + 1.1, C.concrete);
      k.prism(p.path, z0 + 1.1, z1 - 1, C.deepGlass);
      k.prism(p.path, z1 - 1, z1, C.white, C.roof);
      const ring = ccw(p.path);
      const cx = ring.reduce((s, q) => s + q[0], 0) / ring.length, cy = ring.reduce((s, q) => s + q[1], 0) / ring.length;
      k.cyl(cx, cy, z1, 2.2, 1.6, 1.2, C.metal);
      k.cyl(cx, cy, z1 + 2.2, 7, 0.16, 0.08, C.dark, 6);
    } else {
      k.prism(p.path, z0, z1, C.concrete, C.roof);
      // Franjas verticales de vidrio en el fuste.
      if (z1 - z0 > 30) {
        const ring = ccw(p.path);
        ring.forEach((a, i) => {
          const b = ring[(i + 1) % ring.length];
          const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (l < 5) return;
          k.box((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z0 + 3, 1.6, 0.4, z1 - z0 - 6, Math.atan2(b[1] - a[1], b[0] - a[0]), C.deepGlass);
        });
      }
    }
  }
}

// Torre sin partes mapeadas: fuste, anillo y cabina.
export function simpleTower(k: HeroKit, path: P2[], h: number) {
  const ring = ccw(path);
  const cx = ring.reduce((s, q) => s + q[0], 0) / ring.length, cy = ring.reduce((s, q) => s + q[1], 0) / ring.length;
  const r = Math.min(7, Math.sqrt(Math.abs(signedArea(ring)) / Math.PI));
  k.cyl(cx, cy, 0, h - 8, r * 0.75, r * 0.6, C.concrete, 8);
  k.cyl(cx, cy, h - 8, 2, r * 0.6, r, C.fascia, 8);
  k.cyl(cx, cy, h - 6, 1, r, r, C.white, 8);
  k.cyl(cx, cy, h - 5, 3.6, r * 0.9, r * 1.02, C.deepGlass, 8);
  k.cyl(cx, cy, h - 1.4, 1.2, r * 1.1, r * 1.1, C.white, 8);
  k.cyl(cx, cy, h - 0.2, 6, 0.15, 0.08, C.dark, 6);
}

// ---------- viaductos de calle (Fase 28) ----------
// Tramos de calle con bridge=yes en OSM: el de salidas frente a la terminal
// de Dulles y los pasos sobre la autopista. El tablero sube por rampas en las
// puntas; los autos de life.ts usan la misma altura.
export const ROAD_DECK_M = 6.5;
const ROAD_TOP = "#9a9ea8";
const RAMP_M = 45;
export const MIN_BRIDGE_M = 20;

export function roadDeckZ(d: number, len: number): number {
  const r = Math.min(RAMP_M, len / 3);
  const q = Math.min(1, Math.max(0, Math.min(d, len - d) / r));
  return 1.2 + (ROAD_DECK_M - 1.2) * q * q * (3 - 2 * q);
}

// La llegada va a nivel aunque OSM la marque como puente: corre debajo de
// la de salidas, como en Dulles.
export const elevatedRoad = (f: GeoFeature) =>
  !!f.bridge && (f.kind === "road" || f.kind === "service") && !/arrivals|llegadas|arribos/i.test(f.name ?? "");

export function roadViaduct(k: HeroKit, path: P2[], width: number): void {
  const cum = [0];
  for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  const len = cum[cum.length - 1];
  if (len < MIN_BRIDGE_M) return;
  const half = width / 2 + 0.6, T = 0.9;
  let col = 14;
  for (let i = 0; i + 1 < path.length; i++) {
    const [a, b] = [path[i], path[i + 1]];
    const l = cum[i + 1] - cum[i];
    if (l < 0.3) continue;
    const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l, nx = -uy, ny = ux;
    const n = Math.max(1, Math.ceil(l / 10));
    for (let j = 0; j < n; j++) {
      const d0 = cum[i] + (l * j) / n, d1 = cum[i] + (l * (j + 1)) / n;
      const p0: P2 = [a[0] + ux * (d0 - cum[i]), a[1] + uy * (d0 - cum[i])];
      const p1: P2 = [a[0] + ux * (d1 - cum[i]), a[1] + uy * (d1 - cum[i])];
      const z0 = roadDeckZ(d0, len), z1 = roadDeckZ(d1, len);
      const at = (p: P2, s: number, z: number): P3 => [p[0] + nx * s, p[1] + ny * s, z];
      k.quad(at(p0, -half, z0), at(p1, -half, z1), at(p1, half, z1), at(p0, half, z0), ROAD_TOP);
      k.quad(at(p0, half, z0 - T), at(p1, half, z1 - T), at(p1, -half, z1 - T), at(p0, -half, z0 - T), C.base);
      for (const s of [-half, half]) {
        const out = s > 0 ? 1 : -1;
        const lo0 = at(p0, s, z0 - T), lo1 = at(p1, s, z1 - T), hi0 = at(p0, s, z0 + 0.9), hi1 = at(p1, s, z1 + 0.9);
        if (out > 0) k.quad(lo1, lo0, hi0, hi1, C.fascia);
        else k.quad(lo0, lo1, hi1, hi0, C.fascia);
      }
    }
    for (; col < l; col += 24) {
      const d = cum[i] + col;
      const z = roadDeckZ(d, len);
      if (z > 3) k.box(a[0] + ux * col, a[1] + uy * col, 0, 1.6, width * 0.6, z - T, Math.atan2(uy, ux), C.concrete);
    }
    col -= l;
  }
}

// ---------- tren ----------
export const RAIL_DECK_M = 8;

export function railViaduct(k: HeroKit, path: P2[]) {
  let acc = 10;
  for (let i = 0; i + 1 < path.length; i++) {
    const [a, b] = [path[i], path[i + 1]];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (l < 0.3) continue;
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l;
    const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
    k.box(mx, my, RAIL_DECK_M - 1.2, l + 0.4, 5, 1.2, ang, C.fascia, C.deck);
    for (const off of [-2.4, 2.4]) k.box(mx - uy * off, my + ux * off, RAIL_DECK_M, l + 0.4, 0.2, 0.8, ang, C.concrete);
    for (const off of [-0.75, 0.75]) k.box(mx - uy * off, my + ux * off, RAIL_DECK_M, l + 0.2, 0.16, 0.14, ang, C.dark);
    for (; acc < l; acc += 28) {
      k.cyl(a[0] + ux * acc, a[1] + uy * acc, 0, RAIL_DECK_M - 1.2, 0.9, 0.9, C.concrete, 10);
    }
    acc -= l;
  }
}

// Estacion elevada de la linea plateada: anden central y boveda.
// `offs` son los andenes, medidos desde el eje.
export function metroStation(k: HeroKit, f: Frame, len: number, offs = [0]) {
  const z = RAIL_DECK_M;
  for (const t of offs) k.box(...f.at(len / 2, t), z - 1, len, 8 - offs.length, 2, f.angle, C.fascia, C.deck);
  const s0 = len * 0.22, s1 = len * 0.78, half = 13, M = 10;
  const arc = (i: number): [number, number] => {
    const a = (Math.PI * i) / M;
    return [Math.cos(a) * half, z + 2.5 + Math.sin(a) * 6.5];
  };
  for (let i = 0; i < M; i++) {
    const [ta, za] = arc(i), [tb, zb] = arc(i + 1);
    const n = Math.round((s1 - s0) / 12);
    for (let j = 0; j < n; j++) {
      const a = s0 + ((s1 - s0) * j) / n, b = s0 + ((s1 - s0) * (j + 1)) / n;
      const q = (s: number, t: number, zz: number): P3 => [...f.at(s, t), zz];
      k.quad(q(a, ta, za), q(a, tb, zb), q(b, tb, zb), q(b, ta, za), j % 2 || i === 0 || i === M - 1 ? C.white : C.glass);
    }
  }
  for (const t of [-half, half]) k.box(...f.at((s0 + s1) / 2, t), 0, s1 - s0, 0.6, z + 2.5, f.angle, C.concrete);
  // Techos planos en las puntas del anden, sobre postes.
  for (const [a, b] of [[4, s0 - 2], [s1 + 2, len - 4]]) {
    k.box(...f.at((a + b) / 2, 0), z + 4.6, b - a, 7, 0.4, f.angle, C.white);
    for (let s = a + 3; s < b; s += 9) k.box(...f.at(s, 0), z + 1, 0.4, 0.4, 3.6, f.angle, C.metal);
  }
}
