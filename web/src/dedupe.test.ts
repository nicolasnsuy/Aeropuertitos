import { describe, expect, it } from "vitest";
import {
  authorityRank,
  coincident,
  findShadowHexes,
  type DedupeEntry,
  type DedupeFix,
} from "./dedupe";

// ------------------------------------------------------------------
// Fase 19, item 3b: el mismo avion dos veces en el feed (hex real +
// sombra TIS-B/MLAT). Las series de prueba comparten timestamps de
// poll (cada 5 s), como las que arma App en el buffer rodante.
// ------------------------------------------------------------------

function fixes(x0: number, y0: number, dx = 0, dy = 0, n = 4): DedupeFix[] {
  const out: DedupeFix[] = [];
  for (let i = 0; i < n; i++) {
    out.push({ x: x0 + dx * i, y: y0 + dy * i, atMs: i * 5000 });
  }
  return out;
}

function entry(partial: Partial<DedupeEntry> & { hex: string }): DedupeEntry {
  return {
    srcType: "adsb_icao",
    callsign: "UAL123",
    reg: "N123UA",
    fixes: fixes(1000, 2000, 25, 0),
    ...partial,
  };
}

describe("dedupe: coincidencia", () => {
  it("dos series iguales coinciden; una corrida 200 m no", () => {
    expect(coincident(fixes(0, 0, 10, 0), fixes(3, -4, 10, 0))).toBe(true);
    expect(coincident(fixes(0, 0, 10, 0), fixes(200, 0, 10, 0))).toBe(false);
  });

  it("con un solo instante compartido no alcanza", () => {
    expect(coincident(fixes(0, 0, 0, 0, 1), fixes(0, 0, 0, 0, 1))).toBe(false);
  });

  it("si un instante difiere, no es el mismo avion", () => {
    const a = fixes(0, 0, 10, 0);
    const b = fixes(0, 0, 10, 0);
    b[2] = { ...b[2], x: b[2].x + 300 };
    expect(coincident(a, b)).toBe(false);
  });
});

describe("dedupe: autoridad", () => {
  it("el hex ICAO ADS-B le gana a la sombra ~ TIS-B", () => {
    const real = entry({ hex: "A12345" });
    const shadow = entry({
      hex: "~A12345",
      srcType: "tisb_trackfile",
      callsign: null,
      reg: null,
      fixes: fixes(1005, 1998, 25, 0),
    });
    expect(authorityRank(real)).toBeLessThan(authorityRank(shadow));
    expect([...findShadowHexes([real, shadow])]).toEqual(["~A12345"]);
    // El orden de entrada no importa.
    expect([...findShadowHexes([shadow, real])]).toEqual(["~A12345"]);
  });

  it("ADS-B le gana a MLAT con el mismo hex base distinto", () => {
    const adsb = entry({ hex: "A11111" });
    const mlat = entry({
      hex: "A22222",
      srcType: "mlat",
      fixes: fixes(1002, 2001, 25, 0),
    });
    expect([...findShadowHexes([adsb, mlat])]).toEqual(["A22222"]);
  });

  it("callsigns distintos: no es duplicado aunque coincidan", () => {
    const a = entry({ hex: "A11111" });
    const b = entry({
      hex: "~B22222",
      srcType: "tisb_icao",
      callsign: "DAL999",
      fixes: fixes(1001, 2000, 25, 0),
    });
    expect(findShadowHexes([a, b]).size).toBe(0);
  });

  it("posiciones lejanas: nadie se suprime", () => {
    const a = entry({ hex: "A11111" });
    const b = entry({ hex: "~B22222", fixes: fixes(5000, 2000, 25, 0) });
    expect(findShadowHexes([a, b]).size).toBe(0);
  });
});
