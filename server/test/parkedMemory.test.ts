import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  PARKED_TTL_MS, loadParked, matchStand, remembered, saveParked, updateParked,
  type MemoryAircraft, type MemoryStand, type ParkedState,
} from "../src/lib/parkedMemory";

const A: MemoryStand = { ref: "A1", x: 0, y: 60, path: [[0, 0], [0, 60], [0, 120]] };
const B: MemoryStand = { ref: "B1", x: 200, y: 60, path: [[200, 0], [200, 60], [200, 120]] };
const stands = [A, B];
const ac = (over: Partial<MemoryAircraft> = {}): MemoryAircraft => ({
  hex: "abc", callsign: "UAL1", reg: "N1", type: "A320", desc: null, year: null, category: "A3",
  ground: true, speedKt: 0, seenSec: 0, track: 180, x: 2, y: 115, ...over,
});
const other = ac({ hex: "zzz", x: 900, y: 900, ground: false, speedKt: 200 });
const T = 1_000_000_000;
const parked = (): ParkedState => {
  const s = updateParked(new Map(), [ac()], stands, T);
  return updateParked(s, [ac()], stands, T + 30_000);
};

describe("memoria de estacionados", () => {
  it("matchea por la linea de guia aunque el punto medio quede lejos", () => {
    expect(matchStand(2, 115, stands)?.ref).toBe("A1");
    expect(matchStand(60, 60, stands)).toBeNull();
  });
  it("recuerda al avion que sale del feed con su ultima escucha", () => {
    const s = updateParked(parked(), [other], stands, T + 90_000);
    const [r] = remembered(s, new Set(["zzz"]), T + 90_000);
    expect(r).toMatchObject({ hex: "abc", stand: "A1", x: 2, y: 115, lastHeardAt: T + 30_000 });
  });
  it("no figura como recordado mientras se lo escucha", () => {
    expect(remembered(parked(), new Set(["abc"]), T + 30_000)).toEqual([]);
  });
  it("suelta al que se escucha en otro lado, rodando o en vuelo", () => {
    expect(updateParked(parked(), [ac({ speedKt: 12 })], stands, T + 40_000).has("abc")).toBe(false);
    expect(updateParked(parked(), [ac({ ground: false, speedKt: 140 })], stands, T + 40_000).has("abc")).toBe(false);
    expect(updateParked(parked(), [ac({ x: 500 })], stands, T + 40_000).has("abc")).toBe(false);
  });
  it("suelta cuando otro avion toma el stand", () => {
    const s = updateParked(parked(), [ac({ hex: "new" })], stands, T + 90_000);
    expect([...s.keys()]).toEqual(["new"]);
  });
  it("un vehiculo no toma el stand ni se recuerda", () => {
    const s = updateParked(parked(), [ac({ hex: "ops", category: "C2" })], stands, T + 90_000);
    expect([...s.keys()]).toEqual(["abc"]);
  });
  it("vence a las 36 h, tambien al leer con el feed caido", () => {
    const late = T + 30_000 + PARKED_TTL_MS + 1;
    expect(remembered(parked(), new Set(), late)).toEqual([]);
    expect(updateParked(parked(), [other], stands, late).has("abc")).toBe(false);
  });
  it("un poll vacio no suelta a nadie", () => {
    const s = parked();
    expect(updateParked(s, [], stands, T + 60_000)).toBe(s);
  });
  it("una parada breve no se recuerda", () => {
    const s = updateParked(new Map(), [ac()], stands, T);
    expect(updateParked(s, [other], stands, T + 5000).has("abc")).toBe(false);
  });
  it("sin velocidad informada no cuenta como detenido", () => {
    expect(updateParked(new Map(), [ac({ speedKt: null })], stands, T).size).toBe(0);
  });
  it("sobrevive a un reinicio y tolera archivo ausente o corrupto", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "parked-"));
    const f = path.join(dir, "sub", "KIAD.json");
    expect((await loadParked(f)).size).toBe(0);
    await saveParked(f, parked());
    expect((await loadParked(f)).get("abc")?.stand).toBe("A1");
    expect(await readdir(path.dirname(f))).toEqual(["KIAD.json"]);
    await writeFile(f, "{roto");
    expect((await loadParked(f)).size).toBe(0);
  });
  it("SUMU: con minDwellMs=0 y standMaxM=40 recuerda un avion estacionado 24 h tras un solo fix", () => {
    const opts = { minDwellMs: 0, standMaxM: 40, ttlMs: 24 * 3600_000 };
    const s = updateParked(new Map(), [ac({ x: 30, y: 0 })], stands, T, opts);
    expect(s.has("abc")).toBe(true);
    const after23h = T + 23 * 3600_000;
    expect(remembered(s, new Set(), after23h, opts.ttlMs).map((r) => r.hex)).toEqual(["abc"]);
    const after25h = T + 25 * 3600_000;
    expect(remembered(s, new Set(), after25h, opts.ttlMs)).toEqual([]);
  });
});
