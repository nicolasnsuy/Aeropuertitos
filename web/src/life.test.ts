import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { routeDashes } from "./gl/fieldMarks";
import { buildHolds, occupiedRunways } from "./holdLights";
import { standBoxes } from "./inkGround";
import { LABEL_H, placeLabels, type LabelJob } from "./labels";
import { along, planLife, TRAIN_LEN, trainAt } from "./life";
import { rememberedAircraft } from "./parked";
import { buildTaxiIndex, taxiOffset } from "./taxiSnap";
import type { GeoFeature, LiveData } from "./types";

const geo = (icao: string): GeoFeature[] =>
  JSON.parse(readFileSync(new URL(`../public/geometry/${icao}.json`, import.meta.url), "utf8")).features;
const line = (kind: string, path: [number, number][], width: number | null = null) =>
  ({ kind, ref: null, name: null, width, path, polygon: false }) as GeoFeature;

describe("aviones recordados", () => {
  const parked = { hex: "b", callsign: "UAL1", reg: null, type: "B738", desc: null, year: null, category: null, stand: "C1", x: 1000, y: -500, heading: 90, lastHeardAt: 0 };
  const live = (heard: string[]) => ({
    now: 60_000, airport: { lat: 38.9, lon: -77.4 }, aircraft: heard.map((hex) => ({ hex })), parked: [parked],
  }) as unknown as LiveData;

  it("vuelve como avion quieto en el mismo punto", () => {
    const [a] = rememberedAircraft(live(["a"]));
    expect(a).toMatchObject({ hex: "b", ground: true, speedKt: 0, remembered: true, seenSec: 60, stand: "C1" });
    expect((a.lat - 38.9) * 111195).toBeCloseTo(-500, 0);
    expect((a.lon + 77.4) * 111195 * Math.cos((38.9 * Math.PI) / 180)).toBeCloseTo(1000, 0);
  });

  it("no duplica al que el feed escucha", () => {
    expect(rememberedAircraft(live(["b"]))).toEqual([]);
  });
});

describe("etiquetas", () => {
  const job = (id: string, x: number, priority = 1): LabelJob =>
    ({ id, text: id, italic: false, x, y: 100, gap: 6, w: 50, priority });

  it("nunca se pisan y la prioritaria entra primero", () => {
    const out = placeLabels([..."abcdefgh"].map((id, i) => job(id, 100 + i * 3, id === "h" ? 3 : 1)), 400, 200);
    expect(out[0].job.id).toBe("h");
    expect(out.length).toBeLessThan(8);
    for (const p of out) for (const q of out) {
      if (p === q) continue;
      const apart = p.left + p.job.w <= q.left || q.left + q.job.w <= p.left ||
        p.top + LABEL_H <= q.top || q.top + LABEL_H <= p.top;
      expect(apart).toBe(true);
    }
  });

  it("no se sale de la pantalla", () => {
    const [p] = placeLabels([job("a", 395)], 400, 200);
    expect(p.left + p.job.w).toBeLessThanOrEqual(400);
  });
});

describe("ajuste a la linea de rodaje", () => {
  const index = buildTaxiIndex([line("taxiway", [[0, 0], [0, 400]])]);

  it("lleva a la linea al que rueda cerca y alineado, en los dos sentidos", () => {
    expect(taxiOffset(index, 5, 200, 0)[0]).toBeCloseTo(-5);
    expect(taxiOffset(index, 5, 200, 180)[0]).toBeCloseTo(-5);
  });

  it("se apaga de a poco y no toca al lejano ni al que cruza", () => {
    expect(taxiOffset(index, 14, 200, 0)[0]).toBeCloseTo(-7);
    expect(taxiOffset(index, 22, 200, 0)).toEqual([0, 0]);
    expect(taxiOffset(index, 5, 200, 90)).toEqual([0, 0]);
  });
});

describe("barras de espera", () => {
  const model = buildHolds([
    line("runway", [[0, 0], [0, 3000]], 45),
    line("runway", [[2000, 0], [2000, 3000]], 45),
    line("hold", [[80, 490], [80, 510]]),
  ]);
  const at = (x: number, y: number, ground: boolean, altFt: number | null = null, headingDeg = 0) =>
    [...occupiedRunways(model, [{ x, y, ground, altFt, headingDeg }])];

  it("cada barra pertenece a su pista", () => expect(model.bars[0].runway).toBe(0));

  it("ocupa el que esta en la pista o en final corta", () => {
    expect(at(0, 1000, true)).toEqual([0]);
    expect(at(0, -1500, false, 500, 0)).toEqual([0]);
  });

  it("no ocupa el que rueda al lado, el que ya despego ni el que sobrevuela", () => {
    expect(at(80, 500, true)).toEqual([]);
    expect(at(0, 4000, false, 800, 0)).toEqual([]);
    expect(at(0, 1000, false, 5000, 0)).toEqual([]);
    expect(at(0, 1000, false, 800, 90)).toEqual([]);
  });
});

describe("marcas de parada reales", () => {
  it.each(["KIAD", "KDCA"])("%s: cada caja trae su punto y un rumbo unitario", (icao) => {
    const boxes = standBoxes(geo(icao));
    expect(boxes.length).toBeGreaterThan(20);
    for (const b of boxes) {
      expect(Math.hypot(b.ux, b.uy)).toBeCloseTo(1);
      expect(Math.hypot(b.nose[0] - b.mid[0], b.nose[1] - b.mid[1])).toBeLessThan(400);
    }
  });
});

describe("vida de IAD", () => {
  const plan = planLife(geo("KIAD"));

  it("hay arboles, autos, torres, transito y dos vias de tren", () => {
    expect(plan.trees.length).toBeGreaterThan(5000);
    expect(plan.cars.length).toBeGreaterThan(2000);
    expect(plan.masts.length).toBeGreaterThan(20);
    expect(plan.lanes.some((l) => l.truck) && plan.lanes.some((l) => !l.truck)).toBe(true);
    expect(plan.trains).toHaveLength(2);
  });

  it("ningun arbol ni torre sobre una pista", () => {
    const holds = buildHolds(geo("KIAD"));
    for (const t of [...plan.trees, ...plan.masts]) {
      expect(occupiedRunways(holds, [{ x: t.x, y: t.y, ground: true, altFt: null, headingDeg: null }]).size).toBe(0);
    }
  });

  it("el tren avanza sin saltos, para en la estacion y sale de la via", () => {
    const { len, stop } = plan.trains[0];
    let prev = trainAt({ len, stop }, 0), stopped = 0;
    for (let t = 0.5; t < 300; t += 0.5) {
      const s = trainAt({ len, stop }, t);
      expect(s - prev).toBeGreaterThanOrEqual(-1e-6);
      expect(s - prev).toBeLessThan(20);
      if (s === prev && s === stop) stopped++;
      prev = s;
    }
    expect(stopped).toBeGreaterThan(20);
    expect(trainAt({ len, stop }, 0)).toBe(-TRAIN_LEN);
  });

  it("along interpola sobre la linea", () => {
    expect(along([[0, 0], [10, 0], [10, 10]], [0, 10, 20], 15)).toEqual({ x: 10, y: 5, ux: 0, uy: 1 });
  });
});

describe("ruta punteada", () => {
  it("traza y hueco: 46 m dan dos trazos", () => {
    expect(routeDashes([[0, 0], [46, 0]], 3).length).toBe(2 * 18);
  });
});

describe("transito (Fase 32)", () => {
  it("Carrasco: las calles de barrio y terciarias no llevan autos", () => {
    const feats = geo("SUMU");
    const lanes = planLife(feats).lanes.filter((l) => !l.truck);
    const narrow = feats.filter((f) => f.kind === "road" && (f.width ?? 8) < 11);
    expect(lanes.length).toBeGreaterThan(0);
    expect(lanes.some((l) => narrow.some((f) => f.path === l.path || (
      l.path.length === f.path.length && l.path.every((p, i) => p[0] === f.path[i][0] && p[1] === f.path[i][1])
    )))).toBe(false);
  });

  it("IAD: un solo carril por calle de servicio", () => {
    const trucks = planLife(geo("KIAD")).lanes.filter((l) => l.truck);
    expect(trucks.length).toBeGreaterThan(0);
    expect(new Set(trucks.map((l) => l.path)).size).toBe(trucks.length);
  });

  it("IAD: los camiones de servicio no circulan por taxiways ni pistas", () => {
    const feats = geo("KIAD");
    const trucks = planLife(feats).lanes.filter((l) => l.truck);
    const strips = feats.filter((f) => f.kind === "taxiway" || f.kind === "runway");
    let hits = 0;
    let samples = 0;
    for (const lane of trucks) {
      for (let d = 0; d <= lane.len; d += 10) {
        const p = along(lane.path, lane.cum, d);
        const x = p.x - p.uy * lane.off;
        const y = p.y + p.ux * lane.off;
        samples++;
        const onStrip = strips.some((f) => {
          const half = (f.width && f.width > 0 ? f.width : f.kind === "runway" ? 45 : 18) / 2 + 2;
          for (let i = 1; i < f.path.length; i++) {
            const a = f.path[i - 1], b = f.path[i];
            const dx = b[0] - a[0], dy = b[1] - a[1];
            const l2 = dx * dx + dy * dy;
            let t = l2 > 0 ? ((x - a[0]) * dx + (y - a[1]) * dy) / l2 : 0;
            t = Math.max(0, Math.min(1, t));
            if (Math.hypot(x - (a[0] + t * dx), y - (a[1] + t * dy)) <= half) return true;
          }
          return false;
        });
        if (onStrip) hits++;
      }
    }
    expect(samples).toBeGreaterThan(20);
    expect(hits).toBe(0);
  });
});
