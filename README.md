# Aeropuertitos

Mapa vivo en miniatura de aeropuertos, para uso interno y sin login, inspirado en tinysfo.com. La Fase 1 arranca con **IAD (Washington Dulles)** y está pensada para sumar aeropuertos con poco trabajo.

## Qué muestra

- Mapa en canvas 2D dibujado desde geometría local de OpenStreetMap (sin servidores de tiles, anda offline en la LAN).
- Aviones en vivo por ADS-B, con interpolación entre actualizaciones para que el movimiento sea suave.
- Panel con pistas en uso (aterrizaje y despegue) leídas del ATIS, texto completo del ATIS, resumen METAR y estado de cada fuente.
- Buscador por callsign, matrícula o tipo; click en un avión para ver su ficha y seguirlo.
- Modo TV con `?tv=1`: pantalla completa que sigue aviones en el aire, ideal para dejarlo en una tele.
- **Fase 2**: rutas de rodaje predichas sobre un grafo de taxiways (línea punteada para el avión seleccionado), ocupación de stands/puertas (marcadores en el mapa y contador "Puertas ocupadas X de Y"), modo día/noche automático según el sol en el aeropuerto (o manual) con luces de pista reales de FAA NASR, y color de aerolínea por callsign en cada avión.

## Arquitectura

- `server/` — Fastify + TypeScript. Pollers con cache en memoria por aeropuerto: ADS-B cada 5 s (adsb.fi v3, con fallback a adsb.lol), ATIS cada 60 s (atis.info), METAR cada 5 min (aviationweather.gov). En producción también sirve el build de la web.
- `web/` — Vite + React + TypeScript. Canvas propio, sin librerías de mapas.
- `scripts/fetch-geometry.mjs` — baja de Overpass (OpenStreetMap) las features `aeroway` del aeropuerto, las proyecta a metros locales y escribe `web/public/geometry/<ICAO>.json`. Al final llama a `scripts/build-taxi-graph.mjs`, que arma el grafo de taxiways (nodos por snap de 15 m, aristas con largo) en `web/public/geometry/<ICAO>-taxi.json`.
- `scripts/fetch-nasr.mjs` — baja la suscripción NASR de 28 días de la FAA y escribe `web/public/geometry/<ICAO>-nasr.json` con la iluminación por pista y cabecera (borde HIRL/MIRL, centerline, TDZ, ALS, VGSI).
- El server calcula la ocupación de stands en cada respuesta de `/api/live/<ICAO>` (avión en tierra a menos de 40 m de un stand) y expone `GET /api/taxi-route/<ICAO>?fromLat=&fromLon=&to=dep|arr` con la ruta predicha (Dijkstra sobre el grafo) en metros locales.
- Sin base de datos y sin autenticación en ningún lado.

## Cómo correrlo local

```bash
npm install
npm run dev     # server en :8080 y web en :5173 (con proxy a la API)
```

Build de producción:

```bash
npm run build
npm start       # todo en :8080
```

Tests (parser de ATIS y proyección):

```bash
npm test
```

## Cómo agregar un aeropuerto

1. Sumar la entrada en `server/src/config/airports.ts` (icao, iata, nombre, lat, lon, radio ADS-B, zona horaria) y el centro en `scripts/fetch-geometry.mjs` y `scripts/fetch-nasr.mjs`.
2. Generar la geometría y el grafo de taxiways: `node scripts/fetch-geometry.mjs KXXX`.
3. Generar los datos NASR: `node scripts/fetch-nasr.mjs KXXX`.
4. Reiniciar. El aeropuerto aparece solo en el selector de la UI.

## Fuentes de datos y sus términos

- **OpenStreetMap** — geometría del mapa, licencia ODbL, © OpenStreetMap contributors. Hay que mantener la atribución.
- **adsb.fi** — posiciones ADS-B. Uso personal y no comercial, máximo 1 request por segundo, con atribución. Por eso esta app es de uso interno. Fallback: **adsb.lol** (ODbL).
- **atis.info** — ATIS digital de la FAA, `GET https://atis.info/api/<ICAO>`, sin clave.
- **aviationweather.gov** — METAR oficial, sin clave.
- **FAA NASR** — iluminación de pistas (suscripción pública de 28 días, sin clave), baja con `scripts/fetch-nasr.mjs`.
- **FlightAware AeroAPI** (opcional) — si se define `AEROAPI_KEY`, el server puede sumar origen, destino y estado de vuelo. Sin la clave, la Fase 1 muestra lo que da ADS-B: callsign, matrícula, tipo, altitud, velocidad y rumbo.

Proyecto interno de fan, sin afiliación con ningún aeropuerto ni con las fuentes citadas.

## Fase 2 (hecha)

- **Rutas de rodaje predichas**: grafo de taxiways generado desde la geometría OSM y ruteo Dijkstra. Para el avión en tierra seleccionado se dibuja la ruta punteada (es predicción, no clearance): a la pista de despegue del ATIS si está en un stand o en movimiento, o a la zona de terminales si está detenido fuera de stand. Endpoint `GET /api/taxi-route/<ICAO>`.
- **Ocupación de puertas**: stands de la geometría OSM cruzados con ADS-B en tierra (radio 40 m). Contador en el panel, marcadores en el mapa y "Stand/Puerta" en la ficha del avión.
- **Día/noche e iluminación NASR**: modo automático según salida/puesta del sol en el aeropuerto (día desde 30 min antes del amanecer hasta 30 min después del atardecer) o manual (Auto / Día / Noche). De noche se oscurece la paleta, brillan las centerlines de taxiway en verde y se encienden las luces de borde (cada 60 m) y de centerline (cada 15 m) de las pistas que NASR marca con esos sistemas.
- **Colores por aerolínea**: tabla de prefijos ICAO del callsign (35 aerolíneas) con nombre y color de marca. El avión se rellena con ese color y la ficha muestra la aerolínea. Es color plano, no livery pintada.

## Ideas para la Fase 3

- Transcripciones ATC (LiveATC) por avión, como hace Tiny SFO, y rutas de rodaje desde las clearances reales (línea continua) en vez de predichas.
- SFO completo: board de flysfo.com, BART y Caltrain como en el original.
- Liveries pintadas y modelos 3D por tipo de avión, con colección de liveries vistas.
- Edificios oclusores (que los aviones pasen detrás de las terminales) y viñeta de nubes como el original.
