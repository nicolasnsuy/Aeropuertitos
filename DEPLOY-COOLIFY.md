# Despliegue en Coolify (Raspberry Pi)

Aeropuertitos no tiene login ni contraseñas: queda abierto en la red local.

1. En Coolify: **+ New Resource → Application → Public Repository**.
2. Pegar la URL del repo: `https://github.com/nicolasnsuy/Aeropuertitos` y elegir la rama `main`.
3. Build Pack: **Dockerfile** (Coolify lo detecta solo; el repo ya trae `Dockerfile` y `docker-compose.yml`).
4. Puerto expuesto: **8080**.
5. Variables de entorno: ninguna obligatoria. Opcional: `AEROAPI_KEY` si algún día se quiere info de vuelo de FlightAware. Opcional: `AIRFRAMES_API_KEY` para activar los mensajes ACARS de Airframes.io en la ficha de cada avión (Fase 33): pegá el valor de la clave «grokbot» (solo lectura, plan free) que está en la página de Notion «Airframes API key». Sin esta variable la app anda igual, pero la sección ACARS de la ficha avisa que falta configurarla. Es la primera variable con un secreto: va solo en Coolify, nunca en el repo.
6. **Deploy**. La primera build tarda unos minutos en la Pi (instala dependencias y compila web + server).
7. Abrir la URL que asigne Coolify (o `http://<ip-de-la-pi>:8080` si se publica el puerto) y verificar que se vea el mapa de IAD con aviones en vivo.

Notas:

- La app necesita salida a internet desde la Pi para consultar adsb.fi, atis.info y aviationweather.gov. El mapa en sí es geometría local (OpenStreetMap ya procesada y commiteada), así que el dibujo anda aunque un feed se caiga.
- Para sumar un aeropuerto: agregar la entrada en `server/src/config/airports.ts`, correr `node scripts/fetch-geometry.mjs <ICAO>` y redeploy.
- **Bogotá (SKBO) y Montevideo (SUMU)** viven por ahora en la rama `aeropuertos-bog-mvd`: para probarlos en la Pi hay que desplegar esa rama (en Coolify, cambiar la rama de la aplicación o crear una segunda aplicación apuntando a la rama), no main. No necesitan variables nuevas ni pasos extra: la geometría va commiteada en la rama y la iluminación sale de los perfiles declarados en `web/src/lightingProfiles.ts` (no hay NASR fuera de EEUU). El ATIS de ambos queda apagado por config (`atis: false`, atis.info no los cubre).
- Sin base de datos. El estado son dos JSON en `DATA_DIR`: la memoria de aviones estacionados y el store de ACARS de la Fase 33 (mensajes guardados y contador diario de Airframes). Montá un volumen persistente en `/data` y definí `DATA_DIR=/data` (con `docker-compose.yml` ya viene hecho). Sin volumen la app anda igual, pero cada redeploy olvida los aviones recordados y el presupuesto diario de Airframes arranca de cero.
- ACARS (Fase 33): el server **no** pollea Airframes nunca. Solo pide cuando alguien toca «Ver ACARS» en la ficha de un avión, sirve primero del store local (TTL 5 min, también para la lista de vuelos en vivo), se autoimpone 400 pedidos/día (el plan free permite 500) y 6 por minuto, y respeta el `Retry-After` si Airframes limita. Con uso normal de la ficha, el gasto diario queda en decenas de pedidos como mucho.
- `ADSB_POLL_SEC` (5, 10 o 30; por defecto 10): cada cuánto se pide ADS-B, solo para el aeropuerto que se está mirando. Más bajo que 10 con varios usuarios mirando aeropuertos distintos acerca el límite de adsb.fi / adsb.lol.
- adsb.fi es la fuente principal (1 pedido por segundo). adsb.lol es el respaldo y sin clave permite unos 500 pedidos por día e IP: el server no pasa de `ADSBLOL_DAILY` (450 por defecto) y le pide como mucho uno cada 30 s. Con una clave gratis de https://www.adsb.lol/mmb, poné `ADSBLOL_KEY` y subí `ADSBLOL_DAILY` a su cupo (ad hoc ~1.000, feeder ~7.200).
- Si el deploy comparte la conexión con una máquina de desarrollo, corré el server de desarrollo con `ADSB_OFF=1`: los límites son por IP y se suman.
