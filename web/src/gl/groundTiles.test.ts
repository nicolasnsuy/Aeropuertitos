import { describe, expect, it } from "vitest";
import {
  FINE_TILE_SIZE_M,
  TILE_GEN_BUDGET_MS,
  TILE_GEN_STARVATION_MS,
  TILE_SIZE_M,
  TileGenBudget,
  TileLru,
  allocateTiles,
  expandRect,
  fineRange,
  nextTilesActive,
  parseTileKey,
  tileCanvasPlan,
  tileKey,
  tileRangeForRect,
  tileRect,
  tileUvTransform,
  visibleTileKeys,
  type TileRange,
} from "./groundTiles";

describe("tileRect / tileKey", () => {
  it("el tile (0,0) cubre [0,600) x [0,600) y los negativos van hacia -size", () => {
    expect(tileRect(0, 0)).toEqual({ minX: 0, maxX: 600, minY: 0, maxY: 600 });
    expect(tileRect(-1, -2)).toEqual({ minX: -600, maxX: 0, minY: -1200, maxY: -600 });
    expect(tileRect(3, 1)).toEqual({ minX: 1800, maxX: 2400, minY: 600, maxY: 1200 });
  });

  it("key y parse son inversos, tambien con negativos", () => {
    expect(parseTileKey(tileKey(-3, 7))).toEqual({ i: -3, j: 7 });
    expect(parseTileKey("basura")).toBeNull();
    expect(parseTileKey("1,2,3")).toBeNull();
  });
});

describe("tileRangeForRect", () => {
  it("rectangulo dentro de un solo tile", () => {
    const r = tileRangeForRect({ minX: 100, maxX: 200, minY: 100, maxY: 200 });
    expect(r).toEqual({ i0: 0, i1: 0, j0: 0, j1: 0 });
  });

  it("coordenadas negativas: floor ubica el tile correcto", () => {
    // x=-1 ya es el tile -1 ([-600,0)); un rect que cruza el origen
    // toca los tiles -1 y 0.
    const r = tileRangeForRect({ minX: -1, maxX: 1, minY: -601, maxY: -599 });
    expect(r.i0).toBe(-1);
    expect(r.i1).toBe(0);
    expect(r.j0).toBe(-2); // -601 cae en [-1200,-600)
    expect(r.j1).toBe(-1); // -599 cae en [-600,0)
  });

  it("el borde maximo es inclusivo: maxX sobre la grilla incluye el siguiente", () => {
    const r = tileRangeForRect({ minX: 0, maxX: 600, minY: 0, maxY: 599 });
    expect(r.i1).toBe(1);
    expect(r.j1).toBe(0);
  });

  it("un rectangulo grande cubre el rango esperado (grilla de IAD aprox)", () => {
    // Extension base de IAD ~5200 x 7650 m corrida al negativo: al
    // cruzar el origen y caer entre lineas de grilla, el conteo es el
    // de los tiles intersectados, no ancho/600 redondeado.
    const r = tileRangeForRect({ minX: -2600, maxX: 2600, minY: -3800, maxY: 3850 });
    expect(r.i0).toBe(-5); // -2600 cae en [-3000,-2400)
    expect(r.i1).toBe(4); // 2600 cae en [2400,3000)
    expect(r.i1 - r.i0 + 1).toBe(10);
    expect(r.j0).toBe(-7); // -3800 cae en [-4200,-3600)
    expect(r.j1).toBe(6);
    expect(r.j1 - r.j0 + 1).toBe(14);
  });
});

describe("visibleTileKeys", () => {
  it("sin margen devuelve solo los tiles de la huella, centro primero", () => {
    const keys = visibleTileKeys({ minX: 250, maxX: 350, minY: 250, maxY: 350 }, TILE_SIZE_M, 0);
    expect(keys).toEqual(["0,0"]);
  });

  it("con margen 1 agrega el anillo completo (3x3)", () => {
    const keys = visibleTileKeys({ minX: 250, maxX: 350, minY: 250, maxY: 350 }, TILE_SIZE_M, 1);
    expect(keys.length).toBe(9);
    expect(keys[0]).toBe("0,0"); // el central primero
    expect(new Set(keys).size).toBe(9);
    expect(keys).toContain("-1,-1");
    expect(keys).toContain("1,1");
  });

  it("ordena por distancia al centro de la huella", () => {
    // Huella de 2 tiles en X x 1 en Y (maximos apenas adentro de la
    // grilla para no disparar la inclusion del borde).
    const keys = visibleTileKeys({ minX: 0, maxX: 1199, minY: 0, maxY: 599 }, TILE_SIZE_M, 0);
    expect(new Set(keys)).toEqual(new Set(["0,0", "1,0"]));
    const keys2 = visibleTileKeys({ minX: 100, maxX: 700, minY: 100, maxY: 500 }, TILE_SIZE_M, 0);
    expect(keys2[0]).toBe("0,0"); // centro de huella (400,300), mas cerca de (300,300)
  });
});

describe("allocateTiles (tope compartido entre placas, Fase 11)", () => {
  // Dos placas chicas y separadas en el marco comun: A alrededor del
  // origen y B corrida 10 tiles al este (como DCA respecto de IAD, en
  // miniatura). Rangos de 2x2 tiles cada una.
  const rangeA = tileRangeForRect({ minX: 0, maxX: 1199, minY: 0, maxY: 1199 });
  const rangeB = tileRangeForRect({ minX: 6000, maxX: 7199, minY: 0, maxY: 1199 });
  const inRange = (k: string, r: typeof rangeA) => {
    const p = parseTileKey(k)!;
    return p.i >= r.i0 && p.i <= r.i1 && p.j >= r.j0 && p.j <= r.j1;
  };

  it("con una placa y tope amplio equivale a visibleTileKeys filtrado por su rango", () => {
    const fp = { minX: 100, maxX: 500, minY: 100, maxY: 500 };
    const got = allocateTiles(fp, [rangeA], 100, TILE_SIZE_M, 0);
    const want = visibleTileKeys(fp, TILE_SIZE_M, 0).filter((k) => inRange(k, rangeA));
    expect(got).toEqual(want);
    expect(got.length).toBeGreaterThan(0);
  });

  it("descarta los tiles de la huella que no caen en ninguna placa (el vacio entre aeropuertos)", () => {
    // Huella ancha que cubre A, el vacio del medio y B.
    const fp = { minX: 100, maxX: 7100, minY: 100, maxY: 500 };
    const got = allocateTiles(fp, [rangeA, rangeB], 100, TILE_SIZE_M, 0);
    expect(got.length).toBeGreaterThan(0);
    for (const k of got) {
      expect(inRange(k, rangeA) || inRange(k, rangeB)).toBe(true);
    }
    // El tile del medio (5,0) no pertenece a ninguna placa.
    expect(got).not.toContain("5,0");
  });

  it("con tope compartido chico, la placa mas cercana al centro se sirve primero", () => {
    // Placas adyacentes con un tile de vacio entre ellas (i=2): A en
    // i 0..1 y B en i 3..4. La huella cubre ambas pero su centro
    // (1350,300) queda mas cerca de A: el reparto ordena por distancia
    // al centro, asi que A recibe primero y B despues.
    const rangeB2 = tileRangeForRect({ minX: 1800, maxX: 2999, minY: 0, maxY: 599 });
    const fp = { minX: 100, maxX: 2600, minY: 100, maxY: 500 };
    // El candidato mas cercano al centro es el vacio (2,0): se filtra.
    expect(allocateTiles(fp, [rangeA, rangeB2], 1, TILE_SIZE_M, 0)).toEqual(["1,0"]);
    expect(allocateTiles(fp, [rangeA, rangeB2], 3, TILE_SIZE_M, 0)).toEqual([
      "1,0", // A, a 450 m del centro
      "3,0", // B, a 750 m
      "0,0", // A, a 1050 m
    ]);
  });

  it("sin placas activas o con tope 0 no reparte nada", () => {
    const fp = { minX: 100, maxX: 500, minY: 100, maxY: 500 };
    expect(allocateTiles(fp, [], 24)).toEqual([]);
    expect(allocateTiles(fp, [rangeA], 0)).toEqual([]);
    expect(allocateTiles(fp, [rangeA], -1)).toEqual([]);
  });
});

describe("allocateTiles: clamp duro a la extensión de la placa (Fase 39)", () => {
  // Extensiones reales medidas sobre la geometría (con el padding de
  // groundExtent): KIAD y KDCA corrida al marco común de la Regional.
  const iad = tileRangeForRect({ minX: -3196, maxX: 2034, minY: -5280, maxY: 2411 });
  const dcaRegional = tileRangeForRect({ minX: 35017, maxX: 38750, minY: -12710, maxY: -9956 });
  // La huella más grande que la vista podía tener antes de la Fase 39:
  // 160 km de ancho por 300 km de huella al piso global de 0,012 px/m.
  const huellaGigante = { minX: -80000, maxX: 80000, minY: -150000, maxY: 150000 };
  const enRango = (k: string, r: TileRange) => {
    const p = parseTileKey(k)!;
    return p.i >= r.i0 && p.i <= r.i1 && p.j >= r.j0 && p.j <= r.j1;
  };
  const total = (r: TileRange) => (r.i1 - r.i0 + 1) * (r.j1 - r.j0 + 1);

  it("ni con la huella gigante sale un tile fuera del rango de la placa", () => {
    const got = allocateTiles(huellaGigante, [iad], Number.MAX_SAFE_INTEGER);
    // El rango entero de KIAD son 140 tiles: eso es todo lo que existe.
    expect(total(iad)).toBe(140);
    expect(got.length).toBe(140);
    for (const k of got) expect(enRango(k, iad)).toBe(true);
  });

  it("el nivel fino tampoco sale de su rango", () => {
    const fino = fineRange(iad);
    // Huella de 40 x 40 km: cubre el rango fino entero sin enumerar
    // millones de candidatos de la huella gigante.
    const huella = { minX: -20000, maxX: 20000, minY: -20000, maxY: 20000 };
    const got = allocateTiles(huella, [fino], Number.MAX_SAFE_INTEGER, FINE_TILE_SIZE_M, 0);
    expect(got.length).toBe(total(fino));
    for (const k of got) expect(enRango(k, fino)).toBe(true);
  });

  it("dos placas: la unión de rangos no emite tiles del corredor entre campos", () => {
    const got = allocateTiles(huellaGigante, [iad, dcaRegional], Number.MAX_SAFE_INTEGER);
    expect(got.length).toBe(total(iad) + total(dcaRegional));
    for (const k of got) {
      expect(enRango(k, iad) || enRango(k, dcaRegional)).toBe(true);
    }
    // Un tile del medio del corredor (x ~18 km, y ~-6 km) no existe.
    expect(got).not.toContain("30,-10");
  });
});

describe("nextTilesActive (histeresis)", () => {
  const basePpm = 0.535; // IAD en Alta

  it("inactivo: entra solo por encima de 0,65x la base", () => {
    expect(nextTilesActive(false, basePpm * 0.55, basePpm)).toBe(false);
    expect(nextTilesActive(false, basePpm * 0.65, basePpm)).toBe(false);
    expect(nextTilesActive(false, basePpm * 0.7, basePpm)).toBe(true);
    expect(nextTilesActive(false, basePpm * 1.2, basePpm)).toBe(true);
  });

  it("activo: se mantiene en la banda y sale por debajo de 0,5x", () => {
    expect(nextTilesActive(true, basePpm * 0.6, basePpm)).toBe(true);
    expect(nextTilesActive(true, basePpm * 0.51, basePpm)).toBe(true);
    expect(nextTilesActive(true, basePpm * 0.45, basePpm)).toBe(false);
  });

  it("sin base valida nunca activa", () => {
    expect(nextTilesActive(false, 2, 0)).toBe(false);
    expect(nextTilesActive(true, 2, -1)).toBe(false);
    expect(nextTilesActive(true, 0, basePpm)).toBe(false);
  });
});

describe("tileCanvasPlan", () => {
  it("a 0,4 m/px el tile de 600 m + sangrado da 1540 px y 2,5 px/m", () => {
    const p = tileCanvasPlan();
    expect(p.regionM).toBe(616);
    expect(p.canvasPx).toBe(1540);
    expect(p.ppm).toBeCloseTo(2.5);
    expect(p.metersPerPixel).toBeCloseTo(0.4);
  });

  it("el tope de canvas manda si la region no entra", () => {
    const p = tileCanvasPlan(600, 8, 2.5, 1000);
    expect(p.canvasPx).toBe(1000);
    expect(p.ppm).toBeCloseTo(1000 / 616);
  });
});

describe("tileUvTransform (sangrado)", () => {
  it("repeat y offset son la fraccion simetrica del sangrado", () => {
    const t = tileUvTransform(600, 8);
    expect(t.repeat).toBeCloseTo(600 / 616);
    expect(t.offset).toBeCloseTo(8 / 616);
    // La subregion util termina donde empieza el sangrado del otro lado.
    expect(t.offset + t.repeat).toBeCloseTo(1 - 8 / 616);
  });

  it("sin sangrado es la identidad", () => {
    expect(tileUvTransform(600, 0)).toEqual({ repeat: 1, offset: 0 });
  });
});

describe("expandRect", () => {
  it("expande simetrico", () => {
    expect(expandRect({ minX: 0, maxX: 600, minY: 0, maxY: 600 }, 8)).toEqual({
      minX: -8, maxX: 608, minY: -8, maxY: 608,
    });
  });
});

describe("TileLru", () => {
  it("touch reordena: el tocado queda como mas nuevo", () => {
    const lru = new TileLru();
    lru.touch("a");
    lru.touch("b");
    lru.touch("c");
    lru.touch("a");
    expect(lru.size).toBe(3);
    // Orden de viejo a nuevo: b, c, a. Con tope 2 sobra el mas viejo.
    expect(lru.evictable(2, new Set())).toEqual(["b"]);
  });

  it("evictable respeta el tope y saltea protegidos", () => {
    const lru = new TileLru();
    for (const k of ["a", "b", "c", "d"]) lru.touch(k);
    expect(lru.evictable(4, new Set())).toEqual([]);
    expect(lru.evictable(2, new Set())).toEqual(["a", "b"]);
    // Si el mas viejo esta protegido, desaloja el siguiente.
    expect(lru.evictable(3, new Set(["a"]))).toEqual(["b"]);
    // Todo protegido: no desaloja nada aunque supere el tope.
    expect(lru.evictable(1, new Set(["a", "b", "c", "d"]))).toEqual([]);
  });

  it("remove y clear mantienen el estado consistente", () => {
    const lru = new TileLru();
    lru.touch("a");
    lru.touch("b");
    lru.remove("a");
    expect(lru.has("a")).toBe(false);
    expect(lru.size).toBe(1);
    lru.remove("inexistente");
    expect(lru.size).toBe(1);
    lru.clear();
    expect(lru.size).toBe(0);
  });
});

describe("TileGenBudget (Fase 12.2)", () => {
  it("sin mediciones deja generar 1 (el primer tile calibra)", () => {
    const b = new TileGenBudget();
    expect(b.allowance(0)).toBe(1);
  });

  it("con tiles baratos entran varios por frame, hasta el tope", () => {
    const b = new TileGenBudget();
    b.noteGeneration(1); // 1 ms por tile: entran 6 por presupuesto, tope 3
    expect(b.allowance(0)).toBe(3);
    const b2 = new TileGenBudget();
    b2.noteGeneration(TILE_GEN_BUDGET_MS / 2);
    expect(b2.allowance(0)).toBe(2);
  });

  it("con tiles caros en una maquina lenta no entra ninguno por frame, salvo inanicion", () => {
    const b = new TileGenBudget();
    b.noteGeneration(30); // 30 ms por tile: 6/30 = 0
    expect(b.allowance(0)).toBe(0);
    expect(b.allowance(TILE_GEN_STARVATION_MS)).toBe(1);
  });

  it("con el frame lento, los tiles baratos siguen saliendo de a uno", () => {
    const b = new TileGenBudget();
    b.noteGeneration(5);
    b.noteFrame(60);
    expect(b.allowance(0)).toBe(1);
  });

  it("con el frame lento y tiles caros no se genera, salvo inanicion", () => {
    const b = new TileGenBudget();
    b.noteGeneration(20);
    b.noteFrame(50);
    expect(b.allowance(0)).toBe(0);
    expect(b.allowance(TILE_GEN_STARVATION_MS - 1)).toBe(0);
    expect(b.allowance(TILE_GEN_STARVATION_MS)).toBe(1);
  });

  it("la media exponencial sigue el costo medido", () => {
    const b = new TileGenBudget();
    b.noteGeneration(10);
    expect(b.genCostMs).toBe(10);
    b.noteGeneration(20);
    expect(b.genCostMs).toBeCloseTo(13.5, 5);
    b.noteGeneration(0); // mediciones invalidas no mueven la media
    expect(b.genCostMs).toBeCloseTo(13.5, 5);
  });
});
