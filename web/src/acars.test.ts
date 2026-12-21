import { describe, expect, it } from "vitest";
import {
  acarsBody,
  acarsRaw,
  acarsStateText,
  acarsUrl,
  acarsUsageText,
  formatAcarsTime,
  type AcarsResponse,
} from "./acars";

const base: AcarsResponse = {
  configured: true,
  state: "ok",
  flightId: 1,
  callsign: "UAL123",
  tail: "N123UA",
  messages: [],
  source: "airframes",
  storedAt: null,
  usage: { today: 2, dailyLimit: 500, dailyCap: 400 },
  retryAfterSec: null,
  detail: null,
};

describe("acarsUrl", () => {
  it("arma la URL con callsign y matricula, omitiendo los vacios", () => {
    expect(acarsUrl("KIAD", "UAL123", "N123UA")).toBe("/api/acars/KIAD?callsign=UAL123&tail=N123UA");
    expect(acarsUrl("KIAD", null, "N123UA")).toBe("/api/acars/KIAD?tail=N123UA");
    expect(acarsUrl("SKBO", "AVA 252", null)).toBe("/api/acars/SKBO?callsign=AVA+252");
  });
});

describe("formatAcarsTime", () => {
  it("formatea ISO en UTC y tolera basura", () => {
    expect(formatAcarsTime("2026-12-21T15:02:03.000Z")).toBe("15:02:03 UTC");
    expect(formatAcarsTime(null)).toBe("sin hora");
    expect(formatAcarsTime("no-es-fecha")).toBe("no-es-fecha");
  });
});

describe("cuerpo del mensaje", () => {
  it("prefiere el decodificado y muestra el crudo solo si difiere", () => {
    const m = { id: 1, timestamp: null, label: "H1", text: "CRUDO", decodedText: "LEIBLE", station: null, tail: null, flightNumber: null };
    expect(acarsBody(m)).toBe("LEIBLE");
    expect(acarsRaw(m)).toBe("CRUDO");
    const sinDec = { ...m, decodedText: null };
    expect(acarsBody(sinDec)).toBe("CRUDO");
    expect(acarsRaw(sinDec)).toBeNull();
  });
});

describe("textos de estado", () => {
  it("cada estado sin mensajes tiene su frase honesta", () => {
    expect(acarsStateText({ ...base, state: "sin-configurar", configured: false })).toMatch(/AIRFRAMES_API_KEY/);
    expect(acarsStateText({ ...base, state: "no-encontrado" })).toMatch(/Sin mensajes ACARS/);
    expect(acarsStateText({ ...base, state: "presupuesto" })).toMatch(/Presupuesto diario/);
    expect(acarsStateText({ ...base, state: "limitado", retryAfterSec: 42 })).toMatch(/42 s/);
    expect(acarsStateText({ ...base, state: "error" })).toMatch(/No se pudo/);
    expect(acarsStateText({ ...base, state: "ok" })).toMatch(/Sin mensajes ACARS/);
  });

  it("la linea de uso marca cuando salio del store local", () => {
    expect(acarsUsageText(base)).toBe("Airframes hoy: 2/500");
    expect(acarsUsageText({ ...base, source: "local" })).toBe("Airframes hoy: 2/500 · datos del servidor local");
  });
});
