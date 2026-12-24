# Aeropuertitos

Mapa vivo en miniatura de aeropuertos, para uso interno y sin login, inspirado en tinysfo.com. Muestra **un aeropuerto a la vez**: IAD (Washington Dulles), DCA (Washington National), BOG (Bogotá El Dorado) y MVD (Montevideo Carrasco). Al cambiar de aeropuerto se conserva la última geometría, tráfico, clima y reproducción de cada campo, así volver no obliga a pedir de nuevo. Todo el render es procedural desde datos abiertos (OSM y FAA NASR); no usa arte, tiles ni código de Tiny SFO.

## Cambios recientes

- **2026-12-23**: los people movers de IAD rodean la huella de cada avión en tierra y, si el paso se cierra, recalculan la ruta; los camiones de servicio no entran a taxiways ni a stands. Las alas tienen perfil con borde redondeado y las góndolas quedan por delante del ala. El anillo de nubes es opaco y fuera de su hueco no se dibuja suelo, casas, postes ni autos. ``
- **2026-12-23**: un aeropuerto por vez (se retira la vista Regional); caché por ICAO al volver; estados de carga y reintento; callsigns en el encuadre inicial; ficha honesta (`sin datos`, edad de la señal, rumbo/VS/squawk); geometría HTTP con ETag y gzip; ocupación de stands a 25 m, detenido y exclusiva; horas de observación METAR/ATIS/TAF/NAS; MSAA y piso de DPR por escalón de calidad; anchos de pista y conectores de cabecera en SUMU. El grafo de SUMU queda en 230 nodos y 237 aristas.

## Qué muestra

- Mapa WebGL de tinta dibujado desde geometría local de OpenStreetMap (sin servidores de tiles). Un aeropuerto por escena: IAD, DCA, BOG o MVD.
- Aviones en vivo por ADS-B, con interpolación entre actualizaciones. Al volver a un campo se pinta el último snapshot cacheado; la edad se muestra si el dato ya no está fresco. Si el feed falla, los aviones se congelan y se apagan, con reintento en el mapa.
- Panel con pistas en uso leídas del ATIS (solo EEUU), resumen METAR con unidades de visibilidad y hora de observación, y estado de cada fuente. En BOG y MVD el ATIS se declara no cubierto.
- Buscador por callsign, matrícula, tipo o hex (desde 2 letras, Enter elige el primero); click o lista de aviones para ver la ficha. Datos faltantes dicen `sin datos`.
- Modo TV (desde la tarjeta o con `?tv=1`): pantalla limpia que sigue aviones interesantes, con callsign visible. Esc o un toque para salir.
- **Fase 2**: rutas de rodaje predichas sobre un grafo de taxiways (línea punteada para el avión seleccionado), ocupación de stands/puertas (marcadores en el mapa y contador "Puertas ocupadas X de Y"), modo día/noche automático según el sol en el aeropuerto (o manual) con luces de pista reales de FAA NASR, y color de aerolínea por callsign en cada avión.
- **Fase 3**: vista inclinada (pseudo 3D) o cenital, edificios extruidos con alturas OSM, marcas de pista completas (umbrales, centerline, designadores rotados), siluetas de avión a escala real por tipo, entorno con rutas, agua, bosque y autos animados, viñeta de nubes, y vista **Regional IAD + DCA** en una sola escena.
- **Fase 4**: liveries pintadas por aerolínea y especiales por matrícula, modelos pseudo 3D por tipo con deriva vertical pintada, **colección de liveries vistas**, y edificios **oclusores** (los aviones pasan detrás de las terminales). Incluye además el fix del smearing del cache estático y de los umbrales de zoom en vista inclinada (ver la sección Fase 4).
- **Fase 5**: vista inclinada en **3D real con WebGL** (three.js) para un aeropuerto por vez: modelos procedurales por tipo con texturas de livery generadas, edificios como prismas con oclusión real por profundidad, sombras, luces NASR de noche y **jet bridges por puerta** que se acoplan al avión parado. La cenital, la vista Regional y el modo TV siguen en el motor 2D; si WebGL no está disponible, la inclinada cae al 2D clásico con un aviso (ver la sección Fase 5).
- **Fase 11**: la **Regional inclinada también en WebGL**: las dos placas (IAD y DCA) en una misma escena 3D con sus suelos en alta resolución por zonas, edificios, luces completas, jet bridges, vehículos y la cámara libre, con los presupuestos de calidad compartidos entre placas (ver la sección Fase 11).
- **Fase 12**: el suelo, en serio: selector **Suelo** con dos modos en WebGL. **Detallado** (default): el dibujo propio enriquecido con losas de hormigón, goma en zonas de contacto, manchas de puerta, lead-ins pintados y pasto con variación, horneado en las texturas sin costo por frame. **Satelital**: foto real de Esri World Imagery servida por un proxy propio con caché en disco, con calificación nocturna y fallback automático. La fase incluye además el rebalanceo de luz día/noche (la noche deja de ser un pozo: floodlights de plataforma horneados y charco de luz bajo cada avión estacionado) y la entrada anticipada de los tiles de detalle contra el desenfoque al hacer zoom (ver la sección Fase 12).
- **Fase 6**: rendimiento y UI: selectores de **Calidad** (Alta/Media/Baja/Automática) y de **Motor** (Automático/3D WebGL/Clásico 2D) persistidos, tope de FPS y sombras WebGL bajo demanda, **tarjeta flotante** con la ficha del avión al hacer click (picking por raycast en 3D), **menú lateral plegable** (botón « o tecla M) con barra flotante, y readout de fps en vivo (ver la sección Fase 6).
- **Fase 6.1 (fix)**: la vista cenital quedaba en blanco al salir de la inclinada WebGL; la selección de renderer ahora es una función pura testeada sobre toda la matriz de modos y el flag de "GL activo" ya no se escribe durante el render (ver la sección Fase 6.1).
- **Fase 7**: usable en el celular (probado por el usuario en **Safari de iPhone**, donde no se podía ni mover ni hacer zoom): gestos táctiles completos (pan, pinza, tap, doble tap, botones + / −), layout responsive tipo app con hoja inferior, e instalable en la pantalla de inicio (PWA sin service worker) (ver la sección Fase 7).

## Arquitectura

- `server/` — Fastify + TypeScript. Pollers con cache en memoria por aeropuerto: ADS-B cada `ADSB_POLL_SEC` (5, 10 o 30; por defecto 10; adsb.fi v3, con fallback a adsb.lol y OpenSky), ATIS cada 60 s (atis.info, solo EEUU), METAR cada 5 min (aviationweather.gov). En producción también sirve el build de la web. Al volver a un aeropuerto se sirve el último snapshot; no se fuerza un fetch ADS-B solo porque cambió el foco.
- `web/` — Vite + React + TypeScript. Un aeropuerto por escena. La geometría, el NASR, el vivo, el clima y el radar se guardan por ICAO; al volver se pinta el último snapshot y solo se pide de nuevo si ya venció el intervalo normal. El renderer WebGL con three.js vive en `web/src/gl/` (tinta). Todo el 3D es procedural y empaquetado: ningún modelo ni textura se descarga en runtime.
- `scripts/fetch-geometry.mjs` — baja de Overpass (OpenStreetMap) las features `aeroway` del aeropuerto más el contexto visual de la Fase 3 (edificios con altura, rutas principales, agua, bosque/pasto, parkings), las proyecta a metros locales y escribe `web/public/geometry/<ICAO>.json`. En zonas urbanas aplica filtros de tamaño y distancia para que el archivo no se infle. Al final llama a `scripts/build-taxi-graph.mjs`, que arma el grafo de taxiways (nodos por snap de 15 m, aristas con largo) en `web/public/geometry/<ICAO>-taxi.json`.
- `scripts/fetch-nasr.mjs` — baja la suscripción NASR de 28 días de la FAA y escribe `web/public/geometry/<ICAO>-nasr.json` con la iluminación por pista y cabecera (borde HIRL/MIRL, centerline, TDZ, ALS, VGSI).
- El server calcula la ocupación de stands una vez por poll ADS-B: avión en tierra detenido a menos de 25 m, un ocupante por stand, con el mismo veto de pavimento que el cliente. `/api/geometry` y `/api/taxigraph` se sirven con caché en memoria, ETag y gzip. `GET /api/taxi-route/<ICAO>?fromLat=&fromLon=&to=dep|arr` devuelve la ruta predicha (Dijkstra sobre el grafo) en metros locales.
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

Tests (parser de ATIS, proyección, grafo, stands, vista inclinada, tamaños de avión, caché por aeropuerto, liveries, colección, oclusión y cache HTTP de geometría):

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
- **Ocupación de puertas**: stands de la geometría OSM cruzados con ADS-B en tierra detenido (radio 25 m, un ocupante por stand). Contador en el panel, marcadores en el mapa y "Stand/Puerta" en la ficha del avión.
- **Día/noche e iluminación NASR**: modo automático según salida/puesta del sol en el aeropuerto (día desde 30 min antes del amanecer hasta 30 min después del atardecer) o manual (Auto / Día / Noche). De noche se oscurece la paleta, brillan las centerlines de taxiway en verde y se encienden las luces de borde (cada 60 m) y de centerline (cada 15 m) de las pistas que NASR marca con esos sistemas.
- **Colores por aerolínea**: tabla de prefijos ICAO del callsign (35 aerolíneas) con nombre y color de marca. El avión se rellena con ese color y la ficha muestra la aerolínea. Es color plano, no livery pintada.

## Fase 3 (hecha): calidad visual y vista regional

- **Vista inclinada o cenital**: proyección con compresión vertical 0,55 (look ~45°) compartida por render, hit-testing, pan y zoom (el zoom sigue al cursor). Selector "Vista: Inclinada / Cenital" en el panel, inclinada por defecto.
- **Edificios extruidos**: la geometría suma los edificios OSM con altura (tags `height`/`building:levels` o fallback por tipo: terminal 16 m, hangar 11 m, garage 12 m, torre de control 60 m). En vista inclinada se dibujan paredes sombreadas y techos claros en orden pintor; en cenital, techos planos. La torre se detecta por `aeroway=tower` o `service=aircraft_control` (los nodos `man_made=tower` a secas son torres de comunicaciones y se ignoran).
- **Detalle del campo**: designadores de pista rotados en ambos extremos, barras de umbral, centerline punteada y líneas de borde; centerline amarilla y letras de taxiway, y referencias de stand, al hacer zoom. Umbrales de zoom en constantes `ZOOM` de `web/src/App.tsx`.
- **Aviones a escala real**: siluetas procedurales (fuselaje, alas flecha, estabilizador, motores) dimensionadas por tipo (tabla de largo/envergadura para ~35 tipos, fallback por categoría ADS-B), con sombra según altitud y cola/motores en el color de la aerolínea.
- **Entorno y atmósfera**: rutas con autos animados, lagunas, bosque con árboles procedurales deterministas, textura de pasto moteada y viñeta de nubes suave en los bordes (tenue de noche). La capa estática se cachea en un canvas offscreen y solo se re-renderiza cuando la vista se asienta.
- **Segundo aeropuerto, DCA**: KDCA entró por el camino de configuración de siempre (config + geometría + grafo + NASR), con sus 3 pistas (01/19, 15/33, 04/22) y 119 stands.

### Un aeropuerto a la vez

El selector ofrece IAD, DCA, BOG y MVD. `?a=ICAO` abre ese campo; `?a=REGIONAL` cae a KIAD. Al cambiar de aeropuerto se deja de pedir ADS-B del anterior (el server solo pide el ICAO en foco) y se guarda su último estado. Al volver se reconstruye la escena desde la geometría cacheada y se pintan los aviones del último snapshot; no se fuerza un fetch solo porque el campo volvió a estar activo. La edad del snapshot se muestra si el dato ya no está fresco.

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

## Fase 5 (hecha): WebGL, modelos 3D por tipo, liveries con textura y jet bridges

### Alcance y fallback

La **vista Inclinada de un solo aeropuerto** (IAD o DCA) la dibuja un renderer WebGL con three.js (`web/src/gl/renderer.ts`, componente `web/src/gl/GlView.tsx`). La vista Cenital, la escena Regional y el modo TV quedan en el motor canvas 2D de las Fases 1-4, sin cambios. Si WebGL no está disponible o el renderer falla al iniciar o en runtime, se muestra una vez el aviso "WebGL no disponible, vista clásica" y la inclinada sigue en 2D: nunca queda una pantalla en blanco. El canvas GL va sobre el 2D con `pointer-events: none`, así el pan, el zoom al cursor y el click para seleccionar siguen en los handlers de siempre, y el estado de vista (centro + escala) es el mismo objeto para ambos motores: cambiar de modo conserva el encuadre.

La cámara es ortográfica, azimut norte y elevación `asin(0,55)`: la compresion vertical resulta exactamente el `TILT_FACTOR` del 2D, por eso las posiciones en pantalla coinciden con `worldToScreen` y el picking usa las anclas proyectadas que el renderer escribe por frame. Iluminación: hemisférica + sol direccional con sombras PCF suaves (mapa 2048 que sigue el centro de la vista), ACES, antialias, pixelRatio capado a 2. El render se pausa con la pestaña oculta y se libera todo (geometrías, texturas, renderer) al salir del modo GL. Con más de 100 aviones visibles, los aviones dejan de proyectar sombras.

### Escena

- **Suelo**: el mismo render 2D de la capa de suelo (`drawGroundLayer`) dibujado a un canvas de alta resolución sobre la extensión del campo de vuelo (pistas, taxiways, plataformas, terminales, stands, hangares, con 250 m de margen) y usado como textura de un plano. El lado largo se capa a 4096 px: en **IAD** la textura es 2782×4096 px a **1,87 m/px**; en **DCA**, 4096×3017 px a **0,91 m/px**. De noche se regenera con la paleta nocturna. Debajo va un plano base color pasto para el fuera de extensión.
- **Edificios**: prismas extruidos reales desde los polígonos OSM y las alturas de la Fase 4, fusionados en un solo mesh con materiales de techo (claro cálido) y pared (sombreada). De noche las paredes llevan una textura procedural de ventanitas encendidas. El test de profundidad da **oclusión real**: un avión detrás de una terminal queda tapado por ella, sin orden de pintor (esto reemplaza a los oclusores 2D de la Fase 4 en este modo).
- **Luces NASR**: de noche, los puntos de luz de pista/taxiway precalculados se dibujan como puntos emisivos aditivos.

### Modelos 3D por tipo y liveries con textura

Cada avión es un modelo low-poly **construido en código** (`web/src/gl/aircraftModel.ts`), parametrizado por tipo desde `aircraftTypes.ts` más `web/src/gl/modelParams.ts` (36 tipos con radio de fuselaje propio; familia widebody/narrowbody/regional/turbohélice, cantidad y posición de motores —CRJ con motores traseros y cola en T—, morro redondo o en punta, ala alta en turbohélices con discos de hélice que giran, y variante cargo sin ventanillas para FDX/UPS/ATI): fuselaje por torno con morro y cono de cola, alas extruidas con flecha y diedro, estabilizadores, deriva vertical, motores como cilindros, tren simple. Objetivo ~2.000-6.000 triángulos por avión; las geometrías se comparten por tipo y los materiales por livery.

Las **liveries son texturas generadas** (`web/src/gl/liveryTexture.ts`) desde los specs de la Fase 4 (`web/src/liveries.ts` sigue siendo la única fuente: 35 aerolíneas + 12 especiales por matrícula + la variación de cola de Frontier por avión): textura lateral 1024×256 con color de fuselaje, panza, cheatline, banda de ventanillas individuales, puertas, títulos de la aerolínea, matrícula y detalle de bandera (en cargo, sin ventanillas y títulos grandes), y textura de cola 512×512 con el patrón de cada marca (globo de United, franjas bandera de American, ondas de JetBlue, etc.). Se cachean por livery y se liberan al desmontar. La altitud se mapea a Y real en metros con tope visual de 900 m para que los sobrevuelos no se vayan del cuadro; hay banqueo por velocidad de giro (capado a 25°) y pitch por velocidad vertical (capado a 12°), suavizados. El avión seleccionado lleva el anillo en el suelo y el panel de siempre; el modo Seguir funciona igual, y la regla de la **colección** también cuenta aviones vistos en WebGL (mismo predicado de la Fase 4 sobre las anclas proyectadas).

### Jet bridges por puerta

Solo en WebGL (`web/src/gl/jetBridge.ts`, matemática pura con tests). Para cada stand con ref se precalcula la rotonda: el punto del borde del edificio/terminal/hangar más cercano al stand, si está a ≤ 60 m. Cobertura: **IAD 55 de 165 stands con ref** (170 totales) y **DCA 69 de 108** (119 totales); el resto son stands remotos o de carga sin edificio cercano y no tienen puente. Cuando la ocupación de stands (la misma de la Fase 2: avión en tierra a menos de 40 m) marca un avión parado (velocidad < 2 kt) por más de **10 s**, el puente se extiende en ~1,5 s: dos segmentos telescópicos acanalados con su franja de ventanas, cabina sobre la **puerta delantera izquierda** (posición + rumbo: +0,32 × largo, radio + 0,4 m a la izquierda) y columna con bogie. Si el avión se mueve o sale del radio, el puente se retrae al tocón junto a la rotonda. En el motor 2D no hay puentes, como hasta la Fase 4.

### Cómo sumar un tipo o una livery

- **Tipo nuevo**: agregar la fila en `web/src/aircraftTypes.ts` (largo, envergadura, altura de cola) y, si el radio de fuselaje difiere del default de su familia, en `RADIUS_BY_TYPE` de `web/src/gl/modelParams.ts`. Motores traseros, turbohélice o morro en punta se declaran en los sets del mismo archivo.
- **Livery nueva**: agregar o corregir el spec en `web/src/liveries.ts` (o una especial en `SPECIAL_LIVERIES` con su matrícula). El 2D y las texturas 3D salen del mismo spec.

## Fase 6 (hecha): rendimiento, selectores, tarjeta del avión y menú plegable

Motivada por el uso real en la Raspberry Pi: "funciona, pero la interfaz es lenta aunque el uso de CPU es bajo". Diagnóstico hecho sobre el código (no sobre suposiciones) y arreglo de cada causa encontrada:

### Diagnóstico de rendimiento (causas raíz encontradas en el código)

1. **Ningún loop tenía tope de FPS.** El loop 2D de `App.tsx` y el loop WebGL de `gl/renderer.ts` corrían a pleno `requestAnimationFrame`, y en modo WebGL corrían los dos a la vez. *Arreglo:* tope por escalón de calidad (60 en Alta, 30 en Media/Baja) en ambos loops.
2. **El shadow map WebGL se re-renderizaba en cada frame.** `renderer.shadowMap.autoUpdate` quedaba en su default `true` y `updateSun` mutaba la cámara de sombras por frame: escena completa a 2048 px PCF-soft por frame aunque nada se moviera. Es costo de GPU (fill-rate), no de CPU: consistente con "uso bajo pero lento". *Arreglo:* `autoUpdate = false` y `needsUpdate` solo cuando cambian la vista, la luz, las posiciones de los aviones (cuantizadas) o un puente en animación; escena quieta = cero costo de sombras.
3. **Asignaciones por frame.** El snapshot para el renderer GL creaba un array y un objeto nuevos por avión en cada frame; el renderer asignaba un `Vector2` y un `Map` por frame; el loop 2D asignaba el `Map` de anclas, un `CanvasPattern` y un spread `{...car}` por auto en cada frame. *Arreglo:* pool de objetos por hex para el snapshot, objetos scratch reutilizados en el renderer, mapa de anclas con `clear()`, patrón cacheado y `carPosition` con parámetro de distancia.
4. **Bug latente de resize con DPR fraccionario.** El chequeo `canvas.width !== W * dpr` sin redondear nunca coincide cuando `devicePixelRatio` es fraccionario (1.25/1.5, típico con escalado de escritorio): la caché estática y la viñeta se invalidaban **en cada frame** y la capa de suelo se re-renderizaba completa a 60 fps. *Arreglo:* comparación y asignación redondeadas.
5. **Verificado que NO era causa:** no hay `setState` dentro de los loops de dibujo; React solo se actualiza al ritmo del poll (5 s), del reloj (20 s) y de la colección (1,5 s). Las posiciones interpoladas siempre vivieron en refs. La textura de suelo WebGL y la capa estática 2D ya solo se regeneraban al cambiar de aeropuerto o de paleta.

### Selectores (sección Rendimiento del panel, persistidos)

- **Calidad** (`localStorage` `aeropuertitos-calidad`): **Alta** (pixelRatio ≤ 2, sombras 2048, 60 fps, textura de suelo 4096), **Media** (≤ 1,5, sombras 1024, 30 fps, textura 3072), **Baja** (pixelRatio 1, sombras apagadas, 30 fps, textura 2048, sin animación de autos ni viñeta) y **Automática** (default): arranca en Media, evalúa los fps medidos en ventanas de 4 s; con promedio < 25 baja un escalón, y solo sube tras **dos** ventanas seguidas > 55 (histéresis anti-oscilación). La lógica pura vive en `web/src/quality.ts`, con tests. El panel muestra los fps en vivo (fila "Rendimiento": `N fps · escalón`), actualizado a 1 Hz.
- **Motor** (`localStorage` `aeropuertitos-motor`): **Automático** (WebGL si está disponible), **3D WebGL** (fuerza GL en la inclinada de un aeropuerto; si no hay WebGL, aviso y 2D) y **Clásico 2D** (WebGL ni se inicializa). Cambiar de motor no pierde encuadre ni selección: el estado de vista es compartido.

### Tarjeta flotante del avión

Click en un avión (en 2D o en WebGL) abre una **tarjeta flotante** abajo a la izquierda del mapa, además de la ficha del panel: callsign grande, aerolínea y livery (con ★ si es especial), tipo y matrícula, altitud (o "En tierra"), velocidad, rumbo, velocidad vertical si está en el aire, squawk si la fuente lo trae y stand/puerta si está parado. Botones **Seguir** y **Ruta** (solo en tierra; muestra/oculta la ruta de rodaje) y cierre con × o con **Esc**. Los valores se refrescan como máximo 2 veces por segundo desde un snapshot (`web/src/selectedInfo.ts`), nunca por frame. Origen/destino no se muestran: la fuente ADS-B no los provee y no se inventan.

**Picking:** en WebGL el click se resuelve por **raycast contra los modelos 3D** (posición real del modelo con su realce por altitud); si el raycast no acierta, cae al método por anclas proyectadas de la Fase 5 y, en 2D, al de la Fase 4. Click en el mapa vacío cierra la tarjeta y limpia la selección, como antes.

### Menú plegable

El botón **«** del encabezado del panel (o la tecla **M**) oculta el menú lateral por completo y el mapa queda a pantalla completa (el canvas ya era a ventana completa: el encuadre no se toca). Con el menú oculto queda una **barra flotante** arriba a la izquierda con ☰ para volver, el selector de escena (IAD/DCA/Regional) y el toggle Inclinada/Cenital, así la app se sigue usando entera. El estado persiste (`localStorage` `aeropuertitos-menu`). El modo TV no cambia.

## Fase 6.1 (fix): la vista cenital quedaba en blanco y congelada

Bug reportado tras desplegar la Fase 6 en la Raspberry Pi: la vista inclinada con WebGL andaba bien, pero al pasar a **Cenital** la pantalla quedaba en blanco y trabada ("se tranca y no veo nada").

**Causa raíz (en el código, `web/src/App.tsx`):** quién dibuja cada frame se decidía con un ref escrito **durante el render** (`glActiveRef.current = glEnabled && glStatus === "ready"`). Escribir refs durante el render no es confiable: React puede ejecutar pasadas de render que nunca se confirman y las escrituras de refs de una pasada descartada no se revierten. Si el ref quedaba en `true` con el árbol ya confirmado en cenital (GlView desmontado), el loop 2D hacía early-return para siempre y el canvas cenital no se dibujaba jamás. Contribuía que `glStatus` nunca volvía a `"unknown"` al desmontar GlView: una vez `"ready"`, quedaba `"ready"` para siempre, así que cualquier desacuerdo entre el ref y el árbol montado se resolvía a favor de un WebGL que ya no existía.

**Arreglo estructural (sin features nuevas):**

- La decisión vive en una función pura, `web/src/rendererSelect.ts` (`shouldMountGl` / `resolveRenderer`), testeada sobre la matriz completa (inclinada/cenital × Motor auto/gl/2d × GL listo/no × escena simple/regional × TV): hay exactamente un renderer activo por combinación, **cenital siempre resuelve al motor 2D** y el canvas GL ni se monta en cenital, regional, TV o Motor 2D.
- `glActiveRef` solo se escribe desde un efecto (post-confirmación) y desde el cleanup de desmontaje de GlView (`onUnmount`), que además resetea `glStatus` a `"unknown"`: un montaje nuevo nunca hereda el "ready" de un renderer anterior.
- La compuerta de FPS es la función pura `fpsGateAllows` (`web/src/quality.ts`): el primer frame siempre dibuja y un tope inválido nunca cierra la compuerta para siempre. Tras cualquier cambio de vista, escena o motor, el primer frame 2D se fuerza y se invalidan las cachés de capa estática y viñeta.
- El cuerpo de dibujo 2D quedó envuelto en try/catch con registro (el loop ya agendaba el próximo rAF al entrar, así que sobrevive) y hay un **watchdog**: si ningún frame 2D se completa en 2 s, se resetean la capa estática y la viñeta y se fuerza un re-render completo. El canvas 2D no puede quedar en blanco de forma permanente.

## Fase 7 (hecha): móvil, gestos táctiles y PWA instalable

Reporte del usuario tras probar en su **iPhone con Safari**: "no puedo ni hacer zoom ni moverme. En la pantalla no puedo hacer absolutamente nada". Diagnóstico verificado en el código: la interacción era solo de mouse (un único puntero en un ref, zoom únicamente con rueda, sin gesto de pinza, sin manejar `pointercancel`), Safari además se quedaba con los gestos de página (su pinza y su doble tap hacen zoom de página), y el panel fijo de 288 px ocupaba casi toda la pantalla del teléfono.

### Gestos (una sola capa para 2D y WebGL)

Los eventos viven en el canvas 2D y el canvas GL es `pointer-events: none`, así que una única capa de gestos sirve para los dos motores. La máquina de estados y la matemática son puras y están testeadas en `web/src/gestures.ts` (`GestureTracker`, `pinchView`, `zoomAtPoint`):

- **Un dedo**: pan, con la misma aritmética de siempre y umbral anti-jitter para que un tap no mueva el mapa ni cancele el seguimiento.
- **Dos dedos (pinza)**: zoom por cociente de distancias anclado en el punto medio (el punto de mundo bajo el punto medio no se mueve, invariante testeada) más pan siguiendo al punto medio.
- **Tap** (menos de 6 px y de 300 ms): selecciona un avión o limpia la selección, igual que el click.
- **Doble tap**: zoom de un paso (×1,4) anclado en el tap, sin seleccionar.
- **Botones flotantes + / −** de 48 px al costado derecho, visibles en pantallas táctiles (`pointer: coarse`) o angostas.
- El mouse y la rueda quedan exactamente como estaban, y valen los invariantes de la Fase 6.1 (el primer frame tras un cambio se dibuja siempre).

**Blindaje específico para Safari iOS** (su navegador es el objetivo principal): Pointer Events está soportado desde iOS 13, pero Safari tiene gestos propios de página que compiten con el mapa. Se neutralizan por tres vías redundantes: `touch-action: none` en el canvas (CSS), `preventDefault` en `gesturestart`/`gesturechange` (los eventos propietarios de zoom de página de Safari) sobre el canvas, y `preventDefault` en `touchmove` a nivel documento con `passive: false` cuando el toque cae sobre el mapa (el panel y sus listas siguen scrolleando normal). El doble tap de Safari queda anulado por el `touch-action: none` más el viewport con `viewport-fit=cover` (sin `user-scalable=no`, que no hace falta y perjudica la accesibilidad).

### Layout tipo app (breakpoint 760 px)

- El panel pasa a ser una **hoja inferior** (bottom sheet) de hasta 70 dvh con asa visual y botón de cierre, con su propio scroll contenido. En el celular **arranca oculto** si nunca se guardó preferencia (la preferencia guardada manda siempre, en cualquier dispositivo; el default móvil no se persiste hasta que el usuario toca el toggle, así el escritorio no hereda defaults del teléfono).
- La barra flotante (☰, selector de escena, Inclinada/Cenital) se vuelve **barra superior compacta** a todo ancho.
- La ficha del avión es una **hoja inferior de ancho completo** con botones grandes.
- La colección pasa a pantalla completa en el celular.
- Pulido global: layout en `100dvh` (en iPhone Safari `100vh` incluye el área bajo la barra de URL y descuadra todo), `env(safe-area-inset-*)` en panel, barra, ficha, aviso WebGL y botones de zoom (notch y home indicator), objetivos táctiles de 44 px mínimo, inputs a 16 px para que Safari no haga zoom automático al enfocarlos, y la página nunca scrollea ni rebota (`overscroll-behavior: none`).
- El escritorio queda como estaba: todo lo nuevo vive detrás del breakpoint o es aditivo. La Calidad automática ya arrancaba en el escalón Media, así que el celular hereda ese default sin cambios.

### Instalable (PWA sin service worker)

- `index.html`: viewport con `viewport-fit=cover`, `theme-color`, metas `apple-mobile-web-app-*` (capable, status bar, título) y `mobile-web-app-capable`.
- `web/public/manifest.webmanifest`: nombre, `display: standalone`, colores de la marca, `start_url: /` y un único icono SVG original (`web/public/icon.svg`, avión sobre el fondo oscuro con franja de pista), referenciado como `any maskable` y también como `apple-touch-icon` (iOS acepta SVG como touch icon solo parcialmente; es la opción posible sin binarios en el repo).
- **Instalar en iPhone (Safari)**: abrir la app, tocar **Compartir** y después **"Agregar a pantalla de inicio"**. Queda con su icono y se abre a pantalla completa, sin barras de Safari. En Android (Chrome): menú ⋮ → **"Instalar app"** o "Agregar a pantalla de inicio".
- **Sin service worker, a propósito**: es una app de datos en vivo en una red local; un service worker corre el riesgo de servir builds viejos después de cada redeploy en Coolify y dejar el mapa "funcionando" con código de ayer. La instalabilidad no lo necesita (lo dan el manifest y las metas de Apple).

## Fase 8.1 (hecha): fidelidad de los modelos 3D

El usuario comparó con el ejemplo y los modelos se parecían demasiado entre sí ("un 737 y un A320 se parecen demasiado"): la Fase 5 los generaba desde 4 o 5 parámetros. La 8.1 agrega un **perfil de forma por familia** (`web/src/gl/modelParams.ts`, `PROFILES` / `PROFILE_BY_TYPE`) y lo usa en el LOD FULL: morro con largo, caída y forma de cabina propios (737 en punta y anguloso, A320 redondo y en banda, 787 raked, A350 con máscara negra, CRJ chico), sección ovalada en widebody, planta alar con flecha/afinamiento/posición de cada familia, deriva con aleta dorsal donde corresponde (737, A320, 757), góndolas con el radio real del tipo (el GE90 del 777-300ER mide el doble que un CFM de A320) y winglets por tipo: blended (737NG), split-scimitar (737 MAX), sharklets (A320neo), raked tip (787, 77W, 747-8), fence (A320ceo, A380), ninguno (757, ATR). El A380 lleva dos filas de ventanillas y 5 puertas; el 747, su joroba de piso superior como geometría. Los 36 tipos de la tabla quedan cubiertos por 13 perfiles propios más 3 genéricos por familia.

### LOD (niveles de detalle)

- `web/src/gl/lod.ts` (puro, testeado): un avión pasa a **FULL** (geometría por perfil + texturas 2048×512 lateral y 1024×1024 de cola) cuando su largo proyectado supera 90 px en pantalla, y vuelve a **SIMPLE** (geometría y texturas de la Fase 5) recién por debajo de 70 px: la histéresis evita el parpadeo al borde. El seleccionado es siempre FULL.
- Topes por escalón de calidad (`quality.ts`): Alta 25 FULL simultáneos, Media 12, Baja ninguno (SIMPLE forzado, ni el seleccionado). Con tope, quedan en FULL los más grandes en pantalla.
- Las texturas FULL solo se generan para las liveries efectivamente en FULL; las claves de caché de geometría y textura incluyen el LOD, y ambas variantes coexisten.

### Texturas con más detalle (FULL)

La textura lateral se dibuja en un espacio lógico compartido y sale a 2048×512: cabina con la forma de la familia, puertas según el perfil (2/4/5), segunda fila de ventanillas en el A380, puerta de carga punteada en cargueros, escape del APU, líneas de las puertas del tren de morro, líneas de panel y sombreado corona/panza. Paso de ventanillas por perfil (787/A350 más espaciadas, CRJ más juntas).

### Materiales y luces del avión

- Reflejos de entorno: `RoomEnvironment` de three vía PMREM (procedural, sin archivos HDR), intensidad baja en los materiales (0.35-0.6); si falla, un degradado equirectangular generado en canvas. El acabado del fuselaje sale del color de la livery (claras más satinadas, oscuras más rugosas). El escalón Baja apaga los reflejos.
- **Luces** (`web/src/gl/lights.ts`, patrones puros testeados): navegación roja (babor) y verde (estribor) en las puntas y blanca de cola; balizas anticollision rojas arriba y abajo con pulso de ~1 Hz y **fase por avión** (hash del hex: la flota no parpadea al unísono); strobes blancos de **doble destello** cada ~1,2 s, solo en el aire o rodando, apagados en Baja. De día las de navegación van tenues y las balizas siguen. En el motor 2D se suma solo la baliza nocturna: un punto rojo que pulsa sobre el fuselaje cuando el avión se ve lo bastante grande.

### Cómo sumar un tipo o corregir un perfil

1. El tipo y su tamaño van en `AIRCRAFT_SIZES` (`web/src/aircraftTypes.ts`).
2. Si su forma difiere del genérico de su familia: perfil en `PROFILE_BY_TYPE`, winglet en `WINGLET_BY_TYPE` y radio de góndola en `NACELLE_RADIUS` (`web/src/gl/modelParams.ts`). Sin eso, hereda el perfil genérico de su familia y se ve razonable igual.

## Fase 8.2 (hecha): nitidez del suelo por zonas (tiles)

La textura base única (lado largo capado: IAD 1,87 m/px, DCA 0,91 m/px) se ablandaba al acercar: marcas de pista, líneas de plataforma y rotulación salían borrosas en la vista WebGL. La 8.2 superpone **tiles de alta resolución** solo donde la cámara está cerca (`web/src/gl/groundTiles.ts`, lógica pura testeada; meshes en `gl/renderer.ts`; render de cada región en App vía el bridge, reutilizando `drawGroundLayer` sin duplicar código de dibujo):

- **Grilla**: tiles cuadrados de 600 m × 600 m anclados al origen del marco local. La grilla que cubre la extensión del campo es de 10 × 14 tiles en IAD (140) y 7 × 6 en DCA (42), pero solo se generan los visibles.
- **Resolución**: cada tile se renderiza a **0,4 m/px** (canvas de 1540 px con sangrado), unas 4,7× más fino que la base de IAD (1,87 m/px) y 2,3× que la de DCA (0,91 m/px). Las compuertas de zoom del dibujo se evalúan a la escala del tile, así que en el tile aparecen las marcas de zoom cercano con filo: designadores y marcas de pista, centerlines y letras de taxiway.
- **Dos niveles con histéresis**: la base sigue siendo el fondo de todo (fuera de los tiles nunca hay vacío). Los tiles se activan cuando la escala de pantalla supera 1,1× la resolución de la base y se desactivan recién por debajo de 0,95×, para no parpadear al borde del zoom.
- **Generación perezosa + LRU**: los tiles se generan bajo demanda, **máximo 1 por frame** (debajo queda la base, así que un tile que aún no llegó se ve solo menos nítido por unos frames), para la huella visible más un anillo de margen, ordenados del centro hacia afuera. Residencia con LRU según el escalón de Calidad: **Alta hasta 24 tiles, Media hasta 14, Baja tiles apagados** (solo base). La paleta día/noche o el cambio de aeropuerto invalidan todos los tiles; los desalojados liberan su textura.
- **Costuras**: cada tile se renderiza expandido 8 m por lado (sangrado) y la UV del plano se inseta en la misma proporción, así el filtrado en los bordes muestrea píxeles reales y no aparecen líneas entre tiles. Los planos van 15 cm sobre la base con `polygonOffset`, anisotropía hasta 8, y el mismo espacio de color que la base (mismo dibujo y paleta: el tono coincide, también de noche). Las luces NASR no van en la textura: en WebGL son puntos three.js a 1,4 m de altura, por encima de los tiles, sin doble dibujo.
- **Defensivo**: si un tile falla al generarse, esa zona queda con la textura base (nunca un hueco) y no se reintenta hasta el próximo cambio de escena; un error inesperado del sistema de tiles lo apaga hasta el próximo cambio de escena y la vista sigue con la base. La vista cenital y la escena Regional no cambian (motor 2D vectorial, ya nítido).

## Fase 8.3 (hecha): detalles con firma (mobile lounges, servicio en puerta) y tamaño de aviones

Los detalles que hacen que IAD se lea como IAD, más vida de plataforma alrededor de los aviones estacionados. La lógica es pura y testeada (`web/src/lounges.ts`, `web/src/servicePlan.ts`); el dibujo WebGL vive en `web/src/gl/vehicles.ts` y el motor 2D comparte la misma lógica.

### Mobile lounges de IAD (solo KIAD)

- **Modelo procedural**: la cabina clásica de 15 m × 4,5 m con banda de ventanillas oscura y frente inclinado, sobre chasis con ruedas; la cabina **sube con la tijera de 1,2 m (viaje) a 5,5 m (atracado)** y baja para viajar. Dos tonos (blanco y banda oscura), banda emisiva y faros de noche.
- **Docks derivados de la geometría**: se buscan las terminales con nombre ("Main Terminal" y los "Concourse ...") y el punto de atraque es el borde del edificio más cercano al centroide de sus 40 stands vecinos, corrido 16 m hacia la plataforma. En KIAD se derivan **4 docks** (Terminal principal, Concourse A, Concourse E, Concourses C & D). Si los nombres no aparecen, cae a una tabla aproximada documentada en `lounges.ts` (`FALLBACK_DOCKS`).
- **Rutas sin cruzar pistas**: tramo directo si no cruza ninguna pista (con margen de 30 m sobre la media pista); si cruza, un punto intermedio corrido que libere ambos tramos. Con los docks reales de IAD ninguna ruta necesita desvío.
- **Flota de 3** ciclando por todos los docks (ciclo rotado por unidad, arranques desfasados): viaja a ~25 km/h (7 m/s), llega, sube (5 s), permanece 20-40 s (determinista por unidad y parada), baja (5 s) y sigue. En el motor 2D se dibujan como rectángulos redondeados con la banda de ventanillas, con la misma máquina de estados.

### Sets de servicio en puerta (IAD y DCA)

- Para cada stand **ocupado** (misma condición que acopla el jet bridge: en tierra, velocidad < 2 kt) aparece un set junto al avión, posicionado por su rumbo y tamaño según `servicePlan.ts`:
  - **Widebody y narrowbody**: tren de equipaje (tractor + 2 dollys, lado derecho trasero), camión de catering (lado derecho trasero, caja levantada a la altura de la puerta), camión de combustible (bajo el ala izquierda) y cinta transportadora (bodega delantera, angulada).
  - **Regional**: equipaje y cinta. **Turbohélice**: solo equipaje.
- **Tiempos**: el set empieza a los 15 s de estacionado (base, parejo con los 10 s del puente) y cada vehículo suma un escalón determinista de 0-9 s por stand, para que no aparezcan todos el mismo frame que el puente. Al moverse el avión, el set se retira limpio.
- **Pushback**: si el avión tenía set y empieza a moverse, un remolcador queda enganchado al tren de nariz los primeros 6 s de movimiento.
- **Tope**: como máximo ~14 sets simultáneos (los más cercanos al centro de la vista ganan); el escalón de Calidad lo baja (ver abajo).
- **Camionetas circulando**: 5 camionetas blancas en ida y vuelta por las vías de servicio junto a las terminales. La geometría no distingue vías de plataforma de rutas comunes, así que se eligen los caminos de 250+ m cuyo punto medio cae en el bbox de stands expandido 200 m (criterio documentado en `servicePlan.ts`). En WebGL son modelos con faros nocturnos; en 2D, rectángulos blancos con banda, con la misma selección de rutas.
- Los vehículos **no** son clickeables (el picking sigue siendo solo de aviones) y **no** proyectan sombras, para no re-renderizar el shadow map por su movimiento.

### Tamaño de aviones (selector nuevo)

A escala real los aviones se leían chicos (el ejemplo exagera el tamaño para legibilidad). El selector **Tamaño de aviones** (sección Rendimiento, persistido en `aeropuertitos-aviones`) ofrece **Real (1,0×)**, **Grande (1,35×)** y **Extra (1,7×)**; el default es **Grande**, a pedido de Nico. Es un factor de dibujo solamente: no cambia posiciones, rumbos, ocupación de stands ni rutas. Sí escala todo lo derivado del tamaño dibujado: el modelo 3D (y su sombra), la silueta 2D y su deriva, la puerta a la que apunta el jet bridge (se calcula con el largo y el radio ya escalados), los umbrales de LOD por largo proyectado, el offset de las etiquetas y el anillo de selección. Las miniaturas de la colección conservan su escala propia. Los vehículos de superficie (lounges, servicio, camionetas) **no** escalan: van siempre a escala real.

### Calidad (Fase 8.3)

- **Alta**: hasta 14 sets de servicio, lounges con animación de elevación completa.
- **Media**: hasta 8 sets, lounges completos.
- **Baja**: sin sets de servicio ni camionetas; los lounges circulan pero la cabina queda a altura de viaje (sin subir ni bajar).
- Toda la capa de vehículos es defensiva: un error la apaga y el render de aviones sigue (en WebGL queda deshabilitada hasta cambiar de aeropuerto; en 2D, hasta recargar).

## Fase 9 (hecha): cámara libre en la vista WebGL

La vista inclinada 3D dejó de ser una foto fija norte arriba: la cámara orbita alrededor del centro de la vista. El estado (acimut e inclinación) y su matemática son puros y testeados (`web/src/gl/cameraOrbit.ts`); App lo guarda en un ref de sesión y el renderer lo lee por frame vía el bridge. El motor 2D (cenital, Regional, TV y la inclinada 2D de fallback) no lo mira: sigue norte arriba, intacto.

### Estado de órbita

- **Acimut**: grados, 0 = norte arriba, rango (-180, 180]. Positivo gira el contenido en sentido horario en pantalla (el norte se inclina a la derecha).
- **Inclinación**: el factor ES el seno de la elevación de la cámara (la compresión vertical en pantalla), entre **0,30** (rasante, ~17,5°) y **0,85** (casi cenital, ~58°). El default es **0,55**, el de siempre: con la órbita en default, la vista GL es píxel-idéntica a la de las fases anteriores (hay un test que lo asegura contra `worldToScreen`).
- **No se persiste**: es estado de sesión. Cambiar de escena (IAD/DCA/Regional) o alternar Inclinada/Cenital restablece la orientación clásica. Entrar al 2D siempre muestra el mapa norte arriba; la órbita simplemente no aplica ahí.

### Controles

- **Escritorio**: **Alt + arrastrar** gira (horizontal) e inclina (vertical). También **arrastrar con botón derecho** (el menú contextual sobre el mapa queda suprimido para que no interrumpa el gesto). Rueda = zoom y arrastre común = pan, como siempre, pero con la proyección de la cámara: girado, el mapa acompaña al cursor en la dirección que se ve.
- **Celular**: **twist de dos dedos** (girar los dedos sobre la pantalla) rota el acimut. La pinza queda separada por componentes: cambio de distancia = zoom, cambio de ángulo = giro, movimiento del punto medio = pan. La inclinación en el celular va por los botones ▲▼ del cluster (no hay tercer gesto compitiendo con la pinza).
- **Cluster en pantalla** (esquina inferior derecha, solo con WebGL activo): brújula cuyo disco gira con el acimut (la N marca dónde quedó el norte) y que **restablece la orientación** al tocarla, botones de giro ⟲ ⟳ de a 15° y de inclinación ▲ ▼.
- **Teclado**: **R** restablece, **Q / E** giran de a 15°. El panel muestra la pista de controles cuando WebGL está activo.
- Seguir un avión no rota la cámara: la órbita del usuario se respeta y el seguimiento solo mueve el centro.

### Qué se adaptó adentro

- **Cámara**: la ortográfica se ubica sobre la esfera alrededor del centro (offset con acimut y elevación); el frustum no cambia. El sol queda fijo al mundo: las sombras rotan con la escena, y la clave de actualización del shadow map incluye la órbita (girar refresca sombras como un cambio de vista).
- **Tiles de suelo**: la huella visible ya no es el rectángulo alineado de pantalla: se proyectan las **cuatro esquinas de pantalla al suelo** con la proyección de órbita y se usa la caja envolvente del rombo resultante (`groundFootprintRect`, testeado: en default coincide con la huella clásica; a 45° crece como debe). Las texturas de los tiles son geometría de mundo: girar no las invalida ni regenera la base, solo cambia el conjunto visible.
- **Pan y zoom anclado** con WebGL usan la inversa de la proyección de órbita (`panDeltaOrbit` / `zoomAtPointOrbit`), para que el punto bajo el cursor o los dedos no se mueva al zoomear girado. Anclas de aviones, picking por raycast y puentes/lounges/vehículos son 3D o proyecciones de la cámara: funcionan igual con cualquier órbita.
- **Defensivo**: el renderer sanea la órbita en cada frame (`sanitizeOrbit`); cualquier valor fuera de rango o error en la lectura cae al default (0°, 0,55), nunca a una vista rota.

## Fase 10 (hecha): modelos 3D, segunda vuelta de fidelidad, y luces del aeródromo estándar

Dos frentes: los modelos FULL se acercan más al avión real de cerca, y la iluminación del campo deja el brillo genérico de las Fases 2/5 por el sistema estándar por cabecera. Todo lo nuevo es del LOD FULL y respeta el selector de tamaño de aviones (Real/Grande/Extra): el tren, los detalles y las helices viven dentro del grupo del modelo, así que escalan con él. Si el armado FULL de un avión falla, cae al modelo SIMPLE de siempre (nunca falta el avión). LOD, topes e histéresis no cambian; el motor 2D no se tocó salvo por las luces.

### Modelos (web/src/gl/aircraftModel.ts, reglas puras en web/src/gl/modelDetails.ts)

- **Geometría suave**: el torno del fuselaje FULL sube a 44 segmentos radiales y 19 estaciones de largo (`GEOMETRY_SEGMENTS` en `modelParams.ts`, la única fuente que lee el constructor), las góndolas a 28. El ala lleva **diedro real horneado** (5°, el estabilizador 6°) en vez de la rotación del armado, con **carenado de raíz** que funde el cajón alar con la panza; motores, winglets y luces de punta suben a la altura local del ala. La deriva gana un borde de ataque **curvo** (cuadrática convexa, con la aleta dorsal fundida en curva). Estimación: ~4.500 triángulos por modelo FULL (tope de 25 simultáneos en Alta).
- **Tren de aterrizaje** (solo FULL): morro con ruedas gemelas, principales de un eje en angostos/regionales y **bogies de dos ejes** en widebody, más los bogies de fuselaje del 747/A380. Regla pura `gearVisible`: visible en tierra o por debajo de **1.500 ft**; arriba se asume retraído (sin dato de altitud, se muestra). Las ruedas tocan el suelo y el fuselaje queda a la altura de siempre. Los radios de rueda por familia y la tabla de tipos con tren de fuselaje viven en `modelDetails.ts` (`MAIN_WHEEL_RADIUS`, `BODY_GEAR_TYPES`): son las perillas de ajuste.
- **Ventanillas encendidas de noche** (solo FULL): mapa emisivo cálido generado con la textura lateral (`makeNightCanvas` en `liveryTexture.ts`), con patrón determinista por matrícula (`litWindowPattern`: rachas de cabina encendida/apagada, fracción siempre parcial). De día la intensidad es 0 y el avión se ve igual que antes; en Baja no hay emisivo (SIMPLE no lo lleva). Cache de emisivos con tope FIFO de 48.
- **Turbohélices**: disco con textura de velo y manchas de pala cuando el avión vuela o rueda (> 1 kt), y **palas quietas en cruz** con puntas amarillas cuando está estacionado. Con los datos ADS-B no se distingue "en puerta con motores encendidos" de "frío" (la baliza de la app está siempre activa), así que estacionado = frío: es la regla documentada de `propMode`.
- **Detalles chicos**: disco del **fan** con aspas radiales y **cono spinner** en cada admisión, **pilón** entre góndola y ala, escape del **APU** en el cono de cola y tres **antenas** sobre la corona. Materiales de banda y fuselaje con acabado más satinado (roughness 0,36 y envMapIntensity 0,55/0,65), sin asignaciones por frame.

### Luces del aeródromo (web/src/airfieldLights.ts, puro y testeado)

La lista se calcula por cabecera desde la geometría OSM y el NASR ya cargado (qué cabecera física es cada designador se resuelve por rumbo), y la consumen los dos motores sin duplicar: puntos 3D sobre los tiles en WebGL, puntos con halo en el 2D. Reemplaza los puntos NASR anteriores y el trazo verde genérico sobre todas las taxiways.

- **Borde de pista** cada 60 m: blanco, **amarillo en los últimos 600 m de cada extremo** (las luminarias reales son bicolor; sin un sentido único en el mapa, la zona de precaución va en ambos).
- **Umbral verde** a través en cada cabecera y **fin de pista rojo** 4 m adentro, en ambos extremos.
- **Centerline** cada 15 m (solo si NASR la declara): blanca, **roja alternada** cuando quedan 900-300 m y **roja plena** en los últimos 300 m, reflejado en ambos extremos.
- **TDZ**: barretas blancas de 3 luces por lado cada 30 m en los primeros 900 m, **solo en las cabeceras con `tdz` en NASR** (en IAD: 01C, 19C, 01L, 19R, 01R y 12; la 19L no tiene).
- **ALS** por cabecera según el código NASR: barretas blancas hasta 720 m hacia afuera (ALSF cada 30 m; MALSR/MALSF cada 60 m con barras fijas hasta 420 m y destelladores hasta 720 m), barra transversal a 300 m, **filas laterales rojas en los últimos 300 m solo en ALSF-2**, y **destelladores secuenciados** (el "rabbit": función pura `rabbitIntensity`, ciclo de 1 s corriendo hacia el umbral; en WebGL se anima, en Baja quedan fijos, en 2D se dibujan tenues y estáticos). NASR no publica REIL en APT_RWY_END, así que no hay REIL. En IAD deciden NASR: ALSF2 en 19C, 01L, 19R, 01R y 19L; MALSR en 01C y 12; la 30 no tiene ALS. En DCA: ALSF2 en la 01 y MALSF en la 19.
- **PAPI**: 4 cajas emisivas junto a cada cabecera con VGSI NASR (P4L/P4R en IAD y DCA; un VASI se dibujaría igual, simplificado), a 300 m del umbral del lado del código, con la indicación fija representativa de senda correcta: 2 rojas cercanas y 2 blancas lejanas.
- **Taxiways**: centerline **verde** cada 30 m y borde **azul** cada 60 m **solo sobre las taxiways con nombre** (ref OSM, las rutas principales). Luces de guardia de pista en puntos de espera: fuera de esta fase (el grafo de taxi vive en el servidor).
- **Día**: luces apagadas en ambos motores (regla simple: en VMC diurno las luces están apagadas; sin dato de torre, día = apagadas). La textura de suelo diurna no cambia.
- **Conteos**: IAD **7.304** puntos (borde 440, centerline 872, TDZ 1.080, ALS 754 + 100 laterales rojas, 144 destelladores, 32 PAPI, taxiways 3.770) y DCA **1.535**. En WebGL son dos draw calls de puntos más las cajas PAPI fusionadas; el costo por frame del rabbit es un float por destellador.

## Fase 11 (hecha): escena Regional en WebGL

La Regional inclinada (IAD + DCA en un mismo mapa) pasa al motor WebGL con la misma cámara libre, modelos, luces y vehículos de la vista individual. Hasta la Fase 10 era la última escena que quedaba solo en 2D.

### Selección de renderer

- `rendererSelect` ya no excluye a la Regional: inclinada + Motor Automático/3D + WebGL disponible = WebGL, igual que un aeropuerto solo. La cenital regional sigue en 2D (como la cenital simple), el modo TV sigue en 2D y Motor en "Clásico 2D" apaga el WebGL en todo. Si el WebGL falla al montar o en runtime, la caída automática al 2D regional de siempre es la de las Fases 5/6.1: nunca una escena en blanco. El selector Motor queda como vía de escape permanente.

### Dos placas, una escena (`gl/plates.ts`, `GlPlateData` en el bridge)

- El bridge ahora entrega la escena como **lista de placas**: por aeropuerto, sus features, edificios precalculados, luces y stands, **todo ya en el marco común** (App aplica el offset de DCA, ~+35.998 m este / −11.331 m sur, a features, luces y stands con las mismas cuentas que usa el motor 2D; `offsetStands` es pura y está testeada). El renderer compone placas sin conocer offsets: con una sola placa el comportamiento es el de las Fases 5-10.
- Cada placa tiene su **textura base** (su extensión de campo de vuelo en el marco común), sus **edificios** fusionados, sus **luces** completas de la Fase 10 (los dos sistemas por cabecera como puntos 3D: en la Regional son ~8.800 puntos entre ambos aeropuertos, con el rabbit ALS animado en los dos) y sus **jet bridges** (stands y edificios de su placa).
- **Entre los aeropuertos** no hay nada nuevo: igual que en el 2D regional, entre placa y placa queda el fondo verde plano (el plano base del WebGL con el color del pasto). El contexto OSM de cada aeropuerto (rutas, agua, bosque) entra en su textura solo dentro de la extensión de su placa, como en la vista individual.
- La **cámara** trabaja sobre el marco común sin cambios: pan, zoom y órbita libre de la Fase 9 valen para la escena entera, seguir un avión cruza de aeropuerto sin corte, y el encuadre inicial es el de siempre (el rectángulo que abarca las dos placas; la matemática de encuadre se extrajo a `view.ts` como funciones puras testeadas). Único ajuste interno: el plano lejano de la cámara se extiende con el alcance de la huella visible, porque la escena regional mide ~40 km y el `far` fijo anterior recortaría las esquinas al encuadrarla entera.

### Presupuestos compartidos (la calidad manda sobre la escena, no por placa)

- **Tiles de suelo**: la grilla es la del marco común (claves de mundo, disjuntas entre placas), la histéresis de activación es **por placa** contra la resolución de su propia base, pero el **tope de residencia y la LRU son de la escena**: `allocateTiles` (puro, testeado) reparte el tope del escalón por distancia al centro de la huella: la placa cercana se sirve primero y la lejana recibe lo que queda. Baja sigue siendo 0 tiles.
- **Texturas base regionales a 2048 px**: con dos placas hay dos bases residentes a la vez; cada una se capa a 2048 px de lado largo (`baseTextureMaxPx`, testeado) en vez de los 4096 de un aeropuerto solo, para no duplicar memoria de GPU en la Pi. De cerca mandan los tiles (0,4 m/px) igual que siempre.
- **Sets de servicio**: una sola capa y **un solo tope** (14/8/0 según escalón) repartido entre los stands de ambos aeropuertos por cercanía al centro de la vista. Las camionetas circulan por las rutas de **las dos** placas y los mobile lounges siguen siendo solo de IAD. Los topes de LOD de modelos se aplican a la flota combinada.
- **Edificios**: el combinado regional de hoy es **4.150** (IAD 1.031 + DCA 3.119) y se **extruye completo**, como en la vista individual (DCA solo ya extruía sus 3.119). Queda un fallback documentado y testeado (`buildingsMode` en `plates.ts`): si el combinado supera 6.000, las huellas pasan a prismas chatos de 0,5 m sin sombras proyectadas, el equivalente WebGL del fallback de techos planos del 2D, en vez de recortar edificios en silencio.
- **Sombras**: la cobertura del shadow map sigue siendo la huella visible con el tope de 6.000 m de siempre; en la vista regional amplia eso cubre el centro del cuadro (al acercar a un aeropuerto, cubre ese aeropuerto, como en la vista individual).

### Paridad y diferencias con la vista individual

- En WebGL los stands no se dibujan como puntos ni rótulos **en ninguna** vista (eso es del pase 2D): la ocupación se lee en los jet bridges y los sets de servicio, en Regional igual que en individual. El panel, la ficha del avión y la colección funcionan igual (las anclas salen de la misma proyección).
- Lo que no cambia: el motor 2D (la Regional cenital y el fallback son los de siempre), el modo TV y la vista individual en WebGL.

### No verificable desde el entorno de desarrollo

El render regional en pantalla, su frame rate en la Pi y el comportamiento de memoria de GPU con las dos placas no se pueden verificar sin navegador ni Docker: la confirmación es de Nico al redesplegar en Coolify. Si la Regional WebGL rindiera mal en la Pi, el selector Motor en "Clásico 2D" la devuelve al motor de siempre sin tocar nada más, y la Calidad Automática puede bajar el escalón sola.

## Fase 10.1 (hecha): correcciones visuales de las capturas de Nico

Nico redesplegó la Fase 10 y mandó capturas nocturnas del iPad (Calidad Media, Motor 3D WebGL) más una de DCA con aviones estacionados. Cinco defectos, con causa y arreglo:

### 1. Las luces del aeródromo eran bloques cuadrados que saturaban a blanco

Causa: los `THREE.Points` de la Fase 10 no tenían textura de sprite: cada punto se dibujaba como un cuadrado pleno, con blending aditivo y tamaño en píxeles fijo por calidad. Al alejar, cientos de cuadrados se sumaban y todo leía blanco (el verde de rodaje incluido).

Arreglo (`gl/renderer.ts` + `airfieldLights.ts`):

- Sprite procedural único y compartido: degradado radial de 64 px (núcleo 1,0 → 0,9 a 0,28 → 0,30 a 0,62 → 0), blending **normal** (no aditivo) y opacidad 0,92: cada luz es un punto luminoso redondo con halo suave, y los solapes no explotan a blanco. El azul de rodaje lee azul y el verde lee verde.
- Tamaño con disciplina: tamaño en metros del mundo por categoría (`LIGHT_SIZE_WORLD_M`: pista 2,6; aproximación 2,8; TDZ 2,0; PAPI 2,4; rodaje 1,8; destellador 3,6) convertido a píxeles por la escala efectiva y **clampado entre `LIGHT_MIN_PX` 3 y `LIGHT_MAX_PX` 13** (destelladores hasta `FLASHER_MAX_PX` 16), por el pixelRatio del renderer. Función pura testeada: `lightPointSizePx`.
- Declutter por zoom (puro y testeado): un `THREE.Points` por categoría con fundido suave por escala efectiva (`LIGHT_FADE_RANGES` en `airfieldLights.ts`): pista y aproximación siempre (definen el aeropuerto de lejos); TDZ aparece entre 0,05 y 0,10; PAPI entre 0,04 y 0,085; el rodaje (borde azul y eje verde) recién entre 0,10 y 0,20. El motor 2D aplica la misma regla a sus puntos (`lightDotOpacity`). Los destelladores del conejo siguen animados sobre el mismo sprite.

### 2. La terminal era un bloque con ruido marrón; el resto, cajas grises planas

Causa real del ruido: la textura procedural de "puntitos" de la Fase 3 (`makeSpeckleTexture`, fondo marrón oscuro con ventanitas de 5×4 px) estaba asignada como **mapa difuso** del material de muros. Sobre la terminal (la extrusión más grande) multiplicaba el color y, repetida cada 9 m sobre UVs en metros, las ventanitas quedaban de ~0,35 m: estática marrón.

Arreglo: la textura de puntitos se eliminó del difuso. Los muros quedan en color limpio con **variación por edificio** determinista (hash de tipo+ref+centroide, `buildingTint` en `buildings.ts`: luminancia de pared 0,92–1,05 con deriva cálida ±0,03; techo = pared × [0,78, 0,80, 0,84], más oscuro y más frío), cocinada como colores de vértice en la misma malla fusionada de siempre. De noche, una **textura de fachada emisiva** compartida (ventanas de 32 px sobre un azulejo de 12 m, ~45 % encendidas, cálidas con algo de frío) se suma solo vía `emissiveMap` con intensidad `NIGHT_FACADE_EMISSIVE` 0,85 (de día, 0). El enfoque de malla fusionada y el fallback de edificios de la Regional no cambian.

### 3. Paleta nocturna: el estanque azul de día, el pasto saturado y las "losas blancas"

Causa: el entorno de iluminación (RoomEnvironment vía PMREM) se aplicaba a plena fuerza también de noche; los materiales sin `envMapIntensity` propio (suelo, tiles, edificios, vehículos) quedaban brillantes y azulados a cualquier hora.

Arreglo: `scene.environmentIntensity` baja a `NIGHT_ENV_INTENSITY` 0,25 de noche (1 de día): el agua, el pasto, los tiles y los edificios se apagan juntos y la paleta nocturna del WebGL se acerca a la del motor 2D. Sin tocar los colores de día.

Las losas blancas de las capturas **eran las mobile lounges** (tamaño ~15 m, posiciones de plataforma, sin alas ni cola): compartían el material blanco casi pleno con el entorno a pleno. Ahora: cuerpo `#d6d8d2` con envMapIntensity 0,5, techo más oscuro `#9ea29c` (0,4), franja de acento azul `#3f5a78` bajo la banda de ventanas (estilo people-mover de IAD) y sombra de contacto suave bajo la cabina. No era un avión: la ruta de texturas de livery es procedural por canvas y no tiene camino de fallo a blanco.

### 4. Los aviones estacionados se metían en la terminal (captura de DCA)

Causa: el modelo se anclaba por su centroide sobre la posición ADS-B, que sale de la antena GPS (proa): el morro sobresalía ~medio avión dibujado (con el factor 1,35/1,7, peor).

Arreglo (`parkedAnchor.ts`, puro y testeado): el ancla pasa a ser el **tren de morro** (0,36·L desde el centro; 0,14·L detrás de la punta). Si el avión en tierra está casado con un stand (ocupación de la Fase 2), el tren de morro se apoya **exacto** en el punto del stand y el avión crece hacia atrás: el morro sobresale del punto solo los 0,14·L físicos. Sin stand, el punto reportado se trata como el tren. El rumbo sigue siendo el ADS-B (la geometría no trae orientación de stand). Todo lo derivado (jet bridges, sets de servicio, anillo de selección, anclas de la ficha, picking, regla de "visto" de la colección) usa la posición renderizada, así que hereda el ancla sin cambios. El motor 2D aplica la misma transformación al dibujar los tracks. En el aire no cambia nada.

### 5. Los tres aviones de la captura eran blancos, sin livery ni ventanillas

Causa: **las dos hipótesis a la vez**. (a) Hueco de operadores: el callsign de un regional emite con el prefijo del operador, y ENY, GJS, AWI, PDT, ASH y UCA no estaban en la tabla: caían a la generica. Otros (RPA, EDV, JIA, SKW) sí tenían spec, pero (b) la legibilidad: la banda lateral es un plano fino y la mayoría de las specs llevan el techo casi blanco, así que de arriba el avión leía blanco aunque la textura lateral trajera ventanillas y títulos.

Arreglo:

- Mapa operador → marca en `liveries.ts` (`OPERATOR_BRANDS`): ENY/AWI/PDT heredan la spec de American (vuelan como American Eagle), GJS/ASH/UCA la de United (United Express). La identidad queda en el operador (la colección los cuenta como tarjetas propias con los colores de la marca).
- La generica PLAIN deja de ser blanca pelada: cola pizarra `#5f7080`/`#8a94a0` y cheatline `#54626e`.
- **Liveries fieles a la marca real** (dirección de Nico: "sabemos los colores y diseño de cada avión por aerolínea"): cada spec declara ahora panza cuando el diseño real la diferencia, color de motores y winglets, texto de títulos tal como va pintado ("United", "American", "jetBlue", "Southwest", "FRONTIER"...) y su tamaño (billboard o clásico), y el diseño de cola como **motivo procedural** del registro `TAIL_MOTIFS` en `gl/liveryTexture.ts`: rutinas propias parametrizadas por la paleta de cada spec (homenajes geométricos dibujados por código, sin copiar arte de nadie). Motivo completo: United y Copa (globo), Delta y Endeavor (widget), American y PSA (franjas de bandera), Southwest (franjas y corazón), jetBlue (mosaico, con variante por matrícula como la flota real), Alaska (rostro nativo abstracto), Frontier (campo con silueta; sigue variando por matrícula), Spirit (bandas negras sobre amarillo, spec nueva NKS), British Airways (cinta), Lufthansa y JAL (grullas), Air France (franja), KLM (corona), Aer Lingus (trébol), SWISS (cruz), Air Canada (arce), Turkish (media luna), Korean (taegeuk), Emirates (bandera), Ethiopian (tres bandas), Icelandair (aurora) y Qatar (oryx). Dos tonos o limpio donde el diseño real es mínimo: ANA, SkyWest, Republic, Widerøe, Avianca, Aeroméxico, Iberia, Virgin y SAS; EVA y Cathay conservan sus olas. Un motivo desconocido cae a dos tonos en el render y **falla en el test** de completitud de specs. El LOD SIMPLE lleva los mismos colores planos (cola + fuselaje + panza), así que ningún avión sale blanco salvo que la livery real lo sea, y aun así conserva banda de ventanillas y color de cola. Las especiales por matrícula siguen funcionando encima.

### Constantes de ajuste rápido

Luces: `LIGHT_MIN_PX` 3, `LIGHT_MAX_PX` 13, `FLASHER_MAX_PX` 16, `LIGHT_SIZE_WORLD_M` y `LIGHT_FADE_RANGES` en `airfieldLights.ts`; sprite con paradas 1 / 0,9@0,28 / 0,30@0,62 / 0. Noche: `NIGHT_ENV_INTENSITY` 0,25 y `NIGHT_FACADE_EMISSIVE` 0,85 en `gl/renderer.ts` (la Fase 12 subió el entorno nocturno a 0,5, ver su sección); azulejo de fachada de 12 m. Edificios: `buildingTint` (pared 0,92–1,05, deriva ±0,03; techo ×[0,78, 0,80, 0,84]). Estacionados: `NOSE_GEAR_FROM_NOSE_FRAC` 0,14 y `NOSE_GEAR_FROM_CENTER_FRAC` 0,36 en `parkedAnchor.ts`.

### No verificable desde el entorno de desarrollo

Esta fase es visual por definición y nada de lo visual se puede verificar sin navegador: ni el sprite en pantalla, ni el declutter al hacer zoom, ni la fachada nocturna, ni las liveries nuevas, ni que los estacionados queden fuera de la terminal. La confirmación es de Nico con capturas nuevas tras redesplegar en Coolify; las constantes de arriba son los diales para la siguiente ronda de ajuste.

## Fase 12 (hecha): suelo Detallado propio y modo Satelital

Selector **Suelo** en el panel (sección Rendimiento), persistido como `aeropuertitos-suelo`, hermano de Calidad/Motor/Tamaño. Aplica solo a la vista WebGL (base y tiles de detalle); el motor 2D siempre dibuja el suelo Detallado procedural, decisión documentada: el 2D es el fallback y su suelo ya es el dibujo propio.

### Modo Detallado: el dibujo propio, enriquecido

Todo el detalle se hornea en las texturas de suelo (base y tiles) al generarlas, con matemática pura y determinista por semilla en `web/src/groundDetail.ts` y el dibujo en `web/src/groundLayer.ts` (la capa se extrajo de App.tsx a un módulo propio para poder renderizarla fuera del navegador). Sin costo por frame.

- **Losas de hormigón** en plataformas: grilla de 6,5 m (`SLAB_STEP_M`), tono propio por losa y juntas, recortadas al rectángulo visible.
- **Goma en zonas de contacto**: depósitos en los primeros ~900 m desde cada umbral, con perfil de uso por pista y dos bandas de huella (±3,1 m) más la mancha central, bajo las marcas blancas.
- **Desgaste de plataforma**: manchas de aceite bajo cada stand (radio 6-11 m), suciedad en bordes de pavimento, parches de reparación en taxiways y pistas.
- **Pintura de puerta**: al acercar mucho, la línea de ingreso real del stand (el path OSM), su barra de parada y el número de puerta pintado sobre el pavimento.
- **Pasto con variación**: lavado por polígono, parches por ruido de valor en tres octavas (150 m, 90 m, 45 m), borde propio en el agua.

Cada pasada tiene su compuerta de resolución (`DETAIL_GATES` en px/m): la base (~0,5-1,1 px/m) recibe lo que se lee a esa escala y los tiles de 0,4 m/px reciben todo.

El detalle se desarrolló en un **bucle de rondas puntuadas**: un harness programático renderiza la capa de suelo en Node (base + tile de plataforma + tile de pista, de día y de noche, por aeropuerto) y puntúa la lista de control de la referencia (paleta cálida, losas, goma, marcas, desgaste, pasto, agua, caminos, densidad pareja, más los ítems de día y noche de abajo) con muestreo de píxeles. La base de partida puntuó 6/18 (IAD) y 7/18 (DCA) sobre 9 ítems; la lista original cerró en 18/18 en ambos, y la extendida (14 ítems, 28 puntos) en 28/28. Los puntajes son proxies programáticos (histogramas y muestreos), no un juicio visual: la similitud final con la referencia la juzga Nico con capturas tras redesplegar.

### Día y noche legibles (corrección sobre capturas de Nico)

- **Día**: la paleta diurna subió en saturación y calidez (pasto `#aac284`, hormigón `#c9b995`, agua `#6ea9c6`) y subió el contraste del detalle (juntas, tonos de losa, goma y parches con alfas mayores), porque de día no hay luces que le den vida a la escena: el detalle se tiene que leer con luz plena.
- **Noche**: la calificación de la Fase 10.1 había quedado demasiado oscura. `NIGHT_ENV_INTENSITY` sube de 0,25 a **0,5**, con hemisferica 0,45 y luna 0,35: azul profundo y claramente nocturno, pero con el suelo y los aviones legibles, sin quedar por debajo de la noche del motor 2D. Y se suma el ingrediente que faltaba: **floodlights de plataforma horneados** en la textura nocturna (constantes `FLOODLIGHT` en `groundDetail.ts`): un charco de luz cálida (radio 46 m, alfa 0,17) por stand y uno por frente de terminal/hangar grande (radio 55-120 m según superficie, alfa 0,21). En WebGL, cada avión estacionado lleva además su propio charco aditivo bajo el fuselaje (plano a 0,22 m, diámetro 2,1× el mayor entre largo y envergadura, sin raycast ni sombra); en 2D, un resplandor radial equivalente al dibujar cada avión en tierra de noche. Resultado buscado: el avión en puerta se ubica de un vistazo, como en un aeropuerto real de noche.

### Contra el desenfoque al hacer zoom

Los tiles de detalle ahora entran a **0,8×** la resolución de la base (antes 1,1×; salida a 0,65×): en IAD con Calidad Alta la pantalla a la que aparecen pasa de 1,70 m/px a **2,34 m/px**, es decir, empiezan a generarse con la base todavía en minificación leve y ya están puestos cuando el usuario llega a la resolución nativa de la base (1,87 m/px). La anisotropía de las texturas de suelo (base y tiles) sube de 8 a **16**, que es lo que ataca el desenfoque en ángulo rasante de la vista inclinada.

### Modo Satelital: foto real, servida por la casa

- Fuente: **Esri World Imagery** (atribución visible en pantalla con el modo activo: «Imagery © Esri, Maxar, Earthstar Geographics»). La foto **nunca** se commitea ni se empaqueta: se baja en runtime.
- Servidor: proxy `GET /api/sat/:z/:x/:y` (zoom 12-19) con caché en disco fuera de git en `.sat-cache/` (o `SAT_CACHE_DIR`), tope de **200 MB** con purga LRU, concurrencia máxima 6 hacia Esri, User-Agent identificable y deduplicación de pedidos en vuelo. La caché vive en el contenedor y **se repuebla sola** tras un redeploy: no requiere volumen en Coolify.
- Cliente (`web/src/satMath.ts` y `web/src/satGround.ts`): composición por proyección Web Mercator alineada al marco local equirectangular; la base se compone al zoom que iguala su resolución (z16 en IAD a 4096 px) y los tiles de detalle desde recortes z18 alineados a la grilla de la Fase 8.2. Sobre la foto **no** se dibuja overlay vectorial: las marcas reales ya están en la imagen. De noche la foto se califica (`SAT_NIGHT_GRADE`: multiplicación [0,42, 0,50, 0,66] y velo azul).
- Fallback: si un set de tiles falla en más de la mitad, esa placa cae al suelo Detallado con un aviso breve en el panel («Satelital no disponible en XXX: se usa el suelo Detallado.») y reintenta al cambiar de aeropuerto; un tile de detalle que todavía está bajando se reintenta a los 2,5 s en vez de marcarse fallido.
- Nota de alineación: la composición se verificó programáticamente (cobertura 100% en ambos aeropuertos; en DCA el contraste de la franja de pista pica exacto en desplazamiento cero). Los trazados OSM/NASR (luces, stands) pueden caer a unos metros de su posición en la foto: es inherente a mezclar foto satelital con vectores relevados por terceros.

### Constantes de ajuste rápido

Detalle: `DETAIL_GATES` y `SLAB_STEP_M` 6,5 en `groundDetail.ts`. Floodlight: `FLOODLIGHT` (color `255,206,132`, stand 46 m/0,17, terminal 0,21 y radio 55-120 m). Noche WebGL: `NIGHT_ENV_INTENSITY` 0,5 en `gl/renderer.ts`. Tiles: `TILE_ENTER_RATIO` 0,8 y `TILE_EXIT_RATIO` 0,65 en `gl/groundTiles.ts`. Satelital: `SAT_ZOOM_MIN/MAX` 12/19, `SAT_CACHE_MAX_BYTES` 200 MB y `SAT_USER_AGENT` en `server/src/lib/sat.ts`; `SAT_NIGHT_GRADE` en `satMath.ts`.

### No verificable desde el entorno de desarrollo

Sin navegador ni acceso a la red cerrada de la Pi: ni el render WebGL final (noche rebalanceada, charcos bajo los aviones, foto satelital en pantalla), ni el rendimiento en la Pi. La confirmación visual es de Nico tras redesplegar: selector Suelo en ambos modos, noche con aviones ubicables, día con detalle, y zoom medio sin tramo borroso.

## Fase 12.1 (hecha): correcciones sobre las capturas de Nico, en 5 rondas

Nico redesplegó la Fase 12 y reportó cuatro problemas (día ilegible por brillo, aviones invisibles de noche, edificios muy mal logrados en la vista inclinada, aviones fantasma en la foto satelital), más un quinto agregado en caliente (los estacionados miraban hacia la pista). Se trabajó en 5 rondas con un harness que renderiza el suelo en Node (día y noche, IAD y DCA) extendido con ítems nuevos para cada problema, puntuados 0-2 por aeropuerto (máximo 40). Los puntajes son proxies programáticos; el juicio final es visual, de Nico, tras redesplegar.

| Ronda | Cambios | IAD | DCA |
| --- | --- | ---: | ---: |
| Base (Fase 12) | (los 5 ítems nuevos en 0) | 28/40 | 28/40 |
| R1 Día | Paleta diurna más oscura y rica, detalle por contraste, sol GL 2,4→2,1 y exposición 1,05→1,0 | 30 | 28 |
| R2 Noche | Charco bajo el avión más grande y opaco, realce de fuselaje, sprites de luces ×1,35 | 32 | 30 |
| R3 Fachadas | Texturas de fachada por tipo (día y noche), techos con textura y detalle fusionado, alturas saneadas | 38 | 36 |
| R4 Satelital | Velo anti-fantasma horneado en la composición (medición aparte, abajo) | 38 | 36 |
| R5 Pulido | Taxiways y bosque un punto más oscuros; re-puntuación completa | 38 | 37 |

La lista original de la Fase 12 (14 ítems de suelo) cerró en **28/28 en ambos aeropuertos**: sin regresiones.

### 1. Día demasiado brillante

La paleta de la Fase 12 había quedado pálida (luminancia media del cuadro 172-178). La nueva paleta diurna (`PALETTES.day` en `groundLayer.ts`) baja a 136-138 con colores más ricos (pasto `#749c49`, plataforma `#a6956e`, pista `#4c5054`) y el detalle sube por contraste: juntas de losa y parches más marcados de día y variación de pasto más fuerte. En WebGL, el sol baja a 2,1 y la exposición ACES a 1,0. En DCA la dispersión de luminancia queda justa (el cuadro es mayormente hormigón uniforme): es el ítem más débil de la fase (1/2).

### 2. De noche no se veían los aviones

Sin tocar la iluminación de la escena, sube solo la presencia del avión (`NIGHT_VIS` en `gl/lights.ts`): charco de floodlight bajo cada avión en tierra con opacidad 0,62 (antes 0,5) y diámetro 2,6 veces el tamaño del modelo (antes 2,1); realce de entorno de +0,3 solo en los materiales de livery (el fuselaje deja de ser una mancha negra); sprites de navegación, baliza y strobes ×1,35 de noche. Los aéreos no llevan charco: se leen por luces y silueta. En el motor 2D el charco nocturno sube de 0,20 a 0,26 de alfa.

### 3. Edificios: fachadas, techos y proporciones

La causa raíz: las paredes del extruido eran un color plano con tono por edificio, sin estructura, y había alturas OSM imposibles (una terminal de 45.000 m² con 60 m). Ahora:

- **Fachadas** (`gl/facadeTexture.ts`, `buildingStyle.ts`): textura difusa diurna y emisiva nocturna por TIPO de fachada, compartidas (4 tipos, sin materiales por edificio). El tipo se decide por kind OSM, superficie de huella y cercanía al stand más cercano: terminal (muro cortina de vidrio), hangar (chapa), office (grilla de ventanas) y lowrise. Los edificios se fusionan por tipo: a lo sumo 4 mallas por placa en vez de 1.
- **Techos**: textura de paneles con costuras cada 6 m sobre el material de techo compartido; detalle fusionado en UNA malla extra por placa (unidades de techo solo en techos de 2.000 m² o más, hasta 3 por edificio y tope duro de 800 por placa; parapetos de 0,45 m en los 140 edificios más grandes). El escalón Baja lo omite.
- **Proporciones**: altura efectiva con tope por huella (`maxHeightForFootprintM`: menos de 500 m² hasta 65 m; 500-2.500 hasta 30; 2.500-8.000 hasta 22; más de 8.000 hasta 16). Las torres de huella chica conservan su altura; las terminales dejan de ser torres.

### 4. Aviones fantasma en la foto satelital

La foto de Esri trae aviones estacionados horneados (de otro día) que confunden. Sobre plataformas y entornos de stands (`ghostMute.ts`: polígonos de apron más un rectángulo acolchado por cluster de stands), la composición hornea un velo de tono hormigón (`#a8a294`) con alfa 0,42. Pistas y taxiways no se tocan. Medido sobre la foto real: el contraste local dentro de las zonas cae a ~0,50× y los píxeles brillantes tipo fuselaje pasan del 42,8% al 0,2% en IAD (9,7% a 0,02% en DCA), con corrimiento de luminancia de 15-23 puntos: la plataforma se sigue leyendo. **Tradeoff aceptado y documentado**: el detalle de la foto en plataformas queda intencionalmente atenuado para suprimir los fantasmas; los aviones en vivo (3D, con sombra y charco) se distinguen sin duda.

### 5. Los estacionados miraban hacia la pista

La Fase 10.1 anclaba el tren de morro al stand pero mantenía el rumbo ADS-B, que en un avión estacionado suele ser el último rumbo de rodaje o un valor congelado. Ahora la orientación de cada stand se deriva de la geometría al cargarla (`standOrientation.ts`, puro y testeado): rumbo desde el punto más cercano de la centerline de taxiway hacia el stand (nose-in: morro hacia la terminal, cola hacia la taxilane); si el edificio grande más cercano queda francamente en contra (más de 120°), se gira 180°; sin taxiway a 150 m, manda la dirección al edificio grande más cercano; sin datos, queda el ADS-B. Cobertura: IAD 167/170 stands (140 por taxilane, 27 con giro por la guarda, 3 sin derivación) y DCA 117/119 (83, 3 y 31 por edificio, 2 sin derivación). Ambos motores usan la orientación solo para aviones con stand asignado (un avión detenido en una calle de rodaje no se toca), con giro suavizado al entrar en la puerta; los jet bridges y sets de servicio heredan el transform corregido.

### Rendimiento (restricción de la fase: no regresar)

La mejora de rendimiento dedicada es la Fase 12.2; acá nada suma trabajo por frame. Deltas: edificios de 1 a como máximo 4 mallas por placa (fusionadas por tipo) más 1 malla de detalle de techo; texturas nuevas compartidas: 4 difusas de fachada + 4 emisivas + 1 de techo (256 px); el velo satelital se hornea en la composición (0 capas por frame); la escala nocturna de sprites se aplica solo al cambiar día/noche; la tabla de orientaciones se deriva una vez por geometría.

### Constantes de ajuste rápido

Día: `PALETTES.day` en `groundLayer.ts`; sol y exposición en `gl/renderer.ts`. Noche: `NIGHT_VIS` en `gl/lights.ts`. Fachadas: `facadeKindFor` y topes de altura en `buildingStyle.ts`; dibujo en `gl/facadeTexture.ts` (tile de 12 m, techo de 24 m). Techos: `ROOF_UNITS_MIN_AREA_M2` 2.000, `ROOF_UNITS_CAP` 800, `ROOF_RIMS_CAP` 140. Fantasmas: `GHOST_MUTE_ALPHA` 0,42 y `GHOST_MUTE_COLOR` en `ghostMute.ts`. Orientación: `STAND_TAXIWAY_RADIUS_M` 150 y `STAND_FLIP_MIN_ANGLE_DEG` 120 en `standOrientation.ts`.

### No verificable desde el entorno de desarrollo

Sin navegador ni acceso a la red cerrada de la Pi: el render WebGL final (fachadas en pantalla, día legible, aviones de noche, orientaciones en vivo, fantasmas atenuados en el iPad) y el rendimiento en la Pi quedan sin verificar acá. La confirmación visual es de Nico tras redesplegar.

## Fase 12.2 (hecha): rendimiento, la fase dedicada

El usuario: "tenemos que mejorar mucho el rendimiento" (lento en el navegador de la Pi, su pantalla principal, y en iPad Safari). Método: medir primero en el código (auditoría estática: este entorno no tiene navegador ni Pi), presupuestos por escalón en un módulo puro (`web/src/perfBudget.ts`) y una Automática que sostiene el objetivo sin oscilar. Los fps reales en la Pi NO se pueden verificar acá: el panel ahora muestra los números para que Nico los lea y los reporte.

### Auditoría: hallazgos y arreglos

- **Caché de texturas de liveries sin tope (el hallazgo mayor).** La caché principal de la Fase 8.1 no tenía límite (solo la nocturna, FIFO de 48): cada livery FULL cuesta ~10,7 MB de GPU con mipmaps (lateral 2048×512 + cola 1024×1024) y las claves por matrícula (especiales, Frontier, jetBlue) la hacían crecer sin límite en sesiones largas. Ahora todo (lateral, cola y emisivo nocturno) se contabiliza en bytes en un libro LRU (`TextureByteLedger`) con el presupuesto del escalón (128/96/48 MB), y en Media la textura FULL se genera a 1024 de lado (cola a 512) vía `liverySideMaxPx`.
- **Generación de tiles a 1 por frame.** Un tile cuesta decenas de ms en una CPU débil: a 30 fps sostenidos era una fábrica de tirones al panear. Ahora manda un presupuesto de TIEMPO (`TileGenBudget`, 6 ms por frame según el costo medido de los tiles anteriores, hasta 3 por frame si son baratos, 0 si el frame anterior fue lento, con guarda anti-inanición de 1,5 s). De yapa, el cálculo del conjunto objetivo (`allocateTiles`, que ordena y asigna arrays) se memoiza: en reposo no se repite por frame.
- **La clave de sombras contaba aviones a 30 km.** La suma de posiciones que decide si el shadow map se re-renderiza incluía TODO el feed; un avión fuera de la cámara de sombras (cobertura máxima 6 km) forzaba re-renders sin cambiar una sombra visible. Ahora solo cuentan los aviones dentro de la cobertura, cuantizados a 2 m. El resto de la política bajo demanda ya era estricta (sol fijo, clave por vista/orbita/noche/puentes) y quedó como estaba.
- **Asignaciones por frame en el loop GL.** `updateAircraft` asignaba un `Set` por frame (ahora reutilizable), el aporte de puentes a la clave de sombras concatenaba un string por frame (ahora numérico) y `updateLightStyle` iteraba `Object.keys` por placa y frame (ahora las categorías se cachean al construir las luces).
- **Loop 2D (verificado y un arreglo).** La caché estática y su fix de DPR fraccionario (Fase 6.1) están correctos: el resize compara redondeado y la viñeta se cachea por (W, H, noche). El modo TV filtraba el mapa de tracks entero EN CADA FRAME solo para elegir avión cada 45 s: ahora la lista se arma solo al elegir. El medidor de FPS 2D contaba el frame al empezar el dibujo; ahora cuenta al completar, con su duración medida (el GL ya medía la suya: `onFrame` ahora lleva los ms en ambos motores).
- **React y datos (verificado).** Nada de estado cambia por frame: el FPS y el detalle de rendimiento se publican a 1 Hz (con guarda de igualdad), la ficha del seleccionado a 2 Hz con su guarda, y la ocupación de stands/merge de tracks corre en el poll de 5 s, no por frame. Sin cambios.
- **Luces (verificado).** Las categorías fundidas por el declutter de la Fase 10.1 ya salían del dibujo (`visible = opacidad > 0,02`), no quedaban como puntos de opacidad 0 pagando overdraw.
- **Satelital en dispositivos débiles.** Sin precarga especulativa: las composiciones piden solo los tiles de la extensión/región visible, y en Baja los tiles de detalle están apagados por el propio escalón (`groundTileCap` 0), queda solo la base. La caché de imágenes decodificadas (antes 1200 fijas) ahora sigue al escalón: 1200/600/300.
- **Disposal (verificado).** Los caminos de liberación al cambiar de escena/motor ya liberaban renderer, placas, tiles, vehículos y cachés de aviones; la caché de texturas ahora además descuenta su libro de bytes en `disposeAll`.

### Presupuestos por escalón (TierParams + perfBudget)

| Presupuesto | Alta | Media | Baja |
| --- | --- | --- | --- |
| DPR máximo | 2 | 1,5 | 1 |
| Shadow map | 2048 | 1024 | apagado |
| Tope de FPS | 60 | 30 | 30 |
| Textura de suelo (lado) | 4096 | 3072 | 2048 |
| Modelos FULL simultáneos | 25 | 12 | 0 |
| Tiles de suelo residentes | 24 | 14 | 0 |
| Sets de servicio | 14 | 8 | 0 |
| Caché de texturas de liveries | 128 MB | 96 MB | 48 MB |
| Lateral FULL generada a | 2048 px | 1024 px | 1024 px |
| Imágenes satelitales en memoria | 1200 | 600 | 300 |

### La Automática nueva (escalera de alivio)

Antes la Automática solo bajaba el escalón entero (un salto grueso y visible). Ahora, evaluada en ventanas de 4 s: con promedio < 25 fps aplica UN paso de alivio reversible (permanencia mínima 5 s entre cambios): 1) DPR a 1,25; 2) shadow map a 1024; 3) tiles a la mitad; 4) modelos FULL a 6; 5) sombras apagadas + DPR a 1 + sprites de luz al 0,8. Recién agotada la escalera baja el escalón y la reinicia. Para subir exige 3 ventanas buenas seguidas (> 50 fps) y 10 s de permanencia: un paso por vez, sin oscilación. El escalón inicial sale de las señales del dispositivo (`initialAutoTier`: 2 núcleos o 1 GB de RAM arrancan en Baja; la Pi con 4 núcleos arranca en Media como siempre). Con un escalón manual elegido por el usuario el alivio NO se aplica: su elección manda.

### Cómo reportar números desde la Pi

El panel muestra "Detalle de rendimiento" (desplegable junto a la fila Rendimiento): fps, tiempo de frame en ms, escalón aplicado y nivel de alivio, DPR en uso y, en WebGL, draw calls, triángulos, texturas y geometrías en GPU (de `renderer.info`; en 2D se muestra "-"). Con `?perf=1` en la URL esos números quedan fijos en una esquina de la pantalla. Objetivo tras redesplegar: Automática sosteniendo ~30 fps en la vista inclinada de IAD con tráfico normal; si no lo logra, los números del detalle dicen dónde se va el tiempo.

> **Nota (Fase 17):** los presupuestos por escalón y los umbrales de esta sección quedaron re-apuntados: el objetivo de la Automática pasó a ser 60 fps y los techos subieron para iPad/PC. Ver la sección Fase 17; esta queda como el registro de lo que se construyó en la 12.2.

### No verificable desde el entorno de desarrollo

Los fps y tiempos de frame reales en la Pi y en el iPad: no hay navegador ni acceso a la red cerrada de Nico en este entorno. Todo lo de arriba son presupuestos en código, auditoría y tests; la medición en hardware real la hace Nico con el readout nuevo tras redesplegar en Coolify.

## Fase 13 (hecha): movimiento suave con predicción

Idea de Nico (2026-12-01): "tenemos dos puntos y el avión está acelerando o frenando: podemos predecir el siguiente y ajustar". Hasta la 12.2 el cliente no interpolaba de verdad: la fórmula entre el fix previo y el actual usaba los tiempos de llegada del poll, así que el avión quedaba clavado en el último fix y saltaba al siguiente cada 5 s (velocidad a escalones, tirones en la carrera de despegue y en la frenada, rumbos que saltaban por update). La Fase 13 lo reemplaza por un modelo de movimiento por avión en `web/src/motion.ts`, puro y testeado, que consumen los dos motores a través de la capa compartida de tracks en `App.tsx` (posiciones 2D y GL, anclas, cámara seguidora, etiquetas, tarjeta al click y la lógica de estacionado de las Fases 10.1/12.1 leen el mismo estado suavizado; el snap a stand y la orientación derivada siguen mandando cuando el avión está detenido y matcheado).

### El modelo

- **Estado por avión**: último fix (posición, altitud, flags) más estimaciones filtradas: velocidad (vector), aceleración a lo largo de la trayectoria y velocidad de giro. Sin asignaciones por frame: el estado y la muestra de salida son objetos reusados.
- **Velocidad medida**: manda la reportada por ADS-B (gs + track) cuando es sana; se contrasta con la velocidad del segmento entre fixes y, si discrepan salvajemente, manda la posición. Los conflictos quieto/movimiento se resuelven con umbrales inequívocos (un segmento > 12 m/s le gana a un gs en 0; un gs disparado con posiciones quietas pierde contra la posición). El servidor ya pasaba gs, track y vertical rate (verificado en `pollers.ts` y en vivo): no hubo cambio de servidor ni de la cadencia de poll (5 s).
- **Predicción**: desde el último fix se integra en subpasos de ≤ 0,5 s: la velocidad rota con la velocidad de giro estimada y crece/decrece con la aceleración a lo largo (estimada del cambio de módulo de la velocidad entre fixes, pasabajos 0,5 por fix). Aceleración y giro decaen al extrapolar (tau 8 s y 20 s, por encima del intervalo de poll para no recortar dentro del propio intervalo) y la extrapolación se congela a los **14 s** del último fix (horizonte); después sostiene el estado y el manejo de datos viejos existente toma el relevo. La velocidad nunca es negativa: al frenar en tierra la integración se detiene en cero.
- **Corrección sin saltos**: al llegar un fix, la simulación se reinicia en el fix y la diferencia con lo que el usuario estaba viendo queda como offset (posición, altitud y rumbo) que decae exponencial: tau 1,25 s en posición/altitud y 0,6 s en rumbo (un error de rumbo se absorbe sin salto visible y el rumbo no queda atrasado un intervalo entero en giros sostenidos). Si el fix nuevo está a más de **1.200 m** de lo predicho (teletransporte o fix fantasma), se reinicia sin fundido.
- **Detenido**: con velocidad medida < 0,9 m/s en tierra (y reporte confiable o dos lecturas lentas seguidas) el avión queda anclado y se dibuja perfectamente quieto: el jitter GPS de ±15 m no se traslada. Reanuda si pasa a aire, si la velocidad reportada supera 1,6 m/s o si sale del radio del ancla (22 m) moviéndose de verdad; un desplazamiento fuera del radio solo re-ancla si persiste dos fixes seguidos en dirección consistente (el jitter no lo logra; un remolque sin gs sí, deslizando).
- **Vertical**: la altitud se predice con la vertical rate reportada (filtrada, pasabajos 0,35), con banda muerta de ±1,4 ft/s (el ruido barométrico en vuelo nivelado no hace cabecear el modelo 3D) y tope de ±55 ft/s.

### Constantes (en `MOTION`, `web/src/motion.ts`)

| Constante | Valor | Sentido |
|---|---|---|
| ACCEL_MAX_GROUND_MS2 | 3,6 m/s² | tope de aceleración/frenada en tierra (despegue y frenada rondan 3-3,5) |
| ACCEL_MAX_AIR_MS2 | 1,5 m/s² | en crucero el empuje apenas cambia la velocidad |
| TURN_MAX_GROUND_DEG_S | 2,5 °/s | giro en rodaje |
| TURN_MAX_AIR_DEG_S | 3,2 °/s | ~giro estándar (3 °/s) |
| ACCEL_TAU_S / TURN_TAU_S | 8 s / 20 s | decaimiento de aceleración y giro al extrapolar |
| HORIZON_S | 14 s | la predicción se congela pasado este tiempo sin fixes |
| CORRECT_TAU_S / HEADING_TAU_S | 1,25 s / 0,6 s | decaimiento de la corrección de posición/altitud y de rumbo |
| STOP_SPEED_MS / RESUME_SPEED_MS | 0,9 / 1,6 m/s | banda de detenido y de reanudación (~1,75 kt / ~3,1 kt) |
| RESUME_DIST_M | 22 m | radio del ancla de detenido |
| REINIT_DIST_M | 1.200 m | sobre esto, un fix nuevo reinicia sin fundido |
| VERT_DEADBAND_FPS / VERT_MAX_FPS | 1,4 / 55 ft/s | banda muerta y tope verticales |

### Tests: modelo nuevo vs interpolación vieja

20 tests nuevos en `web/src/motion.test.ts` (457 en total: 35 de servidor + 422 de web; antes 437) con trayectorias sintéticas de verdad conocida y fixes cada 5 s, incluyendo la comparación contra la fórmula vieja replicada tal cual sobre las mismas entradas (error RMS de posición):

| Caso | Modelo nuevo | Algoritmo viejo |
|---|---|---|
| Carrera de despegue (a = 3 m/s² desde reposo) | RMS 9,8 m, máx 34,6 m | RMS 156,3 m, máx 403,5 m |
| Giro sostenido (120 m/s, 3 °/s) | RMS 14,2 m, máx 72,4 m; error de rumbo < 8° | RMS 341,2 m, máx 586,4 m |
| Recto y nivelado (130 m/s) | ~0 m (exacto) | RMS 377,7 m |

Además: frenada de 70 m/s a 0 termina detenida dentro de la banda sin arrastrarse (rango < 1,5 m tras parar), jitter de ±15 m en puerta se dibuja quieto (desviación < 0,5 m), un desacuerdo de 100 m entre predicción y fix se absorbe sin ningún salto de frame > 4 m a 60 fps, y entradas adversarias (fix teletransportado a 5 km, gs alternando 0/999 kt, gs clavada en 0 con movimiento real, tracks que saltan 180°) respetan topes y horizonte sin NaN. Sin cambios visuales ni de servidor en esta fase.

### No verificable desde el entorno de desarrollo

La sensación real del movimiento en la Pi y el iPad (suavidad percibida en despegues, frenadas y rodajes): no hay navegador ni acceso a la red cerrada de Nico en este entorno. El modelo está verificado contra trayectorias sintéticas con verdad conocida y contra el algoritmo anterior; la confirmación visual es de Nico tras redesplegar en Coolify.

## Fase 14 (hecha): modelos distintos para cada vehículo de superficie

Pedido de Nico (2026-12-01): "los people movers y los demás autos deberían diferenciarse en el modelo". Hasta la Fase 13 los vehículos de tierra eran casi todos la misma caja con otro color. La Fase 14 crea el registro puro `web/src/vehicleModels.ts` (dimensiones, ruedas y contorno cenital por tipo, con tests) y reconstruye cada vehículo desde ahí en los dos motores: WebGL con modelos 3D procedurales por tipo (`web/src/gl/vehicles.ts`) y el motor 2D con los contornos cenitales del mismo registro (`App.tsx`). SOLO cambian los modelos: ubicaciones, rutas, tiempos de aparición (15 s + escalonado), pushback de 6 s, rutas y subida de cabina de los lounges, rutas de camionetas y velocidades del tráfico quedan exactamente como estaban, y los sets se siguen ubicando contra el avión transformado (orientación 12.1, movimiento 13).

| Tipo | Dimensiones (m) | Señales del modelo | Mallas / triángulos (GL) |
|---|---|---|---|
| Mobile lounge (Plane Mate) | 15 × 4,5, cabina 1,2→5,5 | Ruedas grandes en las esquinas, tijera con brazos en X, parabrisas de la cabina de conducción, collar de atraque trasero, banda y sombra de contacto | 18 / 598 |
| Remolcador de pushback | 3,6 × 2,2 × 1,35 | Bajo, ancho y macizo; cabina chica; barra de remolque hacia atrás, hacia el tren de nariz | 7 / 476 |
| Tractor de equipaje | 2,6 × 1,4 × 1,5 | Tractor chico con cabina y enganche trasero | 5 / 240 |
| Dolly de equipaje | 2,7 × 1,8 × 1,95 | Lona arqueada (medio cilindro aplastado) sobre la carga | 5 / 284 |
| Tren de equipaje (set) | tractor + 3 dollys | Articulado con `articulateChain`: cada dolly dobla +5°/−4°/+3° respecto del anterior, como queda un tren real al soltarlo | 20 / 1.092 |
| Camión de catering | 7,6 × 2,5 | Cabina con escalón, caja que sube a la altura de puerta de cada avión y cruces de tijera visibles bajo la caja | 10 / 300 |
| Camión cisterna | 7,4 × 2,5 × 2,95 | Tanque cilíndrico ovalado, escotilla superior, gabinete de bomba y carrete de manguera laterales | 8 / 400 |
| Cinta transportadora | base 3,2 + pluma 5,4 a 27° | La pluma alcanza 3,4 m (bodega de narrowbody); en planta el contorno es una flecha | 7 / 264 |
| Camioneta de servicio | 5,2 × 2,0 × 2,05 | Caja alta con banda de ventanillas y parabrisas inclinado | 6 / 464 |
| Sedán (solo 2D) | 4,6 × 1,8 × 1,45 | Contorno afinado en los extremos, invernadero corto | — |
| SUV / pickup (solo 2D) | 4,95 × 1,98 × 1,85 | Más larga y alta que el sedán, escalón del capot en el contorno | — |
| Bus / coach (solo 2D) | 11 × 2,55 × 3,1 | Caja larga con banda corrida | — |

Decisiones y detalles:

- **Una plantilla por tipo, compartida**: cada modelo 3D se construye una sola vez con geometrías cacheadas (cajas, cilindros, esferas por tamaño) y materiales compartidos; cada vehículo en escena es un clon (three comparte geometría y material al clonar), así que los sets que aparecen y desaparecen no generan ni liberan geometría. Las ruedas de cada vehículo van fusionadas en UNA malla y el par de faros en otra. El tráfico de rutas no existe en WebGL (vive en el motor 2D), por eso sedán/SUV/bus son solo contornos.
- **Delta de draw calls**: un set completo de widebody pasa de 43 a 45 mallas (+2: el tren articulado y la tijera del catering), la camioneta baja de 9 a 6 y el lounge sube de 17 a 18. Con el tope de sets de la Fase 12.2 (Alta 14 / Media 8 / Baja 0) el crecimiento máximo teórico es de +28 draw calls en la escena más cargada, y ningún presupuesto de la 12.2 se toca. En **Baja** no hay sets ni camionetas (como antes) y los lounges usan el mismo modelo 3D completo, sin subir la cabina (como antes).
- **Luces**: faros emisivos compartidos en los vehículos que se mueven (lounges, remolcador durante el pushback y camionetas), prendidos de noche como hasta ahora; los vehículos de servicio estacionados quedan sin luz. La sombra de contacto del lounge ahora es un DataTexture calculado (antes canvas), sin cambios visuales.
- **2D**: los autos de las rutas se reparten por índice en 60% sedán, 30% SUV y 10% bus (`roadClassForIndex`, determinista), cada uno con su contorno, tamaño y banda; la camioneta y el lounge dibujan los contornos del registro (el lounge suma el collar de atraque trasero). Los sets de servicio en puerta siguen siendo solo WebGL, como hasta ahora.
- **Tests**: 15 nuevos (472 en total: 35 de servidor + 437 de web; antes 457). El registro: cada rol de servicio mapea a un modelo primario distinto, todo vehículo creable tiene modelo, dimensiones plausibles (lounge 15 × 4,5 cruzado con las constantes de `lounges.ts`, pluma de la cinta entre 3,2 y 3,8 m, bus > SUV > sedán), contornos dentro de las dimensiones declaradas con ruedas dentro de la huella, contornos distinguibles entre todo par de tipos, y la cadena articulada (recta con ángulos en cero y enganches coincidentes; dobla con la suma de ángulos). WebGL: presupuesto de mallas/triángulos por plantilla, huellas 3D distinguibles, tren armado articulado con dollys detrás del tractor, catering ajustado a la puerta del avión y clones que comparten geometría.

### No verificable desde el entorno de desarrollo

La identidad visual de cada vehículo en la Pi y el iPad (si el lounge se lee como Plane Mate, si el tren articulado se nota, si el bus se distingue del sedán en cenital): no hay navegador ni acceso a la red cerrada de Nico en este entorno. Los modelos están verificados por geometría, dimensiones y tests; la confirmación visual es de Nico tras redesplegar en Coolify.

## Fase 15 (hecha): vehículos que escalan con los aviones y modo Con retraso

Dos pedidos de Nico (2026-12-01, tras redesplegar las Fases 12.1 a 14: "mejoramos, bastante"): (A) "los autos tendrían que escalar un poco también", y (B) en tiempo real "los aviones vuelven más para atrás que lo que van hacia adelante; capaz podemos tener un toggle tiempo real o delay, cosa que en delay veamos lo que pasó hace 1 minuto y se ve más smooth".

### (A) Escala parcial de vehículos

El ajuste Tamaño de aviones (Real 1,0 / Grande 1,35 / Extra 1,7) no escalaba los vehículos: en Grande los aviones dibujados empequeñecían los sets de servicio, los lounges y los autos. Ahora todos los vehículos escalan con la función pura `vehicleScaleForAircraft` (`web/src/vehicleModels.ts`): `factorVehículo = 1 + (factorAvión − 1) × 0,5`, o sea Real 1,0 → 1,0, Grande 1,35 → 1,175 y Extra 1,7 → 1,35. Es parcial a propósito: el avión crece más que el vehículo, así la pluma de la cinta y la caja del catering, que se ubican contra el avión SIN escalar (`servicePlan.vehiclePlacement` no cambia), quedan siempre por debajo de la puerta/bodega del avión dibujado y nunca lo atraviesan (hay test de eso para un B738 en Grande y Extra). La escala se aplica sobre el ancla de suelo de cada vehículo (su propio origen): en WebGL, el grupo de cada lounge, camioneta, remolcador y vehículo de set (el tren de equipaje escala unidad por unidad, sin mover los enganches), con re-aplicación si el ajuste cambia con el set ya en escena; en 2D, el contorno de autos, camionetas y lounges se dibuja con el mismo factor. Sin ajuste nuevo: sigue al selector Aviones existente.

### (B) Toggle Tiempo real / Con retraso

Selector nuevo en el panel (sección Rendimiento), persistido en `aeropuertitos-tiempo`; el default es Tiempo real.

- **Con retraso** (módulo puro `web/src/playback.ts`): el cliente guarda un buffer rodante de fixes por avión, extraídos de cada snapshot del poll de 5 s con la hora de recepción del cliente como timestamp (el poll no trae otro reloj utilizable por fix; el servidor no cambia). El buffer corre SIEMPRE, en los dos modos, así al activar el retraso ya hay historia. El reloj de render es `ahora − profundidad`, con `profundidad = min(60 s, edad del buffer)`: recién cargada la página (o tras cambiar de escena, que resetea el buffer como resetea los tracks) la profundidad crece desde lo que haya y el panel la muestra en vivo ("Retraso: NN s", a 1 Hz); a los 60 s queda clavada en 60.
- **El muestreo con retraso es interpolación pura, nunca extrapolación**: para cada avión se buscan los dos fixes que encuadran el instante de render y se evalúa una Hermite cúbica por eje con las velocidades de extremo estimadas de los fixes vecinos y de la velocidad reportada (con el mismo saneamiento que motion.ts: la reportada manda salvo desacuerdo salvaje con las posiciones). El rumbo sale de la derivada (en tramos casi quietos, interpola los tracks por el arco corto), la altitud lleva su propia Hermite con las velocidades verticales, y un tramo con ambos extremos en tierra y quietos se ancla en el fix de entrada (el jitter GPS no se traslada), igual que el ancla de detenido de la Fase 13. Antes del primer fix el avión todavía no apareció; tras el último fix vale una gracia de 10 s y expira, y la poda de tracks en este modo corre por el mismo reloj corrido (la regla de desaparición del vivo, desplazada).
- **Todo consume la misma muestra**: `sampleTrack` en App devuelve la misma `MotionSample` en los dos modos, así que motores 2D y WebGL, anclaje de estacionados y orientación de stand (12.1), sets de servicio, seguimiento, etiquetas, picking y colección leen el estado corrido sin cambios. En el snapshot WebGL, tierra/velocidad/vertical salen de la muestra corrida (no del feed vivo), y la ficha del avión muestra los valores corridos (altitud, velocidad, rumbo, vertical y tierra), que es el sentido del modo. El bloque de detalle del panel sigue mostrando el feed vivo, como siempre.
- **Memoria acotada**: tope por avión de 120 fixes (10 min al poll de 5 s; la retención pedida era ~4 min), poda por edad a 6 min y tope global de 16.000 fixes con evicción del avión con más fixes. El muestreo no asigna objetos (variables scratch del módulo), en línea con los presupuestos de la Fase 12.2.
- **Tiempo real conserva el predictor de la Fase 13, más una guardia**: en `motion.ts`, mientras el avión se mueve hacia adelante (velocidad estimada > 3 m/s), la posición renderizada no retrocede a lo largo de su dirección de avance más de 0,05 m por muestra (`GUARD_TOL_M`): la componente lateral de la corrección se aplica entera y la de a lo largo queda limitada, así el corrimiento se absorbe como una frenada más seca y el offset igual converge a cero, en una ventana apenas más larga. Los teletransportes (> 1.200 m) saltan la guardia y detenido/rodaje lento quedan fuera, como antes.

### Tests y comparación (misma serie de fixes, verdad conocida)

22 tests nuevos (494 en total: 35 de servidor + 459 de web; antes 472). Factor de vehículos: valores en los tres ajustes, monotonía, entradas rotas que caen a 1, y sanidad de servicio en Grande/Extra (pluma y caja escaladas entre la puerta real y la dibujada; ubicaciones intactas). Guardia: una frenada dura en vuelo (120 → 40 m/s a −8 m/s², donde sin guardia la velocidad renderizada llegaría a ≈ −31 m/s) no retrocede más que la tolerancia por frame a 60 fps y el offset converge a < 10 m de la verdad; la corrección lateral de 100 m se sigue absorbiendo entera. Buffer: topes por avión y global con evicción, profundidad que crece y se clampa en 60 s, expiración por el reloj corrido, bordes de bracketing (antes del primer fix, tras el último con y sin gracia). Comparación de error RMS de posición sobre las trayectorias de la Fase 13:

| Trayectoria (fixes cada 5 s) | Tiempo real (Fase 13) | Con retraso (Fase 15) |
|---|---|---|
| Despegue, aceleración constante 3 m/s² | 9,84 m | 0,000 m (exacto: Hermite reproduce la cuadrática) |
| Giro sostenido, 120 m/s a 3°/s | 14,25 m | 0,018 m |
| Frenada 70 → 0 m/s | (test de la Fase 13) | avance monótono en todo el tramo y parada en el punto exacto |

### No verificable desde el entorno de desarrollo

La sensación en la Pi y el iPad: que el retraso se vea efectivamente más suave en vivo, que la guardia elimine los retrocesos visibles sin frenar el avance, y que los vehículos escalados se lean proporcionados junto a los aviones en Grande. Sin navegador ni acceso a la red cerrada de Nico, eso se verifica redesplegando en Coolify; el panel muestra la profundidad real del retraso mientras el buffer se llena.

## Fase 16 (hecha): render guiado por la vista (chunking espacial y cadencia)

Pedido de Nico (2026-12-01): "para mejorar el rendimiento podemos renderizar mejor el zoom o donde estoy viendo y no renderizar lo demás, a menos que me aleje o el costo sea ínfimo". Lo que ya funcionaba así queda como está (verificado, no rehecho): tiles de suelo generados y residentes por huella visible con margen (8.2/12), categorías de luces fundidas por zoom (10.1), tope de modelos FULL por escalón (8.1/12.2), cámara de sombras acotada a ~6 km y satelital que solo pide la extensión solicitada (la base satelital es UNA textura por placa: costo ínfimo, se deja). Esta fase ataca lo que se pagaba entero aunque estuviera fuera de pantalla. La lógica pura vive en `web/src/viewCulling.ts`; sin cambio visual en ningún zoom: mismos píxeles, menos trabajo.

### Luces del aeródromo en chunks (WebGL)

Las ~8.800 luces eran un `THREE.Points` por categoría y placa (5 por placa + destelladores): el culling de three.js es por objeto, así que el frustum no podía descartar nada y el set entero se procesaba en vértices cada frame aunque la cámara mirara una sola terminal. Ahora cada categoría se parte por celda de la grilla de 600 m (la misma de los tiles de suelo): un Points por (categoría, celda), con la esfera envolvente de la celda fijada explícitamente y el material compartido por categoría dentro de la placa (tamaño y fundido siguen siendo por categoría). Los destelladores ALS se parten igual, por celda, con sus datos (seq, total) por chunk: la intensidad sigue siendo función pura de (seq, total, t absoluto), así que el rabbit cruza las celdas sincronizado, sin deriva de fase. Las cajas PAPI quedan en una malla por placa (32 cajas en IAD, 24 en DCA: costo ínfimo, no se parten). Números calculados desde la geometría y el NASR reales:

| Placa | Puntos estáticos | Chunks (categoría × celda) | Destelladores | Chunks ALS |
|---|---|---|---|---|
| KIAD | 7.128 | 98 | 144 | 15 |
| KDCA | 1.475 | 22 | 36 | 5 |

A zoom amplio dibujan todos (120 chunks estáticos + 20 ALS en la Regional contra 12 objetos antes: más draw calls de objetos triviales, el "costo ínfimo" del pedido). A zoom cercano sobre una terminal (huella de 1.300 × 950 m), el frustum deja pasar 12 chunks con 1.466 puntos en IAD (~20% del total) y 8 chunks con 564 en DCA.

### Edificios por sector (WebGL)

Los edificios fusionados (≤ 4 mallas de pared + 1 de techo por placa) tenían el mismo problema al acercar. Ahora la fusión es por (sector de grilla, tipo de fachada) y el detalle de techo se fusiona por sector, con regla adaptativa pura (`chooseBuildingCellM`): se prueba la escalera de celdas 600 → 900 → 1.200 → 1.800 → 2.400 → 3.600 → 5.400 m y se elige la MENOR cuyo conteo de mallas (pares sector × tipo + sectores de techo) entra en el tope de 96 por placa. Con la geometría real, ambas placas caen en celdas de 1.800 m: IAD produce 47 mallas de pared + 17 de techo (64) y DCA 60 + 22 (82), contra las ≤ 5 de antes a zoom amplio; a zoom cercano sobre la terminal el frustum dibuja ~4-5 mallas de pared. Las texturas de fachada y techo siguen compartidas y el tope de 800 unidades de techo por placa no cambia. En Regional cada placa parte sus sectores por separado y la cámara libre (Fase 9) se beneficia sola: el culling usa el frustum real, no un rectángulo manual.

### Aviones: cadencia por visibilidad (WebGL)

Cada avión en escena evaluaba su nodo cada frame, visible o no. Ahora la cadencia sale de la huella de suelo real de la cámara (`groundFootprintRect` de la Fase 9, con órbita) expandida por un margen (piso de 250 m + 20% del lado mayor): dentro, actualización por frame; fuera, un tick cada 500 ms (`shouldUpdateNode`); el seleccionado (y con él el seguido, que la vista centra) se actualiza siempre. El tick usa el dt acumulado (capado a 0,5 s) para los suavizados de rumbo/banqueo/cabeceo, así el nodo reentra exacto: el estado muestreado es función pura del tiempo (hay test de pureza: muestrear en T da lo mismo que muestrear frame a frame hasta T, exacto en el modo con retraso y a menos de 1e-6 m en el predictor). El LOD acompaña: un avión fuera de vista entra a la resolución con largo proyectado 0, no consume cupo FULL y el tope se reparte entre los visibles rankeados por tamaño, como siempre; al reentrar vuelve a competir. Los puentes y sets de servicio leen la transformada dibujada, que fuera de vista puede tener hasta 500 ms: sin efecto visible (están fuera de pantalla por definición).

### Motor 2D: recorte por entidad

La capa dinámica ya recortaba luces, stands y aviones, pero con márgenes fijos: los autos usaban 6 px (un bus de 11 m a zoom cercano desaparecía todavía visible) y los lounges no tenían recorte. Ahora todo pasa por `offscreenPx` con el margen DE LA ENTIDAD (media diagonal del modelo en px + holgura): autos y camionetas por su contorno del registro de vehículos, lounges por su contorno, aviones por la diagonal de su modelo dibujado (el fijo de 90 px quedaba corto para un widebody en Extra a zoom extremo) y stands por su radio dibujado. Las etiquetas también se recortan: si su arranque cae fuera del canvas no se miden ni se dibujan. El avión seguido en modo TV nunca se recorta (regla explícita, no solo porque la vista lo centra). La capa estática cacheada no cambia.

### Panel: el ahorro se lee

El detalle de Rendimiento suma dos filas (y el overlay `?perf=1` las abrevia): "Puntos de luz dibujados", contados por frame con el mismo test de frustum que hace el renderer sobre los chunks visibles, y "Aviones actualizados: N de M", los nodos que recibieron actualización completa este frame contra el total en escena. En el motor 2D ambas muestran "-".

> **Nota (Fase 17):** donde esta fase (y la 12.2) hablan de medir "en la Pi", léase la pantalla del usuario: la Pi es solo el servidor y nunca renderiza. Los presupuestos que este ahorro protege se re-apuntaron a iPad/PC en la Fase 17.

### Tests

14 tests nuevos (508 en total: 35 de servidor + 473 de web; antes 494): asignación de chunks que cubre cada punto exactamente una vez con cotas y esfera que lo contienen; una huella de zoom cercano descarta más del 75% de los chunks y la huella entera no descarta ninguno; la regla adaptativa de edificios elige 600 m con edificios agrupados y sube la escalera con edificios repartidos hasta entrar en el tope; la cadencia (en vista/siempre = cada frame, fuera = solo a los 500 ms); y la pureza temporal de la reentrada en los dos modos de tiempo.

### No verificable desde el entorno de desarrollo

La ganancia real de fps en la Pi y el iPad: sin navegador ni acceso a la red cerrada de Nico, se mide tras redesplegar en Coolify con el detalle de Rendimiento (a zoom cercano de noche, los puntos de luz dibujados deberían caer a una fracción del total y los aviones actualizados a los visibles + ticks).

## Salud del servidor en el panel (viajo en el push de la Fase 17)

Pedido de Nico (2026-12-01): en Coolify el container no parecía consumir RAM. Es normal para este servidor: no hay base de datos, los datos en vivo son snapshots chicos en memoria, la geometría se sirve de disco y la caché satelital vive en disco (tope 200 MB); todo el trabajo pesado (3D, texturas) lo hace el navegador, no el container. Lo esperable es un RSS de decenas a ~150 MB.

- Endpoint nuevo `GET /api/health` → `{ ok: true, uptimeSec, rssMB, heapUsedMB, heapTotalMB }` (MB enteros, desde `process.memoryUsage()` y `process.uptime()`; sin auth, como el resto de la app).
- El panel muestra `Servidor: RSS NN MB (heap NN MB)` en el detalle de Rendimiento y en el overlay `?perf=1`, con fetch cada 10 s. Si el fetch falla, la línea se esconde sola y la app sigue igual.
- Tests: 4 nuevos (512 en total: 37 de servidor + 475 de web; antes 508). Servidor: forma del snapshot y valores sanos (RSS > 0, heap usado dentro del total). Cliente: formato de la línea desde un valor simulado y ausencia de línea sin dato.
- Subida: esta sección se construyó local y viajó en el mismo snapshot que la sección siguiente (el re-apunte de presupuestos), porque comparten archivos (App.tsx, este README) y el push es por archivo completo.

### No verificable desde el entorno de desarrollo

El número que importa es el del container en la Pi de Nico tras redesplegar (el RSS medido aquí, en el equipo de desarrollo, es solo una referencia de orden de magnitud).

## Fase 17 (hecha): presupuestos de calidad re-apuntados a iPad y PC

Corrección de supuesto (Nico, 2026-12-01): la Raspberry Pi es SOLO el servidor Coolify; nunca renderiza. La app se mira desde un iPad o una PC. Las Fases 12.2 y 16 habían calibrado los techos y la Automática para un hipotético navegador débil en la Pi que no existe. El dispositivo piso real es el iPad (GPU Apple fuerte, con límites de memoria por tab en Safari y térmicos) y la PC es más fuerte todavía. Esta fase re-apunta los techos a esos dispositivos sin sacar ninguna red de seguridad: todo número sigue siendo un tope en código (`TIER_PARAMS` en `quality.ts`, satélite en `App.tsx`).

### Presupuestos: antes → ahora

| Presupuesto | Alta | Media | Baja |
| --- | --- | --- | --- |
| Modelos FULL simultáneos | 25 → **48** | 12 | −1 (sin FULL) |
| Shadow map | 2048 → **4096** | 1024 | apagado |
| Tope de FPS | 60 → **120** (sigue a la pantalla: ProMotion/monitores rápidos; a 60 Hz manda el vsync) | 30 → **60** | 30 |
| Lateral de livery FULL | 2048 | 1024 → **2048** | 1024 (sin uso) |
| Caché de texturas de liveries | 128 → **256 MB** | 96 → **160 MB** | 48 MB |
| Tiles de suelo residentes | 24 → **40** | 14 → **20** | 0 |
| Sets de servicio | 14 → **24** | 8 → **12** | 0 |
| Caché de imágenes satelitales | 1200 → **1600** | 600 | 300 |
| DPR (tope) | 2 (sin cambio: es el nativo del iPad, más es desperdicio) | 1,5 | 1 |
| Textura de suelo base | 4096 | 3072 | 2048 |

Con ~60 aviones en la vista más cargada, 48 FULL es en la práctica todo avión visible con el modelo completo.

### La Automática ahora apunta a 60

- El alivio entra cuando la ventana de 4 s cae bajo **50 fps** (antes 25: protegía un piso que ya no es el objetivo).
- Subir exige lo de siempre, más estricto: 3 ventanas buenas seguidas sobre **57 fps** (antes 50) y 10 s de permanencia. La banda 50-57 es zona muerta: ni baja ni suma racha, así no oscila alrededor del objetivo.
- El orden de la escalera no cambia (DPR → sombras → tiles → FULL → escalón) ni sus permanencias (5 s entre bajadas).
- Arranque (`initialAutoTier`): el default ahora es **Alta** (un iPad expone 4+ núcleos en Safari; una PC, más). Quedan dos redes con las mismas señales de siempre más el tamaño de pantalla: dispositivo claramente débil (≤2 núcleos o ≤1 GB) arranca en **Baja**, y un teléfono de pantalla chica (lado menor < 600 px CSS) arranca en **Media** aunque tenga núcleos de sobra, porque su límite es térmico.
- El panel lo dice sin vueltas: "La Automática busca sostener 60 fps".

### Lo que NO cambió

- **Baja queda intacta** como piso (mismos números de la Fase 12.2).
- La escalera de alivio sigue existiendo con el mismo orden y sigue bajando bajo carga sostenida (la red térmica/de sesión no se tocó).
- Con escalón manual, el alivio no se aplica: la elección del usuario manda, como siempre.
- Nada quedó sin tope: cada número subido es un cap en `perfBudget.ts`/`quality.ts`, no un "sin límite".
- El render guiado por la vista (Fase 16) sigue igual: lo de afuera de cámara se sigue sin pagar, ahora con más presupuesto para lo de adentro.

### Tests

3 tests netos nuevos (515 en total: 37 de servidor + 478 de web; la base local ya incluía los 4 de la sección anterior, remota de la Fase 16 eran 508): la tabla de presupuestos nueva completa por escalón, los umbrales de la Automática (49 aplica alivio, 51 y 56 son zona muerta, 58 suma racha) y el arranque por señales (débil → Baja aun con pantalla chica, 4+ núcleos o señal desconocida → Alta, teléfono → Media). Los tests de la escalera y del ledger de texturas se actualizaron a los números nuevos sin cambiar su lógica.

### No verificable desde el entorno de desarrollo

Los fps reales, la temperatura y la memoria de tab en el iPad y la PC de Nico: sin navegador ni acceso a su red cerrada, se observan tras redesplegar en Coolify con el detalle de Rendimiento. Lo verificable acá (presupuestos en código, máquina de estados, tests, build) quedó verde.

## Fase 17.1 (hecha): que un redeploy nunca rompa la pagina por cache

Fallo real tras redesplegar la Fase 17: el navegador de Nico mostro la pagina en blanco con el error de consola "Failed to load module script: Expected a JavaScript-or-Wasm module script but the server responded with a MIME type of text/html" para `/assets/index-aCVX7tJ7.js`. El bundle del build actual es `index-aCVX7ti7.js`: el navegador tenia cacheado el `index.html` del deploy anterior, que referenciaba el hash viejo; ese archivo ya no existe en el container nuevo, y el fallback SPA respondia el `index.html` (text/html) para cualquier ruta, asi que el navegador rechazaba el "modulo". La logica vive en `server/src/lib/staticServing.ts` (`registerStaticWeb`, usado por `index.ts`, testeado con `app.inject`), con tres reglas:

- **`index.html` nunca se cachea**: `Cache-Control: no-cache` tanto cuando fastifyStatic sirve `/` o `/index.html` como cuando el fallback SPA lo envia. Cada carga revalida y el navegador siempre referencia el bundle del deploy actual.
- **Archivo inexistente = 404 real**: en el handler de no-encontrado, un path bajo `/assets/` o cuyo ultimo segmento tiene extension (.js, .css, .svg, .png, .webmanifest, .json, ...) devuelve 404 JSON en vez del index. Las rutas SPA sin extension siguen cayendo al index.
- **`/assets/*` immutable por un ano**: `Cache-Control: public, max-age=31536000, immutable`. Vite pone el hash del contenido en el nombre, asi que es seguro y las cargas repetidas son mas rapidas.

Detalle de implementacion: las reglas de cache se aplican en un hook `onSend` (funcion pura `cacheControlForResponse`: solo respuestas 200, HTML => no-cache, `/assets/*` => immutable, la API no se toca) y no en el `setHeaders` de @fastify/static, porque en la version instalada ese hook escribe sobre la respuesta cruda y el plugin despues pisa `Cache-Control` con su default (`public, max-age=0`) al aplicar los headers via Fastify; quedo comprobado por test que el default ganaba.

Verificacion: 16 tests nuevos (531 en total: 53 de servidor + 478 de web; antes 515), entre ellos la URL exacta del error (`/assets/index-aCVX7tJ7.js` => 404 `application/json`) y el bundle real referenciado por el `dist` construido servido immutable. En vivo contra el build de produccion: `/` 200 text/html con `no-cache`, el asset real 200 con el header immutable, `/api/health` y `/api/live/KIAD` 200. Nota de despliegue: tras subir esta fase puede hacer falta UN refresco fuerte (hard refresh) para desalojar el `index.html` viejo ya cacheado; de ahi en mas los redeploys son transparentes.

## Fase 18 (hecha): la terminal y las calles

Pedido de Nico (2026-12-02, captura de dia de la plataforma de IAD): "a la terminal y calles les falta trabajo". En la captura la terminal se leia como un CONTORNO plano dibujado en el suelo (las lineas de la huella, sin masa visible), el frente de plataforma estaba pelado y las calles del entorno eran cintas grises sin pintar.

### Diagnostico primero (medido, no a ojo)

1. **Alturas: la terminal mas ancha era de las mas bajas.** La terminal principal de IAD ("Washington-Dulles International Airport", 45.081 m2 de huella) trae `height` OSM de 6,4 m y asi se despachaba (el tope por huella de 16 m no se alcanzaba): un muro cortina de 12 m de tile vertical ni siquiera completaba UNA repeticion en 6,4 m de pared. Los satelites C&D: 41.937 m2 a 9,6 m. En DCA la Terminal 2 (46.119 m2) ya venia a 16,0 m, sana. La clasificacion de fachada era correcta en ambos (14 edificios clase terminal en IAD, 5 en DCA): el problema era altura, no clase. No existia piso de altura por clase.
2. **El techo ERA la plataforma.** Luminancia efectiva del techo renderizado (material #f0ead9 x textura de paneles x tono por edificio): 0,619. Luminancia de la plataforma (#a6956e de la paleta de suelo): 0,587. Separacion: **0,033 (5,6%)**, antes de que la iluminacion y el ACES lo compriman mas. A angulo rasante el plano del techo se funde con el hormigon y del edificio solo queda el borde de la huella: exactamente la captura.
3. **El descarte por sectores de la Fase 16 NO era el problema.** Replicando la fusion del renderer sobre la geometria real (celda 1.800 m, 47 mallas en IAD): el exceso maximo de cualquier vertice fuera de la esfera envolvente de su malla es 0,0000 m, y una camara ortografica construida como la del renderer centrada en la terminal principal intersecta su sector ("0,0|terminal", esfera de radio 1.022 m); el control negativo a 20 km descarta correctamente. La fusion de three 0.170 respeta los 2 grupos del extruido (tapas/material de techo, paredes/material de fachada). Queda fijado como test permanente.
4. **Fachada:** la textura de muro cortina tenia estructura real (desviacion de luminancia 0,125 medida) pero vivia en una pared de 6,4 m; a la distancia del encuadre amplio lo que se lee es el valor medio y el ritmo, y ambos quedaban lavados.
5. **Calles:** el histograma de anchos OSM es rico (IAD: 8/10/11/15/22/26 m; DCA parecido) pero TODAS las calles llevaban la misma raya central. Los loops de terminal existen como calles nombradas tocando la huella (IAD: "Saarinen Circle - Arrivals/Departures", traza mas larga 406 m; DCA: "T2 - Arrivals/Departures - Aviation Circle", 492 m). Lotes de estacionamiento como poligonos: 82 en IAD (69 de 800 m2 o mas), 903 en DCA (398 grandes).

### Lo que se despacho

**Terminal (WebGL):**
- **Piso de altura por clase** (`buildingStyle.TERMINAL_MIN_HEIGHT_M = 12`): todo edificio de clase terminal se levanta al menos a 12 m, sin pasar el tope por huella. La principal de IAD pasa de 6,4 a 12 m; C&D de 9,6 a 12 m; DCA no cambia (16 m).
- **Masa en dos niveles**: las terminales de 9.000 m2 o mas ganan una **espina central** elevada (huella insetada 30% hacia el centroide, +45% de la altura del cuerpo; la principal queda 12 + 5,4 = 17,4 m). La espina se extruye y se fusiona en el MISMO grupo (sector, clase) que su edificio: **cero mallas nuevas**. Si el inset no queda entero dentro de la huella (huellas muy concavas), no hay espina. Las unidades de techo apoyan donde caen: sobre la espina si el punto esta dentro de su huella, sobre el cuerpo si no.
- **Techo que se separa de la plataforma**: el color del material de techo baja de #f0ead9 a #b0aa9c (`ROOF_MATERIAL_DAY`). Separacion efectiva medida por test: **media 0,135, peor tono 0,105** (antes 0,033). Las terminales ademas llevan textura de techo propia con dos franjas de tragaluces corridos.
- **Fachada con mas contraste**: vidrio del muro cortina mas oscuro (#5d707a a #47606c), montantes mas fuertes (alfa 0,55 a 0,72), antepecho mas frio, y **zocalo oscuro de 1,1 m** al pie (la fila inferior del tile es la base en las UV del extruido; las repeticiones superiores quedan como bandas de entrepiso).
- **Jet bridges**: la textura acanalada baja de #ccd1d3 a #b4babe con franja inferior oscura, para que el puente se recorte contra el vidrio nuevo. Sin remodelar.
- La coleccion de geometrias de edificios salio del renderer a `gl/buildingGeos.ts` (pura, testeable sin WebGL); el renderer solo fusiona y viste.

**Frente de plataforma (ambos motores, via la textura de suelo):**
- **Calle de servicio blanca** a lo largo del frente de las terminales (`terminalFront.ts`, derivacion pura con la disciplina de los docks de la Fase 8.3): por cada borde largo de un edificio clase terminal cuyo lado exterior mira a stands cercanos, un tramo paralelo corrido 13 m hacia la plataforma, muestreado cada 4 m y recortado a lo que queda sobre plataforma y fuera de todo edificio. Resultado sobre el dato real: **IAD 53 tramos, 2.416 m; DCA 8 tramos, 324 m**. Banda de 7 m con bordes tenues; los lead-ins y las manchas de los stands quedan como estaban.

**Calles (textura de suelo, ambos motores):**
- **Marcas graduadas por ancho OSM** (`roads.ts`): bordes solidos desde 14 m, raya central desde 10 m (las calles de 8 m quedan lisas, como en la foto satelital). Hasta esta fase la raya era para todas igual.
- **Cordon en el loop de la terminal**: banda clara bajo el asfalto en las calles de llegadas/partidas (por nombre) y en las que pasan a 60 m o menos de una terminal.
- **Rayado de lotes**: los lotes de 800 m2 o mas llevan filas cada 5,2 m paralelas a su eje largo, solo al acercar (puerta de detalle de losas); en la base quedan como relleno.
- **Marquesina del loop (WebGL + banda en 2D)**: la calle mas larga que sirve a la terminal principal por el lado TIERRA (el opuesto al centroide de los stands cercanos) lleva la marquesina: en IAD, Saarinen Circle - Arrivals (406 m); en DCA, T2 - Departures (492 m). En WebGL es una losa de 0,35 m a 5,4 m sobre postes cada ~13 m; en 2D, la banda clara sobre la calle.
- **Postes de alumbrado (WebGL)**: sobre las avenidas de acceso (ancho 22 m o mas), cada 45 m alternando vereda, con brazo hacia la calzada, solo dentro de la extension de suelo de la placa; fusionados en una malla por placa. Sin puntos de luz nocturnos nuevos: el sistema de luces es el del aerodromo (posiciones NASR); el alumbrado vial es solo geometria, queda dicho.

**Deltas de mallas:** edificios SIN cambios de conteo (la espina vive dentro de las mallas existentes; IAD sigue en 47 mallas, bajo el tope de 96 de la Fase 16); frente: como maximo +2 mallas por placa (marquesina y postes). Los presupuestos de la Fase 17 no se tocan. Sin cambios de comportamiento: stands, puentes, lounges y servicios intactos.

**Verificacion:** 564 tests (531 de la 17.1 + 33 nuevos), todos verdes: piso y espina en `buildingStyle.test.ts`; separacion techo/plataforma, tragaluces y zocalo en `gl/facadeTexture.test.ts` (rasterizador de grilla); calle de servicio y marquesina sinteticas y sobre la geometria real de ambos aeropuertos en `terminalFront.test.ts`; clases de marcas, corridas, rayado y postes en `roads.test.ts`; esferas en coordenadas de mundo y frustum en `gl/buildingGeos.test.ts`. Checklist de suelo de las Fases 12/12.1 re-corrido tras los cambios de textura: **KIAD 28/28, KDCA 28/28**. Build limpio; en vivo contra el build local: `/`, `/api/live/KIAD`, `/api/live/KDCA` y `/api/health` en 200.

### No verificable desde el entorno de desarrollo

El look final en la pantalla de Nico (iPad/PC) tras redesplegar: aca no hay navegador ni WebGL real, y la red de la Pi es cerrada. El diagnostico y las separaciones son numeros medidos sobre el codigo y el dato reales; que la terminal "se lea" como masa es confirmacion visual suya.

## Fase 19 (hecha): comportamiento en tierra (pushback, rutas de lounge, solapes y separacion)

Cuatro fallos de comportamiento reportados por Nico con capturas (2026-12-02, tras redesplegar la 17.1). Todo vive en la capa de tracks de App (la unica fuente de estado renderizado, como fijaron las Fases 13/15) o en modulos puros nuevos con tests; los presupuestos de la Fase 17 y el descarte de la Fase 16 no se tocan.

### 1. Pushback: salir marcha atras (`web/src/departure.ts`)

**Regla:** un avion que estaba detenido en un stand y empieza a moverse sale PRIMERO marcha atras, del punto del stand al punto de taxilane, a velocidad de empuje, con el rumbo fijo en el del stand y el remolcador enganchado durante toda la maniobra; despues se funde con la trayectoria ADS-B. Antes, al liberarse el ancla de estacionado de la Fase 13, el modelo podia glisar hacia adelante nariz primero (los primeros fixes en movimiento ya caen cerca de la taxilane), a veces a traves del frente de terminal.

**Mecanismo:** post-proceso puro sobre la `MotionSample` ya muestreada (sirve a los dos motores y a los dos modos de tiempo, porque ambos consumen la misma muestra). Maquina de fases `idle/armed/decide/push/blend/data`:

- **armed:** la muestra viene detenida y hay contexto de stand. El contexto sale de la orientacion derivada de la Fase 12.1 (`standOrientation.ts` ahora tambien expone el punto del stand y el punto de taxilane mas cercano): el vector de empuje va del stand a la taxilane (correcto incluso en stands con el morro dado vuelta); sin taxilane, hacia atras del morro con distancia por defecto. En tiempo real el stand viene de la ocupacion viva; con retraso, del stand derivado mas cercano a la posicion detenida (<= 30 m), porque la ocupacion viva es la de AHORA, no la del reloj corrido.
- **decide (ventana 1,5 s, pausa con la posicion congelada en el arranque):** si el desplazamiento neto (>= 6 m) apunta franco en contra del morro (dot <= -0,35), el feed YA trae el pushback: fase **data**, la muestra pasa tal cual con el flag activo mientras siga a <= 110 m del stand y a <= 7 m/s (remolcador enganchado, sin doble maniobra). Al vencer la ventana, una deriva franca hacia atras (dot <= -0,1) tambien clasifica como data (un pushback real a 2 m/s recorre ~3 m en la ventana).
- **push sintetizado:** en cualquier otro caso (el glisado hacia adelante del bug, o deriva ambigua al vencer la ventana), lo renderizado retrocede sobre el vector de empuje a **2,5 m/s** hasta el punto de taxilane (distancia clamp 15-160 m; por defecto 38 m). Escape: si la muestra viva se aleja > 180 m del punto renderizado, se corta al fundido.
- **blend:** el offset entre el fin del empuje y la muestra viva decae exponencial (tau 1,0 s) con **tope de velocidad de cierre de 14 m/s** (sin el tope, un offset de ~116 m se cerraria en un salto visible por frame); termina con fraccion < 0,02.

**Motores:** durante el pushback el flag `pushback` de la muestra apaga el anclaje al stand y el rumbo de puerta en ambos motores (el punto renderizado ES la posicion, no la puerta), y en WebGL el remolcador de la Fase 8.3/14 queda visible toda la maniobra (su ventana clasica de 6 s queda como respaldo para salidas sin stand armado). Aviones sin stand (arranques remotos, o ya rodando cuando aparecen) no se tocan.

### 2. Los lounges no cruzan edificios (`web/src/loungeRoute.ts`)

**Regla:** las rutas de los people movers van por plataforma, taxiways y calles; ningun tramo cruza un poligono de edificio ni una pista.

**Mecanismo:** A* sobre una grilla de **8 m** construida una vez por placa. Pasable: poligonos de apron (relleno scanline), trazos de taxiway (media manga + 3 m) y de calles (media manga + 2 m). Bloqueado, y gana sobre lo pasable: edificios/terminales/hangares **inflados 4,5 m** (media manga del lounge 2,25 m + margen) y franjas de pista (media manga + 12 m). Antes del bloqueo, el pavimento se **dilata 16 m** (BFS multifuente): las superficies OSM dejan franjas sin mapear entre el borde de un apron y la centerline de su taxilane (medido frente a la terminal principal de IAD: ~15 m; sin dilatacion el dock de la terminal principal quedaba en un bolsillo desconectado de los satellites). Los bloqueos se aplican despues y siempre ganan, asi que la dilatacion nunca franquea un edificio. A* 8 direcciones sin cortar esquinas en diagonal, con heap binario; la ruta se simplifica por linea de vista muestreando la grilla cada media celda (la simplificacion nunca sale de celdas pasables). Se calcula al asignar la ruta y se cachea por par origen-destino redondeado a 10 m, compartido por la flota (nada por frame). Si la grilla no da ruta, la unidad cae al `planRoute` historico de la Fase 8.3. Acople, cabina y tiempos de ciclo sin cambios.

**Las camionetas compartian el defecto:** medido sobre la geometria real, de las 6 calles de servicio elegidas por placa, en KIAD 2 calles cruzaban edificios (2 tramos) y en KDCA 1 (3 tramos). `selectServiceRoads` (`servicePlan.ts`) ahora descarta toda calle cuyo trazado cruce un poligono de edificio (test segmento-poligono con prefiltro por bbox); las elegidas quedan con cero cruces en ambas placas (fijado por test sobre la geometria real).

### 3. Solapes en modo con retraso (tres defensas)

**a. Interpolacion fiel a la polilinea (`playback.ts`):** en los tramos de tierra, la posicion Hermite se constriñe a la polilinea de fixes: se proyecta sobre el segmento entre los dos fixes que la encuadran y la desviacion lateral queda topada a **3 m**; si el constreñimiento actuo, el rumbo es el del segmento. La Hermite libre recortaba las esquinas y dos aviones en fila se juntaban en los giros. En rectas el constreñimiento es inocuo (la Fase 15 mantiene su precision: RMS ~0 en los tests de aceleracion/giro, que son aereos o rectos). Los tramos aereos no cambian.

**b. Supresion de duplicados (`dedupe.ts`):** el mismo avion fisico puede venir dos veces en el feed. Lo que el feed trae de verdad (verificado en el poller): el campo `type` por aeronave del formato readsb (`adsb_icao`, `adsb_other`, `mlat`, `tisb_icao`, `tisb_trackfile`, `adsc`...) y hexes sombra con prefijo `~` (TIS-B trackfile sin ICAO real). El poller ahora expone `srcType` en `LiveAircraft`. En cada poll, la capa de tracks compara las series recientes (ultimos 4 fixes, timestamps coincidentes a 1,5 s): si dos tracks coinciden dentro de **50 m** en TODOS los instantes comparados (minimo 2) y sus callsigns no se contradicen, uno es la sombra del otro. Autoridad: hex `~` pierde siempre; despues manda el tipo (adsb_icao > adsb_other > sin tipo > mlat > adsc > otros > tisb), y tener callsign y matricula suma. La sombra se elimina del mapa de tracks y del buffer de retraso: no se dibuja dos veces en ningun modo.

**c. Desconflicto:** la separacion del item 4, compartida.

### 4. Separacion minima en la cola (`web/src/traffic.ts`)

**Regla:** en tierra y en regimen de rodaje, la distancia entre la cola del de adelante y la nariz del de atras, AMBAS al factor de tamaño vigente, nunca baja de **10 m**. Con el factor Grande (1,35) y dos narrowbody de 40 m: centros a >= 64 m.

**Mecanismo:** pasada determinista por muestreo (no por frame de render) sobre las muestras ya calculadas de todos los tracks, en ambos modos y antes de alimentar a los dos motores. Elegibles: en tierra, ni estacionados en stand (exentos: el espaciado de puertas es verdad geometrica), ni en pushback (su eje es el stand), ni por encima de 20 m/s (la carrera de despegue queda fuera). Un par es "cola" si comparten rumbo a 45 grados, el de atras esta detras sobre el rumbo del de adelante y el desvio lateral es <= 7 m. El seguidor se retiene SOBRE SU PROPIO rumbo (nunca hacia adelante, nunca de costado), con pasadas en orden fijo hasta que no quedan violaciones (tope 3 pasadas y 120 m de retencion por par). Como la pasada corre sobre cada muestreo nuevo, la retencion se suelta sola cuando el de adelante avanza: no hay estado pegajoso ni oscilacion, y compone con la guarda monotona de la Fase 15 (retener es detenerse, no retroceder).

### Tests y evidencia

598 tests (53 server + 545 web; antes 564, +34): `departure.test.ts` (el glisado hacia adelante renderiza marcha atras sobre el eje hasta la taxilane a 2,5 m/s y se funde sin saltos con el cierre topado; el pushback en los datos no se duplica; sin stand no se toca; la pausa de decision congela), `loungeRoute.test.ts` (geometria real: rutas entre todos los docks de la flota en KIAD y entre zonas de stands en KDCA, cada tramo contra cada edificio = cero cruces y cero cruces de pista; sinteticos: rodeo ante un muro y destino encerrado = sin ruta), la simulacion de flota de `lounges.test.ts` (15 minutos simulados en KIAD: ninguna unidad dentro de un edificio, cache de rutas en uso), `servicePlan.test.ts` (calles elegidas sin cruces en ambas placas), `playback19.test.ts` (fila por un giro en L con retraso: el seguidor se mantiene a <= 3,5 m de su polilinea, pasa por el vertice en vez de cortarlo y la distancia entre centros nunca baja del piso de 64 m tras la pasada; la precision en recta de la Fase 15 queda), `dedupe.test.ts` (la sombra `~`/TIS-B y la MLAT se suprimen; callsigns distintos nunca), `traffic.test.ts` (cola de 3 con fixes comprimidos sale con los huecos al factor 1,35; la retencion se suelta al avanzar el lider; exenciones). Build limpio y chequeos en vivo del build de produccion local (`/`, `/api/live/KIAD`, `/api/live/KDCA` en 200). Lo NO verificado aca, como siempre: el feel en la pantalla de Nico (suavidad del empuje, esperas de la cola, rutas de lounge en vivo) se confirma tras su redespliegue.

## Fase 20 (hecha): la cenital en WebGL y las luces como luminarias 3D

Pedido de Nico (2026-12-02): "podemos mejorar la vista cenital y el detalle de las luces en ambas, que sean 3D?" Hasta esta fase la cenital era el motor 2D (siluetas planas, puntos de luz planos) y solo la inclinada era WebGL. Ahora la MISMA escena WebGL sirve las dos vistas, y las luces estaticas del campo son hardware instanciado en ambas.

### A. Cenital WebGL (`web/src/rendererSelect.ts`, `web/src/gl/cameraOrbit.ts`, `web/src/gl/renderer.ts`)

**Matriz de seleccion despachada** (la decision sigue siendo la funcion pura de la Fase 6.1; la cenital deja de ser "siempre 2D"):

| Vista | Motor | TV | Renderer listo | Activo |
|---|---|---|---|---|
| Inclinada o cenital | Auto / 3D WebGL | no | si | **WebGL** (misma escena; la cenital con camara vertical) |
| Inclinada o cenital | Auto / 3D WebGL | no | no | 2D (fallback; el canvas GL queda montado esperando) |
| Inclinada o cenital | Clasico 2D | no | cualquiera | 2D (el clasico exacto, sin montar GL) |
| Cualquiera | cualquiera | si | cualquiera | 2D (la TV no cambia) |

**Como es la cenital GL:** la camara ortografica de siempre con la orbita sintetica `CENITAL_ORBIT` (factor de inclinacion 1 = elevacion 90 grados, acimut 0) aplicada via `effectiveOrbit(orbit, topDown)`: posicion exactamente sobre el centro de la vista, `up = (0, 0, -1)` para norte arriba EXACTO (con el up default de three la vista cenital es degenerada y la orientacion queda librada a un epsilon interno). La proyeccion cenital coincide punto a punto con la cenital del motor 2D (`worldToScreen` con tilt en false), asi que gestos, anclas, etiquetas, seguimiento y tarjeta de avion funcionan sin camino nuevo: el picking es el raycast de siempre contra la misma camara (verificado con three real en `gl/cenitalCamera.test.ts`: el rayo por un pixel toca el suelo donde predice la proyeccion pura). La Regional cenital tambien es WebGL (dos placas, como la inclinada de la Fase 11).

**Sombras apagadas en cenital:** `effectiveShadowMapSize(tier, topDown)` devuelve 0 y el renderer recorre el mismo camino de apagado de la Fase 12.2 (sin shadow map no hay costo de sombras ni suciedad sobre el suelo visto desde arriba; los castShadow de los aviones quedan sin efecto). La inclinada no cambia.

**La orbita del usuario sobrevive:** la camara libre sigue siendo solo de la inclinada. En cenital la orbita se ignora (los botones de camara se ocultan, Q/E/R, el twist de la pinza y el arrastre de orbita no la tocan, y el pan/zoom usa la orbita efectiva para moverse a la velocidad cenital correcta), pero NO se resetea: al volver a la inclinada la orbita del usuario esta intacta. Esto cambia el comportamiento de la Fase 9 (alternar de vista reseteaba la orbita); cambiar de escena sigue reseteando. El motor 2D queda intacto salvo el ruteo: sirve Motor Clasico en ambas vistas, la TV y el fallback.

### B. Luminarias 3D (`web/src/lightFixtures.ts`, renderer GL)

Cada luz estatica del campo es ahora una luminaria instanciada: poste/base + cabezal en el color de su categoria, con `THREE.InstancedMesh`, dos mallas por chunk (postes y cabezales comparten geometria por forma y material por categoria en toda la escena).

- **Formas por tipo de luz:** elevada (poste de 0,34 m + cabezal de 0,18 m, ~0,52 m total) para borde de pista, umbral, fin de pista, barras ALS y borde de taxiway; empotrada (base de 0,07 m + cabezal de 0,06 m, casi a ras) para centerline de pista, TDZ y centerline de taxiway. **22 triangulos por luminaria** (tope 24): poste abierto de 5 lados (10) + cabezal caja (12).
- **Conteo real (geometria + NASR del repo):** IAD 7.128 luminarias (de 7.304 luces: quedan fuera 144 destelladores y 32 PAPI), DCA 1.475 (de 1.535: 36 y 24). **Total 8.603 luminarias = 189.266 triangulos si dibujara todo a la vez**, lo que nunca pasa (ver fundido y descarte).
- **Chunks:** la misma grilla de 600 m de la Fase 16, particionada por (categoria, forma, celda) con la esfera de la celda para el frustum: IAD 165 chunks, DCA 35 (200 en total). El conteo del panel pasa a contar puntos sprite + instancias de luminaria en chunks visibles y se rotula "Luces dibujadas (puntos + luminarias)".
- **Fundido por categoria** (escala efectiva = escala de la vista x factor de inclinacion; en cenital el factor es 1): pista y aproximacion entran entre 0,50 y 0,85; TDZ entre 0,60 y 0,95; rodaje (la capa mas densa) entre 0,80 y 1,20. Debajo del rango las luminarias son sub-pixel: manda el sprite de siempre. **Delta de draw calls:** a zoom abierto +0 (fundido en 0 en las dos vistas); en la huella cercana de referencia de la Fase 16 (1.300 x 950 m sobre la terminal de IAD) cruzan el frustum 36 chunks de luminarias = hasta +72 draw calls y 2.074 instancias, acotado por el mismo descarte por celda.
- **Dia y noche:** los sprites quedan como capa de halo nocturno y representacion a zoom abierto. De noche el cabezal va a brillo pleno sobre el halo; de dia el cabezal va atenuado (factor 0,55) y el poste se lee como hardware, como en un campo real. El PAPI (ya era caja) se alinea con el mismo tratamiento dia/noche, sin cambio estructural.
- **Destelladores (liebre ALS): quedan sprite-only, con motivo:** el dato SI separa las estaciones ALS de los destelladores, y las 5 estaciones de cada aproximacion ya reciben su luminaria elevada por la estacion central de cada barra (el destellador viaja en la misma posicion que la estacion central): darle una segunda luminaria al destellador duplicaria hardware en el mismo punto. El destello animado sigue siendo el sprite de la Fase 10, que se lee como luz y no como hardware.

### Tests y evidencia

624 tests (53 server + 571 web; antes 598, +26): `rendererSelect.test.ts` reescrito para la matriz de la Fase 20 (cenital x motor x escena x TV x fallback, coherencia de toda la matriz, transicion inclinada-cenital que mantiene el GL), `cameraOrbit.test.ts` (CENITAL_ORBIT/effectiveOrbit, equivalencia exacta con la proyeccion cenital 2D, norte arriba, huella sin compresion, pan/zoom anclado), `gl/cenitalCamera.test.ts` (three real: picking cenital contra la proyeccion pura, control inclinado, direccion -Y exacta), `lightFixtures.test.ts` (forma por tipo, presupuesto de 22 triangulos, fundidos por categoria, registro: cada luz estatica en exactamente un chunk con la esfera de su celda; datos reales: 7.128/165 en IAD, 1.475/35 en DCA, 189.266 triangulos totales), `perfBudget.test.ts` (effectiveShadowMapSize: cenital siempre 0). Build limpio y chequeos en vivo del build de produccion local (`/`, `/api/live/KIAD`, `/api/live/KDCA` en 200). Lo NO verificado aca, como siempre: como se ve la cenital 3D (techos, luminarias desde arriba y en inclinada, legibilidad de los postes) y el rendimiento en el iPad/PC de Nico se confirman tras su redespliegue en Coolify.

## Fase 19 de la rama de tinta (aprobada): vista de tinta

Las fases 19 y 20 se numeraron dos veces, en dos ramas paralelas: las de arriba y las de la tinta. Se unieron el 2026-12-02.

La vista nueva es la de entrada. La anterior sigue en `?clasico=1` hasta que la tinta quede probada.

### Lo que se despachó

- **Vista reproducible:** `?demo=1&view=field|terminal|ab|cd|runway|gate&t=day|night` usa una foto grabada de `/api/live/KIAD` (`web/src/fixtures/`). La foto casi no trae aviones en puerta, así que la demo completa puertas con aviones **sintéticos** (hex `demoN`); no son datos reales y solo existen ahí.
- **Cámara fija:** 45 grados, acimut 28, zoom hasta 8 px/m. Sin gestos ni botones de giro.
- **Tinta (`gl/ink.ts`):** materiales de tres tonos, sin curva de tonos ni reflejos, y un pase final que traza el contorno por quiebre de profundidad y de normal. Paleta en `palette.ts`. Aviones a tamaño real (1,0). Noche en índigo con ventanas encendidas.
- **Aviones estacionados recordados (servidor):** `parkedMemory.ts` guarda el avión detenido en un stand cuando apaga el transponder y lo suelta si se lo escucha en otro lado, si otro toma el stand o a las 36 h. Persiste en `DATA_DIR`; `/api/live` suma `parked[]`. El cliente lo dibuja desde la Fase 22.

### Errores previos encontrados y corregidos

- **Edificios invisibles:** `mergeGeometries(geos, true)` numeraba un material por edificio y solo hay dos: del tercero en adelante, en cada sector, no se dibujaban (Concourse A y E entre ellos). Ahora `mergeBuildingGeos` arma dos grupos. También mejora la clásica.
- **Sombras ausentes:** el bias -0,2 va en profundidad normalizada (~3 km). Corregido en la tinta; la clásica queda igual.
- **Frente de terminal por tile:** se derivaba entero en cada tile y con las features recortadas. Ahora se calcula una vez por aeropuerto.
- **Draw calls:** las piezas fijas de cada avión que comparten material se funden.

### Pendiente

- Partir `App.tsx` y `renderer.ts`: se pospone hasta aprobar el aspecto.
- El punto de parada de los stands es el punto medio de la línea de guía: algunos aviones quedan corridos o encima del edificio (Fase 5).
- En Regional y DCA la tinta no se revisó.

### No verificado

- iPad y GPU dedicada. En el panel del navegador de desarrollo (Intel UHD, 1440x900) la tinta y la clásica dieron 23 fps cada una en la vista `cd`.
- La imagen Docker y su volumen, y un avión real que salga del feed.

## Fase 20 de la rama de tinta: suelo de tinta

### Lo que se despachó

- **Datos:** `scripts/geometry-extras.mjs` suma de OpenStreetMap calles de servicio, barras de espera, vías de tren, partes de edificio y cruces peatonales, a menos de 350 m del campo. Descarta la torre genérica duplicada y une los tramos de una misma pista. `fetch-geometry.mjs` lo usa; suelto (`node scripts/geometry-extras.mjs KIAD`) reemplaza solo esos tipos.
- **Control:** `npm run check-geometry` falla con valores imposibles y lista los huecos del rodaje. En IAD y DCA todas las cabeceras son alcanzables; en IAD también todos los stands. No hizo falta un archivo de enlaces a mano.
- **Segundo nivel de tiles:** 150 m a 0,1 m/px desde 3,2 px/m, con LRU propia y hasta el 30 % del tope del escalón.
- **Marcas (`web/src/inkGround.ts`):** rodajes con doble borde y cruces limpios, línea con borde negro sobre hormigón, barras de espera, islas rayadas (huecos de 120 a 5000 m² encerrados por pavimento), cajas de stand, zonas rojas de equipo, calles de servicio, cruces, boxes de autos, tren y marcas de pista a escala real.

### Errores previos encontrados y corregidos

- **Designadores cruzados:** el número de pista se pintaba según el orden de OSM; las cuatro pistas de IAD no coinciden todas con ese orden. En la tinta sale del rumbo.
- **Pista 04/22 de DCA** partida en dos, con un tramo de 61 m que llevaba sus propios umbrales.

### Pendiente

- En DCA hay stands a más de 200 m de cualquier rodaje de OSM: la lista sale con `npm run check-geometry` (Fase 7).
- Las partes de edificio ya están en los datos, pero se dibujan recién en la Fase 4.
- El corrimiento de los aviones contra su stand sigue igual (Fase 5).

### No verificado

- `npm run geometry` completo contra Overpass después de sumar los tipos nuevos (sí la corrida suelta de cada aeropuerto). iPad y memoria de GPU con los dos niveles.

## Fase 21: edificios de IAD

### Lo que se despachó

- **Modelos a mano (`web/src/heroes/`), solo código:** terminal principal (techo colgante, columnas de 20 m y 12 m), torre histórica y torre nueva con sus partes de OSM, concourses, garages, hangares grandes, viaducto y estación de Metro. Se eligen por nombre y reemplazan la caja; si un modelo falla, queda la caja.
- **Azoteas:** parapeto, equipos, lucernarios, paneles solares y casillas de escalera por reglas, iguales en cada carga.
- **Puentes (`gl/jetBridgeLayer.ts`):** instanciados; rotonda, tres tramos, cabina, columna y ruedas. En la tinta el puente libre queda recogido y los puestos con la misma esquina comparten uno.
- **Alturas:** `scripts/height-overrides.json`, con fuente y marca de estimado. No se usó lidar.
- **Sin topes de iPad:** Alta va a resolución nativa, fachadas de 1024 px con anisotropía 16 y hasta el 60 % del tope de tiles para el nivel fino.

### Errores previos encontrados y corregidos

- **Concourse B no existía:** en OSM es una relación y el importador solo leía vías. Ahora las relaciones de edificio entran, salvo las repetidas.
- **Torre de rampa tapada:** un segundo edificio sin nombre, de 60 m, ocupaba su lugar; se descarta.
- **Torres de 60 m por defecto:** la torre de rampa y la Observer Tower llevaban el valor genérico, no un dato.

### Pendiente

- AeroTrain es subterráneo: no hay estación en superficie que modelar. El viaducto de salidas de la terminal no está modelado.
- Alturas estimadas: rampa, Observer Tower, concourses y dos hangares. El resto de los edificios conserva el valor de OSM o el genérico.
- DCA recibe modelos genéricos; los suyos son de la Fase 7.
- Concourse E sale sobre pasto: OSM todavía no trae su plataforma.

### No verificado

- Cuadros por segundo reales (el panel del navegador estaba oculto) y `npm run geometry` completo.

## Fase 22: vida

Solo en la vista de tinta, salvo los aviones recordados, la ocupación de puestos y la cuadrilla de pushback, que también cambian en la clásica.

### Lo que se despachó

- **Aviones recordados en el mapa (`parked.ts`):** los de `parked[]` se dibujan quietos en su puesto, con etiqueta en itálica y "Última señal" en la ficha. No llevan camiones de servicio. En el servidor, la línea de guía manda sobre la cercanía para decidir quién ocupa cada puesto.
- **Etiquetas (`labels.ts`, `LabelOverlay.tsx`):** canvas aparte sobre WebGL; no se pisan entre sí y el orden es seleccionado, en movimiento, detenido, recordado. Muy de lejos solo queda la del seleccionado.
- **Ruta de rodaje en 3D**, con el botón Ruta de siempre.
- **Puestos:** la trompa va a la marca de parada (la punta de la línea de guía, la misma de la caja pintada) y el avión entra y sale de ella sin saltos.
- **Rodaje (`taxiSnap.ts`):** el que rueda a menos de 14 m de una línea y con su mismo rumbo se corre hacia ella. Es un ajuste visual: la ficha no cambia.
- **Barras de espera (`holdLights.ts`):** rojas mientras la pista está ocupada o hay alguien en final corta. Sale de las posiciones de los aviones; no es dato de control.
- **Pushback:** tractor y dos señaleros de punta de ala hasta 45 s o 8 kt. El avión va marcha atrás sin darse vuelta.
- **Entorno (`life.ts`, `gl/lifeLayer.ts`), todo instanciado:** IAD 48.823 árboles, 10.184 autos estacionados, 109 torres de luz y 154 km de vías con tránsito; DCA 2.250 árboles, 5.345 autos y 49 torres. Cuesta unos 0,6 ms de CPU por cuadro en la vista de terminal.
- **Tren de Metro** sobre el viaducto, con parada en la estación de IAD. **Simulado, como los autos, camiones y lounges;** lo dicen los créditos. Reemplaza al AeroTrain del plan, que es subterráneo.
- **Nubes** alrededor del mapa, con deriva lenta. **Lounges:** techo y vidrio claros, ya no son manchas negras de noche.

### Errores previos encontrados y corregidos

- **Regional:** la cámara quedaba demasiado cerca y el plano cercano cortaba la mitad de abajo de la pantalla, con DCA adentro.
- **Orientación de puestos:** el caché usaba como clave un objeto nuevo por cuadro y se recalculaba siempre.

### Pendiente

- Sin archivo de excepciones de marcas de parada: no apareció ninguna equivocada, pero no se revisaron los 170 puestos.
- Los árboles son por zona (bosque y borde de calle de OSM), no árboles reales uno por uno.
- Las alas del B789 se ven demasiado anchas; es del modelo de avión, no de esta fase.

### No verificado

- Un pushback y un ajuste de rodaje reales de principio a fin (el ajuste tiene tests; la cuadrilla no). Las barras de espera sí se vieron con tráfico real en IAD.
- 60 cuadros por segundo: el panel del navegador topa en unos 32. La vista del campo entero usa 19 a 22 ms de CPU por cuadro, casi todo en dibujar aviones, y no llega a 60.


## Fase 23: interfaz

Solo en la vista de tinta. La clásica (`?clasico=1`) conserva su panel y su colección.

### Lo que se despachó

- **Tarjeta única de 260 px (`ui/Panel.tsx`):** aeropuerto en el encabezado (IAD, DCA, Regional), buscador con lista de resultados, y las páginas Colección, Modo TV, Créditos y Detalle del aeropuerto. En el celular es una hoja inferior, plegada por defecto. La letra M y el botón la pliegan.
- **Ficha del avión:** modelo 3D girando, aerolínea, tipo, matrícula, edad, puesto o altitud, velocidad, última señal y Seguir. Sin origen ni destino, porque el feed no los trae.
- **Vista previa (`gl/preview.ts`):** usa el renderer del mapa, que dibuja en una esquina antes del cuadro normal y copia el resultado. No hay un segundo contexto WebGL.
- **Colección por aerolínea y tipo (`collectionInk.ts`), más las especiales:** clave nueva `aeropuertitos-collection-v2`. La v1 se migra una vez y queda intacta; como no guardaba el tipo, sus avistamientos figuran como "tipo sin registrar". Las miniaturas salen del modelo 3D, una vez por sesión. La demo no cuenta.
- **Modo TV en WebGL (`tv.ts`):** prefiere carreras de pista, finales cortas y pushback; salta los recordados y los que tapan las nubes; 35 s por avión y 5 s de viaje.
- **Fuera de la interfaz:** motor, calidad, tamaño, suelo, vista, tiempo y cámara. La calidad es automática. El retraso es fijo y la tarjeta dice cuánto es; en vivo con `?tiempo=real`. Día y noche quedó en Detalle.
- **Rendimiento:** fps y tiempos solo con `?perf=1`.
- El encuadre inicial deja libre el lado de la tarjeta; el avión seguido queda arriba de la hoja en el celular.

### No verificado

- iPhone y iPad reales: se probó con tamaños emulados.

## Fase 24: DCA y Regional

Solo en la vista de tinta, salvo los datos de OSM, que son de las dos.

### Lo que se despachó

- **El Potomac:** los ríos mapeados como relación se arman con el anillo unido y recortado a 6 km (`clipRing`, `joinRings`); las islas van como `land`. `dropLooseWater` saca los tramos sueltos que emitía la base. `KDCA.json` regenerado.
- **Orilla:** franja de agua baja de hasta 22 m y filo claro, también en las islas y los estanques de IAD. Fuera de la textura del suelo el agua sigue, plana, hasta las nubes. Los árboles pueden crecer en las islas.
- **Terminal 2:** salón vidriado con cúpulas en módulos de 13,7 m sobre la espina (`terminalDomes`); la espina se busca en los dos polígonos de OSM a la vez.
- **Terminal 1:** la curva de 1941 con la rotonda del muelle sur. **Torre:** fuste de hormigón y cabina (antes era toda de vidrio).
- **Metro:** la estación sale de los andenes pegados a un tramo elevado (`stationOf`); en DCA son dos bajo una bóveda. Las vías partidas se unen si siguen derecho (`joinLines`), también en IAD, así que el tren recorre la línea entera y pasa cada 6 min.
- **Regional:** el mismo renderer y la misma cámara; no hizo falta tocarlo.

### Pendiente o no verificado

- 23 puestos de DCA quedan a más de 200 m del grafo de rodaje (`check-geometry` los lista).
- Alturas de DCA: las de OSM o las de por defecto.
- iPhone y iPad reales: se probó con tamaños emulados.

## Fase 25: fuera el motor viejo

- Se borraron el motor 2D, la vista `?clasico=1`, el modo Satelital (cliente y proxy `/api/sat`), la supresión de fantasmas, la elección de motor y el proveedor de vuelos sin uso, con sus tests. Las secciones de fases anteriores que los describen quedan como historia.
- Sin WebGL la app muestra un aviso claro en lugar de caer al 2D.
- La colección v1 se sigue migrando a la v2.
- Quedan en `web/src/gl` y `groundLayer.ts` ramas `!INK` que hoy solo corren en los tests (fuera del navegador `INK` es falso).

## Fase 26: rodaje de DCA

- En DCA OSM no trae las calles de plataforma: 23 stands quedaban a 200-370 m del grafo y la ruta prevista cruzaba la terminal en línea recta.
- `scripts/build-taxi-graph.mjs` suma la línea de entrada de cada stand a más de 60 m del grafo y un conector desde su punta del lado de rodaje hasta el punto más cercano que no cruce un edificio. Se procesan del más cercano al más lejano, así los lejanos se cuelgan de los ya puestos y quedan calles de plataforma entre los muelles.
- DCA: 103 stands conectados, 0 lejos. IAD: 26 conectados, sigue en 0 lejos.
- Los conectores son derivados, no mapeados: siguen la geometría de OSM pero no las líneas pintadas reales.

### Sorpresas de IAD

- Elegidas con Nico: el transbordador y el zorro. Son simuladas, salen por reloj de pared (todos las ven a la vez) y viven en `easterEggs.ts` (lógica) y `gl/eggLayer.ts` (dibujo).
- **Transbordador:** cada dos horas, a los :17, el 747 de la NASA con el orbitador encima pasa a 160 m sobre la pista 01C/19C, de sur a norte, como Discovery en abril de 2012. Unos 75 s.
- **Zorro:** de noche, cada 15 minutos, trota por el pasto junto a la pista 12/30 y se mete en el bosque. Se ve desde 1,2 px/m; de noche le brillan los ojos.
- Para mirarlas: `?demo=1&view=transbordador&huevo=transbordador` o `?demo=1&view=zorro&huevo=zorro` (forzadas, se repiten cada pocos minutos; el zorro forzado sale también de día).

## Rama aeropuertos-bog-mvd: Bogotá (SKBO) y Montevideo (SUMU)

Dos aeropuertos más con el mismo nivel de detalle que KIAD/KDCA, en la
rama `aeropuertos-bog-mvd` (main no se tocó; viven acá hasta que Nico
los mergee). Aparecen solos en el selector: config en
`server/src/config/airports.ts` y geometría generada con el pipeline
de siempre (`scripts/fetch-geometry.mjs`, Overpass/OSM). La escena
Regional sigue siendo IAD + DCA y los mobile lounges siguen siendo
solo de KIAD (la flota ni se construye en otra escena).

- **SKBO Bogotá El Dorado** (4,7016, −74,1469; elevación 2.548 m):
  4.785 features, 135 stands mapeados en OSM (con ref de puerta), 303
  taxiways, 5 terminales (T1 y Puente Aéreo T2 entre ellas), 22
  hangares, 15 barras de espera; grafo de rodaje de 340 nodos con el
  96 % en la componente principal y todos los stands cubiertos.
  Pistas 14L/32R y 14R/32L de 3.800 m: OJO, los designadores son los
  ACTUALES; la renumeración desde 13L/31R y 13R/31L consta en
  Wikipedia y la geometría OSM ya usa los nuevos.
- **SUMU Montevideo Carrasco** (−34,8384, −56,0308): 26.368 features
  (incluye casas derivadas), 51 stands mapeados, la terminal de
  pasajeros de Carrasco; pistas 07/25 (3.200 m × 45 m) y 01/19
  (2.250 m × 45 m). El grafo de rodaje queda en 230 nodos y 237
  aristas, con 2 conectores de cabecera al componente principal.
  Las señales de 24 h quedan en la memoria de estacionados; el
  feed en vivo usa el corte normal de ~45 s.
- Ningún stand fue derivado: en ambos aeropuertos OSM trae las
  posiciones de estacionamiento mapeadas, así que salieron del
  pipeline estándar. La orientación de cada stand se deriva en
  runtime como en IAD/DCA.

### Iluminación sin NASR (la única adaptación real)

La FAA solo publica EEUU, así que estos dos no tienen archivo
`<ICAO>-nasr.json`. En su lugar, `web/src/lightingProfiles.ts`
declara un perfil por aeropuerto con la misma forma que un NASR
(`NasrData`), y la app lo usa como respaldo cuando el JSON no
existe: el constructor de luces, las luminarias 3D y la vista de
tinta consumen el perfil sin saber de dónde salió. Si un día se
consigue el dato AIP exacto, entra como datos y nada más cambia.

- **SKBO**: presencia de ALS, centerline y TDZ por cabecera según
  datos Jeppesen del AIP (ciclo 11-2020, con los designadores de
  entonces): ALS + TDZ en 14L y 14R (ex 13L/13R), centerline en las
  cuatro cabeceras (la de 32R por ser el mismo sistema físico
  bidireccional que 14L), ILS en 14L, 14R y 32L. Asumido estándar y
  marcado como tal en el perfil: el subtipo del ALS (ALSF-2) y el
  PAPI en las cuatro cabeceras.
- **SUMU**: sin fuente pública del detalle por cabecera, rige el
  PERFIL ESTÁNDAR ASUMIDO completo: borde en ambas pistas, PAPI en
  las cuatro cabeceras, centerline solo en la principal (07/25),
  sin ALS ni TDZ declarados.

### Feeds

- **ADS-B**: adsb.fi como siempre; la cobertura terrestre en
  Sudamérica es más fina que en EEUU y la UI ya convive con tráfico
  escaso (no hay tráfico sintético).
- **METAR**: aviationweather.gov por ICAO, sin cambios.
- **ATIS**: atis.info no cubre ninguno de los dos (devuelve
  "No results found" para siempre). La config trae `atis: false` en
  ambos y el poller ni siquiera consulta: el feed queda en null sin
  reintentos cada 60 s.

### Liveries nuevas

Las que dominan estos hubs, en el estilo de siempre: LATAM (LAN) y
LATAM Colombia (ARE), Wingo (vuela con el designador RPB de Copa
Colombia), Clic Air (EFY, ex EasyFly), SATENA (NSE), JetSmart
(JEC/JAT/JES, con el motivo de colas con fauna), Aerolíneas
Argentinas (ARG), GOL (GLO), Azul (AZU), Air Europa (AEA) y Paranair
(AZP). Avianca Express (AVR) hereda la livery de Avianca por
`OPERATOR_BRANDS`, como los regionales de EEUU. Avianca (AVA), Copa
(CMP) e Iberia (IBE) ya existían.

### Ajustes del pipeline que salieron de estos dos aeropuertos

- `fetch-geometry.mjs` ignora las relaciones de área de pista sin
  ref (en SUMU, las relaciones `area:aeroway` de las dos pistas
  colaban fragmentos fantasma de 300 a 1.000 m como si fueran
  pistas; sin ref no son una pista operable para esta app).
- El mismo script recorta agua/landuse a ±14,5 km del centro: la
  relación del Río de la Plata traía miembros a 225 km y rompía el
  control de datos y la escala del suelo. En KIAD/KDCA/SKBO el
  recorte es un no-op (máximo real: 11,5 km).
- `scripts/check-geometry.mjs` ahora controla los cuatro
  aeropuertos: 0 errores en los cuatro.

### Verificación (y lo no verificado)

- Tests: web 609 → 623, server 64 → 69 (los nuevos cubren config,
  estructura de la geometría real, cobertura del grafo, derivación
  de orientaciones, resolución del perfil y generación de luces sin
  NASR, y el salteo limpio de los lounges). Build limpio y chequeos
  en vivo contra el build de producción local en la entrega.
- No verificado, como en todas las fases: el detalle visual en la
  pantalla de Nico (iPad/PC) y la densidad real de ADS-B en tierra
  en BOG/MVD a distintas horas.

## Fase 27: BOG y MVD en main, luces de pista de lejos

- Se mergeó la rama `aeropuertos-bog-mvd` (Bogotá SKBO y Montevideo SUMU): nunca había entrado a main, por eso no se veían. Aparecen en el selector junto a IAD y DCA; Regional sigue siendo solo IAD + DCA.
- Fuera de EEUU ya no se pide el archivo NASR (la FAA solo publica EEUU): se usa directo el perfil de `lightingProfiles.ts`, sin el 404 en la consola.
- **"Autos en las pistas" de IAD:** no eran autos. Ningún carril de tránsito cruza una pista; era el centerline de pista, una luz cada 15 m, que con el aeropuerto entero en pantalla quedaba como una franja rojo/blanca continua. Ahora es su propia categoría (`runwayCenter`) y aparece al acercar (escala efectiva 0,45 a 0,8). Los rangos de TDZ y rodaje, que venían de la cámara 2D vieja, también se corrieron hacia el zoom. De lejos la pista se dibuja con el borde, cada 60 m.

### No verificado

- BOG y MVD de día y de cerca: se vieron de noche y con el aeropuerto entero.
- 56 carriles de camiones de servicio de IAD cruzan calles de rodaje (es lo que hay en OSM); no se tocaron.

## Fase 28: puestos, edificios y rendimiento

- **Aviones en su marca:** cada puesto mide cuánto lugar libre hay delante de la marca de parada hasta el primer edificio (`room`, hasta 40 m; ahora cuentan también los hangares). Si el morro de un avión grande no entra, se corre hacia atrás lo que falte, con 1,5 m de luz (`parkedAnchor.ts`). En IAD eran 8 puestos y en BOG 1 donde un widebody metía la trompa en el edificio.
- **Puestos remotos:** sin edificio a menos de 60 m, la trompa va a la punta de la línea de guía más lejos del rodaje (por donde entra el avión), en vez de "hacia el edificio más cercano".
- **Carrasco (MVD):** la terminal tiene su propio modelo: un techo largo que se arquea a lo largo (11 a 23 m), con voladizos y vidrio de piso a techo (`archTerminal`). Las terminales de carga ("carga"/"cargo") pasan a ser galpones comunes en vez de salas vidriadas. BOG sigue con el modelo de concourse: el polígono de El Dorado es muy irregular para un modelo propio. MVD no tiene torre en OSM.
- **Concourse E de IAD:** OSM lo trae como edificio sin plataforma alrededor, así que quedaba sobre el pasto. `derivedAprons.ts` agrega una plataforma derivada a toda sala de embarque sin plataforma a ningún lado (solo le pasa al E).
- **Envergadura:** la punta raked se ubicaba por fuera del ala; el B787-9 se dibujaba con 70,5 m en vez de 60. Hay un test que arma B789, B78X, A320 y B738 y mide la envergadura dibujada contra la real.
- **Viaductos de calle:** `fetch-geometry.mjs` ahora guarda `bridge` en calles y caminos de servicio. Se volvió a bajar la geometría de KIAD (67 tramos de puente; rodajes 290 → 282). Los tramos elevados se dibujan con tablero, baranda y columnas, y los autos suben por las rampas (`roadDeckZ`). La calle de llegadas queda a nivel aunque OSM la marque como puente. Por los rodajes nuevos, la auditoría de luminarias de IAD bajó a 7.093.
- **Rendimiento:** en la vista de campo de día se dibujaban 2.461 draws por cuadro. Un tercio eran sprites de luces apagados (opacidad 0); ahora no se dibujan. Y de muy lejos (largo en pantalla menor a 40 px, sale sobre 50 px) cada avión es una sola malla con color por vértice en vez de 9 a 13 mallas. Quedan 935 draws en la misma vista.

### No verificado

- Cuadros por segundo reales: el panel del navegador donde se probó está oculto y no da números confiables. Se midieron draws, no fps.
- El viaducto de salidas de IAD queda bajo el voladizo del techo de la terminal y casi no se ve.
- iPad.

## Fase 29: un aeropuerto por vez, fixes con su hora, zoom sin tirones

- **Por qué no había aviones:** con BOG y MVD el server pedía ADS-B para cuatro aeropuertos cada 5 s, todos a la vez. adsb.fi empezó a contestar 403 y adsb.lol 429 (demasiados pedidos), y el mapa quedó vacío en todos.
- **Un aeropuerto por vez:** el cliente marca el aeropuerto elegido (`/api/live/ICAO?focus=1`) y el server pide ADS-B solo para ese. Sin pedidos durante 2 minutos no pide para ninguno. METAR y ATIS siguen con su ritmo lento. En Regional se pide solo el aeropuerto en foco.
- **Compuerta por host** (`server/src/lib/hostGate.ts`): como mucho un pedido por segundo a cada API. Si una contesta 429, 403 o 503, se espera lo que diga `Retry-After` o un retroceso que se duplica (15 s hasta 10 min), y mientras tanto se prueba la otra. Cada freno queda en el log.
- **Intervalo configurable:** `ADSB_POLL_SEC` = 5, 10 o 30 (por defecto 10).
- **Fixes con la hora del dato:** el server manda `feeds.adsb.at` y `ageMs`. El cliente fecha cada fix con la edad del dato y no repite un dato viejo. Antes, cada 5 s se volvía a empujar el mismo fix con hora nueva, y el avión quedaba quieto y después saltaba. Con la reproducción de 60 s de retraso, el avión se interpola entre fixes reales aunque lleguen cada 30 s.
- **Zoom sin tirones:** al acercar, muchos aviones cruzan el umbral de detalle en el mismo cuadro y cada uno arma geometría y texturas de librea nuevas. Ahora se rehacen como mucho 3 por cuadro (`MAX_REBUILDS_PER_FRAME`); el resto se pone al día en los cuadros siguientes. Los aviones nuevos y el seleccionado no esperan. De día, el avión lejano no lleva sprites de luces.

### No verificado

- Al cerrar esta fase, adsb.fi y adsb.lol todavía rechazaban la IP de desarrollo por el exceso anterior. No se vieron aviones reales con el cambio, solo el demo grabado.
- Fluidez del zoom medida a ojo no: el panel del navegador de prueba no da tiempos confiables.

## Fase 30: cupo de adsb.lol y barrios de Montevideo

- **Por qué el deploy seguía sin aviones:** adsb.lol permite unos 500 pedidos por día e IP sin clave; con uno cada 5-10 s el cupo se iba en una hora y después contestaba 429 hasta el día siguiente. adsb.fi bloqueó la IP con 403. El deploy local y la máquina de desarrollo comparten IP, así que los pedidos se sumaban.
- adsb.fi es la fuente principal. adsb.lol queda de respaldo con presupuesto: `ADSBLOL_DAILY` pedidos en 24 h móviles (450 por defecto) y como mucho uno cada 30 s. Clave opcional en `ADSBLOL_KEY` (header `x-api-key`, gratis en https://www.adsb.lol/mmb).
- `Retry-After` se respeta entero, hasta un día (antes se cortaba a 10 min).
- `ADSB_OFF=1` apaga el ADS-B del server (desarrollo en la misma red que el deploy). El `launch.json` de desarrollo lo trae puesto.
- **Montevideo:** OSM tiene las calles de los barrios alrededor de Carrasco pero casi ninguna casa. Para SUMU se bajan todas las casas y calles de barrio de la bbox cercana, y `scripts/derive-houses.mjs` genera casas a lo largo de las calles donde no hay nada (23.811, marcadas `derived: "house"`). Se dibujan con techo a dos aguas de teja o chapa, o plano con pretil, en una malla por sector de 600 m. Árboles de vereda en las calles de barrio. Las calles de barrio no llevan tránsito.
- Las casas no cuentan para el tope de 6.000 edificios (que pasaba la escena entera a huellas planas) y entran en la extensión del mapa (antes quedaban bajo el anillo de nubes).
- La geometría de un aeropuerto se pide una sola vez (antes, dos o tres: 5 MB en Montevideo).
- URL: `?a=SUMU` abre ese aeropuerto, `?t=day|night` fija día o noche y `?v=x,y,escala` abre una vista exacta.

### No verificado

- Aviones reales: adsb.fi seguía bloqueando y adsb.lol seguía sin cupo al cerrar la fase.
- La torre de control de Montevideo sigue sin modelo: OSM no la tiene.

## Fase 31: rodaje sobre la línea y espera antes de la barra

- El ajuste a la línea de rodaje de la Fase 22 movía solo la posición. Ahora el rumbo también sigue el eje de la calle (o de la pista) mientras el avión está ajustado, así se ve girar en las curvas en vez de deslizarse de costado. El peso del rumbo se suaviza igual que el corrimiento, sin saltos al entrar o salir (`taxiSnap` en `taxiSnap.ts`).
- Espera antes de la barra (`holdShort.ts`, puro y con tests): las barras salen de donde cada línea de espera de OSM cruza un eje de rodaje (IAD: casi todas). Un avión quieto (menos de 2 kt), fuera de stand, a menos de 40 m de una barra sobre su calle y mirando hacia ella, se dibuja detenido con el morro a 2 m de la barra y alineado con la calle. Si hay varios en fila, solo el primero; los de atrás quedan donde los pone el ADS-B.
- `?v=x,y,escala` ahora gana sobre la vista por defecto de `?demo=1`.

### No verificado

- El ajuste de rumbo en movimiento no se pudo ver en pantalla: el modo demo tiene a todos los aviones quietos y el ADS-B sigue bloqueado. La espera sí se verificó con un avión de prueba puesto a 15 m de una barra, corrido 4 m y torcido 15°.

## Fase 32: rendimiento del zoom, menos tránsito y lounges fuera de las puertas

- **Rendimiento (medido en el panel del navegador, 1440x900, IAD demo):**
  - `VansLayer.ensure` recalculaba las calles de servicio en cada frame para descubrir que nada había cambiado: ~50 ms por frame. Ahora se calcula una vez. En la vista de terminal el frame bajó de ~60 ms a ~10 ms.
  - Cada cambio de calidad (la calidad automática cambia sola según los fps) rearmaba la escena entera: ~1 s congelado. Ese segundo bajaba los fps, que volvían a cambiar la calidad: un rearmado cada ~8 s, con zoom o sin él. Ya no rearma: sombras, densidad de píxel y topes se aplican en el lugar, y el tope de textura del escalón dejó de estar en la firma de la escena.
  - Los tiles de suelo ya no se borran cuando cambia algo que no dibujan (escalón de calidad, luces NASR): antes el detalle desaparecía y se volvía a generar.
  - Generación de tiles: con el frame lento, los baratos (≤ 8 ms; los finos miden ~5) siguen saliendo de a uno por frame, en vez de uno cada 1,5 s. La guarda anti-inanición (ahora 0,6 s) vale también con tiles caros y frames normales: antes esa cola no avanzaba nunca.
  - Piso de 40 tiles finos: con el 60 % del tope (12 en Media) solo el centro de la pantalla tenía detalle de cerca.
  - Los sets de servicio (~45 mallas cada uno, hasta 24) no se dibujan por debajo de 1,2 px/m: eran ~2.000 draw calls de camiones de 2 px. La vista del campo entero quedó en ~4 ms de render.
  - Zoom del campo entero a la terminal: mediana de 6 ms por frame y el suelo listo antes de terminar el gesto (antes ~25 ms con picos de 1 s y medio minuto para llenar el detalle).
- **Tránsito:** autos solo en avenidas y autopistas (11 m o más); las terciarias y calles de barrio quedan quietas. Un auto cada 320 m de carril, un vehículo de rampa por calle de servicio y uno cada 1,2 km, con tope de 160 autos y 28 de rampa. IAD pasa de ~620 vehículos a ~130 y Carrasco de más de mil a ~140.
- **Mobile lounges de IAD:** los docks del mismo concourse quedaban unidos por una recta a 16 m de la fachada, por encima de mangas y aviones. Ahora la zona de puertas (55 m alrededor de cada stand) cuesta 8 veces más y el atajo en línea recta no la cruza salvo cerca de su origen o destino: salen al carril abierto entre concourses y vuelven a entrar. Edificios inflados 7 m (antes 4,5) para cubrir las salientes de los modelos.
- **ADS-B:** adsb.lol sin cupo no manda `Retry-After` sino `x-ratelimit-reset`; ahora se respeta y no se reintenta cada 10 min todo el día.

### No verificado

- Aviones reales: adsb.fi y airplanes.live bloquean la IP de esta red (403 de Cloudflare) y adsb.lol agotó su cupo de 500 por día. Hace falta una clave de adsb.lol (`ADSBLOL_KEY`) o salir por otra IP.
- Los lounges no se vieron moverse en pantalla; la ruta se verificó con tests sobre la geometría de IAD.
- Rendimiento en iPad: lo medís vos.

## Fase 33: ACARS de Airframes.io, a pedido y con cupo cuidado

La ficha del avión suma una sección **ACARS** con un botón «Ver ACARS»: recién ahí el server consulta Airframes.io y trae los últimos mensajes del vuelo (hasta 10, con hora UTC, etiqueta, estación y texto/decodificado). Nada se pide solo: no hay polling de Airframes en ningún momento, ni al abrir la app ni al seleccionar un avión.

El plan free de Airframes es el límite que manda (10 pedidos/min, 100/hora, **500 por día UTC**, historial de 7 días; la propia documentación advierte que un trabajo de 1 pedido por minuto ya haría 1.440/día). El diseño entero es ahorrar pedidos:

- **Store local cache-first** (`server/src/lib/airframes.ts`): los mensajes que devuelve un pedido se guardan en un repositorio del server, por vuelo/matricula, y toda consulta sirve **primero del store**. Solo se va a la API si no hay datos guardados o si tienen más de **5 minutos**; al refrescar, el store se pisa/extiende. La respuesta marca la fuente: `local` (0 pedidos) o `airframes`.
- **La lista de vivos también es cache-first**: resolver un avión exige primero encontrarlo en `GET /v1/flights/live` (por callsign, si no por matricula) para obtener su `dbId` y después pedir `GET /v1/flights/{dbId}/messages`. La lista se guarda con la misma regla de 5 minutos, así que resolver varios aviones seguidos cuesta un solo pedido de lista.
- **Negativos guardados**: un vuelo que no aparece en la lista de vivos queda marcado no-encontrado por 3 minutos; insistir con el mismo avión no quema pedidos.
- **Tope diario propio de 400** pedidos (margen bajo los 500 reales), contado en el server y con vencimiento a la medianoche UTC. Al llegar, el endpoint responde «presupuesto diario alcanzado» y no pide más; si había mensajes guardados, los muestra igual.
- **Throttle propio de 6 pedidos/min** (bajo los 10/min del plan): el excedente no sale a la red y la respuesta dice cuánto esperar. Ante un **429** se respeta `Retry-After` y se abre un circuit breaker hasta esa hora.
- La **clave** (`AIRFRAMES_API_KEY`, de solo lectura) vive únicamente en el server: nunca llega al cliente ni entra al repo. Sin la variable, la función queda apagada y la ficha lo dice en claro («Falta configurar AIRFRAMES_API_KEY en el servidor»); la app anda igual sin ACARS.
- El store es **en memoria + un JSON en `DATA_DIR`** (`acars.json`, mismo patrón atómico que la memoria de estacionados): sobrevive a un reinicio del server, se poda a las 24 h y guarda también el contador diario, para que un redeploy no reinicie el presupuesto. Sin base de datos ni nada nuevo que operar.
- La ficha muestra al pie «Airframes hoy: X/500» (y «datos del servidor local» cuando la respuesta salió del store), para que el gasto se vea desde la propia app.

Verificación: tests del server con fetch mockeado y reloj falso (la suite no hace ningún pedido real): primera búsqueda = 2 pedidos, segunda dentro de los 5 min = 0 pedidos y fuente local, vencido el TTL refresca; negativos, tope diario, throttle y breaker del 429 cubiertos. Chequeo en vivo local con la clave real: ver «No verificado».

### No verificado

- La vista final en el iPad/PC de Nico (cómo se leen los mensajes en la ficha) se confirma tras el despliegue, como siempre.
- El chequeo en vivo gastó un puñado de pedidos reales (el número exacto va en el reporte de la fase); la densidad de mensajes ACARS por vuelo depende de la cobertura de estaciones de Airframes en cada zona y hora: un vuelo sin mensajes en cobertura es un resultado normal, no un error.

## Fase 34: ACARS legible (parser local, cero pedidos extra)

La Fase 33 mostraba los mensajes tal como venían, y en la práctica eso era ilegible: filas sueltas tipo `F;1065;0;15:11:59;3` o `M;0800GENE001;0;15:13:13;4` sin ninguna explicación. La Fase 34 agrega un parser puro del lado web (`web/src/acarsParse.ts`) que trabaja **solo con lo que la Fase 33 ya trae y guarda**: no hay endpoints nuevos ni un solo pedido más a Airframes (las guardas de cupo del server quedan intactas, y hay un test que afirma que parsear nunca toca la red).

Para parsear bien hubo que mirar el payload real (vuelo de N720AB, en vivo): cada mensaje de `GET /v1/flights/{dbId}/messages` trae 31 campos, y la Fase 33 se quedaba con 8. Ahora el normalizador del server conserva también modo, bloque, número de mensaje, acuse, dirección del enlace, tipo de fuente, frecuencia, nivel, error, hex de origen/destino, posición y aeropuertos cuando vienen, y el objeto `details` con lo que el propio Airframes ya decodifica (campos sueltos, resumen y a veces posición). Las entradas viejas del store simplemente no tienen esos campos y el parser los tolera. No existe campo `sublabel` en el payload: la subetiqueta, cuando importa, va dentro del texto o la resuelve `details` (p. ej. la aplicación ARINC 622).

Qué hace el parser, por familia:

- **Diccionario de etiquetas** (68 entradas, tabla estándar ARINC 620 más la documentación de decodificación de Airframes): cada mensaje muestra un chip con la etiqueta y su nombre en español («Prueba de enlace», «Salida de puerta y combustible (OUT)», «Pedido de ATIS», «Datos de motor»…). Lo que no está en el diccionario se dice en claro: «Etiqueta XX (sin decodificar)», con el cuerpo a la vista.
- **Informes con punto y coma** (la captura de N720AB): la cabecera se separa en campos con nombres seguros (matrícula, fecha y hora del informe, versión del sistema; el resto «código», «referencia», «valor») y las filas `F;…`/`M;…` se agregan: cuántos registros hay, de qué tipos, qué códigos aparecen y entre qué horas. Una fila suelta se muestra campo por campo (tipo, código, indicador, hora del evento, secuencia). Es un formato propietario del sistema del avión y la UI lo dice: **no se inventa el significado de códigos como `GENE` o `1999`**.
- **Tramas de enlace VDL2 sin etiqueta**: el resumen de Airframes manda (handoff con posición y destino, «listo para recibir»), con la posición y la altitud como campos.
- **CPDLC**: si `details` identifica la aplicación ARINC 622 CPDLC, el mensaje se presenta como tal, con los campos que Airframes decodificó.
- **Etiqueta 44**: es la familia cifrada documentada en la literatura de seguridad de ACARS (cifrado por sustitución propietario; debajo suele haber informes de estado). Se presenta como «Mensaje cifrado» y no se finge lectura; si alguna 44 viniera en claro, se trata como informe de estado con OOOI y posición.
- **Contenido en claro**: patrones OOOI (`OUT 1415 OFF 1432…`), posiciones compactas (`N3851.2/W07727.3`) y texto METAR se reconocen y salen como campos; el texto libre y el METAR pasan tal cual, legibles.
- **Cabecera por vuelo**: conteo de mensajes por tipo, los tiempos OOOI si se pudieron leer y la última posición conocida entre los mensajes mostrados.
- El cuerpo crudo de cada mensaje queda detrás de un «ver crudo» desplegable; la línea de uso («Airframes hoy: X/500») y todos los estados de la Fase 33 quedan como estaban.

Verificación: fixtures de test construidas con las formas reales del payload inspeccionado (incluidas las filas exactas de la captura de N720AB), y la cadena completa (normalizador del server + parser) corrida en seco sobre la respuesta real capturada: el informe CURRPT de ese vuelo sale con sus 32 registros agregados y los handoff con su posición. El chequeo en vivo se limitó a inspeccionar el payload (2 pedidos reales); el resto fue offline, sin gastar cupo.

## Fase 35: eficiencia y fluidez, sin tocar la calidad

La queja era que la web «se tranca»: la fase no cambia **nada** de lo que se dibuja. Ningún presupuesto de calidad ni parámetro visual se tocó: `web/src/perfBudget.ts` y `web/src/quality.ts` quedaron byte a byte iguales (topes FULL por escalón, caché de texturas de libreas 128/96/48 MB, resoluciones y DPR, sombras, tiles, luces y fixtures, topes de FPS), y ningún archivo de geometría, texturas o iluminación aparece en el diff. Todo lo que sigue es algorítmico: menos trabajo por frame, menos objetos creados por frame, menos re-renders de React.

Método: medir primero con un harness local repetible (Node/vitest), corregir los ofensores reales y volver a medir con el mismo harness. Los sospechosos que resultaron NO ser problema se dejaron como estaban y se dicen: los readouts de FPS ya salían a 1 Hz (y `perfStats` solo con `?perf=1`), el muestreo de movimiento (`motion.ts`, `playback.ts`) ya era casi sin asignaciones, los tiles ya estaban memoizados en régimen, y los handlers de puntero/rueda ya escribían solo refs.

Ofensores medidos y su arreglo:

- **Lookups de librea y de modelo por avión y por frame.** `resolveLivery` construía un objeto librea nuevo (más la copia del spec) en cada llamada, y el renderer la llama ~100 veces por frame; `modelParams` hacía lo mismo. Ahora ambos cachean por clave (la librea por callsign+matrícula, el modelo por tipo+categoría+librea) con tope y vaciado al desbordar; ningún llamador mutaba el resultado, y hay tests que afirman que la entrada repetida devuelve el mismo objeto. El prefijo del callsign también cachea (regex + mayúsculas por llamada, ~300 por frame entre renderer, panel y etiquetas).
- **Asignaciones del loop de render.** Los items de LOD y el `Map` de resolución por frame, el array `[x, y]` de ancla por avión y por frame, los objetos de la transformada de anclaje al stand, la reconstrucción del `Map` de stands por clave (con un string por stand) en cada frame, el spread `{...ac}` por avión en tierra para la capa de servicio, la lista de pistas rearmada por frame y tres spreads de claves para podar pools: todo pasa a scratches y pools reutilizados, con variantes `…Into` en `lod.ts`, `parkedAnchor.ts`, `taxiSnap.ts`/`playback.ts`, `jetBridge.ts` y `labels.ts` cuya salida es idéntica a la original (tests de equivalencia incluidos). El bucle de separación de colas usa la variante sin tupla de `headingDirInto`.
- **La capa de servicio por frame** (`vehicles.ts`): el mapa de stands ocupados, los candidatos y el barrido de remolcadores se hacían con mapas, arrays y un `[...sets.values()].some()` nuevos por frame; ahora usan scratches con entradas de pool, un `Set` de hexes con set armado una vez por update, borrado durante la iteración y la clave de stand cacheada por identidad (`WeakMap`).
- **React: la lista ACARS se re-renderizaba entera con cada re-render ajeno.** Con la ficha abierta y 100 mensajes, 20 re-renders del padre (polls, reloj de 1 Hz, refrescos de la ficha) costaban ~426 ms de Profiler porque cada fila volvía a parsear su mensaje y a re-renderizar. Ahora el parser cachea por identidad del mensaje (`WeakMap` en `acarsParse.ts`) y las filas son `memo`: los mismos 20 re-renders cuestan ~12 ms. De yapa, `App` construía un `Intl.DateTimeFormat` nuevo en cada render (ahora uno por zona horaria, cacheado) y `applyHolds` armaba `Set`/`Map`/arrays nuevos por frame (ahora scratches, con la lista de paradas cacheada por escena y el pool de la escena reusado en vez de un `Map` nuevo).
- **El overlay de etiquetas** armaba un objeto job y el string de fuente por avión y por frame: jobs en pool por índice, colocadas reusadas con `placeLabelsInto` y las dos fuentes posibles construidas una vez.
- **Bundle partido por proveedor.** El JS era un solo chunk de 1.025,69 kB: cualquier despliegue obligaba a bajarlo entero otra vez. Con `manualChunks`, three (521,45 kB) y react (141,74 kB) salen con su propio hash y el navegador los cachea entre despliegues; el chunk de la app baja a 361,61 kB. El total no baja (1.056 kB contra 1.057 kB, es el mismo código) y se dice tal cual: la ganancia es caché entre versiones, no bytes.

Números del harness (mismo código de medición antes y después; Node en esta máquina, no el escritorio de Nico):

- Asignaciones contadas: 6.000 llamadas repetidas a `resolveLivery`/`modelParams` devolvían 6.000 objetos distintos de cada uno; después devuelven 100 (uno por avión distinto del escenario) y 1.
- React: 20 re-renders ajenos con la ficha ACARS abierta (100 mensajes): 426,3 ms de Profiler y 474,6 ms de reloj antes; 11,9 ms y 20,4 ms después, con cero mutaciones en el DOM de la lista en ambos casos (el costo era render puro).
- Loop puro de frame (100 aviones sintéticos: muestreo + lookups + separación + etiquetas): 0,41-0,57 ms/frame antes, 0,27-0,54 después (mediana ~0,37): mejora leve dentro del ruido de Node; el camino con retraso quedó igual (~0,05 ms/frame). La ganancia real del loop está en el volumen de asignaciones (presión de GC), que es lo que el conteo de arriba mide sin ambigüedad; el renderer completo no corre en Node (WebGL) y no se finge lo contrario.

Regresión: `web/src/perfLoop.test.ts` (9 tests) afirma por identidad y equivalencia que las caches y las variantes `…Into` devuelven lo mismo que las funciones originales reusando la salida; si alguien desarma una cache, el test lo marca sin depender de relojes. Suite completa: server 100/100, web 660/660 (651 de la Fase 34 + 9 nuevos). Build limpio y smoke test del build de producción: `/`, `/api/airports` y `/api/live/KIAD` responden 200. Lo no verificado, como siempre: los fps reales y la fluidez percibida en el escritorio de Nico se confirman tras su redeploy; acá no hay navegador ni forma de medirlos.

## Fase 36: nada de descargar gente en la pista (estacionado es en el stand)

La captura de Nico (KDCA, vista cenital, 2026-12-21): dos aviones de American detenidos sobre la taxilane que corre frente a la terminal, las cajas de los stands vacías, y un puente de embarque estirado desde la terminal, cruzando toda la plataforma, hasta el AAL1966 parado en la calle, como si estuviera en la puerta descargando gente. El AAL2754, detenido en la misma calle, no tenía puente (todavía no acumulaba los 10 s de «presencia» o su stand asignado no tenía rotonda).

**La causa raíz, con la evidencia de los datos reales de KDCA** (reproducida en `web/src/fase36.test.ts`): la taxilane K corre a **37,8 m** de los puntos de los stands de las puertas B/C (B20 a 37,8 m, B18 a 37,9, B22 a 38,1, B10/B11 a 38,2, C34 a 38,5), y tres piezas encadenadas hacían el resto:

1. **La asignación de stand era cercanía pelada.** `computeOccupancy` (server, Fase 2) asigna el stand a cualquier avión en tierra a menos de **40 m del punto del stand**, sin mirar velocidad, rumbo ni dónde está parado: el detenido en la lane «ocupaba» B20. En KDCA hay 12 stands con una centerline a menos de 40 m de su punto.
2. **El puente confiaba ciegamente en esa ocupación.** `updatePlateBridges` pedía solo `occupied && ground && speed < 2 kt`, y tras los 10 s de la FSM extendía el puente. Ninguna de las dos capas chequeaba la posición real contra el stand. Las esperas largas sobre esa lane son normales (puerta ocupada, cola de salidas, las retenciones de la separación de la Fase 19), así que el «dwell» se cumplía siempre: el problema no era la espera, era la clasificación.
3. **El puente no tenía tope de alcance.** La cabina iba a la puerta real del avión estuviera donde estuviera: para B20, ancla→puerta da **86,1 m** con el avión en la lane contra **25,5 m** con el avión en su marca (medido con las funciones reales). El anclaje de dibujo, en cambio, sí tenía su chequeo de alcance a la marca (por eso el avión se dibujaba bien, en la calle: el puente era el único que «viajaba»).

Quedó descartada con datos la otra sospechosa: la memoria de estacionados del server (`parkedMemory.ts`) exige ≤15 m a la **línea** de guía y 20 s de dwell; el avión de la lane está a 37,7 m de la línea de B20, así que ese camino no lo asignaba.

**El arreglo: un solo criterio de «en el stand»** (`web/src/standMatch.ts`, puro y testeado), aplicado en el anclaje, el matching con retraso, los puentes, los sets de servicio y el armado del pushback, más el veto equivalente en la ocupación del server:

- **Captura:** el punto reportado cae a ≤ **25 m** de una pose del stand (la marca de parada de la caja del puesto o el punto del stand). El estacionado real reporta a pocos metros de la marca.
- **Rumbo:** si se conocen el rumbo del avión y el de la pose, difieren a lo sumo **60°**. En la lane el avión va a lo largo de la calle y el stand mira a la terminal: en KDCA difieren ~95°.
- **Veto de pavimento:** si el punto cae sobre una calle de rodaje (≤ **12 m** de su centerline) o sobre una pista (≤ semiancho + 6 m), solo vale la excepción ajustada: captura ≤ **12 m** y rumbo alineado a ≤ **45°**, con rumbo conocido sí o sí. Es el caso de los stands cuyo punto cae sobre la taxilane (decenas en SKBO, donde la centerline pasa por la marca): el estacionado de verdad está casi sobre la marca y alineado; el que espera sobre la lane, no.
- **Alcance del puente** (`jetBridge.ts`): la puerta real tiene que estar a ≤ **15 m** (`BRIDGE_DOOR_REACH_M`) de la puerta esperada con el avión bien estacionado en alguna pose del stand; si no, el puente no conecta, salga como salga la ocupación. Es la guarda dura, independiente de todo lo demás.
- **Server** (`stands.ts` + `airportData.ts`): `computeOccupancy` recibe las centerlines de calles y pistas y aplica el veto de pavimento con la excepción ajustada (posición sola; el rumbo lo re-chequea el cliente). Sin geometría, la ocupación es la de siempre.

El comportamiento genuino no cambia: el avión bien en su marca pasa todos los criterios con la puerta a ~0 m de desviación, y recibe puente y servicios idénticos (la regresión lo afirma sobre la geometría real de B20, FSM incluida: extiende a los 10 s de siempre y llega a extensión 1). El pushback de la Fase 19 sigue saliendo del stand como antes (y el armado en `standContextNear` suma los mismos guardas de rumbo y pavimento: un detenido en la lane ya no se arma, así que al salir rodando no recibe un pushback sintetizado hacia atrás). La sanidad corre sobre la geometría real de los cuatro aeropuertos: para cada stand, el avión en su marca pasa el veredicto y el detenido sobre la centerline cercana, cuando ese punto queda a más de 25 m de las poses, no pasa.

Tests: server 98 → **104 pasados** (+6 del veto en `stands.test.ts`; 2 skipped de siempre), web 660 → **682** (+10 de `standMatch.test.ts`, +4 de alcance en `jetBridge.test.ts`, +8 de `fase36.test.ts` con la captura reproducida y la sanidad en KIAD/KDCA/SKBO/SUMU). Build limpio; smoke test del build de producción: `/`, `/api/airports` y `/api/live/KDCA` responden 200. Lo no verificado, como siempre: la confirmación visual en el navegador de Nico tras el redeploy (acá no hay navegador); la densidad real de esperas sobre la lane K en hora pico es la que va a mostrar el arreglo en vivo.

## Fase 37: selector de idioma (Español / English)

Toda la interfaz ahora puede verse en inglés: en la página de inicio del panel hay un selector **Idioma** con Español / English, persistido en localStorage (`aeropuertitos-idioma`, el patrón de claves `aeropuertitos-*` de siempre). El default es Español y los textos en español son byte-idénticos a los de antes: quien no toca el selector no nota ningún cambio. Cambiar el idioma re-renderiza en el acto, sin recargar, y `<html lang>` sigue al idioma elegido.

**Cómo está hecho** (`web/src/i18n.ts`, módulo propio, sin dependencias): un diccionario es/en de **113 claves** (strings o funciones de parámetros para plurales e interpolados) más un estado con suscripción que React consume vía `useSyncExternalStore` (`web/src/useLang.ts`). Cubierto: el panel completo (inicio, búsqueda, colección, créditos, detalle del aeropuerto con METAR/ATIS y fuentes), la ficha del avión, la sección ACARS entera (estados, línea de uso, metadatos de cada mensaje), el overlay de rendimiento de `?perf=1` (incluidos los nombres de escalón de calidad), el aviso de fallo de WebGL, el botón de salida del modo TV y los aria-labels de zoom. Los nombres propios no se traducen (aeropuertos, aerolíneas, callsigns) y los nombres de los idiomas en el selector se muestran en su propio idioma, como en cualquier selector.

**ACARS en dos idiomas** (`web/src/acarsParse.ts`): el diccionario de etiquetas ARINC (69 entradas) y los nombres de tipo tienen su tabla inglesa al lado de la española (`ACARS_LABELS_EN`, `KIND_LABEL_EN`, mismos kinds), y todos los nombres de campos, títulos y resúmenes del parser salen por idioma. Los nombres de campos de `details` ya venían en inglés de Airframes: en español se traducen los conocidos y en inglés pasan tal cual. Las fechas, horas y números se formatean con Intl en el locale activo (`es-ES` / `en-GB`, reloj de 24 h en ambos); la caché de formateadores de la Fase 35 ahora clavea por idioma + zona horaria.

**La caché de parseo no mezcla idiomas** (regresión cuidada de la Fase 35): la caché por identidad del mensaje ahora es un WeakMap **por idioma**. El mismo objeto mensaje parseado en español y en inglés devuelve dos resultados distintos, cada uno estable en su idioma; cambiar el selector jamás sirve un parseo en el idioma anterior (hay test que lo afirma por identidad y por contenido).

**El server ya no habla un idioma**: los estados ACARS ya viajaban como códigos (`sin-configurar`, `presupuesto`, `limitado`…) y la frase se resuelve en el cliente; en esta fase el resto de la prosa en español que salía por la API pasó a códigos estables en kebab-case: el `detail` de la respuesta ACARS (`presupuesto-diario`, `sin-identificador`, `error-airframes`; el mensaje crudo de un error ya no sale por la API) y los `error` de `server/src/index.ts` (`aeropuerto-no-configurado`, `sin-ruta`, `grafo-no-generado`, etc.). Ningún consumidor dependía de esa prosa (la UI nunca mostró `detail`; los códigos HTTP no cambian).

**Chequeos**: un test de completitud falla si una clave del diccionario falta en cualquiera de los dos idiomas (o si una etiqueta ACARS no tiene su par inglés con el mismo kind), y un chequeo escanea `App.tsx`, `ui/Panel.tsx` y `acars.ts` buscando caracteres propios del español fuera de comentarios: todo texto visible sale del diccionario. Alcance honesto del chequeo: esos tres archivos (los textos del parser son tablas bilingües a propósito en `acarsParse.ts`); la única excepción listada es el nombre «Español» del selector. La traducción es inglés de aviación, no literal: «Con retraso» es *Delayed*, «Puesto» es *Stand*, «en rodaje» es *taxiing*, la manga es *jet bridge* donde aplica.

Tests: server 106 → **107 pasados** (+1: el `detail` ACARS es código, nunca prosa), web 682 → **695** (+13 de `i18n.test.ts`: completitud, persistencia, cambio en caliente, caché de parseo por idioma y el chequeo de strings). Build limpio; smoke test del build de producción: `/`, `/api/airports` y `/api/live/KIAD` responden 200, y `/api/acars/KIAD` sin parámetros responde 400 con el código `sin-identificador`. Lo no verificado, como siempre: la confirmación visual en el navegador de Nico tras el redeploy (acá no hay navegador), y la lectura fina de cada texto en inglés en pantalla.

## Fase 38: pack de clima AWC (TAF, SIGMET, PIREP, vientos en altura)

Todo el clima nuevo sale de la misma API pública y sin clave que ya alimenta el METAR: la **Data API de NOAA Aviation Weather Center** (`aviationweather.gov/api/data`, límite 100 pedidos/minuto; AWC pide un User-Agent propio, y el server usa `Aeropuertitos/0.1 (uso interno)` en todo). Como siempre, **el cliente nunca llama a AWC**: todo pasa por los pollers del server con caché en memoria, y un producto que falla degrada solo (su estado queda viejo o vacío; el resto de la app no se entera). El cliente lee todo junto en un endpoint nuevo, con la misma forma de `/api/live`:

- **`GET /api/weather/:icao`** → `{ now, airport, taf, sigmets, pireps, winds, feeds }`, con `feeds` por producto (`taf`, `sigmet`, `pirep`, `winds`) en el mismo formato de siempre (edad y ok). Aeropuerto desconocido: 404 con el código `aeropuerto-no-configurado`.

**Cadencias** (cada una en o por debajo de lo que AWC sugiere): TAF cada **10 min** por aeropuerto (AWC republica el TAF en ese ritmo), SIGMET con **un solo poll compartido** cada **5 min** para los tres productos (airsigmet + isigmet + gairmet, con aislamiento de fallos por producto: si uno cae, los otros dos siguen), PIREP cada **5 min** por aeropuerto, vientos cada **1 h** por aeropuerto. El cliente relee el endpoint cada 60 s.

**TAF** (`server/src/lib/weather.ts`): se guarda el crudo y la decodificación que ya trae AWC (`fcsts[]`: viento, visibilidad, tiempo presente, nubes por periodo, con cambios FM/TEMPO/BECMG/PROB). En el panel, junto al METAR: resumen decodificado por periodo (vigencia UTC, viento, visibilidad, fenómenos traducidos token a token por el diccionario y capas de nubes) y el TAF crudo detrás de un desplegable. Sin TAF emitido, estado vacío honesto. Detalle verificado en vivo: AWC normaliza la visibilidad del TAF a millas estatutarias incluso para SKBO/SUMU (llega "6+"), así que la UI la muestra en SM como viene.

**SIGMET en el mapa**: los tres productos se normalizan a una sola forma (polígono, familia de peligro, banda de altitud, vigencia) y el server los filtra por escena: caja del aeropuerto (radio ADS-B × 1.6 de margen) contra vértices del polígono o polígono que contiene la caja. En la escena WebGL se dibujan como polígonos translúcidos con borde, coloreados por familia (convectivo rojo, turbulencia naranja, engelamiento celeste, IFR/montaña oscurecida violeta, otro gris), a ras del suelo y sin tocar el loop de render: la capa (`web/src/gl/wxLayer.ts`) solo reconstruye cuando cambia la identidad de los datos. Tocar un polígono abre una tarjeta con peligro, familia, fuente, banda de altitud y vigencia. **Cobertura honesta**: SIGMET e internacionales, mundial; **G-AIRMET solo EEUU continental** (así lo dice también la nota en el panel).

**PIREP**: AWC no acepta caja para este producto (la consulta por `bbox` cuelga en su gateway, verificado), así que se pide por aeropuerto (`id` + `distance=100` millas) y se filtran por edad: solo las últimas **2 horas**. Se dibujan como marcas chicas (disco + anillo) coloreadas por severidad reportada (severo rojo, moderado naranja, leve/ninguno gris); al tocarlas, la tarjeta muestra tipo de avión, altitud, turbulencia, engelamiento, temperatura, viento y hora. La cobertura real es **sobre todo EEUU**: en SKBO y SUMU lo normal es cero reportes (y AWC responde 204 Sin Contenido, que el server trata como éxito con cero resultados, no como error).

**Vientos en altura (windtemp)**: el producto FD de la NWS **fue discontinuado** con el retiro del modelo NAM (aviso SCN26-47; la API responde 400 con ese texto, verificado en vivo el 2026-12-21). El server lo intenta una vez por hora solo para aeropuertos de EEUU y la UI muestra el estado honesto («producto discontinuado») en vez de una tabla inventada; para SKBO/SUMU ni siquiera gasta el pedido (sin estación posible: «sin estación»). El parser del formato FD clásico quedó implementado y testeado (`parseFdWinds`, con la codificación de más de 100 kt y el 9900 de calma): si AWC publica un sucesor en el mismo endpoint, la tabla aparece sola.

**Idioma**: todo el pack pasa por el diccionario de la Fase 37 (nombres de peligros, fenómenos del TAF, capas de nubes, etiquetas de la tarjeta, estados vacíos, toggles de capa y la línea de créditos), con el test de completitud es/en verde. Los toggles de capa (SIGMET y PIREP) se persisten en localStorage (`aeropuertitos-capa-sigmet`, `aeropuertitos-capa-pirep`) y arrancan visibles.

**Verificación en vivo** (2026-12-21 ~18:40 UTC, build de producción local, ~15 pedidos AWC de desarrollo en total): `/`, `/api/airports`, `/api/live/KIAD` y `/api/weather/:icao` en 200 (404 con código para un ICAO desconocido). KIAD: TAF real de 5 periodos, 2 G-AIRMET (TURB-LO y FZLVL), 3 PIREP, vientos «no-disponible». KDCA: TAF de 4 periodos, 1 G-AIRMET, 5 PIREP. SKBO: TAF real de 3 periodos, 0 SIGMET en su caja, 0 PIREP, vientos «sin-datos». SUMU: TAF real de 3 periodos, 2 SIGMET internacionales en su caja (TURB y TS), 0 PIREP, vientos «sin-datos». Los cuatro feeds en ok en los cuatro aeropuertos.

Tests: server 107 → **130 pasados** (+23 de `weather.test.ts`: decodificación TAF, familias de peligro, filtro de polígonos a la caja, snapshot G-AIRMET vigente, filtro de edad de PIREP, 204 de AWC, parser FD, aislamiento de fallos del poller compartido y los estados de vientos), web 695 → **710** (+15 de `wx.test.ts`: colores por familia, fusión sin duplicados de la escena regional, severidad, códigos de tiempo presente, formatos, preferencias de capa y proyección al marco común). Build limpio. Lo no verificado, como siempre: la confirmación visual en el navegador de Nico tras el redeploy (acá no hay navegador), incluidos los polígonos sobre el mapa y la tarjeta de lectura.

## Fase 39: el mundo mide lo que mide la escena (nada de cargar un área gigante al pedo)

Captura de Nico alejando la vista al máximo: el campo quedaba como una mancha en el centro de un mar blanco de ruido que llenaba la pantalla y seguía más allá. Diagnóstico con números, medido sobre el código y la geometría real:

- **Los dos planos de fondo medían 140 × 140 km fijos** (19.600 km² cada uno) para cualquier escena: el pasto plano (`underMesh` en `renderer.ts`) y el anillo de nubes (`CloudRing` en `fieldMarks.ts`), cuyo shader calcula ruido fbm por píxel (3 fbm = 9 ruidos de valor, animado por tiempo). La mancha limpia del centro era el hueco sin nubes sobre la extensión del campo; todo el resto de la pantalla pagaba ese sombreado en cada frame.
- **El piso de zoom era global: 0,012 px/m** (`ZOOM_MIN_SCALE` en `gestures.ts`, aplicado por `clampScale` en rueda, pinza, doble tap, botones y el encuadre inicial). En 1920×1080 encuadra **160 km de ancho**, y la huella de suelo llega a 127 km de alto con la órbita de tinta (hasta 300 km con el factor rasante 0,30). El disco ADS-B entero mide 92,6 km de diámetro: el piso dejaba mirar más que todo el espacio aéreo junto. La extensión con detalle, en cambio, mide KIAD 5,2 × 7,7 km, KDCA 3,7 × 2,8 km, SKBO 5,4 × 7,0 km, SUMU 3,1 × 3,2 km y la unión Regional 42,0 × 15,1 km.
- **Los tiles no eran el problema** (se midió para descartarlo): ya nacían acotados al rango de la extensión de cada placa (`tileRangeForRect(groundExtent(...))` en `buildGround`): máximo 140 tiles gruesos en KIAD, 42 en KDCA, 130 en SKBO, 36 en SUMU (residencia con tope por calidad 40/20/8; al zoom mínimo están inactivos por la histéresis, 0 dibujados). La textura base también cubre solo la extensión. Lo que no existía era un test que afirmara ese límite, ni una guarda en el punto de generación.

El arreglo (todo en `gl/groundTexture.ts`, puro y testeado): el **marco de la escena** es la unión de las extensiones con detalle + **1,5 km** de margen (`sceneFrame`), y de ahí salen dos cosas.

- **Piso de zoom por escena** (`frameMinScale`): la escala a la que el marco entra justo en la pantalla con la órbita vigente (la misma cuenta del encuadre inicial, con la caja girada por el acimut). App lo calcula en cada gesto desde `mapExtentsRef` y lo pasa a `clampScale`/`zoomAtPointOrbit` (rueda, pinza, doble tap, botones ± y el clamp del encuadre inicial). El piso global de 0,012 queda como respaldo sin escena. Resultado a 1920×1080: el ancho visible máximo pasa de 160 km a **16,7 km (KIAD), 10,4 (KDCA), 16,1 (SKBO), 10,5 (SUMU) y 48,2 (Regional)**. El zoom hacia adentro y todo lo que se ve dentro de la extensión quedan intactos (regla de la Fase 35).
- **Planos de fondo a la medida de la escena** (`backdropRect`): el marco expandido 0,8 × su lado mayor por lado. El pasto y las nubes ahora son planos unitarios escalados a ese rect al armar la escena (`layoutBackdrop` en el renderer, `CloudRing.set`), centrados en la escena: **704 km² (KIAD), 289 (KDCA), 640 (SKBO), 259 (SUMU) y 10.521 (Regional)** contra 19.600 km² × 2 de antes. Con ese tamaño la huella al piso de zoom, centrada en el marco, queda contenida en el fondo para las pantallas apaisadas habituales (afirmado en tests con la huella real de `groundFootprintRect` para 1366×768 a 2560×1440, en tinta y en cenital): el borde de nubes se sigue leyendo como un marco suave alrededor del campo, no como un corte. En pantallas extremas (vertical de celular, ultrapanorámica) la huella puede pasar el fondo en las esquinas lejanas, y ahí manda el color plano de fondo de la escena, que es justo el comportamiento buscado fuera del detalle: **fuera de la extensión no hay textura ni ruido, solo el color plano**. El pan sigue libre (nunca estuvo acotado): paneando un marco entero fuera del campo se ve ese mismo fondo plano.
- **Guarda dura de tiles**: `generateTile` rechaza (y marca fallida) cualquier clave fuera del rango de alguna placa, gruesa o fina, venga de donde venga la cola. Y `allocateTiles` quedó bajo test con la huella gigante de antes (160 × 300 km): no emite ni un tile fuera de los rangos, y en la Regional no emite ninguno del corredor entre campos.

Tests: server **130** (sin cambios, la fase es solo web), web 710 → **724** (+6 de marco/piso/fondo en `groundTexture.test.ts` con la geometría real de los cuatro aeropuertos y la Regional, +4 de `clampScale`/`zoomAtPoint` con piso en `gestures.test.ts`, +1 de `zoomAtPointOrbit` con piso en `cameraOrbit.test.ts`, +3 del clamp en `groundTiles.test.ts`). Build limpio; smoke del build de producción: `/`, `/api/airports` y `/api/live/KIAD` en 200. Lo no verificado, como siempre: la confirmación visual en el navegador de Nico tras el redeploy (acá no hay navegador): que al alejar al máximo el campo se vea entero con su marco de nubes, sin el mar de ruido.

## Fase 40: el avión en el pasto era un fix mentiroso (puerta de cordura en la ingestión)

Captura de Nico: AUA41 dibujado en el medio de la isla de pasto de un loop de calles, con el fuselaje cruzado respecto de la calle que lo rodea. Investigación con datos antes de tocar nada, reproduciendo sobre la geometría y el grafo reales de KIAD (ruta D→J por el grafo de rodaje, fixes perfectos cada 5 s a 12,6 kt, muestreo por el mismo camino que usa la app):

- **Descartado el grafo (candidato 1)**: ningún segmento de calle/pista cruza el interior de una isla de pasto en la geometría de KIAD (chequeo exhaustivo segmento × polígono), y el ruteo de esquinas con retraso mantiene la posición a ≤ 5,0 m de la ruta en toda la D→J.
- **Descartado el modelo de movimiento en los giros (candidato 2)**: en un loop sostenido de 180° (R=35 m, 12,6 kt, fixes perfectos) el tiempo real se mantiene a ≤ 12,8 m de la trayectoria todo el giro, y en un empalme puro de 90° a ≤ 9,7 m. El tope de giro en tierra de 2,5°/s no es el problema: cada fix re-ancla posición y rumbo, así que el error de predicción no se acumula entre intervalos. Se probó un tope dependiente de la velocidad (radio mínimo de giro) y no mejoró ninguna medición (9,7→9,6 m en el empalme; idéntico en el loop): no se adoptó.
- **Descartado el recorte de esquinas con retraso (candidato 3)**: la Hermite constreñida de la Fase 19 funciona; con fixes limpios el modo con retraso es el más preciso de los dos (≤ 5,0 m en la ruta real).
- **Descartado el ancla de detenido (candidato 4)**: exige velocidad reportada ~0 y re-ancla solo ante desplazamiento persistente y consistente; un spike solitario no la mueve (y el avión de la captura estaba rodando).
- **Descartada la separación de colas (candidato 6)**: `traffic.ts` desplaza al seguidor exactamente sobre su propio rumbo (`a.x -= dax*deficit`); no existe camino de código que lo empuje de costado.
- **CONFIRMADO el fix malo solitario (candidato 5)**: un único fix de posición disparado de 70 m perpendicular a la marcha (spike típico de MLAT/ADS-B, con el velocímetro reportando rodaje normal) se adoptaba tal cual en los dos modos. `motionOnFix` solo descarta sin corrección pasados los 1.200 m; por debajo, la simulación salta al fix malo y la corrección (tau 1,25 s) lleva lo renderizado hasta él en ~2-3 s. Y en el buffer con retraso el spike quedaba guardado: la Hermite entre el fix bueno y el malo no solo lo visita, lo sobrepasa. Medido en la ruta real D→J: el spike saca el avión **68,6 m** de su calle en tiempo real y **95,7 m** con retraso, con error de rumbo de hasta **177°** en el modo con retraso. Es, número por número, la captura.

El arreglo es una **puerta de cordura en el único punto de ingestión** (`web/src/fixGate.ts`): en App.tsx cada fix pasa por `gateFix` ANTES de alimentar a `motionOnFix` y al buffer de playback, así los dos modos quedan protegidos con un solo criterio. Solo actúa en tierra (en el aire manda el modelo, como siempre) y juzga cada fix contra el último aceptado:

- Desplazamientos ≤ **45 m** siempre entran (banda de ruido GPS).
- Un desplazamiento mayor entra si lo explica la velocidad reportada (la mayor entre el fix anterior y el nuevo) durante el intervalo, con margen (a 12,6 kt: ~50 m en 5 s; en carrera de despegue a 140 kt: ~486 m, no se frena nada legítimo).
- Si no lo explica, el fix queda **retenido como sospechoso** y no llega a ningún consumidor. El siguiente fix decide: si cae a ≤ 35 m del sospechoso, el salto era real (readquisición tras una oclusión) y entra; si vuelve a la trayectoria plausible, el sospechoso era un spike y se descarta solo. Es el patrón de persistencia del re-anclaje de detenido de la Fase 13. Sin aceptados por más de 30 s entra lo que venga, y sin velocidad reportada en alguno de los dos fixes no hay con qué contradecir (entra; limitación documentada en el código). La puerta mata spikes solitarios con velocímetro sano, no fantasmas persistentes: eso sigue siendo trabajo de `dedupe.ts`.

Resultados de la regresión (`web/src/fase40.test.ts`, harness de la investigación convertido en tests, y `web/src/fixGate.test.ts`): en la ruta D→J el spike sin puerta da 68,6 m (tiempo real) y 95,7 m (retraso); con puerta, el tiempo real queda idéntico al vuelo limpio y el retraso baja a ≤ 10 m con rumbo ≤ 75°. En el loop sostenido, el spike en plena curva sin puerta se adopta entero (73,2 m); con puerta la excursión queda en ≤ 45 m, que es el costo honesto de predecir a ciegas un intervalo justo cuando arranca un giro cerrado (el spike se retiene y el modelo predice 10 s desde el fix anterior): dura ~5 s y es la mitad del defecto original. Los fixes limpios pasan todos (ningún fix legítimo de la ruta fue retenido). `motion.ts` quedó **byte-idéntico** a la Fase 39: los RMS de la Fase 13 se re-midieron y dan lo mismo (despegue **9,84 m**, giro **14,25 m**, recto **0,000 m**), y la lógica de estacionados de la Fase 36 no se tocó.

Tests: server **130** (sin cambios, la fase es solo web), web 724 → **740** (+10 de `fixGate.test.ts`, +6 de `fase40.test.ts`). Build limpio; smoke del build de producción: `/`, `/api/airports` y `/api/live/KIAD` en 200. Lo no verificado, como siempre: la confirmación visual en el navegador de Nico tras el redeploy (acá no hay navegador): que un spike real del feed ya no se vea como un avión en el pasto.

## Fase 41: rutas de vuelo en la ficha (origen → destino, bases comunitarias)

La ficha del avión muestra ahora la ruta del vuelo (origen → destino con ICAO, nombre y ciudad de cada aeropuerto) cuando el server la pudo resolver. Las fuentes son las bases comunitarias de rutas ADS-B, gratuitas y sin clave: **adsb.lol** (POST `/api/0/routeset`, por lote y con chequeo de plausibilidad por posición) y **adsbdb** (GET `/v0/callsign/<cs>`, de a uno). Las dos son best-effort: que estén caídas, lentas o sin un callsign es un estado normal, nunca un error de la app, y un vuelo sin ruta simplemente no muestra la línea (sin marcador vacío ni aviso).

Formas verificadas en vivo el 2026-12-21, y lo que el chequeo encontró:

- **routeset**: POST `{"planes":[{"callsign","lat","lng"}]}` → 201 con un array de rutas en la forma del standing-data (`_airports: [{icao, iata, name, location, lat, lon}]`, `airport_codes: "KFLL-KLAX"`, `plausible`), o 201 con el cuerpo **vacío** cuando ninguna ruta del lote es plausible. Ese día el upstream de rutas de adsb.lol estaba degradado: el GET `/api/0/route/<cs>/<lat>/<lon>` respondía 503 «no healthy upstream» y el routeset volvió vacío en todos los lotes de prueba (IAD y LAX, con posiciones reales), así que **adsbdb es hoy la fuente que sostiene el feature** y el routeset queda como primer intento que se enciende solo cuando el upstream sana (el normalizador cubre su forma completa, con fixtures de la forma real).
- **adsbdb**: 200 `{"response":{"flightroute":{origin:{icao_code, iata_code, name, municipality, latitude, longitude}, destination:{...}}}}`; callsign desconocido: 404 `{"response":"unknown callsign"}` (negativo limpio). En vivo resolvió 6/6 callsigns de aerolínea muestreados sobre IAD y también los de Bogotá (AVA9462 y ARE4089, ambos con origen SKBO).
- **La ambigüedad es real y manda en el diseño**: el mismo día, UAL460 daba SNA→SFO en adsbdb y FLL→LAX en el standing-data de adsb.lol, mientras el avión real con ese callsign estaba sobre West Virginia. Un mismo número de vuelo cubre pares de ciudades distintos, así que **toda ruta servida pasa un chequeo de plausibilidad propio** contra la posición actual del avión (`routePlausible` en `server/src/lib/routes.ts`): cerca de un extremo (≤ 90 km, vale para el que sale, el que llega y el que está en tierra en el aeropuerto) o dentro de una franja de 220 km alrededor del círculo máximo entre ambos, sin pasarse de los extremos. Sin coordenadas en la ruta (respaldo por códigos pelados) no hay chequeo posible y se acepta.

Diseño (la disciplina de la Fase 33, `server/src/lib/routes.ts`): el cliente nunca llama a estas APIs. `/api/live` gatilla perezoso una **ronda de resolución por escena** (en segundo plano, sin frenar la respuesta) y devuelve el mapa `routes` con solo las rutas ya resueltas y plausibles para la posición de cada avión. Store persistente (memoria + JSON en `DATA_DIR/routes.json`, mismo patrón que ACARS): **resuelta vale 24 h** (una ruta por callsign cambia como mucho una vez al día), **negativo 4 h** (un carguero o un GA que nunca resuelve no cuesta un pedido por ciclo), poda a los 7 días y tope de 3.000 entradas. Rondas: como mucho **una por escena cada 30 s** y solo por callsigns no cacheados; el lote va entero por routeset y el respaldo adsbdb tiene tope de **10 consultas por ronda** (el resto espera a la siguiente). Un error de transporte **no** se cachea como negativo: la próxima ronda reintenta. La línea de la ficha (`web/src/route.ts`, puro) formatea `ICAO Nombre (Ciudad)` por extremo, agregando la ciudad entre paréntesis solo si el nombre no la contiene, y la nota de fuente sale del diccionario en los dos idiomas (con su línea en Créditos).

**La línea de círculo máximo quedó afuera, a propósito**: desde la Fase 39 el mundo se recorta al marco de la escena (extensión + margen) y el destino de casi cualquier ruta cae muy afuera de ese marco; la línea saldría del mundo en el primer tramo y pelearía con ese recorte. La ficha es el lugar de la ruta; si algún día se quiere la línea, va con un indicador de dirección en el borde, no con la línea entera.

Cobertura honesta: el tráfico regular de EE. UU. y Europa resuelve bien; el doméstico latinoamericano resuelve cuando la base lo tiene (Bogotá resolvió en vivo, arriba); carga, aviación general y militares suelen no resolver nunca, y eso se ve como ausencia de línea, no como error. Los conteos de resolución por aeropuerto del smoke en vivo van en el reporte de la fase.

Tests: server 130 → **147** (+17 en `server/test/routes.test.ts`: normalización de las dos formas reales, plausibilidad con el caso UAL460 medido, lote y orden de respaldo, negativo de 4 h, TTL de 24 h, throttle de ronda, tope de respaldo, fallo de transporte sin cachear, plausibilidad al servir y persistencia), web 740 → **744** (+4 en `web/src/route.test.ts`: formato de la línea, búsqueda por callsign normalizado, ausencia sin ruta y claves en los dos idiomas). La suite completa y el smoke del build de producción (con tasas de resolución reales por aeropuerto) van en el reporte de la fase.

## Fase 42: estado NAS de la FAA (paradas en tierra, GDP, cierres y demoras, solo EEUU)

El panel muestra ahora, para KIAD y KDCA, los eventos NAS activos que la FAA publica para ese aeropuerto: **detenciones en tierra** (ground stops), **programas de demora en tierra** (GDP), **cierres de aeropuerto** y **demoras generales de arribos y partidas**, cada uno con su tipo, su motivo y sus tiempos tal como los publica el ATCSCC. La fuente es el documento público de NAS Status (`https://nasstatus.faa.gov/api/airport-status-information`), gratuito y sin clave: un solo XML nacional (~2 KB) con todos los eventos vigentes. Es un sistema de la FAA y por tanto **solo EEUU**: para SKBO y SUMU la sección muestra la nota de alcance («El estado NAS lo publica la FAA solo para aeropuertos de EE. UU.»), que es el patrón de estados honestos de la Fase 38, no un error.

Verificado en vivo el 2026-12-21: el endpoint responde 200 `application/xml` con raíz `AIRPORT_STATUS_INFORMATION` y la forma del DTD clásico de fly.faa.gov que el propio documento referencia: `Delay_type` con `Name` y una lista por tipo (`Ground_Stop_List`, `Ground_Delay_List`, `Airport_Closure_List`, `Arrival_Departure_Delay_List`). Detalles de la forma que el parser (`server/src/lib/nas.ts`) respeta tal cual: el motivo de un cierre es el texto NOTAM crudo; la hora de fin de un ground stop viene en la zona local del aeropuerto («10:45 pm EST»); el GDP trae `Avg` y `Max` en texto («45 minutes», «1 hour and 30 minutes») y se muestran **como se publicaron, sin convertir ni inventar precisión**; la tendencia de una demora («Increasing») es dato de la fuente y tampoco se traduce. El documento trae además listas CTOP y de flujo de espacio aéreo que este panel no muestra: el parser las ignora a propósito. Ese día el documento traía una demora de partidas en PHX y cierres en LAX/HNL/SAN/LAS, y **nada para IAD ni DCA**: el estado calmo («Sin programas ni demoras activas.») es el resultado verificado contra el documento crudo, no una suposición.

Diseño: como los SIGMET, **un solo poller global** (`NasPoller`, cada 5 min, el ritmo al que la propia página de la FAA se refresca) con caché en memoria; el documento es nacional y cada aeropuerto filtra sus eventos por su código IATA al servir (el feed usa códigos de 3 letras). Viaja dentro de `/api/weather/:icao` como campo `nas` (`applicable`, `updateTime`, `events`) más su estado en `feeds.nas`, así que el cliente lo relee con el mismo poll de 60 s del clima y no hay trabajo por frame. El parser es un extractor chico y tolerante, en la línea de los parsers a mano del proyecto: un evento malformado no tumba a los demás, un evento sin código de aeropuerto se salta, y un 200 sin el documento esperado (un portal HTML, por ejemplo) cuenta como **fallo del feed** y conserva el último dato bueno, jamás se sirve como «sin eventos». Un fallo del feed deja su estado en la fila de fuentes del panel y no toca al resto de la app. En la UI, el bloque va en la página de detalle tras los vientos en altura; las etiquetas de tipo y los conectores («hasta», «promedio», «reapertura») salen del diccionario en los dos idiomas, y el motivo y los tiempos quedan en el texto de la FAA.

Tests: server 147 → **156** (+9 en `server/test/nas.test.ts`: extracción de los cuatro tipos con sus campos publicados, filtro por aeropuerto, documento sin eventos, XML malformado tolerado con rescate parcial, listas CTOP ignoradas, puerta de alcance `nasApplies` y aislamiento de fallos del poller con fetch mockeado, incluido el 200-HTML que no debe pasar por calma), web 744 → **751** (+7 en `web/src/nas.test.ts`: etiquetas de los cinco tipos en es/en, título, estado calmo y nota de alcance en ambos idiomas, y la línea de detalle por tipo compuesta con el diccionario activo). Build limpio; el smoke en vivo del build de producción va en el reporte de la fase.

## Fase 43: radar meteorológico NEXRAD (IEM), una imagen por escena, solo EEUU

- **Fuente:** el mosaico nacional de reflectividad base N0Q de la Iowa Environmental Mesonet (IEM, Iowa State University), servido por su WMS público, gratis y sin clave: `GET https://mesonet.agron.iastate.edu/cgi-bin/wms/nexrad/n0q.cgi`, capa `nexrad-n0q`. Atribución a IEM / NOAA NEXRAD en la página de Créditos. El mosaico se actualiza ~cada 5 min.
- **Por qué una imagen y no tiles:** la escena es un mundo three.js en metros locales, no un mapa web-mercator, y desde la Fase 39 el mundo se recorta al marco de la escena (extensión con detalle + 1,5 km). El radar es **una imagen georreferenciada por escena** que cubre la caja lat/lon de ese marco, tendida como textura transparente sobre un plano a ras del suelo (1,2 m, bajo los polígonos de clima y los aviones). Nada de reconstruir el mapa alrededor de tiles mercator.
- **CRS y alineación:** se pide WMS 1.1.1 con `SRS=EPSG:4326` (uno de los CRS que el servicio publica: 900913, 4326, 102100, 3857) porque la imagen mapea lineal en lon/lat. El proxy devuelve la caja pedida en el header `X-Radar-Bbox` y la hora de la imagen en `X-Radar-Time`; el cliente coloca el plano proyectando las esquinas de ESA caja con la proyección de la escena (`radarRect` en `web/src/radar.ts`), así la alineación no depende de que el marco del server y el del cliente sean idénticos. Test de alineación: las esquinas de la caja proyectadas son las esquinas del rectángulo, a menos de 0,5 m.
- **Proxy y caché:** `GET /api/radar/:icao` (y `/api/radar/REGIONAL` para la escena regional, cuya caja es la unión de los marcos de IAD y DCA en el marco común). El server pide la imagen a IEM con el lado largo capeado a 1024 px, la cachea 5 min en memoria por escena y el cliente nunca le pega a IEM directo. Un refresco fallido sirve la última imagen buena con SU hora; sin imagen previa responde 503 `radar-no-disponible`. Un 200 de IEM que no sea imagen (el WMS puede responder XML de excepción) no se sirve como imagen.
- **Alcance honesto:** NEXRAD cubre EEUU continental. Para SKBO/SUMU el endpoint responde 404 `radar-no-disponible` sin gastar pedidos, y el panel muestra la nota de alcance en el idioma activo en vez del toggle útil.
- **Cliente:** capa `gl/radarLayer.ts` con el patrón de la Fase 38 (el `set()` es un no-op si la identidad no cambió: cero trabajo por frame, la textura se rehace solo cuando llega una imagen nueva). Toggle persistido `aeropuertitos-capa-radar`, **apagado por defecto** (es un overlay que cambia el aspecto del mapa), opacidad fija 0,55 (sin control en la UI, documentado acá). Con la capa encendida el cliente relee el endpoint cada 5 min y la hora de la imagen se lee junto al toggle («Radar 21:40 UTC»).
- **Verificación en el entorno de build (honesto):** la lógica quedó cubierta por tests herméticos y el build de producción responde el endpoint, pero desde la red de este entorno **IEM no respondió durante el desarrollo**: todas las conexiones a mesonet.agron.iastate.edu (curl, node fetch, WMS y tiles) murieron a los ~20 s sin un solo byte, mientras aviationweather.gov respondía 200 desde la misma máquina. La forma del servicio (endpoint, capa y CRS) se tomó de la documentación pública de IEM. La imagen real end-to-end queda para verificar tras el despliegue en la Pi, cuya red es otra.
- Tests: server 156 → **169** (167 pasados + 2 skipped; +13 en `server/test/radar.test.ts`: extensión/marco/caja con ida y vuelta por la proyección, URL WMS con el BBOX en orden lon,lat, tamaño capeado, alcance, marcos reales de IAD/DCA/Regional desde la geometría, y la caché con TTL, última buena y no-martilleo, todo con fetch inyectado), web 751 → **759** (+8 en `web/src/radar.test.ts`: alineación de esquinas y centro, parseo del header, alcance y persistencia del toggle). Build limpio.

## Ideas futuras (sin fecha)

- Cuando Nico lo destrabe: transcripciones ATC (LiveATC) y SFO completo (flysfo, BART, Caltrain).
