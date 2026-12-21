import { describe, expect, it, vi } from "vitest";
import type { AcarsMessage } from "./acars";
import {
  ACARS_LABELS,
  isGarbledText,
  parseAcarsMessage,
  summarizeAcarsFlight,
} from "./acarsParse";

// Fixtures con la forma REAL del payload de Airframes (vuelo de
// N720AB, TWY828, inspeccionado en vivo el 2026-12-21), ya pasados
// por el normalizador del server de la Fase 34.
function msg(partial: Partial<AcarsMessage>): AcarsMessage {
  return {
    id: 1,
    timestamp: "2026-12-21T16:53:35.739Z",
    label: null,
    text: null,
    decodedText: null,
    station: null,
    tail: "N720AB",
    flightNumber: "XA720A",
    ...partial,
  };
}

const LINK_DETAILS = {
  kind: "ACARS",
  summary: "ACARS",
  fields: [
    { label: "From", value: "Aircraft A9A38E" },
    { label: "To", value: "Ground station 11142A" },
    { label: "Aircraft status", value: "Airborne" },
    { label: "AVLC frame", value: "I Command" },
    { label: "Noise level", value: "-50.0 dBFS" },
  ],
  position: null,
};

const CURRPT_TEXT = [
  "CURRPT3;042;0062;N720AB      ;12/21/26 16:53:14;F7X_LDI_18.0.2    ;07;1600",
  "F;1065;1;15:07:17;3",
  "M;5270DOOR007;1;15:07:17;3",
  "M;0800GENE001;1;15:07:17;3",
  "F;1065;0;15:11:59;3",
  "M;0800GENE001;0;15:13:13;4",
  "F;1999;1;15:19:44;5",
  "F;1999;0;15:19:50;5",
  "M;0800GENE022;1;16:53:05;7",
].join("\n");

describe("diccionario de etiquetas", () => {
  it("cubre las familias pedidas con nombres en espanol", () => {
    expect(Object.keys(ACARS_LABELS).length).toBeGreaterThanOrEqual(60);
    expect(ACARS_LABELS["Q0"].name).toMatch(/enlace/i);
    expect(ACARS_LABELS["QA"].kind).toBe("oooi");
    expect(ACARS_LABELS["5R"].kind).toBe("posicion");
    expect(ACARS_LABELS["2U"].kind).toBe("meteo");
    expect(ACARS_LABELS["5D"].kind).toBe("atis");
    expect(ACARS_LABELS["7A"].kind).toBe("motor");
    expect(ACARS_LABELS["A1"].kind).toBe("cpdlc");
    expect(ACARS_LABELS["H1"].kind).toBe("fms");
  });

  it("etiqueta desconocida: titulo honesto, sin inventar", () => {
    const p = parseAcarsMessage(msg({ label: "ZZ", text: "HOLA QUE TAL" }));
    expect(p.title).toBe("Etiqueta ZZ (sin decodificar)");
  });

  it("etiquetas 80-89: downlink dirigido de aerolinea", () => {
    const p = parseAcarsMessage(msg({ label: "84", text: "" }));
    expect(p.kind).toBe("desconocido");
    expect(p.title).toMatch(/específico de aerolínea/);
  });
});

describe("enlace", () => {
  it("_d: respuesta general, sin campos de ruido de recepcion", () => {
    const p = parseAcarsMessage(
      msg({
        label: "_d",
        text: "",
        linkDirection: "uplink",
        mode: "2",
        blockId: "X",
        ack: "7",
        frequency: 136.65,
        details: {
          kind: "ACARS",
          summary: "ACARS",
          fields: [
            { label: "From", value: "Ground station 11142A" },
            { label: "To", value: "Aircraft A9A38E" },
            { label: "AVLC frame", value: "I Command" },
            { label: "Noise level", value: "-55.2 dBFS" },
          ],
          position: null,
        },
      })
    );
    expect(p.kind).toBe("enlace");
    expect(p.title).toMatch(/Respuesta general/);
    expect(p.fields).toEqual([]);
    expect(p.summary).toBeNull();
  });

  it("Q0: prueba de enlace; el estado del avion de details si pasa", () => {
    const p = parseAcarsMessage(msg({ label: "Q0", text: "", details: LINK_DETAILS }));
    expect(p.kind).toBe("enlace");
    expect(p.title).toMatch(/Prueba de enlace/);
    expect(p.fields).toEqual([{ name: "Estado del avión", value: "Airborne" }]);
  });

  it("sin etiqueta, AVLC Receive Ready: trama de enlace", () => {
    const p = parseAcarsMessage(
      msg({
        label: null,
        text: "",
        details: {
          kind: "AVLC Receive Ready",
          summary: "AVLC Receive Ready",
          fields: [
            { label: "From", value: "Ground station 11142A" },
            { label: "AVLC frame", value: "S Receive Ready Response" },
            { label: "Noise level", value: "-55.2 dBFS" },
          ],
          position: null,
        },
      })
    );
    expect(p.kind).toBe("enlace");
    expect(p.title).toMatch(/AVLC/);
    expect(p.summary).toBeNull();
  });

  it("sin etiqueta, handoff con posicion: campos de posicion y destino", () => {
    const p = parseAcarsMessage(
      msg({
        label: null,
        text: null,
        latitude: 37.799999,
        longitude: -77.800003,
        altitude: 19000,
        destinationAirport: "KIAD",
        details: {
          kind: "Handoff Initiation",
          summary: "Handoff Initiation · 37.8000, -77.8000 · 19000 ft · to KIAD",
          fields: [
            { label: "Aircraft status", value: "Airborne" },
            { label: "Destination airport", value: "KIAD" },
            { label: "Aircraft location", value: "37.8000, -77.8000 at 19000 ft" },
          ],
          position: { lat: 37.799999, lon: -77.800003, alt: 19000 },
        },
      })
    );
    expect(p.kind).toBe("enlace");
    expect(p.title).toMatch(/traspaso/i);
    expect(p.position).toEqual({ lat: 37.799999, lon: -77.800003, altFt: 19000 });
    const names = p.fields.map((f) => f.name);
    expect(names).toContain("Posición");
    expect(names).toContain("Altitud");
    expect(names.filter((n) => n === "Posición")).toHaveLength(1);
    expect(p.summary).toMatch(/19000 ft/);
  });
});

describe("informe con punto y coma (la captura de N720AB)", () => {
  it("las filas sueltas de la captura se parsean campo por campo", () => {
    const f = parseAcarsMessage(msg({ label: "H1", text: "F;1065;0;15:11:59;3" }));
    expect(f.kind).toBe("informe");
    expect(f.fields).toEqual([
      { name: "Tipo de registro", value: "F" },
      { name: "Código", value: "1065" },
      { name: "Indicador", value: "0" },
      { name: "Hora del evento", value: "15:11:59 UTC" },
      { name: "Secuencia", value: "3" },
    ]);
    const m = parseAcarsMessage(msg({ label: "H1", text: "M;0800GENE001;0;15:13:13;4" }));
    expect(m.fields[1]).toEqual({ name: "Código", value: "0800GENE001" });
    expect(m.fields[3]).toEqual({ name: "Hora del evento", value: "15:13:13 UTC" });
  });

  it("CURRPT completo: cabecera con nombres neutros y agregado de eventos", () => {
    const p = parseAcarsMessage(msg({ label: "H1", text: CURRPT_TEXT, details: LINK_DETAILS }));
    expect(p.kind).toBe("informe");
    expect(p.title).toBe("Informe CURRPT3 (registro de eventos)");
    const byName = new Map(p.fields.map((f) => [f.name, f.value]));
    expect(byName.get("Matrícula")).toBe("N720AB");
    expect(byName.get("Fecha y hora del informe")).toBe("12/21/26 16:53:14 UTC");
    expect(byName.get("Versión del sistema")).toBe("F7X_LDI_18.0.2");
    expect(byName.get("Código")).toBe("042");
    expect(byName.get("Referencia")).toBe("0062");
    expect(byName.get("Registros")).toBe("8 (4 tipo F, 4 tipo M)");
    expect(byName.get("Ventana de eventos")).toBe("15:07:17 a 16:53:05 UTC");
    expect(byName.get("Códigos")).toContain("0800GENE001");
    expect(p.summary).toMatch(/formato propietario/);
    // Nada de semantica inventada para los codigos del operador.
    expect(p.summary).not.toMatch(/GENE|DOOR/);
  });

  it("fragmento sin cabecera: se presenta como fragmento y parsea sus registros", () => {
    const frag = [
      ":44:28;6",
      "F;1999;0;15:44:31;6",
      "F;1999;1;16:14:33;6",
      "F;1999;0;16:14:40;6",
      "M;0800G",
    ].join("\n");
    const p = parseAcarsMessage(msg({ label: "H1", text: frag }));
    expect(p.kind).toBe("informe");
    expect(p.title).toMatch(/fragmento/i);
    const byName = new Map(p.fields.map((f) => [f.name, f.value]));
    expect(byName.get("Registros")).toBe("3 (3 tipo F)");
    expect(p.summary).toMatch(/fragmento/);
  });
});

describe("familia cifrada y otros cuerpos", () => {
  it("etiqueta 44 ilegible: cifrado, sin fingir lectura", () => {
    const text = "06cE5g 7MC()`)Dg((C:.7.9C73Saa73sx17.  .7.f9:7.(g 7fg,g;";
    expect(isGarbledText(text)).toBe(true);
    const p = parseAcarsMessage(msg({ label: "44", text, details: LINK_DETAILS }));
    expect(p.kind).toBe("cifrado");
    expect(p.summary).toMatch(/cifrado/);
    expect(p.summary).not.toBe(text);
  });

  it("etiqueta 44 cifrada con alfabeto de letras: tambien se detecta", () => {
    // Muestras reales del mismo vuelo: el cifrado por sustitucion
    // tiene proporcion alta de letras y engaña al detector simple.
    for (const text of [
      "03m0>x(qL(etDVfxPV-JtqtD9q.1!!q.Ow&qt((tqtDt9qtPxJqtxJ$V",
      "011*4l~b_~qALqnlq?SEqbAL(bdGyIbdC\\\\bA~~AblS~AblS'~bL(OA0",
    ]) {
      const p = parseAcarsMessage(msg({ label: "44", text }));
      expect(p.kind).toBe("cifrado");
    }
  });

  it("B9: nombre ATIS y el texto pasa tal cual", () => {
    const p = parseAcarsMessage(msg({ label: "B9", text: "/KFLL.TI2/000KFLLA12AE" }));
    expect(p.kind).toBe("atis");
    expect(p.summary).toBe("/KFLL.TI2/000KFLLA12AE");
  });

  it("H1 identificado por Airframes como CPDLC: manda la decodificacion", () => {
    const p = parseAcarsMessage(
      msg({
        label: "H1",
        text: "USADCXA.AT1.N720AB64930BCE007B34",
        details: {
          kind: "ACARS",
          summary: "ACARS",
          fields: [
            { label: "ARINC 622 ground address", value: "USADCXA" },
            { label: "Decoded application", value: "ARINC 622 CPDLC" },
          ],
          position: null,
        },
      })
    );
    expect(p.kind).toBe("cpdlc");
    expect(p.title).toMatch(/CPDLC/);
    expect(p.fields.map((f) => f.name)).toContain("Aplicación decodificada");
  });
});

describe("contenido en claro: OOOI, posicion, METAR, texto libre", () => {
  it("OOOI explicito en el texto sale como campos y para el resumen", () => {
    const p = parseAcarsMessage(
      msg({ label: "Q1", text: "KIAD KBOG OUT 1415 OFF 1432 ON 1650 IN 1705" })
    );
    expect(p.kind).toBe("oooi");
    expect(p.oooi).toEqual({ out: "14:15", off: "14:32", on: "16:50", in: "17:05" });
    expect(p.fields.map((f) => f.name)).toContain("OFF (despegue)");
  });

  it("posicion compacta en el texto se convierte a decimal", () => {
    const p = parseAcarsMessage(msg({ label: "5R", text: "POS N3851.2/W07727.3" }));
    expect(p.kind).toBe("posicion");
    expect(p.position?.lat).toBeCloseTo(38.8533, 3);
    expect(p.position?.lon).toBeCloseTo(-77.455, 3);
  });

  it("METAR con etiqueta generica se reclasifica a meteorologia", () => {
    const metar = "METAR KIAD 211652Z 27012G22KT 10SM FEW250 08/M03 A2995";
    const p = parseAcarsMessage(msg({ label: "H1", text: metar }));
    expect(p.kind).toBe("meteo");
    expect(p.summary).toBe(metar);
  });

  it("texto legible con etiqueta desconocida: titulo honesto y texto como resumen", () => {
    const p = parseAcarsMessage(
      msg({ label: "99", text: "BUENAS, LLEGAMOS 10 MIN ANTES, PUERTA B12" })
    );
    expect(p.kind).toBe("desconocido");
    expect(p.title).toBe("Etiqueta 99 (sin decodificar)");
    expect(p.summary).toContain("PUERTA B12");
  });
});

describe("resumen por vuelo", () => {
  it("cuenta por tipo, junta OOOI y toma la ultima posicion", () => {
    const messages = [
      msg({
        label: null,
        timestamp: "2026-12-21T16:46:29.875Z",
        latitude: 37.8,
        longitude: -77.8,
        altitude: 19000,
        details: { kind: "Handoff Initiation", summary: "Handoff Initiation · x", fields: [], position: null },
      }),
      msg({ label: "Q0", text: "" }),
      msg({ label: "Q1", text: "OUT 1010 OFF 1025", timestamp: "2026-12-21T10:25:00.000Z" }),
      msg({ label: "_d", text: "" }),
    ];
    const s = summarizeAcarsFlight(messages);
    expect(s?.total).toBe(4);
    expect(s?.byKind.find((k) => k.kind === "enlace")?.count).toBe(3);
    expect(s?.byKind.find((k) => k.kind === "oooi")?.count).toBe(1);
    expect(s?.oooi).toEqual({ out: "10:10", off: "10:25" });
    expect(s?.lastPosition?.lat).toBe(37.8);
    expect(s?.lastPosition?.at).toBe("2026-12-21T16:46:29.875Z");
  });

  it("sin mensajes no hay resumen", () => {
    expect(summarizeAcarsFlight([])).toBeNull();
  });
});

describe("costo cero", () => {
  it("parsear nunca toca la red", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    try {
      parseAcarsMessage(msg({ label: "H1", text: CURRPT_TEXT }));
      summarizeAcarsFlight([msg({ label: "Q0", text: "" })]);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
