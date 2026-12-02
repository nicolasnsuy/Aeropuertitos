// Fase 18: la matematica vial pura (clases de marcas por ancho,
// polilineas corridas, rayado de lotes, postes de alumbrado).
import { describe, expect, it } from "vitest";
import type { GeoFeature } from "./types";
import {
  PARKING_STRIPE_SPACING_M,
  STREETLIGHT_MAX_PER_PLATE,
  STREETLIGHT_SPACING_M,
  offsetPolyline,
  parkingStripeLines,
  roadMarkings,
  streetlightPoints,
} from "./roads";
import type { Pt } from "./terminalFront";

describe("roadMarkings", () => {
  it("gradua por ancho: barrio liso, mediana con raya, ancha con bordes", () => {
    expect(roadMarkings(8)).toEqual({ edges: false, dash: false });
    expect(roadMarkings(10)).toEqual({ edges: false, dash: true });
    expect(roadMarkings(11)).toEqual({ edges: false, dash: true });
    expect(roadMarkings(15)).toEqual({ edges: true, dash: true });
    expect(roadMarkings(22)).toEqual({ edges: true, dash: true });
    expect(roadMarkings(26)).toEqual({ edges: true, dash: true });
  });

  it("ancho ausente cae al default de 10 m", () => {
    expect(roadMarkings(null)).toEqual({ edges: false, dash: true });
    expect(roadMarkings(undefined)).toEqual({ edges: false, dash: true });
    expect(roadMarkings(0)).toEqual({ edges: false, dash: true });
  });
});

describe("offsetPolyline", () => {
  it("corre una recta en perpendicular, con el signo esperado", () => {
    const path: Pt[] = [[0, 0], [100, 0]];
    for (const p of offsetPolyline(path, 5)) expect(p[1]).toBeCloseTo(5, 6);
    for (const p of offsetPolyline(path, -3)) expect(p[1]).toBeCloseTo(-3, 6);
    for (const p of offsetPolyline(path, 0)) expect(p[1]).toBeCloseTo(0, 6);
  });

  it("en una L mantiene los vertices a la distancia pedida del original", () => {
    const path: Pt[] = [[0, 0], [100, 0], [100, 100]];
    const off = offsetPolyline(path, 4);
    expect(off).toHaveLength(3);
    expect(Math.hypot(off[0][0] - 0, off[0][1] - 0)).toBeCloseTo(4, 5);
    expect(Math.hypot(off[2][0] - 100, off[2][1] - 100)).toBeCloseTo(4, 5);
  });
});

describe("parkingStripeLines", () => {
  const rect: Pt[] = [[0, 0], [100, 0], [100, 52], [0, 52]];

  it("lote grande: filas paralelas al eje largo con el paso de boxes", () => {
    const lines = parkingStripeLines(rect, 5200);
    expect(lines.length).toBeGreaterThanOrEqual(8);
    for (let i = 1; i < lines.length; i++) {
      expect(lines[i].a[1] - lines[i - 1].a[1]).toBeCloseTo(PARKING_STRIPE_SPACING_M, 5);
    }
    for (const ln of lines) {
      expect(ln.a[0]).toBe(0);
      expect(ln.b[0]).toBe(100);
    }
  });

  it("lote chico o sin superficie suficiente: sin rayado", () => {
    expect(parkingStripeLines(rect, 500)).toEqual([]);
    expect(parkingStripeLines([[0, 0], [10, 0]], 5000)).toEqual([]);
  });

  it("lote alto y angosto: las filas giran con el eje largo", () => {
    const tall: Pt[] = [[0, 0], [40, 0], [40, 120], [0, 120]];
    const lines = parkingStripeLines(tall, 4800);
    expect(lines.length).toBeGreaterThanOrEqual(5);
    for (const ln of lines) {
      expect(ln.a[1]).toBe(0);
      expect(ln.b[1]).toBe(120);
    }
  });
});

function roadFeature(path: Pt[], width: number): GeoFeature {
  return { kind: "road", ref: null, name: null, width, polygon: false, height: null, path } as GeoFeature;
}

describe("streetlightPoints", () => {
  const extent = { minX: -1000, maxX: 1000, minY: -1000, maxY: 1000 };

  it("avenida ancha: postes cada 45 m alternando vereda, corridos del borde", () => {
    const pts = streetlightPoints([roadFeature([[0, 0], [500, 0]], 26)], extent);
    expect(pts.length).toBe(11); // 22,5 + k*45 < 500
    for (let i = 1; i < pts.length; i++) {
      expect(pts[i].side).toBe(pts[i - 1].side === 1 ? -1 : 1);
      const along = pts[i].x - pts[i - 1].x;
      expect(Math.abs(along)).toBeCloseTo(STREETLIGHT_SPACING_M, 0);
    }
    for (const p of pts) expect(Math.abs(p.y)).toBeCloseTo(26 / 2 + 1.2, 5);
  });

  it("calle angosta no lleva postes; la extension recorta", () => {
    expect(streetlightPoints([roadFeature([[0, 0], [500, 0]], 15)], extent)).toEqual([]);
    const cut = streetlightPoints(
      [roadFeature([[0, 0], [500, 0]], 26)],
      { minX: -10, maxX: 120, minY: -100, maxY: 100 }
    );
    expect(cut.length).toBeGreaterThanOrEqual(2);
    expect(cut.length).toBeLessThan(11);
    for (const p of cut) expect(p.x).toBeLessThanOrEqual(120);
  });

  it("el tope por placa se respeta", () => {
    const roads: GeoFeature[] = [];
    for (let i = 0; i < 40; i++) roads.push(roadFeature([[0, i * 100], [2000, i * 100]], 26));
    const pts = streetlightPoints(roads, { minX: -100, maxX: 3000, minY: -100, maxY: 5000 });
    expect(pts.length).toBe(STREETLIGHT_MAX_PER_PLATE);
  });
});
