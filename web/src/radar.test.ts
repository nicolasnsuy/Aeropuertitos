// Fase 43: radar NEXRAD. Alineacion del plano (las esquinas de
// la caja lat/lon que devuelve el proxy, proyectadas con la
// proyeccion de la escena, son las esquinas del rectangulo donde
// va la imagen), parseo del header X-Radar-Bbox, alcance (solo
// EEUU + Regional) y persistencia del toggle (apagado por
// defecto, al reves que SIGMET/PIREP).
import { describe, expect, it } from "vitest";
import {
  parseRadarBbox,
  radarAppliesToAirport,
  radarAppliesToScene,
  radarRect,
  RADAR_OPACITY,
} from "./radar";
import { projectLatLon } from "./view";
import { loadRadarLayer, saveRadarLayer, WX_RADAR_KEY } from "./wxPrefs";
import type { StorageLike } from "./quality";

const IAD = { lat: 38.9531, lon: -77.4565 };
const BBOX = { minLon: -77.6, minLat: 38.85, maxLon: -77.31, maxLat: 39.05 };

describe("radarRect (alineacion)", () => {
  it("las esquinas del rectangulo son la proyeccion de las esquinas de la caja", () => {
    const r = radarRect(BBOX, IAD.lat, IAD.lon);
    const [swX, swY] = projectLatLon(BBOX.minLat, BBOX.minLon, IAD.lat, IAD.lon);
    const [neX, neY] = projectLatLon(BBOX.maxLat, BBOX.maxLon, IAD.lat, IAD.lon);
    expect(Math.abs(r.minX - swX)).toBeLessThan(0.5);
    expect(Math.abs(r.minY - swY)).toBeLessThan(0.5);
    expect(Math.abs(r.maxX - neX)).toBeLessThan(0.5);
    expect(Math.abs(r.maxY - neY)).toBeLessThan(0.5);
  });

  it("el centro del rectangulo es la proyeccion del centro de la caja y el tamano es el esperado", () => {
    const r = radarRect(BBOX, IAD.lat, IAD.lon);
    const [cx, cy] = projectLatLon(
      (BBOX.minLat + BBOX.maxLat) / 2,
      (BBOX.minLon + BBOX.maxLon) / 2,
      IAD.lat,
      IAD.lon
    );
    expect(Math.abs((r.minX + r.maxX) / 2 - cx)).toBeLessThan(0.5);
    expect(Math.abs((r.minY + r.maxY) / 2 - cy)).toBeLessThan(0.5);
    // 0,29 grados de longitud a 38,95 N son ~25,1 km; 0,20 de latitud ~22,2 km.
    expect(r.maxX - r.minX).toBeGreaterThan(24_000);
    expect(r.maxX - r.minX).toBeLessThan(26_000);
    expect(r.maxY - r.minY).toBeGreaterThan(21_500);
    expect(r.maxY - r.minY).toBeLessThan(23_000);
  });

  it("en el hemisferio sur (SUMU) el rectangulo conserva el orden", () => {
    const r = radarRect(
      { minLon: -56.2, minLat: -34.95, maxLon: -55.9, maxLat: -34.73 },
      -34.8384,
      -56.0308
    );
    expect(r.maxX).toBeGreaterThan(r.minX);
    expect(r.maxY).toBeGreaterThan(r.minY);
  });
});

describe("parseRadarBbox", () => {
  it("acepta la forma del header y rechaza lo demas", () => {
    expect(parseRadarBbox("-77.6,38.85,-77.31,39.05")).toEqual(BBOX);
    expect(parseRadarBbox(null)).toBeNull();
    expect(parseRadarBbox("")).toBeNull();
    expect(parseRadarBbox("-77.6,38.85")).toBeNull();
    expect(parseRadarBbox("a,b,c,d")).toBeNull();
    expect(parseRadarBbox("-77.31,39.05,-77.6,38.85")).toBeNull(); // invertida
  });
});

describe("alcance", () => {
  it("aplica a EEUU y a la Regional; no a SKBO/SUMU", () => {
    expect(radarAppliesToAirport("KIAD")).toBe(true);
    expect(radarAppliesToAirport("KDCA")).toBe(true);
    expect(radarAppliesToAirport("SKBO")).toBe(false);
    expect(radarAppliesToAirport("SUMU")).toBe(false);
    expect(radarAppliesToScene("REGIONAL")).toBe(true);
    expect(radarAppliesToScene("KIAD")).toBe(true);
    expect(radarAppliesToScene("SKBO")).toBe(false);
    expect(RADAR_OPACITY).toBeGreaterThan(0);
    expect(RADAR_OPACITY).toBeLessThan(1);
  });
});

describe("persistencia del toggle de radar", () => {
  function fakeStorage(): StorageLike & { map: Map<string, string> } {
    const map = new Map<string, string>();
    return {
      map,
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, v),
      removeItem: (k) => void map.delete(k),
    };
  }

  it("sin preferencia guardada arranca apagado", () => {
    expect(loadRadarLayer(fakeStorage())).toBe(false);
  });

  it("guardar y recargar conserva el estado, con la clave de la fase", () => {
    const st = fakeStorage();
    saveRadarLayer(true, st);
    expect(st.map.get(WX_RADAR_KEY)).toBe("1");
    expect(loadRadarLayer(st)).toBe(true);
    saveRadarLayer(false, st);
    expect(loadRadarLayer(st)).toBe(false);
  });

  it("storage roto no rompe: queda apagado y guardar no lanza", () => {
    const broken: StorageLike = {
      getItem: () => {
        throw new Error("bloqueado");
      },
      setItem: () => {
        throw new Error("bloqueado");
      },
      removeItem: () => {},
    };
    expect(loadRadarLayer(broken)).toBe(false);
    expect(() => saveRadarLayer(true, broken)).not.toThrow();
  });
});
