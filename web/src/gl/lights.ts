// Luces de avion (Fase 8.1): patrones temporales PUROS de las luces que
// se ven en los modelos 3D (y la baliza nocturna del motor 2D). Todo es
// funcion del tiempo y de una fase por avion (hash del hex) para que la
// flota no parpadee al unisono. Sin three, sin canvas: testeable en node.
//
//  - Baliza anticollision (roja, arriba y abajo del fuselaje): pulso
//    suave tipo seno elevado, ~1 Hz. Encendida siempre (un avion con la
//    baliza prendida tiene motores en marcha o por arrancar).
//  - Strobes de punta de ala (blancos): doble destello corto cada ~1,2 s.
//    Solo con el avion en el aire o moviendose en tierra.
//  - Luces de navegacion (roja izquierda, verde derecha, blanca de
//    cola): fijas; de noche a plena intensidad, de dia tenues.

export const BEACON_PERIOD_S = 1.0;
export const STROBE_PERIOD_S = 1.2;
// Segundos dentro del ciclo de strobe en que cae cada destello y su ancho.
export const STROBE_FLASHES_S: readonly number[] = [0, 0.14];
export const STROBE_FLASH_WIDTH_S = 0.055;

// Fase determinista 0..1 a partir del hex del transponder (o cualquier
// id): mismo avion, misma fase, siempre.
export function phaseForId(id: string | null | undefined): number {
  const s = (id ?? "").toUpperCase();
  if (!s) return 0;
  let h = 2166136261; // FNV-1a
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

// Intensidad 0..1 de la baliza en el instante tSec: pulso suave que sube
// y baja una vez por periodo (nunca un corte seco).
export function beaconIntensity(tSec: number, phase01: number): number {
  const t = (((tSec / BEACON_PERIOD_S + phase01) % 1) + 1) % 1;
  const s = Math.sin(t * Math.PI * 2) * 0.5 + 0.5;
  return Math.pow(s, 3);
}

// La baliza se considera "prendida" para el punto rojo del motor 2D.
export function beaconLit(tSec: number, phase01: number): boolean {
  return beaconIntensity(tSec, phase01) > 0.45;
}

// Intensidad 0..1 del strobe: 1 solo durante los dos destellos cortos del
// ciclo, 0 el resto del tiempo.
export function strobeIntensity(tSec: number, phase01: number): number {
  const t = (((tSec / STROBE_PERIOD_S + phase01) % 1) + 1) % 1;
  const tt = t * STROBE_PERIOD_S;
  for (const f of STROBE_FLASHES_S) {
    if (tt >= f && tt <= f + STROBE_FLASH_WIDTH_S) return 1;
  }
  return 0;
}

// Los strobes van solo en el aire o rodando (en puerta molestarian y en
// la realidad quedan apagados).
export function strobesActive(ground: boolean, speedKt: number | null): boolean {
  if (!ground) return true;
  return (speedKt ?? 0) > 5;
}

// ---------- Visibilidad nocturna de los aviones (Fase 12.1, R2) ----------
// La noche de la Fase 12 quedo legible en el suelo, pero Nico reporto
// que "no se ven casi los vuelos en la pantalla": fuselajes oscuros
// (entorno a 0,5), charco chico y sprites de luces discretos. Estas
// constantes suben la presencia del AVION sin iluminar la escena:
// charco de floodlight mas grande y opaco bajo cada avion en tierra,
// realce de entorno solo en los materiales de los aviones y sprites
// de luces mas grandes de noche. Son valores puros: el harness de la
// Fase 12.1 los puntua como proxy (no renderiza WebGL).
export const NIGHT_VIS = {
  // Opacidad del charco aditivo bajo el avion en tierra (GL).
  glowOpacity: 0.62,
  // Diametro del charco como multiplo del mayor entre largo y
  // envergadura del modelo (antes 2,1 fijo en el renderer).
  glowDiameterFactor: 2.6,
  // Suma a envMapIntensity de los materiales de livery de noche
  // (sobre el base de cada material; de dia se restaura el base).
  fuselageEnvLift: 0.3,
  // Multiplicador de escala de los sprites de luces (nav, baliza,
  // strobes) de noche. De dia, 1.
  spriteScale: 1.35,
} as const;

// Factor de intensidad segun luz ambiente: las luces de navegacion se
// ven plenas de noche y tenues de dia; los strobes se ven siempre.
export function navFactor(night: boolean): number {
  return night ? 1 : 0.3;
}

export function strobeFactor(night: boolean): number {
  return night ? 1 : 0.6;
}
