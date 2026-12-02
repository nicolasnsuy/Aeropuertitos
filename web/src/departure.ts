// Maniobra de salida de puerta (Fase 19, item 1): un avion que
// estaba estacionado en un stand tiene que salir MARCHA ATRAS
// (pushback) como todos los aviones reales. Antes, al liberarse el
// ancla de detenido (Fase 13), el avion renderizado podia deslizarse
// hacia adelante con el morro hacia la terminal, porque los primeros
// fixes en movimiento del feed a menudo ya estan cerca de la
// taxilane y el modelo/globo de correccion lo arrastraba en linea
// recta desde el stand.
//
// Este modulo es un POST-PROCESO puro de la muestra renderizada
// (MotionSample), en la capa de tracks de App: corre igual sobre el
// predictor de tiempo real (motion.ts) y sobre el muestreo con
// retraso (playback.ts), y los dos motores consumen su salida. No
// toca posiciones si el avion no salio de un stand.
//
// Maquina de estados por avion:
//  - stopped en un stand (contexto presente): se ARMA con el stand
//    (punto, rumbo derivado de la Fase 12.1 y vector de empuje hacia
//    el punto de taxilane que ya calculo standOrientation.ts).
//  - el avion empieza a moverse: DECIDE (ventana corta) mirando la
//    direccion del desplazamiento real respecto del morro:
//      · si los datos ya retroceden (desplazamiento franco en
//        contra del morro), el feed trae el pushback: fase DATA,
//        se sigue la muestra tal cual y solo se marca pushback
//        mientras el avion sigue cerca del stand y lento (para el
//        remolcador y para no re-anclar).
//      · si los datos glisan hacia adelante (el bug) o la ventana
//        vence sin desplazamiento franco, se SINTETIZA: fase PUSH,
//        la posicion renderizada retrocede desde el punto del stand
//        hacia el punto de taxilane a PUSHBACK_SPEED_MS, con el
//        rumbo fijo en el del stand. Durante DECIDE la posicion
//        queda congelada en el punto de partida (la pausa real
//        entre "suelta frenos" y el empuje), asi el PUSH arranca
//        limpio desde el stand sin un salto previo.
//  - al completar la distancia de empuje (o si los datos se
//    escaparon lejos), fase BLEND: la diferencia con la muestra
//    viva decae exponencial (tau BLEND_TAU_S) hasta fundirse.
//  - si el avion se detiene de nuevo, se re-arma con el stand que
//    corresponda; si nunca estuvo en un stand, el modulo no actua.
//
// Sin asignaciones: el estado es un objeto por avion creado una vez
// y la funcion escribe sobre la muestra reutilizable.

import { headingDir } from "./parkedAnchor";
import type { MotionSample } from "./motion";

export const DEPARTURE = {
  // Velocidad del empuje sintetizado (~9 km/h: el rango real de un
  // pushback con remolcador es 3-5 kt).
  PUSHBACK_SPEED_MS: 2.5,
  // Ventana para decidir si el feed trae el pushback o se sintetiza.
  DECIDE_MS: 1500,
  // Desplazamiento minimo para juzgar la direccion (menos es ruido).
  DECIDE_MIN_DISP_M: 6,
  // |cos| minimo entre el desplazamiento y el eje del morro para
  // declararlo franco hacia adelante o hacia atras.
  DECIDE_DOT: 0.35,
  // Distancia de empuje si el stand no tiene punto de taxilane.
  DEFAULT_PUSH_M: 38,
  // La distancia de empuje (stand -> taxilane) se acota: taxilanes
  // muy lejanas no alargan la maniobra mas alla de lo plausible.
  MIN_PUSH_M: 15,
  MAX_PUSH_M: 160,
  // Fundido al terminar el empuje sintetizado.
  BLEND_TAU_S: 1.0,
  BLEND_DONE: 0.02,
  // Velocidad maxima a la que el fundido acorta la distancia con
  // la muestra viva (m/s): sin este tope, un offset grande se
  // cerraria en un salto visible.
  BLEND_MAX_SPEED_MS: 14,
  // En fase DATA el flag pushback dura mientras el avion este a
  // menos de esto del stand y por debajo de esta velocidad.
  DATA_ZONE_M: 110,
  DATA_MAX_SPEED_MS: 7,
  // Si durante el PUSH la muestra viva se escapa mas lejos que esto
  // de lo renderizado, los datos tomaron otro camino: se corta al
  // fundido en vez de perseguirlos marcha atras.
  ESCAPE_M: 180,
} as const;

// Contexto del stand donde el avion esta (o estaba) estacionado,
// en el marco de la escena. pushDx/pushDy es el vector UNITARIO de
// empuje: del punto del stand hacia el punto de taxilane (no es
// simplemente "atras del morro": con la guarda de giro de 180 de la
// orientacion derivada hay stands donde el taxilane queda hacia el
// frente del morro, y ahi el remolcador tira del avion hacia la
// calle igual).
export interface DepartureStand {
  x: number;
  y: number;
  headingDeg: number;
  pushDx: number;
  pushDy: number;
  distM: number;
}

export type DeparturePhase =
  | "idle"
  | "armed"
  | "decide"
  | "push"
  | "blend"
  | "data";

export interface DepartureState {
  phase: DeparturePhase;
  stand: DepartureStand | null;
  moveStartMs: number;
  pushStartMs: number;
  startX: number;
  startY: number;
  blendOx: number;
  blendOy: number;
  blendAtMs: number;
}

export function createDepartureState(): DepartureState {
  return {
    phase: "idle",
    stand: null,
    moveStartMs: 0,
    pushStartMs: 0,
    startX: 0,
    startY: 0,
    blendOx: 0,
    blendOy: 0,
    blendAtMs: 0,
  };
}

// Construye el contexto desde la orientacion derivada del stand
// (standOrientation.ts): el vector de empuje va del punto del stand
// al punto de taxilane; sin taxilane, hacia atras del morro la
// distancia por defecto.
export function departureStandFromOrientation(o: {
  standPt: [number, number];
  taxiPt: [number, number] | null;
  headingDeg: number;
}): DepartureStand {
  const [sx, sy] = o.standPt;
  if (o.taxiPt) {
    const dx = o.taxiPt[0] - sx;
    const dy = o.taxiPt[1] - sy;
    const d = Math.hypot(dx, dy);
    if (d >= 2) {
      return {
        x: sx,
        y: sy,
        headingDeg: o.headingDeg,
        pushDx: dx / d,
        pushDy: dy / d,
        distM: Math.min(
          DEPARTURE.MAX_PUSH_M,
          Math.max(DEPARTURE.MIN_PUSH_M, d)
        ),
      };
    }
  }
  const [hx, hy] = headingDir(o.headingDeg);
  return {
    x: sx,
    y: sy,
    headingDeg: o.headingDeg,
    pushDx: -hx,
    pushDy: -hy,
    distM: DEPARTURE.DEFAULT_PUSH_M,
  };
}

function startPush(st: DepartureState, nowMs: number): void {
  st.phase = "push";
  // El recorrido del empuje se mide desde que la fase arranca (la
  // pausa de decision no cuenta): el empuje nace en el punto del
  // stand, sin salto.
  st.pushStartMs = nowMs;
}

function finishToBlend(
  st: DepartureState,
  smp: MotionSample,
  endX: number,
  endY: number,
  nowMs: number
): void {
  st.blendOx = endX - smp.x;
  st.blendOy = endY - smp.y;
  st.blendAtMs = nowMs;
  st.phase = "blend";
}

// Aplica la maniobra sobre la muestra (la muta). standCtx es el
// contexto del stand donde el avion esta detenido AHORA (la capa de
// tracks lo calcula solo cuando la muestra esta detenida: por
// ocupacion en tiempo real y por cercania al punto del stand con
// retraso, ver App.tsx); en movimiento manda el contexto armado.
export function applyDeparture(
  st: DepartureState,
  smp: MotionSample,
  standCtx: DepartureStand | null,
  nowMs: number
): void {
  smp.pushback = false;
  if (!smp.valid || !smp.ground) {
    st.phase = "idle";
    st.stand = null;
    return;
  }

  if (smp.stopped) {
    // Un frame detenido en medio de la decision o del empuje es un
    // parpadeo del muestreador, no una llegada: la maniobra sigue.
    if (st.phase === "decide" || st.phase === "push") {
      smp.pushback = true;
      return;
    }
    // Detenido: si hay contexto de stand se arma (o se re-arma con
    // el stand nuevo). La muestra no se toca: el anclaje de
    // estacionados de los motores sigue mandando.
    if (standCtx) {
      st.stand = standCtx;
      st.phase = "armed";
    } else if (st.phase !== "armed") {
      st.phase = "idle";
      st.stand = null;
    }
    return;
  }

  // En movimiento.
  switch (st.phase) {
    case "armed": {
      if (!st.stand) {
        st.phase = "idle";
        return;
      }
      st.phase = "decide";
      st.moveStartMs = nowMs;
      st.startX = smp.x;
      st.startY = smp.y;
      // La pausa de decision: la posicion queda donde arranco (el
      // punto del stand, via la muestra detenida de hace un frame).
      smp.pushback = true;
      return;
    }
    case "decide": {
      const stand = st.stand!;
      const dx = smp.x - st.startX;
      const dy = smp.y - st.startY;
      const disp = Math.hypot(dx, dy);
      const [hx, hy] = headingDir(stand.headingDeg);
      const dot = disp > 1e-6 ? (dx * hx + dy * hy) / disp : 0;
      if (disp >= DEPARTURE.DECIDE_MIN_DISP_M && dot <= -DEPARTURE.DECIDE_DOT) {
        // El feed retrocede: pushback en los datos, no se duplica.
        st.phase = "data";
        smp.pushback = true;
        return;
      }
      const timedOut = nowMs - st.moveStartMs >= DEPARTURE.DECIDE_MS;
      if (timedOut && dot <= -0.1) {
        // Deriva franca hacia atras aunque corta (un pushback real
        // a 2 m/s recorre ~3 m en la ventana): tambien es dato.
        st.phase = "data";
        smp.pushback = true;
        return;
      }
      if (
        (disp >= DEPARTURE.DECIDE_MIN_DISP_M && dot >= DEPARTURE.DECIDE_DOT) ||
        timedOut
      ) {
        startPush(st, nowMs);
        // Cae a la fase push en esta misma llamada.
      } else {
        // Todavia sin evidencia: posicion congelada en el arranque.
        smp.x = st.startX;
        smp.y = st.startY;
        smp.headingDeg = stand.headingDeg;
        smp.pushback = true;
        return;
      }
      break;
    }
    case "data": {
      const stand = st.stand!;
      const dist = Math.hypot(smp.x - stand.x, smp.y - stand.y);
      smp.pushback =
        dist <= DEPARTURE.DATA_ZONE_M &&
        smp.speedMs <= DEPARTURE.DATA_MAX_SPEED_MS;
      if (!smp.pushback) {
        st.phase = "idle";
        st.stand = null;
      }
      return;
    }
    case "idle": {
      return;
    }
    default:
      break;
  }

  if (st.phase === "push") {
    const stand = st.stand!;
    const elapsed = Math.max(0, (nowMs - st.pushStartMs) / 1000);
    const d = DEPARTURE.PUSHBACK_SPEED_MS * elapsed;
    const endX = stand.x + stand.pushDx * stand.distM;
    const endY = stand.y + stand.pushDy * stand.distM;
    if (d >= stand.distM) {
      finishToBlend(st, smp, endX, endY, nowMs);
      // Cae al fundido en esta misma llamada.
    } else {
      const rx = stand.x + stand.pushDx * d;
      const ry = stand.y + stand.pushDy * d;
      if (Math.hypot(smp.x - rx, smp.y - ry) > DEPARTURE.ESCAPE_M) {
        finishToBlend(st, smp, rx, ry, nowMs);
      } else {
        smp.x = rx;
        smp.y = ry;
        smp.headingDeg = stand.headingDeg;
        smp.speedMs = DEPARTURE.PUSHBACK_SPEED_MS;
        smp.pushback = true;
        return;
      }
    }
  }

  if (st.phase === "blend") {
    const elapsedS = Math.max(0, (nowMs - st.blendAtMs) / 1000);
    let dec = Math.exp(-elapsedS / DEPARTURE.BLEND_TAU_S);
    // Tope de velocidad de cierre: si la muestra viva quedo muy
    // lejos (los fixes saltaron a la taxilane), la exponencial pura
    // cerraria decenas de metros en un frame. El offset restante
    // nunca baja mas rapido que BLEND_MAX_SPEED_MS desde el inicio
    // del fundido; la exponencial manda cuando pide menos.
    const total = Math.hypot(st.blendOx, st.blendOy);
    if (total > 1e-6) {
      const minDec = Math.max(
        0,
        (total - DEPARTURE.BLEND_MAX_SPEED_MS * elapsedS) / total
      );
      dec = Math.min(1, Math.max(dec, minDec));
    }
    if (dec < DEPARTURE.BLEND_DONE) {
      st.phase = "idle";
      st.stand = null;
      smp.pushback = false;
      return;
    }
    smp.x += st.blendOx * dec;
    smp.y += st.blendOy * dec;
    smp.pushback = true;
  }
}
