import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";

// Fase 17.1: reglas de cache y de fallback al servir el build de la web.
//
// El problema: tras un redeploy, un navegador con el index.html viejo
// en cache pide el bundle con el hash anterior; ese archivo ya no
// existe en el container nuevo y el fallback SPA le respondia el
// index.html (text/html) para CUALQUIER ruta, asi que el navegador
// rechazaba el "modulo" y la pagina quedaba en blanco. Tres reglas:
//
// 1. index.html NUNCA se cachea (no-cache): cada carga revalida y el
//    navegador siempre referencia el bundle del deploy actual.
// 2. Los assets con hash de Vite (/assets/*) se cachean un ano como
//    immutable: el nombre cambia con el contenido, es seguro.
// 3. Un path que parece archivo (bajo /assets/ o con extension) y no
//    existe devuelve 404 de verdad, nunca el index.html. El fallback
//    SPA queda solo para rutas sin extension.
export const INDEX_CACHE_CONTROL = "no-cache";
export const ASSET_CACHE_CONTROL = "public, max-age=31536000, immutable";

// Cache-Control para una respuesta que sirve la web, segun el path
// pedido, el status y el content-type final. null = no tocar el
// header. El unico HTML que sirve la app es el index (estatico o por
// el fallback SPA), asi que text/html + 200 equivale a index.html.
export function cacheControlForResponse(
  pathname: string,
  statusCode: number,
  contentType: string | undefined
): string | null {
  if (statusCode !== 200) return null;
  if (pathname.startsWith("/api/")) return null;
  if (contentType?.includes("text/html")) return INDEX_CACHE_CONTROL;
  if (pathname.startsWith("/assets/")) return ASSET_CACHE_CONTROL;
  return null;
}

// true si el pathname "parece un archivo": vive bajo /assets/ o su
// ultimo segmento tiene una extension (.js, .css, .svg, .png,
// .webmanifest, .json, ...). Esos paths nunca caen al index.html.
export function isFileLikePath(pathname: string): boolean {
  if (pathname.startsWith("/assets/")) return true;
  const last = pathname.slice(pathname.lastIndexOf("/") + 1);
  return last.includes(".");
}

// Registra fastifyStatic sobre webDist y el fallback SPA con las
// reglas de arriba. Lo usa index.ts en produccion; los tests lo
// ejercitan con app.inject sobre un dist real o de fixture.
export async function registerStaticWeb(app: FastifyInstance, webDist: string): Promise<void> {
  await app.register(fastifyStatic, { root: webDist, prefix: "/" });
  // Las reglas de cache van en un hook onSend y no en el setHeaders
  // de @fastify/static: en la version instalada ese hook escribe
  // sobre la respuesta cruda y despues el propio plugin pisa
  // Cache-Control con el default de send ("public, max-age=0") al
  // aplicar sus headers via Fastify. onSend corre al final, sobre el
  // store de headers de Fastify, y gana siempre.
  app.addHook("onSend", async (req, reply) => {
    const pathname = req.url.split("?")[0];
    const ct = reply.getHeader("content-type");
    const cc = cacheControlForResponse(
      pathname,
      reply.statusCode,
      typeof ct === "string" ? ct : undefined
    );
    if (cc) reply.header("Cache-Control", cc);
  });
  app.setNotFoundHandler((req, reply) => {
    const pathname = req.url.split("?")[0];
    if (pathname.startsWith("/api/") || isFileLikePath(pathname)) {
      return reply.code(404).send({ error: "No encontrado" });
    }
    return reply.sendFile("index.html");
  });
}
