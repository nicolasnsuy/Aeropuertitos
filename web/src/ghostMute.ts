// Atenuacion de aviones fantasma en modo Satelital (Fase 12.1, R4).
// La foto de Esri trae aviones ESTACIONADOS horneados (fotografiados
// el dia del relevamiento) que no son los de ahora: Nico lo marco
// como confusion real ("aparecen aviones en la imagen que no estan
// en este momento"). No se puede borrar la foto sin borrar el suelo,
// asi que sobre las zonas donde un avion fantasma engana (plataforma
// y entornos de stands) la composicion satelital aplica un velo de
// tono hormigon semitransparente: el avion de la foto se apaga y se
// desatura, la textura de la plataforma se sigue leyendo, y los
// aviones EN VIVO (3D, con sombra y charco) se distinguen sin duda.
// Pistas y taxiways no se tocan: ahi un avion horneado es raro y la
// foto manda. El velo se HORNEA en la composicion (satGround): no es
// una capa por frame.
//
// Zonas (puro, desde la geometria de la placa, en su marco local):
//  - los poligonos de plataforma (kind "apron"), tal cual;
//  - un rectangulo acolchado por CLUSTER de stands (los stands se
//    agrupan por cercania: una fila de puertas es una sola zona).
import type { GeoFeature } from "./types";

// Alfa del velo: 0,42 apaga el avion de la foto sin tapar el suelo
// (banda objetivo 0,3-0,45 del brief).
export const GHOST_MUTE_ALPHA = 0.42;
// Tono hormigon neutro y apenas calido, de saturacion parecida a la
// de la foto de plataforma: el velo baja el CONTRASTE local (las
// manchas claras de los fuselajes horneados y las sombras duras) sin
// pintar la zona de otro color.
export const GHOST_MUTE_COLOR = "#a8a294";
// Distancia maxima entre stands del mismo cluster (m).
export const STAND_CLUSTER_LINK_M = 110;
// Acolchado del rectangulo del cluster (m): cubre el avion entero
// estacionado (un widebody mide ~70 m) alrededor de la fila.
export const STAND_CLUSTER_PAD_M = 50;
// Medio lado del cuadrado para un stand solitario (m).
export const STAND_SOLO_HALF_M = 36;

export type WorldPolygon = [number, number][];

export function ghostMuteZones(features: GeoFeature[]): WorldPolygon[] {
  const zones: WorldPolygon[] = [];
  for (const f of features) {
    if (f.kind === "apron" && f.polygon && f.path.length >= 3) {
      zones.push(f.path.map((p) => [p[0], p[1]] as [number, number]));
    }
  }
  const pts: [number, number][] = [];
  for (const f of features) {
    if (f.kind !== "parking_position" || !f.path.length) continue;
    pts.push(f.path[Math.floor(f.path.length / 2)]);
  }
  // Clustering por enlace simple (union-find): O(n2) con n = stands
  // (170 en IAD, 119 en DCA): trivial al cargar la geometria.
  const parent = pts.map((_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r];
    while (parent[i] !== r) { const n = parent[i]; parent[i] = r; i = n; }
    return r;
  };
  const link2 = STAND_CLUSTER_LINK_M * STAND_CLUSTER_LINK_M;
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[i][0] - pts[j][0];
      const dy = pts[i][1] - pts[j][1];
      if (dx * dx + dy * dy <= link2) {
        const ri = find(i), rj = find(j);
        if (ri !== rj) parent[ri] = rj;
      }
    }
  }
  const clusters = new Map<number, [number, number][]>();
  pts.forEach((p, i) => {
    const r = find(i);
    const arr = clusters.get(r);
    if (arr) arr.push(p);
    else clusters.set(r, [p]);
  });
  for (const members of clusters.values()) {
    if (members.length === 1) {
      const [x, y] = members[0];
      const h = STAND_SOLO_HALF_M;
      zones.push([
        [x - h, y - h], [x + h, y - h], [x + h, y + h], [x - h, y + h],
      ]);
      continue;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of members) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const p = STAND_CLUSTER_PAD_M;
    zones.push([
      [minX - p, minY - p], [maxX + p, minY - p],
      [maxX + p, maxY + p], [minX - p, maxY + p],
    ]);
  }
  return zones;
}
