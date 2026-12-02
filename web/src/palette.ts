// Paleta de la vista de tinta (Fase 19): una sola fuente para el suelo, los
// edificios y el contorno. Los nombres siguen a PALETTES de groundLayer.
export const INK_LINE = "#2c3044";
export const INK_LINE_NIGHT = "#0d1020";

export const INK_DAY = {
  grass: "#a9b98a", forest: "#83a07a", water: "#7fb9bd", waterEdge: "#d5ece6", shallow: "#9dcfcb",
  parking: "#b9b6b4", road: "#9a9da6", roadDash: "rgba(255,255,255,0.75)",
  roadEdge: "rgba(255,255,255,0.6)", curb: "#e6dcc9",
  serviceRoad: "#c3bcb6", serviceRoadEdge: "rgba(255,255,255,0.85)",
  canopy: "#f3ead6", canopyEdge: "rgba(44,48,68,0.6)",
  parkingStripe: "rgba(255,255,255,0.6)",
  apron: "#ecd2b5", taxiway: "#8b92a1", taxiCenter: "#f2c230",
  runway: "#676e7e", runwayMark: "#fbf7ee",
  roof: "#f4ebd8", wall: "#ded2bd", wallDark: "#b9ad9a",
  island: "#79aea8", islandStripe: "#93c3b9", serviceMark: "#c9553f",
  label: "#2c3044", taxiLabel: "#4a4330", tree: "#6f8f68",
  airportName: "rgba(44,48,68,0.4)",
};

// Luz de la noche por canal (sRGB): los mismos colores del dia en indigo.
export const NIGHT_MUL: [number, number, number] = [0.42, 0.47, 0.66];

function nightOf(c: string): string {
  if (!c.startsWith("#")) return c.replace(/[\d.]+\)$/, (a) => `${(parseFloat(a) * 0.5).toFixed(2)})`);
  const n = parseInt(c.slice(1), 16);
  const ch = [n >> 16, (n >> 8) & 255, n & 255].map((v, i) => Math.round(v * NIGHT_MUL[i]));
  return `#${ch.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

export const INK_NIGHT = Object.fromEntries(
  Object.entries(INK_DAY).map(([k, v]) => [k, nightOf(v)])
) as typeof INK_DAY;

export const INK_ROOF = "#f4ebd8";
export const INK_ROOF_TERMINAL = "#f7efe0";
