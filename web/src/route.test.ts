// Fase 41: la linea de ruta de la ficha (origen -> destino) se
// formatea con helpers puros; un vuelo sin ruta resuelta no
// muestra nada. Las formas espejan las reales de adsbdb/adsb.lol
// verificadas en vivo el 2026-12-21.
import { describe, expect, it } from "vitest";
import { translate } from "./i18n";
import { formatRouteAirport, formatRouteLine, routeForAircraft } from "./route";
import type { FlightRoute, LiveData } from "./types";

// La ruta adsbdb real de UAL460 (KSNA -> KSFO).
const UAL460: FlightRoute = {
  origin: {
    icao: "KSNA",
    iata: "SNA",
    name: "John Wayne Airport-Orange County Airport",
    municipality: "Santa Ana",
    lat: 33.6757,
    lon: -117.868,
  },
  destination: {
    icao: "KSFO",
    iata: "SFO",
    name: "San Francisco International Airport",
    municipality: "San Francisco",
    lat: 37.619,
    lon: -122.375,
  },
  source: "adsbdb",
};

const live = { routes: { UAL460 } } as unknown as LiveData;

describe("linea de ruta de la ficha", () => {
  it("formatea ICAO + nombre, con el municipio solo si el nombre no lo trae", () => {
    expect(formatRouteAirport(UAL460.origin)).toBe(
      "KSNA John Wayne Airport-Orange County Airport (Santa Ana)"
    );
    // "San Francisco" ya esta en el nombre: no se duplica.
    expect(formatRouteAirport(UAL460.destination)).toBe("KSFO San Francisco International Airport");
    expect(formatRouteLine(UAL460)).toBe(
      "KSNA John Wayne Airport-Orange County Airport (Santa Ana) → KSFO San Francisco International Airport"
    );
  });

  it("sin nombre de aeropuerto queda el ICAO pelado", () => {
    expect(
      formatRouteAirport({ icao: "EGLL", iata: "LHR", name: null, municipality: null, lat: null, lon: null })
    ).toBe("EGLL");
  });

  it("busca por callsign normalizado y un vuelo sin ruta da null (la ficha no muestra nada)", () => {
    expect(routeForAircraft(live, "UAL460")).toBe(UAL460);
    expect(routeForAircraft(live, " ual460 ")).toBe(UAL460);
    expect(routeForAircraft(live, "SWA754")).toBeNull();
    expect(routeForAircraft(live, null)).toBeNull();
    expect(routeForAircraft(null, "UAL460")).toBeNull();
    expect(routeForAircraft({ routes: undefined } as unknown as LiveData, "UAL460")).toBeNull();
  });

  it("las claves de la ficha existen en los dos idiomas y la nota nombra la fuente", () => {
    expect(translate("es", "card.route")).toBe("Ruta");
    expect(translate("en", "card.route")).toBe("Route");
    expect(translate("es", "card.routeSource", { source: "adsbdb" })).toBe(
      "Ruta según bases comunitarias ADS-B (adsbdb)."
    );
    expect(translate("en", "card.routeSource", { source: "adsb.lol" })).toBe(
      "Route from community ADS-B databases (adsb.lol)."
    );
    expect(translate("es", "credits.routes")).toContain("adsb.lol");
    expect(translate("en", "credits.routes")).toContain("adsbdb");
  });
});
