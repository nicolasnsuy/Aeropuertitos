import { describe, it, expect } from "vitest";
import { computeOccupancy, onPavement, type PavementGeometry } from "../src/lib/stands.js";

const stands = [
  { ref: "A1", x: 0, y: 0 },
  { ref: "A2", x: 100, y: 0 },
  { ref: "A3", x: 200, y: 0 },
];

describe("ocupacion de stands", () => {
  it("marca ocupado el stand con un avion en tierra a menos de 40 m", () => {
    const { list, occupied, byHex } = computeOccupancy(stands, [{ hex: "abc", x: 15, y: 10 }]);
    expect(occupied).toBe(1);
    expect(list[0].occupied).toBe(true);
    expect(list[0].hex).toBe("abc");
    expect(byHex.get("abc")).toBe("A1");
  });

  it("un avion lejos no ocupa ningun stand", () => {
    const { occupied, byHex } = computeOccupancy(stands, [{ hex: "xyz", x: 500, y: 500 }]);
    expect(occupied).toBe(0);
    expect(byHex.has("xyz")).toBe(false);
  });

  it("dos aviones ocupan dos stands distintos", () => {
    const { occupied } = computeOccupancy(stands, [
      { hex: "a", x: 0, y: 5 },
      { hex: "b", x: 205, y: 0 },
    ]);
    expect(occupied).toBe(2);
  });
});

describe("ocupacion con veto de pavimento (Fase 36)", () => {
  // Como KDCA: la taxilane corre vertical a x=38, a 38 m del stand
  // A1 (0,0); una pista horizontal a y=-300 (ancho 46).
  const geo: PavementGeometry = {
    taxiSegs: [{ x1: 38, y1: -200, x2: 38, y2: 200 }],
    runwaySegs: [{ x1: -400, y1: -300, x2: 400, y2: -300, width: 46 }],
  };
  const oneStand = [{ ref: "B20", x: 0, y: 0 }];

  it("onPavement distingue calle, pista y plataforma", () => {
    expect(onPavement(38, 0, geo)).toBe(true);
    expect(onPavement(47, 0, geo)).toBe(true); // 9 m de la centerline
    expect(onPavement(55, 0, geo)).toBe(false); // 17 m: fuera del corredor
    expect(onPavement(0, -300, geo)).toBe(true); // sobre la pista
    expect(onPavement(0, -260, geo)).toBe(false); // 40 m: fuera (semiancho 23 + 6)
    expect(onPavement(-10, 30, geo)).toBe(false);
  });

  it("un avion detenido EN la taxilane a 38 m del stand NO lo ocupa", () => {
    const { list, occupied, byHex } = computeOccupancy(oneStand, [{ hex: "aal", x: 38, y: 0 }], 40, geo);
    expect(occupied).toBe(0);
    expect(list[0].occupied).toBe(false);
    expect(byHex.has("aal")).toBe(false);
  });

  it("el mismo avion sin geometria si lo ocupa (comportamiento previo)", () => {
    const { occupied, byHex } = computeOccupancy(oneStand, [{ hex: "aal", x: 38, y: 0 }]);
    expect(occupied).toBe(1);
    expect(byHex.get("aal")).toBe("B20");
  });

  it("un avion bien en el stand lo ocupa aunque el stand este cerca de la calle", () => {
    const { occupied, byHex } = computeOccupancy(oneStand, [{ hex: "aal", x: 3, y: -2 }], 40, geo);
    expect(occupied).toBe(1);
    expect(byHex.get("aal")).toBe("B20");
  });

  it("excepcion ajustada: stand cuyo punto cae sobre la lane (SKBO)", () => {
    // El punto del stand esta a 5 m de la centerline: el estacionado
    // reporta casi sobre la marca y se lo acepta; el que espera sobre
    // la lane a 25 m del punto, no.
    const onLane = [{ ref: "29", x: 43, y: 0 }];
    const parked = computeOccupancy(onLane, [{ hex: "ava", x: 44, y: 3 }], 40, geo);
    expect(parked.byHex.get("ava")).toBe("29");
    const waiting = computeOccupancy(onLane, [{ hex: "ava", x: 38, y: 25 }], 40, geo);
    expect(waiting.byHex.has("ava")).toBe(false);
  });

  it("un avion sobre la pista no ocupa el stand de enfrente", () => {
    const nearRunway = [{ ref: "R1", x: 0, y: -262 }];
    const { byHex } = computeOccupancy(nearRunway, [{ hex: "x", x: 0, y: -300 }], 40, geo);
    expect(byHex.has("x")).toBe(false);
  });
});
