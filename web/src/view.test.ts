import { describe, expect, it } from "vitest";
import {
  TILT_FACTOR,
  airportOffset,
  fitRectForFeatures,
  fitViewForRect,
  mergeAircraft,
  screenToWorld,
  worldToScreen,
  type ViewState,
} from "./view";
import type { LiveAircraft } from "./types";

const W = 1600;
const H = 900;

describe("proyeccion de vista", () => {
  it("round-trip mundo-pantalla-mundo en modo inclinado", () => {
    const view: ViewState = { cx: 1200, cy: -800, scale: 0.23, tilt: true };
    for (const [x, y] of [[0, 0], [35998, -11331], [-4200, 3100], [123.4, -987.6]] as const) {
      const [sx, sy] = worldToScreen(x, y, view, W, H);
      const [bx, by] = screenToWorld(sx, sy, view, W, H);
      expect(bx).toBeCloseTo(x, 6);
      expect(by).toBeCloseTo(y, 6);
    }
  });

  it("round-trip en modo cenital", () => {
    const view: ViewState = { cx: -500, cy: 250, scale: 1.4, tilt: false };
    const [sx, sy] = worldToScreen(3000, -1500, view, W, H);
    const [bx, by] = screenToWorld(sx, sy, view, W, H);
    expect(bx).toBeCloseTo(3000, 6);
    expect(by).toBeCloseTo(-1500, 6);
  });

  it("el modo inclinado comprime el eje Y por TILT_FACTOR y el cenital no", () => {
    const base = { cx: 0, cy: 0, scale: 0.1 };
    const [, syTilt] = worldToScreen(0, 1000, { ...base, tilt: true }, W, H);
    const [, syFlat] = worldToScreen(0, 1000, { ...base, tilt: false }, W, H);
    expect(H / 2 - syTilt).toBeCloseTo(1000 * 0.1 * TILT_FACTOR, 6);
    expect(H / 2 - syFlat).toBeCloseTo(1000 * 0.1, 6);
    // El eje X no se comprime en ningun modo
    const [sxTilt] = worldToScreen(1000, 0, { ...base, tilt: true }, W, H);
    expect(sxTilt - W / 2).toBeCloseTo(100, 6);
  });

  it("el centro de la vista cae en el centro de la pantalla", () => {
    const view: ViewState = { cx: 777, cy: -333, scale: 0.5, tilt: true };
    expect(worldToScreen(777, -333, view, W, H)).toEqual([W / 2, H / 2]);
  });
});

describe("offset entre aeropuertos (marco regional)", () => {
  const IAD = { lat: 38.9531, lon: -77.4565 };
  const DCA = { lat: 38.8512, lon: -77.0402 };

  it("el origen de DCA cae al sudeste de IAD en el marco de IAD", () => {
    const [x, y] = airportOffset(IAD, DCA);
    // Con la proyeccion real: ~36,0 km al este y ~11,3 km al sur.
    expect(x).toBeGreaterThan(35000);
    expect(x).toBeLessThan(37000);
    expect(y).toBeGreaterThan(-11700);
    expect(y).toBeLessThan(-10900);
    // Distancia total IAD-DCA ~37,7 km
    expect(Math.hypot(x, y)).toBeGreaterThan(36500);
    expect(Math.hypot(x, y)).toBeLessThan(39000);
  });

  it("el offset inverso es el negativo salvo el coseno del origen (~52 m)", () => {
    // La proyeccion equirectangular escala X con cos(lat del origen), asi que
    // el camino inverso difiere en decenas de metros; se toleran 120 m.
    const [x1, y1] = airportOffset(IAD, DCA);
    const [x2, y2] = airportOffset(DCA, IAD);
    expect(Math.abs(x2 + x1)).toBeLessThan(120);
    expect(Math.abs(y2 + y1)).toBeLessThan(1);
  });
});

describe("encuadre inicial (fit, Fase 11)", () => {
  const feat = (kind: string, path: [number, number][]) => ({
    kind, ref: null, name: null, width: null, path, polygon: false,
  });

  it("fitRectForFeatures usa solo los kinds del campo y devuelve null sin ellos", () => {
    expect(fitRectForFeatures([feat("road", [[-9999, -9999], [9999, 9999]])])).toBeNull();
    expect(fitRectForFeatures([])).toBeNull();
    const r = fitRectForFeatures([
      feat("runway", [[-100, -50], [100, 50]]),
      feat("water", [[-9999, -9999], [9999, 9999]]), // no cuenta
    ]);
    expect(r).toEqual({ minX: -100, maxX: 100, minY: -50, maxY: 50 });
  });

  it("la regional: el rectangulo abarca las dos placas y la vista las contiene a ambas", () => {
    const IAD = { lat: 38.9531, lon: -77.4565 };
    const DCA = { lat: 38.8512, lon: -77.0402 };
    const [ox, oy] = airportOffset(IAD, DCA);
    // IAD alrededor de su origen; DCA (mas chico) trasladado por el offset.
    const features = [
      feat("runway", [[-3200, -1900], [3200, 1900]]),
      feat("runway", [[ox - 1500, oy - 1100], [ox + 1500, oy + 1100]]),
      feat("terminal", [[ox - 300, oy - 200], [ox + 300, oy + 200]]),
    ];
    const rect = fitRectForFeatures(features)!;
    expect(rect.minX).toBeCloseTo(-3200);
    expect(rect.maxX).toBeCloseTo(ox + 1500);
    expect(rect.minY).toBeCloseTo(oy - 1100);
    expect(rect.maxY).toBeCloseTo(1900);
    // La vista de encuadre (1920x1080, inclinada) contiene en pantalla
    // las cuatro esquinas de AMBAS placas: entran los dos aeropuertos.
    const view = fitViewForRect(rect, 1920, 1080, true);
    for (const [x, y] of [
      [rect.minX, rect.minY], [rect.minX, rect.maxY],
      [rect.maxX, rect.minY], [rect.maxX, rect.maxY],
      [-3200, -1900], [3200, 1900],
      [ox - 1500, oy - 1100], [ox + 1500, oy + 1100],
    ] as const) {
      const [sx, sy] = worldToScreen(x, y, view, 1920, 1080);
      expect(sx).toBeGreaterThanOrEqual(0);
      expect(sx).toBeLessThanOrEqual(1920);
      expect(sy).toBeGreaterThanOrEqual(0);
      expect(sy).toBeLessThanOrEqual(1080);
    }
    // El centro de la vista es el punto medio entre las dos placas.
    expect(view.cx).toBeCloseTo((rect.minX + rect.maxX) / 2);
    expect(view.cy).toBeCloseTo((rect.minY + rect.maxY) / 2);
  });

  it("un aeropuerto solo: misma cuenta de siempre (margen 1,1 y topes de escala)", () => {
    const rect = { minX: -3500, maxX: 3500, minY: -2000, maxY: 2000 };
    const view = fitViewForRect(rect, 1600, 900, true);
    const bw = 7000 * 1.1;
    const bh = 4000 * 1.1;
    const want = Math.min(2.5, Math.max(0.012, Math.min(1600 / bw, 900 / (bh * TILT_FACTOR))));
    expect(view.scale).toBeCloseTo(want, 10);
    expect(view.cx).toBe(0);
    expect(view.cy).toBe(0);
    expect(view.tilt).toBe(true);
    // Rectangulo minusculo: el piso de 500 m por lado manda.
    const tiny = fitViewForRect({ minX: 0, maxX: 10, minY: 0, maxY: 10 }, 1600, 900, false);
    expect(tiny.scale).toBeCloseTo(Math.min(1600 / 500, 900 / 500), 10);
  });
});

function ac(hex: string, seenSec: number | null, callsign = "UAL1"): LiveAircraft {
  return {
    hex, callsign, reg: null, type: "B738", desc: null, year: null,
    category: "A3", lat: 38.9, lon: -77.4, altFt: 3000, ground: false,
    speedKt: 250, track: 90, vertRate: 0, squawk: null, seenSec, stand: null,
  };
}

describe("mergeAircraft (dedupe regional)", () => {
  it("deduplica por hex conservando la posicion mas fresca y su fuente", () => {
    const merged = mergeAircraft([
      { icao: "KIAD", aircraft: [ac("abc", 12), ac("def", 3)] },
      { icao: "KDCA", aircraft: [ac("abc", 4), ac("ghi", 8)] },
    ]);
    expect(merged).toHaveLength(3);
    const abc = merged.find((a) => a.hex === "abc")!;
    expect(abc.seenSec).toBe(4);
    expect(abc.srcIcao).toBe("KDCA");
    expect(merged.find((a) => a.hex === "def")!.srcIcao).toBe("KIAD");
  });

  it("seenSec null vale infinito: gana el que tiene dato", () => {
    const merged = mergeAircraft([
      { icao: "KIAD", aircraft: [ac("abc", null)] },
      { icao: "KDCA", aircraft: [ac("abc", 30)] },
    ]);
    expect(merged[0].srcIcao).toBe("KDCA");
  });
});
