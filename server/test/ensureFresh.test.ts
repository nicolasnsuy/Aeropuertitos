import { afterEach, describe, expect, it, vi } from "vitest";
import { AIRPORTS } from "../src/config/airports.js";
import { AirportPoller, enrichIdentities, type LiveAircraft } from "../src/lib/pollers.js";

const ac = (hex: string, over: Partial<LiveAircraft> = {}): LiveAircraft => ({
  hex, callsign: null, reg: null, type: null, desc: null, year: null, category: null,
  lat: 0, lon: 0, altFt: null, ground: false, speedKt: null, track: null, vertRate: null,
  squawk: null, seenSec: 0, srcType: "opensky", ...over,
});

describe("ensureFresh no re-pide un snapshot que ya existe", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("con ADS-B, ATIS y METAR ya fechados no llama a fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const p = new AirportPoller(AIRPORTS[0], () => true);
    p.adsb.at = Date.now();
    p.atis.at = Date.now();
    p.metar.at = Date.now();
    await p.ensureFresh();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("identidad OpenSky", () => {
  it("rellena tipo y matricula desde un hex ya visto", () => {
    const store = new Map();
    enrichIdentities([ac("abc", { type: "B738", reg: "N1UA", srcType: "adsb_icao" })], store);
    const out = enrichIdentities([ac("abc")], store);
    expect(out[0].type).toBe("B738");
    expect(out[0].reg).toBe("N1UA");
  });
});
