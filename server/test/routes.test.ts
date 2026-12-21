import { describe, expect, it, vi } from "vitest";
import {
  NEGATIVE_TTL_MS,
  RESOLVED_TTL_MS,
  RoutesService,
  emptyRouteStore,
  loadRouteStore,
  normalizeAdsbdb,
  normalizeRouteset,
  normalizeRoutesetEntry,
  parseRouteStore,
  routePlausible,
  saveRouteStore,
  serializeRouteStore,
  type RouteStore,
} from "../src/lib/routes";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Todos los tests usan fetch mockeado y reloj falso: CERO pedidos
// reales a adsb.lol / adsbdb en la suite. Las fixtures son las
// formas REALES verificadas en vivo el 2026-12-21.

// Entrada del standing-data / routeset de adsb.lol para UAL460
// (capturada tal cual: airport_codes KFLL-KLAX).
const ROUTESET_FLL_LAX = {
  callsign: "UAL460",
  number: "460",
  airline_code: "UAL",
  airport_codes: "KFLL-KLAX",
  _airport_codes_iata: "FLL-LAX",
  _airports: [
    {
      name: "Fort Lauderdale Hollywood International Airport",
      icao: "KFLL",
      iata: "FLL",
      location: "Fort Lauderdale",
      countryiso2: "US",
      lat: 26.072599,
      lon: -80.152702,
      alt_feet: 9.0,
      alt_meters: 2.74,
    },
    {
      name: "Los Angeles International Airport",
      icao: "KLAX",
      iata: "LAX",
      location: "Los Angeles",
      countryiso2: "US",
      lat: 33.942501,
      lon: -118.407997,
      alt_feet: 125.0,
      alt_meters: 38.1,
    },
  ],
};

// Respuesta real de adsbdb para UAL460 (capturada tal cual). OJO:
// otro par de ciudades que el standing-data para el MISMO callsign;
// la ambiguedad es el motivo del chequeo de plausibilidad.
const ADSBDB_UAL460 = {
  response: {
    flightroute: {
      callsign: "UAL460",
      callsign_icao: "UAL460",
      callsign_iata: "UA460",
      airline: { name: "United Airlines", icao: "UAL", iata: "UA", country: "United States", country_iso: "US", callsign: "UNITED" },
      origin: {
        country_iso_name: "US",
        country_name: "United States",
        elevation: 56,
        iata_code: "SNA",
        icao_code: "KSNA",
        latitude: 33.6757,
        longitude: -117.868,
        municipality: "Santa Ana",
        name: "John Wayne Airport-Orange County Airport",
      },
      destination: {
        country_iso_name: "US",
        country_name: "United States",
        elevation: 13,
        iata_code: "SFO",
        icao_code: "KSFO",
        latitude: 37.619,
        longitude: -122.375,
        municipality: "San Francisco",
        name: "San Francisco International Airport",
      },
    },
  },
};

// adsbdb para JBU1839: KLGA-KJAX verificado en vivo; el resto de
// los campos sigue la misma forma real de ADSBDB_UAL460.
const ADSBDB_JBU1839 = {
  response: {
    flightroute: {
      callsign: "JBU1839",
      callsign_icao: "JBU1839",
      callsign_iata: "B61839",
      origin: {
        country_iso_name: "US",
        country_name: "United States",
        elevation: 21,
        iata_code: "LGA",
        icao_code: "KLGA",
        latitude: 40.7769,
        longitude: -73.874,
        municipality: "New York",
        name: "LaGuardia Airport",
      },
      destination: {
        country_iso_name: "US",
        country_name: "United States",
        elevation: 30,
        iata_code: "JAX",
        icao_code: "KJAX",
        latitude: 30.4941,
        longitude: -81.6879,
        municipality: "Jacksonville",
        name: "Jacksonville International Airport",
      },
    },
  },
};

const LAX = { lat: 33.9425, lon: -118.408 };
const IAD = { lat: 38.9531, lon: -77.4565 };
const JAX = { lat: 30.4941, lon: -81.6879 };

function res(body: unknown, status = 200) {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => text,
    json: async () => JSON.parse(text),
  } as unknown as Response;
}

interface Harness {
  routesetBody: unknown; // cuerpo del routeset ("" = 201 vacio)
  routesetStatus: number;
  adsbdb: Map<string, { body: unknown; status: number } | "throw">;
  routesetThrow: boolean;
}

function makeService(h: Partial<Harness> = {}, store?: RouteStore) {
  let t = Date.parse("2026-12-21T20:00:00Z");
  const calls = { routeset: 0, adsbdb: [] as string[] };
  const state: Harness = {
    routesetBody: "",
    routesetStatus: 201,
    adsbdb: new Map(),
    routesetThrow: false,
    ...h,
  };
  const fn = vi.fn(async (url: string) => {
    if (url.includes("routeset")) {
      calls.routeset += 1;
      if (state.routesetThrow) throw new Error("red caida");
      return res(state.routesetBody, state.routesetStatus);
    }
    const cs = decodeURIComponent(url.split("/callsign/")[1] ?? "");
    calls.adsbdb.push(cs);
    const r = state.adsbdb.get(cs);
    if (r === "throw") throw new Error("red caida");
    if (!r) return res({ response: "unknown callsign" }, 404);
    return res(r.body, r.status);
  });
  const svc = new RoutesService({
    fetchFn: fn as unknown as typeof fetch,
    now: () => t,
    store: store ?? emptyRouteStore(),
  });
  return { svc, calls, state, advance: (ms: number) => { t += ms; } };
}

describe("normalizacion de formas reales", () => {
  it("routeset/standing-data: _airports manda, con nombre, ciudad y coordenadas", () => {
    const n = normalizeRoutesetEntry(ROUTESET_FLL_LAX);
    expect(n?.[0]).toBe("UAL460");
    expect(n?.[1].source).toBe("adsb.lol");
    expect(n?.[1].origin).toMatchObject({ icao: "KFLL", iata: "FLL", municipality: "Fort Lauderdale", lat: 26.072599 });
    expect(n?.[1].destination.icao).toBe("KLAX");
  });

  it("routeset: plausible=false se descarta y el lote vacio es un mapa vacio", () => {
    expect(normalizeRoutesetEntry({ ...ROUTESET_FLL_LAX, plausible: false })).toBeNull();
    expect(normalizeRouteset([]).size).toBe(0);
    expect(normalizeRouteset(null).size).toBe(0);
  });

  it("routeset sin objetos de aeropuerto cae a los codigos pelados", () => {
    const n = normalizeRoutesetEntry({ callsign: "BAW117", airport_codes: "EGLL-KJFK", _airport_codes_iata: "LHR-JFK" });
    expect(n?.[1].origin).toEqual({ icao: "EGLL", iata: "LHR", name: null, municipality: null, lat: null, lon: null });
    expect(n?.[1].destination.icao).toBe("KJFK");
  });

  it("adsbdb: flightroute completo y 'unknown callsign' sin ruta", () => {
    const r = normalizeAdsbdb(ADSBDB_UAL460);
    expect(r?.source).toBe("adsbdb");
    expect(r?.origin).toMatchObject({ icao: "KSNA", iata: "SNA", municipality: "Santa Ana", lat: 33.6757, lon: -117.868 });
    expect(r?.destination.icao).toBe("KSFO");
    expect(normalizeAdsbdb({ response: "unknown callsign" })).toBeNull();
    expect(normalizeAdsbdb(null)).toBeNull();
  });
});

describe("plausibilidad contra la posicion (el caso UAL460)", () => {
  const fllLax = normalizeRoutesetEntry(ROUTESET_FLL_LAX)![1];
  const snaSfo = normalizeAdsbdb(ADSBDB_UAL460)!;

  it("un avion sobre IAD no puede estar volando FLL-LAX ni SNA-SFO", () => {
    expect(routePlausible(fllLax, IAD.lat, IAD.lon)).toBe(false);
    expect(routePlausible(snaSfo, IAD.lat, IAD.lon)).toBe(false);
  });

  it("cerca del destino, en el medio de la ruta o en el origen: plausible", () => {
    expect(routePlausible(fllLax, LAX.lat, LAX.lon)).toBe(true);
    expect(routePlausible(snaSfo, 35.65, -120.12)).toBe(true); // mitad de camino
    expect(routePlausible(snaSfo, 33.6757, -117.868)).toBe(true); // en el origen
  });

  it("sin coordenadas no hay chequeo posible y se acepta", () => {
    const codesOnly = normalizeRoutesetEntry({ callsign: "BAW117", airport_codes: "EGLL-KJFK" })![1];
    expect(routePlausible(codesOnly, IAD.lat, IAD.lon)).toBe(true);
  });
});

describe("RoutesService: rondas, cache y disciplina", () => {
  it("resuelve por lote, guarda con fuente adsb.lol y el segundo poll hace CERO pedidos", async () => {
    const { svc, calls } = makeService({ routesetBody: [ROUTESET_FLL_LAX], routesetStatus: 200 });
    const planes = [{ callsign: "UAL460", ...LAX }];
    await svc.kick("KIAD", planes);
    expect(calls.routeset).toBe(1);
    expect(calls.adsbdb).toHaveLength(0); // el lote alcanzo: sin respaldo
    const routes = svc.routesFor(planes);
    expect(routes.UAL460.origin.icao).toBe("KFLL");
    expect(routes.UAL460.destination.icao).toBe("KLAX");
    expect(routes.UAL460.source).toBe("adsb.lol");
    // Segundo poll con los mismos callsigns: todo cacheado, sin ronda.
    expect(svc.kick("KIAD", planes)).toBeNull();
    expect(calls.routeset).toBe(1);
  });

  it("lo que el lote no trae cae al respaldo adsbdb, en orden", async () => {
    const { svc, calls } = makeService({
      routesetBody: "",
      adsbdb: new Map([["JBU1839", { body: ADSBDB_JBU1839, status: 200 }]]),
    });
    const planes = [{ callsign: "JBU1839", ...JAX }];
    await svc.kick("KIAD", planes);
    expect(calls.routeset).toBe(1);
    expect(calls.adsbdb).toEqual(["JBU1839"]);
    const routes = svc.routesFor(planes);
    expect(routes.JBU1839.source).toBe("adsbdb");
    expect(routes.JBU1839.origin.icao).toBe("KLGA");
    expect(routes.JBU1839.destination.icao).toBe("KJAX");
  });

  it("negativo cacheado 4 h: insistir no quema pedidos y vencido reintenta", async () => {
    const { svc, calls, advance } = makeService();
    const planes = [{ callsign: "XXX000", ...IAD }];
    await svc.kick("KIAD", planes);
    expect(calls.adsbdb).toEqual(["XXX000"]);
    expect(svc.routesFor(planes)).toEqual({});
    advance(3600_000); // 1 h < 4 h de negativo, y ya paso el intervalo de ronda
    expect(svc.kick("KIAD", planes)).toBeNull();
    expect(calls.adsbdb).toHaveLength(1);
    advance(NEGATIVE_TTL_MS); // negativo vencido: reintenta
    await svc.kick("KIAD", planes);
    expect(calls.adsbdb).toHaveLength(2);
  });

  it("la resuelta vence a las 24 h: no se sirve y la ronda la renueva", async () => {
    const { svc, calls, advance } = makeService({ routesetBody: [ROUTESET_FLL_LAX], routesetStatus: 200 });
    const planes = [{ callsign: "UAL460", ...LAX }];
    await svc.kick("KIAD", planes);
    expect(svc.routesFor(planes).UAL460).toBeDefined();
    advance(RESOLVED_TTL_MS + 1000);
    expect(svc.routesFor(planes)).toEqual({});
    await svc.kick("KIAD", planes);
    expect(calls.routeset).toBe(2);
    expect(svc.routesFor(planes).UAL460).toBeDefined();
  });

  it("throttle: una sola ronda por escena cada 30 s aunque entren callsigns nuevos", async () => {
    const { svc, calls, advance } = makeService({ routesetBody: [ROUTESET_FLL_LAX], routesetStatus: 200 });
    await svc.kick("KIAD", [{ callsign: "UAL460", ...LAX }]);
    expect(calls.routeset).toBe(1);
    // Callsign nuevo 5 s despues: la ronda espera el intervalo.
    expect(svc.kick("KIAD", [{ callsign: "SWA754", ...IAD }])).toBeNull();
    expect(calls.routeset).toBe(1);
    expect(calls.adsbdb).toHaveLength(0);
    advance(31_000);
    await svc.kick("KIAD", [{ callsign: "SWA754", ...IAD }]);
    expect(calls.routeset).toBe(2);
  });

  it("tope de respaldo por ronda: 15 pendientes, 10 consultas adsbdb; el resto espera", async () => {
    const { svc, calls, advance } = makeService();
    const planes = Array.from({ length: 15 }, (_, i) => ({ callsign: `UNK${100 + i}`, ...IAD }));
    await svc.kick("KIAD", planes);
    expect(calls.adsbdb).toHaveLength(10);
    advance(31_000);
    await svc.kick("KIAD", planes);
    expect(calls.adsbdb).toHaveLength(15); // los 5 restantes, sin repetir los negativos
  });

  it("fuentes caidas: la ronda no explota, no cachea y la app sigue sin rutas", async () => {
    const { svc, calls } = makeService({ routesetThrow: true, adsbdb: new Map([["UAL460", "throw"]]) });
    const planes = [{ callsign: "UAL460", ...LAX }];
    await expect(svc.kick("KIAD", planes)).resolves.toBeUndefined();
    expect(calls.routeset).toBe(1);
    expect(svc.store.entries.has("UAL460")).toBe(false); // error de transporte: sin negativo
    expect(svc.routesFor(planes)).toEqual({});
  });

  it("la ruta cacheada no se sirve a un avion con el mismo callsign en otro lado", async () => {
    const { svc } = makeService({ routesetBody: [ROUTESET_FLL_LAX], routesetStatus: 200 });
    await svc.kick("KLAX", [{ callsign: "UAL460", ...LAX }]);
    expect(svc.routesFor([{ callsign: "UAL460", ...LAX }]).UAL460).toBeDefined();
    expect(svc.routesFor([{ callsign: "UAL460", ...IAD }])).toEqual({});
  });
});

describe("persistencia del store de rutas", () => {
  it("serialize/parse conserva resueltas y negativos, y poda lo vencido", () => {
    const { svc } = makeService();
    const now = Date.parse("2026-12-21T20:00:00Z");
    svc.store.entries.set("UAL460", {
      callsign: "UAL460",
      route: normalizeAdsbdb(ADSBDB_UAL460),
      fetchedAt: now,
    });
    svc.store.entries.set("XXX000", { callsign: "XXX000", route: null, fetchedAt: now });
    svc.store.entries.set("VIEJO1", { callsign: "VIEJO1", route: null, fetchedAt: now - 8 * 24 * 3600_000 });
    const back = parseRouteStore(serializeRouteStore(svc.store), now);
    expect(back.entries.get("UAL460")?.route?.destination.icao).toBe("KSFO");
    expect(back.entries.get("XXX000")?.route).toBeNull();
    expect(back.entries.has("VIEJO1")).toBe(false);
  });

  it("load/save en disco ida y vuelta", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "routes-"));
    try {
      const file = path.join(dir, "routes.json");
      const store = emptyRouteStore();
      store.entries.set("JBU1839", {
        callsign: "JBU1839",
        route: normalizeAdsbdb(ADSBDB_JBU1839),
        fetchedAt: Date.now(),
      });
      await saveRouteStore(file, store);
      const back = await loadRouteStore(file);
      expect(back.entries.get("JBU1839")?.route?.origin.icao).toBe("KLGA");
      const missing = await loadRouteStore(path.join(dir, "nope.json"));
      expect(missing.entries.size).toBe(0);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
