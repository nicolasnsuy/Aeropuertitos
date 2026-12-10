// Tamanos reales por tipo de avion (largo y envergadura en metros) para
// dibujar las siluetas a escala en el mapa. Tipos comunes en IAD/DCA.
// Fallback por categoria ADS-B (A1..A6) cuando el tipo no esta en la tabla.
export interface AircraftSize {
  length: number;
  span: number;
  // Altura de cola real (m), para la deriva vertical del modelo pseudo 3D.
  tailHeight: number;
}

export const AIRCRAFT_SIZES: Record<string, AircraftSize> = {
  A339: { length: 63.7, span: 64.0, tailHeight: 17.4 },
  A338: { length: 58.8, span: 64.0, tailHeight: 17.4 },
  B748: { length: 76.3, span: 68.4, tailHeight: 19.4 },
  A388: { length: 72.7, span: 79.8, tailHeight: 24.1 },
  A346: { length: 75.4, span: 63.5, tailHeight: 17.8 },
  B744: { length: 70.6, span: 64.4, tailHeight: 19.4 },
  B78X: { length: 68.3, span: 60.1, tailHeight: 17.0 },
  A35K: { length: 73.8, span: 64.8, tailHeight: 17.1 },
  A359: { length: 66.8, span: 64.8, tailHeight: 17.1 },
  B77W: { length: 73.9, span: 64.8, tailHeight: 18.5 },
  B773: { length: 73.9, span: 64.8, tailHeight: 18.5 },
  B772: { length: 63.7, span: 60.9, tailHeight: 18.5 },
  B77L: { length: 63.7, span: 64.8, tailHeight: 18.5 },
  B789: { length: 63.0, span: 60.1, tailHeight: 17.0 },
  A333: { length: 58.8, span: 60.3, tailHeight: 17.4 },
  A332: { length: 58.8, span: 60.3, tailHeight: 17.4 },
  B788: { length: 56.7, span: 60.1, tailHeight: 17.0 },
  B764: { length: 61.4, span: 51.9, tailHeight: 16.8 },
  B763: { length: 54.9, span: 47.6, tailHeight: 15.9 },
  B762: { length: 48.5, span: 47.6, tailHeight: 15.9 },
  B753: { length: 54.4, span: 38.0, tailHeight: 13.6 },
  B752: { length: 47.3, span: 38.0, tailHeight: 13.6 },
  A321: { length: 44.5, span: 34.1, tailHeight: 11.8 },
  A21N: { length: 44.5, span: 35.8, tailHeight: 11.8 },
  B739: { length: 42.1, span: 35.9, tailHeight: 12.5 },
  B39M: { length: 42.2, span: 35.9, tailHeight: 12.3 },
  B738: { length: 39.5, span: 35.9, tailHeight: 12.5 },
  B38M: { length: 39.5, span: 35.9, tailHeight: 12.3 },
  B37M: { length: 35.6, span: 35.9, tailHeight: 12.3 },
  BCS3: { length: 38.7, span: 35.1, tailHeight: 11.5 },
  BCS1: { length: 35.0, span: 35.1, tailHeight: 11.5 },
  A221: { length: 35.0, span: 35.1, tailHeight: 11.5 },
  A320: { length: 37.6, span: 34.1, tailHeight: 11.8 },
  A20N: { length: 37.6, span: 35.8, tailHeight: 11.8 },
  B712: { length: 37.8, span: 28.4, tailHeight: 8.9 },
  CRJX: { length: 39.1, span: 26.2, tailHeight: 7.5 },
  CRJ9: { length: 36.2, span: 24.9, tailHeight: 7.5 },
  E295: { length: 41.5, span: 35.1, tailHeight: 10.9 },
  E195: { length: 38.6, span: 28.7, tailHeight: 10.6 },
  E290: { length: 36.2, span: 33.7, tailHeight: 10.9 },
  E190: { length: 36.2, span: 28.7, tailHeight: 10.6 },
  A223: { length: 35.1, span: 35.1, tailHeight: 11.5 },
  A319: { length: 33.8, span: 34.1, tailHeight: 11.8 },
  A318: { length: 31.4, span: 34.1, tailHeight: 12.6 },
  B737: { length: 33.6, span: 35.9, tailHeight: 12.5 },
  CRJ7: { length: 32.5, span: 23.2, tailHeight: 7.6 },
  E175: { length: 31.7, span: 26.0, tailHeight: 9.9 },
  E75L: { length: 31.7, span: 26.0, tailHeight: 9.9 },
  E75S: { length: 31.7, span: 26.0, tailHeight: 9.9 },
  E170: { length: 29.9, span: 26.0, tailHeight: 9.9 },
  E145: { length: 29.9, span: 20.0, tailHeight: 6.8 },
  E135: { length: 26.3, span: 20.0, tailHeight: 6.8 },
  DH8D: { length: 32.8, span: 28.4, tailHeight: 7.5 },
  DH8C: { length: 25.7, span: 27.4, tailHeight: 7.5 },
  AT76: { length: 27.2, span: 27.1, tailHeight: 7.7 },
  AT75: { length: 27.2, span: 27.1, tailHeight: 7.7 },
  AT72: { length: 27.2, span: 27.1, tailHeight: 7.7 },
  AT46: { length: 22.7, span: 24.6, tailHeight: 7.6 },
  AT45: { length: 22.7, span: 24.6, tailHeight: 7.6 },
  CRJ2: { length: 26.3, span: 21.2, tailHeight: 6.2 },
  GLF6: { length: 30.4, span: 30.4, tailHeight: 7.7 },
  GLF5: { length: 29.4, span: 28.5, tailHeight: 7.9 },
  CL60: { length: 20.9, span: 19.6, tailHeight: 6.3 },
  CL35: { length: 20.9, span: 21.0, tailHeight: 6.1 },
  C68A: { length: 18.9, span: 21.9, tailHeight: 6.4 },
  LJ45: { length: 17.7, span: 14.6, tailHeight: 4.3 },
  C56X: { length: 16.0, span: 17.2, tailHeight: 5.2 },
  E55P: { length: 15.6, span: 15.9, tailHeight: 5.1 },
  PC12: { length: 14.4, span: 16.3, tailHeight: 4.3 },
  C208: { length: 12.7, span: 15.9, tailHeight: 4.5 },
  C172: { length: 8.3, span: 11.0, tailHeight: 2.7 },
};

// Tipos con 4 motores (para el detalle de motores de la silueta).
export const FOUR_ENGINE = new Set(["A388", "B744", "A346", "B748", "C17", "A400"]);

const CATEGORY_DEFAULTS: Record<string, AircraftSize> = {
  A1: { length: 11, span: 10, tailHeight: 3.5 },
  A2: { length: 20, span: 18, tailHeight: 6 },
  A3: { length: 32, span: 28, tailHeight: 9 },
  A4: { length: 48, span: 42, tailHeight: 13 },
  A5: { length: 64, span: 60, tailHeight: 17 },
  A6: { length: 73, span: 80, tailHeight: 22 },
};

export const GENERIC_SIZE: AircraftSize = { length: 36, span: 32, tailHeight: 11 };

export function aircraftSize(
  type: string | null | undefined,
  category: string | null | undefined
): AircraftSize {
  if (type) {
    const hit = AIRCRAFT_SIZES[type.toUpperCase()];
    if (hit) return hit;
  }
  if (category) {
    const hit = CATEGORY_DEFAULTS[category.toUpperCase()];
    if (hit) return hit;
  }
  return GENERIC_SIZE;
}
