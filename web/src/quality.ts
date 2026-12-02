// Selectores de rendimiento (Fase 6): Calidad y Motor.
//
// El usuario reporto en la Pi: "uso bajo pero la interfaz es lenta". El
// diagnostico en codigo (ver README, Fase 6) apunto al loop de render sin
// tope de FPS, al shadow map WebGL re-renderizandose cada frame y a
// asignaciones por frame, no a la CPU del server. Estos selectores dan el
// control: Calidad ajusta pixelRatio, sombras, tope de FPS y resolucion de
// la textura de suelo; Motor elige el renderer (Automatico / 3D WebGL /
// Clasico 2D). Todo este modulo es logica pura y testeable; la aplicacion
// concreta vive en App.tsx (2D) y en gl/renderer.ts (WebGL).
//
// Persistencia: localStorage, claves aeropuertitos-calidad y
// aeropuertitos-motor. Cualquier fallo de storage cae al default sin
// romper (mismo patron defensivo que collection.ts).

export type QualityTier = "alta" | "media" | "baja";
export type QualitySetting = QualityTier | "auto";
export type MotorSetting = "auto" | "gl" | "2d";
export type EngineChoice = "gl" | "2d";

export const QUALITY_KEY = "aeropuertitos-calidad";
export const MOTOR_KEY = "aeropuertitos-motor";

export interface TierParams {
  // Tope de pixelRatio (devicePixelRatio efectivo del canvas).
  pixelRatioCap: number;
  // Tamanio del shadow map WebGL en px; 0 = sombras apagadas.
  shadowMapSize: number;
  // Tope de frames por segundo de los loops de render.
  fpsCap: number;
  // Lado largo maximo de la textura de suelo WebGL (px).
  groundTextureMaxPx: number;
  // Sombras proyectadas por los aviones (WebGL). En Baja van apagadas
  // junto con el shadow map.
  aircraftShadows: boolean;
  // Animacion de autos en el motor 2D.
  cars: boolean;
  // Vineta de nubes en el motor 2D.
  vignette: boolean;
  // Fase 8.1: tope de aviones con modelo FULL (perfil por familia y
  // texturas grandes) simultaneos en WebGL. -1 en Baja = ni el
  // seleccionado (SIMPLE forzado para todos).
  fullLodCap: number;
  // Fase 8.1: reflejos de entorno (environment map) en los fuselajes.
  envReflections: boolean;
  // Fase 8.1: strobes de punta de ala en WebGL.
  strobes: boolean;
  // Fase 8.2: tope de tiles de suelo de alta resolucion residentes en el
  // WebGL (LRU). 0 en Baja = tiles apagados, solo la textura base.
  groundTileCap: number;
  // Fase 8.3: tope de sets de vehiculos de servicio simultaneos junto a
  // aviones estacionados (WebGL). 0 en Baja = sin sets de servicio.
  serviceCap: number;
  // Fase 8.3: animacion de elevacion de la cabina de los mobile lounges
  // de IAD. En Baja los lounges circulan pero la cabina queda a altura
  // de viaje (sin subir/bajar al atracar).
  loungeRaise: boolean;
  // Fase 12.2: factor de tamano de los sprites de luz del aerodromo
  // (1 = el tamano de la Fase 10.1). La escalera de alivio del modo
  // automatico lo baja a 0,8 en su ultimo paso: menos overdraw.
  lightPointScale: number;
  // Fase 12.2: presupuesto en MB de la cache de texturas de liveries
  // (lateral + cola + emisivo nocturno, con mipmaps). La cache de la
  // Fase 8.1 no tenia tope y cada livery FULL cuesta ~10 MB de GPU.
  // Fase 17: los techos se re-apuntaron a iPad/PC (la Pi es solo el
  // servidor): 256 MB en Alta y 160 en Media, siempre con tope.
  textureCacheMB: number;
  // Fase 12.2: lado maximo de la textura lateral FULL por escalon.
  // Fase 17: 2048 en TODOS los escalones con FULL (Media tambien;
  // antes generaba a 1024). Baja no tiene FULL (fullLodCap -1) y
  // conserva 1024, sin uso.
  liverySideMaxPx: number;
}

export const TIER_PARAMS: Record<QualityTier, TierParams> = {
  alta: {
    // Fase 21: resolucion nativa de la pantalla.
    pixelRatioCap: 4,
    // Fase 17: sombras 4096 y tope de 120 fps (sigue a la pantalla:
    // ProMotion en iPad, monitores rapidos en PC; en una de 60 Hz
    // el vsync manda y queda en 60). Antes: 2048 y 60 (Fase 12.2,
    // pensado para un navegador debil que no existe: la Pi no
    // renderiza, es solo el servidor Coolify).
    shadowMapSize: 4096,
    fpsCap: 120,
    groundTextureMaxPx: 4096,
    aircraftShadows: true,
    cars: true,
    vignette: true,
    // Fase 17: 48 FULL simultaneos (antes 25): en la vista mas
    // cargada (~60 aviones) es en la practica todo avion visible.
    fullLodCap: 48,
    envReflections: true,
    strobes: true,
    groundTileCap: 40,
    serviceCap: 24,
    loungeRaise: true,
    lightPointScale: 1,
    textureCacheMB: 256,
    liverySideMaxPx: 2048,
  },
  media: {
    pixelRatioCap: 1.5,
    shadowMapSize: 1024,
    // Fase 17: Media pasa a 60 fps (antes 30): es el escalon del
    // iPad sostenido, y 30 se sentia como castigo, no como medio.
    fpsCap: 60,
    groundTextureMaxPx: 3072,
    aircraftShadows: true,
    cars: true,
    vignette: true,
    fullLodCap: 12,
    envReflections: true,
    strobes: true,
    groundTileCap: 20,
    serviceCap: 12,
    loungeRaise: true,
    lightPointScale: 1,
    textureCacheMB: 160,
    liverySideMaxPx: 2048,
  },
  baja: {
    pixelRatioCap: 1,
    shadowMapSize: 0,
    fpsCap: 30,
    groundTextureMaxPx: 2048,
    aircraftShadows: false,
    cars: false,
    vignette: false,
    fullLodCap: -1,
    envReflections: false,
    strobes: false,
    groundTileCap: 0,
    serviceCap: 0,
    loungeRaise: false,
    lightPointScale: 1,
    textureCacheMB: 48,
    liverySideMaxPx: 1024,
  },
};

export const TIER_ORDER: QualityTier[] = ["baja", "media", "alta"];
export const TIER_LABEL: Record<QualityTier, string> = {
  alta: "Alta",
  media: "Media",
  baja: "Baja",
};

export function stepDownTier(t: QualityTier): QualityTier {
  const i = TIER_ORDER.indexOf(t);
  return TIER_ORDER[Math.max(0, i - 1)];
}

export function stepUpTier(t: QualityTier): QualityTier {
  const i = TIER_ORDER.indexOf(t);
  return TIER_ORDER[Math.min(TIER_ORDER.length - 1, i + 1)];
}

// Calidad efectiva: el ajuste elegido, o el escalon que mantiene el modo
// automatico.
export function resolveTier(setting: QualitySetting, autoTier: QualityTier): QualityTier {
  return setting === "auto" ? autoTier : setting;
}

// Paso del modo automatico, evaluado sobre ventanas de 4 s de FPS medido:
//  - promedio < 25 fps: baja un escalon de inmediato y reinicia el
//    contador de ventanas buenas;
//  - promedio > 55 fps: suma una ventana buena; recien con DOS ventanas
//    buenas seguidas sube un escalon (histéresis anti-oscilacion);
//  - entre 25 y 55: se queda y reinicia el contador de buenas.
// Nunca sube de Alta ni baja de Baja.
export const AUTO_STEP_DOWN_FPS = 25;
export const AUTO_STEP_UP_FPS = 55;
export const AUTO_GOOD_WINDOWS_TO_STEP_UP = 2;

export interface AutoStep {
  tier: QualityTier;
  goodWindows: number;
}

export function nextAutoTier(
  current: QualityTier,
  avgFps: number,
  goodWindows: number
): AutoStep {
  if (!Number.isFinite(avgFps)) return { tier: current, goodWindows: 0 };
  if (avgFps < AUTO_STEP_DOWN_FPS) {
    return { tier: stepDownTier(current), goodWindows: 0 };
  }
  if (avgFps > AUTO_STEP_UP_FPS) {
    const g = goodWindows + 1;
    if (g >= AUTO_GOOD_WINDOWS_TO_STEP_UP) {
      return { tier: stepUpTier(current), goodWindows: 0 };
    }
    return { tier: current, goodWindows: g };
  }
  return { tier: current, goodWindows: 0 };
}

// Compuerta de FPS de los loops de render (fix Fase 6.1, funcion pura
// testeable): decide si este frame toca dibujar segun el tope del
// escalon. Dos garantias que el codigo inline no aseguraba:
//  - el PRIMER frame siempre dibuja (lastDrawMs <= 0: recien montado el
//    loop o recien cambiado el modo de vista/renderer, nunca se espera
//    un intervalo entero con la pantalla en blanco);
//  - un tope invalido (0 o negativo) significa "sin tope", nunca
//    "no dibujar jamas" (1000/0 = Infinity dejaria la compuerta
//    cerrada para siempre).
export function fpsGateAllows(lastDrawMs: number, nowMs: number, fpsCap: number): boolean {
  if (!(fpsCap > 0)) return true;
  if (!(lastDrawMs > 0)) return true;
  return nowMs - lastDrawMs >= 1000 / fpsCap - 1;
}

// Motor efectivo segun el selector y la disponibilidad real de WebGL:
//  - "2d": siempre el clasico, WebGL ni se inicializa;
//  - "gl": WebGL si esta disponible; si no, clasico (App muestra el aviso);
//  - "auto": igual que "gl" hoy (WebGL cuando se puede).
export function resolveEngine(motor: MotorSetting, webglAvailable: boolean): EngineChoice {
  if (motor === "2d") return "2d";
  return webglAvailable ? "gl" : "2d";
}

// ---------- persistencia ----------

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function defaultStorage(): StorageLike | null {
  try {
    return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
  } catch {
    return null;
  }
}

export function loadQualitySetting(
  storage: StorageLike | null = defaultStorage()
): QualitySetting {
  try {
    const raw = storage?.getItem(QUALITY_KEY);
    if (raw === "alta" || raw === "media" || raw === "baja" || raw === "auto") return raw;
  } catch {
    // storage bloqueado: default
  }
  return "auto";
}

export function saveQualitySetting(
  v: QualitySetting,
  storage: StorageLike | null = defaultStorage()
): void {
  try {
    storage?.setItem(QUALITY_KEY, v);
  } catch {
    // sin persistencia no pasa nada
  }
}

// ---------- tamano de aviones (Fase 8.3) ----------
//
// El usuario pidio aviones "un poquito mas grandes": a escala real se
// leen chicos (el ejemplo, Tiny SFO, exagera el tamanio para que se
// lean). Es un factor de DIBUJO solamente: no cambia posiciones,
// rumbos, ocupacion de stands ni rutas; si cambia todo lo que se
// deriva del tamanio dibujado (puerta del jet bridge, umbrales de LOD
// por largo proyectado, offset de etiquetas). Persistido aparte, en la
// misma seccion Rendimiento del panel.
export type AircraftSizeSetting = "real" | "grande" | "extra";

export const AIRCRAFT_SIZE_KEY = "aeropuertitos-aviones";
export const AIRCRAFT_SIZE_FACTORS: Record<AircraftSizeSetting, number> = {
  real: 1.0,
  grande: 1.35,
  extra: 1.7,
};
// Default Grande (1,35x): es lo que el usuario pidio explicitamente.
export const DEFAULT_AIRCRAFT_SIZE: AircraftSizeSetting = "grande";

export function aircraftSizeFactor(s: AircraftSizeSetting): number {
  return AIRCRAFT_SIZE_FACTORS[s] ?? AIRCRAFT_SIZE_FACTORS[DEFAULT_AIRCRAFT_SIZE];
}

export function loadAircraftSize(
  storage: StorageLike | null = defaultStorage()
): AircraftSizeSetting {
  try {
    const raw = storage?.getItem(AIRCRAFT_SIZE_KEY);
    if (raw === "real" || raw === "grande" || raw === "extra") return raw;
  } catch {
    // storage bloqueado: default
  }
  return DEFAULT_AIRCRAFT_SIZE;
}

export function saveAircraftSize(
  v: AircraftSizeSetting,
  storage: StorageLike | null = defaultStorage()
): void {
  try {
    storage?.setItem(AIRCRAFT_SIZE_KEY, v);
  } catch {
    // sin persistencia no pasa nada
  }
}

// ---------- suelo (Fase 12) ----------
//
// Modo de suelo de las texturas WebGL (base y tiles de detalle):
// "detallado" es el procedural propio enriquecido de la Fase 12;
// "satelital" compone fotografia de Esri World Imagery bajada en vivo
// por el proxy del server (con cache en la Pi) y cae a Detallado si la
// foto no esta disponible. El motor 2D siempre usa el procedural (ver
// README, Fase 12). Persistido como los demas ajustes.
export type GroundSetting = "detallado" | "satelital";

export const GROUND_KEY = "aeropuertitos-suelo";
export const DEFAULT_GROUND: GroundSetting = "detallado";

export function loadGroundSetting(
  storage: StorageLike | null = defaultStorage()
): GroundSetting {
  try {
    const raw = storage?.getItem(GROUND_KEY);
    if (raw === "detallado" || raw === "satelital") return raw;
  } catch {
    // storage bloqueado: default
  }
  return DEFAULT_GROUND;
}

export function saveGroundSetting(
  v: GroundSetting,
  storage: StorageLike | null = defaultStorage()
): void {
  try {
    storage?.setItem(GROUND_KEY, v);
  } catch {
    // sin persistencia no pasa nada
  }
}

// ---------- tiempo de reproduccion (Fase 15) ----------
//
// "real": el predictor de la Fase 13 extrapola desde el ultimo fix
// (con la guardia monotonica de la Fase 15). "retraso": se mira lo
// que paso hace 60 s con el buffer rodante de playback.ts, donde el
// muestreo interpola entre fixes conocidos y nada se pasa ni vuelve
// para atras. El default es tiempo real, como siempre.
export type TimeMode = "real" | "retraso";

export const TIME_MODE_KEY = "aeropuertitos-tiempo";
export const DEFAULT_TIME_MODE: TimeMode = "real";

export function loadTimeMode(
  storage: StorageLike | null = defaultStorage()
): TimeMode {
  try {
    const raw = storage?.getItem(TIME_MODE_KEY);
    if (raw === "real" || raw === "retraso") return raw;
  } catch {
    // storage bloqueado: default
  }
  return DEFAULT_TIME_MODE;
}

export function saveTimeMode(
  v: TimeMode,
  storage: StorageLike | null = defaultStorage()
): void {
  try {
    storage?.setItem(TIME_MODE_KEY, v);
  } catch {
    // sin persistencia no pasa nada
  }
}

export function loadMotor(storage: StorageLike | null = defaultStorage()): MotorSetting {
  try {
    const raw = storage?.getItem(MOTOR_KEY);
    if (raw === "auto" || raw === "gl" || raw === "2d") return raw;
  } catch {
    // default
  }
  return "auto";
}

export function saveMotor(
  v: MotorSetting,
  storage: StorageLike | null = defaultStorage()
): void {
  try {
    storage?.setItem(MOTOR_KEY, v);
  } catch {
    // idem
  }
}
