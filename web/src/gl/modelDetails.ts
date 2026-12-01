// Detalles de modelo de la Fase 10: logica PURA (sin three, sin
// canvas) del tren de aterrizaje, los discos de helice y el diedro
// horneado en la geometria FULL. El constructor (aircraftModel.ts) y el
// renderer consumen estas reglas; los tests las cubren sin navegador.
//
//  - TREN: visible con el avion en tierra o por debajo de ~1.500 ft
//    barometricos; arriba de eso se asume retraido y se oculta. La
//    configuracion (ejes por bogie, ruedas, tren de fuselaje en
//    747/A380) sale de la familia y el tipo.
//  - HELICES: disco translucido girando cuando el avion se mueve o
//    vuela; en puerta (frio) se muestran las palas quietas en cruz.
//    Con los datos ADS-B disponibles no se puede distinguir "en puerta
//    con motores encendidos" de "frio" (la baliza de la app esta
//    siempre activa), asi que estacionado = frio.
import type { Family, ModelParams } from "./modelParams";

// Diedro horneado en la geometria FULL (grados): el ala sube hacia la
// punta y el estabilizador tambien, como en los aviones reales. El
// armado usa el mismo angulo para subir motores, winglets y luces de
// punta de ala a la altura local del ala.
export const WING_DIHEDRAL_DEG = 5;
export const HSTAB_DIHEDRAL_DEG = 6;

// ---------- tren de aterrizaje ----------

export const GEAR_ALT_LIMIT_FT = 1500;

// Regla de visibilidad del tren: en tierra siempre; en el aire, solo
// por debajo del limite (aproximacion, salida, circuitos). Sin dato de
// altitud se muestra: el trafico sin altitud cerca del aeropuerto casi
// siempre esta bajo, y un avion sin tren en final se nota mas que uno
// con tren de mas en altura.
export function gearVisible(ground: boolean, altFt: number | null | undefined): boolean {
  if (ground) return true;
  if (altFt == null) return true;
  return altFt < GEAR_ALT_LIMIT_FT;
}

export interface GearStation {
  kind: "nose" | "main" | "body";
  // Posicion de la pata en el marco del modelo (+X morro, Z lateral).
  x: number;
  z: number;
  // Ejes del bogie: 1 en angostos/regionales, 2 (4 ruedas) en widebody.
  axles: 1 | 2;
  wheelRadius: number;
  wheelWidth: number;
  // Altura del eje de la rueda (= wheelRadius: la rueda toca el suelo).
  axleY: number;
  // Altura hasta donde la pata se mete en el fuselaje
  // (= bellyClearance + penetracion: la panza queda apoyada igual que
  // sin tren, las ruedas tocan el plano del suelo).
  strutTopY: number;
}

export interface GearConfig {
  stations: GearStation[];
  mainWheelRadius: number;
  noseWheelRadius: number;
}

// Radio de rueda principal por familia (m): un 777 calza ~0,66, un
// A320 ~0,55, un CRJ ~0,46. La de morro es ~2/3 de la principal.
const MAIN_WHEEL_RADIUS: Record<Family, number> = {
  widebody: 0.62,
  narrowbody: 0.55,
  regional: 0.46,
  turboprop: 0.42,
  generic: 0.52,
};

// Tipos con trenes de fuselaje ademas de los principales de ala: el
// 747 lleva dos bogies centrales y el A380 tambien (simplificado:
// un par a cada lado de la linea central, de dos ejes como los
// principales).
const BODY_GEAR_TYPES = new Set(["B744", "B748", "A388"]);

export function gearConfigFor(p: ModelParams): GearConfig {
  const mainR = MAIN_WHEEL_RADIUS[p.family];
  const noseR = mainR * 0.68;
  const L = p.length;
  const R = p.fuselageRadius;
  const strutTopY = p.bellyClearance + R * 0.2;
  const mainAxles: 1 | 2 = p.family === "widebody" ? 2 : 1;
  const station = (
    kind: GearStation["kind"],
    x: number,
    z: number,
    axles: 1 | 2,
    wheelRadius: number
  ): GearStation => ({
    kind,
    x,
    z,
    axles,
    wheelRadius,
    wheelWidth: wheelRadius * 0.58,
    axleY: wheelRadius,
    strutTopY,
  });
  const stations: GearStation[] = [
    station("nose", 0.36 * L, 0, 1, noseR),
    station("main", -0.03 * L, R * 0.72, mainAxles, mainR),
    station("main", -0.03 * L, -R * 0.72, mainAxles, mainR),
  ];
  if (p.type && BODY_GEAR_TYPES.has(p.type)) {
    stations.push(
      station("body", -0.03 * L, R * 0.3, 2, mainR),
      station("body", -0.03 * L, -R * 0.3, 2, mainR)
    );
  }
  return { stations, mainWheelRadius: mainR, noseWheelRadius: noseR };
}

// ---------- discos de helice ----------

export type PropMode = "off" | "spin" | "blades";

// Estado del conjunto helice de un avion:
//  - "off": no es turbohelice, nada que mostrar.
//  - "spin": disco translucido (en el aire o rodando a mas de 1 kt).
//  - "blades": estacionado frio, palas quietas en cruz.
export function propMode(
  propellers: boolean,
  ground: boolean,
  speedKt: number | null | undefined
): PropMode {
  if (!propellers) return "off";
  if (!ground) return "spin";
  return (speedKt ?? 0) > 1 ? "spin" : "blades";
}
