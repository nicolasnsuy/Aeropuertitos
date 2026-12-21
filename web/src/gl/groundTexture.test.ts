import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { GeoFeature } from "../types";
import { airportOffset } from "../view";
import { CENITAL_ORBIT, groundFootprintRect } from "./cameraOrbit";
import {
  BACKDROP_EXPAND_SHARE,
  REGIONAL_BASE_MAX_PX,
  SCENE_FRAME_MARGIN_M,
  backdropRect,
  baseTextureMaxPx,
  frameMinScale,
  groundExtent,
  sceneFrame,
  texturePlan,
  unionExtents,
  type GroundExtent,
} from "./groundTexture";

function feat(kind: string, path: [number, number][]): GeoFeature {
  return { kind, ref: null, name: null, width: null, path, polygon: false };
}

describe("groundExtent", () => {
  it("usa solo los kinds del campo de vuelo y aplica el padding", () => {
    const features = [
      feat("runway", [[-100, -200], [100, 200]]),
      feat("road", [[-9000, -9000], [9000, 9000]]), // fuera: no cuenta
      feat("building", [[-5000, 0], [5000, 0]]), // building no cuenta (van prismas)
    ];
    const ext = groundExtent(features, 250);
    expect(ext).not.toBeNull();
    expect(ext!.minX).toBeCloseTo(-350);
    expect(ext!.maxX).toBeCloseTo(350);
    expect(ext!.minY).toBeCloseTo(-450);
    expect(ext!.maxY).toBeCloseTo(450);
  });

  it("sin features del campo devuelve null", () => {
    expect(groundExtent([feat("road", [[0, 0], [1, 1]])] )).toBeNull();
    expect(groundExtent([])).toBeNull();
  });
});

describe("texturePlan", () => {
  it("capa el lado largo a 4096 px y reporta metros por pixel", () => {
    const plan = texturePlan({ minX: 0, maxX: 8000, minY: 0, maxY: 4000 });
    expect(plan.widthPx).toBe(4096);
    expect(plan.heightPx).toBe(2048);
    expect(plan.metersPerPixel).toBeCloseTo(8000 / 4096);
    expect(plan.centerX).toBeCloseTo(4000);
    expect(plan.centerY).toBeCloseTo(2000);
  });

  it("respeta un maximo custom", () => {
    const plan = texturePlan({ minX: 0, maxX: 1000, minY: 0, maxY: 1000 }, 500);
    expect(plan.widthPx).toBe(500);
    expect(plan.ppm).toBeCloseTo(0.5);
  });
});

describe("Fase 39: marco de escena, piso de zoom y fondo", () => {
  const rect = (minX: number, maxX: number, minY: number, maxY: number): GroundExtent => ({ minX, maxX, minY, maxY });

  it("unionExtents combina cajas y descarta entradas vacías", () => {
    expect(unionExtents([])).toBeNull();
    expect(unionExtents([rect(0, 10, 0, 10)])).toEqual(rect(0, 10, 0, 10));
    expect(unionExtents([rect(0, 10, -5, 10), rect(-20, 3, 0, 40)])).toEqual(rect(-20, 10, -5, 40));
  });

  it("sceneFrame agranda la unión por el margen (1,5 km por defecto)", () => {
    expect(SCENE_FRAME_MARGIN_M).toBe(1500);
    expect(sceneFrame([rect(0, 1000, 0, 2000)])).toEqual(rect(-1500, 2500, -1500, 3500));
    expect(sceneFrame([rect(0, 1000, 0, 2000)], 100)).toEqual(rect(-100, 1100, -100, 2100));
    expect(sceneFrame([])).toBeNull();
  });

  it("frameMinScale es la cuenta del encuadre: el marco entra justo", () => {
    const frame = rect(0, 8000, 0, 6000);
    // Cenital sin giro: manda la dimensión más exigente.
    expect(frameMinScale(frame, 1920, 1080, { azimuthDeg: 0, tiltFactor: 1 })).toBeCloseTo(1080 / 6000);
    // Inclinada clásica: la altura se comprime y afloja el piso.
    expect(frameMinScale(frame, 1920, 1080, { azimuthDeg: 0, tiltFactor: 0.5 })).toBeCloseTo(1920 / 8000);
    // Datos sin sentido: 0 (sin piso, manda el global).
    expect(frameMinScale(frame, 0, 1080, { azimuthDeg: 0, tiltFactor: 1 })).toBe(0);
    expect(frameMinScale(rect(0, 0, 0, 0), 1920, 1080, { azimuthDeg: 0, tiltFactor: 1 })).toBe(0);
    expect(frameMinScale(frame, 1920, 1080, { azimuthDeg: 0, tiltFactor: 0 })).toBe(0);
  });

  it("backdropRect expande el marco por el lado mayor", () => {
    const bd = backdropRect(rect(0, 8000, 0, 6000));
    const m = BACKDROP_EXPAND_SHARE * 8000;
    expect(bd).toEqual(rect(-m, 8000 + m, -m, 6000 + m));
  });

  describe("con la geometría real de los cuatro aeropuertos y la Regional", () => {
    const load = (icao: string) =>
      JSON.parse(readFileSync(new URL(`../../public/geometry/${icao}.json`, import.meta.url), "utf8")) as {
        origin: { lat: number; lon: number };
        features: GeoFeature[];
      };
    const extents = new Map<string, GroundExtent>();
    for (const icao of ["KIAD", "KDCA", "SKBO", "SUMU"]) {
      extents.set(icao, groundExtent(load(icao).features)!);
    }
    const iad = load("KIAD"), dca = load("KDCA");
    const [ox, oy] = airportOffset(iad.origin, dca.origin);
    const dcaEnIad = ((): GroundExtent => {
      const e = extents.get("KDCA")!;
      return { minX: e.minX + ox, maxX: e.maxX + ox, minY: e.minY + oy, maxY: e.maxY + oy };
    })();
    const escenas: [string, GroundExtent[]][] = [
      ["KIAD", [extents.get("KIAD")!]],
      ["KDCA", [extents.get("KDCA")!]],
      ["SKBO", [extents.get("SKBO")!]],
      ["SUMU", [extents.get("SUMU")!]],
      ["REGIONAL", [extents.get("KIAD")!, dcaEnIad]],
    ];
    // La órbita de tinta vigente en el navegador (DEFAULT_ORBIT con INK).
    const INK_ORBIT = { azimuthDeg: 28, tiltFactor: Math.SQRT1_2 };
    const PANTALLAS: [number, number][] = [[1920, 1080], [1500, 844], [1366, 768], [2560, 1440]];

    it("el piso de escena es varias veces el global viejo (0,012) y la Regional admite más lejos", () => {
      for (const [nombre, exts] of escenas) {
        const frame = sceneFrame(exts)!;
        const piso = frameMinScale(frame, 1920, 1080, INK_ORBIT);
        expect(piso, nombre).toBeGreaterThan(0.012 * 3);
        if (nombre === "REGIONAL") {
          expect(piso).toBeGreaterThan(0.03);
          expect(piso).toBeLessThan(0.055);
        } else {
          expect(piso, nombre).toBeGreaterThan(0.09);
          expect(piso, nombre).toBeLessThan(0.21);
        }
        // Al piso, el ancho visible queda en el orden del marco (no 160 km).
        const anchoVisibleKm = 1920 / piso / 1000;
        const anchoMarcoKm = (frame.maxX - frame.minX) / 1000;
        expect(anchoVisibleKm, nombre).toBeLessThan(anchoMarcoKm * 2.2);
        expect(anchoVisibleKm, nombre).toBeLessThan(50);
      }
    });

    it("al piso, la huella completa (tinta y cenital) entra en el rect de fondo", () => {
      for (const [nombre, exts] of escenas) {
        const frame = sceneFrame(exts)!;
        const bd = backdropRect(frame);
        const cx = (frame.minX + frame.maxX) / 2;
        const cy = (frame.minY + frame.maxY) / 2;
        for (const [W, H] of PANTALLAS) {
          const piso = frameMinScale(frame, W, H, INK_ORBIT);
          for (const orb of [INK_ORBIT, CENITAL_ORBIT]) {
            const fp = groundFootprintRect({ cx, cy, scale: piso }, orb, W, H);
            expect(fp.minX, `${nombre} ${W}x${H}`).toBeGreaterThanOrEqual(bd.minX);
            expect(fp.maxX, `${nombre} ${W}x${H}`).toBeLessThanOrEqual(bd.maxX);
            expect(fp.minY, `${nombre} ${W}x${H}`).toBeGreaterThanOrEqual(bd.minY);
            expect(fp.maxY, `${nombre} ${W}x${H}`).toBeLessThanOrEqual(bd.maxY);
          }
        }
        // Y el fondo es mucho más chico que el mundo de 140 km de antes.
        const areaKm2 = ((bd.maxX - bd.minX) / 1000) * ((bd.maxY - bd.minY) / 1000);
        expect(areaKm2, nombre).toBeLessThan(19600);
        if (nombre !== "REGIONAL") expect(areaKm2, nombre).toBeLessThan(1000);
      }
    });
  });
});

describe("baseTextureMaxPx (Fase 11: dos placas residentes)", () => {
  it("con una sola placa manda el tope de calidad, sin cambios", () => {
    expect(baseTextureMaxPx(4096, 1)).toBe(4096);
    expect(baseTextureMaxPx(3072, 1)).toBe(3072);
    expect(baseTextureMaxPx(2048, 1)).toBe(2048);
  });

  it("con dos placas cada base se capa a 2048 (memoria de GPU en la Pi)", () => {
    expect(REGIONAL_BASE_MAX_PX).toBe(2048);
    expect(baseTextureMaxPx(4096, 2)).toBe(2048);
    expect(baseTextureMaxPx(3072, 2)).toBe(2048);
    // Un tope de calidad ya menor (Baja: 2048) no sube nunca.
    expect(baseTextureMaxPx(2048, 2)).toBe(2048);
    expect(baseTextureMaxPx(1024, 2)).toBe(1024);
  });
});
