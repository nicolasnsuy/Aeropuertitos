// Fase 37: idioma de la interfaz (Espanol / English). Modulo chico y
// propio, sin dependencias: diccionario es/en + estado con suscripcion
// para React (useSyncExternalStore) + persistencia en localStorage
// con la misma clave patron del resto de la app (aeropuertitos-*).
//
// El espanol es el default y sus textos son byte-identicos a los que
// la app ya mostraba: cambiar de idioma nunca cambia la experiencia
// en espanol. Los nombres propios (aeropuertos, aerolineas, callsigns)
// no se traducen y no viven en este diccionario.
//
// Las entradas pueden ser strings o funciones de parametros (plurales
// y valores interpolados sin frameworks). t() cae al espanol si una
// clave no existiera en el idioma activo (el test de completitud
// garantiza que no pasa).
import type { StorageLike } from "./quality";

export type Lang = "es" | "en";
export const LANGS: Lang[] = ["es", "en"];
export const LANG_KEY = "aeropuertitos-idioma";

export type DictValue = string | ((p: Record<string, string | number>) => string);
export type Dict = Record<string, DictValue>;

export const DICT_ES: Dict = {
  // Comun
  "common.back": "Volver",
  "common.noData": "sin datos",
  // Edad de los datos (fmtAge en App)
  "age.now": "ahora",
  "age.secAgo": (p) => `hace ${p.n} s`,
  "age.minAgo": (p) => `hace ${p.n} min`,
  "age.hourAgo": (p) => `hace ${p.n} h`,
  // Fallo de WebGL
  "gl.failedTitle": "No se puede mostrar el mapa",
  "gl.failedBody":
    "Este navegador no tiene WebGL o dejó de responder. Recarga la página; si sigue igual, activa la aceleración por hardware o prueba con otro navegador.",
  "gl.reload": "Recargar",
  // Modo TV y zoom
  "tv.exit": "Esc o un toque para salir",
  "zoom.group": "Zoom del mapa",
  "zoom.in": "Acercar",
  "zoom.out": "Alejar",
  // Overlay de rendimiento (?perf=1)
  "perf.relief": "alivio",
  "perf.lights": "luces",
  "perf.aircraft": "aviones",
  "perf.server": "servidor",
  "tier.alta": "Alta",
  "tier.media": "Media",
  "tier.baja": "Baja",
  // Panel: cabecera y menu
  "menu.show": "Mostrar menú (M)",
  "menu.hide": "Ocultar menú (M)",
  "panel.airport": "Aeropuerto",
  "search.placeholder": "Buscar vuelo, matrícula o tipo",
  "search.aria": "Buscar avión",
  "search.noMatch": "Ningún avión coincide.",
  "home.intro":
    "Los aviones de IAD, DCA, BOG y MVD, en miniatura. Tocá uno para ver su ficha.",
  "home.realtime": "En tiempo real.",
  "home.delayed": (p) => `Se ve lo que pasó hace ${p.n} s.`,
  "home.loadingTraffic": "Cargando el tráfico.",
  "nav.collection": "Colección",
  "nav.tv": "Modo TV",
  "nav.credits": "Créditos",
  "nav.detail": "Detalle del aeropuerto",
  "settings.language": "Idioma",
  // Ficha del avion
  "card.noAirline": "Sin aerolínea",
  "card.type": "Tipo",
  "card.reg": "Matrícula",
  "card.age": "Edad",
  "card.new": "nuevo",
  "card.yearOne": "año",
  "card.yearMany": "años",
  "card.airport": "Aeropuerto",
  "card.stand": "Puesto",
  "card.taxiing": "en rodaje",
  "card.altitude": "Altitud",
  "card.speed": "Velocidad",
  "card.lastSignal": "Última señal",
  "card.live": "en vivo",
  "card.follow": "Seguir",
  "card.following": "Siguiendo",
  "card.route": "Ruta",
  "card.routeSource": (p) => `Ruta según bases comunitarias ADS-B (${p.source}).`,
  "card.routeUnknown": "ruta no resuelta",
  "card.heading": "Rumbo",
  "card.vertRate": "Velocidad vertical",
  "card.squawk": "Squawk",
  "card.remembered": "Última señal conocida; ya no está en el feed.",
  "load.retry": "Reintentar",
  "load.airports": "No se pudo leer la lista de aeropuertos.",
  "load.geometry": "No se pudo cargar el mapa de este aeropuerto.",
  "load.live": "No se pudo actualizar el tráfico. Se muestra el último dato.",
  "load.stale": (p) => `Tráfico de hace ${p.n} s.`,
  "home.rememberedLegend": "Etiqueta en cursiva: avión recordado, sin transponder ahora.",
  "search.hint": "Escribí al menos 2 letras.",
  "detail.atisUncovered": "ATIS no cubierto para este aeropuerto.",
  "detail.observed": "Observado",
  "detail.issued": "Emitido",
  "card.routeToggle": "Ruta de rodaje prevista",
  "card.routePredicted": "La línea punteada es una ruta prevista, no una autorización.",
  "tv.now": (p) => `${p.id} · Esc o un toque para salir`,
  "home.hint": "Tocá un avión, pellizcá para acercar y abrí el menú.",
  "home.aircraftList": "Aviones en el mapa",
  "map.aria": "Mapa del aeropuerto",
  "card.sourceOpensky": "Posición de OpenSky; tipo y matrícula no vienen en esa fuente.",
  "detail.osm": "Geometría OSM",
  "detail.fetched": "Pedido",
  "detail.heightFallback": "Alturas de edificio sin tag OSM usan el fallback por tipo (8 m en edificios genéricos).",
  // ACARS (ficha)
  "acars.serverError": "No se pudo consultar el servidor.",
  "acars.searching": "Buscando…",
  "acars.refresh": "Actualizar ACARS",
  "acars.view": "Ver ACARS",
  "acars.noTime": "sin hora",
  "acars.meta.fromAircraft": "↓ del avión",
  "acars.meta.toAircraft": "↑ al avión",
  "acars.meta.station": (p) => `est. ${p.v}`,
  "acars.meta.block": (p) => `bloque ${p.v}`,
  "acars.meta.number": (p) => `nº ${p.v}`,
  "acars.meta.error": (p) => `error ${p.v}`,
  "acars.messages": (p) => `${p.n} mensajes`,
  "acars.lastPosition": "Última posición",
  "acars.viewRaw": "ver crudo",
  "acars.state.sinConfigurar": "Falta configurar AIRFRAMES_API_KEY en el servidor.",
  "acars.state.noMessages": "Sin mensajes ACARS en la cobertura para este vuelo.",
  "acars.state.budget": "Presupuesto diario de Airframes alcanzado por hoy.",
  "acars.state.limitedRetry": (p) =>
    `Airframes está limitando los pedidos. Probá de nuevo en ${p.n} s.`,
  "acars.state.limited":
    "Airframes está limitando los pedidos. Probá de nuevo en un rato.",
  "acars.state.error": "No se pudo consultar Airframes.",
  "acars.usage": (p) => `Airframes hoy: ${p.today}/${p.limit}`,
  "acars.usageLocal": "datos del servidor local",
  // Coleccion
  "collection.none": "Todavía no viste ninguno.",
  "collection.seenOne": (p) => `${p.n} avión distinto visto`,
  "collection.seenMany": (p) => `${p.n} aviones distintos vistos`,
  "collection.explainer":
    "Cada aerolínea y tipo cuenta aparte, cuando el avión se ve de cerca en el mapa.",
  "collection.seenTitle": (p) =>
    `Visto ${p.count} ${p.times}. Primera: ${p.date}${p.last ? `. Última: ${p.last}` : ""}`,
  "collection.timesOne": "vez",
  "collection.timesMany": "veces",
  "collection.notSeen": "Sin ver todavía",
  "collection.typeUnknown": "tipo sin registrar",
  "collection.resetConfirm": "¿Reiniciar la colección? Se borra todo lo visto.",
  "collection.reset": "Reiniciar la colección",
  // Detalle del aeropuerto
  "detail.airportGroup": "Aeropuerto del detalle",
  "detail.localTime": "Hora local",
  "detail.landing": "Aterrizan",
  "detail.departing": "Despegan",
  "detail.airborne": "En el aire",
  "detail.ground": "En tierra",
  "detail.stands": "Puestos ocupados",
  "detail.standsValue": (p) => `${p.occupied} de ${p.total}`,
  "detail.weather": "Tiempo",
  "detail.wind": "Viento",
  "detail.windValue": (p) =>
    `${p.dir}° a ${p.kt} kt${p.gust ? `, ráfagas ${p.gust}` : ""}`,
  "detail.visibility": "Visibilidad",
  "detail.temperature": "Temperatura",
  "detail.category": "Categoría",
  "detail.noMetar": "Sin METAR todavía.",
  "detail.noAtis": "Sin ATIS todavía.",
  "detail.light": "Luz",
  "detail.lightGroup": "Luz del mapa",
  "light.auto": "Automática",
  "light.day": "Día",
  "light.night": "Noche",
  "detail.sources": "Fuentes",
  "detail.feedError": "con error",
  // Fase 38: pack de clima AWC
  "wx.taf": "Pronóstico (TAF)",
  "wx.tafNone": "Sin TAF emitido para este aeropuerto.",
  "wx.tafRaw": "TAF crudo",
  "wx.winds": "Vientos en altura",
  "wx.windsNone": "Sin estación de vientos en altura para este aeropuerto.",
  "wx.windsUnavailable":
    "El producto de vientos en altura de la NWS fue discontinuado (retiro del modelo NAM).",
  "wx.windStation": (p) => `Estación ${p.v}`,
  "wx.level": "Nivel",
  "nas.title": "Estado NAS (FAA)",
  "nas.none": "Sin programas ni demoras activas.",
  "nas.notApplicable": "El estado NAS lo publica la FAA solo para aeropuertos de EE. UU.",
  "nas.kind.ground-stop": "Detención en tierra",
  "nas.kind.ground-delay": "Programa de demora en tierra",
  "nas.kind.closure": "Cierre de aeropuerto",
  "nas.kind.arrival-delay": "Demora de arribos",
  "nas.kind.departure-delay": "Demora de partidas",
  "nas.until": (p) => `hasta ${p.v}`,
  "nas.avg": (p) => `promedio ${p.v}`,
  "nas.max": (p) => `máximo ${p.v}`,
  "nas.reopen": (p) => `reapertura ${p.v}`,
  "wx.layers": "Capas de clima",
  "wx.layerSigmet": "Avisos (SIGMET / G-AIRMET)",
  "wx.layerPirep": "Reportes PIREP",
  "wx.layerRadar": "Radar",
  "wx.radarAt": (p) => `Radar ${p.time} UTC`,
  "wx.radarUnavailable":
    "Radar: el mosaico NEXRAD cubre solo EEUU; no hay imagen para este aeropuerto.",
  "wx.coverage":
    "SIGMET: mundial. G-AIRMET: solo EEUU continental. PIREP: sobre todo EEUU.",
  "wx.activeSigmets": (p) => `${p.n} avisos en el mapa`,
  "wx.activePireps": (p) => `${p.n} reportes en el mapa`,
  "wx.change.TEMPO": "temporal",
  "wx.change.BECMG": "cambiando",
  "wx.prob": (p) => `prob. ${p.n}%`,
  "wx.cover.FEW": "poco nuboso",
  "wx.cover.SCT": "disperso",
  "wx.cover.BKN": "muy nuboso",
  "wx.cover.OVC": "cubierto",
  "wx.cover.SKC": "despejado",
  "wx.cover.CLR": "despejado",
  "wx.cover.NSC": "sin nubes significativas",
  "wx.cover.VV": "cielo oscurecido",
  "wx.tok.TS": "tormenta",
  "wx.tok.SH": "chubascos",
  "wx.tok.FZ": "congelante",
  "wx.tok.RA": "lluvia",
  "wx.tok.SN": "nieve",
  "wx.tok.DZ": "llovizna",
  "wx.tok.FG": "niebla",
  "wx.tok.BR": "neblina",
  "wx.tok.HZ": "calima",
  "wx.tok.GR": "granizo",
  "wx.tok.GS": "granizo chico",
  "wx.tok.SQ": "turbonada",
  "wx.tok.FC": "nube embudo",
  "wx.tok.SA": "arena",
  "wx.tok.DU": "polvo",
  "wx.tok.FU": "humo",
  "wx.tok.VA": "ceniza volcánica",
  "wx.tok.PL": "hielo granulado",
  "wx.tok.SG": "granos de nieve",
  "wx.tok.PO": "remolinos de polvo",
  "wx.tok.DS": "tormenta de polvo",
  "wx.tok.SS": "tormenta de arena",
  "wx.tok.VC": "en las cercanías",
  "wx.tok.MI": "bajo",
  "wx.tok.BC": "bancos",
  "wx.tok.DR": "arrastre bajo",
  "wx.tok.BL": "arrastre alto",
  "wx.haz.TURB": "Turbulencia",
  "wx.haz.TURB-HI": "Turbulencia en altura",
  "wx.haz.TURB-LO": "Turbulencia baja",
  "wx.haz.TS": "Tormentas",
  "wx.haz.CONVECTIVE": "Convectivo",
  "wx.haz.ICE": "Engelamiento",
  "wx.haz.FZLVL": "Nivel de congelación",
  "wx.haz.M_FZLVL": "Niveles de congelación",
  "wx.haz.IFR": "Condiciones IFR",
  "wx.haz.MT_OBSC": "Montañas oscurecidas",
  "wx.haz.MTW": "Onda de montaña",
  "wx.haz.VA": "Ceniza volcánica",
  "wx.haz.SFC_WND": "Viento fuerte en superficie",
  "wx.haz.LLWS": "Cizalladura a baja altura",
  "wx.kind.convective": "Convectivo",
  "wx.kind.turbulence": "Turbulencia",
  "wx.kind.icing": "Engelamiento",
  "wx.kind.ifr": "IFR / montañas oscurecidas",
  "wx.kind.other": "Otro aviso",
  "wx.src.sigmet": "SIGMET",
  "wx.src.isigmet": "SIGMET internacional",
  "wx.src.gairmet": "G-AIRMET",
  "wx.sel.altitude": "Altitud",
  "wx.sel.validity": "Vigencia",
  "wx.sel.aircraft": "Avión",
  "wx.sel.turb": "Turbulencia",
  "wx.sel.icing": "Engelamiento",
  "wx.sel.temp": "Temperatura",
  "wx.sel.wind": "Viento",
  "wx.sel.close": "Cerrar",
  "wx.pirepTitle": "PIREP",
  // Creditos
  "credits.map": "Mapa: © OpenStreetMap contributors (ODbL).",
  "credits.aircraft": "Aviones: adsb.fi (uso personal, no comercial), con respaldo de adsb.lol.",
  "credits.atis": "ATIS: atis.info. Pistas y luces: FAA NASR. METAR: aviationweather.gov.",
  "credits.wx":
    "Clima: NOAA Aviation Weather Center (METAR, TAF, SIGMET, G-AIRMET, PIREP).",
  "credits.nas": "Estado NAS: FAA (nasstatus.faa.gov), solo EEUU.",
  "credits.radar":
    "Radar: Iowa Environmental Mesonet (IEM), Iowa State University / NOAA NEXRAD, solo EEUU.",
  "credits.acars": "ACARS: Airframes.io, solo cuando tocás «Ver ACARS» en la ficha de un avión.",
  "credits.routes":
    "Rutas de vuelo: bases comunitarias de adsb.lol y adsbdb (orientativas; un mismo callsign puede cubrir más de un par de ciudades).",
  "credits.simulated": "El tren, los autos, los camiones y los mobile lounges son simulados.",
  "credits.fan":
    "Inspirado en Tiny SFO. Proyecto de fan, sin afiliación con IAD, DCA, BOG, MVD ni ninguna de las fuentes. Casas de SUMU, plataforma E de IAD y conectores de DCA son geometría derivada.",
};

export const DICT_EN: Dict = {
  "common.back": "Back",
  "common.noData": "no data",
  "age.now": "now",
  "age.secAgo": (p) => `${p.n} s ago`,
  "age.minAgo": (p) => `${p.n} min ago`,
  "age.hourAgo": (p) => `${p.n} h ago`,
  "gl.failedTitle": "The map can't be displayed",
  "gl.failedBody":
    "This browser has no WebGL or it stopped responding. Reload the page; if it persists, enable hardware acceleration or try another browser.",
  "gl.reload": "Reload",
  "tv.exit": "Esc or a tap to exit",
  "zoom.group": "Map zoom",
  "zoom.in": "Zoom in",
  "zoom.out": "Zoom out",
  "perf.relief": "relief",
  "perf.lights": "lights",
  "perf.aircraft": "aircraft",
  "perf.server": "server",
  "tier.alta": "High",
  "tier.media": "Medium",
  "tier.baja": "Low",
  "menu.show": "Show menu (M)",
  "menu.hide": "Hide menu (M)",
  "panel.airport": "Airport",
  "search.placeholder": "Search flight, registration or type",
  "search.aria": "Search aircraft",
  "search.noMatch": "No aircraft matches.",
  "home.intro":
    "The aircraft of IAD, DCA, BOG and MVD, in miniature. Click one to see its info card.",
  "home.realtime": "In real time.",
  "home.delayed": (p) => `You are seeing what happened ${p.n} s ago.`,
  "home.loadingTraffic": "Loading traffic.",
  "nav.collection": "Collection",
  "nav.tv": "TV mode",
  "nav.credits": "Credits",
  "nav.detail": "Airport details",
  "settings.language": "Language",
  "card.noAirline": "No airline",
  "card.type": "Type",
  "card.reg": "Registration",
  "card.age": "Age",
  "card.new": "new",
  "card.yearOne": "year",
  "card.yearMany": "years",
  "card.airport": "Airport",
  "card.stand": "Stand",
  "card.taxiing": "taxiing",
  "card.altitude": "Altitude",
  "card.speed": "Speed",
  "card.lastSignal": "Last signal",
  "card.live": "live",
  "card.follow": "Follow",
  "card.following": "Following",
  "card.route": "Route",
  "card.routeSource": (p) => `Route from community ADS-B databases (${p.source}).`,
  "card.routeUnknown": "route unresolved",
  "card.heading": "Heading",
  "card.vertRate": "Vertical speed",
  "card.squawk": "Squawk",
  "card.remembered": "Last known signal; no longer in the feed.",
  "load.retry": "Retry",
  "load.airports": "Could not load the airport list.",
  "load.geometry": "Could not load this airport map.",
  "load.live": "Could not refresh traffic. Showing the last snapshot.",
  "load.stale": (p) => `Traffic from ${p.n} s ago.`,
  "home.rememberedLegend": "Italic label: remembered aircraft, transponder now off.",
  "search.hint": "Type at least 2 letters.",
  "detail.atisUncovered": "ATIS is not covered for this airport.",
  "detail.observed": "Observed",
  "detail.issued": "Issued",
  "card.routeToggle": "Predicted taxi route",
  "card.routePredicted": "The dashed line is a predicted route, not a clearance.",
  "tv.now": (p) => `${p.id} · Esc or tap to exit`,
  "home.hint": "Tap a plane, pinch to zoom, and open the menu.",
  "home.aircraftList": "Aircraft on the map",
  "map.aria": "Airport map",
  "card.sourceOpensky": "Position from OpenSky; that source does not include type or registration.",
  "detail.osm": "OSM geometry",
  "detail.fetched": "Fetched",
  "detail.heightFallback": "Building heights without an OSM tag use the type fallback (8 m for generic buildings).",
  "acars.serverError": "Could not query the server.",
  "acars.searching": "Searching…",
  "acars.refresh": "Refresh ACARS",
  "acars.view": "View ACARS",
  "acars.noTime": "no time",
  "acars.meta.fromAircraft": "↓ from aircraft",
  "acars.meta.toAircraft": "↑ to aircraft",
  "acars.meta.station": (p) => `station ${p.v}`,
  "acars.meta.block": (p) => `block ${p.v}`,
  "acars.meta.number": (p) => `no. ${p.v}`,
  "acars.meta.error": (p) => `error ${p.v}`,
  "acars.messages": (p) => `${p.n} messages`,
  "acars.lastPosition": "Last position",
  "acars.viewRaw": "view raw",
  "acars.state.sinConfigurar": "AIRFRAMES_API_KEY is not configured on the server.",
  "acars.state.noMessages": "No ACARS messages in coverage for this flight.",
  "acars.state.budget": "Airframes daily budget reached for today.",
  "acars.state.limitedRetry": (p) =>
    `Airframes is rate-limiting requests. Try again in ${p.n} s.`,
  "acars.state.limited": "Airframes is rate-limiting requests. Try again in a while.",
  "acars.state.error": "Could not query Airframes.",
  "acars.usage": (p) => `Airframes today: ${p.today}/${p.limit}`,
  "acars.usageLocal": "data from the local server",
  "collection.none": "You haven't seen any yet.",
  "collection.seenOne": (p) => `${p.n} distinct aircraft seen`,
  "collection.seenMany": (p) => `${p.n} distinct aircraft seen`,
  "collection.explainer":
    "Each airline and type counts separately, when the aircraft is seen up close on the map.",
  "collection.seenTitle": (p) =>
    `Seen ${p.count} ${p.times}. First: ${p.date}${p.last ? `. Last: ${p.last}` : ""}`,
  "collection.timesOne": "time",
  "collection.timesMany": "times",
  "collection.notSeen": "Not seen yet",
  "collection.typeUnknown": "unregistered type",
  "collection.resetConfirm": "Reset the collection? Everything seen will be erased.",
  "collection.reset": "Reset the collection",
  "detail.airportGroup": "Detail airport",
  "detail.localTime": "Local time",
  "detail.landing": "Landing",
  "detail.departing": "Departing",
  "detail.airborne": "Airborne",
  "detail.ground": "On ground",
  "detail.stands": "Stands occupied",
  "detail.standsValue": (p) => `${p.occupied} of ${p.total}`,
  "detail.weather": "Weather",
  "detail.wind": "Wind",
  "detail.windValue": (p) =>
    `${p.dir}° at ${p.kt} kt${p.gust ? `, gusts ${p.gust}` : ""}`,
  "detail.visibility": "Visibility",
  "detail.temperature": "Temperature",
  "detail.category": "Category",
  "detail.noMetar": "No METAR yet.",
  "detail.noAtis": "No ATIS yet.",
  "detail.light": "Light",
  "detail.lightGroup": "Map light",
  "light.auto": "Automatic",
  "light.day": "Day",
  "light.night": "Night",
  "detail.sources": "Sources",
  "detail.feedError": "error",
  // Fase 38: pack de clima AWC
  "wx.taf": "Forecast (TAF)",
  "wx.tafNone": "No TAF issued for this airport.",
  "wx.tafRaw": "Raw TAF",
  "wx.winds": "Winds aloft",
  "wx.windsNone": "No winds-aloft station for this airport.",
  "wx.windsUnavailable":
    "The NWS winds-aloft product was discontinued (NAM model retirement).",
  "wx.windStation": (p) => `Station ${p.v}`,
  "wx.level": "Level",
  "nas.title": "NAS status (FAA)",
  "nas.none": "No active programs or delays.",
  "nas.notApplicable": "NAS status is published by the FAA for US airports only.",
  "nas.kind.ground-stop": "Ground stop",
  "nas.kind.ground-delay": "Ground delay program",
  "nas.kind.closure": "Airport closure",
  "nas.kind.arrival-delay": "Arrival delay",
  "nas.kind.departure-delay": "Departure delay",
  "nas.until": (p) => `until ${p.v}`,
  "nas.avg": (p) => `average ${p.v}`,
  "nas.max": (p) => `maximum ${p.v}`,
  "nas.reopen": (p) => `reopens ${p.v}`,
  "wx.layers": "Weather layers",
  "wx.layerSigmet": "Advisories (SIGMET / G-AIRMET)",
  "wx.layerPirep": "PIREP reports",
  "wx.layerRadar": "Radar",
  "wx.radarAt": (p) => `Radar ${p.time} UTC`,
  "wx.radarUnavailable":
    "Radar: the NEXRAD mosaic covers the US only; no image for this airport.",
  "wx.coverage":
    "SIGMET: worldwide. G-AIRMET: CONUS only. PIREP: mostly US.",
  "wx.activeSigmets": (p) => `${p.n} advisories on the map`,
  "wx.activePireps": (p) => `${p.n} reports on the map`,
  "wx.change.TEMPO": "temporary",
  "wx.change.BECMG": "becoming",
  "wx.prob": (p) => `prob. ${p.n}%`,
  "wx.cover.FEW": "few clouds",
  "wx.cover.SCT": "scattered",
  "wx.cover.BKN": "broken",
  "wx.cover.OVC": "overcast",
  "wx.cover.SKC": "clear",
  "wx.cover.CLR": "clear",
  "wx.cover.NSC": "no significant clouds",
  "wx.cover.VV": "sky obscured",
  "wx.tok.TS": "thunderstorm",
  "wx.tok.SH": "showers",
  "wx.tok.FZ": "freezing",
  "wx.tok.RA": "rain",
  "wx.tok.SN": "snow",
  "wx.tok.DZ": "drizzle",
  "wx.tok.FG": "fog",
  "wx.tok.BR": "mist",
  "wx.tok.HZ": "haze",
  "wx.tok.GR": "hail",
  "wx.tok.GS": "small hail",
  "wx.tok.SQ": "squall",
  "wx.tok.FC": "funnel cloud",
  "wx.tok.SA": "sand",
  "wx.tok.DU": "dust",
  "wx.tok.FU": "smoke",
  "wx.tok.VA": "volcanic ash",
  "wx.tok.PL": "ice pellets",
  "wx.tok.SG": "snow grains",
  "wx.tok.PO": "dust whirls",
  "wx.tok.DS": "dust storm",
  "wx.tok.SS": "sandstorm",
  "wx.tok.VC": "in the vicinity",
  "wx.tok.MI": "shallow",
  "wx.tok.BC": "patches",
  "wx.tok.DR": "low drifting",
  "wx.tok.BL": "blowing",
  "wx.haz.TURB": "Turbulence",
  "wx.haz.TURB-HI": "High-level turbulence",
  "wx.haz.TURB-LO": "Low-level turbulence",
  "wx.haz.TS": "Thunderstorms",
  "wx.haz.CONVECTIVE": "Convective",
  "wx.haz.ICE": "Icing",
  "wx.haz.FZLVL": "Freezing level",
  "wx.haz.M_FZLVL": "Multiple freezing levels",
  "wx.haz.IFR": "IFR conditions",
  "wx.haz.MT_OBSC": "Mountain obscuration",
  "wx.haz.MTW": "Mountain wave",
  "wx.haz.VA": "Volcanic ash",
  "wx.haz.SFC_WND": "Strong surface wind",
  "wx.haz.LLWS": "Low-level wind shear",
  "wx.kind.convective": "Convective",
  "wx.kind.turbulence": "Turbulence",
  "wx.kind.icing": "Icing",
  "wx.kind.ifr": "IFR / mountain obscuration",
  "wx.kind.other": "Other advisory",
  "wx.src.sigmet": "SIGMET",
  "wx.src.isigmet": "International SIGMET",
  "wx.src.gairmet": "G-AIRMET",
  "wx.sel.altitude": "Altitude",
  "wx.sel.validity": "Validity",
  "wx.sel.aircraft": "Aircraft",
  "wx.sel.turb": "Turbulence",
  "wx.sel.icing": "Icing",
  "wx.sel.temp": "Temperature",
  "wx.sel.wind": "Wind",
  "wx.sel.close": "Close",
  "wx.pirepTitle": "PIREP",
  "credits.map": "Map: © OpenStreetMap contributors (ODbL).",
  "credits.aircraft": "Aircraft: adsb.fi (personal, non-commercial use), backed up by adsb.lol.",
  "credits.atis": "ATIS: atis.info. Runways and lights: FAA NASR. METAR: aviationweather.gov.",
  "credits.wx":
    "Weather: NOAA Aviation Weather Center (METAR, TAF, SIGMET, G-AIRMET, PIREP).",
  "credits.nas": "NAS status: FAA (nasstatus.faa.gov), US only.",
  "credits.radar":
    "Radar: Iowa Environmental Mesonet (IEM), Iowa State University / NOAA NEXRAD, US only.",
  "credits.acars": "ACARS: Airframes.io, only when you tap “View ACARS” on an aircraft card.",
  "credits.routes":
    "Flight routes: community databases at adsb.lol and adsbdb (indicative only; one callsign can cover more than one city pair).",
  "credits.simulated": "The train, cars, trucks and mobile lounges are simulated.",
  "credits.fan":
    "Inspired by Tiny SFO. A fan project, not affiliated with IAD, DCA, BOG, MVD or any of the sources. SUMU houses, IAD Concourse E apron and DCA connectors are derived geometry.",
};

export const DICTS: Record<Lang, Dict> = { es: DICT_ES, en: DICT_EN };

// Locale de Intl por idioma. El ingles usa en-GB para mantener el
// reloj de 24 h y el orden de fecha que la app ya mostraba en es.
export function intlLocale(lang: Lang): string {
  return lang === "en" ? "en-GB" : "es-ES";
}

// ---------- Persistencia (mismo patron defensivo que prefs.ts) ----------

function defaultStorage(): StorageLike | null {
  try {
    return (globalThis as { localStorage?: StorageLike }).localStorage ?? null;
  } catch {
    return null;
  }
}

export function defaultLangFromNavigator(
  language: string | undefined = typeof navigator === "undefined" ? undefined : navigator.language
): Lang {
  return language?.toLowerCase().startsWith("en") ? "en" : "es";
}

export function loadLang(storage: StorageLike | null = defaultStorage()): Lang {
  try {
    const saved = storage?.getItem(LANG_KEY);
    if (saved === "en" || saved === "es") return saved;
    // En tests (sin documento) se conserva el espanol de siempre.
    if (typeof document === "undefined") return "es";
    return defaultLangFromNavigator();
  } catch {
    return "es";
  }
}

export function saveLang(lang: Lang, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(LANG_KEY, lang);
  } catch {
    // sin persistencia no pasa nada
  }
}

// ---------- Estado activo con suscripcion (para React) ----------

let currentLang: Lang = loadLang();
const listeners = new Set<() => void>();

export function getLang(): Lang {
  return currentLang;
}

export function setLang(lang: Lang): void {
  if (lang === currentLang) return;
  currentLang = lang;
  saveLang(lang);
  for (const fn of listeners) fn();
}

export function subscribeLang(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

// Traduce una clave en el idioma dado (o el activo). Los parametros
// solo aplican a las entradas funcion; en las entradas string se
// ignoran.
export function translate(
  lang: Lang,
  key: string,
  params?: Record<string, string | number>
): string {
  const v = DICTS[lang][key] ?? DICT_ES[key];
  if (v === undefined) return key;
  return typeof v === "function" ? v(params ?? {}) : v;
}

export function t(key: string, params?: Record<string, string | number>): string {
  return translate(currentLang, key, params);
}
