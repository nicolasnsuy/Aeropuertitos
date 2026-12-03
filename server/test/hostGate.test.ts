import { describe, expect, it } from "vitest";
import { BACKOFF_MAX_MS, BACKOFF_MIN_MS, HostGate, isThrottle, retryAfterSec } from "../src/lib/hostGate.js";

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

describe("DailyBudget (Fase 30)", () => {
  it("no pasa del cupo en 24 h y lo recupera cuando vence", async () => {
    const { DailyBudget } = await import("../src/lib/hostGate.js");
    let t = 0;
    const b = new DailyBudget(3, () => t);
    expect([b.take(), b.take(), b.take(), b.take()]).toEqual([true, true, true, false]);
    t = 24 * 3_600_000 - 1;
    expect(b.take()).toBe(false);
    t = 24 * 3_600_000 + 1;
    expect(b.left()).toBe(3);
  });
  it("ADSBLOL_DAILY por defecto 450", async () => {
    const { adsbLolDaily } = await import("../src/lib/hostGate.js");
    expect([undefined, "", "abc", "-1", "950"].map(adsbLolDaily)).toEqual([450, 450, 450, 450, 950]);
  });
  it("Retry-After largo se respeta (cupo diario)", async () => {
    const { HostGate } = await import("../src/lib/hostGate.js");
    const g = new HostGate(1000, () => 0);
    expect(g.penalize("a", 3 * 3600)).toBe(3 * 3_600_000);
  });
});

describe("adsbPollSec (Fase 29)", () => {
  it("acepta 5, 10 o 30 y si no, 10", async () => {
    const { adsbPollSec } = await import("../src/lib/pollers.js");
    expect(["5", "10", "30", undefined, "1", "abc"].map(adsbPollSec)).toEqual([5, 10, 30, 10, 10, 10]);
  });
});

describe("retryAfterSec (Fase 32)", () => {
  const h = (o: Record<string, string>) => (n: string) => o[n] ?? null;
  it("usa Retry-After si viene", () => expect(retryAfterSec(h({ "retry-after": "120" }))).toBe(120));
  it("sin cupo de adsb.lol espera al reset", () =>
    expect(retryAfterSec(h({ "x-ratelimit-remaining": "0", "x-ratelimit-reset": "29208" }))).toBe(29208));
  it("con cupo o sin headers no inventa nada", () => {
    expect(retryAfterSec(h({ "x-ratelimit-remaining": "12", "x-ratelimit-reset": "500" }))).toBeNull();
    expect(retryAfterSec(h({}))).toBeNull();
  });
});
