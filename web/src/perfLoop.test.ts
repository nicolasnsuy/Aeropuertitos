// Fase 35: regresion de rendimiento por conteo/identidad (nada de
// relojes: estos tests afirman que los caminos por frame REUSAN
// objetos en vez de asignar nuevos, que es lo que mantiene baja la
// presion de GC sin tocar ni un pixel). Si alguien desarma una cache
// o un scratch, el test lo marca sin depender de la maquina.
import { describe, expect, it } from "vitest";
import { prefixForCallsign, resolveLivery } from "./liveries";
import { modelParams } from "./gl/modelParams";
import { resolveLods, resolveLodsInto, type Lod, type LodItem } from "./gl/lod";
import { placeLabels, placeLabelsInto, type LabelJob, type PlacedLabel } from "./labels";
import {
  headingDir,
  headingDirInto,
  parkedAnchorTransform,
  parkedAnchorTransformInto,
  type ParkedAnchorResult,
} from "./parkedAnchor";
import { samplePolyline, samplePolylineInto, type PolylineSample } from "./taxiSnap";
import { doorPosition, doorPositionInto, type Pt } from "./gl/jetBridge";
import { parseAcarsMessage } from "./acarsParse";
import type { AcarsMessage } from "./acars";

describe("Fase 35: caches de identidad de lookups por avion", () => {
  it("resolveLivery devuelve EL MISMO objeto para la misma entrada", () => {
    const a = resolveLivery("UAL123", "N123UA");
    const b = resolveLivery("UAL123", "N123UA");
    expect(b).toBe(a);
    const other = resolveLivery("AAL456", "N456AA");
    expect(other).not.toBe(a);
    expect(other.id).toBe("AAL");
    // El especial por matricula y el generico tambien se cachean.
    expect(resolveLivery(null, null)).toBe(resolveLivery(null, null));
    expect(resolveLivery(null, null).id).toBe("PLAIN");
  });

  it("prefixForCallsign es estable", () => {
    expect(prefixForCallsign("UAL123")).toBe("UAL");
    expect(prefixForCallsign("UAL123")).toBe("UAL");
    expect(prefixForCallsign("ual123")).toBe("UAL");
    expect(prefixForCallsign("")).toBeNull();
    expect(prefixForCallsign(null)).toBeNull();
  });

  it("modelParams devuelve EL MISMO objeto para la misma entrada", () => {
    const a = modelParams("B738", "A", "UAL");
    expect(modelParams("B738", "A", "UAL")).toBe(a);
    const heavy = modelParams("B77W", "A", "UAL");
    expect(heavy).not.toBe(a);
    expect(heavy.length).toBeGreaterThan(a.length);
    const generic = modelParams(null, null, null);
    expect(modelParams(null, null, null)).toBe(generic);
    expect(generic.length).toBeGreaterThan(0);
  });
});

describe("Fase 35: variantes Into reutilizan la salida", () => {
  it("resolveLodsInto llena el mismo Map y coincide con resolveLods", () => {
    const items: LodItem[] = [
      { hex: "a", px: 40, selected: false, current: "simple" },
      { hex: "b", px: 30, selected: false, current: "simple" },
      { hex: "c", px: 5, selected: false, current: "simple" },
    ];
    const expected = resolveLods(items, 1);
    const out = new Map<string, Lod>();
    const got = resolveLodsInto(items, 1, out);
    expect(got).toBe(out);
    expect([...got.entries()].sort()).toEqual([...expected.entries()].sort());
    // Segunda llamada con el mismo Map: se limpia y se reusa.
    const again = resolveLodsInto(items.slice(0, 1), 1, out);
    expect(again).toBe(out);
    expect(again.size).toBe(1);
  });

  it("placeLabelsInto reusa array y objetos, y coincide con placeLabels", () => {
    const jobs: LabelJob[] = Array.from({ length: 12 }, (_, i) => ({
      id: `h${i}`, text: `Vuelo ${i}`, italic: i % 4 === 0,
      x: 100 + (i % 4) * 190, y: 120 + Math.floor(i / 4) * 150,
      w: 76, gap: 16, priority: i % 3,
    }));
    const expected = placeLabels(jobs, 1600, 1000);
    const out: PlacedLabel[] = [];
    const got = placeLabelsInto(jobs, 1600, 1000, out);
    expect(got).toBe(out);
    expect(got.length).toBe(expected.length);
    for (let i = 0; i < expected.length; i++) {
      expect(got[i].job.id).toBe(expected[i].job.id);
      expect(got[i].left).toBeCloseTo(expected[i].left, 9);
      expect(got[i].top).toBeCloseTo(expected[i].top, 9);
    }
    const firstSlots = [...got];
    placeLabelsInto(jobs, 1600, 1000, out);
    for (let i = 0; i < firstSlots.length; i++) {
      expect(out[i]).toBe(firstSlots[i]);
    }
  });

  it("samplePolylineInto escribe en el objeto dado y coincide", () => {
    const pts: [number, number][] = [[0, 0], [120, 0], [120, 160], [260, 160]];
    const out: PolylineSample = { x: -1, y: -1, headingDeg: -1, totalLen: -1 };
    for (const u of [0, 0.25, 0.5, 0.83, 1]) {
      const got = samplePolylineInto(pts, u, out);
      const expected = samplePolyline(pts, u);
      expect(got).toBe(out);
      expect(out.x).toBeCloseTo(expected.x, 9);
      expect(out.y).toBeCloseTo(expected.y, 9);
      expect(out.headingDeg).toBeCloseTo(expected.headingDeg, 9);
      expect(out.totalLen).toBeCloseTo(expected.totalLen, 9);
    }
  });

  it("parkedAnchorTransformInto y headingDirInto coinciden con las originales", () => {
    const out: ParkedAnchorResult = { x: 0, y: 0, snapped: false };
    const inp = {
      x: 100, y: 200, headingDeg: 90, ground: true, lengthM: 40, sizeF: 1.35,
      stand: { x: 130, y: 205 },
    };
    const got = parkedAnchorTransformInto(inp, out);
    const expected = parkedAnchorTransform(inp);
    expect(got).toBe(out);
    expect(out).toEqual(expected);
    const dir = { x: 0, y: 0 };
    headingDirInto(123, dir);
    const [ex, ey] = headingDir(123);
    expect(dir.x).toBeCloseTo(ex, 12);
    expect(dir.y).toBeCloseTo(ey, 12);
  });

  it("doorPositionInto coincide con doorPosition", () => {
    const out: Pt = [0, 0];
    const got = doorPositionInto(500, -300, 47, 61, 2.1, out);
    expect(got).toBe(out);
    const expected = doorPosition(500, -300, 47, 61, 2.1);
    expect(out[0]).toBeCloseTo(expected[0], 9);
    expect(out[1]).toBeCloseTo(expected[1], 9);
  });
});

describe("Fase 35: parseo ACARS con cache por identidad", () => {
  const msg = (partial: Partial<AcarsMessage>): AcarsMessage => ({
    id: 1, timestamp: "2026-12-21T15:11:59Z", label: "Q0", text: "",
    decodedText: null, station: null, tail: "N720AB", flightNumber: null,
    ...partial,
  });

  it("el mismo objeto mensaje devuelve EL MISMO resultado", () => {
    const m = msg({ label: "H1", text: "F;1065;0;15:11:59;3" });
    const a = parseAcarsMessage(m);
    expect(parseAcarsMessage(m)).toBe(a);
    // Un objeto distinto con el mismo contenido parsea igual (pero es
    // otra instancia: la cache es por identidad, no por valor).
    const twin = parseAcarsMessage(msg({ label: "H1", text: "F;1065;0;15:11:59;3" }));
    expect(twin).not.toBe(a);
    expect(twin).toEqual(a);
  });
});
