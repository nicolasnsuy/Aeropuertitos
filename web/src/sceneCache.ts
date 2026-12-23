// Cache por aeropuerto de tracks y buffer de retraso. Al cambiar de
// escena no se tira el estado: al volver se restaura el mismo Map y
// el mismo PlaybackBuffer (posiciones en el marco local de ESE campo).
import { PlaybackBuffer } from "./playback";

export interface AirportMotionCache<T> {
  tracks: Map<string, Map<string, T>>;
  playback: Map<string, PlaybackBuffer>;
}

export function createAirportMotionCache<T>(): AirportMotionCache<T> {
  return { tracks: new Map(), playback: new Map() };
}

export function stashAirportMotion<T>(
  cache: AirportMotionCache<T>,
  icao: string,
  tracks: Map<string, T>,
  playback: PlaybackBuffer
): void {
  cache.tracks.set(icao, tracks);
  cache.playback.set(icao, playback);
}

export function restoreAirportMotion<T>(
  cache: AirportMotionCache<T>,
  icao: string
): { tracks: Map<string, T>; playback: PlaybackBuffer; restored: boolean } {
  const tracks = cache.tracks.get(icao);
  const playback = cache.playback.get(icao);
  if (tracks && playback) return { tracks, playback, restored: true };
  return { tracks: new Map(), playback: new PlaybackBuffer(), restored: false };
}

// El snapshot cacheado sigue vigente si el dato ADS-B no paso el
// intervalo de poll del server (default 10 s).
export function snapshotStillFresh(atMs: number | null | undefined, nowMs: number, pollSec: number): boolean {
  if (atMs == null || !Number.isFinite(atMs)) return false;
  const ttl = Math.max(5, pollSec) * 1000;
  return nowMs - atMs < ttl;
}
