# Aeropuertitos

Mapa vivo en miniatura de aeropuertos, para uso interno y sin login, inspirado en tinysfo.com. La Fase 1 arranca con **IAD (Washington Dulles)** y está pensada para sumar aeropuertos con poco trabajo.

## Qué muestra

- Mapa en canvas 2D dibujado desde geometría local de OpenStreetMap (sin servidores de tiles, anda offline en la LAN).
- Aviones en vivo por ADS-B, con interpolación entre actualizaciones para que el movimiento sea suave.
- Panel con pistas en uso (aterrizaje y despegue) leídas del ATIS, texto completo del ATIS, resumen METAR y estado de cada fuente.
- Buscador por callsign, matrícula o tipo; click en un avión para ver su ficha y seguirlo.
- Modo TV con `?tv=1`: pantalla completa que sigue aviones en el aire, ideal para dejarlo en una tele.

## Arquitectura

- `server/` — Fastify + TypeScript. Pollers con cache en memoria por aeropuerto: ADS-B cada 5 s (adsb.fi v3, con fallback a adsb.lol), ATIS cada 60 s (atis.info), METAR cada 5 min (aviationweather.gov). En producción también sirve el build de la web.
- `web/` — Vite + React + TypeScript. Canvas propio, sin librerías de mapas.
- `scripts/fetch-geometry.mjs` — baja de Overpass (OpenStreetMap) las features `aeroway` del aeropuerto, las proyecta a metros locales y escribe `web/public/geometry/<ICAO>.json`.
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

1. Sumar la entrada en `server/src/config/airports.ts` (icao, iata, nombre, lat, lon, radio ADS-B, zona horaria) y el centro en `scripts/fetch-geometry.mjs`.
2. Generar la geometría: `node scripts/fetch-geometry.mjs KXXX`.
3. Reiniciar. El aeropuerto aparece solo en el selector de la UI.

## Fuentes de datos y sus términos

- **OpenStreetMap** — geometría del mapa, licencia ODbL, © OpenStreetMap contributors. Hay que mantener la atribución.
- **adsb.fi** — posiciones ADS-B. Uso personal y no comercial, máximo 1 request por segundo, con atribución. Por eso esta app es de uso interno. Fallback: **adsb.lol** (ODbL).
- **atis.info** — ATIS digital de la FAA, `GET https://atis.info/api/<ICAO>`, sin clave.
- **aviationweather.gov** — METAR oficial, sin clave.
- **FAA NASR** — datos de referencia de pistas (dominio público), pensado para enriquecer la geometría en fases próximas.
- **FlightAware AeroAPI** (opcional) — si se define `AEROAPI_KEY`, el server puede sumar origen, destino y estado de vuelo. Sin la clave, la Fase 1 muestra lo que da ADS-B: callsign, matrícula, tipo, altitud, velocidad y rumbo.

Proyecto interno de fan, sin afiliación con ningún aeropuerto ni con las fuentes citadas.

## Ideas para la Fase 2

- Rutas de rodaje (grafo de taxiways de OSM + clearances).
- Puertas y ocupación de stands cruzando ADS-B en tierra con el board del aeropuerto.
- Transcripciones ATC (LiveATC) por avión, como hace Tiny SFO.
- SFO completo: board de flysfo.com, BART y Caltrain como en el original.
- Iluminación de pistas de noche con datos FAA NASR y modo día/noche según hora local.
- Liveries y modelos por tipo de avión.
