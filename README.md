# Aeropuertitos

Mapa vivo en miniatura de aeropuertos, para uso interno y sin login, inspirado en tinysfo.com. Arranca con **IAD (Washington Dulles)** y **DCA (Washington National)**, cada uno solo o juntos en la vista regional, y está pensada para sumar aeropuertos con poco trabajo. Todo el render es procedural desde datos abiertos (OSM y FAA NASR); no usa arte, tiles ni código de Tiny SFO.

## Qué muestra

- Mapa en canvas 2D dibujado desde geometría local de OpenStreetMap (sin servidores de tiles, anda offline en la LAN).
- Aviones en vivo por ADS-B, con interpolación entre actualizaciones para que el movimiento sea suave.
- Panel con pistas en uso (aterrizaje y despegue) leídas del ATIS, texto completo del ATIS, resumen METAR y estado de cada fuente.
- Buscador por callsign, matrícula o tipo; click en un avión para ver su ficha y seguirlo.
- Modo TV con `?tv=1`: pantalla completa que sigue aviones en el aire, ideal para dejarlo en una tele.
- **Fase 2**: rutas de rodaje predichas sobre un grafo de taxiways (línea punteada para el avión seleccionado), ocupación de stands/puertas (marcadores en el mapa y contador "Puertas ocupadas X de Y"), modo día/noche automático según el sol en el aeropuerto (o manual) con luces de pista reales de FAA NASR, y color de aerolínea por callsign en cada avión.
- **Fase 3**: vista inclinada (pseudo 3D) o cenital, edificios extruidos con alturas OSM, marcas de pista completas (umbrales, centerline, designadores rotados), siluetas de avión a escala real por tipo, entorno con rutas, agua, bosque y autos animados, viñeta de nubes, y vista **Regional IAD + DCA** en una sola escena.
- **Fase 4**: liveries pintadas por aerolínea y especiales por matrícula, modelos pseudo 3D por tipo con deriva vertical pintada, **colección de liveries vistas**, y edificios **oclusores** (los aviones pasan detrás de las terminales). Incluye además el fix del smearing del cache estático y de los umbrales de zoom en vista inclinada (ver la sección Fase 4).

## Arquitectura

- `server/` — Fastify + TypeScript. Pollers con cache en memoria por aeropuerto: ADS-B cada 5 s (adsb.fi v3, con fallback a adsb.lol), ATIS cada 60 s (atis.info), METAR cada 5 min (aviationweather.gov). En producción también sirve el build de la web.
- `web/` — Vite + React + TypeScript. Canvas propio, sin librerías de mapas. La transformación de vista (inclinada/cenital) vive en `web/src/view.ts` y los tamaños reales de avión en `web/src/aircraftTypes.ts`, ambos con tests (vitest, `npm test` en la raíz corre server y web).
- `scripts/fetch-geometry.mjs` — baja de Overpass (OpenStreetMap) las features `aeroway` del aeropuerto más el contexto visual de la Fase 3 (edificios con altura, rutas principales, agua, bosque/pasto, parkings), las proyecta a metros locales y escribe `web/public/geometry/<ICAO>.json`. En zonas urbanas aplica filtros de tamaño y distancia para que el archivo no se infle. Al final llama a `scripts/build-taxi-graph.mjs`, que arma el grafo de taxiways (nodos por snap de 15 m, aristas con largo) en `web/public/geometry/<ICAO>-taxi.json`.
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

Tests (parser de ATIS, proyección, grafo, stands, vista inclinada, tamaños de avión, fusión regional, liveries, colección, oclusión y decisión de cache estático):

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

## Fase 3 (hecha): calidad visual y vista regional

- **Vista inclinada o cenital**: proyección con compresión vertical 0,55 (look ~45°) compartida por render, hit-testing, pan y zoom (el zoom sigue al cursor). Selector "Vista: Inclinada / Cenital" en el panel, inclinada por defecto.
- **Edificios extruidos**: la geometría suma los edificios OSM con altura (tags `height`/`building:levels` o fallback por tipo: terminal 16 m, hangar 11 m, garage 12 m, torre de control 60 m). En vista inclinada se dibujan paredes sombreadas y techos claros en orden pintor; en cenital, techos planos. La torre se detecta por `aeroway=tower` o `service=aircraft_control` (los nodos `man_made=tower` a secas son torres de comunicaciones y se ignoran).
- **Detalle del campo**: designadores de pista rotados en ambos extremos, barras de umbral, centerline punteada y líneas de borde; centerline amarilla y letras de taxiway, y referencias de stand, al hacer zoom. Umbrales de zoom en constantes `ZOOM` de `web/src/App.tsx`.
- **Aviones a escala real**: siluetas procedurales (fuselaje, alas flecha, estabilizador, motores) dimensionadas por tipo (tabla de largo/envergadura para ~35 tipos, fallback por categoría ADS-B), con sombra según altitud y cola/motores en el color de la aerolínea.
- **Entorno y atmósfera**: rutas con autos animados, lagunas, bosque con árboles procedurales deterministas, textura de pasto moteada y viñeta de nubes suave en los bordes (tenue de noche). La capa estática se cachea en un canvas offscreen y solo se re-renderiza cuando la vista se asienta.
- **Segundo aeropuerto, DCA**: KDCA entró por el camino de configuración de siempre (config + geometría + grafo + NASR), con sus 3 pistas (01/19, 15/33, 04/22) y 119 stands.

### Vista Regional IAD + DCA

El selector suma la opción **Regional · IAD + DCA**: una sola escena con los dos aeropuertos en un marco de coordenadas compartido. El marco usa como origen el centro de IAD; la geometría de DCA (que se genera en metros locales a DCA) se traslada al cargarla sumando el vector entre orígenes calculado con la proyección real (el origen de DCA cae a unos +36,0 km este y -11,3 km sur del de IAD). Lo mismo se aplica a sus stands, luces y rutas de rodaje. Los aviones se piden a los dos endpoints `/api/live/<ICAO>` y se fusionan en el cliente deduplicando por hex (los círculos ADS-B de 25 NM se solapan; gana la posición más fresca). El panel (ATIS, METAR, puertas, detalle) sigue al aeropuerto de **enfoque**: se elige con los botones IAD/DCA, con un click en el mapa o al elegir un avión. Entre los dos aeropuertos no se dibuja geografía inventada: solo las dos placas detalladas sobre el fondo de pasto. El zoom permite alejar hasta encuadrar ambos (unos 45 km) y a esa escala se apagan marcas finas, árboles, autos y etiquetas.

## Fase 4 (hecha): liveries, modelos, colección, oclusores y fix de render

### Fix del render de la Fase 3 (smearing y umbrales)

Al desplegar la Fase 3 se vio que al mover o zoomear el mapa quedaban bandas y estelas (smearing), el brillo nocturno de taxiways tapaba el campo y las etiquetas de stands aparecían en masa en la vista inicial. Causas encontradas en el código y corregidas:

- **Smearing**: el cache de la capa estática se pegaba trasladado o escalado sin limpiar el canvas; cuando el pegado no cubría todo el viewport (pan, zoom-out), los píxeles de frames anteriores sobrevivían en los bordes. Ahora la decisión de pegar o re-renderizar vive en `web/src/staticCache.ts` (`planStatic`, con tests): el pegado solo se usa con transformaciones cercanas y **siempre** se rellena el fondo completo antes de pegar, así ningún píxel viejo puede sobrevivir.
- **Umbrales contra la escala equivocada**: los `ZOOM` se comparaban contra la escala cruda, que en vista inclinada vale ~1,8× más para el mismo encuadre (el eje Y se comprime 0,55). Todas las compuertas (etiquetas de stands y de pista, letras de taxiway, marcas, árboles, autos, luces) comparan ahora contra la **escala efectiva** (`scale × factor de inclinación`); en cenital el comportamiento no cambia. Las etiquetas de stands y las letras de taxiway quedan solo para zoom cercano.
- **Brillo nocturno explosivo**: el glow verde de taxiways se trazaba por frame sobre todas las taxiways, sin umbral y con ancho fijo. Ahora es sutil como en la Fase 2: solo con zoom efectivo ≥ 0,045, línea fina con tope de 2,5 px y alpha 0,15; las luces NASR tienen radio con tope y compuerta propia. Árboles y textura de pasto viven solo en la capa de suelo cacheada, nunca en el pase por frame.

### Liveries pintadas y modelos por tipo

- `web/src/liveries.ts`: esquema de pintura por aerolínea para los 35 prefijos (fuselaje, panza, cola con patrón: sólido, degradé, franja, globo abstracto, bandera u ondas; cheatline, motores, winglets), todo procedural y estilizado. La ficha del avión muestra el nombre de la livery.
- **Especiales por matrícula**: tabla best-effort de 12 liveries famosas que visitan IAD/DCA (Freedom One de Southwest, Team USA y Thank You de Delta, retros de American AirCal/TWA/Reno Air/PSA/US Airways, Friend Ship de United, More To Love y Salmon Thirty Salmon de Alaska, Blueprint de JetBlue). Una especial pisa el esquema de su aerolínea. Es datos editables: sumar o corregir una fila alcanza, sin tocar el render. Frontier varía el tono de cola por matrícula (sus colas llevan animales distintos) y se etiqueta "cola animal".
- **Modelos pseudo 3D por tipo**: en vista inclinada cada avión se dibuja con sombreado cilíndrico (luz arriba, panza oscura), deriva vertical con la altura de cola real del tipo (`tailHeight` en `web/src/aircraftTypes.ts`) pintada con el patrón de la livery, y realce por altitud (el modelo sube en pantalla y la sombra queda en el suelo). En cenital queda la silueta plana pero con la livery completa. El dibujo vive en `web/src/drawAircraft.ts` y el hit-testing usa el ancla dibujada (con realce), no la posición de suelo.

### Colección de liveries

Botón "Ver colección" en el panel: grilla de tarjetas (35 estándar + 12 especiales) pintadas con la misma función de dibujo del mapa. Una livery cuenta como **vista** solo cuando un avión con esa livery está dentro del viewport con escala efectiva ≥ 0,085 (regla en `web/src/collection.ts`), no por aparecer en el feed fuera de pantalla. Persiste en `localStorage` (`aeropuertitos-collection-v1`) con fecha de primera vista, cantidad de avistamientos (máximo 1 cada 10 min por livery) y última matrícula. Filtro "Solo especiales" y botón de reinicio con confirmación. Las no vistas se muestran en gris con "?".

### Edificios oclusores

La capa estática se partió en **suelo** (todo lo plano, cacheada como antes) y **elevados** (edificios extruidos). En vista inclinada, edificios y aviones se dibujan en una sola lista ordenada por la Y de pantalla de la base (edificio: su borde sur de suelo; avión: su Y de suelo menos el realce por altitud), así un avión bajo detrás de una terminal queda tapado y uno alto pasa sobre el techo. La geometría de extrusión se precalcula al cargar (`web/src/buildings.ts`) y por frame solo se dibuja lo visible. Salvaguardas: si hay más de 400 edificios visibles, se dibujan todos primero y los aviones encima (comportamiento Fase 3); a escala efectiva < 0,06 (regional) los edificios vuelven como techos planos dentro de la capa de suelo. La ruta de rodaje y los stands quedan en el suelo, también bajo los edificios.

## Ideas para la Fase 5

- Transcripciones ATC (LiveATC) por avión, como hace Tiny SFO, y rutas de rodaje desde las clearances reales (línea continua) en vez de predichas. (Sigue postergado a pedido.)
- SFO completo: board de flysfo.com, BART y Caltrain como en el original.
- Liveries fotorrealistas y modelos 3D reales por tipo (WebGL), y jet bridges por puerta.
