import { describe, expect, it } from "vitest";
import {
  isAircraftTarget,
  parseMetarVisibility,
  mapOpenSkyState,
  mergeSourceSnapshots,
  openSkyUrl,
  SOURCE_SNAPSHOT_TTL_MS,
  type LiveAircraft,
} from "../src/lib/pollers.js";

const ac = (hex: string, srcType: string | null = "adsb_icao"): LiveAircraft => ({
  hex, callsign: null, reg: null, type: null, desc: null, year: null, category: null,
  lat: 0, lon: 0, altFt: null, ground: false, speedKt: null, track: null, vertRate: null,
  squawk: null, seenSec: 0, srcType,
});

const pos = { lat: 38.9445, lon: -77.4558 };

describe("isAircraftTarget (ADS-B vehicle/stale filter)", () => {
  it("keeps normal commercial & GA aircraft", () => {
    expect(isAircraftTarget({ ...pos, category: "A3", t: "B738", seen: 2 })).toBe(true);
    expect(isAircraftTarget({ ...pos, category: "A5", t: "B77W", seen: 10 })).toBe(true);
    expect(isAircraftTarget({ ...pos, category: "A1", t: "C172", seen: 0 })).toBe(true);
    expect(isAircraftTarget({ ...pos, t: "A320", seen: 5 })).toBe(true);
  });

  it("filters out ADS-B surface vehicles and non-aircraft categories (C*, B*)", () => {
    expect(isAircraftTarget({ ...pos, category: "C1", t: "GND", seen: 1 })).toBe(false);
    expect(isAircraftTarget({ ...pos, category: "C2", seen: 1 })).toBe(false);
    expect(isAircraftTarget({ ...pos, category: "C3", seen: 1 })).toBe(false);
    expect(isAircraftTarget({ ...pos, category: "B1", seen: 1 })).toBe(false);
    expect(isAircraftTarget({ ...pos, category: "B6", seen: 1 })).toBe(false);
  });

  it("filters out ground/tower transponders, missing coords, and overly stale fixes", () => {
    expect(isAircraftTarget({ ...pos, t: "GND", seen: 2 })).toBe(false);
    expect(isAircraftTarget({ ...pos, t: "TWR", seen: 2 })).toBe(false);
    expect(isAircraftTarget({ ...pos, t: "SERV", seen: 2 })).toBe(false);
    expect(isAircraftTarget({ ...pos, category: "A3", t: "B738", seen: 60 })).toBe(false);
    expect(isAircraftTarget({ category: "A3", t: "B738", seen: 2 })).toBe(false);
  });
});

describe("OpenSky fallback helpers", () => {
  it("maps valid OpenSky state vectors into LiveAircraft", () => {
    const nowSec = 1_796_859_165;
    const ac = mapOpenSkyState(
      [
        "e49c59", "AVA123  ", "Colombia",
        nowSec - 3, nowSec - 2, -74.1469, 4.7016,
        3048, false, 100, 135.5, 5.08, null, 3100, "0446", false, 0,
      ],
      nowSec
    );
    expect(ac).not.toBeNull();
    expect(ac!.hex).toBe("e49c59");
    expect(ac!.callsign).toBe("AVA123");
    expect(ac!.lat).toBeCloseTo(4.7016);
    expect(ac!.lon).toBeCloseTo(-74.1469);
    expect(ac!.altFt).toBe(10000);
    expect(ac!.ground).toBe(false);
    expect(ac!.speedKt).toBeCloseTo(194.4, 0);
    expect(ac!.track).toBeCloseTo(135.5);
    expect(ac!.vertRate).toBe(1000);
    expect(ac!.squawk).toBe("0446");
    expect(ac!.srcType).toBe("opensky");
  });

  it("drops stale or coordinate-less OpenSky states", () => {
    const nowSec = 1_796_859_165;
    expect(mapOpenSkyState(["abc123", "AVA1", "CO", nowSec - 90, nowSec - 90, -74.1, 4.7, 1000, false, 50, 90, 0, null, 1000], nowSec)).toBeNull();
    expect(mapOpenSkyState(["abc123", "AVA1", "CO", nowSec, nowSec, null, 4.7, 1000, false, 50, 90, 0, null, 1000], nowSec)).toBeNull();
  });

  it("fusiona fuentes: suma aviones de OpenSky sin repetir hex; gana adsb.fi", () => {
    const now = 1_000_000;
    const fi = { at: now, list: [ac("aaa111", "adsb_icao"), ac("bbb222")] };
    const os = { at: now, list: [ac("bbb222", "opensky"), ac("ccc333", "opensky")] };
    const merged = mergeSourceSnapshots([fi, undefined, os], now);
    expect(merged.map((a) => a.hex).sort()).toEqual(["aaa111", "bbb222", "ccc333"]);
    expect(merged.find((a) => a.hex === "bbb222")!.srcType).toBe("adsb_icao");
  });

  it("descarta snapshots viejos (mas de la TTL) y no devuelve nada si no hay", () => {
    const now = 1_000_000;
    const old = { at: now - SOURCE_SNAPSHOT_TTL_MS - 1, list: [ac("ddd444")] };
    expect(mergeSourceSnapshots([old], now)).toEqual([]);
    expect(mergeSourceSnapshots([], now)).toEqual([]);
  });

  it("builds a bounded OpenSky bbox URL around the airport", () => {
    const url = openSkyUrl(4.7016, -74.1469, 25);
    expect(url).toContain("https://opensky-network.org/api/states/all?");
    expect(url).toContain("lamin=");
    expect(url).toContain("lamax=");
    expect(url).toContain("lomin=");
    expect(url).toContain("lomax=");
  });

  it("el feed en vivo descarta tierra mas vieja que 45 s; 24 h queda para memoria de estacionados", () => {
    const nowSec = 1_700_000_000;
    const staleGround = ["abc123", "CXU1", "UY", nowSec - 3600, nowSec - 3600, -56.03, -34.84, null, true, 0, 90, 0, null, null];
    expect(mapOpenSkyState(staleGround, nowSec)).toBeNull();
    expect(isAircraftTarget({ lat: -34.84, lon: -56.03, seen: 3600, alt_baro: "ground" })).toBe(false);
    expect(isAircraftTarget({ lat: -34.84, lon: -56.03, seen: 20, alt_baro: "ground" })).toBe(true);
  });
});

describe("visibilidad METAR desde el crudo", () => {
  it("SKBO 9999 se lee en km, no como 6+ m", () => {
    expect(parseMetarVisibility("METAR SKBO 231800Z 14008KT 050V220 9999 SCT040 23/09 Q1026 NOSIG", "6+"))
      .toEqual({ visibility: "10+", unit: "km" });
  });
  it("KIAD 10SM se lee en millas", () => {
    expect(parseMetarVisibility("METAR KIAD 211652Z 27012KT 10SM FEW250 08/M03 A2995", 10))
      .toEqual({ visibility: "10", unit: "SM" });
  });
});
