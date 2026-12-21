// Fase 36: regresion de la captura de Nico (KDCA, 2026-12-21) contra
// la geometria REAL. Dos aviones de American detenidos sobre la
// taxilane K frente a la terminal: la ocupacion por cercania (40 m)
// les asignaba las puertas B/C y el puente de embarque se estiraba
// cruzando la plataforma hasta el avion, como si estuviera en la
// puerta. Aca se reproduce el escenario con los datos y las piezas
// reales (standBoxes, deriveStandOrientations, standMatch,
// jetBridge) y se verifica el arreglo en los cuatro aeropuertos.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { standBoxes } from "./inkGround";
import { deriveStandOrientations, standPointKey } from "./standOrientation";
import {
  aircraftAtStand,
  buildGroundGeometry,
  type GroundGeometry,
  type StandPose,
} from "./standMatch";
import {
  BRIDGE_DOOR_REACH_M,
  JetBridgeFSM,
  doorPosition,
  minDoorDeviation,
  standBridgeAnchor,
  type Pt,
} from "./gl/jetBridge";
import { modelParams } from "./gl/modelParams";
import { NOSE_GEAR_FROM_CENTER_FRAC } from "./parkedAnchor";
import type { GeoFeature } from "./types";

const load = (f: string) =>
  JSON.parse(readFileSync(new URL(`../public/geometry/${f}.json`, import.meta.url), "utf8"));
const featuresOf = (icao: string): GeoFeature[] => load(icao).features;

interface StandPt { ref: string | null; x: number; y: number }

// La convencion de siempre: el punto del stand es el punto medio de
// su linea de guia (server/src/lib/airportData.ts, standBoxes.mid).
function standsOf(features: GeoFeature[]): StandPt[] {
  return features
    .filter((f) => f.kind === "parking_position" && f.path.length)
    .map((f) => {
      const mid = f.path[Math.floor(f.path.length / 2)];
      return { ref: f.ref, x: mid[0], y: mid[1] };
    });
}

interface StandTables {
  stops: Map<string, { x: number; y: number; headingDeg: number }>;
  orientations: Map<string, { headingDeg: number }>;
}

// Las mismas tablas que arma el renderer (standStopsFor y
// standOrientationsFor), derivadas una vez por aeropuerto.
function tablesOf(features: GeoFeature[]): StandTables {
  return {
    stops: new Map(
      standBoxes(features).map((b) => [
        standPointKey(b.mid[0], b.mid[1]),
        { x: b.nose[0], y: b.nose[1], headingDeg: ((Math.atan2(b.ux, b.uy) * 180) / Math.PI + 360) % 360 },
      ])
    ),
    orientations: deriveStandOrientations(features).byPoint,
  };
}

function posesOf(
  tables: StandTables,
  stand: StandPt
): { poses: StandPose[]; stop: { x: number; y: number; headingDeg: number } | null } {
  const key = standPointKey(stand.x, stand.y);
  const stop = tables.stops.get(key) ?? null;
  const standHeading = tables.orientations.get(key)?.headingDeg ?? stop?.headingDeg ?? null;
  const poses: StandPose[] = [
    stop
      ? { x: stop.x, y: stop.y, headingDeg: stop.headingDeg }
      : { x: stand.x, y: stand.y, headingDeg: standHeading },
    { x: stand.x, y: stand.y, headingDeg: standHeading },
  ];
  return { poses, stop };
}

// Punto de una centerline de taxiway mas cercano a (x, y), con el
// rumbo de la calle en ese punto.
function nearestTaxiPoint(
  features: GeoFeature[],
  x: number,
  y: number
): { x: number; y: number; dist: number; headingDeg: number } {
  let best = { x: 0, y: 0, dist: Infinity, headingDeg: 0 };
  for (const f of features) {
    if (f.kind !== "taxiway" || f.polygon) continue;
    for (let i = 1; i < f.path.length; i++) {
      const [ax, ay] = f.path[i - 1];
      const [bx, by] = f.path[i];
      const dx = bx - ax;
      const dy = by - ay;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? ((x - ax) * dx + (y - ay) * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const qx = ax + dx * t;
      const qy = ay + dy * t;
      const d = Math.hypot(x - qx, y - qy);
      if (d < best.dist) {
        best = { x: qx, y: qy, dist: d, headingDeg: ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360 };
      }
    }
  }
  return best;
}

// Centro dibujado de un avion cuyo punto reportado (el tren de
// morro) es (px, py): la cuenta del anclaje sin stand de la Fase 10.1.
function drawnCenter(px: number, py: number, headingDeg: number, length: number, sizeF: number): Pt {
  const h = (headingDeg * Math.PI) / 180;
  const back = NOSE_GEAR_FROM_CENTER_FRAC * length * sizeF;
  return [px - Math.sin(h) * back, py - Math.cos(h) * back];
}

describe("Fase 36: la captura de KDCA (avion en la taxilane con puente)", () => {
  const features = featuresOf("KDCA");
  const geo: GroundGeometry = buildGroundGeometry(features);
  const stands = standsOf(features);
  const b20 = stands.find((s) => s.ref === "B20")!;
  const { poses, stop } = posesOf(tablesOf(features), b20);
  const params = modelParams("A321", "A3", "AAL");
  const SF = 1.35;

  it("la taxilane K pasa a ~38 m del punto de B20 (dentro del radio viejo de 40)", () => {
    const lane = nearestTaxiPoint(features, b20.x, b20.y);
    expect(lane.dist).toBeGreaterThan(30);
    expect(lane.dist).toBeLessThan(40);
  });

  it("B20 tiene marca de parada, orientacion y rotonda de puente (es una puerta real)", () => {
    expect(stop).not.toBeNull();
    const polygons = features
      .filter((f) => (f.kind === "building" || f.kind === "terminal" || f.kind === "hangar") && f.polygon && f.path.length >= 3)
      .map((f) => f.path);
    expect(standBridgeAnchor([b20.x, b20.y], polygons)).not.toBeNull();
  });

  it("detenido EN la lane, el avion NO esta en B20 y su puerta queda fuera del alcance del puente", () => {
    const lane = nearestTaxiPoint(features, b20.x, b20.y);
    for (const heading of [lane.headingDeg, (lane.headingDeg + 180) % 360]) {
      expect(
        aircraftAtStand({ x: lane.x, y: lane.y, headingDeg: heading, poses, geo }),
        `rumbo ${heading.toFixed(0)} sobre la lane`
      ).toBe(false);
      const [cx, cy] = drawnCenter(lane.x, lane.y, heading, params.length, SF);
      const door = doorPosition(cx, cy, heading, params.length * SF, params.fuselageRadius * SF);
      const dev = minDoorDeviation(door, poses, params.length, params.fuselageRadius, SF);
      expect(dev, `desviacion de la puerta con rumbo ${heading.toFixed(0)}`).toBeGreaterThan(
        BRIDGE_DOOR_REACH_M
      );
    }
    // Y con present=false sostenido, la FSM del puente nunca extiende.
    const fsm = new JetBridgeFSM();
    for (let t = 0; t <= 30_000; t += 100) fsm.update(0.1, false, t);
    expect(fsm.extension).toBe(0);
  });

  it("el mismo avion bien en la marca de B20: esta en el stand, puerta al alcance y el puente extiende como siempre", () => {
    expect(stop).not.toBeNull();
    const s = stop!;
    expect(
      aircraftAtStand({ x: s.x, y: s.y, headingDeg: s.headingDeg, poses, geo })
    ).toBe(true);
    const [cx, cy] = drawnCenter(s.x, s.y, s.headingDeg, params.length, SF);
    const door = doorPosition(cx, cy, s.headingDeg, params.length * SF, params.fuselageRadius * SF);
    const dev = minDoorDeviation(door, poses, params.length, params.fuselageRadius, SF);
    expect(dev).toBeLessThanOrEqual(BRIDGE_DOOR_REACH_M);
    // La FSM con present=true extiende tras los 10 s de siempre.
    const fsm = new JetBridgeFSM();
    for (let t = 0; t <= 9_000; t += 100) fsm.update(0.1, true, t);
    expect(fsm.extension).toBe(0);
    for (let t = 9_100; t <= 12_000; t += 100) fsm.update(0.1, true, t);
    expect(fsm.extension).toBe(1);
  });
});

describe("Fase 36: sanidad en los cuatro aeropuertos", () => {
  for (const icao of ["KIAD", "KDCA", "SKBO", "SUMU"]) {
    it(`${icao}: el avion en la marca pasa el veredicto; el de la lane, no`, () => {
      const features = featuresOf(icao);
      const geo = buildGroundGeometry(features);
      const stands = standsOf(features);
      const tables = tablesOf(features);
      let parkedChecked = 0;
      let laneChecked = 0;
      for (const stand of stands) {
        const { poses, stop } = posesOf(tables, stand);
        // Estacionado de verdad: sobre la marca (o el punto) y alineado.
        const px = stop ? stop.x : stand.x;
        const py = stop ? stop.y : stand.y;
        const ph = stop ? stop.headingDeg : poses[1].headingDeg;
        if (ph != null) {
          expect(
            aircraftAtStand({ x: px, y: py, headingDeg: ph, poses, geo }),
            `${icao} stand ${stand.ref}: estacionado en su marca`
          ).toBe(true);
          parkedChecked++;
        }
        // Detenido sobre la centerline mas cercana al stand: si ese
        // punto queda lejos de TODAS las poses (> 25 m), el veredicto
        // tiene que ser no, vaya al rumbo que vaya.
        const lane = nearestTaxiPoint(features, stand.x, stand.y);
        const farFromPoses = poses.every(
          (p) => Math.hypot(p.x - lane.x, p.y - lane.y) > 25
        );
        if (farFromPoses) {
          expect(
            aircraftAtStand({ x: lane.x, y: lane.y, headingDeg: lane.headingDeg, poses, geo }),
            `${icao} stand ${stand.ref}: detenido en la lane a ${lane.dist.toFixed(0)} m`
          ).toBe(false);
          laneChecked++;
        }
      }
      expect(parkedChecked).toBeGreaterThan(30);
      expect(laneChecked).toBeGreaterThan(10);
    });
  }
});
