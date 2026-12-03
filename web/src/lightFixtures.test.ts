import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildAirfieldLights,
  lightCategoryOf,
  type AirfieldLight,
  type AirfieldLightKind,
} from "./airfieldLights";
import {
  FIXTURE_DAY_HEAD_DIM,
  FIXTURE_FADE_RANGES,
  FIXTURE_MAX_TRIANGLES,
  FIXTURE_SPECS,
  assignFixtures,
  countFixtures,
  fixtureFormOf,
  fixtureOpacity,
  fixtureTriangles,
} from "./lightFixtures";
import { cellIndex, chunkSphere } from "./viewCulling";
import type { GeoFeature, NasrData } from "./types";

function light(kind: AirfieldLightKind, x: number, y: number): AirfieldLight {
  return { x, y, c: "#ffffff", r: 5, kind };
}

describe("fixtureFormOf (Fase 20)", () => {
  it("elevadas: borde, umbral, fin, barras ALS y borde de taxiway", () => {
    for (const k of ["edge", "threshold", "runwayEnd", "als", "alsSide", "twyEdge"] as AirfieldLightKind[]) {
      expect(fixtureFormOf(k)).toBe("elevated");
    }
  });

  it("empotradas: centerline de pista, TDZ y centerline de taxiway", () => {
    for (const k of ["centerline", "tdz", "twyCenter"] as AirfieldLightKind[]) {
      expect(fixtureFormOf(k)).toBe("inset");
    }
  });

  it("sin luminaria: destellador (su estacion ya lleva la barra) y PAPI (ya es caja)", () => {
    expect(fixtureFormOf("flasher")).toBeNull();
    expect(fixtureFormOf("papi")).toBeNull();
  });
});

describe("presupuesto de triangulos (Fase 20)", () => {
  it("cada luminaria cuesta 22 triangulos, bajo el tope de 24", () => {
    for (const form of ["elevated", "inset"] as const) {
      expect(fixtureTriangles(form)).toBe(22);
      expect(fixtureTriangles(form)).toBeLessThanOrEqual(FIXTURE_MAX_TRIANGLES);
    }
  });

  it("las dimensiones son fisicamente plausibles y el cabezal apoya sobre el poste", () => {
    const e = FIXTURE_SPECS.elevated;
    const i = FIXTURE_SPECS.inset;
    // La elevada es el hardware de borde (~0,5 m total); la empotrada
    // queda casi a ras del pavimento.
    expect(e.postHeightM + e.headHeightM).toBeGreaterThan(0.45);
    expect(e.postHeightM + e.headHeightM).toBeLessThan(0.6);
    expect(i.postHeightM + i.headHeightM).toBeLessThan(0.15);
    expect(e.postBottomRadiusM).toBeGreaterThan(e.postTopRadiusM);
    expect(i.postBottomRadiusM).toBeGreaterThan(i.postTopRadiusM);
    for (const s of [e, i]) {
      expect(s.headSizeM).toBeGreaterThan(0.1);
      expect(s.radialSegments).toBeGreaterThanOrEqual(5);
    }
    expect(FIXTURE_DAY_HEAD_DIM).toBeGreaterThan(0);
    expect(FIXTURE_DAY_HEAD_DIM).toBeLessThan(1);
  });
});

describe("fixtureOpacity (Fase 20)", () => {
  it("PAPI nunca tiene luminarias: opacidad 0 a cualquier escala", () => {
    expect(FIXTURE_FADE_RANGES.papi).toBeNull();
    expect(fixtureOpacity("papi", 5)).toBe(0);
  });

  it("las luminarias aparecen al acercar: 0 bajo el rango, 1 sobre el rango, monotona dentro", () => {
    for (const cat of ["runway", "approach", "tdz", "taxiway"] as const) {
      const [lo, hi] = FIXTURE_FADE_RANGES[cat]!;
      expect(fixtureOpacity(cat, lo)).toBe(0);
      expect(fixtureOpacity(cat, lo - 0.2)).toBe(0);
      expect(fixtureOpacity(cat, hi)).toBe(1);
      expect(fixtureOpacity(cat, hi + 1)).toBe(1);
      const mid = fixtureOpacity(cat, (lo + hi) / 2);
      expect(mid).toBeGreaterThan(0);
      expect(mid).toBeLessThan(1);
      let prev = 0;
      for (let s = lo; s <= hi; s += 0.05) {
        const op = fixtureOpacity(cat, s);
        expect(op).toBeGreaterThanOrEqual(prev);
        prev = op;
      }
    }
  });

  it("el rodaje es el ultimo en ganar luminarias (es la capa mas densa)", () => {
    // A la escala en que pista ya muestra hardware pleno, taxiway
    // todavia no empezo: el orden de cercania respeta el declutter.
    expect(fixtureOpacity("runway", 0.85)).toBe(1);
    expect(fixtureOpacity("taxiway", 0.85)).toBeLessThan(0.1);
  });
});

describe("assignFixtures (Fase 20)", () => {
  const lights: AirfieldLight[] = [
    light("edge", 10, 10),
    light("edge", 20, 10),
    light("centerline", 15, 10),
    light("twyEdge", 5000, 5000),
    light("twyCenter", 5010, 5000),
    light("flasher", 100, 100),
    light("papi", 200, 200),
    light("als", 100, 160),
    light("tdz", -700, -700),
  ];

  it("cada luz con luminaria cae en exactamente un chunk; flasher y papi quedan fuera", () => {
    const chunks = assignFixtures(lights);
    const assigned = chunks.flatMap((c) => c.items);
    expect(assigned.length).toBe(countFixtures(lights));
    expect(assigned.length).toBe(7);
    const seen = new Set(assigned);
    expect(seen.size).toBe(assigned.length);
    for (const l of lights) {
      if (fixtureFormOf(l.kind)) expect(seen.has(l)).toBe(true);
      else expect(seen.has(l)).toBe(false);
    }
  });

  it("el chunk declara la categoria y la forma de TODAS sus luces", () => {
    for (const c of assignFixtures(lights)) {
      for (const l of c.items) {
        expect(lightCategoryOf(l.kind)).toBe(c.cat);
        expect(fixtureFormOf(l.kind)).toBe(c.form);
      }
    }
  });

  it("la esfera del chunk es la de su celda de 600 m y todas sus luces caen en esa celda", () => {
    for (const c of assignFixtures(lights)) {
      const first = c.items[0];
      const cx = cellIndex(first.x, 600);
      const cy = cellIndex(first.y, 600);
      const s = chunkSphere(cx, cy, 600);
      expect(c.centerX).toBe(s.centerX);
      expect(c.centerY).toBe(s.centerY);
      expect(c.radiusM).toBe(s.radiusM);
      for (const l of c.items) {
        expect(cellIndex(l.x, 600)).toBe(cx);
        expect(cellIndex(l.y, 600)).toBe(cy);
      }
    }
  });

  it("la salida es determinista (mismas claves en el mismo orden entre llamadas)", () => {
    const a = assignFixtures(lights).map((c) => c.key);
    const b = assignFixtures([...lights].reverse()).map((c) => c.key);
    expect(a).toEqual(b);
    expect(a).toEqual([...a].sort());
  });
});

describe("luminarias sobre los datos reales (Fase 20)", () => {
  const GEO_DIR = fileURLToPath(new URL("../public/geometry/", import.meta.url));
  function lightsOf(icao: string): AirfieldLight[] {
    const geo = JSON.parse(readFileSync(join(GEO_DIR, `${icao}.json`), "utf8")) as { features: GeoFeature[] };
    const nasr = JSON.parse(readFileSync(join(GEO_DIR, `${icao}-nasr.json`), "utf8")) as NasrData;
    return buildAirfieldLights(geo.features, nasr, [0, 0]);
  }

  it("IAD: 7.093 luminarias en 165 chunks; DCA: 1.477 en 35 (cada luz estatica, una luminaria)", () => {
    const iad = lightsOf("KIAD");
    const dca = lightsOf("KDCA");
    expect(countFixtures(iad)).toBe(7093);
    expect(assignFixtures(iad).length).toBe(165);
    expect(countFixtures(dca)).toBe(1477);
    expect(assignFixtures(dca).length).toBe(35);
    // Contabilidad completa: luminarias + destelladores + PAPI = el
    // total de luces del sistema (nada se pierde ni se duplica).
    for (const lights of [iad, dca]) {
      const flashers = lights.filter((l) => l.kind === "flasher").length;
      const papis = lights.filter((l) => l.kind === "papi").length;
      expect(countFixtures(lights) + flashers + papis).toBe(lights.length);
      const assigned = assignFixtures(lights).reduce((n, c) => n + c.items.length, 0);
      expect(assigned).toBe(countFixtures(lights));
    }
  });

  it("el costo total si dibujara todo es el auditado: 8.570 luminarias, 188.540 triangulos", () => {
    let fixtures = 0;
    let tris = 0;
    for (const icao of ["KIAD", "KDCA"]) {
      for (const c of assignFixtures(lightsOf(icao))) {
        fixtures += c.items.length;
        tris += c.items.length * fixtureTriangles(c.form);
      }
    }
    expect(fixtures).toBe(8570);
    expect(tris).toBe(188540);
  });
});
