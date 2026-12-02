// Modo de la vista (Fase 19). La vista de tinta es la de siempre; con
// ?clasico=1 se abre la app anterior hasta que la nueva quede probada.
// Fuera del navegador (tests) rige la clasica: sus reglas no cambian.
import type { LiveAircraft, LiveData } from "./types";

const params = typeof window === "undefined" ? null : new URLSearchParams(window.location.search);

export const INK = params !== null && params.get("clasico") !== "1";

// Vista reproducible: ?demo=1&view=<preset>&t=day|night.
export const DEMO = params?.get("demo") === "1";
export const DEMO_TIME: "dia" | "noche" = params?.get("t") === "night" ? "noche" : "dia";

// Centro (m, marco local de IAD) y escala (px por metro) de cada preset.
export const DEMO_PRESETS: Record<string, { cx: number; cy: number; scale: number }> = {
  field: { cx: 200, cy: -500, scale: 0.24 },
  terminal: { cx: 720, cy: -60, scale: 1.5 },
  ab: { cx: 1150, cy: -500, scale: 1.2 },
  cd: { cx: 900, cy: -860, scale: 1.2 },
  runway: { cx: 1770, cy: 120, scale: 1.2 },
  gate: { cx: 1150, cy: -470, scale: 6 },
};
export const DEMO_VIEW = DEMO ? DEMO_PRESETS[params?.get("view") ?? "field"] ?? DEMO_PRESETS.field : null;

// La foto grabada casi no trae aviones en puerta (apagan el transponder):
// la demo completa puertas con aviones SINTETICOS para juzgar el dibujo.
const FLEET = [
  ["UAL", "B739"], ["UAL", "E75L"], ["UAL", "A320"], ["UAL", "B772"], ["UAL", "CRJ7"],
  ["DLH", "A359"], ["UAL", "B38M"], ["AAL", "A319"], ["SWA", "B738"], ["DAL", "BCS1"],
];
const M_PER_DEG = 111194.93;

// En demo los aviones quedan quietos: la misma foto en cada poll.
export async function demoLive(): Promise<LiveData> {
  const raw = (await import("./fixtures/live-KIAD.json")).default as unknown as LiveData;
  const aircraft: LiveAircraft[] = raw.aircraft.map((a) => ({ ...a, speedKt: 0, vertRate: 0 }));
  const taken: [number, number][] = [];
  const list = (raw.stands?.list ?? []).map((s) => {
    const free = /^[A-DHZ]\d/.test(s.ref ?? "") &&
      taken.every(([x, y]) => Math.hypot(x - s.x, y - s.y) > 62);
    if (!free || taken.length >= 60) return s;
    const i = taken.length;
    taken.push([s.x, s.y]);
    const hex = `demo${i}`;
    const [airline, type] = FLEET[i % FLEET.length];
    const ac: LiveAircraft = {
      hex, callsign: `${airline}${100 + i}`, reg: null, type, desc: null, year: null, category: "A3",
      lat: raw.airport.lat + s.y / M_PER_DEG,
      lon: raw.airport.lon + s.x / (M_PER_DEG * Math.cos((raw.airport.lat * Math.PI) / 180)),
      altFt: null, ground: true, speedKt: 0, track: 0, vertRate: 0,
      squawk: null, seenSec: 0, stand: s.ref,
    };
    aircraft.push(ac);
    return { ...s, occupied: true, hex };
  });
  return { ...raw, aircraft, stands: raw.stands && { ...raw.stands, list } };
}
