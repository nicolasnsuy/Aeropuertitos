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
import { getLang, type Lang } from "./i18n";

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

// Fase 37: los mismos nombres en ingles (el conteo en ingles es el
// sustantivo pelado: la frase la arma la UI como "N messages: ...").
export const KIND_LABEL_EN: Record<AcarsKind, { chip: string; conteo: string }> = {
  enlace: { chip: "Link", conteo: "link" },
  oooi: { chip: "OOOI", conteo: "OOOI times" },
  posicion: { chip: "Position", conteo: "position" },
  meteo: { chip: "Weather", conteo: "weather" },
  atis: { chip: "ATIS", conteo: "ATIS" },
  motor: { chip: "Engine", conteo: "engine" },
  mantenimiento: { chip: "Maintenance", conteo: "maintenance" },
  cpdlc: { chip: "CPDLC", conteo: "CPDLC" },
  carga: { chip: "Load", conteo: "load" },
  "texto-libre": { chip: "Free text", conteo: "free text" },
  fms: { chip: "FMS", conteo: "FMS/terminal" },
  informe: { chip: "Report", conteo: "structured reports" },
  cifrado: { chip: "Encrypted", conteo: "encrypted" },
  sistema: { chip: "System", conteo: "system" },
  desconocido: { chip: "Not decoded", conteo: "not decoded" },
};

export function kindLabels(kind: AcarsKind, lang: Lang): { chip: string; conteo: string } {
  return lang === "en" ? KIND_LABEL_EN[kind] : KIND_LABEL[kind];
}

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

// Fase 37: el mismo diccionario en ingles. Mismas claves y mismos
// kinds que ACARS_LABELS (el test de completitud lo verifica).
export const ACARS_LABELS_EN: Record<string, LabelInfo> = {
  _d: { kind: "enlace", name: "General response, no information" },
  _j: { kind: "enlace", name: "No information to transmit" },
  SQ: { kind: "enlace", name: "Ground station squitter" },
  Q0: { kind: "enlace", name: "Link test" },
  F3: { kind: "enlace", name: "Dedicated transceiver advisory" },
  SA: { kind: "enlace", name: "Media advisory (link change)" },
  Q1: { kind: "oooi", name: "Departure/arrival and ETA" },
  Q2: { kind: "oooi", name: "ETA report" },
  Q7: { kind: "oooi", name: "Delay message" },
  QA: { kind: "oooi", name: "Off-block and fuel (OUT)" },
  QB: { kind: "oooi", name: "Takeoff (OFF)" },
  QC: { kind: "oooi", name: "Landing (ON)" },
  QD: { kind: "oooi", name: "On-block and fuel (IN)" },
  QE: { kind: "oooi", name: "OUT and fuel, with destination" },
  QF: { kind: "oooi", name: "OFF, with destination" },
  QG: { kind: "oooi", name: "OUT / return to gate" },
  M1: { kind: "oooi", name: "IATA movement: departure" },
  M2: { kind: "oooi", name: "IATA movement: arrival" },
  M3: { kind: "oooi", name: "IATA movement: return to ramp" },
  M4: { kind: "oooi", name: "IATA movement: flight return" },
  "5Y": { kind: "oooi", name: "ETA revision" },
  "5R": { kind: "posicion", name: "Position report (AEP)" },
  "57": { kind: "posicion", name: "Position report (alternate AEP)" },
  B5: { kind: "posicion", name: "Position report (on request)" },
  "2S": { kind: "meteo", name: "Weather request" },
  "2U": { kind: "meteo", name: "Weather" },
  "41": { kind: "meteo", name: "Weather request (WXR)" },
  "5U": { kind: "meteo", name: "Weather request (WXR)" },
  H2: { kind: "meteo", name: "Meteorological report command" },
  "5D": { kind: "atis", name: "ATIS request" },
  A9: { kind: "atis", name: "ATIS information delivery" },
  A0: { kind: "atis", name: "ATIS facilities notification (AFN)" },
  B9: { kind: "atis", name: "Flight plan receipt / ATIS request" },
  "7A": { kind: "motor", name: "Engine data (ENG)" },
  A1: { kind: "cpdlc", name: "Oceanic clearance (CLX)" },
  A2: { kind: "cpdlc", name: "Departure clearance (CLD)" },
  A3: { kind: "cpdlc", name: "Departure clearance (delivery)" },
  A4: { kind: "cpdlc", name: "Clearance acknowledgment (PDC)" },
  A5: { kind: "cpdlc", name: "Position report request (RPR)" },
  A6: { kind: "cpdlc", name: "ADS report request (RAR)" },
  A7: { kind: "cpdlc", name: "Free text to the aircraft (FTU)" },
  B1: { kind: "cpdlc", name: "Oceanic clearance request" },
  B2: { kind: "cpdlc", name: "Oceanic repeat request" },
  B3: { kind: "cpdlc", name: "Departure clearance request" },
  B4: { kind: "cpdlc", name: "Departure clearance acknowledgment" },
  B6: { kind: "cpdlc", name: "ADS report (response)" },
  B7: { kind: "cpdlc", name: "Free text (response)" },
  B8: { kind: "cpdlc", name: "Departure slot request" },
  RA: { kind: "cpdlc", name: "Data transmit command (RPR)" },
  "4M": { kind: "carga", name: "Load information" },
  "51": { kind: "sistema", name: "GMT time response" },
  "52": { kind: "sistema", name: "UTC time request (AGM)" },
  "54": { kind: "sistema", name: "Voice contact request" },
  "5P": { kind: "sistema", name: "Temporary ACARS suspension" },
  "5Z": { kind: "sistema", name: "Airline-designated downlink (AGM)" },
  Q3: { kind: "sistema", name: "Clock update" },
  Q4: { kind: "sistema", name: "Voice circuit busy" },
  Q5: { kind: "sistema", name: "Uplink not processable" },
  Q6: { kind: "sistema", name: "Voice to data changeover" },
  HX: { kind: "sistema", name: "Uplink not delivered (REJ)" },
  C0: { kind: "sistema", name: "Message to the cockpit printers" },
  CA: { kind: "sistema", name: "Printer: error" },
  CB: { kind: "sistema", name: "Printer: busy" },
  CC: { kind: "sistema", name: "Printer: local mode" },
  CD: { kind: "sistema", name: "Printer: out of paper" },
  CE: { kind: "sistema", name: "Printer: buffer full" },
  CF: { kind: "sistema", name: "Printer: reserved status" },
  "7B": { kind: "texto-libre", name: "Miscellaneous crew message (ABM)" },
  H1: { kind: "fms", name: "Terminal / FMS message" },
};

// Etiquetas 80-89: downlinks dirigidos, especificos de aerolinea
// segun la tabla ARINC; sin nombre publico mas fino que ese.
function labelInfo(label: string, lang: Lang = getLang()): LabelInfo | null {
  const dict = lang === "en" ? ACARS_LABELS_EN : ACARS_LABELS;
  const direct = dict[label] ?? dict[label.toUpperCase()];
  if (direct) return direct;
  if (/^8[0-9]$/.test(label)) {
    return {
      kind: "desconocido",
      name:
        lang === "en"
          ? "Directed downlink, airline-specific"
          : "Downlink dirigido, específico de aerolínea",
    };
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

function detailsFields(m: AcarsMessage, lang: Lang = getLang()): ParsedField[] {
  const out: ParsedField[] = [];
  for (const f of m.details?.fields ?? []) {
    if (DETAIL_DROP.has(f.label)) continue;
    // Si el payload ya trae la posicion o el destino como campos
    // propios, el de details es el mismo dato repetido.
    if (f.label === "Aircraft location" && payloadPosition(m)) continue;
    if (f.label === "Destination airport" && m.destinationAirport) continue;
    // Fase 37: los nombres de Airframes ya vienen en ingles; en
    // espanol se traducen los conocidos, en ingles pasan tal cual.
    out.push({ name: lang === "en" ? f.label : DETAIL_NAME[f.label] ?? f.label, value: f.value });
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
// Fase 37: nombres de campos del parser por idioma. Las cadenas es
// son las de siempre (byte-identicas); las en son la traduccion.
const FIELD_NAME = {
  reportDateTime: { es: "Fecha y hora del informe", en: "Report date and time" },
  systemVersion: { es: "Versión del sistema", en: "System version" },
  registration: { es: "Matrícula", en: "Registration" },
  code: { es: "Código", en: "Code" },
  reference: { es: "Referencia", en: "Reference" },
  value: { es: "Valor", en: "Value" },
  position: { es: "Posición", en: "Position" },
  altitude: { es: "Altitud", en: "Altitude" },
  originMsg: { es: "Origen (mensaje)", en: "Origin (message)" },
  destMsg: { es: "Destino (mensaje)", en: "Destination (message)" },
  records: { es: "Registros", en: "Records" },
  codes: { es: "Códigos", en: "Codes" },
  eventWindow: { es: "Ventana de eventos", en: "Event window" },
  recordType: { es: "Tipo de registro", en: "Record type" },
  flag: { es: "Indicador", en: "Flag" },
  eventTime: { es: "Hora del evento", en: "Event time" },
  sequence: { es: "Secuencia", en: "Sequence" },
} as const;

type FieldKey = keyof typeof FIELD_NAME;

function fname(key: FieldKey, lang: Lang): string {
  return FIELD_NAME[key][lang];
}

function parseHeaderLine(
  line: string,
  m: AcarsMessage,
  lang: Lang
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
      fields.push({ name: fname("reportDateTime", lang), value: `${p} UTC` });
    } else if (/_/.test(p) || /\d+\.\d+\.\d+/.test(p)) {
      fields.push({ name: fname("systemVersion", lang), value: p });
    } else if (
      tail !== "" &&
      p.toUpperCase() === tail
    ) {
      fields.push({ name: fname("registration", lang), value: p });
    } else if (/^[A-Z]{1,2}-?[A-Z0-9]{4,6}$/.test(p) && /[A-Z]/.test(p) && /\d/.test(p)) {
      fields.push({ name: fname("registration", lang), value: p });
    } else {
      unnamed += 1;
      fields.push({
        name: fname(unnamed === 1 ? "code" : unnamed === 2 ? "reference" : "value", lang),
        value: p,
      });
    }
  }
  return { code, fields };
}

function aggregateEvents(
  events: EventRecord[],
  lang: Lang
): { fields: ParsedField[]; summary: string } {
  const byType = new Map<string, number>();
  const codes: string[] = [];
  for (const e of events) {
    byType.set(e.type, (byType.get(e.type) ?? 0) + 1);
    if (!codes.includes(e.code)) codes.push(e.code);
  }
  const times = events.map((e) => e.time).sort();
  const detalle = [...byType.entries()]
    .map(([t, n]) => (lang === "en" ? `${n} type ${t}` : `${n} tipo ${t}`))
    .join(", ");
  const fields: ParsedField[] = [
    { name: fname("records", lang), value: `${events.length} (${detalle})` },
    {
      name: fname("codes", lang),
      value:
        codes.length > 12
          ? lang === "en"
            ? `${codes.slice(0, 12).join(", ")} and ${codes.length - 12} more`
            : `${codes.slice(0, 12).join(", ")} y ${codes.length - 12} más`
          : codes.join(", "),
    },
    {
      name: fname("eventWindow", lang),
      value:
        lang === "en"
          ? `${times[0]} to ${times[times.length - 1]} UTC`
          : `${times[0]} a ${times[times.length - 1]} UTC`,
    },
  ];
  return {
    fields,
    summary:
      lang === "en"
        ? `Report with ${events.length} event records between ${times[0]} and ${times[times.length - 1]} UTC. ` +
          "This is a proprietary format of the aircraft's system: the codes have no public meaning."
        : `Informe con ${events.length} registros de eventos entre las ${times[0]} y las ${times[times.length - 1]} UTC. ` +
          "Es un formato propietario del sistema del avión: los códigos no tienen un significado público.",
  };
}

// Cuerpo con punto y coma: informe completo (con cabecera),
// fragmento de uno (bloque suelto, llega cortado) o un unico
// registro. Devuelve null si el cuerpo no tiene esa forma.
function parseSemicolonBody(
  text: string,
  m: AcarsMessage,
  lang: Lang
): { kind: AcarsKind; title: string; fields: ParsedField[]; summary: string | null } | null {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "");
  if (lines.length === 0) return null;
  const events = lines.map(parseEventLine).filter((e): e is EventRecord => e !== null);
  const header = events.length < lines.length || lines.length > 1 ? parseHeaderLine(lines[0], m, lang) : null;

  if (!header && events.length === 0) return null;

  if (!header && events.length === 1 && lines.length === 1) {
    const e = events[0];
    return {
      kind: "informe",
      title:
        lang === "en" ? "Event record (proprietary format)" : "Registro de evento (formato propietario)",
      fields: [
        { name: fname("recordType", lang), value: e.type },
        { name: fname("code", lang), value: e.code },
        { name: fname("flag", lang), value: e.flag },
        { name: fname("eventTime", lang), value: `${e.time} UTC` },
        { name: fname("sequence", lang), value: e.seq },
      ],
      summary:
        lang === "en"
          ? "Loose record from a report in a proprietary format of the aircraft's system; it may be one block of a longer message."
          : "Registro suelto de un informe con formato propietario del sistema del avión; puede ser un bloque de un mensaje más largo.",
    };
  }

  const agg = events.length > 0 ? aggregateEvents(events, lang) : null;
  if (header) {
    return {
      kind: "informe",
      title:
        lang === "en"
          ? `Report ${header.code} (event log)`
          : `Informe ${header.code} (registro de eventos)`,
      fields: [...header.fields, ...(agg?.fields ?? [])],
      summary: agg?.summary ?? null,
    };
  }
  return {
    kind: "informe",
    title: lang === "en" ? "Structured report (fragment)" : "Informe estructurado (fragmento)",
    fields: agg?.fields ?? [],
    summary: agg
      ? lang === "en"
        ? `${agg.summary} This message is a fragment: the full report arrives in several blocks.`
        : `${agg.summary} Este mensaje es un fragmento: el informe completo llega en varios bloques.`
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
const OOOI_NAME_EN: Record<string, string> = {
  OUT: "OUT (off-block)",
  OFF: "OFF (takeoff)",
  ON: "ON (landing)",
  IN: "IN (on-block)",
};

function scanOooi(
  text: string,
  lang: Lang
): { fields: ParsedField[]; oooi: ParsedAcars["oooi"] } {
  const names = lang === "en" ? OOOI_NAME_EN : OOOI_NAME;
  const found = new Map<string, string>();
  for (const mm of text.matchAll(OOOI_TOKEN)) {
    if (!found.has(mm[1])) found.set(mm[1], `${mm[2]}:${mm[3]}`);
  }
  const fields: ParsedField[] = [];
  const oooi: NonNullable<ParsedAcars["oooi"]> = {};
  for (const key of ["OUT", "OFF", "ON", "IN"] as const) {
    const v = found.get(key);
    if (v) {
      fields.push({ name: names[key], value: `${v} UTC` });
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
// Fase 37: la salida del parser esta localizada (nombres de
// etiqueta, de campos, titulos y resumenes), asi que la cache es
// POR IDIOMA: un WeakMap por idioma, misma clave de identidad de
// mensaje. Cambiar el idioma jamas sirve un parseo en el idioma
// anterior: cae en la otra cache y, si esta fria, re-parsea.
const parseCaches: Record<Lang, WeakMap<AcarsMessage, ParsedAcars>> = {
  es: new WeakMap(),
  en: new WeakMap(),
};

export function parseAcarsMessage(m: AcarsMessage, lang: Lang = getLang()): ParsedAcars {
  const cache = parseCaches[lang];
  const hit = cache.get(m);
  if (hit) return hit;
  const out = parseAcarsMessageUncached(m, lang);
  cache.set(m, out);
  return out;
}

function parseAcarsMessageUncached(m: AcarsMessage, lang: Lang): ParsedAcars {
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
    fields.push({ name: fname("position", lang), value: formatLatLon(position) });
    if (position.altFt !== null) fields.push({ name: fname("altitude", lang), value: `${position.altFt} ft` });
  }
  if (m.departingAirport) fields.push({ name: fname("originMsg", lang), value: m.departingAirport });
  if (m.destinationAirport) fields.push({ name: fname("destMsg", lang), value: m.destinationAirport });
  const det = detailsFields(m, lang);
  fields.push(...det);
  const cpdlcDecoded = det.some((f) => /CPDLC/i.test(f.value));

  const done = (
    kind: AcarsKind,
    title: string,
    summary: string | null,
    extra: Partial<ParsedAcars> = {}
  ): ParsedAcars => ({
    kind,
    kindName: kindLabels(kind, lang).chip,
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
        ? lang === "en"
          ? "Station handoff initiation"
          : "Inicio de traspaso de estación (handoff)"
        : kindRaw === "Handoff Response"
          ? lang === "en"
            ? "Station handoff response"
            : "Respuesta de traspaso de estación (handoff)"
          : kindRaw === "AVLC Receive Ready"
            ? lang === "en"
              ? "AVLC frame: receive ready"
              : "Trama AVLC: listo para recibir"
            : (kindRaw ?? s ?? (lang === "en" ? "Link frame (no ACARS message)" : "Trama de enlace (sin mensaje ACARS)"));
    // El resumen de Airframes solo suma en los handoff (trae la
    // posicion y el destino); en el resto repite el titulo.
    return done("enlace", title, kindRaw?.startsWith("Handoff") ? s : null);
  }

  // Cuerpos estructurados con punto y coma (informes de sistema):
  // van primero porque su forma es inconfundible y el detector de
  // texto ilegible los marcaria mal por la cantidad de ";".
  const semi = text ? parseSemicolonBody(text, m, lang) : null;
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
      (garbled && (labelUp === "41" || labelUp === "42" || labelUp === "44" || !labelInfo(label, lang))));
  if (ciphered) {
    return done(
      "cifrado",
      lang === "en" ? `Encrypted message (label ${label})` : `Mensaje cifrado (etiqueta ${label})`,
      lang === "en"
        ? "The content is encrypted with a proprietary cipher (documented in the ACARS security literature) and cannot be read without the key. Under that encryption there are usually aircraft status reports."
        : "El contenido viene cifrado con un cifrado propietario (documentado en la literatura de seguridad de ACARS) y no se puede leer sin la clave. Debajo de ese cifrado suele haber informes de estado del avión."
    );
  }
  if (labelUp === "44") {
    const oooi = scanOooi(text, lang);
    return done(
      "posicion",
      lang === "en" ? "Status report (OOOI and position)" : "Informe de estado (OOOI y posición)",
      text || null,
      {
        fields: [...fields, ...oooi.fields],
        oooi: oooi.oooi,
      }
    );
  }

  const info = labelInfo(label, lang);
  let kind: AcarsKind = info?.kind ?? "desconocido";
  let title = info
    ? info.name
    : lang === "en"
      ? `Label ${label} (not decoded)`
      : `Etiqueta ${label} (sin decodificar)`;

  // H1 que Airframes ya identifico como CPDLC (ARINC 622).
  if (labelUp === "H1" && cpdlcDecoded) {
    kind = "cpdlc";
    title = lang === "en" ? "CPDLC message (ARINC 622)" : "Mensaje CPDLC (ARINC 622)";
  }

  // Enriquecimiento por contenido: OOOI, posicion y METAR cuando
  // el texto los trae en claro.
  const oooi = text ? scanOooi(text, lang) : { fields: [], oooi: null };
  if (oooi.fields.length > 0) fields.push(...oooi.fields);
  if (!position && text) {
    const tp = scanTextPosition(text);
    if (tp) {
      position = tp;
      fields.push({ name: fname("position", lang), value: formatLatLon(tp) });
    }
  }
  if (text && METAR_LIKE.test(text) && (kind === "fms" || kind === "desconocido" || kind === "texto-libre")) {
    kind = "meteo";
    title = lang === "en" ? "Weather (METAR)" : "Meteorología (METAR)";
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
export function summarizeAcarsFlight(
  messages: AcarsMessage[],
  lang: Lang = getLang()
): AcarsFlightSummary | null {
  if (messages.length === 0) return null;
  const counts = new Map<AcarsKind, number>();
  const parsed = messages.map((m) => parseAcarsMessage(m, lang));
  for (const p of parsed) counts.set(p.kind, (counts.get(p.kind) ?? 0) + 1);
  const byKind = [...counts.entries()]
    .map(([kind, count]) => ({ kind, name: kindLabels(kind, lang).conteo, count }))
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
