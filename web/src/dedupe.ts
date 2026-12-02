// Supresion de duplicados del feed (Fase 19, item 3b): el mismo
// avion fisico puede aparecer DOS veces en el agregado ADS-B, con
// dos codigos distintos: su hex ICAO real (ADS-B directo) y una
// sombra TIS-B/MLAT que el proveedor deriva de radar/multilateracion
// (en el formato readsb de adsb.fi/adsb.lol el hex de esas sombras
// suele venir prefijado con "~" cuando la direccion no es ICAO, y
// cada registro trae ademas su tipo de fuente en el campo "type":
// adsb_icao, mlat, tisb_icao, tisb_trackfile...; el servidor lo
// pasa como srcType desde la Fase 19). Dibujadas, las dos copias
// son dos modelos superpuestos (la captura del usuario en modo
// retraso, donde la sombra ademas quedaba viva por el buffer).
//
// La regla no depende de las etiquetas, que varian por proveedor:
// dos tracks son el mismo avion si sus fixes COINCIDEN en posicion
// (<= COINCIDE_M) en todos los instantes recientes que comparten
// (al menos MIN_COMMON). Ante una pareja coincidente se suprime la
// de menor autoridad: hex con "~" pierde contra hex ICAO; fuente
// tisb pierde contra mlat y contra adsb_icao; sin callsign pierde
// contra con callsign; sin matricula pierde contra con matricula.
//
// Puro y barato: corre una vez por poll sobre los ultimos fixes de
// cada serie (no por frame), O(n^2) sobre ~140 aviones con pocas
// comparaciones por pareja.

export const DEDUPE = {
  // Radio de coincidencia entre fixes del mismo instante: la
  // sombra TIS-B/MLAT difiere del original por decenas de metros
  // como mucho; dos aviones reales en la misma calle guardan mas
  // distancia que esto entre centros... salvo en una cola pegada:
  // por eso la coincidencia exige TODOS los instantes comparados y
  // al menos 2 (una cola no mantiene a dos aviones a < 50 m en
  // todos los snapshots si uno avanza; y si estan detenidos en
  // stands vecinos, las posiciones difieren siempre igual: el
  // riesgo residual se acota exigiendo tambien que compartan
  // callsign cuando ambos lo traen, ver findShadowHexes).
  COINCIDE_M: 50,
  MIN_COMMON: 2,
  COMPARE_LAST: 4,
  // Los timestamps de dos series del mismo snapshot son el mismo
  // `now` del poll; la tolerancia cubre fusiones regionales.
  TIME_TOL_MS: 1500,
} as const;

export interface DedupeFix {
  x: number;
  y: number;
  atMs: number;
}

export interface DedupeEntry {
  hex: string;
  srcType: string | null;
  callsign: string | null;
  reg: string | null;
  fixes: readonly DedupeFix[];
}

// Menor numero = mas autoritativo (ese se queda).
export function authorityRank(e: DedupeEntry): number {
  let r = 0;
  if (e.hex.startsWith("~")) r += 100;
  const t = (e.srcType ?? "").toLowerCase();
  if (t === "adsb_icao") r += 0;
  else if (t === "adsb_other") r += 10;
  else if (t === "mlat") r += 20;
  else if (t === "adsc") r += 25;
  else if (t.startsWith("tisb")) r += 40;
  else if (t) r += 30;
  else r += 15; // sin tipo de fuente declarado
  if (!e.callsign) r += 8;
  if (!e.reg) r += 4;
  return r;
}

// Instantes recientes compartidos por dos series (de atras hacia
// adelante, hasta COMPARE_LAST): devuelve cuantas parejas se
// compararon y si todas coincidieron en posicion.
export function coincident(
  a: readonly DedupeFix[],
  b: readonly DedupeFix[]
): boolean {
  let i = a.length - 1;
  let j = b.length - 1;
  let compared = 0;
  while (i >= 0 && j >= 0 && compared < DEDUPE.COMPARE_LAST) {
    const dt = a[i].atMs - b[j].atMs;
    if (Math.abs(dt) <= DEDUPE.TIME_TOL_MS) {
      const d = Math.hypot(a[i].x - b[j].x, a[i].y - b[j].y);
      if (d > DEDUPE.COINCIDE_M) return false;
      compared++;
      i--;
      j--;
    } else if (dt > 0) {
      j--;
    } else {
      i--;
    }
  }
  return compared >= DEDUPE.MIN_COMMON;
}

// Devuelve el conjunto de hexes que son sombra de otro (a
// suprimir). Una pareja con callsigns distintos y ambos presentes
// NO es duplicado aunque coincida en posicion (dos aviones reales
// pegados en una cola comparten calle, no callsign).
export function findShadowHexes(entries: DedupeEntry[]): Set<string> {
  const shadows = new Set<string>();
  for (let i = 0; i < entries.length; i++) {
    if (shadows.has(entries[i].hex)) continue;
    for (let j = i + 1; j < entries.length; j++) {
      if (shadows.has(entries[j].hex)) continue;
      const a = entries[i];
      const b = entries[j];
      if (a.hex === b.hex) continue;
      if (a.callsign && b.callsign && a.callsign !== b.callsign) continue;
      if (!coincident(a.fixes, b.fixes)) continue;
      const ra = authorityRank(a);
      const rb = authorityRank(b);
      // Empate de autoridad: gana el hex lexicograficamente menor
      // (determinista entre polls).
      const shadow = ra > rb ? a : rb > ra ? b : a.hex > b.hex ? a : b;
      shadows.add(shadow.hex);
      if (shadow === a) break; // a ya es sombra: no sigue emparejando
    }
  }
  return shadows;
}
