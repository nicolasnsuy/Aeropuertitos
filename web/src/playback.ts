// Reproduccion con retraso (Fase 15): el toggle "Tiempo real / Con
// retraso" del panel. En tiempo real manda el predictor de la Fase
// 13 (motion.ts), que extrapola y al corregir puede tirar el avion
// hacia atras. En modo con retraso se mira lo que paso hace 60 s:
// el cliente guarda un buffer rodante de fixes por avion (de cada
// snapshot del poll de 5 s, con la hora de recepcion del cliente) y
// el reloj de render es ahora - retraso. Con datos conocidos de
// AMBOS lados del instante, el muestreo es INTERPOLACION pura
// (Hermite cubica con las velocidades de los extremos estimadas de
// los fixes vecinos y de la velocidad reportada): la aceleracion y
// la frenada se reproducen sin sobrepasar y sin correcciones hacia
// atras, y el avance a lo largo de la trayectoria es monotono.
//
// El buffer corre SIEMPRE (tambien en tiempo real), asi que al
// pasar a retraso ya hay historia: la profundidad del retraso es
// min(60 s, edad del buffer) y el panel la muestra en vivo mientras
// se llena (recien cargada la pagina, o tras cambiar de escena,
// que resetea el buffer como resetea los tracks).
//
// Todo puro y sin asignaciones en el camino caliente: el muestreo
// escribe sobre la MotionSample reutilizable de motion.ts, la misma
// forma que consumen los dos motores, la logica de estacionados, el
// seguimiento, las etiquetas y la ficha (fuente unica de estado,
// como establecio la Fase 13).
import {
  KT_TO_MS,
  MOTION,
  headingFromVel,
  motionAngleDelta,
  norm360,
  type MotionFix,
  type MotionSample,
} from "./motion";
import { samplePolylineInto, type PolylineSample } from "./taxiSnap";

export const PLAYBACK = {
  // Objetivo del retraso: se mira 60 s hacia atras.
  TARGET_DELAY_MS: 60_000,
  // Retencion minima pedida: ~4 min. A un fix cada 5 s, 120 fixes
  // por avion son 10 min: sobra para el retraso y la gracia.
  PER_AIRCRAFT_CAP: 120,
  // Tope global de fixes en memoria (con ~140 aviones en escena son
  // ~9 min de historia): al superarlo se podan los fixes mas viejos
  // del avion con mas fixes guardados.
  GLOBAL_FIX_CAP: 16_000,
  // Poda por edad: ningun fix mas viejo que esto respecto del ultimo
  // push (siempre quedan al menos los 2 ultimos de cada avion).
  RETAIN_MS: 6 * 60_000,
  // Gracia tras el ultimo fix: el avion se sigue muestreando (quieto
  // en su ultimo fix) hasta que el reloj de render lo pasa por este
  // margen; despues expira, con la misma regla de desaparicion del
  // vivo corrida por el retraso.
  HOLD_MS: 10_000,
  // Fase 19: en tramos de TIERRA la Hermite se constriñe a la
  // polilinea de fixes: la curva libre cortaba las esquinas de las
  // calles de rodaje (la velocidad de extremo sale de los vecinos y
  // apunta en diagonal al giro) y dos aviones en fila podian
  // terminar superpuestos. La posicion renderizada en tierra nunca
  // se aparta mas de esto de la recta entre los dos fixes que la
  // encuadran, y su proyeccion no pasa de largo de ningun extremo:
  // en los tramos rectos la desviacion es ~0 y la precision de la
  // Fase 15 queda intacta; en los giros el avion pasa por el fix de
  // la esquina en vez de recortarla. En el aire manda la Hermite
  // libre (el arco real no es la cuerda entre fixes).
  POLY_TOL_M: 3,
} as const;

export interface BufferedFix extends MotionFix {
  atMs: number; // hora de recepcion del snapshot (performance.now)
}

// Velocidad de un fix reportada como vector (m/s): queda en las
// variables scratch del modulo (rvOk = false si no hay reporte
// sano). gs ~0 da el vector cero (quieto reportado).
let rvOk = false;
let rvX = 0;
let rvY = 0;
function reportedVel(f: MotionFix): void {
  rvOk = false;
  rvX = 0;
  rvY = 0;
  if (f.gsKt == null || !Number.isFinite(f.gsKt)) return;
  const sp = f.gsKt * KT_TO_MS;
  if (sp < 0.5) {
    rvOk = true;
    return;
  }
  if (f.trackDeg == null || !Number.isFinite(f.trackDeg)) return;
  const r = (f.trackDeg * Math.PI) / 180;
  rvX = sp * Math.sin(r);
  rvY = sp * Math.cos(r);
  rvOk = true;
}

export class PlaybackBuffer {
  private byHex = new Map<string, BufferedFix[]>();
  private total = 0;
  private startMs: number | null = null;

  reset(): void {
    this.byHex.clear();
    this.total = 0;
    this.startMs = null;
  }

  // Incorpora un fix (el poll llama una vez por avion y snapshot,
  // con la hora de recepcion). Los fixes fuera de orden se ignoran.
  push(hex: string, fix: MotionFix, atMs: number): void {
    if (this.startMs == null) this.startMs = atMs;
    let arr = this.byHex.get(hex);
    if (!arr) {
      arr = [];
      this.byHex.set(hex, arr);
    }
    if (arr.length && atMs <= arr[arr.length - 1].atMs) return;
    arr.push({
      x: fix.x, y: fix.y, altFt: fix.altFt, ground: fix.ground,
      gsKt: fix.gsKt, trackDeg: fix.trackDeg, vrFpm: fix.vrFpm, atMs,
    });
    this.total++;
    while (arr.length > PLAYBACK.PER_AIRCRAFT_CAP) {
      arr.shift();
      this.total--;
    }
    const cutoff = atMs - PLAYBACK.RETAIN_MS;
    while (arr.length > 2 && arr[0].atMs < cutoff) {
      arr.shift();
      this.total--;
    }
    while (this.total > PLAYBACK.GLOBAL_FIX_CAP) {
      // Se poda el fix mas viejo del avion con mas fixes.
      let worst: BufferedFix[] | null = null;
      let worstHex: string | null = null;
      for (const [h, a] of this.byHex) {
        if (a.length && (!worst || a.length > worst.length)) {
          worst = a;
          worstHex = h;
        }
      }
      if (!worst || !worstHex) break;
      worst.shift();
      this.total--;
      if (!worst.length) this.byHex.delete(worstHex);
    }
  }

  // Fase 19: olvida un avion (su serie era la sombra TIS-B/MLAT de
  // otro: ver dedupe.ts). Lo usa la capa de tracks al detectar el
  // duplicado en un poll.
  forget(hex: string): void {
    const arr = this.byHex.get(hex);
    if (!arr) return;
    this.total -= arr.length;
    this.byHex.delete(hex);
  }

  fixesFor(hex: string): readonly BufferedFix[] | undefined {
    return this.byHex.get(hex);
  }

  has(hex: string): boolean {
    return this.byHex.has(hex);
  }

  get fixCount(): number {
    return this.total;
  }

  get aircraftCount(): number {
    return this.byHex.size;
  }

  // Profundidad del retraso disponible: crece con la edad del buffer
  // hasta el objetivo de 60 s y ahi queda.
  depthMs(nowMs: number): number {
    if (this.startMs == null) return 0;
    return Math.min(PLAYBACK.TARGET_DELAY_MS, Math.max(0, nowMs - this.startMs));
  }

  // El reloj de render del modo con retraso.
  renderTimeMs(nowMs: number): number {
    return nowMs - this.depthMs(nowMs);
  }

  // Vida util en el reloj de render: el avion expira cuando su
  // ultimo fix quedo mas atras que la gracia respecto del instante
  // de render (la regla de desaparicion del vivo, corrida).
  delayedAlive(hex: string, renderMs: number): boolean {
    const arr = this.byHex.get(hex);
    if (!arr || !arr.length) return false;
    return arr[arr.length - 1].atMs >= renderMs - PLAYBACK.HOLD_MS;
  }
}

// Velocidad en el extremo k de una serie de fixes: la reportada si
// es sana (contrastada con las velocidades de segmento vecinas; un
// desacuerdo salvaje la descarta, como en motion.ts), si no la
// diferencia central entre vecinos, si no el segmento que haya.
// El resultado queda en las variables scratch del modulo (el
// muestreo no es reentrante: un solo hilo, sin asignaciones).
let evX = 0;
let evY = 0;
function endpointVel(fixes: readonly BufferedFix[], k: number): void {
  const f = fixes[k];
  const prev = k > 0 ? fixes[k - 1] : null;
  const next = k + 1 < fixes.length ? fixes[k + 1] : null;
  // Velocidad de referencia desde posiciones (central si se puede).
  let refX: number | null = null;
  let refY: number | null = null;
  if (prev && next && next.atMs > prev.atMs) {
    const dt = (next.atMs - prev.atMs) / 1000;
    refX = (next.x - prev.x) / dt;
    refY = (next.y - prev.y) / dt;
  } else if (next && next.atMs > f.atMs) {
    const dt = (next.atMs - f.atMs) / 1000;
    refX = (next.x - f.x) / dt;
    refY = (next.y - f.y) / dt;
  } else if (prev && f.atMs > prev.atMs) {
    const dt = (f.atMs - prev.atMs) / 1000;
    refX = (f.x - prev.x) / dt;
    refY = (f.y - prev.y) / dt;
  }
  reportedVel(f);
  if (rvOk) {
    if (refX != null && refY != null) {
      const spRef = Math.hypot(refX, refY);
      const spRep = Math.hypot(rvX, rvY);
      if (spRep < 0.5 && spRef >= 0.5) {
        // Reporta quieto pero las posiciones se mueven: solo manda
        // la posicion si el movimiento es inequivoco (criterio de
        // motion.ts contra el jitter GPS).
        if (spRef > 12) {
          evX = refX; evY = refY;
          return;
        }
        evX = 0; evY = 0;
        return;
      }
      if (spRef < 0.5 && spRep >= 0.5) {
        evX = refX; evY = refY;
        return;
      }
      const diff = Math.hypot(rvX - refX, rvY - refY);
      if (diff > Math.max(20, 0.9 * spRef)) {
        evX = refX; evY = refY;
        return;
      }
    }
    evX = rvX; evY = rvY;
    return;
  }
  evX = refX ?? 0;
  evY = refY ?? 0;
}

// Velocidad vertical en un extremo (ft/s): la reportada si esta, si
// no la pendiente de altitud contra el vecino disponible.
function endpointVert(fixes: readonly BufferedFix[], k: number): number {
  const f = fixes[k];
  if (f.vrFpm != null && Number.isFinite(f.vrFpm)) {
    return Math.max(-MOTION.VERT_MAX_FPS, Math.min(MOTION.VERT_MAX_FPS, f.vrFpm / 60));
  }
  const other = k + 1 < fixes.length ? fixes[k + 1] : k > 0 ? fixes[k - 1] : null;
  if (other && f.altFt != null && other.altFt != null && other.atMs !== f.atMs) {
    const v = (other.altFt - f.altFt) / ((other.atMs - f.atMs) / 1000);
    return Math.max(-MOTION.VERT_MAX_FPS, Math.min(MOTION.VERT_MAX_FPS, v));
  }
  return 0;
}

// Fase 35: muestra de polilinea en scratch de modulo (el muestreo no
// es reentrante, como las velocidades de extremo de arriba).
const polyScratch: PolylineSample = { x: 0, y: 0, headingDeg: 0, totalLen: 0 };

// Muestrea la serie de un avion en el instante de render (modo con
// retraso): interpolacion Hermite entre los dos fixes que lo
// encuadran, con las velocidades de extremo de endpointVel. Nunca
// extrapola: antes del primer fix el avion todavia no aparecio
// (valid = false) y tras el ultimo vale la gracia de HOLD_MS con el
// avion quieto en ese fix. Sin asignaciones.
export type GroundPathResolver = (
  a: BufferedFix,
  b: BufferedFix
) => readonly [number, number][] | null;

export function sampleDelayed(
  fixes: readonly BufferedFix[],
  atMs: number,
  out: MotionSample,
  resolveGroundPath?: GroundPathResolver
): MotionSample {
  out.valid = false;
  const n = fixes.length;
  if (!n) return out;
  const first = fixes[0];
  const last = fixes[n - 1];
  if (atMs < first.atMs) return out; // todavia no aparecio
  if (atMs >= last.atMs) {
    if (atMs - last.atMs > PLAYBACK.HOLD_MS) return out; // expirado
    // Quieto en el ultimo fix (la gracia): posicion y rumbo del fix,
    // velocidad solo si esta en el aire y el reporte la sostiene.
    out.valid = true;
    out.x = last.x;
    out.y = last.y;
    out.altFt = last.altFt;
    out.ground = last.ground;
    reportedVel(last);
    const sp = rvOk ? Math.hypot(rvX, rvY) : 0;
    out.stopped = last.ground && sp < MOTION.STOP_SPEED_MS;
    out.speedMs = out.stopped ? 0 : sp;
    out.headingDeg =
      last.trackDeg ??
      (rvOk && sp > MOTION.HEADING_MIN_SPEED_MS ? headingFromVel(rvX, rvY) : null);
    out.vertRateFpm = last.ground ? null : last.vrFpm ?? null;
    return out;
  }
  // Busqueda binaria del tramo [i, i+1] que encuadra atMs.
  let lo = 0;
  let hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (fixes[mid].atMs <= atMs) lo = mid;
    else hi = mid;
  }
  const a = fixes[lo];
  const b = fixes[hi];
  const dtS = Math.max(0.001, (b.atMs - a.atMs) / 1000);
  const u = Math.min(1, Math.max(0, (atMs - a.atMs) / (dtS * 1000)));

  endpointVel(fixes, lo);
  let v0x = evX;
  let v0y = evY;
  endpointVel(fixes, hi);
  let v1x = evX;
  let v1y = evY;

  // Tramo detenido: ambos extremos en tierra y quietos (reporte o
  // segmento): el avion se ancla en el fix de entrada, como el
  // ancla de detenido de motion.ts; el jitter GPS no se traslada.
  // La velocidad de segmento entre fixes con jitter de ±15 m llega
  // a ~8 m/s sin que el avion se mueva: el corte es el de motion.ts
  // para movimiento inequivoco (12 m/s), no el de detenido.
  const dxSeg = b.x - a.x;
  const dySeg = b.y - a.y;
  const segLen = Math.hypot(dxSeg, dySeg);
  const segSpeed = segLen / dtS;
  const sp0 = Math.hypot(v0x, v0y);
  const sp1 = Math.hypot(v1x, v1y);
  const bothStopped =
    segSpeed < 12 && sp0 < MOTION.STOP_SPEED_MS && sp1 < MOTION.STOP_SPEED_MS;
  const parkedJitter =
    segLen < 18 &&
    segSpeed < 4 &&
    (sp0 < MOTION.STOP_SPEED_MS || sp1 < MOTION.STOP_SPEED_MS);
  if (a.ground && b.ground && (bothStopped || parkedJitter)) {
    out.valid = true;
    out.x = a.x;
    out.y = a.y;
    out.altFt = a.altFt ?? b.altFt;
    out.ground = true;
    out.stopped = true;
    out.speedMs = 0;
    out.headingDeg = a.trackDeg ?? b.trackDeg ?? null;
    out.vertRateFpm = null;
    return out;
  }

  // Taxiway corner routing: if both fixes are on the ground and the straight
  // chord cuts across grass, follow the resolved taxiway polyline instead.
  if (a.ground && b.ground && resolveGroundPath) {
    const corner = resolveGroundPath(a, b);
    if (corner && corner.length >= 2) {
      const pt = samplePolylineInto(corner, u, polyScratch);
      out.x = pt.x;
      out.y = pt.y;
      out.headingDeg = pt.headingDeg;
      out.speedMs = pt.totalLen / dtS;
      out.stopped = false;
      out.ground = true;
      out.altFt = a.altFt ?? b.altFt;
      out.vertRateFpm = null;
      out.valid = true;
      return out;
    }
  }

  // Fritsch-Carlson monotone Hermite tangent clamping along the chord (b - a):
  // prevents deceleration overshoot / backward reversal when endpoint speeds
  // exceed 3 * segSpeed or oppose the segment direction.
  if (segLen > 1e-6) {
    const cx = dxSeg / segLen;
    const cy = dySeg / segLen;
    const m0 = v0x * cx + v0y * cy;
    const m1 = v1x * cx + v1y * cy;
    let c0 = Math.max(0, m0);
    let c1 = Math.max(0, m1);
    const alpha = c0 / segSpeed;
    const beta = c1 / segSpeed;
    const h2 = alpha * alpha + beta * beta;
    if (h2 > 9) {
      const tau = 3 / Math.sqrt(h2);
      c0 *= tau;
      c1 *= tau;
    }
    if (c0 !== m0) {
      const d = c0 - m0;
      v0x += d * cx;
      v0y += d * cy;
    }
    if (c1 !== m1) {
      const d = c1 - m1;
      v1x += d * cx;
      v1y += d * cy;
    }
  } else if (a.ground && b.ground) {
    v0x = 0;
    v0y = 0;
    v1x = 0;
    v1y = 0;
  }

  // Hermite cubica por eje con las velocidades de extremo: con
  // velocidades exactas reproduce hasta trayectorias cubicas (la
  // aceleracion constante sale exacta), y el avance a lo largo es
  // monotono para un avion que se mueve hacia adelante.
  const u2 = u * u;
  const u3 = u2 * u;
  const h00 = 2 * u3 - 3 * u2 + 1;
  const h10 = u3 - 2 * u2 + u;
  const h01 = -2 * u3 + 3 * u2;
  const h11 = u3 - u2;
  out.x = h00 * a.x + h10 * dtS * v0x + h01 * b.x + h11 * dtS * v1x;
  out.y = h00 * a.y + h10 * dtS * v0y + h01 * b.y + h11 * dtS * v1y;
  // Derivada (m/s): velocidad renderizada y rumbo.
  const d00 = 6 * u2 - 6 * u;
  const d10 = 3 * u2 - 4 * u + 1;
  const d01 = -6 * u2 + 6 * u;
  const d11 = 3 * u2 - 2 * u;
  const dvx = (d00 * a.x + d10 * dtS * v0x + d01 * b.x + d11 * dtS * v1x) / dtS;
  const dvy = (d00 * a.y + d10 * dtS * v0y + d01 * b.y + d11 * dtS * v1y) / dtS;
  const speed = Math.hypot(dvx, dvy);
  out.speedMs = speed;
  out.stopped = false;
  out.ground = u < 0.5 ? a.ground : b.ground;
  // Fase 19: en tierra la posicion se constriñe a la polilinea (ver
  // PLAYBACK.POLY_TOL_M): la proyeccion sobre el tramo queda dentro
  // de [a, b] y el desvio lateral se acota; si el constreñimiento
  // actuo, el rumbo es el del tramo (la derivada de la Hermite
  // apuntaba a traves de la esquina).
  let constrained = false;
  if (a.ground && b.ground) {
    const sx = b.x - a.x;
    const sy = b.y - a.y;
    const len2 = sx * sx + sy * sy;
    if (len2 > 1e-9) {
      let up = ((out.x - a.x) * sx + (out.y - a.y) * sy) / len2;
      const upClamped = Math.min(1, Math.max(0, up));
      if (upClamped !== up) constrained = true;
      up = upClamped;
      const px = a.x + sx * up;
      const py = a.y + sy * up;
      const lx = out.x - px;
      const ly = out.y - py;
      const ld = Math.hypot(lx, ly);
      if (ld > PLAYBACK.POLY_TOL_M) {
        const k = PLAYBACK.POLY_TOL_M / ld;
        out.x = px + lx * k;
        out.y = py + ly * k;
        constrained = true;
      } else {
        out.x = px + lx;
        out.y = py + ly;
      }
    }
  }
  if (constrained) {
    out.headingDeg = headingFromVel(b.x - a.x, b.y - a.y);
  } else if (speed > MOTION.HEADING_MIN_SPEED_MS) {
    out.headingDeg = headingFromVel(dvx, dvy);
  } else if (a.trackDeg != null && b.trackDeg != null) {
    // Casi quieto en el tramo: el rumbo interpola entre los tracks
    // por el arco corto, con la tasa que marcan los vecinos.
    out.headingDeg = norm360(a.trackDeg + motionAngleDelta(a.trackDeg, b.trackDeg) * u);
  } else {
    out.headingDeg = a.trackDeg ?? b.trackDeg ?? null;
  }
  // Altitud: Hermite con las velocidades verticales de extremo si
  // hay altitud en ambos; si falta una, manda la que haya.
  if (a.altFt != null && b.altFt != null) {
    const w0 = endpointVert(fixes, lo);
    const w1 = endpointVert(fixes, hi);
    out.altFt = h00 * a.altFt + h10 * dtS * w0 + h01 * b.altFt + h11 * dtS * w1;
    const dv = (d00 * a.altFt + d10 * dtS * w0 + d01 * b.altFt + d11 * dtS * w1) / dtS;
    out.vertRateFpm = out.ground ? null : dv * 60;
  } else {
    out.altFt = a.altFt ?? b.altFt;
    out.vertRateFpm = out.ground ? null : a.vrFpm ?? b.vrFpm ?? null;
  }
  out.valid = true;
  return out;
}
