import { afterEach, describe, expect, it, vi } from "vitest";
import { getAirport } from "../src/config/airports.js";
import { AirportPoller } from "../src/lib/pollers.js";
import {
  airportBbox,
  filterSigmets,
  hazardKind,
  normalizeAirSigmet,
  normalizeGairmet,
  normalizeIsigmet,
  normalizePirep,
  normalizeTaf,
  parseFdWinds,
  pickCurrentGairmets,
  SigmetPoller,
} from "../src/lib/weather.js";

// Fixtures con la forma real de la API de AWC (verificados en vivo
// el 2026-12-21 contra aviationweather.gov/api/data).

const TAF_KIAD = {
  icaoId: "KIAD",
  issueTime: "2026-12-21T17:32:00.000Z",
  validTimeFrom: 1797876000,
  validTimeTo: 1797984000,
  rawTAF:
    "TAF KIAD 211732Z 2118/2224 22004KT P6SM FEW060 FM211900 29010G18KT P6SM SCT050 SCT250",
  fcsts: [
    {
      timeFrom: 1797876000, timeTo: 1797879600, fcstChange: null, probability: null,
      wdir: 220, wspd: 4, wgst: null, visib: "6+", wxString: null,
      clouds: [{ cover: "FEW", base: 6000, type: null }],
    },
    {
      timeFrom: 1797879600, timeTo: 1797890400, fcstChange: "FM", probability: null,
      wdir: 290, wspd: 10, wgst: 18, visib: "6+", wxString: null,
      clouds: [
        { cover: "SCT", base: 5000, type: null },
        { cover: "SCT", base: 25000, type: null },
      ],
    },
    {
      timeFrom: 1797890400, timeTo: 1797904800, fcstChange: "TEMPO", probability: 30,
      wdir: null, wspd: null, wgst: null, visib: "", wxString: "SHRA",
      clouds: [{ cover: "SCT", base: 2000, type: "TCU" }],
    },
  ],
};

const AIRSIGMET_TURB = {
  icaoId: "KKCI",
  seriesId: "WHISKEY 26",
  validTimeFrom: 1797865740,
  validTimeTo: 1797880140,
  airSigmetType: "SIGMET",
  hazard: "TURB",
  altitudeHi1: null,
  altitudeHi2: 16000,
  altitudeLow1: null,
  altitudeLow2: null,
  rawAirSigmet: "WSUS05 KKCI 211509\nSIGMET WHISKEY 26 VALID UNTIL 211909\nOCNL SEV TURB BTN 090 AND FL180.",
  coords: [
    { lon: -104.628, lat: 45.982 },
    { lon: -100.97, lat: 37.04 },
    { lon: -108.75, lat: 33.654 },
    { lon: -104.628, lat: 45.982 },
  ],
};

const ISIGMET_VA = {
  icaoId: "MHTG",
  firName: "MHCC CENTRAL AMERICAN",
  validTimeFrom: 1797859500,
  validTimeTo: 1797881100,
  seriesId: "3",
  hazard: "VA",
  base: 0,
  top: 14000,
  geom: "AREA",
  rawSigmet: "WVHO31 MHTG 211335 CCA\nVA CLD OBS AT 1250Z SFC/FL140",
  coords: [
    { lon: -90.883, lat: 14.483 },
    { lon: -90.567, lat: 14.467 },
    { lon: -90.583, lat: 14.4 },
    { lon: -90.883, lat: 14.483 },
  ],
};

const gairmetRec = (validTime: string, hazard: string, extra: Record<string, unknown> = {}) => ({
  product: hazard === "ICE" ? "ZULU" : hazard === "IFR" || hazard === "MT_OBSC" ? "SIERRA" : "TANGO",
  hazard,
  validTime,
  forecastHour: 3,
  base: null,
  top: null,
  due_to: null,
  coords: [
    { lat: "38.5", lon: "-77.9" },
    { lat: "38.5", lon: "-76.9" },
    { lat: "39.4", lon: "-76.9" },
    { lat: "38.5", lon: "-77.9" },
  ],
  ...extra,
});

const PIREP_E75L = {
  obsTime: 1797876960,
  acType: "E75L",
  lat: 38.8962,
  lon: -77.7185,
  fltLvl: 100,
  tbBas1: 60,
  tbTop1: 110,
  tbInt1: "MOD",
  tbType1: "CHOP",
  icgInt1: "",
  icgType1: "",
  temp: null,
  wdir: null,
  wspd: null,
  rawOb: "IAD UA /OV AML267012/TM 1816/FL100/TP E75L/TB MOD CHOP 060-110",
};

describe("normalizeTaf", () => {
  it("decodifica los periodos de fcsts sin parsear el texto", () => {
    const taf = normalizeTaf(TAF_KIAD, 123);
    expect(taf).not.toBeNull();
    expect(taf!.raw).toContain("TAF KIAD");
    expect(taf!.periods).toHaveLength(3);
    const [p0, p1, p2] = taf!.periods;
    expect(p0.change).toBeNull();
    expect(p0.windDir).toBe(220);
    expect(p0.clouds).toEqual([{ cover: "FEW", baseFt: 6000, type: null }]);
    expect(p1.change).toBe("FM");
    expect(p1.gustKt).toBe(18);
    expect(p2.change).toBe("TEMPO");
    expect(p2.prob).toBe(30);
    expect(p2.wx).toBe("SHRA");
    expect(p2.windKt).toBeNull(); // TEMPO sin viento: no cambia, no se inventa
    expect(taf!.fetchedAt).toBe(123);
  });

  it("sin rawTAF o sin validez devuelve null", () => {
    expect(normalizeTaf({ ...TAF_KIAD, rawTAF: "" }, 0)).toBeNull();
    expect(normalizeTaf({ ...TAF_KIAD, validTimeFrom: null }, 0)).toBeNull();
    expect(normalizeTaf(null, 0)).toBeNull();
  });
});

describe("hazardKind", () => {
  it("mapea las familias de peligro a los kinds visuales", () => {
    expect(hazardKind("sigmet", "CONVECTIVE")).toBe("convective");
    expect(hazardKind("isigmet", "TS")).toBe("convective");
    expect(hazardKind("sigmet", "TURB")).toBe("turbulence");
    expect(hazardKind("gairmet", "TURB-HI")).toBe("turbulence");
    expect(hazardKind("gairmet", "TURB-LO")).toBe("turbulence");
    expect(hazardKind("isigmet", "MTW")).toBe("turbulence");
    expect(hazardKind("isigmet", "ICE")).toBe("icing");
    expect(hazardKind("gairmet", "FZLVL")).toBe("icing");
    expect(hazardKind("gairmet", "IFR")).toBe("ifr");
    expect(hazardKind("gairmet", "MT_OBSC")).toBe("ifr");
    expect(hazardKind("isigmet", "VA")).toBe("other");
    expect(hazardKind("gairmet", "SFC_WND")).toBe("other");
  });
});

describe("normalizeAirSigmet / normalizeIsigmet", () => {
  it("airsigmet: altitud alta sale de altitudeHi2 si Hi1 es null", () => {
    const s = normalizeAirSigmet(AIRSIGMET_TURB);
    expect(s).not.toBeNull();
    expect(s!.source).toBe("sigmet");
    expect(s!.kind).toBe("turbulence");
    expect(s!.label).toBe("WHISKEY 26");
    expect(s!.topFt).toBe(16000);
    expect(s!.baseFt).toBeNull();
    expect(s!.coords[0]).toEqual([-104.628, 45.982]);
    expect(s!.from).toBe(1797865740000);
  });

  it("isigmet: base/top en pies, kind other para ceniza", () => {
    const s = normalizeIsigmet(ISIGMET_VA);
    expect(s).not.toBeNull();
    expect(s!.source).toBe("isigmet");
    expect(s!.kind).toBe("other");
    expect(s!.baseFt).toBe(0);
    expect(s!.topFt).toBe(14000);
  });

  it("descarta registros sin poligono o sin validez", () => {
    expect(normalizeAirSigmet({ ...AIRSIGMET_TURB, coords: [{ lon: 1, lat: 2 }] })).toBeNull();
    expect(normalizeIsigmet({ ...ISIGMET_VA, validTimeTo: null })).toBeNull();
  });
});

describe("G-AIRMET", () => {
  it("base/top vienen en centenares de pies", () => {
    const s = normalizeGairmet(gairmetRec("2026-12-21T18:00:00.000Z", "TURB-HI", { base: "150", top: "200" }));
    expect(s).not.toBeNull();
    expect(s!.baseFt).toBe(15000);
    expect(s!.topFt).toBe(20000);
    expect(s!.kind).toBe("turbulence");
    expect(s!.label).toBe("TANGO");
    // coords de gairmet vienen como strings
    expect(s!.coords[0]).toEqual([-77.9, 38.5]);
  });

  it("pickCurrentGairmets elige la foto vigente (validTime mas cercano)", () => {
    const recs = [
      gairmetRec("2026-12-21T12:00:00.000Z", "IFR"),
      gairmetRec("2026-12-21T18:00:00.000Z", "TURB-HI"),
      gairmetRec("2026-12-21T18:00:00.000Z", "ICE"),
    ];
    const now = Date.parse("2026-12-21T17:10:00.000Z");
    const picked = pickCurrentGairmets(recs, now);
    expect(picked.map((s) => s.hazard).sort()).toEqual(["ICE", "TURB-HI"]);
  });
});

describe("filtro por caja de la escena", () => {
  const iad = getAirport("KIAD")!;
  const bbox = airportBbox(iad);

  it("la caja de KIAD cubre el area de Washington", () => {
    expect(bbox.minLat).toBeLessThan(38.95);
    expect(bbox.maxLat).toBeGreaterThan(38.95);
    expect(bbox.minLon).toBeLessThan(-77.45);
    expect(bbox.maxLon).toBeGreaterThan(-77.45);
  });

  it("conserva el poligono que cae dentro y descarta el lejano", () => {
    const near = normalizeGairmet(gairmetRec("2026-12-21T18:00:00.000Z", "IFR"))!;
    const far = normalizeAirSigmet(AIRSIGMET_TURB)!; // Wyoming/Utah
    expect(filterSigmets([near, far], bbox)).toEqual([near]);
  });

  it("un poligono gigante que envuelve la caja tambien cuenta", () => {
    const giant = normalizeIsigmet({
      ...ISIGMET_VA,
      coords: [
        { lon: -90, lat: 30 },
        { lon: -65, lat: 30 },
        { lon: -65, lat: 48 },
        { lon: -90, lat: 48 },
        { lon: -90, lat: 30 },
      ],
    })!;
    expect(filterSigmets([giant], bbox)).toEqual([giant]);
  });
});

describe("normalizePirep", () => {
  const at = PIREP_E75L.obsTime * 1000;

  it("normaliza un reporte fresco y convierte FL a pies", () => {
    const p = normalizePirep(PIREP_E75L, at + 30 * 60_000);
    expect(p).not.toBeNull();
    expect(p!.acType).toBe("E75L");
    expect(p!.fltLvlFt).toBe(10000);
    expect(p!.tbInt).toBe("MOD");
    expect(p!.tbType).toBe("CHOP");
    expect(p!.icgInt).toBeNull(); // "" de AWC es ausencia, no dato
  });

  it("descarta reportes de mas de 2 h y sin posicion", () => {
    expect(normalizePirep(PIREP_E75L, at + 2 * 3600_000 + 1)).toBeNull();
    expect(normalizePirep({ ...PIREP_E75L, lat: null }, at)).toBeNull();
  });
});

describe("parseFdWinds", () => {
  const FD = [
    "FBUS31 KWBC 211800",
    "DATA BASED ON 211200Z",
    "FT   3000    6000    9000   12000   18000   24000  30000  34000  39000",
    "IAD  2210    2322+05 2430+01 2536-05 2544-18 2550-29 256143 256550 256657",
    "XYZ  9900    7599-40",
  ].join("\n");

  it("decodifica la tabla clasica de la estacion pedida", () => {
    const levels = parseFdWinds(FD, "IAD");
    expect(levels).toHaveLength(9);
    expect(levels[0]).toEqual({ ft: 3000, dir: 220, kt: 10, tempC: null });
    expect(levels[1]).toEqual({ ft: 6000, dir: 230, kt: 22, tempC: 5 });
    expect(levels[3]).toEqual({ ft: 12000, dir: 250, kt: 36, tempC: -5 });
    // Sobre FL300 la temperatura negativa no trae signo.
    expect(levels[6]).toEqual({ ft: 30000, dir: 250, kt: 61, tempC: -43 });
  });

  it("9900 es liviano y variable; la forma codificada suma 100 kt", () => {
    const levels = parseFdWinds(FD, "XYZ");
    expect(levels[0]).toEqual({ ft: 3000, dir: null, kt: 0, tempC: null });
    expect(levels[1]).toEqual({ ft: 6000, dir: 250, kt: 199, tempC: -40 });
  });

  it("estacion ausente devuelve lista vacia", () => {
    expect(parseFdWinds(FD, "MIA")).toEqual([]);
  });
});

describe("SigmetPoller: aislamiento de fallos", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("si airsigmet falla, isigmet y gairmet igual alimentan el estado", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("airsigmet")) throw new Error("gateway 502");
        if (url.includes("isigmet"))
          return { ok: true, headers: { get: () => null }, json: async () => [ISIGMET_VA] };
        return { ok: true, headers: { get: () => null }, json: async () => [] };
      })
    );
    const poller = new SigmetPoller();
    await poller.fetchSigmets();
    expect(poller.state.ok).toBe(true);
    expect(poller.state.data).toHaveLength(1);
    expect(poller.state.data![0].source).toBe("isigmet");
  });

  it("si todo falla, ok=false y el dato anterior se conserva", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("sin red"); }));
    const poller = new SigmetPoller();
    await poller.fetchSigmets();
    expect(poller.state.ok).toBe(false);
    expect(poller.state.data).toEqual([]);
  });
});

describe("AirportPoller: feeds de clima AWC", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("fetchTaf guarda el TAF normalizado", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, headers: { get: () => null }, json: async () => [TAF_KIAD] }))
    );
    const p = new AirportPoller(getAirport("KIAD")!);
    await p.fetchTaf();
    expect(p.taf.ok).toBe(true);
    expect(p.taf.data?.raw).toContain("TAF KIAD");
    expect(p.taf.data?.periods).toHaveLength(3);
  });

  it("fetchPireps filtra por edad con el reloj del poll", async () => {
    const p = new AirportPoller(getAirport("KIAD")!);
    const fresh = { ...PIREP_E75L, obsTime: Math.floor(Date.now() / 1000) - 600 };
    const stale = { ...PIREP_E75L, obsTime: Math.floor(Date.now() / 1000) - 3 * 3600 };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, headers: { get: () => null }, json: async () => [fresh, stale] }))
    );
    await p.fetchPireps();
    expect(p.pireps.data).toHaveLength(1);
    expect(p.pireps.data![0].acType).toBe("E75L");
  });

  it("fetchPireps con 204 de AWC es exito con cero reportes", async () => {
    // AWC responde 204 Sin Contenido cuando no hay PIREP en el area
    // (verificado en vivo con SKBO): no es un error del feed.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 204,
        headers: { get: () => null },
        json: async () => {
          throw new Error("sin cuerpo");
        },
      }))
    );
    const p = new AirportPoller(getAirport("SKBO")!);
    await p.fetchPireps();
    expect(p.pireps.ok).toBe(true);
    expect(p.pireps.data).toEqual([]);
  });

  it("fetchWinds fuera de EEUU: sin-datos sin gastar pedidos", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, headers: { get: () => null }, json: async () => [] }));
    vi.stubGlobal("fetch", fetchMock);
    const p = new AirportPoller(getAirport("SKBO")!);
    await p.fetchWinds();
    expect(p.winds.data?.status).toBe("sin-datos");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fetchWinds con el producto discontinuado (400): no-disponible", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 400,
        headers: { get: () => null },
        text: async () => "Wind/temp tables have been discontinued",
      }))
    );
    const p = new AirportPoller(getAirport("KIAD")!);
    await p.fetchWinds();
    expect(p.winds.data?.status).toBe("no-disponible");
    expect(p.winds.ok).toBe(true); // el estado es informativo, no un error del feed
  });
});
