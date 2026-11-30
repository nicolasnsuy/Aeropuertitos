import { describe, it, expect } from "vitest";
import { parseAtis } from "../src/lib/atis.js";

const KIAD =
  "IAD ATIS INFO B 2222Z SPECIAL. 32009G17KT 10SM FEW050 FEW200 10/01 A3002 (THREE ZERO ZERO TWO). ILS/VA APCH RWY 1L, VA APCH RWY 1C. DEPG RWY 30, RWY 1R. NOTICE TO AIRMEN. TWY Y CLSD BTN TWY, F AND TWY Y9. ILS RWY 1C OTS, RWY 1L INNER MARKER OTS. ...ADVS YOU HAVE INFO B.";

const KDCA =
  "DCA ATIS INFO S 2152Z. 33008G24KT 10SM SCT050 SCT250 12/01 A2998 (TWO NINER NINER EIGHT) RMK AO2 PK WND 33030/2122 SLP153 T01220011. ARRIVALS EXPECT CVFP MTV 1. LNDG RWYS 1, 33, DEPG RWYS 1, 33, 4. MULTIPLE APPROACHES IN EFFECT. NOTICE TO AIRMEN. ...ADVS YOU HAVE INFO S.";

const KSFO =
  "SFO ATIS INFO Q 2156Z. 20003KT 10SM FEW009 BKN050 OVC070 16/11 A2981 (TWO NINER EIGHT ONE). SIMUL CLSLY SPCD DPNDNT ILS RY 28R AND ILS RY 28L. DEPG RWYS 1L, 1R. NOTAM. INCREASED BIRD ACTIVITY IN VCY OF AP. ...ADVS YOU HAVE INFO Q.";

describe("parseAtis KIAD", () => {
  const p = parseAtis(KIAD);
  it("codigo", () => expect(p.code).toBe("B"));
  it("aterrizaje desde APCH RWY", () => expect(p.landing).toEqual(["1L", "1C"]));
  it("despegue estilo DEPG RWY 30, RWY 1R", () => expect(p.departing).toEqual(["30", "1R"]));
  it("viento con rafagas", () => {
    expect(p.windDir).toBe(320);
    expect(p.windKt).toBe(9);
    expect(p.gustKt).toBe(17);
  });
  it("visibilidad", () => expect(p.visibilitySm).toBe("10"));
});

describe("parseAtis KDCA", () => {
  const p = parseAtis(KDCA);
  it("codigo", () => expect(p.code).toBe("S"));
  it("aterrizaje LNDG RWYS sin arrastrar DEPG", () => expect(p.landing).toEqual(["1", "33"]));
  it("despegue DEPG RWYS con punto final", () => expect(p.departing).toEqual(["1", "33", "4"]));
  it("viento", () => {
    expect(p.windDir).toBe(330);
    expect(p.windKt).toBe(8);
    expect(p.gustKt).toBe(24);
  });
});

describe("parseAtis KSFO", () => {
  const p = parseAtis(KSFO);
  it("codigo", () => expect(p.code).toBe("Q"));
  it("aterrizaje desde ILS RY", () => expect(p.landing).toEqual(["28R", "28L"]));
  it("despegue", () => expect(p.departing).toEqual(["1L", "1R"]));
  it("viento sin rafagas", () => {
    expect(p.windDir).toBe(200);
    expect(p.windKt).toBe(3);
    expect(p.gustKt).toBeNull();
  });
});
