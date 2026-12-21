// Fase 42: bloque de estado NAS en el panel. Las etiquetas del
// bloque existen en los dos idiomas y la linea de detalle de cada
// tipo de evento se compone con el diccionario activo, dejando los
// valores de la FAA tal como se publicaron.
import { describe, expect, it } from "vitest";
import { translate, type Lang } from "./i18n";
import type { NasEvent, NasEventKind } from "./types";
import { nasEventDetail } from "./wx";

const tr = (lang: Lang) => (k: string, p?: Record<string, string | number>) =>
  translate(lang, k, p);

const ev = (over: Partial<NasEvent>): NasEvent => ({
  kind: "ground-stop",
  airport: "IAD",
  reason: "TM Initiatives:AFP:VOL",
  start: null,
  end: null,
  avg: null,
  max: null,
  min: null,
  trend: null,
  raw: "",
  ...over,
});

describe("etiquetas NAS en los dos idiomas", () => {
  const kinds: NasEventKind[] = [
    "ground-stop",
    "ground-delay",
    "closure",
    "arrival-delay",
    "departure-delay",
  ];

  it("cada tipo de evento tiene etiqueta en es y en en, distintas", () => {
    for (const kind of kinds) {
      const es = translate("es", `nas.kind.${kind}`);
      const en = translate("en", `nas.kind.${kind}`);
      expect(es, kind).not.toBe(`nas.kind.${kind}`);
      expect(en, kind).not.toBe(`nas.kind.${kind}`);
      expect(en, kind).not.toBe(es);
    }
    expect(translate("es", "nas.kind.ground-stop")).toBe("Detención en tierra");
    expect(translate("en", "nas.kind.ground-stop")).toBe("Ground stop");
    expect(translate("en", "nas.kind.ground-delay")).toBe("Ground delay program");
  });

  it("el titulo, el estado calmo y la nota de alcance existen en ambos", () => {
    expect(translate("es", "nas.title")).toBe("Estado NAS (FAA)");
    expect(translate("en", "nas.title")).toBe("NAS status (FAA)");
    expect(translate("es", "nas.none")).toBe("Sin programas ni demoras activas.");
    expect(translate("en", "nas.none")).toBe("No active programs or delays.");
    expect(translate("en", "nas.notApplicable")).toContain("US airports only");
    expect(translate("es", "nas.notApplicable")).toContain("EE. UU.");
  });
});

describe("nasEventDetail: la linea de detalle por tipo", () => {
  it("ground stop: hasta el End_Time publicado", () => {
    const e = ev({ kind: "ground-stop", end: "10:45 pm EST" });
    expect(nasEventDetail(e, tr("es"))).toBe("hasta 10:45 pm EST");
    expect(nasEventDetail(e, tr("en"))).toBe("until 10:45 pm EST");
  });

  it("GDP: promedio y maximo tal como los publica la FAA", () => {
    const e = ev({ kind: "ground-delay", avg: "45 minutes", max: "1 hour and 30 minutes" });
    expect(nasEventDetail(e, tr("es"))).toBe("promedio 45 minutes · máximo 1 hour and 30 minutes");
    expect(nasEventDetail(e, tr("en"))).toBe("average 45 minutes · maximum 1 hour and 30 minutes");
  });

  it("cierre: inicio publicado y reapertura etiquetada", () => {
    const e = ev({
      kind: "closure",
      start: "May 27 at 18:26 UTC.",
      end: "May 28 at 16:00 UTC.",
    });
    expect(nasEventDetail(e, tr("es"))).toBe("May 27 at 18:26 UTC. · reapertura May 28 at 16:00 UTC.");
    expect(nasEventDetail(e, tr("en"))).toBe("May 27 at 18:26 UTC. · reopens May 28 at 16:00 UTC.");
  });

  it("demora de partidas: rango y tendencia de la fuente, sin traducir datos", () => {
    const e = ev({
      kind: "departure-delay",
      min: "46 minutes",
      max: "1 hour",
      trend: "Increasing",
    });
    expect(nasEventDetail(e, tr("es"))).toBe("46 minutes – 1 hour · Increasing");
    expect(nasEventDetail(e, tr("en"))).toBe("46 minutes – 1 hour · Increasing");
  });

  it("sin campos de tiempo: linea vacia (el motivo va aparte)", () => {
    expect(nasEventDetail(ev({ kind: "ground-stop" }), tr("es"))).toBe("");
  });
});
