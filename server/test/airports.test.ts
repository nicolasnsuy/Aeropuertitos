// Config y datos estaticos de los cuatro aeropuertos (rama
// aeropuertos-bog-mvd): SKBO y SUMU se enchufan a la misma config,
// a la misma carga de geometria/grafo del server y al mismo poller
// que KIAD/KDCA, con ATIS apagado (atis.info no los cubre).
import { describe, it, expect } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AIRPORTS, getAirport } from "../src/config/airports.js";
import { loadAirportStatic } from "../src/lib/airportData.js";
import { AirportPoller } from "../src/lib/pollers.js";

const geometryDir = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "web",
  "public",
  "geometry"
);

describe("config de aeropuertos", () => {
  it("cuatro aeropuertos, ICAO unicos y campos validos", () => {
    expect(AIRPORTS).toHaveLength(4);
    expect(new Set(AIRPORTS.map((a) => a.icao)).size).toBe(4);
    for (const a of AIRPORTS) {
      expect(a.icao).toMatch(/^[A-Z]{4}$/);
      expect(a.iata).toMatch(/^[A-Z]{3}$/);
      expect(a.name.length).toBeGreaterThan(0);
      expect(Math.abs(a.lat)).toBeLessThanOrEqual(90);
      expect(Math.abs(a.lon)).toBeLessThanOrEqual(180);
      // 25 nm como IAD/DCA; SUMU va mas amplio por cobertura ADS-B floja.
      expect([25, 100]).toContain(a.adsbRadiusNm);
      expect(a.timezone).toContain("/");
    }
  });

  it("SKBO y SUMU existen con su zona horaria y sin ATIS", () => {
    const bog = getAirport("SKBO");
    const mvd = getAirport("SUMU");
    expect(bog?.iata).toBe("BOG");
    expect(bog?.timezone).toBe("America/Bogota");
    expect(mvd?.iata).toBe("MVD");
    expect(mvd?.timezone).toBe("America/Montevideo");
    // atis.info devuelve "No results found" para siempre en ambos:
    // el poller ni siquiera debe consultar.
    expect(bog?.atis).toBe(false);
    expect(mvd?.atis).toBe(false);
    expect(getAirport("KIAD")?.atis).not.toBe(false);
    expect(getAirport("KDCA")?.atis).not.toBe(false);
  });
});

describe("datos estaticos reales de SKBO/SUMU", () => {
  for (const icao of ["SKBO", "SUMU"]) {
    it(`${icao}: stands, grafo y cabeceras cargan como en KIAD/KDCA`, async () => {
      const data = await loadAirportStatic(geometryDir, icao);
      expect(data.stands.length).toBeGreaterThan(40);
      expect(data.runways).toHaveLength(2);
      expect(data.apronCentroid).not.toBeNull();
      expect(data.taxiGraph).not.toBeNull();
      expect(data.taxiGraph!.nodes.length).toBeGreaterThan(100);
      expect(data.taxiGraph!.edges.length).toBeGreaterThan(100);
      // La componente principal cubre las plataformas (ruteo util).
      expect(data.taxiComponent!.size / data.taxiGraph!.nodes.length).toBeGreaterThanOrEqual(0.85);
    });
  }
});

describe("poller sin ATIS", () => {
  it("fetchAtis con atis: false no consulta la red y el feed queda en null", async () => {
    const poller = new AirportPoller(getAirport("SKBO")!);
    await poller.fetchAtis();
    expect(poller.atis.data).toBeNull();
    expect(poller.atis.ok).toBe(false);
  });
});
