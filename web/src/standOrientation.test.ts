import { describe, expect, it } from "vitest";
import {
  angleDeltaDeg,
  deriveStandOrientations,
  renderedParkedHeading,
  standPointKey,
} from "./standOrientation";
import type { GeoFeature } from "./types";

function feat(kind: string, path: [number, number][], polygon = false): GeoFeature {
  return { kind, ref: null, name: null, width: null, path, polygon };
}
const stand = (x: number, y: number) => feat("parking_position", [[x, y]]);
const taxiwayEW = (y: number) => feat("taxiway", [[-200, y], [200, y]]);
function bigBuilding(cx: number, cy: number, half = 60): GeoFeature {
  return feat("terminal", [
    [cx - half, cy - half], [cx + half, cy - half],
    [cx + half, cy + half], [cx - half, cy + half],
  ], true);
}

describe("deriveStandOrientations", () => {
  it("nose-in: morro lejos de la taxilane, hacia la terminal", () => {
    // Taxilane al sur (y=0), stand al norte (0,100), terminal mas al
    // norte (0,220): el rumbo derivado es norte (0 grados).
    const r = deriveStandOrientations([taxiwayEW(0), stand(0, 100), bigBuilding(0, 220)]);
    const o = r.byPoint.get(standPointKey(0, 100));
    expect(o).toBeDefined();
    expect(o!.source).toBe("taxiway");
    expect(Math.abs(angleDeltaDeg(o!.headingDeg, 0))).toBeLessThan(1);
    expect(r.taxiway).toBe(1);
  });

  it("usa el punto mas cercano del SEGMENTO, no los vertices", () => {
    // Stand frente al medio del segmento: la direccion es
    // perpendicular a la taxilane aunque los vertices queden lejos.
    const r = deriveStandOrientations([taxiwayEW(0), stand(30, 80), bigBuilding(30, 200)]);
    const o = r.byPoint.get(standPointKey(30, 80));
    expect(Math.abs(angleDeltaDeg(o!.headingDeg, 0))).toBeLessThan(1);
  });

  it("guarda: si el edificio grande queda en contra, gira 180", () => {
    // Taxilane al norte (y=200), stand en (0,100): el rumbo desde la
    // taxilane es sur (180). Pero el edificio grande esta al SUR
    // (0,-40)... eso confirma el rumbo. Caso contrario: edificio al
    // norte, entre la taxilane y mas alla: se pone el edificio al
    // norte del stand y la taxilane tambien al norte pero el stand
    // DEBAJO de ella: el rumbo taxilane->stand es sur y el edificio
    // queda al norte (en contra): gira a norte.
    const r = deriveStandOrientations([taxiwayEW(200), stand(0, 100), bigBuilding(0, 320)]);
    const o = r.byPoint.get(standPointKey(0, 100));
    expect(o!.source).toBe("taxiway-flip");
    expect(Math.abs(angleDeltaDeg(o!.headingDeg, 0))).toBeLessThan(1);
    expect(r.flipped).toBe(1);
  });

  it("sin taxiway cercana: rumbo hacia el edificio grande", () => {
    const r = deriveStandOrientations([stand(0, 0), bigBuilding(150, 0)]);
    const o = r.byPoint.get(standPointKey(0, 0));
    expect(o!.source).toBe("building");
    expect(Math.abs(angleDeltaDeg(o!.headingDeg, 90))).toBeLessThan(1);
  });

  it("sin taxiway ni edificio: no deriva (manda el ADS-B)", () => {
    const r = deriveStandOrientations([stand(0, 0)]);
    expect(r.byPoint.size).toBe(0);
    expect(r.none).toBe(1);
    expect(r.total).toBe(1);
  });
});

describe("renderedParkedHeading (regresion del item)", () => {
  it("el estacionado en stand se dibuja con la orientacion del stand, no con el ADS-B", () => {
    // ADS-B congelado mirando a la pista (sur, 180); la puerta mira
    // al norte (0): el rumbo dibujado es el de la puerta.
    expect(renderedParkedHeading(180, 0)).toBe(0);
    expect(renderedParkedHeading(273, 88)).toBe(88);
  });

  it("sin orientacion derivada manda el ADS-B; sin nada, null", () => {
    expect(renderedParkedHeading(180, null)).toBe(180);
    expect(renderedParkedHeading(null, null)).toBeNull();
  });
});
