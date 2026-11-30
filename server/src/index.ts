import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { readFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AIRPORTS, getAirport } from "./config/airports.js";
import { AirportPoller } from "./lib/pollers.js";
import { createFlightInfoProvider } from "./providers/flightInfo.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// En dev el server corre desde server/src (tsx); en prod desde server/dist.
const repoRoot = path.resolve(__dirname, "..", "..");
const geometryDir = path.join(repoRoot, "web", "public", "geometry");
const webDist = path.join(repoRoot, "web", "dist");

const app = Fastify({ logger: true });
const flightInfo = createFlightInfoProvider();
app.log.info(`Proveedor de info de vuelo: ${flightInfo.name}`);

const pollers = new Map<string, AirportPoller>();
for (const cfg of AIRPORTS) {
  const p = new AirportPoller(cfg);
  p.start();
  pollers.set(cfg.icao, p);
}

app.get("/api/airports", async () => AIRPORTS);

app.get("/api/geometry/:icao", async (req, reply) => {
  const { icao } = req.params as { icao: string };
  const cfg = getAirport(icao);
  if (!cfg) return reply.code(404).send({ error: "Aeropuerto no configurado" });
  const file = path.join(geometryDir, `${cfg.icao}.json`);
  if (!existsSync(file)) return reply.code(404).send({ error: "Geometria no generada" });
  const raw = await readFile(file, "utf8");
  reply.type("application/json").send(raw);
});

app.get("/api/live/:icao", async (req, reply) => {
  const { icao } = req.params as { icao: string };
  const cfg = getAirport(icao);
  if (!cfg) return reply.code(404).send({ error: "Aeropuerto no configurado" });
  const p = pollers.get(cfg.icao)!;
  await p.ensureFresh();
  const now = Date.now();
  const age = (at: number) => (at ? Math.round((now - at) / 1000) : null);
  return {
    now,
    airport: cfg,
    aircraft: p.adsb.data ?? [],
    atis: p.atis.data
      ? {
          code: p.atis.data.code,
          text: p.atis.data.text,
          time: p.atis.data.time,
          landing: p.atis.data.landing,
          departing: p.atis.data.departing,
          updatedAt: p.atis.data.updatedAt,
        }
      : null,
    metar: p.metar.data
      ? {
          raw: p.metar.data.raw,
          flightCategory: p.metar.data.flightCategory,
          windDir: p.metar.data.windDir,
          windKt: p.metar.data.windKt,
          gustKt: p.metar.data.gustKt,
          visibility: p.metar.data.visibility,
          tempC: p.metar.data.tempC,
          altimeter: p.metar.data.altimeter,
        }
      : null,
    feeds: {
      adsb: { ageSec: age(p.adsb.at), ok: p.adsb.ok },
      atis: { ageSec: age(p.atis.at), ok: p.atis.ok },
      metar: { ageSec: age(p.metar.at), ok: p.metar.ok },
    },
  };
});

// En produccion sirve el build de la web (sin login, abierto en la LAN).
if (existsSync(webDist)) {
  await app.register(fastifyStatic, { root: webDist, prefix: "/" });
  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith("/api/")) return reply.code(404).send({ error: "No encontrado" });
    return reply.sendFile("index.html");
  });
}

const port = Number(process.env.PORT || 8080);
const host = process.env.HOST || "0.0.0.0";
app.listen({ port, host }).catch((err) => {
  app.log.error(err);
  process.exit(1);
});
