import { describe, expect, it } from "vitest";
import type { StandInfo } from "../types";
import { airportOffset } from "../view";
import {
  FLAT_BUILDING_HEIGHT_M,
  GL_BUILDINGS_EXTRUDE_CAP,
  buildingsMode,
  offsetStands,
} from "./plates";

function stand(x: number, y: number, ref = "A1"): StandInfo {
  return { ref, x, y, occupied: false, hex: null };
}

describe("offsetStands (stands al marco comun, Fase 11)", () => {
  it("un punto local conocido de DCA cae en local+offset en el marco de IAD", () => {
    const IAD = { lat: 38.9531, lon: -77.4565 };
    const DCA = { lat: 38.8512, lon: -77.0402 };
    const off = airportOffset(IAD, DCA);
    // El origen de DCA (su propio [0,0] local) cae exactamente en el
    // offset dentro del marco regional.
    const [o] = offsetStands([stand(0, 0)], off);
    expect(o.x).toBeCloseTo(off[0], 6);
    expect(o.y).toBeCloseTo(off[1], 6);
    // Y un stand a 500 m al este y 250 al norte de su origen cae
    // trasladado en la misma cantidad.
    const [s] = offsetStands([stand(500, 250)], off);
    expect(s.x).toBeCloseTo(500 + off[0], 6);
    expect(s.y).toBeCloseTo(250 + off[1], 6);
    expect(Math.hypot(s.x, s.y)).toBeGreaterThan(36000); // ~37 km de IAD
  });

  it("con offset cero devuelve la misma lista (sin copias) y no muta la entrada", () => {
    const list = [stand(10, 20), stand(-30, 40)];
    expect(offsetStands(list, [0, 0])).toBe(list);
    const moved = offsetStands(list, [100, -50]);
    expect(moved).not.toBe(list);
    expect(list[0].x).toBe(10); // la entrada quedo intacta
    expect(moved[0]).toMatchObject({ x: 110, y: -30, ref: "A1" });
    expect(moved[1]).toMatchObject({ x: 70, y: -10 });
  });
});

describe("buildingsMode (extruir o placas planas, Fase 11)", () => {
  it("el combinado regional de hoy (~4.150) extruye, como un aeropuerto solo", () => {
    expect(buildingsMode(1031)).toBe("extrude"); // IAD solo
    expect(buildingsMode(3119)).toBe("extrude"); // DCA solo
    expect(buildingsMode(4150)).toBe("extrude"); // regional de hoy
    expect(buildingsMode(GL_BUILDINGS_EXTRUDE_CAP)).toBe("extrude");
  });

  it("por encima del tope cae a placas planas de altura fija chica", () => {
    expect(buildingsMode(GL_BUILDINGS_EXTRUDE_CAP + 1)).toBe("flat");
    expect(buildingsMode(50000)).toBe("flat");
    expect(FLAT_BUILDING_HEIGHT_M).toBeGreaterThan(0);
    expect(FLAT_BUILDING_HEIGHT_M).toBeLessThan(1);
  });
});
