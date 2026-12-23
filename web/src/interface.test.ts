import { describe, expect, it } from "vitest";
import { COLLECTION_KEY, markSeen, saveCollection, type StorageLike } from "./collection";
import { collectionCards, collectionId, COLLECTION_V2_KEY, loadInkCollection, parseCollectionId } from "./collectionInk";
import { resolveLivery, SPECIAL_LIVERIES } from "./liveries";
import { pickTv, tvScore, tvView, type TvCandidate } from "./tv";
import { searchAircraft } from "./ui/Panel";
import { translate } from "./i18n";
import { PLACEHOLDER_AIRPORTS } from "./scene";
import type { LiveAircraft } from "./types";

function fakeStorage(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => { data.set(k, v); },
    removeItem: (k) => { data.delete(k); },
  };
}

describe("coleccion por aerolinea y tipo", () => {
  const special = SPECIAL_LIVERIES[0].reg;
  const v1 = {
    UAL: { firstSeenAt: "2026-11-01T00:00:00.000Z", count: 7, lastReg: "N1UA" },
    [`REG:${special}`]: { firstSeenAt: "2026-11-02T00:00:00.000Z", count: 2, lastReg: special },
  };

  it("migra la v1 sin perder avistamientos y sin tocarla", () => {
    const st = fakeStorage();
    saveCollection(v1, st);
    const before = st.getItem(COLLECTION_KEY);
    const out = loadInkCollection(st);
    expect(out["UAL|*"]).toEqual(v1.UAL);
    expect(out[`REG:${special}`]).toEqual(v1[`REG:${special}`]);
    expect(st.getItem(COLLECTION_KEY)).toBe(before);
    expect(loadInkCollection(st)).toEqual(out);
  });

  it("un reinicio no vuelve a traer la v1", () => {
    const st = fakeStorage();
    saveCollection(v1, st);
    loadInkCollection(st);
    saveCollection({}, st, COLLECTION_V2_KEY);
    expect(loadInkCollection(st)).toEqual({});
  });

  it("el id va y vuelve; la especial no depende del tipo", () => {
    const ual = resolveLivery("UAL1", null);
    expect(collectionId(ual, "b738")).toBe("UAL|B738");
    expect(collectionId(ual, null)).toBe("UAL|*");
    expect(parseCollectionId("UAL|B738")).toMatchObject({ type: "B738", livery: { id: "UAL" } });
    expect(collectionId(resolveLivery(null, special), "A320")).toBe(`REG:${special}`);
  });

  it("dos tipos de una aerolinea son dos tarjetas y ya no figura como faltante", () => {
    let s = markSeen({}, "UAL|B738", null, "2026-12-01T00:00:00.000Z").state;
    s = markSeen(s, "UAL|A320", null, "2026-12-02T00:00:00.000Z").state;
    const ual = collectionCards(s).filter((c) => c.livery.id === "UAL");
    expect(ual.map((c) => [c.id, c.seen])).toEqual([["UAL|A320", true], ["UAL|B738", true]]);
    expect(collectionCards(s).some((c) => !c.seen)).toBe(true);
  });
});

describe("modo TV", () => {
  const c = (over: Partial<TvCandidate>): TvCandidate => ({
    hex: "a", ground: true, speedKt: 0, altFt: 0, onMap: true, remembered: false, pushback: false, special: false, ...over,
  });

  it("prefiere lo que se mueve y descarta recordados y los que tapan las nubes", () => {
    expect(tvScore(c({ speedKt: 120 }))).toBeGreaterThan(tvScore(c({ speedKt: 12 })));
    expect(tvScore(c({ speedKt: 12 }))).toBeGreaterThan(tvScore(c({})));
    expect(tvScore(c({ remembered: true }))).toBe(0);
    expect(tvScore(c({ ground: false, altFt: 800, onMap: false }))).toBe(0);
  });

  it("no repite mientras haya otro, y si es el unico lo mantiene", () => {
    const list = [c({ hex: "a", speedKt: 100 }), c({ hex: "b" })];
    for (const roll of [0, 0.5, 0.99]) expect(pickTv(list, ["a"], roll)).toBe("b");
    expect(pickTv([list[0]], ["a"], 0.5)).toBe("a");
    expect(pickTv([], [], 0.5)).toBeNull();
  });

  it("el viaje empieza y termina en su lugar y se aleja si el salto es largo", () => {
    const from = { cx: 0, cy: 0, scale: 1.5 }, to = { cx: 4000, cy: 0, scale: 1.5 };
    expect(tvView(from, to, 0, 800)).toEqual({ cx: 0, cy: 0, scale: expect.closeTo(1.5) });
    expect(tvView(from, to, 1, 800).cx).toBeCloseTo(4000);
    expect(tvView(from, to, 1, 800).scale).toBeCloseTo(1.5);
    expect(tvView(from, to, 0.5, 800).scale).toBeLessThan(0.2);
    expect(tvView(from, { ...to, cx: 50 }, 0.5, 800).scale).toBeCloseTo(1.5);
  });
});

describe("busqueda del panel", () => {
  const list = [
    { hex: "abc111", callsign: "UAL12", reg: "N1UA", type: "B738" },
    { hex: "def222", callsign: null, reg: "N2AA", type: "A320" },
  ] as LiveAircraft[];
  it("busca por vuelo, matricula, tipo o hex desde dos letras", () => {
    expect(searchAircraft(list, "ual")).toEqual([list[0]]);
    expect(searchAircraft(list, " a32 ")).toEqual([list[1]]);
    expect(searchAircraft(list, "n")).toEqual([]);
    expect(searchAircraft(list, "def")).toEqual([list[1]]);
  });
});

describe("carga y estados honestos", () => {
  it("el selector de respaldo son IAD, DCA, BOG y MVD", () => {
    expect(PLACEHOLDER_AIRPORTS.map((a) => a.iata)).toEqual(["IAD", "DCA", "BOG", "MVD"]);
  });
  it("los avisos de carga y reintento existen en ambos idiomas", () => {
    expect(translate("es", "load.retry")).toBe("Reintentar");
    expect(translate("es", "load.geometry")).toMatch(/mapa/);
    expect(translate("en", "load.live")).toMatch(/snapshot/);
    expect(translate("es", "load.stale", { n: 40 })).toBe("Tráfico de hace 40 s.");
    expect(translate("es", "common.noData")).toBe("sin datos");
    expect(translate("es", "detail.atisUncovered")).toMatch(/no cubierto/);
  });
});
