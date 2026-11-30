// Informacion de vuelo (origen/destino/estado) mas alla de lo que da ADS-B.
// En Fase 1 no hay una fuente tipo flysfo.com para IAD, asi que el proveedor
// por defecto no aporta datos. Si se define AEROAPI_KEY se usa FlightAware.
export interface FlightInfo {
  callsign: string;
  origin?: string;
  destination?: string;
  status?: string;
  gate?: string;
}

export interface FlightInfoProvider {
  name: string;
  getInfo(callsign: string): Promise<FlightInfo | null>;
}

export class NullFlightInfoProvider implements FlightInfoProvider {
  name = "none";
  async getInfo(): Promise<FlightInfo | null> {
    return null;
  }
}

export class AeroApiFlightInfoProvider implements FlightInfoProvider {
  name = "flightaware-aeroapi";
  constructor(private apiKey: string) {}
  async getInfo(callsign: string): Promise<FlightInfo | null> {
    try {
      const res = await fetch(
        `https://aeroapi.flightaware.com/aeroapi/flights/${encodeURIComponent(callsign)}`,
        { headers: { "x-apikey": this.apiKey, Accept: "application/json" } }
      );
      if (!res.ok) return null;
      const data: any = await res.json();
      const f = data?.flights?.[0];
      if (!f) return null;
      return {
        callsign,
        origin: f.origin?.code_iata ?? undefined,
        destination: f.destination?.code_iata ?? undefined,
        status: f.status ?? undefined,
        gate: f.gate_destination ?? f.gate_origin ?? undefined,
      };
    } catch {
      return null;
    }
  }
}

export function createFlightInfoProvider(): FlightInfoProvider {
  const key = process.env.AEROAPI_KEY;
  if (key) return new AeroApiFlightInfoProvider(key);
  return new NullFlightInfoProvider();
}
