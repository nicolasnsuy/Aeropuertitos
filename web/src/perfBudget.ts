// Presupuestos de rendimiento (Fase 12.2): la fase de rendimiento
// dedicada. El usuario reporto la app lenta en el navegador de la Pi
// (su pantalla principal) y en el iPad. Este modulo concentra, como
// logica pura y testeable, TODO lo que decide cuanto puede gastar la
// app en una GPU debil:
//
//  - la escalera de alivio del modo Automatico (nextAutoPerf): pasos
//    chicos y reversibles ANTES de bajar el escalon de calidad, con
//    permanencia minima (dwell) para no oscilar;
//  - la aplicacion de esos pasos sobre los parametros del escalon
//    (applyRelief);
//  - el escalon inicial segun senales del dispositivo
//    (initialAutoTier): una GPU clase Pi arranca en un escalon sano
//    en vez de arrancar alto y degradarse a la vista;
//  - la contabilidad de bytes de la cache de texturas de liveries
//    (textureBytes + TextureByteLedger): la cache principal de la
//    Fase 8.1 no tenia tope y cada livery FULL cuesta ~10 MB de GPU
//    con mipmaps; ahora el tope es en MB por escalon;
//  - el tipo PerfStats que alimenta el readout del panel y el
//    overlay ?perf=1.
//
// Los presupuestos por escalon viven en quality.ts (TierParams se
// extendio con lightPointScale, textureCacheMB y liverySideMaxPx).
import {
  stepDownTier,
  stepUpTier,
  TIER_PARAMS,
  type QualityTier,
  type TierParams,
} from "./quality";

// ---------- escalera de alivio automatica ----------
//
// Orden de alivio (de menos a mas visible), aplicado SOBRE el escalon
// vigente; recien agotada la escalera se baja el escalon (y se
// reinicia la escalera). Subir exige racha buena sostenida y una
// permanencia mayor, para que el sistema nunca oscile:
//  0: sin alivio (parametros del escalon tal cual);
//  1: DPR capado a 1,25 (menos fill-rate, casi invisible);
//  2: shadow map a 1024 como maximo;
//  3: tope de tiles de suelo a la mitad;
//  4: tope de modelos FULL a 6;
//  5: sombras apagadas + DPR a 1,0 + sprites de luz al 0,8.
export const MAX_RELIEF_LEVEL = 5;
export const RELIEF_STEP_DOWN_FPS = 25;
export const RELIEF_STEP_UP_FPS = 50;
export const RELIEF_MIN_DWELL_MS = 5000;
export const RELIEF_UP_DWELL_MS = 10000;
export const RELIEF_GOOD_WINDOWS_TO_STEP_UP = 3;

export interface AutoPerfState {
  tier: QualityTier;
  level: number;
  // Instante (ms, reloj del llamador) del ultimo cambio aplicado.
  lastChangeMs: number;
  // Ventanas buenas consecutivas (promedio sobre el umbral de subida).
  goodStreak: number;
}

export function initialAutoPerf(tier: QualityTier): AutoPerfState {
  return { tier, level: 0, lastChangeMs: 0, goodStreak: 0 };
}

// Un paso de la maquina de estados, evaluado por ventana de FPS (la
// ventana la arma App: 4 s de muestras de 1 s, como siempre).
//  - avgFps < 25: si paso la permanencia minima, baja UN paso (nivel
//    +1, o escalon -1 si la escalera se agoto). Sin permanencia, no
//    cambia nada (ni siquiera la racha: la ventana mala ya la corta).
//  - avgFps > 50: suma racha; con 3 ventanas buenas seguidas Y la
//    permanencia de subida cumplida, sube UN paso (nivel -1, o
//    escalon +1 si no hay alivio aplicado).
//  - en el medio: se queda y la racha se corta.
// Nunca sube de Alta, nunca baja de Baja, un solo paso por ventana.
export function nextAutoPerf(
  state: AutoPerfState,
  avgFps: number,
  nowMs: number
): AutoPerfState {
  if (!Number.isFinite(avgFps)) return { ...state, goodStreak: 0 };
  if (avgFps < RELIEF_STEP_DOWN_FPS) {
    if (nowMs - state.lastChangeMs < RELIEF_MIN_DWELL_MS) {
      return { ...state, goodStreak: 0 };
    }
    if (state.level < MAX_RELIEF_LEVEL) {
      return { tier: state.tier, level: state.level + 1, lastChangeMs: nowMs, goodStreak: 0 };
    }
    const tier = stepDownTier(state.tier);
    if (tier === state.tier) {
      return { ...state, goodStreak: 0 };
    }
    return { tier, level: 0, lastChangeMs: nowMs, goodStreak: 0 };
  }
  if (avgFps > RELIEF_STEP_UP_FPS) {
    const goodStreak = state.goodStreak + 1;
    if (
      goodStreak >= RELIEF_GOOD_WINDOWS_TO_STEP_UP &&
      nowMs - state.lastChangeMs >= RELIEF_UP_DWELL_MS
    ) {
      if (state.level > 0) {
        return { tier: state.tier, level: state.level - 1, lastChangeMs: nowMs, goodStreak: 0 };
      }
      const tier = stepUpTier(state.tier);
      if (tier !== state.tier) {
        return { tier, level: 0, lastChangeMs: nowMs, goodStreak: 0 };
      }
      return { ...state, goodStreak: 0 };
    }
    return { ...state, goodStreak };
  }
  return { ...state, goodStreak: 0 };
}

// Aplica el nivel de alivio sobre los parametros del escalon. Nivel 0
// devuelve el mismo objeto (sin asignar). Los pasos son acumulativos
// y cada uno solo puede REDUCIR gasto, nunca aumentarlo sobre el
// escalon (los min() lo garantizan: un escalon que ya viene mas bajo
// que el paso queda como esta).
export function applyRelief(params: TierParams, level: number): TierParams {
  const lv = Math.max(0, Math.min(MAX_RELIEF_LEVEL, Math.floor(level) || 0));
  if (lv === 0) return params;
  const out = { ...params };
  if (lv >= 1) out.pixelRatioCap = Math.min(out.pixelRatioCap, 1.25);
  if (lv >= 2 && out.shadowMapSize > 0) out.shadowMapSize = Math.min(out.shadowMapSize, 1024);
  if (lv >= 3) out.groundTileCap = Math.ceil(out.groundTileCap / 2);
  if (lv >= 4 && out.fullLodCap > 0) out.fullLodCap = Math.min(out.fullLodCap, 6);
  if (lv >= 5) {
    out.shadowMapSize = 0;
    out.aircraftShadows = false;
    out.pixelRatioCap = Math.min(out.pixelRatioCap, 1);
    out.lightPointScale = Math.min(out.lightPointScale, 0.8);
  }
  return out;
}

// Parametros efectivos que consume el renderer: el escalon resuelto
// con el alivio del modo automatico aplicado. Con un escalon manual
// (setting != auto) el alivio NO se aplica: la eleccion del usuario
// manda (App pasa level 0 en ese caso).
export function effectiveTierParams(tier: QualityTier, level: number): TierParams {
  return applyRelief(TIER_PARAMS[tier], level);
}

// ---------- escalon inicial por dispositivo ----------

export interface DeviceSignals {
  cores?: number | null;
  memoryGB?: number | null;
}

// Escalon inicial del modo Automatico segun senales baratas del
// dispositivo (sin benchmark: el arranque no puede esperar 1 s).
// Una Pi 4/5 expone 4 nucleos y poca RAM: arranca en Media como
// siempre, pero un dispositivo claramente debil (2 nucleos o 1 GB)
// arranca en Baja y la escalera sube sola si sobra. Nada arranca en
// Alta: subir es barato y silencioso, bajar a la vista es lo que el
// usuario reporto como problema.
export function initialAutoTier(signals: DeviceSignals): QualityTier {
  const cores = signals.cores ?? null;
  const mem = signals.memoryGB ?? null;
  if ((cores !== null && cores <= 2) || (mem !== null && mem <= 1)) return "baja";
  return "media";
}

// Lectura defensiva de las senales reales del navegador (la parte no
// pura: cualquier fallo cae a senales vacias y manda el default).
export function collectDeviceSignals(): DeviceSignals {
  try {
    const nav = (globalThis as { navigator?: { hardwareConcurrency?: number; deviceMemory?: number } }).navigator;
    return {
      cores: typeof nav?.hardwareConcurrency === "number" ? nav.hardwareConcurrency : null,
      memoryGB: typeof nav?.deviceMemory === "number" ? nav.deviceMemory : null,
    };
  } catch {
    return {};
  }
}

// ---------- contabilidad de bytes de texturas ----------

// Bytes de GPU de una textura RGBA8 con la cadena completa de
// mipmaps (x4/3). Redondea hacia arriba: el presupuesto prefiere
// pasarse de prudente.
export function textureBytes(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 0;
  return Math.ceil(width * height * 4 * (4 / 3));
}

// Libro LRU de bytes por clave: la cache de texturas lo usa para
// desalojar las entradas mas viejas hasta entrar en el presupuesto.
// El orden de Map es el de insercion; touch() reinserta al final
// (mas reciente). add() devuelve las claves desalojadas (sin incluir
// la recien agregada, que nunca se desaloja a si misma: si una sola
// textura supera el presupuesto, queda ella y el resto fuera).
export class TextureByteLedger {
  private entries = new Map<string, number>();
  private capBytes = Number.POSITIVE_INFINITY;
  totalBytes = 0;

  setCapMB(mb: number): string[] {
    this.capBytes = mb > 0 ? mb * 1024 * 1024 : Number.POSITIVE_INFINITY;
    return this.evictOverflow(null);
  }

  get capMB(): number {
    return this.capBytes === Number.POSITIVE_INFINITY
      ? Number.POSITIVE_INFINITY
      : this.capBytes / (1024 * 1024);
  }

  get size(): number {
    return this.entries.size;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  bytesOf(key: string): number {
    return this.entries.get(key) ?? 0;
  }

  touch(key: string): void {
    const b = this.entries.get(key);
    if (b === undefined) return;
    this.entries.delete(key);
    this.entries.set(key, b);
  }

  add(key: string, bytes: number): string[] {
    const prev = this.entries.get(key);
    if (prev !== undefined) {
      this.totalBytes -= prev;
      this.entries.delete(key);
    }
    this.entries.set(key, Math.max(0, bytes));
    this.totalBytes += Math.max(0, bytes);
    return this.evictOverflow(key);
  }

  remove(key: string): void {
    const b = this.entries.get(key);
    if (b === undefined) return;
    this.totalBytes -= b;
    this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
    this.totalBytes = 0;
  }

  private evictOverflow(protectKey: string | null): string[] {
    const evicted: string[] = [];
    if (this.totalBytes <= this.capBytes) return evicted;
    for (const key of [...this.entries.keys()]) {
      if (this.totalBytes <= this.capBytes) break;
      if (key === protectKey) continue;
      this.remove(key);
      evicted.push(key);
    }
    return evicted;
  }
}

// ---------- readout de rendimiento ----------

// Lo que el panel (y el overlay ?perf=1) muestran cada 1 s. fps y
// frameMs salen del medidor de App; drawCalls/triangles/textures/
// geometries salen de renderer.info del WebGL cuando esta activo
// (null en el motor 2D, donde no hay equivalente: se muestra "-").
// Fase 16: lightPointsDrawn cuenta los puntos de luz del aerodromo
// que el frustum dejo pasar este frame (la suma sobre los chunks
// visibles, ver viewCulling.ts) y aircraftUpdated/aircraftTotal
// muestran cuantos aviones recibieron actualizacion de nodo contra
// cuantos hay en escena: los dos ahorros del render guiado por la
// vista, visibles en la Pi.
export interface PerfStats {
  fps: number;
  frameMs: number;
  tier: QualityTier;
  reliefLevel: number;
  dpr: number;
  drawCalls: number | null;
  triangles: number | null;
  textures: number | null;
  geometries: number | null;
  lightPointsDrawn: number | null;
  aircraftUpdated: number | null;
  aircraftTotal: number | null;
}

// El flag ?perf=1 activa el overlay flotante con los mismos numeros,
// para que el usuario pueda leerlos sin abrir el panel y reportarlos.
export function perfOverlayEnabled(search: string): boolean {
  try {
    return new URLSearchParams(search).get("perf") === "1";
  } catch {
    return false;
  }
}
