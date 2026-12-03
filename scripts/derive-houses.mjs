// Casas derivadas (Fase 30). En los barrios alrededor de Carrasco (SUMU)
// OSM tiene las calles pero casi ninguna casa, y el entorno quedaba como
// pasto vacio. Aca se ponen lotes a lo largo de las calles de barrio
// (ancho <= 9 m): cada ~15 m a cada lado, una casa con retiro al frente,
// solo donde no hay nada (calles, edificios, agua, plataformas, pistas).
// Son inventadas y quedan marcadas: derived: "house".
//
// fetch-geometry.mjs las agrega para los aeropuertos SUBURB. Suelto,
// recalcula solo las casas del archivo ya generado (sin red):
//   node scripts/derive-houses.mjs SUMU
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const HOUSE_STEP_M = 15;
const CELL = 2;
const MINOR_MAX_W = 9;

// Hash estable 0..1 (mismo lugar, misma casa en cada corrida).
function h01(a, b, s) {
  let x = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263) ^ Math.imul(s | 0, 2147483647);
  x = Math.imul(x ^ (x >>> 13), 1274126177);
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

export function deriveHouses(features) {
  const minor = features.filter((f) => f.kind === "road" && !f.polygon && (f.width ?? 99) <= MINOR_MAX_W && f.path.length >= 2);
  if (!minor.length) return [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const f of minor) for (const [x, y] of f.path) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  x0 -= 40; y0 -= 40; x1 += 40; y1 += 40;
  const W = Math.ceil((x1 - x0) / CELL), H = Math.ceil((y1 - y0) / CELL);
  const grid = new Uint8Array(W * H);
  const cell = (x, y) => {
    const i = Math.floor((x - x0) / CELL), j = Math.floor((y - y0) / CELL);
    return i < 0 || j < 0 || i >= W || j >= H ? -1 : j * W + i;
  };
  const busy = (x, y) => { const k = cell(x, y); return k < 0 || grid[k] !== 0; };
  const mark = (x, y) => { const k = cell(x, y); if (k >= 0) grid[k] = 1; };

  // Lineas: se marca un disco de radio r cada metro.
  const line = (pts, r) => {
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
      const l = Math.hypot(bx - ax, by - ay), n = Math.max(1, Math.ceil(l));
      for (let k = 0; k <= n; k++) {
        const x = ax + ((bx - ax) * k) / n, y = ay + ((by - ay) * k) / n;
        for (let dx = -r; dx <= r; dx += CELL) for (let dy = -r; dy <= r; dy += CELL) {
          if (dx * dx + dy * dy <= r * r) mark(x + dx, y + dy);
        }
      }
    }
  };
  // Poligonos: relleno por filas.
  const fill = (pts) => {
    const ys = pts.map((p) => p[1]);
    const ja = Math.max(0, Math.floor((Math.min(...ys) - y0) / CELL)), jb = Math.min(H - 1, Math.ceil((Math.max(...ys) - y0) / CELL));
    for (let j = ja; j <= jb; j++) {
      const y = y0 + (j + 0.5) * CELL, xs = [];
      for (let i = 0, k = pts.length - 1; i < pts.length; k = i++) {
        const [xi, yi] = pts[i], [xk, yk] = pts[k];
        if ((yi > y) !== (yk > y)) xs.push(xi + ((y - yi) * (xk - xi)) / (yk - yi));
      }
      xs.sort((a, b) => a - b);
      for (let n = 0; n + 1 < xs.length; n += 2) {
        for (let x = xs[n]; x <= xs[n + 1]; x += CELL) mark(x, y);
      }
    }
  };
  for (const f of features) {
    if (f.polygon && ["building", "terminal", "hangar", "parking", "apron", "water", "runway", "taxiway", "part"].includes(f.kind)) fill(f.path);
    else if (!f.polygon && (f.kind === "road" || f.kind === "service")) line(f.path, (f.width ?? 6) / 2 + 1.5);
    else if (!f.polygon && (f.kind === "runway" || f.kind === "taxiway")) line(f.path, 45);
    else if (!f.polygon && f.kind === "rail") line(f.path, 6);
  }

  const out = [];
  for (const f of minor) {
    const w = f.width ?? 6;
    const cum = [0];
    for (let i = 1; i < f.path.length; i++) cum.push(cum[i - 1] + Math.hypot(f.path[i][0] - f.path[i - 1][0], f.path[i][1] - f.path[i - 1][1]));
    const len = cum[cum.length - 1];
    let seg = 0;
    for (let d = HOUSE_STEP_M / 2; d < len - 4; d += HOUSE_STEP_M) {
      while (seg + 1 < cum.length - 1 && cum[seg + 1] < d) seg++;
      const [ax, ay] = f.path[seg], [bx, by] = f.path[seg + 1];
      const sl = cum[seg + 1] - cum[seg] || 1;
      const t = (d - cum[seg]) / sl;
      const ux = (bx - ax) / sl, uy = (by - ay) / sl;
      const px = ax + (bx - ax) * t, py = ay + (by - ay) * t;
      for (const side of [1, -1]) {
        const r = (k) => h01(Math.round(px * 3), Math.round(py * 3) + side * 7, k);
        if (r(1) > 0.85) continue; // lote baldio
        const fw = 7.5 + r(2) * 3.5, fd = 8.5 + r(3) * 4.5;
        const off = w / 2 + 2.5 + 3 + r(4) * 3 + fd / 2;
        // Normal hacia el lado de la casa.
        const nx = -uy * side, ny = ux * side;
        const cx = px + nx * off, cy = py + ny * off;
        const corner = (s, q) => [cx + ux * s + nx * q, cy + uy * s + ny * q];
        // Libre todo el lote, con medio metro de aire.
        let ok = true;
        for (let s = -fw / 2 - 0.5; s <= fw / 2 + 0.5 && ok; s += 1) {
          for (let q = -fd / 2 - 0.5; q <= fd / 2 + 0.5 && ok; q += 1) if (busy(...corner(s, q))) ok = false;
        }
        if (!ok) continue;
        for (let s = -fw / 2 - 1.5; s <= fw / 2 + 1.5; s += 1) for (let q = -fd / 2 - 1.5; q <= fd / 2 + 1.5; q += 1) mark(...corner(s, q));
        const p = [corner(-fw / 2, -fd / 2), corner(fw / 2, -fd / 2), corner(fw / 2, fd / 2), corner(-fw / 2, fd / 2)]
          .map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
        out.push({
          kind: "building", ref: null, name: null, width: null, polygon: true,
          height: r(5) < 0.6 ? 3.2 : 5.6, path: [...p, p[0]], derived: "house",
        });
      }
    }
  }
  return out;
}

// Uso suelto: recalcula las casas derivadas del archivo ya generado.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const icao = (process.argv[2] || "SUMU").toUpperCase();
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "web", "public", "geometry", `${icao}.json`);
  const g = JSON.parse(readFileSync(file, "utf8"));
  g.features = g.features.filter((f) => f.derived !== "house");
  const houses = deriveHouses(g.features);
  g.features.push(...houses);
  writeFileSync(file, JSON.stringify(g));
  console.log(`${icao}: ${houses.length} casas derivadas`);
}
