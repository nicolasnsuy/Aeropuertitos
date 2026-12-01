export interface AirportConfig {
  icao: string;
  iata: string;
  name: string;
  lat: number;
  lon: number;
  adsbRadiusNm: number;
  timezone: string;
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
    adsbRadiusNm: 25,
    timezone: "America/New_York",
  },
  {
    icao: "KDCA",
    iata: "DCA",
    name: "Washington National",
    lat: 38.8512,
    lon: -77.0402,
    adsbRadiusNm: 25,
    timezone: "America/New_York",
  },
];

export function getAirport(icao: string): AirportConfig | undefined {
  return AIRPORTS.find((a) => a.icao === icao.toUpperCase());
}
