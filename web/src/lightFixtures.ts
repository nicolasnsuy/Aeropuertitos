// Luminarias 3D del aerodromo (Fase 20): el registro puro que decide
// que hardware fisico tiene cada luz estatica de airfieldLights.ts en
// el motor WebGL. Hasta la Fase 19 las luces GL eran solo el halo
// (sprites Points): de dia no existian y de cerca no tenian cuerpo.
// Ahora cada luz tiene ademas una luminaria instanciada (base/poste +
// cabezal del color de la luz), en las DOS vistas GL (inclinada y
// cenital): de dia se lee el hardware apagado, de noche el cabezal
// prende con el halo encima.
//
// Formas (las dos salen de como es el hardware real):
//  - "elevated": poste fino (~0,34 m) con cabezal caja. Borde de
//    pista, umbral, fin de pista, barras ALS y borde de taxiway son
//    luminarias elevadas en el campo real.
//  - "inset": base baja a ras con cabezal plano. Centerline de pista,
//    TDZ y centerline de taxiway son luces empotradas en el pavimento.
//
// Sin luminaria (null), con motivo:
//  - "flasher": el destellador ALS es un strobe secuenciado; su
//    estacion YA lleva las luminarias de la barra (kind "als", 5 por
//    estacion, la del centro a 0 m del destellador). El destello se
//    sigue leyendo como luz (sprite animado), no como hardware.
//  - "papi": las unidades PAPI ya son cajas fusionadas desde la
//    Fase 10, con el mismo material basico sin luz que los cabezales;
//    no se duplican como instancias.
//
// Presupuesto: cada luminaria son 22 triangulos (cilindro abierto de
// 5 lados = 10, caja = 12), bajo el tope de 24. Con ~8.600 luminarias
// entre los dos aeropuertos serian ~189 mil triangulos si dibujaran
// TODAS a la vez, cosa que no pasa: el fundido por categoria de abajo
// las apaga a zoom amplio (ahi manda el halo sprite, como siempre) y
// el frustum por celda de 600 m (la misma grilla de la Fase 16) las
// recorta a zoom cercano.
//
// Sin three, sin canvas, sin DOM: todo testeable en node.
import {
  lightCategoryOf,
  type AirfieldLight,
  type AirfieldLightKind,
  type LightCategory,
} from "./airfieldLights";
import { chunkByCell, type Chunk } from "./viewCulling";

export type FixtureForm = "elevated" | "inset";

// Forma de luminaria por kind de luz; null = sin hardware instanciado.
export function fixtureFormOf(kind: AirfieldLightKind): FixtureForm | null {
  switch (kind) {
    case "edge":
    case "threshold":
    case "runwayEnd":
    case "als":
    case "alsSide":
    case "twyEdge":
      return "elevated";
    case "centerline":
    case "tdz":
    case "twyCenter":
      return "inset";
    case "flasher":
    case "papi":
      return null;
  }
}

// Dimensiones de cada forma (m). El poste/base es un cilindro ABIERTO
// (sin tapas: la tapa inferior no se ve nunca y la superior la cubre
// el cabezal) y el cabezal una caja: los triangulos salen de
// fixtureTriangles y el test los audita contra el tope.
export interface FixtureSpec {
  // Radio superior e inferior del poste/base.
  postTopRadiusM: number;
  postBottomRadiusM: number;
  // Alto del poste/base; el cabezal apoya exactamente encima.
  postHeightM: number;
  // Cabezal: caja cuadrada (ancho = profundidad) y su alto.
  headSizeM: number;
  headHeightM: number;
  // Lados del cilindro (5: se lee redondo a la escala del mapa y es
  // el minimo que no se lee como prisma).
  radialSegments: number;
}

export const FIXTURE_SPECS: Record<FixtureForm, FixtureSpec> = {
  elevated: {
    postTopRadiusM: 0.05,
    postBottomRadiusM: 0.075,
    postHeightM: 0.34,
    headSizeM: 0.24,
    headHeightM: 0.18,
    radialSegments: 5,
  },
  inset: {
    postTopRadiusM: 0.16,
    postBottomRadiusM: 0.19,
    postHeightM: 0.07,
    headSizeM: 0.17,
    headHeightM: 0.06,
    radialSegments: 5,
  },
};

// Triangulos por luminaria: cilindro abierto = radialSegments * 2,
// caja = 12. Hoy 22 en las dos formas.
export function fixtureTriangles(form: FixtureForm): number {
  const s = FIXTURE_SPECS[form];
  return s.radialSegments * 2 + 12;
}

// Tope de triangulos por luminaria que fija la fase.
export const FIXTURE_MAX_TRIANGLES = 24;

// Fundido de las luminarias por categoria contra la escala efectiva
// (la misma effScale de las puertas de luces: px por metro en Y).
// Las luminarias aparecen al ACERCAR (su tamano en pantalla crece con
// el zoom); a zoom amplio valen 0 y el halo sprite representa la luz,
// exactamente como el declutter de la Fase 10.1 pero al reves. null =
// la categoria no tiene luminarias (PAPI).
export const FIXTURE_FADE_RANGES: Record<LightCategory, [number, number] | null> = {
  runway: [0.5, 0.85],
  runwayCenter: [0.5, 0.85],
  approach: [0.5, 0.85],
  tdz: [0.6, 0.95],
  papi: null,
  taxiway: [0.8, 1.2],
};

function smoothstep(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

// Opacidad 0..1 de las luminarias de una categoria a una escala
// efectiva dada.
export function fixtureOpacity(cat: LightCategory, effScale: number): number {
  const range = FIXTURE_FADE_RANGES[cat];
  if (!range) return 0;
  const [lo, hi] = range;
  if (!Number.isFinite(effScale) || effScale <= lo) return 0;
  if (effScale >= hi) return 1;
  return smoothstep((effScale - lo) / (hi - lo));
}

// De dia las luces estan apagadas (la regla de siempre del sistema):
// el cabezal se sigue viendo como hardware, pero atenuado a este
// factor sobre su color; de noche vale 1 y el halo hace el brillo.
export const FIXTURE_DAY_HEAD_DIM = 0.55;

// Un chunk de luminarias: todas las de UNA categoria y UNA forma
// dentro de UNA celda de la grilla de 600 m (la particion de la
// Fase 16, para que el frustum descarte igual que con los sprites).
export interface FixtureChunk {
  cat: LightCategory;
  form: FixtureForm;
  // Clave determinista "categoria|forma|celda".
  key: string;
  items: AirfieldLight[];
  centerX: number;
  centerY: number;
  radiusM: number;
}

// Asigna cada luz con luminaria a exactamente un chunk. Las luces sin
// luminaria (flasher, papi) no aparecen. La salida es determinista
// (ordenada por clave) para que la construccion de la escena no
// dependa del orden de entrada.
export function assignFixtures(lights: readonly AirfieldLight[]): FixtureChunk[] {
  const groups = new Map<string, { cat: LightCategory; form: FixtureForm; items: AirfieldLight[] }>();
  for (const l of lights) {
    const form = fixtureFormOf(l.kind);
    if (!form) continue;
    const cat = lightCategoryOf(l.kind);
    const gk = `${cat}|${form}`;
    let g = groups.get(gk);
    if (!g) {
      g = { cat, form, items: [] };
      groups.set(gk, g);
    }
    g.items.push(l);
  }
  const out: FixtureChunk[] = [];
  for (const g of groups.values()) {
    const chunks: Chunk<AirfieldLight>[] = chunkByCell(g.items, (l) => l.x, (l) => l.y);
    for (const c of chunks) {
      out.push({
        cat: g.cat,
        form: g.form,
        key: `${g.cat}|${g.form}|${c.key}`,
        items: c.items,
        centerX: c.centerX,
        centerY: c.centerY,
        radiusM: c.radiusM,
      });
    }
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

// Cantidad de luminarias de una lista de luces (las que tienen forma).
export function countFixtures(lights: readonly AirfieldLight[]): number {
  let n = 0;
  for (const l of lights) if (fixtureFormOf(l.kind)) n++;
  return n;
}
