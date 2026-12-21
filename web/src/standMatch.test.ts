// Fase 36: el criterio compartido de "en el stand" (standMatch.ts),
// con geometria sintetica que reproduce la situacion de la captura:
// un stand mirando al oeste (rumbo 270) con la taxilane corriendo de
// norte a sur a 38 m al este de su punto.
import { describe, expect, it } from "vitest";
import {
  aircraftAtStand,
  buildGroundGeometry,
  onPavement,
} from "./standMatch";
import type { GeoFeature } from "./types";

// Marco sintetico: stand en (0,0) con marca en (-20,0) (rumbo 270,
// morro al oeste); taxilane vertical x=38 (rumbo 0/180); una pista
// horizontal lejos (y=-300, ancho 46).
const features = [
  { kind: "taxiway", ref: "K", name: null, width: null, polygon: false, path: [[38, -200], [38, 200]] },
  { kind: "runway", ref: "01/19", name: null, width: 46, polygon: false, path: [[-400, -300], [400, -300]] },
  { kind: "parking_position", ref: "B20", name: null, width: null, polygon: false, path: [[-20, 0], [0, 0]] },
] as unknown as GeoFeature[];
const geo = buildGroundGeometry(features);
const poses = [
  { x: -20, y: 0, headingDeg: 270 }, // marca de parada
  { x: 0, y: 0, headingDeg: 270 }, // punto del stand
];
const at = (x: number, y: number, headingDeg: number | null) =>
  aircraftAtStand({ x, y, headingDeg, poses, geo });

describe("standMatch: la captura de KDCA y los casos sanos", () => {
  it("el avion detenido EN la taxilane (38,0) rumbo norte NO esta en el stand", () => {
    expect(at(38, 0, 0)).toBe(false);
    expect(at(38, 0, 180)).toBe(false); // tampoco hacia el sur
    expect(at(38, 40, 0)).toBe(false);
  });

  it("el avion bien estacionado (morro en la marca, rumbo del stand) SI esta", () => {
    expect(at(-20, 0, 270)).toBe(true);
    expect(at(-14, 3, 262)).toBe(true); // error GPS y de rumbo sanos
    expect(at(0, 0, 270)).toBe(true); // sobre el punto del stand
  });

  it("sobre el punto pero con el rumbo de la calle (cruzado) NO esta", () => {
    expect(at(0, 0, 0)).toBe(false);
    expect(at(-20, 0, 90)).toBe(false);
  });

  it("sin rumbo conocido, fuera de pavimento manda la posicion", () => {
    expect(at(-18, 1, null)).toBe(true);
    expect(at(38, 0, null)).toBe(false); // en la lane: captura y pavimento
  });

  it("lejos de todo stand no esta, aunque este quieto y alineado", () => {
    expect(at(-80, 0, 270)).toBe(false);
  });

  it("sobre la pista no esta en ningun stand cercano", () => {
    expect(onPavement(0, -300, geo)).toBe(true);
    expect(at(0, -300, 270)).toBe(false);
  });

  it("onPavement: la plataforma franca no es pavimento de rodaje", () => {
    expect(onPavement(-10, 30, geo)).toBe(false);
    expect(onPavement(38, 5, geo)).toBe(true); // sobre la centerline
    expect(onPavement(47, 5, geo)).toBe(true); // borde de la calle (9 m)
    expect(onPavement(55, 5, geo)).toBe(false); // 17 m: fuera del corredor
  });
});

describe("standMatch: stands cuyo punto cae SOBRE la taxilane (SKBO)", () => {
  // La centerline pasa por la marca: el estacionado esta sobre el
  // corredor y solo lo salva la excepcion ajustada (cerca + alineado).
  const features2 = [
    { kind: "taxiway", ref: null, name: null, width: null, polygon: false, path: [[0, -200], [0, 200]] },
    { kind: "parking_position", ref: "29", name: null, width: null, polygon: false, path: [[0, 0], [-30, 5]] },
  ] as unknown as GeoFeature[];
  const geo2 = buildGroundGeometry(features2);
  const poses2 = [{ x: 0, y: 0, headingDeg: 265 }];
  const at2 = (x: number, y: number, headingDeg: number | null) =>
    aircraftAtStand({ x, y, headingDeg, poses: poses2, geo: geo2 });

  it("estacionado sobre la marca, alineado: esta (excepcion ajustada)", () => {
    expect(at2(0, 0, 265)).toBe(true);
    expect(at2(3, -6, 250)).toBe(true);
  });

  it("detenido en la misma lane pero 20 m antes de la marca: no esta", () => {
    expect(at2(0, -20, 180)).toBe(false);
    expect(at2(0, 20, 0)).toBe(false);
  });

  it("sobre la marca pero con el rumbo de la lane (atravesado): no esta", () => {
    expect(at2(0, 0, 180)).toBe(false);
    expect(at2(0, 0, null)).toBe(false); // sin rumbo no hay excepcion
  });
});
