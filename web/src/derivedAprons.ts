// Plataformas que OSM todavia no trae (Fase 28). El Concourse E de Dulles
// esta mapeado como edificio pero sin su plataforma, asi que salia sobre el
// pasto. A una sala de embarque sin plataforma alrededor se le agrega una
// derivada: su caja orientada, ensanchada a los dos lados largos.
import { frameOf, inside } from "./heroes/kit";
import type { GeoFeature } from "./types";

type Pt = [number, number];

export const DERIVED_APRON_SIDE_M = 75;
export const DERIVED_APRON_END_M = 20;
const PROBE_M = 35;

const isGateBuilding = (f: GeoFeature) =>
  f.kind === "terminal" && f.polygon && f.path.length >= 4 && /concourse|gates/i.test(f.name ?? "");

export function deriveMissingAprons(features: GeoFeature[]): GeoFeature[] {
  const aprons = features.filter((f) => f.kind === "apron" && f.polygon);
  const onApron = (p: Pt) => aprons.some((a) => inside(p[0], p[1], a.path));
  const out: GeoFeature[] = [];
  for (const f of features) {
    if (!isGateBuilding(f)) continue;
    const { f: fr, len, wid } = frameOf(f.path);
    // Se mira a los dos lados largos, en tres puntos: si ninguno cae en
    // plataforma, la sala no tiene la suya.
    const probes: Pt[] = [];
    for (const k of [0.25, 0.5, 0.75]) probes.push(fr.at(len * k, -PROBE_M), fr.at(len * k, wid + PROBE_M));
    if (probes.some(onApron)) continue;
    const s0 = -DERIVED_APRON_END_M, s1 = len + DERIVED_APRON_END_M;
    const t0 = -DERIVED_APRON_SIDE_M, t1 = wid + DERIVED_APRON_SIDE_M;
    const path: Pt[] = [fr.at(s0, t0), fr.at(s1, t0), fr.at(s1, t1), fr.at(s0, t1), fr.at(s0, t0)];
    out.push({ kind: "apron", ref: null, name: `${f.name} (plataforma derivada)`, width: null, path, polygon: true });
  }
  return out.length ? [...features, ...out] : features;
}
