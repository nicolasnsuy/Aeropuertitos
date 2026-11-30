// Baja la suscripcion NASR de 28 dias de la FAA (publica, sin clave) y extrae
// la iluminacion de pistas de un aeropuerto desde APT_RWY.csv y APT_RWY_END.csv.
// Salida: web/public/geometry/<ICAO>-nasr.json
//   { icao, iata, source, effectiveDate, generatedAt,
//     runways: [{ id, lengthFt, widthFt, edgeLights,
//                 ends: [{ end, edgeLightsEnd, centerline, tdz, als, reil, vgsi, ils }] }] }
// Uso: node scripts/fetch-nasr.mjs KIAD   (el ARPT_ID NASR es el IATA, sin la K)
// Requiere `unzip` o `python3` en el sistema para abrir el zip de la FAA.
import { writeFile, mkdir, readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const AIRPORTS = {
  KIAD: { arptId: "IAD" },
  KSFO: { arptId: "SFO" },
  KDCA: { arptId: "DCA" },
};

const icao = (process.argv[2] || "KIAD").toUpperCase();
const cfg = AIRPORTS[icao];
if (!cfg) {
  console.error(`No hay ARPT_ID NASR cargado para ${icao}. Agregalo en scripts/fetch-nasr.mjs`);
  process.exit(1);
}

// Parser CSV minimo (comillas dobles, comas dentro de comillas).
function parseCsv(text) {
  const rows = [];
  let row = [], field = "", inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else if (c === '"') inQ = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n") { row.push(field); field = ""; rows.push(row); row = []; }
    else if (c !== "\r") field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1).filter((r) => r.length > 1).map((r) => {
    const o = {};
    header.forEach((h, i) => { o[h] = (r[i] ?? "").trim(); });
    return o;
  });
}

function extractZipMember(zipPath, member) {
  try {
    return execFileSync("unzip", ["-p", zipPath, member], { maxBuffer: 64 * 1024 * 1024 }).toString("utf8");
  } catch {
    return execFileSync("python3", ["-c",
      "import sys,zipfile; sys.stdout.write(zipfile.ZipFile(sys.argv[1]).read(sys.argv[2]).decode('utf-8','replace'))",
      zipPath, member], { maxBuffer: 64 * 1024 * 1024 }).toString("utf8");
  }
}

// 1) Pagina indice de la suscripcion -> link al APT_CSV.zip vigente
console.log("Buscando la suscripcion NASR vigente en faa.gov...");
const indexRes = await fetch("https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/", {
  headers: { "User-Agent": "Aeropuertitos/0.2 (uso interno)" },
});
if (!indexRes.ok) throw new Error(`Indice NASR HTTP ${indexRes.status}`);
const indexHtml = await indexRes.text();
const dateLinks = [...indexHtml.matchAll(/NASR_Subscription\/(\d{4}-\d{2}-\d{2})/g)].map((m) => m[1]);
const effDate = [...new Set(dateLinks)].sort().at(-1);
if (!effDate) throw new Error("No se encontro fecha de suscripcion NASR");
const datePageRes = await fetch(`https://www.faa.gov/air_traffic/flight_info/aeronav/aero_data/NASR_Subscription/${effDate}/`, {
  headers: { "User-Agent": "Aeropuertitos/0.2 (uso interno)" },
});
const dateHtml = await datePageRes.text();
const aptZipUrl = [...dateHtml.matchAll(/href="(https:\/\/nfdc\.faa\.gov\/[^"]*APT_CSV\.zip)"/g)][0]?.[1];
if (!aptZipUrl) throw new Error("No se encontro el link APT_CSV.zip");

// 2) Descarga del zip APT (unos 8 MB)
console.log(`Descargando ${aptZipUrl} ...`);
const zipRes = await fetch(aptZipUrl, { headers: { "User-Agent": "Aeropuertitos/0.2 (uso interno)" } });
if (!zipRes.ok) throw new Error(`APT_CSV HTTP ${zipRes.status}`);
const zipPath = path.join(os.tmpdir(), `nasr-apt-${effDate}.zip`);
await writeFile(zipPath, Buffer.from(await zipRes.arrayBuffer()));

// 3) Extraccion para el aeropuerto
const rwyRows = parseCsv(extractZipMember(zipPath, "APT_RWY.csv")).filter((r) => r.ARPT_ID === cfg.arptId);
const endRows = parseCsv(extractZipMember(zipPath, "APT_RWY_END.csv")).filter((r) => r.ARPT_ID === cfg.arptId);
if (!rwyRows.length) throw new Error(`Sin filas APT_RWY para ${cfg.arptId}`);

const EDGE = { HIGH: "HIRL", MED: "MIRL", LOW: "LIRL" };
const runways = rwyRows.map((r) => {
  const ends = endRows
    .filter((e) => e.RWY_ID === r.RWY_ID)
    .map((e) => ({
      end: e.RWY_END_ID,
      centerline: e.CNTRLN_LGTS_AVBL_FLAG === "Y",
      tdz: e.TDZ_LGT_AVBL_FLAG === "Y",
      edgeLightsEnd: e.RWY_END_LGTS_FLAG === "Y" ? true : null,
      als: e.APCH_LGT_SYSTEM_CODE || null, // ALSF2, MALSR, etc.
      reil: null, // APT_RWY_END no publica REIL (vive en el archivo ILS de NASR)
      vgsi: e.VGSI_CODE || null, // P4L / P4R = PAPI de 4 luces, V.. = VASI
      ils: e.ILS_TYPE || null,
    }));
  return {
    id: r.RWY_ID,
    lengthFt: Number(r.RWY_LEN) || null,
    widthFt: Number(r.RWY_WIDTH) || null,
    edgeLights: EDGE[r.RWY_LGT_CODE] || r.RWY_LGT_CODE || null,
    ends,
  };
});

const out = {
  icao,
  iata: cfg.arptId,
  source: `FAA NASR 28-day subscription, APT_CSV effective ${effDate} (${aptZipUrl})`,
  effectiveDate: effDate,
  generatedAt: new Date().toISOString(),
  runways,
};

const outDir = path.join(__dirname, "..", "web", "public", "geometry");
await mkdir(outDir, { recursive: true });
const outFile = path.join(outDir, `${icao}-nasr.json`);
await writeFile(outFile, JSON.stringify(out, null, 1));
console.log(`Escrito ${outFile}: ${runways.length} pistas, ${runways.reduce((s, r) => s + r.ends.length, 0)} cabeceras`);
for (const r of runways) console.log(` ${r.id}: borde ${r.edgeLights}, extremos ${r.ends.map((e) => `${e.end}(CL=${e.centerline},TDZ=${e.tdz},ALS=${e.als},VGSI=${e.vgsi})`).join(" ")}`);
// Deja una copia de los CSV crudos fuera del repo para depurar (no se commitea).
await writeFile(path.join(os.tmpdir(), `nasr-${icao}.json`), JSON.stringify(out, null, 1)).catch(() => {});
