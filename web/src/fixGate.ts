// Puerta de cordura para fixes en tierra (Fase 40).
//
// El feed ADS-B/MLAT a veces entrega UN fix de posicion disparado
// (decenas de metros fuera de la calle, con el velocimetro reportando
// rodaje normal). Hasta la Fase 39 ese fix entraba tal cual al modelo
// de movimiento y al buffer con retraso: el modelo adopta la posicion
// nueva en ~2-3 s (la correccion de la Fase 13 decae con tau 1,25 s) y
// la Hermite del modo con retraso incluso sobrepasa el punto malo.
// Resultado medido sobre la geometria real de KIAD (ruta D->J): un
// fix perpendicular de 70 m sacaba el avion renderizado 68,7 m de su
// calle en tiempo real (error de rumbo 63°) y 95,7 m con retraso
// (rumbo 151-177°): el avion "en el pasto, cruzado" de la captura.
//
// La puerta corre en el UNICO punto de ingestion (el poll de App.tsx
// alimenta motion.ts y playback.ts con el mismo fix), solo para
// aviones en tierra, y juzga el fix contra el ultimo ACEPTADO:
//
//  - Desplazamientos chicos (<= MIN_JUMP_M) siempre entran: es la
//    banda de ruido GPS normal.
//  - Un desplazamiento mayor entra si lo explica la propia velocidad
//    reportada (la del fix anterior o la de este, la mayor) durante
//    el intervalo, con margen. En rodaje a 12 kt eso son ~50 m en
//    5 s: un salto lateral de 70 m no lo explica nadie.
//  - Si no lo explica, el fix queda SOSPECHOSO (no entra a ningun
//    consumidor) y se espera al siguiente: si el siguiente cae cerca
//    del sospechoso, el salto era real (readquisicion tras una
//    oclusion) y entra; si el siguiente vuelve a la trayectoria
//    plausible desde el ultimo aceptado, el sospechoso era un spike
//    y se descarta solo. Es el mismo patron de persistencia que el
//    re-anclaje de detenido de motion.ts (farCount).
//  - Sin fixes aceptados por mas de STALE_MS se acepta lo que venga
//    (la oclusion larga explica cualquier desplazamiento), y sin
//    velocidad reportada en alguno de los dos fixes no hay con que
//    contradecir: entra. La puerta mata spikes solitarios con
//    velocimetro sano, no fantasmas persistentes (eso es dedupe.ts).
//
// Puro y sin relojes: los tiempos entran por parametro, como motion.ts.
import { KT_TO_MS, type MotionFix } from "./motion";

export const FIX_GATE = {
  // Salto minimo para sospechar (m): el ruido GPS en tierra vive
  // muy por debajo de esto.
  MIN_JUMP_M: 45,
  // El fix siguiente a esta distancia (m) del sospechoso lo confirma
  // como desplazamiento real.
  CONFIRM_M: 35,
  // Sin aceptados por mas de esto (ms), el proximo fix entra si o si.
  STALE_MS: 30_000,
  // Margen de la cuenta de plausibilidad: distancia explicable =
  // vmax * dt + max(SLACK_M, SLACK_FRAC * vmax * dt), con vmax la
  // mayor velocidad reportada entre el ultimo aceptado y el nuevo.
  SLACK_M: 18,
  SLACK_FRAC: 0.35,
} as const;

export interface FixGateState {
  has: boolean;
  // Ultimo fix aceptado.
  lx: number;
  ly: number;
  lAt: number;
  lGsKt: number | null;
  lGround: boolean;
  // Sospechoso retenido a la espera de confirmacion.
  hasPend: boolean;
  pendX: number;
  pendY: number;
}

export function createFixGateState(): FixGateState {
  return {
    has: false,
    lx: 0, ly: 0, lAt: 0, lGsKt: null, lGround: true,
    hasPend: false, pendX: 0, pendY: 0,
  };
}

function accept(st: FixGateState, fix: MotionFix, atMs: number): boolean {
  st.has = true;
  st.lx = fix.x;
  st.ly = fix.y;
  st.lAt = atMs;
  st.lGsKt = fix.gsKt;
  st.lGround = fix.ground;
  st.hasPend = false;
  return true;
}

// true: el fix entra a los consumidores. false: queda retenido como
// sospechoso (el llamador no lo empuja ni al modelo ni al buffer).
export function gateFix(st: FixGateState, fix: MotionFix, atMs: number): boolean {
  if (!Number.isFinite(fix.x) || !Number.isFinite(fix.y)) return false;
  if (!st.has) return accept(st, fix, atMs);
  if (atMs - st.lAt > FIX_GATE.STALE_MS) return accept(st, fix, atMs);
  // La puerta es solo para rodaje: en el aire (o en la transicion)
  // manda el modelo, como siempre.
  if (!st.lGround || !fix.ground) return accept(st, fix, atMs);

  const dist = Math.hypot(fix.x - st.lx, fix.y - st.ly);
  if (dist <= FIX_GATE.MIN_JUMP_M) return accept(st, fix, atMs);

  // Confirmacion: el fix nuevo cae cerca del sospechoso retenido,
  // el "salto" era el avion de verdad (readquisicion).
  if (st.hasPend && Math.hypot(fix.x - st.pendX, fix.y - st.pendY) <= FIX_GATE.CONFIRM_M) {
    return accept(st, fix, atMs);
  }

  const repPrev = st.lGsKt != null && Number.isFinite(st.lGsKt) ? st.lGsKt * KT_TO_MS : null;
  const repNew = fix.gsKt != null && Number.isFinite(fix.gsKt) ? fix.gsKt * KT_TO_MS : null;
  if (repPrev != null && repNew != null) {
    const vmax = Math.max(repPrev, repNew);
    const dt = Math.max(0, (atMs - st.lAt) / 1000);
    const allow = vmax * dt + Math.max(FIX_GATE.SLACK_M, FIX_GATE.SLACK_FRAC * vmax * dt);
    if (dist <= allow) return accept(st, fix, atMs);
  }
  // Sin velocimetro en alguno de los dos no hay contradiccion
  // posible: entra (limitacion documentada en la cabecera).
  if (repPrev == null || repNew == null) return accept(st, fix, atMs);

  st.hasPend = true;
  st.pendX = fix.x;
  st.pendY = fix.y;
  return false;
}
