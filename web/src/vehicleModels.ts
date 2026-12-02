// Modelos de vehiculos de superficie (Fase 14): registro PURO y
// testeable. Hasta la Fase 13 los vehiculos de tierra eran casi todos
// la misma caja con otro color: el lounge, el remolcador, el tren de
// equipaje, el catering, el cisterna, la cinta, las camionetas y los
// autos de las rutas se leian iguales. Este modulo describe CADA tipo
// con sus dimensiones reales aproximadas, sus ruedas y su contorno
// cenital (2D), para que los dos motores dibujen el mismo vehiculo:
// WebGL construye la geometria 3D desde estas especificaciones
// (gl/vehicles.ts) y el motor 2D dibuja el contorno de aca.
// La logica de comportamiento (donde va cada vehiculo, cuando aparece,
// rutas y tiempos) NO vive aca: sigue en servicePlan.ts y lounges.ts,
// intacta. Esto es solo forma.

import type { ServiceKind } from "./servicePlan";

export type VehicleModelId =
  | "lounge"
  | "tug"
  | "baggageTug"
  | "baggageDolly"
  | "catering"
  | "fuel"
  | "belt"
  | "van"
  | "sedan"
  | "suv"
  | "bus";

// Clases del trafico de rutas (Fase 3): antes un unico auto generico.
export type RoadClass = "sedan" | "suv" | "bus";

export interface WheelSpec {
  x: number; // m desde el centro, + hacia el frente
  z: number; // m desde el centro, + hacia un lado (el constructor espeja)
  radius: number; // m
  width: number; // m
}

export interface BeltBoomSpec {
  lengthM: number;
  angleDeg: number;
  pivotM: number; // altura del pivote sobre el suelo
}

export interface VehicleModelSpec {
  id: VehicleModelId;
  label: string;
  lengthM: number;
  widthM: number;
  heightM: number; // altura total en estado normal de marcha
  wheels: WheelSpec[];
  // Contorno cenital en metros: [adelante, derecha] con el frente en
  // +X, poligono cerrado en orden perimetral. Es la identidad del tipo
  // en el motor 2D y la huella que el 3D respeta.
  outline: [number, number][];
  boom?: BeltBoomSpec; // solo la cinta transportadora
}

function axle(x: number, z: number, radius: number, width: number): WheelSpec[] {
  return [
    { x, z, radius, width },
    { x, z: -z, radius, width },
  ];
}

// El lounge clasico de Dulles (Plane Mate): cabina de 15 x 4,5 m (las
// constantes de lounges.ts mandan; el test las cruza) sobre chasis con
// ruedas grandes en las esquinas. El contorno lleva el frente chaflanado
// de la cabina de conduccion y es el mas largo de la flota.
const LOUNGE: VehicleModelSpec = {
  id: "lounge",
  label: "Mobile lounge (Plane Mate)",
  lengthM: 15,
  widthM: 4.5,
  heightM: 4.1, // piso de viaje 1,2 m + cabina ~2,9 m
  wheels: [
    ...axle(5.6, 1.95, 0.55, 0.42),
    ...axle(-5.6, 1.95, 0.55, 0.42),
  ],
  outline: [
    [-7.5, -2.25],
    [6.0, -2.25],
    [7.5, -1.2],
    [7.5, 1.2],
    [6.0, 2.25],
    [-7.5, 2.25],
  ],
};

// Remolcador de pushback: bajo, ancho y macizo (3,6 x 2,2 m), ruedas
// gruesas y barra de remolque hacia el tren de nariz (hacia -X: el
// tractor se ubica delante del avion mirando en su mismo rumbo).
const TUG: VehicleModelSpec = {
  id: "tug",
  label: "Remolcador de pushback",
  lengthM: 3.6,
  widthM: 2.2,
  heightM: 1.35,
  wheels: [
    ...axle(1.25, 0.92, 0.48, 0.36),
    ...axle(-1.25, 0.92, 0.48, 0.36),
  ],
  outline: [
    [-1.8, -1.1],
    [1.35, -1.1],
    [1.8, -0.92],
    [1.8, 0.92],
    [1.35, 1.1],
    [-1.8, 1.1],
  ],
};

// Tractor chico del tren de equipaje.
const BAGGAGE_TUG: VehicleModelSpec = {
  id: "baggageTug",
  label: "Tractor de equipaje",
  lengthM: 2.6,
  widthM: 1.4,
  heightM: 1.5,
  wheels: [
    ...axle(0.85, 0.6, 0.3, 0.22),
    ...axle(-0.85, 0.6, 0.3, 0.22),
  ],
  outline: [
    [-1.3, -0.7],
    [0.9, -0.7],
    [1.3, -0.52],
    [1.3, 0.52],
    [0.9, 0.7],
    [-1.3, 0.7],
  ],
};

// Dolly de equipaje con lona arqueada: mas ancho y alto que su tractor.
const BAGGAGE_DOLLY: VehicleModelSpec = {
  id: "baggageDolly",
  label: "Dolly de equipaje",
  lengthM: 2.7,
  widthM: 1.8,
  heightM: 1.95,
  wheels: [
    ...axle(0.95, 0.78, 0.3, 0.2),
    ...axle(-0.95, 0.78, 0.3, 0.2),
  ],
  outline: [
    [-1.35, -0.9],
    [1.35, -0.9],
    [1.35, 0.9],
    [-1.35, 0.9],
  ],
};

// Camion de catering: cabina adelante (escalon del contorno) y caja que
// sube con tijera hasta la altura de la puerta trasera del avion.
const CATERING: VehicleModelSpec = {
  id: "catering",
  label: "Camion de catering",
  lengthM: 7.6,
  widthM: 2.5,
  heightM: 3.3,
  wheels: [
    ...axle(2.9, 1.02, 0.46, 0.3),
    ...axle(-2.9, 1.02, 0.46, 0.3),
  ],
  outline: [
    [-3.8, -1.25],
    [2.7, -1.25],
    [3.8, -1.0],
    [3.8, 1.0],
    [2.7, 1.25],
    [-3.8, 1.25],
  ],
};

// Cisterna de combustible: tanque cilindrico (contorno redondeado),
// cabina adelante y gabinete de bomba lateral.
const FUEL: VehicleModelSpec = {
  id: "fuel",
  label: "Camion cisterna",
  lengthM: 7.4,
  widthM: 2.5,
  heightM: 2.95,
  wheels: [
    ...axle(2.75, 1.0, 0.46, 0.3),
    ...axle(-2.75, 1.0, 0.46, 0.3),
  ],
  outline: [
    [-3.7, -0.85],
    [-2.9, -1.25],
    [2.9, -1.25],
    [3.7, -0.85],
    [3.7, 0.85],
    [2.9, 1.25],
    [-2.9, 1.25],
    [-3.7, 0.85],
  ],
};

// Cinta transportadora: base baja y pluma inclinada que en planta se
// proyecta hacia adelante (el contorno en forma de flecha la delata).
// La pluma alcanza la altura de bodega de un narrowbody (~3,4 m).
const BELT: VehicleModelSpec = {
  id: "belt",
  label: "Cinta transportadora",
  lengthM: 6.4, // huella total: base + proyeccion de la pluma
  widthM: 1.6,
  heightM: 3.5, // extremo de la pluma
  wheels: [
    ...axle(1.05, 0.68, 0.33, 0.24),
    ...axle(-1.05, 0.68, 0.33, 0.24),
  ],
  outline: [
    [-1.7, -0.8],
    [1.0, -0.8],
    [1.0, -0.42],
    [4.7, -0.42],
    [4.7, 0.42],
    [1.0, 0.42],
    [1.0, 0.8],
    [-1.7, 0.8],
  ],
  boom: { lengthM: 5.4, angleDeg: 27, pivotM: 0.95 },
};

// Camioneta de servicio / follow-me: caja alta con frente inclinado.
const VAN: VehicleModelSpec = {
  id: "van",
  label: "Camioneta de servicio",
  lengthM: 5.2,
  widthM: 2.0,
  heightM: 2.05,
  wheels: [
    ...axle(1.75, 0.88, 0.4, 0.26),
    ...axle(-1.75, 0.88, 0.4, 0.26),
  ],
  outline: [
    [-2.6, -1.0],
    [2.05, -1.0],
    [2.6, -0.82],
    [2.6, 0.82],
    [2.05, 1.0],
    [-2.6, 1.0],
  ],
};

// Sedan: bajo, con los extremos afinados (capot y baul en planta).
const SEDAN: VehicleModelSpec = {
  id: "sedan",
  label: "Auto sedan",
  lengthM: 4.6,
  widthM: 1.8,
  heightM: 1.45,
  wheels: [
    ...axle(1.5, 0.76, 0.33, 0.22),
    ...axle(-1.5, 0.76, 0.33, 0.22),
  ],
  outline: [
    [-2.3, -0.72],
    [-1.5, -0.9],
    [1.5, -0.9],
    [2.3, -0.72],
    [2.3, 0.72],
    [1.5, 0.9],
    [-1.5, 0.9],
    [-2.3, 0.72],
  ],
};

// SUV / pickup: mas larga, ancha y ALTA que el sedan, con el escalon
// del capot marcado en el contorno.
const SUV: VehicleModelSpec = {
  id: "suv",
  label: "SUV / pickup",
  lengthM: 4.95,
  widthM: 1.98,
  heightM: 1.85,
  wheels: [
    ...axle(1.65, 0.84, 0.38, 0.26),
    ...axle(-1.65, 0.84, 0.38, 0.26),
  ],
  outline: [
    [-2.48, -0.99],
    [1.35, -0.99],
    [1.35, -0.8],
    [2.48, -0.8],
    [2.48, 0.8],
    [1.35, 0.8],
    [1.35, 0.99],
    [-2.48, 0.99],
  ],
};

// Bus / coach de rutas: el mas largo del trafico, caja alta y frente
// apenas chaflanado.
const BUS: VehicleModelSpec = {
  id: "bus",
  label: "Bus / coach",
  lengthM: 11,
  widthM: 2.55,
  heightM: 3.1,
  wheels: [
    ...axle(3.7, 1.02, 0.5, 0.34),
    ...axle(-3.7, 1.02, 0.5, 0.34),
  ],
  outline: [
    [-5.5, -1.27],
    [5.05, -1.27],
    [5.5, -1.05],
    [5.5, 1.05],
    [5.05, 1.27],
    [-5.5, 1.27],
  ],
};

export const VEHICLE_MODELS: Record<VehicleModelId, VehicleModelSpec> = {
  lounge: LOUNGE,
  tug: TUG,
  baggageTug: BAGGAGE_TUG,
  baggageDolly: BAGGAGE_DOLLY,
  catering: CATERING,
  fuel: FUEL,
  belt: BELT,
  van: VAN,
  sedan: SEDAN,
  suv: SUV,
  bus: BUS,
};

export const ALL_VEHICLE_MODEL_IDS = Object.keys(
  VEHICLE_MODELS
) as VehicleModelId[];

// Modelos que el WebGL construye en 3D. Sedan/SUV/bus son solo 2D: el
// trafico de rutas no existe en el motor WebGL (vive en App.tsx).
export const GL_VEHICLE_MODEL_IDS: VehicleModelId[] = [
  "lounge",
  "tug",
  "baggageTug",
  "baggageDolly",
  "catering",
  "fuel",
  "belt",
  "van",
];

// ---------- escala de los vehiculos segun el tamano de aviones ----------
//
// Fase 15: el ajuste "Tamano de aviones" (Fase 8.3: Real 1,0 / Grande
// 1,35 / Extra 1,7) no escalaba los vehiculos, y con los aviones en
// Grande los vehiculos de servicio y los autos quedaban enanos al
// lado. Ahora los vehiculos escalan con una fraccion del aumento del
// avion: la mitad. Real deja todo en 1,0; Grande da 1,175; Extra da
// 1,35. Es PARCIAL a proposito: el avion crece mas que el vehiculo,
// asi la pluma de la cinta y la caja del catering (que se ubican
// contra el avion sin escalar en servicePlan.ts) quedan siempre un
// poco por debajo de la puerta/bodega del avion dibujado, nunca
// atravesandolo. La escala se aplica sobre el ancla de suelo de cada
// vehiculo (su propio origen): las posiciones de ubicacion no cambian.
export const VEHICLE_SCALE_SHARE = 0.5;

export function vehicleScaleForAircraft(aircraftFactor: number): number {
  if (!Number.isFinite(aircraftFactor) || aircraftFactor <= 0) return 1;
  return 1 + (aircraftFactor - 1) * VEHICLE_SCALE_SHARE;
}

// ---------- correspondencia con los roles de servicio ----------

// Unidades que componen cada rol del set de servicio (servicePlan.ts):
// el tren de equipaje es tractor + dollys; el resto, una sola unidad.
export function serviceKindModels(kind: ServiceKind): VehicleModelId[] {
  switch (kind) {
    case "baggage":
      return ["baggageTug", "baggageDolly"];
    case "catering":
      return ["catering"];
    case "fuel":
      return ["fuel"];
    case "belt":
      return ["belt"];
  }
}

export function modelForServiceKind(kind: ServiceKind): VehicleModelId {
  return serviceKindModels(kind)[0];
}

// El remolcador de pushback y las camionetas que circulan no son roles
// del set: tienen su propio modelo.
export const PUSHBACK_MODEL: VehicleModelId = "tug";
export const APRON_VAN_MODEL: VehicleModelId = "van";
export const LOUNGE_MODEL: VehicleModelId = "lounge";

// ---------- trafico de rutas: clase por indice ----------

export const ROAD_CLASS_MODELS: Record<RoadClass, VehicleModelId> = {
  sedan: "sedan",
  suv: "suv",
  bus: "bus",
};

// Reparto determinista del trafico: 60% sedan, 30% SUV/pickup, 10% bus.
// Depende solo del indice de creacion, asi la flota no cambia entre
// frames ni entre recargas con la misma escena.
export function roadClassForIndex(i: number): RoadClass {
  const k = ((i % 10) + 10) % 10;
  if (k < 6) return "sedan";
  if (k < 9) return "suv";
  return "bus";
}

export function roadModelForIndex(i: number): VehicleModelId {
  return ROAD_CLASS_MODELS[roadClassForIndex(i)];
}

// ---------- tren de equipaje articulado ----------

// Cantidad de dollys del tren (2-4 segun la Fase 14) y la articulacion
// con la que el tren queda estacionado: cada dolly dobla unos grados
// respecto del de adelante, como queda un tren real al soltarlo. El
// tren de servicio no se mueve (se ubica junto al avion estacionado),
// asi que la articulacion se resuelve al ubicarlo, con esta misma
// matematica de cadena que usaria un seguimiento dinamico.
export const BAGGAGE_DOLLY_COUNT = 3;
export const BAGGAGE_CHAIN_ANGLES_DEG = [5, -4, 3];

export interface ChainPose {
  x: number;
  y: number;
  headingDeg: number;
}

export interface ChainLink {
  lengthM: number;
  angleDeg: number; // giro respecto de la unidad anterior
}

// Cadena articulada: dada la pose de la unidad guia (el tractor) y el
// largo de su cuerpo, devuelve la pose de cada unidad siguiente. El
// enganche delantero de cada unidad coincide con el enganche trasero
// de la anterior (ambos a media longitud del centro de cada unidad), y
// el rumbo de cada unidad es el de la anterior mas su angulo propio:
// con angulos en cero la cadena queda recta y alineada; con angulos,
// dobla como un tren de dollys.
export function articulateChain(
  head: ChainPose,
  headLengthM: number,
  links: ChainLink[]
): ChainPose[] {
  const out: ChainPose[] = [];
  let prev = head;
  let prevLen = headLengthM;
  for (const link of links) {
    const ph = (prev.headingDeg * Math.PI) / 180;
    // Enganche trasero de la unidad anterior.
    const hx = prev.x - Math.sin(ph) * (prevLen / 2);
    const hy = prev.y - Math.cos(ph) * (prevLen / 2);
    const headingDeg = prev.headingDeg + link.angleDeg;
    const h = (headingDeg * Math.PI) / 180;
    const pose: ChainPose = {
      x: hx - Math.sin(h) * (link.lengthM / 2),
      y: hy - Math.cos(h) * (link.lengthM / 2),
      headingDeg,
    };
    out.push(pose);
    prev = pose;
    prevLen = link.lengthM;
  }
  return out;
}

// Poses completas del tren de equipaje (tractor + dollys) para una
// pose del tractor: lo que los constructores de ambos motores ubican.
export function baggageTrainPoses(head: ChainPose): ChainPose[] {
  const links: ChainLink[] = [];
  for (let i = 0; i < BAGGAGE_DOLLY_COUNT; i++) {
    links.push({
      lengthM: VEHICLE_MODELS.baggageDolly.lengthM,
      angleDeg: BAGGAGE_CHAIN_ANGLES_DEG[i % BAGGAGE_CHAIN_ANGLES_DEG.length],
    });
  }
  return [head, ...articulateChain(head, VEHICLE_MODELS.baggageTug.lengthM, links)];
}

// Altura que alcanza el extremo de la pluma de la cinta (m): pivote +
// componente vertical del largo a su angulo.
export function beltBoomReachM(spec: VehicleModelSpec): number {
  if (!spec.boom) return 0;
  return (
    spec.boom.pivotM +
    spec.boom.lengthM * Math.sin((spec.boom.angleDeg * Math.PI) / 180)
  );
}

// Area del contorno cenital (m2), para distinguir siluetas en los tests
// y para cualquier consumidor que compare huellas.
export function outlineAreaM2(spec: VehicleModelSpec): number {
  let a = 0;
  const pts = spec.outline;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a / 2);
}
