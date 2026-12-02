import { describe, expect, it } from "vitest";
import {
  GHOST_MUTE_ALPHA,
  STAND_CLUSTER_PAD_M,
  ghostMuteZones,
} from "./ghostMute";
import type { GeoFeature } from "./types";

function feat(kind: string, path: [number, number][], polygon = false): GeoFeature {
  return { kind, ref: null, name: null, width: null, path, polygon };
}

describe("ghostMuteZones", () => {
  it("el alfa queda en la banda pedida (0,3-0,45)", () => {
    expect(GHOST_MUTE_ALPHA).toBeGreaterThanOrEqual(0.3);
    expect(GHOST_MUTE_ALPHA).toBeLessThanOrEqual(0.45);
  });

  it("los poligonos de plataforma pasan tal cual", () => {
    const apron: [number, number][] = [[0, 0], [100, 0], [100, 80], [0, 80]];
    const zones = ghostMuteZones([feat("apron", apron, true)]);
    expect(zones).toEqual([apron]);
  });

  it("pistas y taxiways nunca generan zona", () => {
    const zones = ghostMuteZones([
      feat("runway", [[0, 0], [500, 0], [500, 45], [0, 45]], true),
      feat("taxiway", [[0, 0], [300, 0]]),
    ]);
    expect(zones).toEqual([]);
  });

  it("una fila de stands es UN rectangulo acolchado", () => {
    const feats = [0, 30, 60].map((x) => feat("parking_position", [[x, 100]]));
    const zones = ghostMuteZones(feats);
    expect(zones.length).toBe(1);
    const z = zones[0];
    expect(z[0]).toEqual([-STAND_CLUSTER_PAD_M, 100 - STAND_CLUSTER_PAD_M]);
    expect(z[2]).toEqual([60 + STAND_CLUSTER_PAD_M, 100 + STAND_CLUSTER_PAD_M]);
  });

  it("stands lejanos forman clusters separados; el solitario, su cuadrado", () => {
    const feats = [
      feat("parking_position", [[0, 0]]),
      feat("parking_position", [[40, 0]]),
      feat("parking_position", [[900, 900]]),
    ];
    const zones = ghostMuteZones(feats);
    expect(zones.length).toBe(2);
  });
});
