import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assignHolds, HOLD_GAP_M, holdStops } from "./holdShort";
import { buildTaxiIndex, taxiSnap } from "./taxiSnap";
import type { GeoFeature } from "./types";

const line = (kind: string, path: [number, number][]) =>
  ({ kind, ref: null, name: null, width: null, path, polygon: false }) as GeoFeature;
const geo = (icao: string): GeoFeature[] =>
  JSON.parse(readFileSync(new URL(`../public/geometry/${icao}.json`, import.meta.url), "utf8")).features;

describe("rumbo sobre la linea", () => {
  const index = buildTaxiIndex([line("taxiway", [[0, 0], [100, 100]])]);

  it("toma el rumbo del eje en el sentido de la marcha", () => {
    expect(taxiSnap(index, 52, 48, 30)!.headingDeg).toBeCloseTo(45);
    expect(taxiSnap(index, 52, 48, 240)!.headingDeg).toBeCloseTo(225);
  });

  it("pesa menos cuanto mas lejos esta", () => {
    expect(taxiSnap(index, 52, 48, 45)!.k).toBe(1);
    const far = taxiSnap(index, 57, 43, 45)!;
    expect(far.k).toBeGreaterThan(0);
    expect(far.k).toBeLessThan(1);
    expect(taxiSnap(index, 50, 50, 135)).toBeNull();
  });
});

describe("espera antes de la barra", () => {
  // Calle norte-sur con una barra que la cruza en y = 100.
  const feats = [line("taxiway", [[0, 0], [0, 300]]), line("hold", [[-15, 100], [15, 100]])];
  const stops = holdStops(feats);
  const gear = () => 5;
  const cand = (hex: string, x: number, y: number, headingDeg: number | null, speedKt = 0) => ({ hex, x, y, headingDeg, speedKt });

  it("encuentra la barra sobre el eje", () => {
    expect(stops).toHaveLength(1);
    expect(stops[0].x).toBeCloseTo(0);
    expect(stops[0].y).toBeCloseTo(100);
  });

  it("detiene al que mira la barra con el morro antes de ella", () => {
    const p = assignHolds([cand("a", 4, 85, 10)], stops, gear).get("a")!;
    expect(p.x).toBeCloseTo(0);
    expect(p.y).toBeCloseTo(100 - 5 - HOLD_GAP_M);
    expect(p.headingDeg).toBeCloseTo(0);
    const q = assignHolds([cand("b", 0, 120, 180)], stops, gear).get("b")!;
    expect(q.y).toBeCloseTo(100 + 5 + HOLD_GAP_M);
    expect(q.headingDeg).toBeCloseTo(180);
  });

  it("no toca al que se aleja, al que rueda, al lejano ni al que no tiene rumbo", () => {
    expect(assignHolds([cand("a", 0, 85, 180)], stops, gear).size).toBe(0);
    expect(assignHolds([cand("a", 0, 85, 0, 8)], stops, gear).size).toBe(0);
    expect(assignHolds([cand("a", 0, 30, 0)], stops, gear).size).toBe(0);
    expect(assignHolds([cand("a", 30, 85, 0)], stops, gear).size).toBe(0);
    expect(assignHolds([cand("a", 0, 85, null)], stops, gear).size).toBe(0);
  });

  it("en fila, solo el primero", () => {
    const m = assignHolds([cand("atras", 0, 65, 0), cand("primero", 0, 90, 0)], stops, gear);
    expect([...m.keys()]).toEqual(["primero"]);
  });

  it("no tira hacia atras a un avion cuyo morro ya paso la barra", () => {
    // Barra en y=100, gear=15, stopBack=17 -> objetivo en y=83.
    // Un avion en y=95 (dist=5 < 17-5=12) ya cruzo; no debe ser jalado hacia atras.
    const bigGear = () => 15;
    expect(assignHolds([cand("cruzo", 0, 95, 0)], stops, bigGear).size).toBe(0);
    // Uno en y=80 (dist=20 >= 12) todavia esta detras y si se alinea.
    expect(assignHolds([cand("detras", 0, 80, 0)], stops, bigGear).has("detras")).toBe(true);
  });

  it("IAD: casi todas las lineas de espera cruzan una calle", () => {
    const feats = geo("KIAD");
    const holds = feats.filter((f) => f.kind === "hold").length;
    const found = holdStops(feats);
    expect(holds).toBeGreaterThan(20);
    expect(found.length).toBeGreaterThanOrEqual(holds * 0.8);
  });
});

describe("lerpDeg", () => {
  it("gira por el camino corto", async () => {
    const { lerpDeg } = await import("./holdShort");
    expect(lerpDeg(350, 10, 0.5)).toBeCloseTo(0);
    expect(lerpDeg(10, 350, 0.5)).toBeCloseTo(0);
    expect(lerpDeg(90, 180, 1)).toBeCloseTo(180);
  });
});
