import { describe, expect, it } from "vitest";
import {
  FLASHER_MAX_PX,
  FLASHER_SIZE_WORLD_M,
  LIGHT_COLORS,
  LIGHT_MAX_PX,
  LIGHT_MIN_PX,
  buildAirfieldLights,
  centerlineColorAt,
  centerlineMapColor,
  designatorHeadingDeg,
  edgeLightColor,
  lightCategoryOf,
  lightCategoryOpacity,
  lightDotOpacity,
  lightPointSizePx,
  matchRunwayEnds,
  rabbitIntensity,
  runwayHeadingDeg,
} from "./airfieldLights";
import type { GeoFeature, NasrData } from "./types";

describe("edgeLightColor (Fase 10)", () => {
  it("amarilla en la zona de precaucion de 600 m, blanca fuera", () => {
    expect(edgeLightColor(0)).toBe(LIGHT_COLORS.yellow);
    expect(edgeLightColor(600)).toBe(LIGHT_COLORS.yellow);
    expect(edgeLightColor(601)).toBe(LIGHT_COLORS.white);
    expect(edgeLightColor(2000)).toBe(LIGHT_COLORS.white);
  });
});

describe("centerlineColorAt / centerlineMapColor (Fase 10)", () => {
  it("por sentido: blanca lejos, alternada 900-300, roja en los ultimos 300", () => {
    expect(centerlineColorAt(100, 3000, 0)).toBe(LIGHT_COLORS.white);
    expect(centerlineColorAt(2400, 3000, 0)).toBe(LIGHT_COLORS.red); // quedan 600, segmento par
    expect(centerlineColorAt(2400, 3000, 1)).toBe(LIGHT_COLORS.white); // segmento impar
    expect(centerlineColorAt(2800, 3000, 1)).toBe(LIGHT_COLORS.red); // quedan 200
  });

  it("en el mapa las zonas de aviso se reflejan en AMBOS extremos", () => {
    expect(centerlineMapColor(1500, 3000)).toBe(LIGHT_COLORS.white); // centro
    expect(centerlineMapColor(2900, 3000)).toBe(LIGHT_COLORS.red); // fin B
    expect(centerlineMapColor(100, 3000)).toBe(LIGHT_COLORS.red); // fin A (espejo)
    // Zona alternada cerca de B: paridad del segmento desde A.
    expect(centerlineMapColor(2500, 3000)).toBe(LIGHT_COLORS.red); // seg 166 par
    expect(centerlineMapColor(2515, 3000)).toBe(LIGHT_COLORS.white); // seg 167 impar
    // Y cerca de A tambien alterna.
    expect(centerlineMapColor(510, 3000)).toBe(LIGHT_COLORS.red); // seg 34 par
    expect(centerlineMapColor(500, 3000)).toBe(LIGHT_COLORS.white); // seg 33 impar
  });
});

describe("rabbitIntensity (Fase 10)", () => {
  it("el primer destello es el de la estacion mas lejana y corre hacia el umbral", () => {
    expect(rabbitIntensity(23, 24, 0)).toBe(1);
    expect(rabbitIntensity(0, 24, 0)).toBe(0);
    expect(rabbitIntensity(22, 24, 0)).toBe(0);
    // A mitad de ciclo destella la estacion del medio.
    expect(rabbitIntensity(11, 24, 0.5)).toBe(1);
    expect(rabbitIntensity(23, 24, 0.5)).toBe(0);
    // Al final del ciclo, la mas cercana al umbral.
    expect(rabbitIntensity(0, 24, 0.99)).toBe(1);
  });

  it("el ciclo se repite y los indices invalidos dan 0", () => {
    expect(rabbitIntensity(23, 24, 1)).toBe(1);
    expect(rabbitIntensity(23, 24, 2.0)).toBe(1);
    expect(rabbitIntensity(24, 24, 0)).toBe(0);
    expect(rabbitIntensity(0, 0, 0)).toBe(0);
    expect(rabbitIntensity(-1, 24, 0)).toBe(0);
  });

  it("exactamente una estacion encendida por instante", () => {
    for (const t of [0, 0.13, 0.37, 0.71, 0.999]) {
      let lit = 0;
      for (let s = 0; s < 24; s++) lit += rabbitIntensity(s, 24, t);
      expect(lit).toBe(1);
    }
  });
});

describe("matchRunwayEnds (Fase 10)", () => {
  const ends = [
    { end: "01", centerline: true, tdz: true, edgeLightsEnd: null, als: "ALSF2", reil: null, vgsi: "P4L", ils: "ILS" },
    { end: "19", centerline: true, tdz: false, edgeLightsEnd: null, als: null, reil: null, vgsi: "P4R", ils: null },
  ];
  it("rumbo y designadores", () => {
    expect(runwayHeadingDeg(0, 0, 0, 3000)).toBeCloseTo(0);
    expect(runwayHeadingDeg(0, 0, 3000, 0)).toBeCloseTo(90);
    expect(designatorHeadingDeg("01C")).toBe(10);
    expect(designatorHeadingDeg("19C")).toBe(190);
    expect(designatorHeadingDeg("30")).toBe(300);
    expect(designatorHeadingDeg("XX")).toBeNull();
  });

  it("la cabecera en A es la del rumbo del path", () => {
    const m1 = matchRunwayEnds(0, 0, 0, 3000, ends);
    expect(m1.atA?.end).toBe("01");
    expect(m1.atB?.end).toBe("19");
    const m2 = matchRunwayEnds(0, 3000, 0, 0, ends);
    expect(m2.atA?.end).toBe("19");
    expect(m2.atB?.end).toBe("01");
  });
});

// Aeropuerto sintetico: una pista norte-sur de 3.000 m (A al sur,
// B al norte), la 01 con todo (CL, TDZ, ALSF2, PAPI L) y la 19 solo
// con CL y PAPI R. Mas una taxiway con nombre y otra sin nombre.
const FEATURES: GeoFeature[] = [
  { kind: "runway", ref: "01/19", name: null, width: 46, polygon: false, path: [[0, 0], [0, 3000]] },
  { kind: "taxiway", ref: "A", name: null, width: null, polygon: false, path: [[100, 0], [100, 900]] },
  { kind: "taxiway", ref: null, name: null, width: null, polygon: false, path: [[200, 0], [200, 900]] },
];
const NASR: NasrData = {
  icao: "KXXX",
  source: "test",
  effectiveDate: "2026-01-01",
  runways: [
    {
      id: "01/19", lengthFt: 9843, widthFt: 150, edgeLights: "HIRL",
      ends: [
        { end: "01", centerline: true, tdz: true, edgeLightsEnd: null, als: "ALSF2", reil: null, vgsi: "P4L", ils: "ILS" },
        { end: "19", centerline: true, tdz: false, edgeLightsEnd: null, als: null, reil: null, vgsi: "P4R", ils: null },
      ],
    },
  ],
};

describe("buildAirfieldLights (Fase 10)", () => {
  const lights = buildAirfieldLights(FEATURES, NASR, [0, 0]);
  const byKind = (k: string) => lights.filter((l) => l.kind === k);

  it("sin NASR no hay luces", () => {
    expect(buildAirfieldLights(FEATURES, null, [0, 0])).toEqual([]);
  });

  it("borde: blanco en el centro, amarillo cerca de los extremos", () => {
    const edge = byKind("edge");
    expect(edge.length).toBeGreaterThan(90);
    expect(edge.find((l) => l.y === 1500)?.c).toBe(LIGHT_COLORS.white);
    expect(edge.find((l) => l.y === 0)?.c).toBe(LIGHT_COLORS.yellow);
    expect(edge.find((l) => l.y === 3000)?.c).toBe(LIGHT_COLORS.yellow);
  });

  it("umbrales verdes y fines rojos en ambos extremos", () => {
    expect(byKind("threshold").length).toBeGreaterThan(10);
    expect(byKind("threshold").every((l) => l.c === LIGHT_COLORS.green)).toBe(true);
    expect(byKind("runwayEnd").every((l) => l.c === LIGHT_COLORS.red)).toBe(true);
  });

  it("centerline con roja plena junto a las cabeceras y blanca al centro", () => {
    const cl = byKind("centerline");
    expect(cl.length).toBeGreaterThan(190);
    expect(cl.find((l) => l.y > 2850)?.c).toBe(LIGHT_COLORS.red);
    expect(cl.find((l) => l.y < 150)?.c).toBe(LIGHT_COLORS.red);
    expect(cl.some((l) => Math.abs(l.y - 1500) < 15 && l.c === LIGHT_COLORS.white)).toBe(true);
  });

  it("TDZ solo en la cabecera que lo declara (la 01, al sur)", () => {
    const tdz = byKind("tdz");
    expect(tdz.length).toBe(30 * 6);
    expect(tdz.every((l) => l.y <= 900)).toBe(true);
  });

  it("ALSF2: barras y destelladores fuera del umbral sur, con filas rojas laterales", () => {
    const als = byKind("als");
    expect(als.length).toBeGreaterThan(100);
    expect(als.every((l) => l.y < 0)).toBe(true);
    const side = byKind("alsSide");
    expect(side.length).toBe(20);
    expect(side.every((l) => l.c === LIGHT_COLORS.red && l.y >= -300 && l.y < 0)).toBe(true);
    const fl = byKind("flasher");
    expect(fl.length).toBe(24);
    expect(fl.every((l) => l.seqTotal === 24)).toBe(true);
    expect(fl.find((l) => l.seq === 0)?.y).toBeCloseTo(-30);
    expect(fl.find((l) => l.seq === 23)?.y).toBeCloseTo(-720);
    // La 19 no tiene ALS: nada de barras al norte de la pista.
    expect(als.some((l) => l.y > 3000)).toBe(false);
  });

  it("PAPI: 4 unidades por cabecera, del lado correcto y 2 rojas cercanas + 2 blancas", () => {
    const papi = byKind("papi");
    expect(papi.length).toBe(8);
    // 01 (P4L, aterrizando hacia el norte): izquierda = oeste (x < 0), a 300 m del umbral sur.
    const p01 = papi.filter((l) => l.y === 300);
    expect(p01.length).toBe(4);
    expect(p01.every((l) => l.x < 0)).toBe(true);
    const nearest = p01.reduce((m, l) => (Math.abs(l.x) < Math.abs(m.x) ? l : m));
    const farthest = p01.reduce((m, l) => (Math.abs(l.x) > Math.abs(m.x) ? l : m));
    expect(nearest.c).toBe(LIGHT_COLORS.red);
    expect(farthest.c).toBe(LIGHT_COLORS.white);
    // 19 (P4R, aterrizando hacia el sur): derecha = oeste tambien (x < 0), a 300 m del umbral norte.
    const p19 = papi.filter((l) => l.y === 2700);
    expect(p19.length).toBe(4);
    expect(p19.every((l) => l.x < 0)).toBe(true);
  });

  it("taxiways: puntos solo sobre la que tiene nombre", () => {
    const twy = lights.filter((l) => l.kind === "twyCenter" || l.kind === "twyEdge");
    expect(twy.length).toBeGreaterThan(20);
    expect(twy.every((l) => Math.abs(l.x - 100) <= 10)).toBe(true);
    expect(byKind("twyCenter").every((l) => l.c === LIGHT_COLORS.green)).toBe(true);
    expect(byKind("twyEdge").every((l) => l.c === LIGHT_COLORS.blue)).toBe(true);
  });

  it("el offset de la escena Regional se aplica a todo", () => {
    const shifted = buildAirfieldLights(FEATURES, NASR, [1000, -500]);
    expect(shifted.length).toBe(lights.length);
    expect(shifted[0].x).toBeCloseTo(lights[0].x + 1000);
    expect(shifted[0].y).toBeCloseTo(lights[0].y - 500);
  });
});

describe("estilo de puntos: categorias y declutter (Fase 10.1)", () => {
  it("cada kind cae en su categoria", () => {
    expect(lightCategoryOf("edge")).toBe("runway");
    expect(lightCategoryOf("centerline")).toBe("runwayCenter");
    expect(lightCategoryOf("threshold")).toBe("runway");
    expect(lightCategoryOf("runwayEnd")).toBe("runway");
    expect(lightCategoryOf("als")).toBe("approach");
    expect(lightCategoryOf("alsSide")).toBe("approach");
    expect(lightCategoryOf("flasher")).toBe("approach");
    expect(lightCategoryOf("tdz")).toBe("tdz");
    expect(lightCategoryOf("papi")).toBe("papi");
    expect(lightCategoryOf("twyCenter")).toBe("taxiway");
    expect(lightCategoryOf("twyEdge")).toBe("taxiway");
  });

  it("pista y aproximacion se ven a cualquier escala (definen el aeropuerto)", () => {
    for (const s of [0.01, 0.05, 0.2, 2]) {
      expect(lightCategoryOpacity("runway", s)).toBe(1);
      expect(lightCategoryOpacity("approach", s)).toBe(1);
    }
  });

  it("el rodaje es el ultimo en aparecer: fundido 0,30 -> 0,60 (Fase 27)", () => {
    expect(lightCategoryOpacity("taxiway", 0.05)).toBe(0);
    expect(lightCategoryOpacity("taxiway", 0.1)).toBe(0);
    expect(lightCategoryOpacity("taxiway", 0.3)).toBe(0);
    expect(lightCategoryOpacity("taxiway", 0.7)).toBe(1);
    const mid = lightCategoryOpacity("taxiway", 0.45);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    // Monotono creciente dentro del rango.
    expect(lightCategoryOpacity("taxiway", 0.4)).toBeLessThan(
      lightCategoryOpacity("taxiway", 0.5)
    );
  });

  it("PAPI aparece pronto; TDZ, centerline y rodaje solo al acercar", () => {
    expect(lightCategoryOpacity("papi", 0.02)).toBe(0);
    expect(lightCategoryOpacity("papi", 0.085)).toBe(1);
    // Aeropuerto entero (~0,17 efectiva): solo borde, aproximacion y PAPI.
    for (const cat of ["tdz", "runwayCenter", "taxiway"] as const) expect(lightCategoryOpacity(cat, 0.17)).toBe(0);
    expect(lightCategoryOpacity("runway", 0.17)).toBe(1);
    expect(lightCategoryOpacity("runwayCenter", 0.8)).toBe(1);
    expect(lightCategoryOpacity("tdz", 0.8)).toBe(1);
  });

  it("lightDotOpacity es el atajo por kind de la misma regla", () => {
    expect(lightDotOpacity("twyEdge", 0.05)).toBe(0);
    expect(lightDotOpacity("edge", 0.05)).toBe(1);
    expect(lightDotOpacity("als", 0.01)).toBe(1);
  });
});

describe("estilo de puntos: tamano con tope (Fase 10.1)", () => {
  it("crece con la escala pero nunca pasa del maximo ni baja del minimo", () => {
    expect(lightPointSizePx(2.6, 0.05)).toBe(LIGHT_MIN_PX); // de lejos: piso
    expect(lightPointSizePx(2.6, 1)).toBe(LIGHT_MIN_PX); // 2,6 px tambien es piso
    expect(lightPointSizePx(2.6, 2)).toBeCloseTo(5.2, 6); // en el medio: el mundo manda
    expect(lightPointSizePx(2.6, 3)).toBeCloseTo(7.8, 6);
    expect(lightPointSizePx(2.6, 20)).toBe(LIGHT_MAX_PX); // de cerca: techo
    expect(lightPointSizePx(1.8, 20)).toBe(LIGHT_MAX_PX);
  });

  it("el destellador admite un maximo mayor (16 px)", () => {
    expect(lightPointSizePx(FLASHER_SIZE_WORLD_M, 20, 3, FLASHER_MAX_PX)).toBe(FLASHER_MAX_PX);
    expect(FLASHER_MAX_PX).toBeGreaterThan(LIGHT_MAX_PX);
  });

  it("con datos rotos devuelve el minimo (nunca un tamano invalido)", () => {
    expect(lightPointSizePx(NaN, 1)).toBe(LIGHT_MIN_PX);
    expect(lightPointSizePx(2.6, NaN)).toBe(LIGHT_MIN_PX);
  });
});
