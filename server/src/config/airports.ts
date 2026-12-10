export interface AirportConfig {
  icao: string;
  iata: string;
  name: string;
  lat: number;
  lon: number;
  elevationFt: number;
  adsbRadiusNm: number;
  timezone: string;
  // atis.info solo cubre EEUU (y un puñado de aeropuertos): en el resto
  // devuelve "No results found" para siempre. false = ni se consulta:
  // el feed queda en null sin reintentos eternos cada 60 s.
  atis?: boolean;
  // Retencion de senales viejas (ms) para aeropuertos con cobertura ADS-B
  // muy floja y aviones estacionados muchas horas (ej. SUMU: 24 h).
  retainOldSignalMs?: number;
}

// Para agregar un aeropuerto: sumar una entrada aca y generar su geometria con
//   node scripts/fetch-geometry.mjs <ICAO>
// El aeropuerto aparece solo en el selector de la UI.
export const AIRPORTS: AirportConfig[] = [
  {
    icao: "KIAD",
    iata: "IAD",
    name: "Washington Dulles Intl",
    lat: 38.9531,
    lon: -77.4565,
    elevationFt: 313,
    adsbRadiusNm: 25,
    timezone: "America/New_York",
  },
  {
    icao: "KDCA",
    iata: "DCA",
    name: "Washington National",
    lat: 38.8512,
    lon: -77.0402,
    elevationFt: 15,
    adsbRadiusNm: 25,
    timezone: "America/New_York",
  },
  {
    // Rama aeropuertos-bog-mvd: sin NASR (es solo EEUU); la iluminacion
    // sale del perfil declarado en web/src/lightingProfiles.ts.
    icao: "SKBO",
    iata: "BOG",
    name: "Bogotá El Dorado Intl",
    lat: 4.7016,
    lon: -74.1469,
    elevationFt: 8361,
    adsbRadiusNm: 25,
    timezone: "America/Bogota",
    atis: false,
  },
  {
    icao: "SUMU",
    iata: "MVD",
    name: "Montevideo Carrasco Intl",
    lat: -34.8384,
    lon: -56.0308,
    elevationFt: 105,
    // Cobertura ADS-B floja en Uruguay: a 25 nm solo se ven 2 aviones,
    // a 100 nm unos 5. Radio mayor para que el mapa no quede vacio.
    adsbRadiusNm: 100,
    timezone: "America/Montevideo",
    atis: false,
    retainOldSignalMs: 24 * 3600_000,
  },
];

export function getAirport(icao: string): AirportConfig | undefined {
  return AIRPORTS.find((a) => a.icao === icao.toUpperCase());
}
