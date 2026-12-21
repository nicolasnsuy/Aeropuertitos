import { afterEach, describe, expect, it, vi } from "vitest";
import {
  eventsForAirport,
  nasApplies,
  NasPoller,
  parseNasStatus,
} from "../src/lib/nas.js";

// Fixtures con la forma real del feed de la FAA (verificado en vivo
// el 2026-12-21 contra nasstatus.faa.gov/api/airport-status-information:
// las entradas de PHX y LAX son las del documento bajado ese dia; las
// de parada en tierra y GDP siguen la forma del DTD clasico de
// fly.faa.gov, la misma que el documento referencia en Dtd_File).
const FEED = `<AIRPORT_STATUS_INFORMATION><Update_Time>Mon Dec 21 21:28:00 2026 GMT</Update_Time><Dtd_File>http://www.fly.faa.gov/AirportStatus.dtd</Dtd_File><Delay_type><Name>Ground Stop Programs</Name><Ground_Stop_List><Ground_Stop><ARPT>IAD</ARPT><Reason>TM Initiatives:AFP:VOL</Reason><End_Time>10:45 pm EST</End_Time></Ground_Stop><Ground_Stop><ARPT>SEA</ARPT><Reason>snow or ice</Reason><End_Time>10:00 pm PST</End_Time></Ground_Stop></Ground_Stop_List></Delay_type><Delay_type><Name>Ground Delay Programs</Name><Ground_Delay_List><Ground_Delay><ARPT>DCA</ARPT><Reason>TM Initiatives:Compacted Demand</Reason><Avg>45 minutes</Avg><Max>1 hour and 30 minutes</Max></Ground_Delay></Ground_Delay_List></Delay_type><Delay_type><Name>Airport Closures</Name><Airport_Closure_List><Airport><ARPT>LAX</ARPT><Reason>!LAX 05/277 LAX AD AP CLSD TO NON SKED TRANSIENT GA ACFT</Reason><Start>May 27 at 18:26 UTC.</Start><Reopen>May 28 at 16:00 UTC.</Reopen></Airport></Airport_Closure_List></Delay_type><Delay_type><Name>General Arrival/Departure Delay Info</Name><Arrival_Departure_Delay_List><Delay><ARPT>PHX</ARPT><Reason>TM Initiatives:ESP:VOL</Reason><Arrival_Departure Type="Departure"><Min>46 minutes</Min><Max>1 hour</Max><Trend>Increasing</Trend></Arrival_Departure></Delay><Delay><ARPT>DCA</ARPT><Reason>Weather</Reason><Arrival_Departure Type="Arrival"><Min>16 minutes</Min><Max>30 minutes</Max><Trend>Decreasing</Trend></Arrival_Departure></Delay></Arrival_Departure_Delay_List></Delay_type></AIRPORT_STATUS_INFORMATION>`;

describe("parseNasStatus", () => {
  it("extrae los eventos de cada tipo con sus campos publicados", () => {
    const st = parseNasStatus(FEED);
    expect(st.updateTime).toBe("Mon Dec 21 21:28:00 2026 GMT");
    expect(st.events).toHaveLength(6);

    const gs = st.events.find((e) => e.kind === "ground-stop" && e.airport === "IAD")!;
    expect(gs.reason).toBe("TM Initiatives:AFP:VOL");
    expect(gs.end).toBe("10:45 pm EST");
    expect(gs.raw).toContain("IAD");

    const gdp = st.events.find((e) => e.kind === "ground-delay")!;
    expect(gdp.airport).toBe("DCA");
    expect(gdp.avg).toBe("45 minutes");
    expect(gdp.max).toBe("1 hour and 30 minutes");

    const closure = st.events.find((e) => e.kind === "closure")!;
    expect(closure.airport).toBe("LAX");
    expect(closure.start).toBe("May 27 at 18:26 UTC.");
    expect(closure.end).toBe("May 28 at 16:00 UTC.");

    const dep = st.events.find((e) => e.kind === "departure-delay")!;
    expect(dep.airport).toBe("PHX");
    expect(dep.min).toBe("46 minutes");
    expect(dep.max).toBe("1 hour");
    expect(dep.trend).toBe("Increasing");

    const arr = st.events.find((e) => e.kind === "arrival-delay")!;
    expect(arr.airport).toBe("DCA");
    expect(arr.trend).toBe("Decreasing");
  });

  it("filtra por aeropuerto: los eventos ajenos no se sirven", () => {
    const st = parseNasStatus(FEED);
    expect(eventsForAirport(st, "IAD").map((e) => e.kind)).toEqual(["ground-stop"]);
    expect(eventsForAirport(st, "DCA").map((e) => e.kind)).toEqual([
      "ground-delay",
      "arrival-delay",
    ]);
    expect(eventsForAirport(st, "BOG")).toEqual([]);
    expect(eventsForAirport(null, "IAD")).toEqual([]);
  });

  it("documento sin eventos: lista vacia, sin error (estado calmo)", () => {
    const st = parseNasStatus(
      `<AIRPORT_STATUS_INFORMATION><Update_Time>Mon Dec 21 22:00:00 2026 GMT</Update_Time></AIRPORT_STATUS_INFORMATION>`
    );
    expect(st.updateTime).toBe("Mon Dec 21 22:00:00 2026 GMT");
    expect(st.events).toEqual([]);
  });

  it("XML malformado se tolera: no lanza y rescata lo rescatable", () => {
    expect(parseNasStatus("")).toEqual({ updateTime: null, events: [] });
    expect(parseNasStatus("esto no es xml")).toEqual({ updateTime: null, events: [] });
    expect(parseNasStatus("<AIRPORT_STATUS_INFORMATION><Delay_type>")).toEqual({
      updateTime: null,
      events: [],
    });
    // Un evento sin ARPT se salta; el siguiente, sano, entra.
    const roto =
      `<Delay_type><Name>Ground Stop Programs</Name><Ground_Stop_List>` +
      `<Ground_Stop><Reason>sin aeropuerto</Reason><End_Time>1:00 pm EST</End_Time></Ground_Stop>` +
      `<Ground_Stop><ARPT>IAD</ARPT><Reason>volumen &amp; demanda</Reason><End_Time>2:00 pm EST</End_Time></Ground_Stop>` +
      `</Ground_Stop_List></Delay_type>`;
    const st = parseNasStatus(roto);
    expect(st.events).toHaveLength(1);
    expect(st.events[0].airport).toBe("IAD");
    expect(st.events[0].reason).toBe("volumen & demanda");
  });

  it("las listas que el panel no muestra (CTOP/AFP) se ignoran sin romper", () => {
    const ctop =
      `<Delay_type><Name>CTOP Programs</Name><CTOP_List><CTOP><ARPT>IAD</ARPT></CTOP></CTOP_List></Delay_type>`;
    expect(parseNasStatus(ctop).events).toEqual([]);
  });
});

describe("nasApplies", () => {
  it("aplica a EEUU (K) y no a SKBO/SUMU", () => {
    expect(nasApplies("KIAD")).toBe(true);
    expect(nasApplies("KDCA")).toBe(true);
    expect(nasApplies("SKBO")).toBe(false);
    expect(nasApplies("SUMU")).toBe(false);
  });
});

describe("NasPoller: aislamiento de fallos", () => {
  afterEach(() => vi.unstubAllGlobals());

  const okResponse = (body: string) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => body,
  });

  it("un fallo de red marca ok=false y no inventa eventos", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("sin red"); }));
    const poller = new NasPoller();
    await poller.fetchNas();
    expect(poller.state.ok).toBe(false);
    expect(poller.state.data).toBeNull();
  });

  it("un 200 sin el documento esperado cuenta como fallo, no como calma", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => okResponse("<html><body>portal</body></html>")));
    const poller = new NasPoller();
    await poller.fetchNas();
    expect(poller.state.ok).toBe(false);
    expect(poller.state.data).toBeNull();
  });

  it("tras un exito, un fallo conserva el ultimo dato bueno", async () => {
    let fail = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        if (fail) throw new Error("sin red");
        return okResponse(FEED);
      })
    );
    const poller = new NasPoller();
    await poller.fetchNas();
    expect(poller.state.ok).toBe(true);
    expect(poller.state.data?.events).toHaveLength(6);
    fail = true;
    await poller.fetchNas();
    expect(poller.state.ok).toBe(false);
    expect(poller.state.data?.events).toHaveLength(6);
  });
});
