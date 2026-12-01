// Placas de la escena WebGL (Fase 11): la escena deja de ser "un
// aeropuerto" y pasa a ser una lista de placas (una por aeropuerto),
// todas en el marco comun de la escena. En la vista de un aeropuerto
// hay una sola placa con offset [0,0]; en la Regional hay dos (IAD en
// el origen y DCA trasladado ~36,0 km al este y ~11,3 km al sur).
// Este modulo guarda las reglas puras de ese modelo: como se trasladan
// los stands al marco comun y cuando los edificios dejan de extruirse.
// El armado three.js vive en renderer.ts y el origen de los datos en
// App.tsx (via el bridge).
import type { StandInfo } from "../types";

// Stands al marco comun: los datos en vivo traen x/y en metros LOCALES
// de cada aeropuerto; en la escena se dibujan sumando el offset de su
// placa (es lo mismo que hace el motor 2D al dibujarlos). Con offset
// cero (placa en el origen) se devuelve la misma lista, sin copias.
export function offsetStands(
  list: StandInfo[],
  offset: [number, number]
): StandInfo[] {
  const [ox, oy] = offset;
  if (Math.abs(ox) < 0.05 && Math.abs(oy) < 0.05) return list;
  return list.map((s) => ({ ...s, x: s.x + ox, y: s.y + oy }));
}

// Edificios extruidos o placas planas (Fase 11): en un aeropuerto solo,
// el WebGL extruye TODOS los edificios (DCA solo ya son ~3.100 y anda).
// En la Regional el conteo combinado de hoy es ~4.150 (IAD ~1.030 +
// DCA ~3.120). Si un dia el combinado supera este tope (mas geometria
// urbana en los JSON, un tercer aeropuerto), extruir todo en la Pi
// dejaria de ser gratis: el fallback equivalente al de la Fase 3/4 en
// 2D (techos planos cuando hay demasiados edificios) es dibujar las
// huellas como prismas chatos de FLAT_BUILDING_HEIGHT_M, que conservan
// la huella y la oclusion contra el suelo pero sin paredes ni sombras
// proyectadas. La decision es por escena (no por placa) para que las
// dos placas se lean igual.
export const GL_BUILDINGS_EXTRUDE_CAP = 6000;
export const FLAT_BUILDING_HEIGHT_M = 0.5;

export type BuildingsMode = "extrude" | "flat";

export function buildingsMode(totalBuildings: number): BuildingsMode {
  return totalBuildings > GL_BUILDINGS_EXTRUDE_CAP ? "flat" : "extrude";
}
