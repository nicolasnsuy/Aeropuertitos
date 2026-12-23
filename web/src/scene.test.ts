import { describe, expect, it } from "vitest";
import { PLACEHOLDER_AIRPORTS, resolveSceneIcao } from "./scene";

describe("resolveSceneIcao", () => {
  it("un ICAO conocido queda igual", () => {
    expect(resolveSceneIcao("kdca")).toBe("KDCA");
    expect(resolveSceneIcao("SUMU")).toBe("SUMU");
  });
  it("Regional y valores raros caen a KIAD", () => {
    expect(resolveSceneIcao("REGIONAL")).toBe("KIAD");
    expect(resolveSceneIcao("nope")).toBe("KIAD");
    expect(resolveSceneIcao(null)).toBe("KIAD");
  });
  it("los chips de espera cubren los cuatro aeropuertos", () => {
    expect(PLACEHOLDER_AIRPORTS.map((a) => a.iata)).toEqual(["IAD", "DCA", "BOG", "MVD"]);
  });
});
