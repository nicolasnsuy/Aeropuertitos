export interface ParsedAtis {
  code: string | null;
  landing: string[];
  departing: string[];
  windDir: number | null;
  windKt: number | null;
  gustKt: number | null;
  visibilitySm: string | null;
}

function splitRunwayList(raw: string): string[] {
  return raw
    .split(/\s*,\s*|\s+AND\s+/i)
    .map((s) => s.trim().toUpperCase())
    .filter((s) => /^[0-9]{1,2}[LRC]?$/.test(s));
}

// Extrae la lista que sigue a un marcador, soportando formas como:
//  "LNDG RWYS 1, 33" / "LNDG RWY 19L" / "DEPG RWYS 1L, 1R" / "DEPG RWY 30, RWY 1R"
function extractAfter(text: string, marker: RegExp): string[] {
  const m = text.match(marker);
  if (!m || m.index === undefined) return [];
  const rest = text.slice(m.index + m[0].length);
  // Captura tokens de pista separados por coma, con "RWY" opcional antes de cada uno.
  const tokenRe = /^\s*(?:RWY\s*)?([0-9]{1,2}[LRC]?)\s*(,|\.|$)/i;
  const out: string[] = [];
  let s = rest;
  for (let i = 0; i < 8; i++) {
    const t = s.match(tokenRe);
    if (!t) break;
    out.push(t[1].toUpperCase());
    if (t[2] !== ",") break;
    s = s.slice(t[0].length);
  }
  return out;
}

export function parseAtis(datis: string): ParsedAtis {
  const text = (datis || "").toUpperCase();

  const codeMatch = text.match(/ATIS INFO\s+([A-Z])\b/) || text.match(/ATIS\s+([A-Z])\s+\d{4}Z/);
  const code = codeMatch ? codeMatch[1] : null;

  let landing = extractAfter(text, /LNDG\s+RWYS?\b/);
  if (landing.length === 0) landing = extractAfter(text, /LANDING\s+RWYS?\b/);
  if (landing.length === 0) {
    // "ILS/VA APCH RWY 1L, VA APCH RWY 1C" / "APCH RWY 28R" / "APPROACH IN USE ILS RY 31R"
    const apch = new Set<string>();
    const re = /(?:APCH|APPROACH(?:\s+IN\s+USE)?(?:\s+[A-Z/]+)*?)\s+(?:RWY|RY)\s*([0-9]{1,2}[LRC]?)/g;
    let mm: RegExpExecArray | null;
    while ((mm = re.exec(text)) !== null) apch.add(mm[1].toUpperCase());
    const re2 = /(?:ILS|VA|VISUAL|RNAV|GPS)[^.,]*?(?:RWY|RY)\s*([0-9]{1,2}[LRC]?)/g;
    while ((mm = re2.exec(text)) !== null) apch.add(mm[1].toUpperCase());
    landing = [...apch];
  }

  const departing = extractAfter(text, /DEPG\s+RWYS?\b/);

  // Viento y visibilidad del segmento tipo METAR: "32009G17KT 10SM"
  let windDir: number | null = null;
  let windKt: number | null = null;
  let gustKt: number | null = null;
  let visibilitySm: string | null = null;
  const wind = text.match(/\b(\d{3})(\d{2,3})(?:G(\d{2,3}))?KT\b/);
  if (wind) {
    windDir = parseInt(wind[1], 10);
    windKt = parseInt(wind[2], 10);
    gustKt = wind[3] ? parseInt(wind[3], 10) : null;
  }
  const vis = text.match(/\b(\d{1,2}(?:\s\d\/\d)?|\d\/\d)SM\b/);
  if (vis) visibilitySm = vis[1].replace(/\s+/, " ");

  return { code, landing, departing, windDir, windKt, gustKt, visibilitySm };
}
