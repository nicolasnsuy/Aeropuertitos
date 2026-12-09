import { describe, expect, it } from "vitest";
import { buildGroundNav, groundSegmentPath, samplePolyline } from "./taxiSnap";
import { createMotionSample } from "./motion";
import { sampleDelayed, type BufferedFix } from "./playback";
import type { GeoFeature } from "./types";

function taxiLine(path: [number, number][]): GeoFeature {
  return { kind: "taxiway", ref: null, name: null, width: null, polygon: false, path };
}

describe("taxiSnap ground corner routing", () => {
  // L-shaped taxiway: North-South from (0, 0) to (0, 100), then East to (100, 100)
  const nav = buildGroundNav([
    taxiLine([
      [0, 0],
      [0, 100],
      [100, 100],
    ]),
  ]);

  it("routes around a 90-degree taxiway corner instead of cutting across grass", () => {
    const path = groundSegmentPath(nav, 0, 20, 80, 100);
    expect(path).not.toBeNull();
    expect(path!.length).toBeGreaterThanOrEqual(3);
    // Midpoint along the polyline should pass near the corner (0, 100), not (40, 60) in the grass
    const mid = samplePolyline(path!, 0.5);
    expect(Math.hypot(mid.x - 0, mid.y - 100)).toBeLessThan(15);
  });

  it("returns null for straight segments that already stay on pavement", () => {
    const straight = groundSegmentPath(nav, 0, 10, 0, 90);
    expect(straight).toBeNull();
  });

  it("sampleDelayed follows the resolved ground corner polyline", () => {
    const a: BufferedFix = {
      atMs: 0,
      x: 0,
      y: 20,
      altFt: 0,
      ground: true,
      gsKt: 15,
      trackDeg: 0,
      vrFpm: null,
    };
    const b: BufferedFix = {
      atMs: 20_000,
      x: 80,
      y: 100,
      altFt: 0,
      ground: true,
      gsKt: 15,
      trackDeg: 90,
      vrFpm: null,
    };
    const out = createMotionSample();
    sampleDelayed([a, b], 10_000, out, (fa, fb) => groundSegmentPath(nav, fa.x, fa.y, fb.x, fb.y));
    expect(out.valid).toBe(true);
    expect(out.ground).toBe(true);
    // At t = 50% it should be near the corner (0, 100), not cutting through grass at (40, 60)
    expect(Math.hypot(out.x - 0, out.y - 100)).toBeLessThan(15);
  });
});
