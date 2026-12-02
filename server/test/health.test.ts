import { describe, expect, it } from "vitest";
import { healthSnapshot } from "../src/lib/health";

describe("healthSnapshot", () => {
  it("devuelve la forma del endpoint /api/health", () => {
    const h = healthSnapshot();
    expect(h.ok).toBe(true);
    expect(h.uptimeSec).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(h.rssMB)).toBe(true);
    expect(Number.isInteger(h.heapUsedMB)).toBe(true);
    expect(Number.isInteger(h.heapTotalMB)).toBe(true);
  });
  it("la memoria tiene valores sanos (RSS positivo, heap usado dentro del total)", () => {
    const h = healthSnapshot();
    expect(h.rssMB).toBeGreaterThan(0);
    expect(h.heapUsedMB).toBeGreaterThan(0);
    expect(h.heapUsedMB).toBeLessThanOrEqual(h.heapTotalMB);
    expect(h.heapTotalMB).toBeLessThanOrEqual(h.rssMB);
  });
});
