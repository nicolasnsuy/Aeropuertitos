// Aviones recordados (Fase 22): el server guarda los que apagaron el
// transponder en la puerta. Aca se vuelven aviones quietos mas.
import type { LiveAircraft, LiveData } from "./types";

const M_PER_DEG = 6371000 * (Math.PI / 180);

// Los recordados que el feed en vivo no trae, como aviones del feed.
export function rememberedAircraft(live: LiveData): LiveAircraft[] {
  const heard = new Set(live.aircraft.map((a) => a.hex));
  const { lat, lon } = live.airport;
  return (live.parked ?? []).filter((p) => !heard.has(p.hex)).map((p) => ({
    hex: p.hex, callsign: p.callsign, reg: p.reg, type: p.type, desc: p.desc, year: p.year, category: p.category,
    lat: lat + p.y / M_PER_DEG,
    lon: lon + p.x / (M_PER_DEG * Math.cos((lat * Math.PI) / 180)),
    altFt: null, ground: true, speedKt: 0, track: p.heading, vertRate: 0, squawk: null,
    seenSec: Math.max(0, Math.round((live.now - p.lastHeardAt) / 1000)),
    stand: p.stand, remembered: true,
  }));
}
