import { describe, expect, it } from "vitest";
import { formatServerHealth, type ServerHealth } from "./serverHealth";

describe("formatServerHealth", () => {
  it("formatea RSS y heap en MB", () => {
    const h: ServerHealth = { ok: true, uptimeSec: 3600, rssMB: 83, heapUsedMB: 61, heapTotalMB: 74 };
    expect(formatServerHealth(h)).toBe("RSS 83 MB (heap 61 MB)");
  });
  it("sin dato (null, undefined o ok false) no hay linea que mostrar", () => {
    expect(formatServerHealth(null)).toBeNull();
    expect(formatServerHealth(undefined)).toBeNull();
    expect(formatServerHealth({ ok: false, uptimeSec: 0, rssMB: 0, heapUsedMB: 0, heapTotalMB: 0 })).toBeNull();
  });
});
