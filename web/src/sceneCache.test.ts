import { describe, expect, it } from "vitest";
import { PlaybackBuffer } from "./playback";
import {
  createAirportMotionCache,
  restoreAirportMotion,
  snapshotStillFresh,
  stashAirportMotion,
} from "./sceneCache";

describe("cache de movimiento por aeropuerto", () => {
  it("guarda y restaura tracks y playback del mismo ICAO", () => {
    const cache = createAirportMotionCache<string>();
    const tracks = new Map([["abc", "ual"]]);
    const pb = new PlaybackBuffer();
    stashAirportMotion(cache, "KIAD", tracks, pb);
    const back = restoreAirportMotion(cache, "KIAD");
    expect(back.restored).toBe(true);
    expect(back.tracks).toBe(tracks);
    expect(back.playback).toBe(pb);
  });
  it("un aeropuerto nunca visto arranca vacio", () => {
    const cache = createAirportMotionCache<string>();
    const fresh = restoreAirportMotion(cache, "KDCA");
    expect(fresh.restored).toBe(false);
    expect(fresh.tracks.size).toBe(0);
  });
  it("un snapshot dentro del intervalo de poll no pide de nuevo", () => {
    expect(snapshotStillFresh(1_000, 5_000, 10)).toBe(true);
    expect(snapshotStillFresh(1_000, 12_000, 10)).toBe(false);
    expect(snapshotStillFresh(null, 5_000, 10)).toBe(false);
  });
});
