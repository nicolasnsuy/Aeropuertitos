import { describe, expect, it, beforeEach } from "vitest";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { clearGeometryHttpCache, loadCachedGeometry, wantsGzip } from "../src/lib/geometryHttp.js";

describe("cache HTTP de geometria", () => {
  beforeEach(() => clearGeometryHttpCache());

  it("reusa bytes y ETag mientras el mtime no cambia", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "aero-geo-"));
    const file = path.join(dir, "KIAD.json");
    await writeFile(file, "{\"icao\":\"KIAD\"}");
    const a = await loadCachedGeometry(file);
    const b = await loadCachedGeometry(file);
    expect(a).not.toBeNull();
    expect(b).toBe(a);
    expect(a!.etag.startsWith("\"")).toBe(true);
    expect(a!.gzip.length).toBeGreaterThan(0);
  });

  it("gzip solo si el cliente lo acepta", () => {
    expect(wantsGzip("gzip, deflate")).toBe(true);
    expect(wantsGzip("br")).toBe(false);
    expect(wantsGzip(undefined)).toBe(false);
  });
});
