// Luces del aerodromo segun la configuracion estandar (Fase 10):
// reemplaza el brillo generico de las Fases 2/5 (borde ambar uniforme
// y centerline blanca) por el sistema real FAA/ICAO, calculado por
// CABECERA desde la geometria OSM y los datos NASR ya cargados:
//
//  - Borde de pista: blanco, AMARILLO en los ultimos 600 m de cada
//    sentido (las luminarias reales son bicolor blanco/amarillo: en el
//    mapa, sin un sentido unico de operacion, la zona de precaucion
//    se pinta en ambos extremos).
//  - Umbral: fila VERDE a traves en cada cabecera; fin de pista: fila
//    ROJA 4 m adentro (el mismo extremo fisico cumple los dos roles
//    segun el sentido).
//  - Centerline (si NASR dice que la pista la tiene): blanca, ROJA
//    alternada con blanca cuando quedan 900-300 m y ROJA plena en los
//    ultimos 300 m; en el mapa la zona de aviso se refleja en ambos
//    extremos (luminarias bidireccionales).
//  - TDZ (solo cabeceras con tdz=true en NASR): barretas blancas de 3
//    luces a cada lado del centerline, cada 30 m en los primeros
//    900 m.
//  - ALS por cabecera con sistema en NASR: barretas blancas hasta
//    720 m hacia afuera del umbral (ALSF cada 30 m; MALSR/MALSF cada
//    60 m y solo hasta 420 m de barras fijas), barra transversal a
//    300 m, filas laterales ROJAS en los ultimos 300 m solo en
//    ALSF-2, y destelladores secuenciados ("the rabbit") en cada
//    estacion corriendo HACIA el umbral con ciclo de 1 s. NASR no
//    publica REIL en APT_RWY_END (ver scripts/fetch-nasr.mjs), asi
//    que no se dibuja REIL.
//  - PAPI: 4 unidades junto a cada cabecera con VGSI en NASR (P4L/
//    P4R; si algun dia aparece un VASI se dibuja igual, simplificado),
//    a 300 m del umbral del lado que indica el codigo, con la
//    indicacion fija representativa de senda correcta: 2 rojas
//    cercanas y 2 blancas lejanas.
//  - Taxiways: centerline VERDE cada 30 m y borde AZUL cada 60 m SOLO
//    sobre las taxiways con nombre (ref OSM): son las rutas
//    principales; las innominadas quedan sin puntos para no tapar el
//    mapa de luces. Luces de guardia de pista (amarillas
//    parpadeantes en los puntos de espera): quedan FUERA de esta fase
//    (el grafo de taxi vive en el servidor y cruzar sus datos con la
//    geometria de pistas en el cliente es trabajo de otra fase).
//
// Todo es logica pura (sin three, sin canvas): App la usa para el
// motor 2D y el renderer WebGL consume la misma lista. De dia las
// luces no se dibujan (regla simple documentada: en VMC diurno las
// luces de pista estan apagadas; sin dato de torre, dia = apagadas).
import type { GeoFeature, NasrData, NasrRunwayEnd } from "./types";

export type AirfieldLightKind =
  | "edge" | "centerline" | "threshold" | "runwayEnd" | "tdz"
  | "als" | "alsSide" | "flasher" | "papi" | "twyCenter" | "twyEdge";

export interface AirfieldLight {
  x: number;
  y: number;
  c: string;
  // Radio base del punto (el motor lo escala con el zoom).
  r: number;
  kind: AirfieldLightKind;
  // Solo destelladores ALS: estacion 0 = la mas cercana al umbral.
  seq?: number;
  seqTotal?: number;
}

export const LIGHT_COLORS = {
  white: "#ffffff",
  yellow: "#ffc233",
  green: "#2bff6e",
  red: "#ff2a1e",
  blue: "#3a63ff",
} as const;

// Zonas estandar (m).
export const EDGE_CAUTION_M = 600;
export const CL_RED_ZONE_M = 300;
export const CL_ALT_ZONE_M = 900;
export const TDZ_LENGTH_M = 900;
export const ALS_LENGTH_M = 720;
export const RABBIT_CYCLE_S = 1;

// Color de una luz de borde a `distToNearestEndM` de la cabecera mas
// cercana: dentro de la zona de precaucion (ultimos 600 m del sentido
// contrario) es amarilla; en el resto, blanca.
export function edgeLightColor(distToNearestEndM: number): string {
  return distToNearestEndM <= EDGE_CAUTION_M ? LIGHT_COLORS.yellow : LIGHT_COLORS.white;
}

// Color de centerline para UN sentido: `distFromThresholdM` desde el
// umbral de ese sentido, `segIndex` = indice del segmento de 15 m
// (para el alternado rojo/blanco de la zona 900-300 m).
export function centerlineColorAt(
  distFromThresholdM: number,
  lengthM: number,
  segIndex: number
): string {
  const remaining = lengthM - distFromThresholdM;
  if (remaining <= CL_RED_ZONE_M) return LIGHT_COLORS.red;
  if (remaining <= CL_ALT_ZONE_M) {
    return segIndex % 2 === 0 ? LIGHT_COLORS.red : LIGHT_COLORS.white;
  }
  return LIGHT_COLORS.white;
}

// Color de centerline TAL COMO SE DIBUJA EN EL MAPA: sin un sentido
// unico de operacion, la luz muestra el aviso del sentido mas
// restrictivo: si para ALGUN sentido quedan <= 300 m, roja; si para
// alguno quedan 900-300 m, alterna rojo/blanco con la paridad del
// segmento de 15 m medido desde A; si no, blanca.
export function centerlineMapColor(distFromAM: number, lengthM: number): string {
  const remA = lengthM - distFromAM; // lo que queda viajando A->B
  const remB = distFromAM; // lo que queda viajando B->A
  if (remA <= CL_RED_ZONE_M || remB <= CL_RED_ZONE_M) return LIGHT_COLORS.red;
  const inAlt =
    (remA > CL_RED_ZONE_M && remA <= CL_ALT_ZONE_M) ||
    (remB > CL_RED_ZONE_M && remB <= CL_ALT_ZONE_M);
  if (inAlt) {
    const seg = Math.floor(distFromAM / 15);
    return seg % 2 === 0 ? LIGHT_COLORS.red : LIGHT_COLORS.white;
  }
  return LIGHT_COLORS.white;
}

// ---------- Estilo de dibujo de las luces (Fase 10.1) ----------
// Correccion visual tras las capturas del usuario en la Pi (noche,
// iPad): los puntos WebGL eran CUADRADOS (PointsMaterial sin sprite),
// de 6 px fijos con blending aditivo: al alejar la vista se solapaban
// y saturaban a blanco, y la escena entera se ahogaba en guiones
// blancos (el centerline verde de taxiway se leia blanco, el borde
// azul no se leia azul). Las reglas de abajo son la disciplina nueva,
// compartida por el WebGL (sprite redondo, tamano en metros con tope
// en px, blending normal) y por el motor 2D (mismas puertas de
// categoria sobre sus puntos con halo):
//
//  - Cada luz tiene una CATEGORIA con un diametro en METROS: el punto
//    crece con el zoom como un objeto del mundo, pero su tamano en
//    pantalla se capa a [LIGHT_MIN_PX, LIGHT_MAX_PX] para que siga
//    siendo un punto a cualquier distancia.
//  - DECLUTTER por escala efectiva (px por metro en Y, la misma
//    effScaleOf de App): pista y aproximacion se ven siempre (son lo
//    que define al aeropuerto de lejos); TDZ y PAPI aparecen al
//    acercar; el rodaje (borde azul + centerline verde) es el ultimo
//    en aparecer, porque es la capa mas densa (en IAD son ~3.800 de
//    los ~7.300 puntos). Los fundidos son suaves (smoothstep entre
//    los dos extremos del rango) para que nada salte al hacer zoom.

// Fase 27: el centerline de pista es su propia categoria. Va cada 15 m:
// con el aeropuerto entero en pantalla (~0,24 px/m) quedaba un punto de
// 3 px cada 3,6 px, una franja rojo/blanca continua que se leia como una
// fila de autos sobre la pista. Ahora solo el borde (cada 60 m) dibuja la
// pista de lejos y el centerline aparece al acercar.
export type LightCategory = "runway" | "runwayCenter" | "approach" | "tdz" | "papi" | "taxiway";

export function lightCategoryOf(kind: AirfieldLightKind): LightCategory {
  switch (kind) {
    case "centerline":
      return "runwayCenter";
    case "edge":
    case "threshold":
    case "runwayEnd":
      return "runway";
    case "als":
    case "alsSide":
    case "flasher":
      return "approach";
    case "tdz":
      return "tdz";
    case "papi":
      return "papi";
    case "twyCenter":
    case "twyEdge":
      return "taxiway";
  }
}

// Diametro del punto en metros de mundo, por categoria. Las luminarias
// reales miden ~0,35 m: esto ya es una exageracion de legibilidad
// (como los aviones en Grande), pero un orden de magnitud menor que
// los 6 px fijos anteriores a zoom de aeropuerto completo.
export const LIGHT_SIZE_WORLD_M: Record<LightCategory, number> = {
  runway: 2.6,
  runwayCenter: 2.2,
  approach: 2.8,
  tdz: 2.0,
  papi: 2.4,
  taxiway: 1.8,
};
// El destellador ALS es el protagonista de la aproximacion: un poco
// mas grande que las barras fijas de su categoria.
export const FLASHER_SIZE_WORLD_M = 3.6;

// Topes de pantalla (px CSS): el punto nunca baja de 3 px (se sigue
// viendo de lejos) ni pasa de 13 px (de cerca sigue siendo un punto,
// no una moneda). El destellador puede llegar a 16 px en su pulso.
export const LIGHT_MIN_PX = 3;
export const LIGHT_MAX_PX = 13;
export const FLASHER_MAX_PX = 16;

// Tamano en pantalla de un punto: diametro de mundo por la escala
// (px por metro en X), capado. Funcion pura, testeada.
export function lightPointSizePx(
  worldM: number,
  scalePxPerM: number,
  minPx: number = LIGHT_MIN_PX,
  maxPx: number = LIGHT_MAX_PX
): number {
  if (!Number.isFinite(worldM) || !Number.isFinite(scalePxPerM)) return minPx;
  return Math.min(maxPx, Math.max(minPx, worldM * scalePxPerM));
}

// Rangos de fundido por escala efectiva [aparece, pleno]: por debajo
// del primer valor la categoria es invisible; por encima del segundo,
// opacidad plena. null = siempre visible (pista y aproximacion).
// Fase 27: los rangos venian de la camara 2D vieja, donde 0,1 px/m ya era
// "de cerca"; con la vista fija el aeropuerto entero esta en ~0,17 de
// escala efectiva y todo salia pleno. Las capas densas se corren al zoom.
export const LIGHT_FADE_RANGES: Record<LightCategory, [number, number] | null> = {
  runway: null,
  runwayCenter: [0.45, 0.8],
  approach: null,
  tdz: [0.45, 0.8],
  papi: [0.04, 0.085],
  taxiway: [0.3, 0.6],
};

function smoothstep(x: number): number {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
}

// Opacidad 0..1 de una categoria a una escala efectiva dada.
export function lightCategoryOpacity(cat: LightCategory, effScale: number): number {
  const range = LIGHT_FADE_RANGES[cat];
  if (!range) return 1;
  const [lo, hi] = range;
  if (!Number.isFinite(effScale) || effScale <= lo) return 0;
  if (effScale >= hi) return 1;
  return smoothstep((effScale - lo) / (hi - lo));
}

// Opacidad de UNA luz (atajo por kind, para el motor 2D que itera la
// lista plana).
export function lightDotOpacity(kind: AirfieldLightKind, effScale: number): number {
  return lightCategoryOpacity(lightCategoryOf(kind), effScale);
}

// Intensidad 0..1 del destellador `seq` (0 = mas cercano al umbral)
// en el instante tSec: la secuencia corre del extremo lejano HACIA el
// umbral, un destello por estacion y ciclo. Pura y testeada.
export function rabbitIntensity(
  seq: number,
  seqTotal: number,
  tSec: number,
  cycleS: number = RABBIT_CYCLE_S
): number {
  if (seqTotal <= 0 || seq < 0 || seq >= seqTotal) return 0;
  const phase = (((tSec / cycleS) % 1) + 1) % 1;
  const step = Math.floor(phase * seqTotal);
  const activeSeq = seqTotal - 1 - step;
  return seq === activeSeq ? 1 : 0;
}

// Rumbo (grados, 0 = norte, sentido horario) del vector A->B en el
// marco local (x este, y norte).
export function runwayHeadingDeg(ax: number, ay: number, bx: number, by: number): number {
  return ((Math.atan2(bx - ax, by - ay) * 180) / Math.PI + 360) % 360;
}

// Rumbo nominal de una cabecera por su designador ("01C" -> 10,
// "19C" -> 190). null si no empieza con numeros.
export function designatorHeadingDeg(endId: string): number | null {
  const m = /^(\d{1,2})/.exec((endId ?? "").trim());
  if (!m) return null;
  return (parseInt(m[1], 10) * 10) % 360;
}

function angularDiff(a: number, b: number): number {
  let d = Math.abs(a - b) % 360;
  if (d > 180) d = 360 - d;
  return d;
}

// Asigna las cabeceras NASR a los extremos fisicos del path OSM: la
// cabecera cuyo rumbo nominal mas se acerca al rumbo A->B esta EN A
// (su umbral es A y se opera hacia B). Con una sola cabecera (p. ej.
// la LDA 19X de DCA) la otra queda null.
export function matchRunwayEnds(
  ax: number, ay: number, bx: number, by: number,
  ends: NasrRunwayEnd[]
): { atA: NasrRunwayEnd | null; atB: NasrRunwayEnd | null } {
  if (!ends.length) return { atA: null, atB: null };
  const h = runwayHeadingDeg(ax, ay, bx, by);
  let atA: NasrRunwayEnd | null = null;
  let best = Infinity;
  for (const e of ends) {
    const dh = designatorHeadingDeg(e.end);
    if (dh == null) continue;
    const d = angularDiff(h, dh);
    if (d < best) {
      best = d;
      atA = e;
    }
  }
  if (!atA) atA = ends[0];
  const atB = ends.find((e) => e !== atA) ?? null;
  return { atA, atB };
}

// Muestra puntos a paso fijo a lo largo de una polilinea (para las
// taxiways). cb recibe distancia acumulada, posicion y direccion del
// tramo (para los laterales de borde).
function samplePath(
  path: [number, number][],
  stepM: number,
  startM: number,
  cb: (x: number, y: number, ux: number, uy: number) => void
): void {
  let next = startM;
  let acc = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    const [x0, y0] = path[i];
    const [x1, y1] = path[i + 1];
    const segLen = Math.hypot(x1 - x0, y1 - y0);
    if (segLen <= 0) continue;
    const ux = (x1 - x0) / segLen;
    const uy = (y1 - y0) / segLen;
    while (next <= acc + segLen) {
      const t = next - acc;
      cb(x0 + ux * t, y0 + uy * t, ux, uy);
      next += stepM;
    }
    acc += segLen;
  }
}

function pathLength(path: [number, number][]): number {
  let total = 0;
  for (let i = 0; i + 1 < path.length; i++) {
    total += Math.hypot(path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1]);
  }
  return total;
}

// Constructor principal: toda la lista de luces de UN aeropuerto.
// `offset` es el desplazamiento de la escena Regional (0,0 en la vista
// individual). Sin datos NASR no se dibuja nada de pistas (la
// iluminacion real se desconoce) pero las taxiways tampoco: el
// sistema es NASR-driven de punta a punta.
export function buildAirfieldLights(
  features: GeoFeature[],
  nasr: NasrData | null,
  offset: [number, number]
): AirfieldLight[] {
  const pts: AirfieldLight[] = [];
  if (!nasr) return pts;
  const [ox, oy] = offset;
  const push = (
    x: number, y: number, c: string, r: number, kind: AirfieldLightKind,
    seq?: number, seqTotal?: number
  ) => {
    const p: AirfieldLight = { x: x + ox, y: y + oy, c, r, kind };
    if (seq != null) {
      p.seq = seq;
      p.seqTotal = seqTotal;
    }
    pts.push(p);
  };

  const nasrByRef = new Map<string, NasrData["runways"][number]>();
  for (const r of nasr.runways) {
    nasrByRef.set(r.id.toUpperCase(), r);
    nasrByRef.set(r.id.split("/").reverse().join("/").toUpperCase(), r);
  }

  for (const f of features) {
    if (f.kind !== "runway" || f.path.length < 2) continue;
    const nr = f.ref ? nasrByRef.get(f.ref.toUpperCase()) : undefined;
    if (!nr) continue;
    const a = f.path[0];
    const b = f.path[f.path.length - 1];
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(dx, dy);
    if (len < 100) continue;
    const ux = dx / len;
    const uy = dy / len;
    const nx = -uy;
    const ny = ux;
    const halfW = (f.width && f.width > 0 ? f.width : 45) / 2 + 3;
    const { atA, atB } = matchRunwayEnds(a[0], a[1], b[0], b[1], nr.ends);
    const at = (base: [number, number], along: number, lat: number): [number, number] => [
      base[0] + ux * along + nx * lat,
      base[1] + uy * along + ny * lat,
    ];

    // Borde: cada 60 m, ambos lados, con la zona amarilla por extremo.
    if (nr.edgeLights) {
      for (let d = 0; d <= len; d += 60) {
        const c = edgeLightColor(Math.min(d, len - d));
        for (const s of [-1, 1]) {
          const [x, y] = at(a, d, s * halfW);
          push(x, y, c, 6, "edge");
        }
      }
    }

    // Umbral (verde, en la linea) y fin de pista (rojo, 4 m adentro)
    // en CADA extremo fisico: el extremo es umbral de su cabecera y
    // fin de la opuesta.
    for (const [base, inward] of [[a, 1], [b, -1]] as const) {
      const rowHalf = halfW - 6;
      for (let lat = -rowHalf; lat <= rowHalf; lat += 6) {
        const [gx, gy] = at(base, inward * 2, lat);
        push(gx, gy, LIGHT_COLORS.green, 6, "threshold");
        const [rx, ry] = at(base, inward * 6, lat);
        push(rx, ry, LIGHT_COLORS.red, 6, "runwayEnd");
      }
    }

    // Centerline cada 15 m si alguna cabecera la declara.
    if (atA?.centerline || atB?.centerline) {
      for (let d = 7.5; d < len; d += 15) {
        const [x, y] = at(a, d, 0);
        push(x, y, centerlineMapColor(d, len), 5, "centerline");
      }
    }

    // Por cabecera: TDZ, ALS y PAPI. `dir` = 1 si la cabecera esta en
    // A (se aterriza hacia B), -1 si esta en B.
    for (const [end, base, dir] of [
      [atA, a, 1],
      [atB, b, -1],
    ] as const) {
      if (!end) continue;
      const along = (dist: number) => dir * dist;
      // TDZ: barretas de 3 luces a cada lado, cada 30 m, 900 m.
      if (end.tdz) {
        const tdzMax = Math.min(TDZ_LENGTH_M, len * 0.5);
        for (let d = 30; d <= tdzMax; d += 30) {
          for (const lat of [-4.8, -3.2, -1.6, 1.6, 3.2, 4.8]) {
            const [x, y] = at(base, along(d), lat);
            push(x, y, LIGHT_COLORS.white, 4, "tdz");
          }
        }
      }
      // ALS hacia afuera del umbral (sentido contrario al de aterrizaje).
      if (end.als) {
        const code = end.als.toUpperCase();
        const alsf = code.startsWith("ALSF");
        const sideRows = code.startsWith("ALSF2");
        const barStep = alsf ? 30 : 60;
        const barMax = alsf ? ALS_LENGTH_M : 420;
        const stations: number[] = [];
        for (let d = barStep; d <= ALS_LENGTH_M; d += barStep) stations.push(d);
        stations.forEach((d, i) => {
          const out = along(-d); // hacia afuera
          if (d <= barMax) {
            for (const lat of [-4.4, -2.2, 0, 2.2, 4.4]) {
              const [x, y] = at(base, out, lat);
              push(x, y, LIGHT_COLORS.white, 5, "als");
            }
            if (d === 300) {
              // Barra transversal de los 300 m (1.000 ft): se saltan
              // los laterales que ya puso la barreta de la estacion.
              for (let lat = -10.5; lat <= 10.5; lat += 1.5) {
                if ([-4.4, -2.2, 0, 2.2, 4.4].some((o) => Math.abs(o - lat) < 0.2)) continue;
                const [x, y] = at(base, out, lat);
                push(x, y, LIGHT_COLORS.white, 5, "als");
              }
            }
            if (sideRows && d <= 300) {
              for (const lat of [-9.5, 9.5]) {
                const [x, y] = at(base, out, lat);
                push(x, y, LIGHT_COLORS.red, 5, "alsSide");
              }
            }
          }
          // Destellador secuenciado en el centro de la estacion.
          const [fx, fy] = at(base, out, 0);
          push(fx, fy, LIGHT_COLORS.white, 7, "flasher", i, stations.length);
        });
      }
      // PAPI de 4 unidades (o VASI, dibujado igual): a 300 m del
      // umbral, del lado L/R respecto del sentido de aterrizaje. La
      // normal n = (-uy, ux) es la IZQUIERDA del sentido A->B; para la
      // cabecera en B el sentido se invierte y la izquierda es -n.
      if (end.vgsi && (end.vgsi.startsWith("P4") || end.vgsi.startsWith("V"))) {
        const sideChar = end.vgsi.length >= 3 ? end.vgsi[2] : "L";
        const leftSign = (sideChar === "R" ? -1 : 1) * dir;
        const colors = [LIGHT_COLORS.red, LIGHT_COLORS.red, LIGHT_COLORS.white, LIGHT_COLORS.white];
        for (let k = 0; k < 4; k++) {
          const [x, y] = at(base, along(300), leftSign * (halfW + 6 + k * 5.5));
          push(x, y, colors[k], 6, "papi");
        }
      }
    }
  }

  // Taxiways con nombre: centerline verde cada 30 m y borde azul cada
  // 60 m a +-10 m (el ancho OSM no viene en los datos).
  for (const f of features) {
    if (f.kind !== "taxiway" || f.polygon || !f.ref) continue;
    if (pathLength(f.path) < 40) continue;
    samplePath(f.path, 30, 15, (x, y) => push(x, y, LIGHT_COLORS.green, 4, "twyCenter"));
    samplePath(f.path, 60, 30, (x, y, ux, uy) => {
      push(x - uy * 10, y + ux * 10, LIGHT_COLORS.blue, 4, "twyEdge");
      push(x + uy * 10, y - ux * 10, LIGHT_COLORS.blue, 4, "twyEdge");
    });
  }

  return pts;
}
