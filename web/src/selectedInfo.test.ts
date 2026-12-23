import { describe, expect, it } from "vitest";
import { buildSelectedInfo, sameSelectedInfo } from "./selectedInfo";
import type { SourcedAircraft } from "./view";
import type { Livery } from "./liveries";

function aircraft(partial: Partial<SourcedAircraft>): SourcedAircraft {
  return {
    hex: "abc123",
    callsign: "FDX711",
    reg: "N193FE",
    type: "B77L",
    desc: "Boeing 777-F",
    year: 2012,
    category: "A5",
    lat: 38.95,
    lon: -77.45,
    altFt: 0,
    ground: true,
    speedKt: 0,
    track: 300,
    vertRate: 0,
    squawk: "1200",
    seenSec: 2,
    stand: "3",
    srcIcao: "KIAD",
    ...partial,
  };
}

const specialLivery: Livery = {
  id: "REG:N500WR",
  prefix: "SWA",
  airline: "Southwest",
  name: "Freedom One",
  special: true,
  reg: "N500WR",
  exampleType: "B738",
  spec: {
    fuselageTop: "#304cb2", fuselageSide: "#26398c", belly: null, tailPrimary: "#d5152e",
    tailSecondary: "#f9b612", tailAccent: null, tailPattern: "gradient", tailMotif: "heart-stripes",
    cheatline: "#f9b612",
    engine: "#304cb2", winglet: "#d5152e", titles: "#ffffff",
    titlesText: "Southwest", titlesSize: "billboard",
  },
};

const plainLivery: Livery = {
  ...specialLivery,
  id: "PLAIN",
  airline: "",
  name: "",
  special: false,
  reg: null,
};

describe("buildSelectedInfo", () => {
  it("avion en tierra en stand: stand presente, altitud null, vertical null", () => {
    const info = buildSelectedInfo(aircraft({}), "FedEx", null);
    expect(info.title).toBe("FDX711");
    expect(info.airlineName).toBe("FedEx");
    expect(info.stand).toBe("3");
    expect(info.altFt).toBeNull();
    expect(info.vertRateFpm).toBeNull();
    expect(info.ground).toBe(true);
    expect(info.squawk).toBe("1200");
    expect(info.lastHeardSec).toBe(2);
    expect(info.remembered).toBe(false);
    expect(info.headingDeg).toBe(300);
    expect(info.srcType).toBeNull();
  });

  it("avion recordado: lastHeardSec sale de seenSec", () => {
    const info = buildSelectedInfo(aircraft({ remembered: true, seenSec: 40 }), null, null);
    expect(info.remembered).toBe(true);
    expect(info.lastHeardSec).toBe(40);
  });
  it("avion en el aire: altitud y vertical presentes, stand null aunque venga en los datos", () => {
    const info = buildSelectedInfo(
      aircraft({ ground: false, altFt: 35000, vertRate: -1200, stand: "3" }),
      "FedEx",
      null
    );
    expect(info.altFt).toBe(35000);
    expect(info.vertRateFpm).toBe(-1200);
    expect(info.stand).toBeNull();
  });
  it("livery especial: marca special y trae nombre y aerolinea de la livery", () => {
    const info = buildSelectedInfo(aircraft({}), "Southwest", specialLivery);
    expect(info.liverySpecial).toBe(true);
    expect(info.liveryName).toBe("Freedom One");
    expect(info.liveryAirline).toBe("Southwest");
  });
  it("livery generica PLAIN: sin nombre de livery ni estrella", () => {
    const info = buildSelectedInfo(aircraft({}), null, plainLivery);
    expect(info.liveryName).toBeNull();
    expect(info.liverySpecial).toBe(false);
  });
  it("sin callsign cae a matricula y sin matricula a hex", () => {
    expect(buildSelectedInfo(aircraft({ callsign: null }), null, null).title).toBe("N193FE");
    expect(buildSelectedInfo(aircraft({ callsign: null, reg: null }), null, null).title).toBe("abc123");
  });
  it("campos ausentes de la fuente quedan null, no inventados (sin origen/destino)", () => {
    const info = buildSelectedInfo(
      aircraft({ squawk: null, speedKt: null, track: null }),
      null,
      null
    );
    expect(info.squawk).toBeNull();
    expect(info.speedKt).toBeNull();
    expect(info.headingDeg).toBeNull();
    expect("origin" in info).toBe(false);
    expect("destination" in info).toBe(false);
  });
});

describe("sameSelectedInfo", () => {
  it("snapshots identicos no fuerzan re-render; uno cambiado si", () => {
    const a = buildSelectedInfo(aircraft({}), "FedEx", null);
    const b = buildSelectedInfo(aircraft({}), "FedEx", null);
    expect(sameSelectedInfo(a, b)).toBe(true);
    const c = buildSelectedInfo(aircraft({ speedKt: 12 }), "FedEx", null);
    expect(sameSelectedInfo(a, c)).toBe(false);
    expect(sameSelectedInfo(a, null)).toBe(false);
    expect(sameSelectedInfo(null, null)).toBe(true);
  });
});
