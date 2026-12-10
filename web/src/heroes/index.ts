// Que huella lleva modelo propio y con que reglas (Fase 21).
import type { GroundExtent } from "../gl/groundTexture";
import type { GeoFeature } from "../types";
import { ccw, Frame, HeroKit, inside, signedArea, type P2 } from "./kit";
import {
  archTerminal, concourse, curvedTerminal, elevatedRoad, houses, isHouse, roadViaduct, garage, hangar, mainTerminal, metroStation, railViaduct, simpleTower, terminalDomes, towerFromParts,
} from "./models";

const CONCOURSE_H = 13;
const HANGAR_MIN_M2 = 1500;

export type HeroKind = "main" | "domes" | "curved" | "arch" | "concourse" | "garage" | "hangar" | "tower";

export function heroKind(f: GeoFeature): HeroKind | null {
  if (!f.polygon || f.path.length < 4) return null;
  const name = f.name ?? "";
  if (f.kind === "terminal" && /Dulles.*Main Terminal/i.test(name)) return "main";
  if (f.kind === "terminal" && name === "Terminal 2") return "domes";
  if (f.kind === "terminal" && name === "Terminal 1") return "curved";
  if (f.kind === "terminal" && /^Carrasco Terminal de Pasajeros$/i.test(name)) return "arch";
  // Las de carga son galpones: caja comun, no salas vidriadas (Fase 28).
  if (/carga|cargo/i.test(name)) return null;
  if (f.kind === "terminal" && /concourse|gates|arrivals|terminal/i.test(name)) return "concourse";
  if (/^(garage|parking) \w+$/i.test(name) && f.kind === "building") return "garage";
  if (/(ramp|control) tower|torre de control/i.test(name)) return "tower";
  if (f.kind === "hangar" && Math.abs(signedArea(f.path)) >= HANGAR_MIN_M2) return "hangar";
  return null;
}

const mid = (path: P2[]): P2 => {
  const r = ccw(path);
  return [r.reduce((s, p) => s + p[0], 0) / r.length, r.reduce((s, p) => s + p[1], 0) / r.length];
};

// Estacion elevada: los andenes pegados a un tramo elevado. Dos andenes
// vecinos (National) son una sola estacion, con su eje en el medio.
export function stationOf(features: GeoFeature[]): { a: P2; b: P2; offs: number[] } | null {
  const rails = features.filter((f) => f.kind === "rail" && f.bridge);
  const near = ([x, y]: P2) => rails.some((r) => r.path.some((p, i) => {
    const q = r.path[i + 1];
    if (!q) return false;
    const dx = q[0] - p[0], dy = q[1] - p[1];
    const t = Math.max(0, Math.min(1, ((x - p[0]) * dx + (y - p[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(x - p[0] - t * dx, y - p[1] - t * dy) < 12;
  }));
  const ends = features.filter((f) => f.kind === "platform")
    .map((f) => [f.path[0], f.path[f.path.length - 1]] as [P2, P2])
    .filter(([a, b]) => near(a) && near(b));
  if (!ends.length) return null;
  const [a0] = ends[0];
  const group = ends.filter(([a]) => Math.hypot(a[0] - a0[0], a[1] - a0[1]) < 30);
  const avg = (i: 0 | 1): P2 =>
    [group.reduce((s, g) => s + g[i][0], 0) / group.length, group.reduce((s, g) => s + g[i][1], 0) / group.length];
  return { a: avg(0), b: avg(1), offs: group.length > 1 ? [-5, 5] : [0] };
}

// Arma los modelos de una placa. `replaced` son las huellas que ya no se
// extruyen como cajas. Si se pasa `clip`, las casas fuera del perimetro
// del aeropuerto se omiten (y se marcan en `replaced` para no extruirlas).
export function buildHeroes(
  features: GeoFeature[],
  clip?: GroundExtent | null
): { kit: HeroKit; replaced: Set<GeoFeature> } {
  const kit = new HeroKit();
  const replaced = new Set<GeoFeature>();
  const parts = features.filter((f) => f.kind === "part" && f.polygon);
  const aprons = features.filter((f) => f.kind === "apron" && f.polygon).map((f) => mid(f.path));
  const nearestApron = (p: P2): P2 | null => aprons.reduce<P2 | null>((b, q) =>
    !b || Math.hypot(q[0] - p[0], q[1] - p[1]) < Math.hypot(b[0] - p[0], b[1] - p[1]) ? q : b, null);

  for (const f of features) {
    const kind = heroKind(f);
    if (!kind) continue;
    // Un modelo que falla deja su caja de siempre.
    const before = [kit.solid.length, kit.glass.length];
    try {
      const h = f.height ?? 8;
      if (kind === "main") mainTerminal(kit, f.path);
      else if (kind === "domes") concourse(kit, f.path, Math.max(CONCOURSE_H, Math.min(16, h)), false);
      else if (kind === "curved") curvedTerminal(kit, f.path, Math.max(CONCOURSE_H, Math.min(16, h)));
      else if (kind === "arch") archTerminal(kit, f.path);
      else if (kind === "concourse") concourse(kit, f.path, Math.max(CONCOURSE_H, Math.min(16, h)));
      else if (kind === "garage") garage(kit, f.path, Math.max(9.6, h));
      else if (kind === "hangar") hangar(kit, f.path, Math.max(11, Math.min(24, h)), nearestApron(mid(f.path)));
      else {
        const own = parts.filter((p) => inside(...mid(p.path), f.path));
        if (own.length) towerFromParts(kit, own);
        else simpleTower(kit, f.path, h);
      }
      replaced.add(f);
    } catch {
      kit.solid.length = before[0];
      kit.glass.length = before[1];
    }
  }

  // Casas de barrio (Fase 30): todas juntas, una malla. Cuando hay recorte
  // de aeropuerto (`clip`), solo se arman las que quedan dentro del borde
  // interior de nubes y las lejanas se descartan por completo.
  const allHomes = features.filter(isHouse);
  const homes = clip
    ? allHomes.filter((f) => {
        const p = f.path[0];
        if (!p) return false;
        const inset = 40;
        return (
          p[0] >= clip.minX + inset &&
          p[0] <= clip.maxX - inset &&
          p[1] >= clip.minY + inset &&
          p[1] <= clip.maxY - inset
        );
      })
    : allHomes;
  if (allHomes.length) {
    const before = kit.solid.length;
    try {
      if (homes.length) houses(kit, homes);
      for (const f of allHomes) replaced.add(f);
    } catch {
      kit.solid.length = before;
    }
  }

  const domed = features.filter((f) => heroKind(f) === "domes");
  if (domed.length) terminalDomes(kit, domed.map((f) => f.path), Math.max(CONCOURSE_H, Math.min(16, domed[0].height ?? 8)));

  const elevated = features.filter((f) => f.kind === "rail" && f.bridge);
  for (const f of elevated) railViaduct(kit, f.path);
  for (const f of features) if (elevatedRoad(f)) roadViaduct(kit, f.path, f.width ?? 8);
  const station = stationOf(features);
  if (station) {
    const { a, b, offs } = station;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    metroStation(kit, new Frame(a, (b[0] - a[0]) / len, (b[1] - a[1]) / len), len, offs);
    // El edificio OSM de la estacion queda dentro de la boveda.
    for (const f of features) {
      if (f.kind === "building" && f.polygon && !heroKind(f)) {
        const c = mid(f.path);
        const t = (c[0] - a[0]) * (b[0] - a[0]) / len + (c[1] - a[1]) * (b[1] - a[1]) / len;
        const d = Math.abs((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / len;
        if (t > 0 && t < len && d < 10 && Math.abs(signedArea(f.path)) > 1000) replaced.add(f);
      }
    }
  }
  return { kit, replaced };
}
