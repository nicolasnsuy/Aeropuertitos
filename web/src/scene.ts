// Escena de un solo aeropuerto. Regional (IAD+DCA juntos) ya no existe:
// ?a=REGIONAL cae a KIAD. Los chips del panel usan esta lista hasta que
// llega /api/airports, para no mostrar un selector vacio.
export const DEFAULT_ICAO = "KIAD";
export const KNOWN_ICAOS = ["KIAD", "KDCA", "SKBO", "SUMU"] as const;
export type KnownIcao = (typeof KNOWN_ICAOS)[number];

export const PLACEHOLDER_AIRPORTS: { icao: KnownIcao; iata: string }[] = [
  { icao: "KIAD", iata: "IAD" },
  { icao: "KDCA", iata: "DCA" },
  { icao: "SKBO", iata: "BOG" },
  { icao: "SUMU", iata: "MVD" },
];

export function resolveSceneIcao(raw: string | null | undefined): string {
  const v = (raw ?? DEFAULT_ICAO).toUpperCase();
  if (v === "REGIONAL") return DEFAULT_ICAO;
  return (KNOWN_ICAOS as readonly string[]).includes(v) ? v : DEFAULT_ICAO;
}

export function isKnownIcao(icao: string): icao is KnownIcao {
  return (KNOWN_ICAOS as readonly string[]).includes(icao.toUpperCase());
}
