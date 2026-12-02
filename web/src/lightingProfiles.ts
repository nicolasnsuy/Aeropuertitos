// Perfiles de iluminacion DECLARADOS para aeropuertos sin NASR
// (rama aeropuertos-bog-mvd). La FAA solo publica datos de EEUU, asi
// que para el resto del mundo buildAirfieldLights consumia null y no
// dibujaba ni una luz. Aca cada aeropuerto declara su configuracion
// por cabecera con la MISMA forma que un archivo NASR (NasrData), y
// App lo usa como respaldo cuando no existe <ICAO>-nasr.json: si un
// dia aparece el dato AIP exacto, entra como datos (este archivo o un
// JSON generado) sin tocar el constructor de luces.
//
// Provenance por aeropuerto (ver tambien el README, seccion de la
// rama): lo "fuente" salio de datos publicos citados; lo demas es el
// PERFIL ESTANDAR ASUMIDO y queda marcado como tal en cada `source`:
// borde en todas las pistas, PAPI en todas las cabeceras, centerline
// en las pistas principales, ALS solo donde una fuente lo respalda.
import type { NasrData, NasrRunwayEnd } from "./types";

function end(partial: Partial<NasrRunwayEnd> & { end: string }): NasrRunwayEnd {
  return {
    centerline: false,
    tdz: false,
    edgeLightsEnd: true,
    als: null,
    reil: null, // igual que en NASR: el constructor no dibuja REIL
    vgsi: "P4L", // estandar asumido si no se declara otra cosa
    ils: null,
    ...partial,
  };
}

export const LIGHTING_PROFILES: Record<string, NasrData> = {
  // Bogota El Dorado. Hechos con fuente (datos Jeppesen del AIP,
  // ciclo 11-2020, con los designadores de entonces: 13L/31R y
  // 13R/31L; la renumeracion a 14L/32R y 14R/32L consta en Wikipedia
  // y en la geometria OSM actual): ALS + centerline + TDZ en las
  // cabeceras 13L y 13R (hoy 14L y 14R), centerline tambien en 31L
  // (hoy 32L), ILS en 13L, 13R y 31L. Asumido estandar: el subtipo
  // del ALS (ALSF-2, el de una pista CAT III), el PAPI en las cuatro
  // cabeceras y la centerline de 32R (el sistema fisico es unico y
  // bidireccional: si 14L la tiene, 32R comparte las mismas luces).
  SKBO: {
    icao: "SKBO",
    source:
      "Perfil declarado (sin NASR, FAA solo EEUU). ALS/centerline/TDZ por cabecera: datos Jeppesen del AIP de SKBO, ciclo 11-2020 (designadores 13L/31R y 13R/31L, hoy 14L/32R y 14R/32L). Subtipo ALSF-2 y PAPI x4: perfil estandar asumido.",
    effectiveDate: "2026-12-02",
    runways: [
      {
        id: "14L/32R",
        lengthFt: 12467,
        widthFt: 148,
        edgeLights: "HIRL",
        ends: [
          end({ end: "14L", centerline: true, tdz: true, als: "ALSF2", ils: "ILS" }),
          end({ end: "32R", centerline: true }),
        ],
      },
      {
        id: "14R/32L",
        lengthFt: 12467,
        widthFt: 148,
        edgeLights: "HIRL",
        ends: [
          end({ end: "14R", centerline: true, tdz: true, als: "ALSF2", ils: "ILS" }),
          end({ end: "32L", centerline: true, ils: "ILS" }),
        ],
      },
    ],
  },
  // Montevideo Carrasco. Con fuente (Wikipedia / OurAirports, 2026):
  // las dos pistas abiertas e iluminadas (07/25 de 3.200 m y 01/19 de
  // 2.250 m; la cerrada es la vieja 10/28). Sin fuente publica del
  // detalle por cabecera: TODO lo demas es perfil estandar asumido
  // (borde en ambas, PAPI en las cuatro cabeceras, centerline solo en
  // la principal 07/25, sin ALS ni TDZ declarados).
  SUMU: {
    icao: "SUMU",
    source:
      "Perfil declarado (sin NASR, FAA solo EEUU). Pistas abiertas e iluminadas: Wikipedia/OurAirports 2026. Detalle por cabecera sin fuente publica: perfil estandar asumido (centerline solo en 07/25, PAPI x4, sin ALS ni TDZ).",
    effectiveDate: "2026-12-02",
    runways: [
      {
        id: "07/25",
        lengthFt: 10499,
        widthFt: 148,
        edgeLights: "HIRL",
        ends: [end({ end: "07", centerline: true }), end({ end: "25", centerline: true })],
      },
      {
        id: "01/19",
        lengthFt: 7382,
        widthFt: 148,
        edgeLights: "MIRL",
        ends: [end({ end: "01" }), end({ end: "19" })],
      },
    ],
  },
};

// Perfil declarado de un aeropuerto, o null si no tiene (los de EEUU
// van por su archivo NASR y no necesitan perfil).
export function lightingProfileFor(icao: string | null | undefined): NasrData | null {
  if (!icao) return null;
  return LIGHTING_PROFILES[icao.toUpperCase()] ?? null;
}
