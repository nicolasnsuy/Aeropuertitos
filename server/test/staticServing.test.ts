import Fastify, { type FastifyInstance } from "fastify";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ASSET_CACHE_CONTROL,
  cacheControlForResponse,
  isFileLikePath,
  registerStaticWeb,
} from "../src/lib/staticServing";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const realWebDist = path.join(repoRoot, "web", "dist");
const hasRealDist = existsSync(path.join(realWebDist, "index.html"));

// Dist de fixture: la misma forma que deja Vite (index.html + assets
// con hash en el nombre), sin depender del build real.
function makeFixtureDist(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "aeropuertitos-dist-"));
  mkdirSync(path.join(dir, "assets"), { recursive: true });
  writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>fixture</title>\n");
  writeFileSync(path.join(dir, "assets", "app-fixture123.js"), "export {};\n");
  writeFileSync(path.join(dir, "assets", "style-fixture123.css"), "body{}\n");
  return dir;
}

describe("isFileLikePath (Fase 17.1)", () => {
  it("todo /assets/* es archivo, exista o no en disco", () => {
    expect(isFileLikePath("/assets/index-aCVX7tJ7.js")).toBe(true);
    expect(isFileLikePath("/assets/sin-extension")).toBe(true);
  });
  it("un ultimo segmento con extension es archivo", () => {
    expect(isFileLikePath("/geometry/KIAD.json")).toBe(true);
    expect(isFileLikePath("/manifest.webmanifest")).toBe(true);
    expect(isFileLikePath("/icon.svg")).toBe(true);
    expect(isFileLikePath("/favicon.ico")).toBe(true);
  });
  it("las rutas SPA sin extension no son archivo", () => {
    expect(isFileLikePath("/")).toBe(false);
    expect(isFileLikePath("/alguna/ruta")).toBe(false);
  });
});

describe("cacheControlForResponse (Fase 17.1)", () => {
  it("el index (estatico o por fallback) -> no-cache", () => {
    expect(cacheControlForResponse("/", 200, "text/html; charset=utf-8")).toBe("no-cache");
    expect(cacheControlForResponse("/index.html", 200, "text/html")).toBe("no-cache");
    expect(cacheControlForResponse("/ruta-spa", 200, "text/html")).toBe("no-cache");
  });
  it("/assets/* con 200 -> immutable por un ano", () => {
    expect(cacheControlForResponse("/assets/index-abc.js", 200, "application/javascript")).toBe(
      ASSET_CACHE_CONTROL
    );
    expect(ASSET_CACHE_CONTROL).toContain("max-age=31536000");
    expect(ASSET_CACHE_CONTROL).toContain("immutable");
  });
  it("un 404 de asset no se etiqueta immutable", () => {
    expect(cacheControlForResponse("/assets/missing.js", 404, "application/json")).toBeNull();
  });
  it("la API y otros archivos no se tocan (null)", () => {
    expect(cacheControlForResponse("/api/live/KIAD", 200, "application/json")).toBeNull();
    expect(cacheControlForResponse("/geometry/KIAD.json", 200, "application/json")).toBeNull();
    expect(cacheControlForResponse("/icon.svg", 200, "image/svg+xml")).toBeNull();
  });
});

describe("registerStaticWeb con dist de fixture (Fase 17.1)", () => {
  let app: FastifyInstance;
  beforeAll(async () => {
    app = Fastify({ logger: false });
    await registerStaticWeb(app, makeFixtureDist());
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  it("un asset inexistente devuelve 404 real, no el index.html", async () => {
    const res = await app.inject({ url: "/assets/definitely-missing.js" });
    expect(res.statusCode).toBe(404);
    expect(res.headers["content-type"]).toContain("application/json");
    expect(res.headers["content-type"]).not.toContain("text/html");
  });

  it("una extension inexistente fuera de /assets tambien es 404", async () => {
    const res = await app.inject({ url: "/falta.css" });
    expect(res.statusCode).toBe(404);
    expect(res.headers["content-type"]).not.toContain("text/html");
  });

  it("GET / devuelve el index con Cache-Control no-cache", async () => {
    const res = await app.inject({ url: "/" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.headers["cache-control"]).toContain("no-cache");
  });

  it("GET /index.html directo tambien va con no-cache", async () => {
    const res = await app.inject({ url: "/index.html" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toContain("no-cache");
  });

  it("un asset real con hash se sirve immutable", async () => {
    const res = await app.inject({ url: "/assets/app-fixture123.js" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toContain("max-age=31536000");
    expect(res.headers["cache-control"]).toContain("immutable");
  });

  it("una ruta SPA sin extension cae al index (con no-cache)", async () => {
    const res = await app.inject({ url: "/alguna/ruta-sin-extension" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.headers["cache-control"]).toContain("no-cache");
    expect(res.body).toContain("fixture");
  });

  it("/api/* inexistente sigue siendo 404 JSON", async () => {
    const res = await app.inject({ url: "/api/no-existe" });
    expect(res.statusCode).toBe(404);
    expect(res.headers["content-type"]).toContain("application/json");
  });
});

describe.skipIf(!hasRealDist)("registerStaticWeb con el dist real (Fase 17.1)", () => {
  let app: FastifyInstance;
  let bundlePath: string | null = null;
  beforeAll(async () => {
    const html = readFileSync(path.join(realWebDist, "index.html"), "utf8");
    const m = html.match(/\/assets\/[^"']+\.js/);
    bundlePath = m ? m[0] : null;
    app = Fastify({ logger: false });
    await registerStaticWeb(app, realWebDist);
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
  });

  it("el bundle referenciado por el index real se sirve immutable", async () => {
    expect(bundlePath).toBeTruthy();
    const res = await app.inject({ url: bundlePath! });
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toContain("immutable");
  });

  it("el hash del deploy anterior (ya inexistente) devuelve 404", async () => {
    const res = await app.inject({ url: "/assets/index-aCVX7tJ7.js" });
    // Si un build futuro volviera a generar justo ese hash, el 200
    // tambien es correcto; lo que nunca puede pasar es text/html.
    expect(res.headers["content-type"]).not.toContain("text/html");
    if (res.statusCode !== 200) expect(res.statusCode).toBe(404);
  });
});
