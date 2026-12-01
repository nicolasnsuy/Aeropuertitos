import { describe, expect, it } from "vitest";
import {
  COLLECTION_KEY,
  SEEN_MIN_EFF_SCALE,
  isSeenCandidate,
  loadCollection,
  markSeen,
  resetCollection,
  saveCollection,
  type StorageLike,
} from "./collection";

function fakeStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
  };
}

describe("isSeenCandidate (regla de livery vista)", () => {
  const base = { sx: 400, sy: 300, W: 800, H: 600 };
  it("acepta avion centrado con escala suficiente", () => {
    expect(isSeenCandidate({ ...base, effScale: SEEN_MIN_EFF_SCALE })).toBe(true);
    expect(isSeenCandidate({ ...base, effScale: 0.4 })).toBe(true);
  });
  it("rechaza escala por debajo del minimo (avion demasiado lejos)", () => {
    expect(isSeenCandidate({ ...base, effScale: SEEN_MIN_EFF_SCALE - 0.001 })).toBe(false);
    expect(isSeenCandidate({ ...base, effScale: 0.02 })).toBe(false);
  });
  it("rechaza fuera del viewport o pegado al borde", () => {
    expect(isSeenCandidate({ ...base, effScale: 0.4, sx: -50 })).toBe(false);
    expect(isSeenCandidate({ ...base, effScale: 0.4, sx: 10 })).toBe(false);
    expect(isSeenCandidate({ ...base, effScale: 0.4, sy: 595 })).toBe(false);
    expect(isSeenCandidate({ ...base, effScale: 0.4, sx: 790 })).toBe(false);
  });
});

describe("markSeen", () => {
  it("la primera vez crea la entrada con count 1 y firstSeenAt", () => {
    const { state, changed } = markSeen({}, "UAL", "N123UA", "2026-11-30T20:00:00.000Z");
    expect(changed).toBe(true);
    expect(state.UAL).toEqual({ firstSeenAt: "2026-11-30T20:00:00.000Z", count: 1, lastReg: "N123UA" });
  });
  it("deduplica: la segunda vez suma count y conserva firstSeenAt", () => {
    const first = markSeen({}, "UAL", "N123UA", "2026-11-30T20:00:00.000Z").state;
    const second = markSeen(first, "UAL", "N999UA", "2026-12-01T10:00:00.000Z").state;
    expect(Object.keys(second)).toHaveLength(1);
    expect(second.UAL.count).toBe(2);
    expect(second.UAL.firstSeenAt).toBe("2026-11-30T20:00:00.000Z");
    expect(second.UAL.lastReg).toBe("N999UA");
  });
  it("no muta el estado anterior", () => {
    const first = markSeen({}, "DAL", null, "2026-11-30T20:00:00.000Z").state;
    markSeen(first, "DAL", null, "2026-11-30T21:00:00.000Z");
    expect(first.DAL.count).toBe(1);
  });
});

describe("persistencia", () => {
  it("save + load hace round-trip y reset limpia", () => {
    const st = fakeStorage();
    const state = markSeen({}, "REG:N500WR", "N500WR", "2026-11-30T20:00:00.000Z").state;
    saveCollection(state, st);
    expect(st.data.has(COLLECTION_KEY)).toBe(true);
    expect(loadCollection(st)).toEqual(state);
    expect(resetCollection(st)).toEqual({});
    expect(loadCollection(st)).toEqual({});
  });
  it("load con JSON corrupto devuelve vacio sin tirar", () => {
    const st = fakeStorage();
    st.setItem(COLLECTION_KEY, "{no es json");
    expect(loadCollection(st)).toEqual({});
  });
});
