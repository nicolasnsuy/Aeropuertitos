import { describe, expect, it } from "vitest";
import {
  SAT_NIGHT_GRADE,
  chooseZoom,
  globalPxToLatLon,
  latLonToGlobalPx,
  latLonToLocal,
  localToLatLon,
  metersPerPixelAt,
  satTileKey,
  satTileUrl,
  tileDrawRect,
  tilesForExtent,
} from "./satMath";

const IAD = { lat: 38.9531, lon: -77.4565 };
const DCA = { lat: 38.8512, lon: -77.0402 };

describe("local <-> lat/lon", () => {
  it("el origen local es la lat/lon del aeropuerto", () => {
    expect(localToLatLon(0, 0, IAD)).toEqual(IAD);
    expect(latLonToLocal(IAD.lat, IAD.lon, IAD)).toEqual([0, 0]);
  });
  it("ida y vuelta cierra dentro de un metro", () => {
    for (const [x, y] of [[3000, -1500], [-4200, 2600], [0, 5000]] as const) {
      const ll = localToLatLon(x, y, DCA);
      const [bx, by] = latLonToLocal(ll.lat, ll.lon, DCA);
      expect(Math.abs(bx - x)).toBeLessThan(1);
      expect(Math.abs(by - y)).toBeLessThan(1);
    }
  });
  it("el offset regional DCA-en-IAD coincide con projectLatLon (~36 km E, ~11,3 km S)", () => {
    const [x, y] = latLonToLocal(DCA.lat, DCA.lon, IAD);
    expect(x).toBeGreaterThan(35000);
    expect(x).toBeLessThan(37000);
    expect(y).toBeLessThan(-10500);
    expect(y).toBeGreaterThan(-12000);
  });
});

describe("Web Mercator", () => {
  it("pixeles globales: ida y vuelta", () => {
    const [px, py] = latLonToGlobalPx(IAD.lat, IAD.lon, 16);
    const ll = globalPxToLatLon(px, py, 16);
    expect(Math.abs(ll.lat - IAD.lat)).toBeLessThan(1e-6);
    expect(Math.abs(ll.lon - IAD.lon)).toBeLessThan(1e-6);
  });
  it("el tile de IAD a z16 es el conocido 18667/25057", () => {
    const [px, py] = latLonToGlobalPx(IAD.lat, IAD.lon, 16);
    expect(Math.floor(px / 256)).toBe(18667);
    expect(Math.floor(py / 256)).toBe(25057);
  });
  it("m/px se duplica al bajar un zoom y chooseZoom lo invierte", () => {
    const m16 = metersPerPixelAt(IAD.lat, 16);
    expect(metersPerPixelAt(IAD.lat, 15)).toBeCloseTo(m16 * 2, 5);
    expect(chooseZoom(m16, IAD.lat)).toBe(16);
    expect(chooseZoom(0.4, IAD.lat)).toBe(18); // detalle de la Fase 8.2
    expect(chooseZoom(0.01, IAD.lat)).toBe(19); // capado
    expect(chooseZoom(500, IAD.lat)).toBe(12); // capado
  });
});

describe("tilesForExtent y tileDrawRect", () => {
  const extent = { minX: -3500, maxX: 3500, minY: -2500, maxY: 2500 };
  it("cubre la extension sin huecos en las esquinas", () => {
    const tiles = tilesForExtent(extent, IAD, 16);
    expect(tiles.length).toBeGreaterThan(50);
    const keys = new Set(tiles.map(satTileKey));
    // las cuatro esquinas de la extension caen en tiles del conjunto
    for (const [x, y] of [[extent.minX, extent.minY], [extent.minX, extent.maxY], [extent.maxX, extent.minY], [extent.maxX, extent.maxY]] as const) {
      const ll = localToLatLon(x, y, IAD);
      const [px, py] = latLonToGlobalPx(ll.lat, ll.lon, 16);
      expect(keys.has(`16/${Math.floor(px / 256)}/${Math.floor(py / 256)}`)).toBe(true);
    }
  });
  it("el rectangulo de dibujo de un tile mide ~256/mpp*ppm y cae dentro del canvas", () => {
    const tiles = tilesForExtent(extent, IAD, 16);
    const ppm = 0.5;
    const W = (extent.maxX - extent.minX) * ppm;
    const H = (extent.maxY - extent.minY) * ppm;
    for (const t of tiles.slice(0, 12)) {
      const r = tileDrawRect(t, extent, IAD, ppm);
      expect(r.dw).toBeGreaterThan(200 * ppm * 1.8);
      expect(r.dw).toBeLessThan(280 * ppm * 2.1);
      expect(r.dx).toBeGreaterThan(-r.dw);
      expect(r.dx).toBeLessThan(W);
      expect(r.dy).toBeGreaterThan(-r.dh);
      expect(r.dy).toBeLessThan(H);
    }
  });
  it("tiles vecinos comparten borde (sin costuras sistematicas)", () => {
    const tiles = tilesForExtent(extent, IAD, 16);
    const byKey = new Map(tiles.map((t) => [satTileKey(t), t]));
    const t0 = tiles[0];
    const east = byKey.get(`16/${t0.x + 1}/${t0.y}`);
    if (east) {
      const r0 = tileDrawRect(t0, extent, IAD, 1);
      const r1 = tileDrawRect(east, extent, IAD, 1);
      expect(Math.abs(r0.dx + r0.dw - r1.dx)).toBeLessThan(2);
    }
  });
  it("la URL pasa por el proxy propio", () => {
    expect(satTileUrl({ z: 16, x: 1, y: 2 })).toBe("/api/sat/16/1/2");
  });
  it("la calificacion nocturna oscurece y enfria (factores en (0,1), rojo el mas castigado)", () => {
    const [r, g, b] = SAT_NIGHT_GRADE.multiply;
    for (const f of [r, g, b]) {
      expect(f).toBeGreaterThan(0);
      expect(f).toBeLessThan(1);
    }
    expect(r).toBeLessThan(g);
    expect(g).toBeLessThan(b);
    expect(SAT_NIGHT_GRADE.overlayAlpha).toBeGreaterThan(0);
    expect(SAT_NIGHT_GRADE.overlayAlpha).toBeLessThan(0.5);
  });
});
