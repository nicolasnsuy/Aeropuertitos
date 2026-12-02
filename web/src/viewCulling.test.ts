import { describe, expect, it } from "vitest";
import {
  CHUNK_CELL_M,
  OFFVIEW_UPDATE_MS,
  buildingMeshCount,
  cellIndex,
  cellKey,
  chooseBuildingCellM,
  chunkBounds,
  chunkByCell,
  chunkSphere,
  expandWorldRect,
  offscreenPx,
  pointInRect,
  rectIntersects,
  shouldUpdateNode,
  viewMarginM,
  type WorldRect,
} from "./viewCulling";
import { createMotionSample, createMotionState, motionOnFix, motionSample, type MotionFix } from "./motion";
import { sampleDelayed, type BufferedFix } from "./playback";

describe("chunkByCell (Fase 16)", () => {
  // Puntos deterministas repartidos por un aeropuerto sintetico de
  // 6.000 x 4.200 m (rejilla de 150 m con jitter fijo).
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < 40; i++) {
    for (let j = 0; j < 28; j++) {
      pts.push({ x: i * 150 + ((i * 7 + j * 13) % 40), y: j * 150 + ((i * 3 + j * 11) % 40) });
    }
  }

  it("cada punto cae en exactamente un chunk y la suma cierra", () => {
    const chunks = chunkByCell(pts, (p) => p.x, (p) => p.y);
    const total = chunks.reduce((n, c) => n + c.items.length, 0);
    expect(total).toBe(pts.length);
    // Sin duplicados: la union de identidades es el conjunto entero.
    const seen = new Set<object>();
    for (const c of chunks) for (const it of c.items) {
      expect(seen.has(it)).toBe(false);
      seen.add(it);
    }
    expect(seen.size).toBe(pts.length);
  });

  it("el chunk de cada punto es la celda que lo contiene, con cotas y esfera que lo cubren", () => {
    const chunks = chunkByCell(pts, (p) => p.x, (p) => p.y);
    const byKey = new Map(chunks.map((c) => [c.key, c]));
    for (const p of pts) {
      const key = cellKey(cellIndex(p.x, CHUNK_CELL_M), cellIndex(p.y, CHUNK_CELL_M));
      const c = byKey.get(key)!;
      expect(c.items).toContain(p);
      expect(p.x).toBeGreaterThanOrEqual(c.bounds.minX);
      expect(p.x).toBeLessThan(c.bounds.maxX);
      expect(p.y).toBeGreaterThanOrEqual(c.bounds.minY);
      expect(p.y).toBeLessThan(c.bounds.maxY);
      const d = Math.hypot(p.x - c.centerX, p.y - c.centerY);
      expect(d).toBeLessThanOrEqual(c.radiusM + 1e-9);
    }
    const s = chunkSphere(2, -1, 600);
    expect(s).toEqual({ centerX: 1500, centerY: -300, radiusM: 600 * Math.SQRT1_2 });
    expect(chunkBounds(2, -1, 600)).toEqual({ minX: 1200, maxX: 1800, minY: -600, maxY: 0 });
  });

  it("una huella de zoom cercano descarta la mayoria de los chunks; la huella entera no descarta ninguno", () => {
    const chunks = chunkByCell(pts, (p) => p.x, (p) => p.y);
    const close: WorldRect = { minX: 1000, maxX: 1900, minY: 1000, maxY: 1600 };
    const visibleClose = chunks.filter((c) => rectIntersects(c.bounds, close));
    expect(visibleClose.length).toBeGreaterThan(0);
    expect(visibleClose.length / chunks.length).toBeLessThan(0.25);
    const full: WorldRect = { minX: -100, maxX: 6100, minY: -100, maxY: 4300 };
    const visibleFull = chunks.filter((c) => rectIntersects(c.bounds, full));
    expect(visibleFull.length).toBe(chunks.length);
  });

  it("orden determinista por clave y celdas negativas correctas", () => {
    const chunks = chunkByCell(
      [{ x: -1, y: -1 }, { x: 0, y: 0 }, { x: -601, y: 5 }],
      (p) => p.x, (p) => p.y
    );
    const keys = chunks.map((c) => c.key);
    expect(keys).toEqual([...keys].sort());
    expect(byKeyHas(chunks, "-1,-1")).toBe(true);
    expect(byKeyHas(chunks, "-2,0")).toBe(true);
  });
});

function byKeyHas(chunks: { key: string }[], key: string): boolean {
  return chunks.some((c) => c.key === key);
}

describe("rectangulos y margen (Fase 16)", () => {
  it("expandWorldRect y pointInRect", () => {
    const r = expandWorldRect({ minX: 0, maxX: 100, minY: 0, maxY: 50 }, 10);
    expect(r).toEqual({ minX: -10, maxX: 110, minY: -10, maxY: 60 });
    expect(pointInRect(r, -10, 60)).toBe(true);
    expect(pointInRect(r, 111, 0)).toBe(false);
  });

  it("viewMarginM: piso de 250 m y 20% del lado mayor", () => {
    expect(viewMarginM({ minX: 0, maxX: 1000, minY: 0, maxY: 800 })).toBe(250);
    expect(viewMarginM({ minX: 0, maxX: 10000, minY: 0, maxY: 4000 })).toBe(2000);
  });
});

describe("chooseBuildingCellM (Fase 16)", () => {
  it("edificios agrupados: la celda minima ya entra en el tope", () => {
    const items: { x: number; y: number; kind: string }[] = [];
    for (let i = 0; i < 200; i++) {
      items.push({ x: (i % 20) * 20, y: Math.floor(i / 20) * 20, kind: i % 2 ? "a" : "b" });
    }
    const pick = chooseBuildingCellM(items, 96);
    expect(pick.cellM).toBe(600);
    expect(pick.meshCount).toBeLessThanOrEqual(96);
  });

  it("edificios repartidos en 12 km: la escalera sube hasta entrar en el tope", () => {
    const items: { x: number; y: number; kind: string }[] = [];
    for (let i = 0; i < 60; i++) {
      for (let j = 0; j < 40; j++) {
        items.push({ x: i * 200, y: j * 200, kind: ["a", "b", "c", "d"][(i + j) % 4] });
      }
    }
    expect(buildingMeshCount(items, 600)).toBeGreaterThan(96);
    const pick = chooseBuildingCellM(items, 96);
    expect(pick.cellM).toBeGreaterThan(600);
    expect(pick.meshCount).toBeLessThanOrEqual(96);
    // El conteo reportado es el del tamano elegido.
    expect(pick.meshCount).toBe(buildingMeshCount(items, pick.cellM));
  });
});

describe("shouldUpdateNode (Fase 16)", () => {
  const base = { inView: false, always: false, lastUpdateMs: 1000, nowMs: 1000 };
  it("en vista o siempre: actualiza en cada frame", () => {
    expect(shouldUpdateNode({ ...base, inView: true })).toBe(true);
    expect(shouldUpdateNode({ ...base, always: true })).toBe(true);
    expect(shouldUpdateNode({ ...base, inView: true, nowMs: 1001 })).toBe(true);
  });
  it("fuera de vista: solo al cumplirse la cadencia de 500 ms", () => {
    expect(shouldUpdateNode({ ...base, nowMs: 1000 + OFFVIEW_UPDATE_MS - 1 })).toBe(false);
    expect(shouldUpdateNode({ ...base, nowMs: 1000 + OFFVIEW_UPDATE_MS })).toBe(true);
    expect(shouldUpdateNode({ ...base, nowMs: 1000 + OFFVIEW_UPDATE_MS * 3 })).toBe(true);
  });
  it("cadencia configurable", () => {
    expect(shouldUpdateNode({ ...base, nowMs: 1200, offViewMs: 250 })).toBe(false);
    expect(shouldUpdateNode({ ...base, nowMs: 1250, offViewMs: 250 })).toBe(true);
  });
});

describe("offscreenPx (Fase 16)", () => {
  it("dentro, borde con margen y fuera", () => {
    expect(offscreenPx(100, 100, 10, 800, 600)).toBe(false);
    expect(offscreenPx(-10, 100, 10, 800, 600)).toBe(false); // justo en el margen
    expect(offscreenPx(-11, 100, 10, 800, 600)).toBe(true);
    expect(offscreenPx(810, 100, 10, 800, 600)).toBe(false);
    expect(offscreenPx(811, 100, 10, 800, 600)).toBe(true);
    expect(offscreenPx(100, 611, 10, 800, 600)).toBe(true);
  });
});

describe("reentrada sin costo de correccion (Fase 16)", () => {
  // El estado renderizado es funcion pura del tiempo: muestrear un
  // avion en T tras haberlo muestreado en todos los frames previos
  // da EXACTAMENTE lo mismo que muestrearlo solo en T. Por eso el
  // renderer puede saltar las actualizaciones de los aviones fuera
  // de vista: al reentrar, el nodo cae donde debe, sin deriva.
  const fixes: BufferedFix[] = [];
  for (let i = 0; i <= 6; i++) {
    const t = i * 5000;
    fixes.push({
      x: 100 * (t / 1000), y: 20 * Math.sin(i), altFt: 3000 + i * 100,
      ground: false, gsKt: 194.4, trackDeg: 90, vrFpm: 1200, atMs: t,
    });
  }

  it("sampleDelayed: muestreo directo en T == muestreo frame a frame hasta T", () => {
    const T = 27500;
    const direct = sampleDelayed(fixes, T, createMotionSample());
    const stepped = createMotionSample();
    for (let t = 0; t <= T; t += 100) sampleDelayed(fixes, t, stepped);
    expect(stepped.x).toBe(direct.x);
    expect(stepped.y).toBe(direct.y);
    expect(stepped.altFt).toBe(direct.altFt);
    expect(stepped.headingDeg).toBe(direct.headingDeg);
  });

  it("motionSample: idem con el predictor en tiempo real (trayectoria recta)", () => {
    const mkState = () => {
      const st = createMotionState();
      const f0: MotionFix = { x: 0, y: 0, altFt: 3000, ground: false, gsKt: 194.4, trackDeg: 90, vrFpm: 0 };
      const f1: MotionFix = { x: 500, y: 0, altFt: 3000, ground: false, gsKt: 194.4, trackDeg: 90, vrFpm: 0 };
      motionOnFix(st, f0, 0);
      motionOnFix(st, f1, 5000);
      return st;
    };
    const T = 12000;
    const direct = motionSample(mkState(), T, createMotionSample());
    const st = mkState();
    const stepped = createMotionSample();
    for (let t = 5000; t <= T; t += 100) motionSample(st, t, stepped);
    expect(Math.abs(stepped.x - direct.x)).toBeLessThan(1e-6);
    expect(Math.abs(stepped.y - direct.y)).toBeLessThan(1e-6);
  });
});
