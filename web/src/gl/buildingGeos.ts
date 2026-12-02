// Geometrias de edificios (Fase 18, extraido del renderer en la
// Fase 18 para poder testearlo sin WebGL): la coleccion de
// extruidos por (sector, clase de fachada) que el renderer fusiona
// en mallas. Aca vive la masa de la Fase 18: la altura efectiva por
// clase (piso de terminal de buildingStyle) y la espina central de
// las terminales grandes, que se extruye como segundo solido y se
// fusiona en el MISMO grupo que su edificio (sin mallas nuevas).
import * as THREE from "three";
import { buildingSeedKey, buildingTint, type PrecompBuilding } from "../buildings";
import {
  effectiveHeightM,
  facadeKindFor,
  terminalSpineFor,
  type FacadeKind,
} from "../buildingStyle";
import { INK } from "../mode";
import { cellIndex, cellKey, chooseBuildingCellM } from "../viewCulling";
import { FLAT_BUILDING_HEIGHT_M } from "./plates";

export interface BuildingGeoGroup {
  kind: FacadeKind;
  sectorKey: string;
  geos: THREE.BufferGeometry[];
}

export interface BuildingGeosResult {
  cellM: number;
  groups: BuildingGeoGroup[];
}

function tintGeo(geo: THREE.BufferGeometry, tint: { wall: number[]; roof: number[] }): void {
  const posAttr = geo.getAttribute("position");
  const norAttr = geo.getAttribute("normal");
  const colArr = new Float32Array(posAttr.count * 3);
  for (let i = 0; i < posAttr.count; i++) {
    // Tinta: el techo es claro como la pared (el tono por edificio queda).
    const t = Math.abs(norAttr.getY(i)) > 0.5 && !INK ? tint.roof : tint.wall;
    colArr[i * 3] = t[0];
    colArr[i * 3 + 1] = t[1];
    colArr[i * 3 + 2] = t[2];
  }
  geo.setAttribute("color", new THREE.BufferAttribute(colArr, 3));
}

function extrudePath(path: [number, number][], depthM: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  path.forEach(([x, y], i) => {
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: depthM, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2); // huella a XZ (Z = -Y local), altura a +Y
  return geo;
}

// Coleccion completa de una placa: por edificio, el extruido
// principal (y la espina si es terminal grande), agrupado por
// sector y clase con la celda adaptativa de la Fase 16.
export function collectBuildingGeos(
  buildings: PrecompBuilding[],
  standPts: { x: number; y: number }[],
  flat: boolean
): BuildingGeosResult {
  const nearestStandM = (cx: number, cy: number): number | null => {
    let best: number | null = null;
    for (const s of standPts) {
      const d = Math.hypot(s.x - cx, s.y - cy);
      if (best === null || d < best) best = d;
    }
    return best;
  };
  interface BuiltOne {
    geo: THREE.BufferGeometry;
    kind: FacadeKind;
    cx: number;
    cy: number;
  }
  const built: BuiltOne[] = [];
  for (const b of buildings) {
    try {
      const kind = facadeKindFor(b, nearestStandM(b.cx, b.cy));
      // Fase 11: en modo plano (fallback por conteo combinado, ver
      // plates.ts) la extrusion es una huella chata: conserva la
      // planta y la oclusion contra el suelo, sin paredes reales.
      const heightM = flat ? FLAT_BUILDING_HEIGHT_M : Math.max(2.5, effectiveHeightM(b, kind));
      const geo = extrudePath(b.feature.path, heightM);
      // Fase 10.1: tono por edificio horneado como color de vertice
      // (multiplica el color solido del material): los vertices con
      // normal vertical son techo (tapas del extruido), el resto
      // pared. Determinista por edificio (buildings.buildingTint).
      const tint = buildingTint(buildingSeedKey(b));
      tintGeo(geo, tint);
      built.push({ geo, kind, cx: b.cx, cy: b.cy });
      // Fase 18: espina central de las terminales grandes, sobre el
      // techo y en el mismo grupo (sector, clase): la masa pasa a
      // dos niveles sin una sola malla nueva.
      if (!flat && !INK) {
        const spine = terminalSpineFor(b, kind, heightM);
        if (spine) {
          const sgeo = extrudePath(spine.path, spine.extraM);
          sgeo.translate(0, heightM, 0);
          tintGeo(sgeo, tint);
          built.push({ geo: sgeo, kind, cx: b.cx, cy: b.cy });
        }
      }
    } catch {
      // un poligono roto no tumba el resto de los edificios
    }
  }
  const cellPick = chooseBuildingCellM(built.map((o) => ({ x: o.cx, y: o.cy, kind: o.kind })));
  const bySectorKind = new Map<string, BuildingGeoGroup>();
  for (const o of built) {
    const key = `${cellKey(cellIndex(o.cx, cellPick.cellM), cellIndex(o.cy, cellPick.cellM))}|${o.kind}`;
    const arr = bySectorKind.get(key);
    if (arr) arr.geos.push(o.geo);
    else bySectorKind.set(key, { kind: o.kind, sectorKey: key, geos: [o.geo] });
  }
  return { cellM: cellPick.cellM, groups: [...bySectorKind.values()] };
}

// Fusiona extruidos (grupo 0 = tapas, grupo 1 = paredes) en una sola
// geometria con DOS grupos, techo y pared. mergeGeometries(geos, true) no
// sirve: numera un material por edificio, y con dos materiales el tercero
// en adelante no se dibujaba.
export function mergeBuildingGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const out = new THREE.BufferGeometry();
  const total = geos.reduce((n, g) => n + g.getAttribute("position").count, 0);
  for (const name of ["position", "normal", "uv", "color"]) {
    const size = geos[0].getAttribute(name).itemSize;
    const arr = new Float32Array(total * size);
    let at = 0;
    for (const mi of [0, 1]) {
      for (const g of geos) {
        const src = g.getAttribute(name).array;
        for (const gr of g.groups) {
          if (gr.materialIndex !== mi) continue;
          arr.set(src.subarray(gr.start * size, (gr.start + gr.count) * size) as Float32Array, at);
          at += gr.count * size;
        }
      }
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, size));
  }
  const roofs = geos.reduce(
    (n, g) => n + g.groups.reduce((m, gr) => m + (gr.materialIndex === 0 ? gr.count : 0), 0), 0
  );
  out.addGroup(0, roofs, 0);
  out.addGroup(roofs, total - roofs, 1);
  return out;
}
