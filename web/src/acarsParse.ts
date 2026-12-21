// Fase 34: parser puro de mensajes ACARS. Convierte lo que la
// Fase 33 ya trae y guarda (cero pedidos extra a Airframes: este
// modulo no toca la red) en algo legible: tipo con nombre, campos
// con nombre y un resumen honesto.
//
// Fuentes del diccionario de etiquetas: la tabla estandar de
// etiquetas ARINC 620 (la de "Understanding ACARS" de ARINC/Ed
// Flynn) y la documentacion de datos decodificados de Airframes
// (docs.airframes.io, eventos por etiqueta). Lo que no se puede
// afirmar no se inventa: los formatos propietarios (informes con
// punto y coma, codigos de sistema) se presentan con nombres
// neutros ("codigo", "referencia") y se dice que son propietarios.
import type { AcarsMessage } from "./acars";

export type AcarsKind =
  | "enlace"
  | "oooi"
  | "posicion"
  | "meteo"
  | "atis"
  | "motor"
  | "mantenimiento"
  | "cpdlc"
  | "carga"
  | "texto-libre"
  | "fms"
  | "informe"
  | "cifrado"
  | "sistema"
  | "desconocido";

export interface ParsedField {
  name: string;
  value: string;
}

export interface ParsedPosition {
  lat: number;
  lon: number;
  altFt: number | null;
}

export interface ParsedAcars {
  kind: AcarsKind;
  kindName: string;
  title: string;
  fields: ParsedField[];
  summary: string | null;
  position: ParsedPosition | null;
  oooi: { out?: string; off?: string; on?: string; in?: string } | null;
}

// Nombre corto para el chip y forma para la linea de conteo.
export const KIND_LABEL: Record<AcarsKind, { chip: string; conteo: string }> = {
  enlace: { chip: "Enlace", conteo: "de enlace" },
  oooi: { chip: "OOOI", conteo: "de tiempos OOOI" },
  posicion: { chip: "Posición", conteo: "de posición" },
  meteo: { chip: "Meteorología", conteo: "de meteorología" },
  atis: { chip: "ATIS", conteo: "de ATIS" },
  motor: { chip: "Motor", conteo: "de motor" },
  mantenimiento: { chip: "Mantenimiento", conteo: "de mantenimiento" },
  cpdlc: { chip: "CPDLC", conteo: "CPDLC" },
  carga: { chip: "Carga", conteo: "de carga" },
  "texto-libre": { chip: "Texto libre", conteo: "de texto libre" },
  fms: { chip: "FMS", conteo: "de FMS/terminal" },
  informe: { chip: "Informe", conteo: "informes estructurados" },
  cifrado: { chip: "Cifrado", conteo: "cifrados" },
  sistema: { chip: "Sistema", conteo: "de sistema" },
  desconocido: { chip: "Sin decodificar", conteo: "sin decodificar" },
};

interface LabelInfo {
  kind: AcarsKind;
  name: string;
}

// Diccionario curado de etiquetas (ARINC 620). Solo entran las de
// significado publico y estable; las especificas de cada aerolinea
// quedan fuera a proposito y caen en "sin decodificar".
export const ACARS_LABELS: Record<string, LabelInfo> = {
  // Enlace y control del medio
  _d: { kind: "enlace", name: "Respuesta general, sin información" },
  _j: { kind: "enlace", name: "Sin información para transmitir" },
  SQ: { kind: "enlace", name: "Squitter de estación terrena" },
  Q0: { kind: "enlace", name: "Prueba de enlace" },
  F3: { kind: "enlace", name: "Aviso de transceptor dedicado" },
  SA: { kind: "enlace", name: "Aviso de medio (cambio de enlace)" },
  // Tiempos operacionales (OOOI) y movimientos IATA
  Q1: { kind: "oooi", name: "Salida/llegada y ETA" },
  Q2: { kind: "oooi", name: "Informe de ETA" },
  Q7: { kind: "oooi", name: "Mensaje de demora" },
  QA: { kind: "oooi", name: "Salida de puerta y combustible (OUT)" },
  QB: { kind: "oooi", name: "Despegue (OFF)" },
  QC: { kind: "oooi", name: "Aterrizaje (ON)" },
  QD: { kind: "oooi", name: "Llegada a puerta y combustible (IN)" },
  QE: { kind: "oooi", name: "OUT y combustible, con destino" },
  QF: { kind: "oooi", name: "OFF, con destino" },
  QG: { kind: "oooi", name: "OUT / retorno a puerta" },
  M1: { kind: "oooi", name: "Movimiento IATA: salida" },
  M2: { kind: "oooi", name: "Movimiento IATA: llegada" },
  M3: { kind: "oooi", name: "Movimiento IATA: retorno a rampa" },
  M4: { kind: "oooi", name: "Movimiento IATA: retorno de vuelo" },
  "5Y": { kind: "oooi", name: "Revisión de ETA" },
  // Posicion
  "5R": { kind: "posicion", name: "Informe de posición (AEP)" },
  "57": { kind: "posicion", name: "Informe de posición (AEP alterno)" },
  B5: { kind: "posicion", name: "Informe de posición (respuesta a pedido)" },
  // Meteorologia
  "2S": { kind: "meteo", name: "Pedido de meteorología" },
  "2U": { kind: "meteo", name: "Meteorología" },
  "41": { kind: "meteo", name: "Pedido de meteorología (WXR)" },
  "5U": { kind: "meteo", name: "Pedido de meteorología (WXR)" },
  H2: { kind: "meteo", name: "Comando de informe meteorológico" },
  // ATIS
  "5D": { kind: "atis", name: "Pedido de ATIS" },
  A9: { kind: "atis", name: "Entrega de información ATIS" },
  A0: { kind: "atis", name: "Notificación de facilidades ATIS (AFN)" },
  B9: { kind: "atis", name: "Recibo de plan de vuelo / pedido de ATIS" },
  // Motor
  "7A": { kind: "motor", name: "Datos de motor (ENG)" },
  // ATS / FANS: autorizaciones y pedidos (familia CPDLC sobre ACARS)
  A1: { kind: "cpdlc", name: "Autorización oceánica (CLX)" },
  A2: { kind: "cpdlc", name: "Autorización de salida (CLD)" },
  A3: { kind: "cpdlc", name: "Autorización de salida (entrega)" },
  A4: { kind: "cpdlc", name: "Acuse de autorización (PDC)" },
  A5: { kind: "cpdlc", name: "Pedido de informe de posición (RPR)" },
  A6: { kind: "cpdlc", name: "Pedido de informe ADS (RAR)" },
  A7: { kind: "cpdlc", name: "Texto libre al avión (FTU)" },
  B1: { kind: "cpdlc", name: "Pedido de autorización oceánica" },
  B2: { kind: "cpdlc", name: "Pedido de repetición oceánica" },
  B3: { kind: "cpdlc", name: "Pedido de autorización de salida" },
  B4: { kind: "cpdlc", name: "Acuse de autorización de salida" },
  B6: { kind: "cpdlc", name: "Informe ADS (respuesta)" },
  B7: { kind: "cpdlc", name: "Texto libre (respuesta)" },
  B8: { kind: "cpdlc", name: "Pedido de slot de salida" },
  RA: { kind: "cpdlc", name: "Comando de transmisión de datos (RPR)" },
  // Carga
  "4M": { kind: "carga", name: "Información de carga" },
  // Sistema y cabina
  "51": { kind: "sistema", name: "Respuesta de hora GMT" },
  "52": { kind: "sistema", name: "Pedido de hora UTC (AGM)" },
  "54": { kind: "sistema", name: "Pedido de contacto por voz" },
  "5P": { kind: "sistema", name: "Suspensión temporal de ACARS" },
  "5Z": { kind: "sistema", name: "Downlink designado por la aerolínea (AGM)" },
  Q3: { kind: "sistema", name: "Actualización de reloj" },
  Q4: { kind: "sistema", name: "Circuito de voz ocupado" },
  Q5: { kind: "sistema", name: "Uplink no procesable" },
  Q6: { kind: "sistema", name: "Cambio de voz a datos" },
  HX: { kind: "sistema", name: "Uplink no entregado (REJ)" },
  C0: { kind: "sistema", name: "Mensaje a las impresoras de cabina" },
  CA: { kind: "sistema", name: "Impresora: error" },
  CB: { kind: "sistema", name: "Impresora: ocupada" },
  CC: { kind: "sistema", name: "Impresora: en modo local" },
  CD: { kind: "sistema", name: "Impresora: sin papel" },
  CE: { kind: "sistema", name: "Impresora: buffer lleno" },
  CF: { kind: "sistema", name: "Impresora: estado reservado" },
  // Tripulacion / FMS
  "7B": { kind: "texto-libre", name: "Mensaje misceláneo de la tripulación (ABM)" },
  H1: { kind: "fms", name: "Mensaje de terminal / FMS" },
};

// Etiquetas 80-89: downlinks dirigidos, especificos de aerolinea
// segun la tabla ARINC; sin nombre publico mas fino que ese.
function labelInfo(label: string): LabelInfo | null {
  const direct = ACARS_LABELS[label] ?? ACARS_LABELS[label.toUpperCase()];
  if (direct) return direct;
  if (/^8[0-9]$/.test(label)) {
    return { kind: "desconocido", name: "Downlink dirigido, específico de aerolínea" };
  }
  return null;
}

// Campos de details que son puro ruido de recepcion para el lector:
// la direccion y la estacion ya van en la meta de la tarjeta.
const DETAIL_DROP = new Set(["From", "To", "Noise level", "AVLC frame"]);

// Nombres de details en ingles (de Airframes) a espanol cuando el
// nombre es conocido; el resto pasa tal cual vino.
const DETAIL_NAME: Record<string, string> = {
  "Aircraft status": "Estado del avión",
  "Aircraft location": "Posición del avión",
  "Destination airport": "Aeropuerto destino",
  "Alternate ground stations": "Estaciones alternas",
  "Decoded application": "Aplicación decodificada",
};

function detailsFields(m: AcarsMessage): ParsedField[] {
  const out: ParsedField[] = [];
  for (const f of m.details?.fields ?? []) {
    if (DETAIL_DROP.has(f.label)) continue;
    // Si el payload ya trae la posicion o el destino como campos
    // propios, el de details es el mismo dato repetido.
    if (f.label === "Aircraft location" && payloadPosition(m)) continue;
    if (f.label === "Destination airport" && m.destinationAirport) continue;
    out.push({ name: DETAIL_NAME[f.label] ?? f.label, value: f.value });
  }
  return out;
}

// El resumen de details solo sirve si dice algo mas que el nombre
// generico del protocolo ("ACARS", "Aero ACARS", "Aero").
function informativeSummary(m: AcarsMessage): string | null {
  const s = m.details?.summary?.trim();
  if (!s || s === "ACARS" || s === "Aero ACARS" || s === "Aero") return null;
  return s;
}

function payloadPosition(m: AcarsMessage): ParsedPosition | null {
  if (typeof m.latitude === "number" && typeof m.longitude === "number") {
    return { lat: m.latitude, lon: m.longitude, altFt: typeof m.altitude === "number" ? m.altitude : null };
  }
  const p = m.details?.position;
  if (p) return { lat: p.lat, lon: p.lon, altFt: p.alt };
  return null;
}

export function formatLatLon(p: ParsedPosition): string {
  return `${p.lat.toFixed(4)}, ${p.lon.toFixed(4)}`;
}

// Texto ilegible: mucha puntuacion rara y pocos caracteres de
// palabra. Las etiquetas 41/42/44 con este aspecto son la familia
// cifrada documentada (cifrado por sustitucion propietario; ver
// "Economy Class Crypto", Oxford, y la charla de DEF CON 28).
export function isGarbledText(text: string): boolean {
  const t = text.trim();
  if (t.length < 12) return false;
  let word = 0;
  for (const ch of t) {
    if (/[A-Za-z0-9\s]/.test(ch)) word += 1;
  }
  return word / t.length < 0.72;
}

// Texto en claro: al menos tres palabras alfabeticas de 3+ letras
// separadas por espacios. El cifrado de la etiqueta 44 usa un
// alfabeto de sustitucion con muchas letras, asi que el conteo de
// letras no alcanza para distinguirlo; las palabras si.
export function looksLikePlainText(text: string): boolean {
  return text.split(/\s+/).filter((w) => /^[A-Za-z]{3,}$/.test(w)).length >= 3;
}

const EVENT_LINE = /^([A-Z]);([^;\s]+);([0-9]);(\d{2}):(\d{2}):(\d{2});(\d+)$/;

interface EventRecord {
  type: string;
  code: string;
  flag: string;
  time: string;
  seq: string;
}

function parseEventLine(line: string): EventRecord | null {
  const mm = line.match(EVENT_LINE);
  if (!mm) return null;
  return { type: mm[1], code: mm[2], flag: mm[3], time: `${mm[4]}:${mm[5]}:${mm[6]}`, seq: mm[7] };
}

const HEADER_DATETIME = /^\d{2}\/\d{2}\/\d{2}\s+\d{2}:\d{2}:\d{2}$/;

// Cabecera de un informe con punto y coma: primer token en
// mayusculas (el tipo de informe) y campos separados por ";", con
// al menos una fecha/hora o la matricula para no confundirlo con
// texto libre que casualidad tenga punto y coma.
function parseHeaderLine(
  line: string,
  m: AcarsMessage
): { code: string; fields: ParsedField[] } | null {
  const parts = line.split(";").map((p) => p.trim());
  if (parts.length < 5) return null;
  const code = parts[0];
  if (!/^[A-Z][A-Z0-9]{2,}$/.test(code)) return null;
  const tail = (m.tail ?? "").trim().toUpperCase();
  const hasAnchor = parts.some(
    (p) => HEADER_DATETIME.test(p) || (tail !== "" && p.toUpperCase() === tail)
  );
  if (!hasAnchor) return null;
  const fields: ParsedField[] = [];
  let unnamed = 0;
  for (const p of parts.slice(1)) {
    if (p === "") continue;
    if (HEADER_DATETIME.test(p)) {
      fields.push({ name: "Fecha y hora del informe", value: `${p} UTC` });
    } else if (/_/.test(p) || /\d+\.\d+\.\d+/.test(p)) {
      fields.push({ name: "Versión del sistema", value: p });
    } else if (
      tail !== "" &&
      p.toUpperCase() === tail
    ) {
      fields.push({ name: "Matrícula", value: p });
    } else if (/^[A-Z]{1,2}-?[A-Z0-9]{4,6}$/.test(p) && /[A-Z]/.test(p) && /\d/.test(p)) {
      fields.push({ name: "Matrícula", value: p });
    } else {
      unnamed += 1;
      fields.push({
        name: unnamed === 1 ? "Código" : unnamed === 2 ? "Referencia" : "Valor",
        value: p,
      });
    }
  }
  return { code, fields };
}

function aggregateEvents(events: EventRecord[]): { fields: ParsedField[]; summary: string } {
  const byType = new Map<string, number>();
  const codes: string[] = [];
  for (const e of events) {
    byType.set(e.type, (byType.get(e.type) ?? 0) + 1);
    if (!codes.includes(e.code)) codes.push(e.code);
  }
  const times = events.map((e) => e.time).sort();
  const detalle = [...byType.entries()].map(([t, n]) => `${n} tipo ${t}`).join(", ");
  const fields: ParsedField[] = [
    { name: "Registros", value: `${events.length} (${detalle})` },
    {
      name: "Códigos",
      value: codes.length > 12 ? `${codes.slice(0, 12).join(", ")} y ${codes.length - 12} más` : codes.join(", "),
    },
    { name: "Ventana de eventos", value: `${times[0]} a ${times[times.length - 1]} UTC` },
  ];
  return {
    fields,
    summary:
      `Informe con ${events.length} registros de eventos entre las ${times[0]} y las ${times[times.length - 1]} UTC. ` +
      "Es un formato propietario del sistema del avión: los códigos no tienen un significado público.",
  };
}

// Cuerpo con punto y coma: informe completo (con cabecera),
// fragmento de uno (bloque suelto, llega cortado) o un unico
// registro. Devuelve null si el cuerpo no tiene esa forma.
function parseSemicolonBody(
  text: string,
  m: AcarsMessage
): { kind: AcarsKind; title: string; fields: ParsedField[]; summary: string | null } | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "");
  if (lines.length === 0) return null;
  const events = lines.map(parseEventLine).filter((e): e is EventRecord => e !== null);
  const header = events.length < lines.length || lines.length > 1 ? parseHeaderLine(lines[0], m) : null;

  if (!header && events.length === 0) return null;

  if (!header && events.length === 1 && lines.length === 1) {
    const e = events[0];
    return {
      kind: "informe",
      title: "Registro de evento (formato propietario)",
      fields: [
        { name: "Tipo de registro", value: e.type },
        { name: "Código", value: e.code },
        { name: "Indicador", value: e.flag },
        { name: "Hora del evento", value: `${e.time} UTC` },
        { name: "Secuencia", value: e.seq },
      ],
      summary:
        "Registro suelto de un informe con formato propietario del sistema del avión; puede ser un bloque de un mensaje más largo.",
    };
  }

  const agg = events.length > 0 ? aggregateEvents(events) : null;
  if (header) {
    return {
      kind: "informe",
      title: `Informe ${header.code} (registro de eventos)`,
      fields: [...header.fields, ...(agg?.fields ?? [])],
      summary: agg?.summary ?? null,
    };
  }
  return {
    kind: "informe",
    title: "Informe estructurado (fragmento)",
    fields: agg?.fields ?? [],
    summary: agg
      ? `${agg.summary} Este mensaje es un fragmento: el informe completo llega en varios bloques.`
      : null,
  };
}

const OOOI_TOKEN = /(?:^|[\s;\/])(OUT|OFF|ON|IN)\s*[:=]?\s*(\d{2})(\d{2})\b/g;
const OOOI_NAME: Record<string, string> = {
  OUT: "OUT (salida de puerta)",
  OFF: "OFF (despegue)",
  ON: "ON (aterrizaje)",
  IN: "IN (llegada a puerta)",
};

function scanOooi(text: string): { fields: ParsedField[]; oooi: ParsedAcars["oooi"] } {
  const found = new Map<string, string>();
  for (const mm of text.matchAll(OOOI_TOKEN)) {
    if (!found.has(mm[1])) found.set(mm[1], `${mm[2]}:${mm[3]}`);
  }
  const fields: ParsedField[] = [];
  const oooi: NonNullable<ParsedAcars["oooi"]> = {};
  for (const key of ["OUT", "OFF", "ON", "IN"] as const) {
    const v = found.get(key);
    if (v) {
      fields.push({ name: OOOI_NAME[key], value: `${v} UTC` });
      oooi[key.toLowerCase() as "out" | "off" | "on" | "in"] = v;
    }
  }
  return { fields, oooi: fields.length > 0 ? oooi : null };
}

// Posicion en el texto: formato compacto N3851.2/W07727.3 o decimal
// con coma. Devuelve grados decimales.
function scanTextPosition(text: string): ParsedPosition | null {
  const compact = text.match(/\b([NS])(\d{2})(\d{2}\.\d)\/([EW])(\d{3})(\d{2}\.\d)\b/);
  if (compact) {
    const lat = (Number(compact[2]) + Number(compact[3]) / 60) * (compact[1] === "S" ? -1 : 1);
    const lon = (Number(compact[5]) + Number(compact[6]) / 60) * (compact[4] === "W" ? -1 : 1);
    return { lat, lon, altFt: null };
  }
  const dec = text.match(/(-?\d{1,2}\.\d{3,})\s*,\s*(-?\d{1,3}\.\d{3,})/);
  if (dec) {
    const lat = Number(dec[1]);
    const lon = Number(dec[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return { lat, lon, altFt: null };
  }
  return null;
}

const METAR_LIKE = /\bMETAR\b|\bSPECI\b|^[A-Z]{4} \d{6}Z \d{3}\d{2}(G\d{2})?KT/m;

// Fase 35: cache por identidad del mensaje. El parseo es puro y el
// resultado inmutable para el consumidor (la ficha solo lo lee), pero
// la lista ACARS de la ficha se re-renderiza con cada poll y cada
// tick ajeno a ella: sin cache, los hasta 100 mensajes se volvian a
// parsear enteros en cada re-render. Con WeakMap por objeto mensaje,
// el mismo objeto devuelve EL MISMO resultado y la entrada muere con
// el mensaje. Los mensajes que llegan del fetch son objetos estables
// mientras vive la respuesta en el estado de React.
const parseCache = new WeakMap<AcarsMessage, ParsedAcars>();

export function parseAcarsMessage(m: AcarsMessage): ParsedAcars {
  const hit = parseCache.get(m);
  if (hit) return hit;
  const out = parseAcarsMessageUncached(m);
  parseCache.set(m, out);
  return out;
}

function parseAcarsMessageUncached(m: AcarsMessage): ParsedAcars {
  // Las etiquetas son en mayusculas, salvo las especiales de enlace
  // "_d"/"_j", que la convencion escribe en minuscula: se conserva
  // el original y se prueba tambien la forma en mayusculas.
  const label = (m.label ?? "").trim();
  const labelUp = label.toUpperCase();
  const rawText = (m.text ?? "").trim();
  const decodedText = (m.decodedText ?? "").trim();
  const text = rawText || decodedText;

  const fields: ParsedField[] = [];
  let position = payloadPosition(m);
  if (position) {
    fields.push({ name: "Posición", value: formatLatLon(position) });
    if (position.altFt !== null) fields.push({ name: "Altitud", value: `${position.altFt} ft` });
  }
  if (m.departingAirport) fields.push({ name: "Origen (mensaje)", value: m.departingAirport });
  if (m.destinationAirport) fields.push({ name: "Destino (mensaje)", value: m.destinationAirport });
  const det = detailsFields(m);
  fields.push(...det);
  const cpdlcDecoded = det.some((f) => /CPDLC/i.test(f.value));

  const done = (
    kind: AcarsKind,
    title: string,
    summary: string | null,
    extra: Partial<ParsedAcars> = {}
  ): ParsedAcars => ({
    kind,
    kindName: KIND_LABEL[kind].chip,
    title,
    fields: extra.fields ?? fields,
    summary,
    position,
    oooi: extra.oooi ?? null,
  });

  // Sin etiqueta: trama de enlace (VDL2) o frame suelto. Si
  // Airframes lo resume (handoff con posicion, AVLC), eso manda.
  if (!label) {
    const s = informativeSummary(m);
    const kindRaw = m.details?.kind ?? null;
    const title =
      kindRaw === "Handoff Initiation"
        ? "Inicio de traspaso de estación (handoff)"
        : kindRaw === "Handoff Response"
          ? "Respuesta de traspaso de estación (handoff)"
          : kindRaw === "AVLC Receive Ready"
            ? "Trama AVLC: listo para recibir"
            : (kindRaw ?? s ?? "Trama de enlace (sin mensaje ACARS)");
    // El resumen de Airframes solo suma en los handoff (trae la
    // posicion y el destino); en el resto repite el titulo.
    return done("enlace", title, kindRaw?.startsWith("Handoff") ? s : null);
  }

  // Cuerpos estructurados con punto y coma (informes de sistema):
  // van primero porque su forma es inconfundible y el detector de
  // texto ilegible los marcaria mal por la cantidad de ";".
  const semi = text ? parseSemicolonBody(text, m) : null;
  if (semi) {
    return done(semi.kind, semi.title, semi.summary, { fields: [...fields, ...semi.fields] });
  }

  // Familia cifrada (41/42/44 con cuerpo ilegible) y la 44 en claro,
  // que segun las referencias trae OOOI y posicion. En la 44 el
  // cifrado se detecta por falta de palabras en claro, no por
  // proporcion de letras (el alfabeto sustituto es casi todo letras).
  const garbled = text !== "" && isGarbledText(text);
  const ciphered =
    text !== "" &&
    ((labelUp === "44" && !looksLikePlainText(text)) ||
      (garbled && (labelUp === "41" || labelUp === "42" || labelUp === "44" || !labelInfo(label))));
  if (ciphered) {
    return done(
      "cifrado",
      `Mensaje cifrado (etiqueta ${label})`,
      "El contenido viene cifrado con un cifrado propietario (documentado en la literatura de seguridad de ACARS) y no se puede leer sin la clave. Debajo de ese cifrado suele haber informes de estado del avión."
    );
  }
  if (labelUp === "44") {
    const oooi = scanOooi(text);
    return done("posicion", "Informe de estado (OOOI y posición)", text || null, {
      fields: [...fields, ...oooi.fields],
      oooi: oooi.oooi,
    });
  }

  const info = labelInfo(label);
  let kind: AcarsKind = info?.kind ?? "desconocido";
  let title = info ? info.name : `Etiqueta ${label} (sin decodificar)`;

  // H1 que Airframes ya identifico como CPDLC (ARINC 622).
  if (labelUp === "H1" && cpdlcDecoded) {
    kind = "cpdlc";
    title = "Mensaje CPDLC (ARINC 622)";
  }

  // Enriquecimiento por contenido: OOOI, posicion y METAR cuando
  // el texto los trae en claro.
  const oooi = text ? scanOooi(text) : { fields: [], oooi: null };
  if (oooi.fields.length > 0) fields.push(...oooi.fields);
  if (!position && text) {
    const tp = scanTextPosition(text);
    if (tp) {
      position = tp;
      fields.push({ name: "Posición", value: formatLatLon(tp) });
    }
  }
  if (text && METAR_LIKE.test(text) && (kind === "fms" || kind === "desconocido" || kind === "texto-libre")) {
    kind = "meteo";
    title = "Meteorología (METAR)";
  }
  // Etiqueta desconocida con texto legible: el titulo sigue siendo
  // el honesto ("sin decodificar") y el texto pasa como resumen.

  // Resumen: el decodificado de Airframes si difiere del crudo; si
  // no, el propio texto cuando es legible (pasa tal cual).
  let summary: string | null = null;
  if (decodedText && decodedText !== rawText) summary = decodedText;
  else if (text && !garbled) summary = text.length > 600 ? `${text.slice(0, 600)}…` : text;

  return done(kind, title, summary, { oooi: oooi.oooi });
}

export interface AcarsFlightSummary {
  total: number;
  byKind: { kind: AcarsKind; name: string; count: number }[];
  oooi: { out?: string; off?: string; on?: string; in?: string } | null;
  lastPosition: { lat: number; lon: number; altFt: number | null; at: string | null } | null;
}

// Cabecera por vuelo: conteo por tipo, tiempos OOOI si alguno se
// pudo leer y la ultima posicion conocida. Los mensajes llegan
// del mas nuevo al mas viejo: para OOOI manda el mas viejo que lo
// trae (el evento ocurre una vez), para la posicion el mas nuevo.
export function summarizeAcarsFlight(messages: AcarsMessage[]): AcarsFlightSummary | null {
  if (messages.length === 0) return null;
  const counts = new Map<AcarsKind, number>();
  const parsed = messages.map((m) => parseAcarsMessage(m));
  for (const p of parsed) counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1);
  const byKind = [...counts.entries()]
    .map(([kind, count]) => ({ kind, name: KIND_LABEL[kind].conteo, count }))
    .sort((a, b) => b.count - a.count);

  const oooi: NonNullable<AcarsFlightSummary["oooi"]> = {};
  for (const p of [...parsed].reverse()) {
    if (!p.oooi) continue;
    if (p.oooi.out && !oooi.out) oooi.out = p.oooi.out;
    if (p.oooi.off && !oooi.off) oooi.off = p.oooi.off;
    if (p.oooi.on && !oooi.on) oooi.on = p.oooi.on;
    if (p.oooi.in && !oooi.in) oooi.in = p.oooi.in;
  }

  let lastPosition: AcarsFlightSummary["lastPosition"] = null;
  for (let i = 0; i < messages.length; i++) {
    if (parsed[i].position) {
      lastPosition = { ...parsed[i].position!, at: messages[i].timestamp };
      break;
    }
  }

  return {
    total: messages.length,
    byKind,
    oooi: Object.keys(oooi).length > 0 ? oooi : null,
    lastPosition,
  };
}
