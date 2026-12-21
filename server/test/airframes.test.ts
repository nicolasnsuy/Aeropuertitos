import { describe, expect, it, vi } from "vitest";
import {
  AirframesService,
  DAILY_CAP,
  MAX_PER_MINUTE,
  STORE_TTL_MS,
  emptyStore,
  loadAcarsStore,
  matchFlight,
  normalizeMessage,
  parseStore,
  saveAcarsStore,
  serializeStore,
  type AcarsStore,
} from "../src/lib/airframes";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Todos los tests usan fetch mockeado y reloj falso: CERO pedidos
// reales a Airframes en la suite.

// Forma REAL de la API (verificada en vivo 2026-12-21): la lista es
// un array pelado, dbId viene como string y el callsign en flightIcao.
const LIVE = [
  { dbId: "111", flightIcao: "UAL123", flightIata: "UA123", tail: "N123UA" },
  { dbId: "222", flightIcao: "DAL456", flightIata: "DL456", tail: "N456DN" },
];

const MSGS_111 = [
  { id: 2, timestamp: "2026-12-21T15:02:00Z", label: "H1", text: "SEGUNDO", stationIdent: "K-IAD1", tail: "N123UA", flightNumber: "UA123" },
  { id: 1, timestamp: "2026-12-21T15:01:00Z", label: "Q0", text: "PRIMERO", stationIdent: "K-IAD1", tail: "N123UA", flightNumber: "UA123" },
];

function jsonRes(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (n: string) => headers[n.toLowerCase()] ?? null },
    json: async () => body,
  } as unknown as Response;
}

function makeFetch() {
  const calls: string[] = [];
  const fn = vi.fn(async (url: string) => {
    calls.push(url);
    if (url.endsWith("/flights/live")) return jsonRes({ flights: LIVE });
    if (url.endsWith("/flights/111/messages")) return jsonRes({ messages: MSGS_111 });
    if (url.endsWith("/flights/222/messages")) return jsonRes({ messages: [] });
    throw new Error(`URL inesperada: ${url}`);
  });
  return { fn: fn as unknown as typeof fetch, calls };
}

function makeService(store?: AcarsStore) {
  let t = Date.parse("2026-12-21T15:00:00Z");
  const { fn, calls } = makeFetch();
  const svc = new AirframesService({
    apiKey: "test-key",
    fetchFn: fn,
    now: () => t,
    store: store ?? emptyStore(t),
  });
  return { svc, calls, advance: (ms: number) => { t += ms; } };
}

describe("AirframesService: store cache-first (TTL 5 min)", () => {
  it("la primera busqueda va a la API (lista + mensajes) y guarda en el store", async () => {
    const { svc, calls } = makeService();
    const r = await svc.getAcars({ callsign: "UAL123", tail: "N123UA" });
    expect(r.state).toBe("ok");
    expect(r.source).toBe("airframes");
    expect(r.flightId).toBe(111);
    expect(r.messages).toHaveLength(2);
    // Ordenados del mas nuevo al mas viejo.
    expect(r.messages[0].text).toBe("SEGUNDO");
    expect(r.messages[0].station).toBe("K-IAD1");
    expect(calls).toHaveLength(2);
    expect(r.usage.today).toBe(2);
    expect(r.usage.dailyLimit).toBe(500);
  });

  it("la segunda busqueda dentro de los 5 min hace CERO pedidos y sale del store local", async () => {
    const { svc, calls, advance } = makeService();
    await svc.getAcars({ callsign: "UAL123", tail: "N123UA" });
    expect(calls).toHaveLength(2);
    advance(4 * 60_000);
    const r = await svc.getAcars({ callsign: "UAL123", tail: "N123UA" });
    expect(r.state).toBe("ok");
    expect(r.source).toBe("local");
    expect(r.messages).toHaveLength(2);
    expect(calls).toHaveLength(2); // sin pedidos nuevos
  });

  it("pasados los 5 min refresca contra la API y pisa el store", async () => {
    const { svc, calls, advance } = makeService();
    await svc.getAcars({ callsign: "UAL123" });
    advance(STORE_TTL_MS + 1000);
    const r = await svc.getAcars({ callsign: "UAL123" });
    expect(r.source).toBe("airframes");
    // Lista de vivos tambien vencida: 2 pedidos mas.
    expect(calls).toHaveLength(4);
    expect(r.storedAt).not.toBeNull();
  });

  it("la lista de vivos es cache-first: dos aviones distintos, un solo pedido de lista", async () => {
    const { svc, calls } = makeService();
    await svc.getAcars({ callsign: "UAL123" });
    await svc.getAcars({ callsign: "DAL456" });
    const listCalls = calls.filter((u) => u.endsWith("/flights/live"));
    expect(listCalls).toHaveLength(1);
    expect(calls).toHaveLength(3); // lista + 2 mensajes
  });

  it("matchea por matricula cuando el callsign no esta en la lista", async () => {
    const { svc } = makeService();
    const r = await svc.getAcars({ callsign: "XXX999", tail: "N456DN" });
    expect(r.state).toBe("ok");
    expect(r.flightId).toBe(222);
    expect(r.messages).toHaveLength(0); // vuelo resuelto, sin mensajes
  });

  it("vuelo no encontrado: se guarda el negativo y repetir no quema pedidos", async () => {
    const { svc, calls, advance } = makeService();
    const r1 = await svc.getAcars({ callsign: "NOPE1" });
    expect(r1.state).toBe("no-encontrado");
    expect(calls).toHaveLength(1); // solo la lista
    advance(60_000);
    const r2 = await svc.getAcars({ callsign: "NOPE1" });
    expect(r2.state).toBe("no-encontrado");
    expect(r2.source).toBe("local");
    expect(calls).toHaveLength(1);
    // Vencido el negativo (3 min) pero con la lista todavia fresca
    // (5 min), la re-verificacion sale del store: 0 pedidos.
    advance(150_000);
    const r3 = await svc.getAcars({ callsign: "NOPE1" });
    expect(r3.state).toBe("no-encontrado");
    expect(r3.source).toBe("local");
    expect(calls).toHaveLength(1);
    // Con negativo y lista vencidos, recien ahi vuelve a la API.
    advance(360_000);
    const r4 = await svc.getAcars({ callsign: "NOPE1" });
    expect(r4.state).toBe("no-encontrado");
    expect(r4.source).toBe("airframes");
    expect(calls).toHaveLength(2);
  });
});

describe("AirframesService: guardas de cupo", () => {
  it("sin clave: apagado y sin pedidos", async () => {
    const { fn, calls } = makeFetch();
    const svc = new AirframesService({ apiKey: null, fetchFn: fn });
    const r = await svc.getAcars({ callsign: "UAL123" });
    expect(r.configured).toBe(false);
    expect(r.state).toBe("sin-configurar");
    expect(calls).toHaveLength(0);
  });

  it("tope diario propio (400): no pide mas y lo dice en claro", async () => {
    const t = Date.parse("2026-12-21T15:00:00Z");
    const store = emptyStore(t);
    store.usageCount = DAILY_CAP;
    const { svc, calls } = makeService(store);
    const r = await svc.getAcars({ callsign: "UAL123" });
    expect(r.state).toBe("presupuesto");
    expect(r.usage.today).toBe(DAILY_CAP);
    expect(calls).toHaveLength(0);
  });

  it("Fase 37: el detail de la respuesta es un codigo estable, nunca prosa", async () => {
    const t = Date.parse("2026-12-21T15:00:00Z");
    const store = emptyStore(t);
    store.usageCount = DAILY_CAP;
    const { svc } = makeService(store);
    const r = await svc.getAcars({ callsign: "UAL123" });
    expect(r.detail).toBe("presupuesto-diario");
    // Sin callsign ni tail: codigo, no la frase en espanol de antes.
    const { svc: svc2 } = makeService(emptyStore(t));
    const r2 = await svc2.getAcars({});
    expect(r2.state).toBe("error");
    expect(r2.detail).toBe("sin-identificador");
  });

  it("throttle por minuto: el pedido 7 dentro del minuto no sale", async () => {
    const t = Date.parse("2026-12-21T15:00:00Z");
    const store = emptyStore(t);
    // Lista de vivos ya cacheada y fresca: cada avion nuevo cuesta
    // exactamente 1 pedido (sus mensajes). Los dbId 900+ no estan en
    // el mock de mensajes (el fetch falla), pero el pedido CUENTA
    // igual para el throttle, que actua antes de salir a la red.
    store.liveList = {
      flights: Array.from({ length: 12 }, (_, i) => ({ dbId: 900 + i, callsign: `FAKE${i}`, callsignAlt: null, tail: null })),
      fetchedAt: t,
    };
    const { svc, calls } = makeService(store);
    const states: string[] = [];
    for (let i = 0; i < 8; i++) {
      const r = await svc.getAcars({ callsign: `FAKE${i}` });
      states.push(r.state);
    }
    expect(calls).toHaveLength(MAX_PER_MINUTE);
    expect(states.slice(0, MAX_PER_MINUTE)).not.toContain("limitado");
    expect(states.slice(MAX_PER_MINUTE)).toEqual(["limitado", "limitado"]);
  });

  it("429: respeta Retry-After y el breaker frena los pedidos siguientes", async () => {
    let t = Date.parse("2026-12-21T15:00:00Z");
    const calls: string[] = [];
    const fn = vi.fn(async (url: string) => {
      calls.push(url);
      return jsonRes({ error: "rate" }, 429, { "retry-after": "120" });
    });
    const svc = new AirframesService({ apiKey: "k", fetchFn: fn as unknown as typeof fetch, now: () => t, store: emptyStore(t) });
    const r1 = await svc.getAcars({ callsign: "UAL123" });
    expect(r1.state).toBe("limitado");
    expect(r1.retryAfterSec).toBe(120);
    expect(calls).toHaveLength(1);
    // Breaker abierto: otra busqueda no sale a la red.
    const r2 = await svc.getAcars({ callsign: "DAL456" });
    expect(r2.state).toBe("limitado");
    expect(calls).toHaveLength(1);
    // Pasado el Retry-After vuelve a intentar (y vuelve a dar 429).
    t += 121_000;
    const r3 = await svc.getAcars({ callsign: "DAL456" });
    expect(r3.state).toBe("limitado");
    expect(calls).toHaveLength(2);
  });

  it("usage() reinicia al cambiar el dia UTC", () => {
    let t = Date.parse("2026-12-21T23:59:00Z");
    const store = emptyStore(t);
    store.usageCount = 399;
    const { fn } = makeFetch();
    const svc = new AirframesService({ apiKey: "k", fetchFn: fn, now: () => t, store });
    expect(svc.usage().today).toBe(399);
    t = Date.parse("2026-12-22T00:01:00Z");
    expect(svc.usage().today).toBe(0);
  });
});

describe("normalizacion", () => {
  it("normalizeLiveList acepta la forma real de /v1/flights/live", async () => {
    const { normalizeLiveList } = await import("../src/lib/airframes");
    const out = normalizeLiveList(LIVE);
    expect(out[0]).toEqual({ dbId: 111, callsign: "UAL123", callsignAlt: "UA123", tail: "N123UA" });
    // Tambien matchea por la forma IATA.
    expect(matchFlight(out, "UA123", null)?.dbId).toBe(111);
  });


  it("matchFlight: callsign con ceros y matricula con guiones", () => {
    const flights = [{ dbId: 1, callsign: "UAL123", callsignAlt: null, tail: "N-123UA" }];
    expect(matchFlight(flights, "UAL0123", null)?.dbId).toBe(1);
    expect(matchFlight(flights, null, "N123UA")?.dbId).toBe(1);
    expect(matchFlight(flights, "OTRO", null)).toBeNull();
  });

  it("normalizeMessage acepta las variantes de campos conocidas", () => {
    const m = normalizeMessage({
      id: 7, time: 1766336520, label: ["H1"], text: "HOLA",
      decoded: { text: "DECODIFICADO" }, station: { ident: "K-IAD2" },
      tail: "N1", flight: "UA1",
    });
    expect(m.id).toBe(7);
    expect(m.timestamp).toBe(new Date(1766336520 * 1000).toISOString());
    expect(m.label).toBe("H1");
    expect(m.decodedText).toBe("DECODIFICADO");
    expect(m.station).toBe("K-IAD2");
    expect(m.flightNumber).toBe("UA1");
  });

  it("Fase 34: normalizeMessage conserva los campos crudos del payload real", () => {
    // Payload real (N720AB, 2026-12-21): un _d de VDL2 y un handoff
    // sin etiqueta con posicion en details.
    const uld = normalizeMessage({
      id: 8561661886, source: "dumpvdl2", sourceType: "vdl", linkDirection: "uplink",
      fromHex: "11142A", toHex: "A9A38E", timestamp: "2026-12-21T17:07:00.264Z",
      tail: "N720AB", flightNumber: null, frequency: 136.65, level: -48, error: 0,
      mode: "2", label: "_d", blockId: "X", messageNumber: null, ack: "7",
      text: "",
      details: {
        v: 1, kind: "ACARS", summary: "ACARS",
        fields: [
          { label: "From", value: "Ground station 11142A" },
          { label: "Noise level", value: "-55.2 dBFS" },
        ],
      },
      departingAirport: null, destinationAirport: null,
      latitude: null, longitude: null, altitude: null,
    });
    expect(uld.mode).toBe("2");
    expect(uld.blockId).toBe("X");
    expect(uld.ack).toBe("7");
    expect(uld.linkDirection).toBe("uplink");
    expect(uld.sourceType).toBe("vdl");
    expect(uld.frequency).toBe(136.65);
    expect(uld.level).toBe(-48);
    expect(uld.error).toBe(0);
    expect(uld.fromHex).toBe("11142A");
    expect(uld.toHex).toBe("A9A38E");
    expect(uld.details?.kind).toBe("ACARS");
    expect(uld.details?.fields).toHaveLength(2);
    expect(uld.details?.position).toBeNull();

    const handoff = normalizeMessage({
      id: 8561377070, sourceType: "vdl", linkDirection: "downlink",
      fromHex: "A9A38E", toHex: "11142A", timestamp: "2026-12-21T16:46:29.875Z",
      tail: null, frequency: 136.65, label: null, text: null,
      latitude: 37.799999, longitude: -77.800003, altitude: 19000,
      destinationAirport: "KIAD",
      details: {
        v: 1, kind: "Handoff Initiation",
        summary: "Handoff Initiation · 37.8000, -77.8000 · 19000 ft · to KIAD",
        fields: [{ label: "Destination airport", value: "KIAD" }],
        position: { alt: 19000, lat: 37.799999, lon: -77.800003 },
      },
    });
    expect(handoff.latitude).toBe(37.799999);
    expect(handoff.altitude).toBe(19000);
    expect(handoff.destinationAirport).toBe("KIAD");
    expect(handoff.details?.position).toEqual({ lat: 37.799999, lon: -77.800003, alt: 19000 });
    expect(handoff.details?.summary).toContain("19000 ft");
  });

  it("Fase 34: los campos crudos sobreviven al store (serialize/parse)", () => {
    const t = Date.parse("2026-12-21T15:00:00Z");
    const store = emptyStore(t);
    const m = normalizeMessage({
      id: 9, timestamp: "2026-12-21T15:00:00Z", label: "H1", text: "F;1065;0;15:11:59;3",
      mode: "2", blockId: "4", messageNumber: "C02E", ack: "!", frequency: 136.65,
      linkDirection: "downlink", sourceType: "vdl", fromHex: "A9A38E", toHex: "11142A",
    });
    store.entries.set("tail:N720AB", {
      key: "tail:N720AB", flightId: 5, callsign: "TWY828", tail: "N720AB",
      found: true, messages: [m], fetchedAt: t,
    });
    const back = parseStore(JSON.parse(JSON.stringify(serializeStore(store))), t);
    const bm = back.entries.get("tail:N720AB")?.messages[0];
    expect(bm?.blockId).toBe("4");
    expect(bm?.messageNumber).toBe("C02E");
    expect(bm?.frequency).toBe(136.65);
  });
});

describe("persistencia del store", () => {
  it("serialize/parse conserva entradas, lista y contador del dia", () => {
    const t = Date.parse("2026-12-21T15:00:00Z");
    const store = emptyStore(t);
    store.usageCount = 17;
    store.liveList = { flights: [{ dbId: 1, callsign: "UAL1", callsignAlt: null, tail: null }], fetchedAt: t };
    store.entries.set("cs:UAL1", {
      key: "cs:UAL1", flightId: 1, callsign: "UAL1", tail: null,
      found: true, messages: [], fetchedAt: t,
    });
    const back = parseStore(JSON.parse(JSON.stringify(serializeStore(store))), t);
    expect(back.usageCount).toBe(17);
    expect(back.liveList?.flights[0].dbId).toBe(1);
    expect(back.entries.get("cs:UAL1")?.flightId).toBe(1);
    // Al dia siguiente el contador guardado no cuenta.
    const nextDay = parseStore(JSON.parse(JSON.stringify(serializeStore(store))), t + 24 * 3600_000);
    expect(nextDay.usageCount).toBe(0);
  });

  it("load/save en disco con el patron atomico; archivo ausente = store vacio", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "acars-"));
    try {
      const file = path.join(dir, "acars.json");
      const empty = await loadAcarsStore(file);
      expect(empty.entries.size).toBe(0);
      const t = Date.now();
      const store = emptyStore(t);
      store.usageCount = 3;
      await saveAcarsStore(file, store);
      const back = await loadAcarsStore(file);
      expect(back.usageCount).toBe(3);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
