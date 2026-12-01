// Tamanos reales por tipo de avion (largo y envergadura en metros) para
// dibujar las siluetas a escala en el mapa. Tipos comunes en IAD/DCA.
// Fallback por categoria ADS-B (A1..A6) cuando el tipo no esta en la tabla.
export interface AircraftSize {
  length: number;
  span: number;
}

export const AIRCRAFT_SIZES: Record<string, AircraftSize> = {
  A388: { length: 72.7, span: 79.8 },
  A346: { length: 75.4, span: 63.5 },
  B744: { length: 70.6, span: 64.4 },
  B78X: { length: 68.3, span: 60.1 },
  A359: { length: 66.8, span: 64.8 },
  B773: { length: 73.9, span: 64.8 },
  B772: { length: 63.7, span: 60.9 },
  B77L: { length: 63.7, span: 64.8 },
  B789: { length: 63.0, span: 60.1 },
  A333: { length: 58.8, span: 60.3 },
  A332: { length: 58.8, span: 60.3 },
  B788: { length: 56.7, span: 60.1 },
  B763: { length: 54.9, span: 47.6 },
  B762: { length: 48.5, span: 47.6 },
  B752: { length: 47.3, span: 38.0 },
  A321: { length: 44.5, span: 34.1 },
  A21N: { length: 44.5, span: 35.8 },
  B739: { length: 42.1, span: 35.9 },
  B738: { length: 39.5, span: 35.9 },
  B38M: { length: 39.5, span: 35.9 },
  BCS3: { length: 38.7, span: 35.1 },
  A320: { length: 37.6, span: 34.1 },
  A20N: { length: 37.6, span: 35.8 },
  CRJ9: { length: 36.2, span: 24.9 },
  E190: { length: 36.2, span: 28.7 },
  A223: { length: 35.1, span: 35.1 },
  A319: { length: 33.8, span: 34.1 },
  B737: { length: 33.6, span: 35.9 },
  CRJ7: { length: 32.5, span: 23.2 },
  E75L: { length: 31.7, span: 26.0 },
  E75S: { length: 31.7, span: 26.0 },
  E170: { length: 29.9, span: 26.0 },
  AT76: { length: 27.2, span: 27.1 },
  CRJ2: { length: 26.3, span: 21.2 },
};

// Tipos con 4 motores (para el detalle de motores de la silueta).
export const FOUR_ENGINE = new Set(["A388", "B744", "A346", "B748", "C17", "A400"]);

const CATEGORY_DEFAULTS: Record<string, AircraftSize> = {
  A1: { length: 11, span: 10 },
  A2: { length: 20, span: 18 },
  A3: { length: 32, span: 28 },
  A4: { length: 48, span: 42 },
  A5: { length: 64, span: 60 },
  A6: { length: 73, span: 80 },
};

export const GENERIC_SIZE: AircraftSize = { length: 36, span: 32 };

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
