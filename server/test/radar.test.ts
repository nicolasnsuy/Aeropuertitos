// Fase 43: radar NEXRAD (IEM). Tests hermeticos: el fetch a IEM
// se inyecta falso; ningun test sale a la red. Se cubre la cuenta
// del marco (extension + margen), la caja lat/lon y su alineacion
// con la proyeccion de la escena, la URL WMS (CRS EPSG:4326 y el
// orden lon,lat del BBOX 1.1.1), la union Regional, el alcance
// (solo EEUU) y la cache de 5 min con su comportamiento ante
// fallos (ultima buena con su hora; sin imagen, null sin martillar).
import { describe, expect, it } from "vitest";
import {
  frameBbox,
  frameRect,
  geometryExtent,
  loadRadarFrames,
  radarApplies,
  radarImageSize,
  RadarService,
  radarWmsUrl,
  rectInOtherFrame,
  unionRects,
  type RadarFrameDef,
} from "../src/lib/radar.js";
import { project, unproject } from "../src/lib/projection.js";
import { getAirport } from "../src/config/airports.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const geometryDir = path.join(repoRoot, "web", "public", "geometry");

const feat = (kind: string, pathPts: [number, number][]) => ({ kind, path: pathPts });

describe("marco de radar", () => {
  it("la extension solo cuenta los kinds con detalle y aplica el pad", () => {
    const ext = geometryExtent(
      [
        feat("runway", [[-1000, -500], [1000, 500]]),
        feat("building", [[-99999, -99999], [99999, 99999]]),
        feat("road", [[-88888, 0], [88888, 0]]),
      ],
      260
    );
    expect(ext).toEqual({ minX: -1260, maxX: 1260, minY: -760, maxY: 760 });
  });

  it("sin kinds con detalle no hay extension", () => {
    expect(geometryExtent([feat("building", [[0, 0], [10, 10]])])).toBeNull();
  });

  it("el marco suma el margen de 1500 m por lado", () => {
    expect(frameRect({ minX: 0, maxX: 2000, minY: -1000, maxY: 1000 })).toEqual({
      minX: -1500,
      maxX: 3500,
      minY: -2500,
      maxY: 2500,
    });
  });

  it("la caja lat/lon sale de las esquinas del marco por la proyeccion propia", () => {
    const cfg = getAirport("KIAD")!;
    const frame = { minX: -4000, maxX: 3000, minY: -2000, maxY: 2500 };
    const bbox = frameBbox(frame, cfg.lat, cfg.lon);
    const [swLat, swLon] = unproject(frame.minX, frame.minY, cfg.lat, cfg.lon);
    const [neLat, neLon] = unproject(frame.maxX, frame.maxY, cfg.lat, cfg.lon);
    expect(bbox).toEqual({ minLon: swLon, minLat: swLat, maxLon: neLon, maxLat: neLat });
    // Ida y vuelta: las esquinas de la caja proyectadas caen en las
    // esquinas del marco (la alineacion que usa el cliente).
    expect(project(bbox.minLat, bbox.minLon, cfg.lat, cfg.lon)).toEqual([frame.minX, frame.minY]);
    expect(project(bbox.maxLat, bbox.maxLon, cfg.lat, cfg.lon)).toEqual([frame.maxX, frame.maxY]);
  });

  it("el tamano de imagen capa el lado largo a 1024 y conserva la proporcion", () => {
    expect(radarImageSize({ minX: 0, maxX: 8000, minY: 0, maxY: 4000 })).toEqual({
      width: 1024,
      height: 512,
    });
    const small = radarImageSize({ minX: 0, maxX: 300, minY: 0, maxY: 200 });
    expect(Math.max(small.width, small.height)).toBe(1024);
  });
});

describe("URL WMS", () => {
  it("pide EPSG:4326 con el BBOX en orden lon,lat y la capa nexrad-n0q", () => {
    const url = radarWmsUrl({ minLon: -77.6, minLat: 38.85, maxLon: -77.31, maxLat: 39.05 }, 1024, 706);
    expect(url).toContain("cgi-bin/wms/nexrad/n0q.cgi");
    expect(url).toContain("SERVICE=WMS");
    expect(url).toContain("REQUEST=GetMap");
    expect(url).toContain("LAYERS=nexrad-n0q");
    expect(url).toContain("SRS=EPSG%3A4326");
    expect(url).toContain("BBOX=-77.600000%2C38.850000%2C-77.310000%2C39.050000");
    expect(url).toContain("WIDTH=1024");
    expect(url).toContain("HEIGHT=706");
    expect(url).toContain("FORMAT=image%2Fpng");
    expect(url).toContain("TRANSPARENT=TRUE");
  });
});

describe("alcance", () => {
  it("aplica a los aeropuertos de EEUU y no a SKBO/SUMU", () => {
    expect(radarApplies("KIAD")).toBe(true);
    expect(radarApplies("KDCA")).toBe(true);
    expect(radarApplies("SKBO")).toBe(false);
    expect(radarApplies("SUMU")).toBe(false);
  });
});

describe("marcos desde la geometria real", () => {
  it("carga los marcos de IAD, DCA y la union Regional; nada para SKBO/SUMU", async () => {
    const { AIRPORTS } = await import("../src/config/airports.js");
    const frames = await loadRadarFrames(geometryDir, AIRPORTS);
    expect(frames.has("KIAD")).toBe(true);
    expect(frames.has("KDCA")).toBe(true);
    expect(frames.has("REGIONAL")).toBe(true);
    expect(frames.has("SKBO")).toBe(false);
    expect(frames.has("SUMU")).toBe(false);
    const iad = frames.get("KIAD")!;
    expect(iad.bbox.minLon).toBeLessThan(-77.4565);
    expect(iad.bbox.maxLon).toBeGreaterThan(-77.4565);
    expect(iad.bbox.minLat).toBeLessThan(38.9531);
    expect(iad.bbox.maxLat).toBeGreaterThan(38.9531);
    expect(Math.max(iad.width, iad.height)).toBe(1024);
    // La Regional abarca los dos campos: su caja contiene a ambas.
    const reg = frames.get("REGIONAL")!;
    const dca = frames.get("KDCA")!;
    expect(reg.bbox.minLon).toBeLessThanOrEqual(Math.min(iad.bbox.minLon, dca.bbox.minLon));
    expect(reg.bbox.maxLon).toBeGreaterThanOrEqual(Math.max(iad.bbox.maxLon, dca.bbox.maxLon));
    expect(reg.bbox.minLat).toBeLessThanOrEqual(Math.min(iad.bbox.minLat, dca.bbox.minLat));
    expect(reg.bbox.maxLat).toBeGreaterThanOrEqual(Math.max(iad.bbox.maxLat, dca.bbox.maxLat));
  });

  it("la union de rectangulos y el cambio de marco conservan las esquinas", () => {
    const iad = getAirport("KIAD")!;
    const dca = getAirport("KDCA")!;
    const dcaFrame = { minX: -2000, maxX: 2000, minY: -1500, maxY: 1500 };
    const moved = rectInOtherFrame(dcaFrame, dca, iad);
    // DCA esta ~36 km al este y ~11 km al sur de IAD.
    expect(moved.minX).toBeGreaterThan(30_000);
    expect(moved.maxY).toBeLessThan(0);
    const union = unionRects([{ minX: -4000, maxX: 3000, minY: -2000, maxY: 2500 }, moved])!;
    expect(union.minX).toBe(-4000);
    expect(union.maxX).toBe(moved.maxX);
  });
});

describe("cache del servicio", () => {
  const def: RadarFrameDef = {
    key: "KIAD",
    bbox: { minLon: -77.6, minLat: 38.85, maxLon: -77.31, maxLat: 39.05 },
    width: 1024,
    height: 706,
  };
  const okFetch = (bytes: string) => async () => ({
    bytes: Buffer.from(bytes),
    contentType: "image/png",
  });

  it("dentro del TTL no vuelve a pedir; vencido, refresca", async () => {
    let now = 1_000_000;
    let calls = 0;
    const svc = new RadarService(
      async () => {
        calls++;
        return { bytes: Buffer.from(`img${calls}`), contentType: "image/png" };
      },
      () => now
    );
    const a = await svc.getImage(def);
    expect(a?.bytes.toString()).toBe("img1");
    now += 299_000;
    const b = await svc.getImage(def);
    expect(b).toBe(a);
    expect(calls).toBe(1);
    now += 2_000;
    const c = await svc.getImage(def);
    expect(c?.bytes.toString()).toBe("img2");
    expect(calls).toBe(2);
  });

  it("un refresco fallido sirve la ultima buena con SU hora", async () => {
    let now = 5_000_000;
    let fail = false;
    const svc = new RadarService(
      async () => {
        if (fail) throw new Error("IEM caido");
        return { bytes: Buffer.from("buena"), contentType: "image/png" };
      },
      () => now
    );
    const a = await svc.getImage(def);
    expect(a?.at).toBe(5_000_000);
    now += 400_000;
    fail = true;
    const b = await svc.getImage(def);
    expect(b?.bytes.toString()).toBe("buena");
    expect(b?.at).toBe(5_000_000);
  });

  it("sin imagen previa, el fallo da null y no se martilla dentro del TTL", async () => {
    let now = 9_000_000;
    let calls = 0;
    const svc = new RadarService(
      async () => {
        calls++;
        throw new Error("sin red");
      },
      () => now
    );
    expect(await svc.getImage(def)).toBeNull();
    now += 60_000;
    expect(await svc.getImage(def)).toBeNull();
    expect(calls).toBe(1);
    now += 300_000;
    expect(await svc.getImage(def)).toBeNull();
    expect(calls).toBe(2);
  });

  it("el fetch por defecto no se usa en los tests: la firma acepta el inyectado", async () => {
    const svc = new RadarService(okFetch("x"), () => 0);
    const img = await svc.getImage(def);
    expect(img?.contentType).toBe("image/png");
    expect(img?.bbox).toEqual(def.bbox);
  });
});
