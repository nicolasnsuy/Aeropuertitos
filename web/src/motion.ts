// Modelo de movimiento con prediccion (Fase 13): reemplaza la
// interpolacion lineal entre los dos ultimos fixes ADS-B (el poll del
// servidor es cada 5 s), que dejaba la velocidad constante por tramos,
// con saltos visibles al acelerar/frenar (despegue y frenada tras el
// aterrizaje) y rumbos que saltaban en cada actualizacion.
//
// La idea, por avion:
//  - Cada fix alimenta un ESTIMADOR: velocidad (la reportada gs/track
//    si es sana; si discrepa mucho con la que sale de las posiciones,
//    manda la posicion), aceleracion a lo largo de la trayectoria
//    (filtrada pasabajos, con tope) y velocidad de giro (del cambio de
//    track entre fixes, filtrada y con tope: ~3°/s en el aire, menos
//    en tierra).
//  - Entre fixes se INTEGRA ese estado (posicion, velocidad que gira
//    con el giro estimado, altitud con la velocidad vertical filtrada)
//    en subpasos de hasta 0,5 s. La aceleracion y el giro decaen con
//    constantes de tiempo al extrapolar (nadie acelera para siempre)
//    y la extrapolacion se congela en un horizonte: pasado ese punto
//    se sostiene el ultimo estado predicho.
//  - Cuando llega un fix nuevo NO se teletransporta: la diferencia
//    entre lo que el usuario estaba viendo y el nuevo modelo se
//    guarda como una CORRECCION que decae exponencialmente
//    (tau ~1,25 s) sobre la salida. Las correcciones son invisibles.
//  - Detenido: si la velocidad reportada es ~0 en tierra, el avion se
//    ancla y se dibuja PERFECTAMENTE quieto (el jitter GPS de ±15 m
//    no lo hace vibrar). El anclaje de estacionados (parkedAnchor) y
//    la orientacion de stand corren DESPUES de este modelo, sobre su
//    salida, como siempre.
//
// Todo es puro y sin relojes propios: los tiempos entran por
// parametro (ms, reloj performance.now en la app). El estado es un
// objeto reutilizable por avion: el camino caliente (motionSample
// por frame) no asigna nada.

export const KT_TO_MS = 0.514444;

// Constantes del modelo (ver README Fase 13).
export const MOTION = {
  // Horizonte de extrapolacion: mas alla del ultimo fix + esto, la
  // posicion se sostiene (el manejo de datos viejos existente toma
  // el relevo cuando el avion desaparece del feed).
  HORIZON_S: 14,
  // Topes de aceleracion a lo largo de la trayectoria (m/s²): la
  // carrera de despegue y la frenada rondan 3-3,5; en crucero el
  // empuje apenas cambia la velocidad.
  ACCEL_MAX_GROUND_MS2: 3.6,
  ACCEL_MAX_AIR_MS2: 1.5,
  // Al extrapolar, aceleracion y giro decaen con estas constantes:
  // el empujon inicial no se proyecta infinito. Superan el intervalo
  // de poll (5 s) para no recortar la rotacion/aceleracion dentro
  // del propio intervalo (con tau = 8 el giro aplicaba solo ~74%
  // por intervalo y el rumbo quedaba atrasado en giros sostenidos).
  ACCEL_TAU_S: 8,
  TURN_TAU_S: 20,
  // Topes de velocidad de giro (deg/s): giro estandar en el aire,
  // mas conservador en tierra.
  TURN_MAX_GROUND_DEG_S: 2.5,
  TURN_MAX_AIR_DEG_S: 3.2,
  // Decaimiento de la correccion al llegar un fix (s).
  CORRECT_TAU_S: 1.25,
  // La correccion de RUMBO decae mucho mas rapido que la de posicion:
  // un error de rumbo se absorbe en ~0,6 s sin salto visible (el
  // modelo rota suave), y asi el rumbo no queda atrasado un intervalo
  // entero tras cada fix en los giros sostenidos.
  HEADING_TAU_S: 0.6,
  // Filtros pasabajos de las estimaciones (0..1 por fix).
  ACCEL_FILTER: 0.5,
  TURN_FILTER: 0.65,
  VERT_FILTER: 0.35,
  // Detenido: velocidad (m/s) bajo la cual, en tierra y con reporte
  // confiable, el avion se considera quieto (~1,75 kt).
  STOP_SPEED_MS: 0.9,
  // Reanudar: velocidad reportada sobre esto (~3,1 kt) o salir del
  // radio del ancla moviendose de verdad.
  RESUME_SPEED_MS: 1.6,
  RESUME_DIST_M: 22,
  // Vertical: banda muerta de velocidad vertical (ft/s, ~84 ft/min)
  // contra el ruido barometrico, y tope (ft/s).
  VERT_DEADBAND_FPS: 1.4,
  VERT_MAX_FPS: 55,
  // Bajo esta velocidad (m/s) la direccion de la velocidad es ruido:
  // el rumbo renderizado se sostiene.
  HEADING_MIN_SPEED_MS: 2.5,
  // Si la posicion implicada por un fix difiere de lo predicho en
  // mas de esto, es un fix fantasma o un avion nuevo: se reinicia
  // sin correccion (un fundido de kilometros seria peor que el salto).
  REINIT_DIST_M: 1200,
  // Guardia monotonica a lo largo de la trayectoria (Fase 15): en
  // tiempo real la prediccion se pasa hacia adelante y la correccion
  // al llegar el fix tiraba el avion HACIA ATRAS, a veces mas de lo
  // que avanzaba (la queja del usuario). Con la guardia, mientras el
  // avion se mueve hacia adelante (velocidad estimada sobre
  // GUARD_MIN_SPEED_MS), la posicion renderizada no retrocede a lo
  // largo de su direccion de avance mas de GUARD_TOL_M por muestra:
  // el componente lateral de la correccion se aplica entero y el de
  // a lo largo queda limitado, asi el corrimiento se absorbe como
  // una frenada mas seca (el avion "espera" a que el modelo lo
  // alcance) y el offset igual llega a cero, en una ventana apenas
  // mas larga. Los teletransportes (> REINIT_DIST_M) la saltan.
  GUARD_MIN_SPEED_MS: 3,
  GUARD_TOL_M: 0.05,
} as const;

const DEG = Math.PI / 180;

export interface MotionFix {
  x: number; // metros locales
  y: number;
  altFt: number | null;
  ground: boolean;
  gsKt: number | null; // velocidad reportada (nudos)
  trackDeg: number | null; // rumbo reportado
  vrFpm: number | null; // velocidad vertical reportada (ft/min)
}

export interface MotionState {
  has: boolean;
  // Ultimo fix aceptado (f*) y el anterior a ese (p*, para el
  // desplazamiento en dos fixes que desempata reportada vs segmento).
  fx: number; fy: number; fAlt: number | null; fAt: number;
  px: number; py: number; pAt: number; hasPrev: boolean;
  ground: boolean;
  // Estimaciones al tiempo del ultimo fix.
  vx: number; vy: number; // velocidad estimada (m/s)
  accS: number; // aceleracion a lo largo de la velocidad (m/s²)
  turnDeg: number; // velocidad de giro estimada (deg/s, + = a la derecha)
  vAlt: number; // velocidad vertical estimada (ft/s)
  lastTrackDeg: number | null; // ultimo rumbo usable
  slowCount: number; // fixes seguidos casi quieto (para parar sin gs)
  // Simulacion: estado cinematico base (sin la correccion).
  sx: number; sy: number; svx: number; svy: number;
  sAlt: number | null; sHeading: number | null; sAt: number;
  // Correccion que decae (diferencia con lo que se estaba viendo).
  ox: number; oy: number; oAlt: number; oHead: number; oAt: number;
  // Detenido: ancla.
  stopped: boolean;
  ax: number; ay: number; aAlt: number | null;
  // Guardia monotonica (Fase 15): ultima posicion que el usuario vio
  // (ya con la guardia aplicada). Se actualiza en cada muestra.
  gHas: boolean;
  gLastX: number; gLastY: number;
  // Fixes seguidos fuera del radio del ancla en direccion consistente
  // (para re-anclar solo ante desplazamiento persistente, no jitter).
  farCount: number; farDx: number; farDy: number;
}

export interface MotionSample {
  valid: boolean;
  x: number;
  y: number;
  headingDeg: number | null;
  altFt: number | null;
  speedMs: number;
  stopped: boolean;
  // Fase 15: el estado en tierra y la velocidad vertical suavizada
  // viajan en la muestra para que el muestreo con retraso
  // (playback.ts) alimente a los mismos consumidores (sets de
  // servicio, logica de estacionados, ficha) con la misma forma.
  ground: boolean;
  vertRateFpm: number | null;
  // Fase 19: la maniobra de pushback (departure.ts, post-proceso de
  // la muestra en la capa de tracks) marca la muestra mientras el
  // avion sale marcha atras de la puerta: los consumidores no
  // anclan al stand y el remolcador queda enganchado. Los
  // muestreadores (motion/playback) no la tocan: nace en false.
  pushback: boolean;
}

export function createMotionState(): MotionState {
  return {
    has: false,
    fx: 0, fy: 0, fAlt: null, fAt: 0,
    px: 0, py: 0, pAt: 0, hasPrev: false,
    ground: true,
    vx: 0, vy: 0, accS: 0, turnDeg: 0, vAlt: 0,
    lastTrackDeg: null, slowCount: 0,
    sx: 0, sy: 0, svx: 0, svy: 0,
    sAlt: null, sHeading: null, sAt: 0,
    ox: 0, oy: 0, oAlt: 0, oHead: 0, oAt: 0,
    stopped: false, ax: 0, ay: 0, aAlt: null,
    gHas: false, gLastX: 0, gLastY: 0,
    farCount: 0, farDx: 0, farDy: 0,
  };
}

export function createMotionSample(): MotionSample {
  return {
    valid: false, x: 0, y: 0, headingDeg: null, altFt: null,
    speedMs: 0, stopped: false, ground: true, vertRateFpm: null,
    pushback: false,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function norm360(deg: number): number {
  const d = deg % 360;
  return d < 0 ? d + 360 : d;
}

// Diferencia angular con signo de a hacia b, en (-180, 180].
export function motionAngleDelta(a: number, b: number): number {
  let d = (b - a) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

// Rumbo (0 = norte, horario) de un vector en el marco local (x este, y norte).
export function headingFromVel(vx: number, vy: number): number {
  return norm360(Math.atan2(vx, vy) / DEG);
}

function pushPrev(st: MotionState, fix: MotionFix, atMs: number): void {
  st.px = st.fx; st.py = st.fy; st.pAt = st.fAt; st.hasPrev = st.has;
  st.fx = fix.x; st.fy = fix.y; st.fAlt = fix.altFt; st.fAt = atMs;
  st.ground = fix.ground;
}

// Avanza la simulacion hasta toMs (con el tope del horizonte). Sin
// asignaciones. Si esta detenido, solo corre el reloj.
function integrate(st: MotionState, toMs: number): void {
  if (!st.has) return;
  if (st.stopped) {
    st.sAt = toMs;
    return;
  }
  const target = Math.min(toMs, st.fAt + MOTION.HORIZON_S * 1000);
  let guard = 0;
  while (st.sAt < target && guard++ < 400) {
    const dt = Math.min(0.5, (target - st.sAt) / 1000);
    if (dt <= 0) break;
    const age = (st.sAt - st.fAt) / 1000;
    const sp = Math.hypot(st.svx, st.svy);
    if (sp > 1e-6) {
      const aScale = Math.exp(-age / MOTION.ACCEL_TAU_S);
      const wScale = Math.exp(-age / MOTION.TURN_TAU_S);
      const ux = st.svx / sp, uy = st.svy / sp;
      const aS = st.accS * aScale;
      const wRad = st.turnDeg * wScale * DEG;
      // a = aS·u + w × v (centripeta: (vy, -vx) gira a la derecha).
      const ax = aS * ux + wRad * st.svy;
      const ay = aS * uy - wRad * st.svx;
      let nvx = st.svx + ax * dt;
      let nvy = st.svy + ay * dt;
      // Frenando en tierra la velocidad llega a cero, nunca a negativa.
      if (st.ground && aS < 0 && nvx * st.svx + nvy * st.svy < 0) {
        nvx = 0; nvy = 0;
      }
      st.svx = nvx; st.svy = nvy;
      st.sx += nvx * dt;
      st.sy += nvy * dt;
      if (Math.hypot(nvx, nvy) > MOTION.HEADING_MIN_SPEED_MS) {
        st.sHeading = headingFromVel(nvx, nvy);
      }
    }
    if (st.sAlt != null && !st.ground) st.sAlt += st.vAlt * dt;
    st.sAt += dt * 1000;
  }
}

function correctionDecay(st: MotionState, atMs: number): number {
  if (atMs <= st.oAt) return 1;
  return Math.exp(-((atMs - st.oAt) / 1000) / MOTION.CORRECT_TAU_S);
}

function headingDecay(st: MotionState, atMs: number): number {
  if (atMs <= st.oAt) return 1;
  return Math.exp(-((atMs - st.oAt) / 1000) / MOTION.HEADING_TAU_S);
}

// Lo que el usuario esta viendo en atMs segun el estado actual
// (simulacion + correccion), ANTES de incorporar un fix nuevo.
function renderedAt(st: MotionState, atMs: number): { x: number; y: number; alt: number | null; head: number | null } {
  const dec = correctionDecay(st, atMs);
  const decH = headingDecay(st, atMs);
  return {
    x: st.sx + st.ox * dec,
    y: st.sy + st.oy * dec,
    alt: st.sAlt != null ? st.sAlt + st.oAlt * dec : null,
    head: st.sHeading != null ? norm360(st.sHeading + st.oHead * decH) : null,
  };
}

// Velocidad medida del fix: la reportada (gs/track) si es sana; la
// de segmento (entre el fix anterior y este) si no. Los conflictos
// quieto/movimiento se resuelven a favor de la posicion solo cuando
// el movimiento es inequivoco (ver el cuerpo).
function measuredVelocity(
  st: MotionState,
  fix: MotionFix,
  dtSeg: number
): { x: number; y: number } | null {
  let seg: { x: number; y: number } | null = null;
  if (dtSeg >= 0.25) {
    seg = { x: (fix.x - st.fx) / dtSeg, y: (fix.y - st.fy) / dtSeg };
  }
  const repSpeed = fix.gsKt != null && Number.isFinite(fix.gsKt) ? fix.gsKt * KT_TO_MS : null;
  let rep: { x: number; y: number } | null = null;
  if (repSpeed != null) {
    if (repSpeed < 0.5) {
      rep = { x: 0, y: 0 };
    } else {
      let dir = fix.trackDeg;
      if (dir == null && seg && Math.hypot(seg.x, seg.y) > 1) dir = headingFromVel(seg.x, seg.y);
      if (dir == null) dir = st.lastTrackDeg;
      if (dir != null && Number.isFinite(dir)) {
        rep = { x: repSpeed * Math.sin(dir * DEG), y: repSpeed * Math.cos(dir * DEG) };
      }
    }
  }
  if (rep && seg) {
    const spRep = Math.hypot(rep.x, rep.y);
    const spSeg = Math.hypot(seg.x, seg.y);
    if (spRep < 0.5 && spSeg >= 0.5) {
      // La reportada dice quieto. El jitter GPS produce velocidades
      // de segmento de hasta ~8 m/s entre fixes: solo si el segmento
      // es INEQUIVOCAMENTE movimiento (> 12 m/s) manda la posicion.
      return spSeg > 12 ? seg : rep;
    }
    if (spSeg < 0.5 && spRep >= 0.5) {
      // Las posiciones dicen quieto y la reportada no: spike o dato
      // viejo de gs. Manda la posicion.
      return seg;
    }
    const diff = Math.hypot(rep.x - seg.x, rep.y - seg.y);
    if (diff > Math.max(20, 0.9 * spSeg)) return seg; // desacuerdo salvaje
    return rep; // reportada sana: es instantanea, la de segmento promedia
  }
  return rep ?? seg;
}

export function motionOnFix(st: MotionState, fix: MotionFix, atMs: number): void {
  if (!Number.isFinite(fix.x) || !Number.isFinite(fix.y)) return;
  const repSpeed = fix.gsKt != null && Number.isFinite(fix.gsKt) ? fix.gsKt * KT_TO_MS : null;

  // Primer fix: se siembra todo desde el (velocidad solo si viene
  // reportada con rumbo; si reporta ~0 en tierra, nace detenido).
  if (!st.has) {
    st.has = true;
    st.fx = fix.x; st.fy = fix.y; st.fAlt = fix.altFt; st.fAt = atMs;
    st.px = fix.x; st.py = fix.y; st.pAt = atMs; st.hasPrev = false;
    st.ground = fix.ground;
    if (repSpeed != null && repSpeed >= 0.5 && fix.trackDeg != null) {
      st.vx = repSpeed * Math.sin(fix.trackDeg * DEG);
      st.vy = repSpeed * Math.cos(fix.trackDeg * DEG);
    }
    st.sx = fix.x; st.sy = fix.y; st.svx = st.vx; st.svy = st.vy;
    st.sAlt = fix.altFt; st.sAt = atMs;
    st.sHeading = fix.trackDeg ?? (Math.hypot(st.vx, st.vy) > MOTION.HEADING_MIN_SPEED_MS ? headingFromVel(st.vx, st.vy) : null);
    st.lastTrackDeg = fix.trackDeg ?? st.sHeading;
    st.vAlt = !fix.ground && fix.vrFpm != null ? clamp(fix.vrFpm / 60, -MOTION.VERT_MAX_FPS, MOTION.VERT_MAX_FPS) : 0;
    if (fix.ground && repSpeed != null && repSpeed < MOTION.STOP_SPEED_MS) {
      st.stopped = true;
      st.farCount = 0;
      st.ax = fix.x; st.ay = fix.y; st.aAlt = fix.altFt;
      st.vx = 0; st.vy = 0; st.svx = 0; st.svy = 0;
    }
    st.oAt = atMs;
    return;
  }

  // Lo que el usuario ve AHORA con el modelo viejo: la continuidad
  // de la correccion se ancla aca.
  integrate(st, atMs);
  const rend = renderedAt(st, atMs);
  const dtSeg = (atMs - st.fAt) / 1000;
  const vMeas = measuredVelocity(st, fix, dtSeg);
  const speedMeas = vMeas ? Math.hypot(vMeas.x, vMeas.y) : repSpeed ?? Infinity;

  // --- Detenido: seguir quieto, reanudar o re-anclar ---
  if (st.stopped) {
    const distAnchor = Math.hypot(fix.x - st.ax, fix.y - st.ay);
    const resume =
      !fix.ground ||
      (repSpeed != null && repSpeed > MOTION.RESUME_SPEED_MS) ||
      (distAnchor > MOTION.RESUME_DIST_M && speedMeas > MOTION.STOP_SPEED_MS);
    if (!resume) {
      if (distAnchor > MOTION.RESUME_DIST_M) {
        // Fuera del radio: puede ser jitter grande (direcciones al
        // azar) o un desplazamiento real sin velocidad reportada
        // (remolque). Solo se re-ancla si el desplazamiento PERSISTE
        // en direccion consistente dos fixes seguidos; el jitter
        // nunca lo logra y el ancla queda clavada.
        const dx = fix.x - st.ax, dy = fix.y - st.ay;
        const prevMag = Math.hypot(st.farDx, st.farDy);
        const consistent =
          st.farCount > 0 && prevMag > 0 && (dx * st.farDx + dy * st.farDy) / (distAnchor * prevMag) > 0.5;
        st.farCount = consistent ? st.farCount + 1 : 1;
        st.farDx = dx; st.farDy = dy;
        if (st.farCount >= 2) {
          st.ax = fix.x; st.ay = fix.y; st.aAlt = fix.altFt;
          st.farCount = 0;
        }
      } else {
        st.farCount = 0;
      }
      pushPrev(st, fix, atMs);
      st.sx = st.ax; st.sy = st.ay; st.svx = 0; st.svy = 0; st.sAt = atMs;
      st.sAlt = st.aAlt;
      st.ox = rend.x - st.ax; st.oy = rend.y - st.ay;
      st.oAlt = rend.alt != null && st.aAlt != null ? rend.alt - st.aAlt : 0;
      st.oHead = 0; st.oAt = atMs;
      st.vx = 0; st.vy = 0; st.accS = 0; st.turnDeg = 0; st.vAlt = 0;
      if (fix.trackDeg != null) st.lastTrackDeg = fix.trackDeg;
      return;
    }
    st.stopped = false; // reanuda: sigue el camino normal de abajo
    st.farCount = 0;
  } else if (
    fix.ground &&
    speedMeas < MOTION.STOP_SPEED_MS &&
    (repSpeed != null || st.slowCount >= 1)
  ) {
    // --- Pasa a detenido: el ancla es el fix; la correccion lleva
    // lo renderizado hasta el ancla sin saltos. ---
    st.stopped = true;
    st.farCount = 0;
    st.ax = fix.x; st.ay = fix.y; st.aAlt = fix.altFt;
    pushPrev(st, fix, atMs);
    st.sx = st.ax; st.sy = st.ay; st.svx = 0; st.svy = 0; st.sAt = atMs;
    st.sAlt = st.aAlt;
    st.ox = rend.x - st.ax; st.oy = rend.y - st.ay;
    st.oAlt = rend.alt != null && st.aAlt != null ? rend.alt - st.aAlt : 0;
    st.oHead = 0;
    if (rend.head != null) st.sHeading = rend.head;
    st.oAt = atMs;
    st.vx = 0; st.vy = 0; st.accS = 0; st.turnDeg = 0; st.vAlt = 0;
    if (fix.trackDeg != null) st.lastTrackDeg = fix.trackDeg;
    st.slowCount = 0;
    return;
  }
  st.slowCount = speedMeas < MOTION.STOP_SPEED_MS ? st.slowCount + 1 : 0;

  // --- Estimaciones: aceleracion a lo largo y giro ---
  // La aceleracion a lo largo sale del cambio de MODULO de la
  // velocidad (en un giro a velocidad constante da ~0, como debe:
  // lo lateral lo lleva el giro, no la aceleracion).
  if (vMeas && dtSeg >= 0.25) {
    const spM = Math.hypot(vMeas.x, vMeas.y);
    const spPrev = Math.hypot(st.vx, st.vy);
    const aMax = fix.ground ? MOTION.ACCEL_MAX_GROUND_MS2 : MOTION.ACCEL_MAX_AIR_MS2;
    if (spM > 0.5 || spPrev > 0.5) {
      const aRaw = (spM - spPrev) / dtSeg;
      const aClamped = clamp(aRaw, -aMax * 1.5, aMax * 1.5);
      st.accS = clamp(st.accS + (aClamped - st.accS) * MOTION.ACCEL_FILTER, -aMax, aMax);
    } else {
      st.accS *= 0.5;
    }
    st.vx = vMeas.x; st.vy = vMeas.y;
  } else if (vMeas) {
    st.vx = vMeas.x; st.vy = vMeas.y;
  }

  const spNow = Math.hypot(st.vx, st.vy);
  let dirDeg: number | null = null;
  if (fix.trackDeg != null && Number.isFinite(fix.trackDeg)) dirDeg = fix.trackDeg;
  else if (spNow > MOTION.HEADING_MIN_SPEED_MS) dirDeg = headingFromVel(st.vx, st.vy);
  if (dirDeg != null && st.lastTrackDeg != null && dtSeg >= 0.25 && spNow > MOTION.HEADING_MIN_SPEED_MS) {
    const wMax = fix.ground ? MOTION.TURN_MAX_GROUND_DEG_S : MOTION.TURN_MAX_AIR_DEG_S;
    const wRaw = motionAngleDelta(st.lastTrackDeg, dirDeg) / dtSeg;
    const wClamped = clamp(wRaw, -wMax * 2, wMax * 2);
    st.turnDeg = clamp(st.turnDeg + (wClamped - st.turnDeg) * MOTION.TURN_FILTER, -wMax, wMax);
  } else if (spNow <= MOTION.HEADING_MIN_SPEED_MS) {
    st.turnDeg *= 0.5;
  }
  if (dirDeg != null && (spNow > MOTION.HEADING_MIN_SPEED_MS || !fix.ground)) {
    st.lastTrackDeg = dirDeg;
  }

  // --- Vertical ---
  if (fix.ground) {
    st.vAlt = 0;
  } else {
    let meas: number | null = null;
    if (fix.vrFpm != null && Number.isFinite(fix.vrFpm)) meas = fix.vrFpm / 60;
    else if (fix.altFt != null && st.fAlt != null && dtSeg >= 0.25) meas = (fix.altFt - st.fAlt) / dtSeg;
    if (meas != null) {
      st.vAlt = clamp(st.vAlt + (meas - st.vAlt) * MOTION.VERT_FILTER, -MOTION.VERT_MAX_FPS, MOTION.VERT_MAX_FPS);
      if (Math.abs(st.vAlt) < MOTION.VERT_DEADBAND_FPS) st.vAlt = 0;
    }
  }

  // --- Reset de la simulacion al fix, con correccion de continuidad ---
  pushPrev(st, fix, atMs);
  st.sx = fix.x; st.sy = fix.y;
  st.svx = st.vx; st.svy = st.vy;
  st.sAt = atMs;
  if (fix.altFt != null) st.sAlt = fix.altFt;
  const newHead = dirDeg ?? rend.head;
  if (newHead != null) st.sHeading = newHead;
  const offDist = Math.hypot(rend.x - st.sx, rend.y - st.sy);
  if (offDist > MOTION.REINIT_DIST_M) {
    // Fix fantasma o avion nuevo: sin correccion (fundir kilometros
    // seria peor). La simulacion ya quedo en el fix.
    st.ox = 0; st.oy = 0; st.oAlt = 0; st.oHead = 0;
  } else {
    st.ox = rend.x - st.sx;
    st.oy = rend.y - st.sy;
    st.oAlt = rend.alt != null && fix.altFt != null ? rend.alt - fix.altFt : 0;
    st.oHead = newHead != null && rend.head != null ? motionAngleDelta(newHead, rend.head) : 0;
  }
  st.oAt = atMs;
}

export function motionSample(st: MotionState, atMs: number, out: MotionSample): MotionSample {
  if (!st.has) {
    out.valid = false;
    st.gHas = false;
    return out;
  }
  integrate(st, atMs);
  const dec = correctionDecay(st, atMs);
  const decH = headingDecay(st, atMs);
  let cx = st.sx + st.ox * dec;
  let cy = st.sy + st.oy * dec;
  const speedEst = Math.hypot(st.svx, st.svy);
  // Guardia monotonica (Fase 15): ver MOTION.GUARD_*. Solo actua en
  // movimiento franco hacia adelante; detenido, rodaje lento y
  // teletransportes quedan fuera (y re-siembran la referencia).
  if (!st.stopped && st.gHas && speedEst > MOTION.GUARD_MIN_SPEED_MS) {
    const dx = cx - st.gLastX;
    const dy = cy - st.gLastY;
    if (Math.hypot(dx, dy) <= MOTION.REINIT_DIST_M) {
      const ux = st.svx / speedEst;
      const uy = st.svy / speedEst;
      const along = dx * ux + dy * uy;
      if (along < -MOTION.GUARD_TOL_M) {
        // Se recorta SOLO el retroceso a lo largo: la posicion queda
        // sobre la perpendicular por la referencia anterior (mas la
        // tolerancia), con el desplazamiento lateral intacto.
        const back = along + MOTION.GUARD_TOL_M;
        cx -= ux * back;
        cy -= uy * back;
      }
    }
  }
  st.gLastX = cx;
  st.gLastY = cy;
  st.gHas = true;
  out.valid = true;
  out.x = cx;
  out.y = cy;
  out.altFt = st.sAlt != null ? st.sAlt + st.oAlt * dec : null;
  out.headingDeg = st.sHeading != null ? norm360(st.sHeading + st.oHead * decH) : null;
  out.speedMs = speedEst;
  out.stopped = st.stopped;
  out.ground = st.ground;
  out.vertRateFpm = st.ground ? null : st.vAlt * 60;
  return out;
}
