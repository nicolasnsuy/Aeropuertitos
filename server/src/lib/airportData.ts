// Carga (una vez, con cache) los archivos estaticos por aeropuerto que viven en
// web/public/geometry: geometria OSM, grafo de taxiways y datos NASR.
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { TaxiGraph, largestComponent } from "./taxigraph.js";

export interface GeoFeature {
  kind: string;
  ref: string | null;
  name: string | null;
  width: number | null;
  path: [number, number][];
  polygon: boolean;
}

export interface PavementSeg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface RunwaySeg extends PavementSeg {
  width: number | null;
}

export interface AirportStaticData {
  stands: { ref: string | null; x: number; y: number; path: [number, number][] }[];
  runways: { ref: string; start: [number, number]; end: [number, number] }[];
  // Fase 36: centerlines de calles de rodaje y de pistas, para el
  // veto de pavimento de la ocupacion (stands.ts): un avion detenido
  // SOBRE una calle o una pista no esta estacionado en un stand.
  taxiSegs: PavementSeg[];
  runwaySegs: RunwaySeg[];
  apronCentroid: [number, number] | null;
  taxiGraph: TaxiGraph | null;
  taxiComponent: Set<number> | null;
}

const cache = new Map<string, AirportStaticData>();

// Punto representativo de un stand: el punto medio de su linea de guia.
function standPoint(pathPts: [number, number][]): [number, number] {
  const p = pathPts[Math.floor(pathPts.length / 2)];
  return [p[0], p[1]];
}

export async function loadAirportStatic(geometryDir: string, icao: string): Promise<AirportStaticData> {
  const key = icao.toUpperCase();
  const hit = cache.get(key);
  if (hit) return hit;

  const data: AirportStaticData = {
    stands: [],
    runways: [],
    taxiSegs: [],
    runwaySegs: [],
    apronCentroid: null,
    taxiGraph: null,
    taxiComponent: null,
  };

  const geoFile = path.join(geometryDir, `${key}.json`);
  if (existsSync(geoFile)) {
    const geo = JSON.parse(await readFile(geoFile, "utf8")) as { features: GeoFeature[] };
    let ax = 0, ay = 0, an = 0;
    for (const f of geo.features) {
      if (f.kind === "parking_position" && f.path.length) {
        const [x, y] = standPoint(f.path);
        data.stands.push({ ref: f.ref, x, y, path: f.path });
      } else if (f.kind === "runway" && f.path.length >= 2) {
        data.runways.push({
          ref: f.ref ?? "",
          start: f.path[0],
          end: f.path[f.path.length - 1],
        });
        if (!f.polygon) {
          for (let i = 1; i < f.path.length; i++) {
            data.runwaySegs.push({
              x1: f.path[i - 1][0], y1: f.path[i - 1][1],
              x2: f.path[i][0], y2: f.path[i][1],
              width: f.width,
            });
          }
        }
      } else if (f.kind === "taxiway" && !f.polygon && f.path.length >= 2) {
        for (let i = 1; i < f.path.length; i++) {
          data.taxiSegs.push({
            x1: f.path[i - 1][0], y1: f.path[i - 1][1],
            x2: f.path[i][0], y2: f.path[i][1],
          });
        }
      } else if ((f.kind === "apron" || f.kind === "terminal") && f.path.length) {
        for (const [x, y] of f.path) { ax += x; ay += y; an++; }
      }
    }
    if (an) data.apronCentroid = [Math.round((ax / an) * 10) / 10, Math.round((ay / an) * 10) / 10];
  }

  const taxiFile = path.join(geometryDir, `${key}-taxi.json`);
  if (existsSync(taxiFile)) {
    data.taxiGraph = JSON.parse(await readFile(taxiFile, "utf8")) as TaxiGraph;
    data.taxiComponent = largestComponent(data.taxiGraph);
  }

  cache.set(key, data);
  return data;
}

// Umbral (extremo) de una pista segun su designador, ej. "30" o "1R".
// El ref OSM es "01R/19L": el primer extremo es path[0] y el segundo el ultimo.
export function runwayThreshold(
  data: AirportStaticData,
  designator: string
): [number, number] | null {
  const want = designator.toUpperCase().replace(/^0/, "");
  for (const r of data.runways) {
    const parts = r.ref.split("/").map((p) => p.trim().toUpperCase());
    if (parts.length !== 2) continue;
    if (parts[0].replace(/^0/, "") === want) return r.start;
    if (parts[1].replace(/^0/, "") === want) return r.end;
  }
  return null;
}
