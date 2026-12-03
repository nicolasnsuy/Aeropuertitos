import { describe, expect, it } from "vitest";
import { BACKOFF_MAX_MS, BACKOFF_MIN_MS, HostGate, isThrottle } from "../src/lib/hostGate.js";

describe("HostGate (Fase 29)", () => {
  it("separa los pedidos al mismo host y no a hosts distintos", () => {
    let t = 0;
    const g = new HostGate(1000, () => t);
    expect(g.reserve("a")).toBe(0);
    expect(g.reserve("a")).toBe(1000);
    expect(g.reserve("a")).toBe(2000);
    expect(g.reserve("b")).toBe(0);
    t = 5000;
    expect(g.reserve("a")).toBe(0);
  });

  it("retrocede duplicando hasta el tope y se recupera con un ok", () => {
    let t = 0;
    const g = new HostGate(1000, () => t);
    expect(g.penalize("a")).toBe(BACKOFF_MIN_MS);
    expect(g.waitMs("a")).toBe(BACKOFF_MIN_MS);
    expect(g.penalize("a")).toBe(BACKOFF_MIN_MS * 2);
    for (let i = 0; i < 20; i++) g.penalize("a");
    expect(g.penalize("a")).toBe(BACKOFF_MAX_MS);
    g.ok("a");
    t = BACKOFF_MAX_MS * 2;
    expect(g.penalize("a")).toBe(BACKOFF_MIN_MS);
  });

  it("respeta Retry-After", () => {
    const g = new HostGate(1000, () => 0);
    expect(g.penalize("a", 42)).toBe(42_000);
    expect(g.waitMs("a")).toBe(42_000);
  });

  it("429, 403 y 503 son pedidos de bajar el ritmo", () => {
    expect([429, 403, 503, 500, 404].map(isThrottle)).toEqual([true, true, true, false, false]);
  });
});

describe("adsbPollSec (Fase 29)", () => {
  it("acepta 5, 10 o 30 y si no, 10", async () => {
    const { adsbPollSec } = await import("../src/lib/pollers.js");
    expect(["5", "10", "30", undefined, "1", "abc"].map(adsbPollSec)).toEqual([5, 10, 30, 10, 10, 10]);
  });
});
