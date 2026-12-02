import { describe, expect, it } from "vitest";
import { resolveRenderer, shouldMountGl, type RendererInputs } from "./rendererSelect";
import type { MotorSetting } from "./quality";

// Matriz completa de la seleccion de renderer (fix Fase 6.1): el bug
// era que al pasar a cenital el flag de "GL activo" podia quedar
// clavado y el motor 2D no dibujaba nunca mas. Estas pruebas fijan el
// contrato: exactamente un renderer activo por combinacion.
//
// Fase 20: la cenital deja de ser siempre 2D. Con Motor auto/gl monta
// el mismo WebGL (la escena desde arriba) y lo activa si el renderer
// confirmo; con Motor 2d o en TV la cenital es el 2D clasico de
// siempre, y sin glReady el 2D dibuja cualquier vista (fallback).
const REGIONAL = "REGIONAL";
const MOTORES: MotorSetting[] = ["auto", "gl", "2d"];
const ESCENAS = ["KIAD", REGIONAL];

function inputs(p: Partial<RendererInputs>): RendererInputs {
  return {
    tilt: true,
    scene: "KIAD",
    regionalScene: REGIONAL,
    tvMode: false,
    motor: "auto",
    glReady: true,
    ...p,
  };
}

describe("resolveRenderer / shouldMountGl (matriz completa)", () => {
  it("Fase 20: la cenital con Motor auto/gl monta GL y lo activa con renderer listo, en un aeropuerto y en Regional", () => {
    for (const motor of ["auto", "gl"] as MotorSetting[]) {
      for (const scene of ESCENAS) {
        const i = inputs({ tilt: false, motor, scene, glReady: true });
        expect(shouldMountGl(i)).toBe(true);
        expect(resolveRenderer(i)).toBe("gl");
      }
    }
  });

  it("Fase 20: la cenital con Motor 2d nunca monta GL (el clasico exacto)", () => {
    for (const scene of ESCENAS) {
      const i = inputs({ tilt: false, motor: "2d", scene, glReady: true });
      expect(shouldMountGl(i)).toBe(false);
      expect(resolveRenderer(i)).toBe("2d");
    }
  });

  it("Fase 20: la cenital sin renderer listo monta el canvas pero dibuja el 2D (fallback)", () => {
    for (const motor of ["auto", "gl"] as MotorSetting[]) {
      const i = inputs({ tilt: false, motor, glReady: false });
      expect(shouldMountGl(i)).toBe(true);
      expect(resolveRenderer(i)).toBe("2d");
    }
  });

  it("sin glReady nunca hay GL activo (el 2D dibuja la vista que sea)", () => {
    for (const motor of MOTORES) {
      for (const tilt of [true, false]) {
        const i = inputs({ motor, tilt, glReady: false });
        expect(resolveRenderer(i)).toBe("2d");
      }
    }
  });

  it("Motor 2d nunca monta GL ni lo activa, en ninguna vista", () => {
    for (const tilt of [true, false]) {
      const i = inputs({ motor: "2d", tilt, glReady: true });
      expect(shouldMountGl(i)).toBe(false);
      expect(resolveRenderer(i)).toBe("2d");
    }
  });

  it("TV nunca monta GL, en ninguna vista ni escena", () => {
    for (const tilt of [true, false]) {
      for (const scene of ESCENAS) {
        expect(shouldMountGl(inputs({ tvMode: true, tilt, scene }))).toBe(false);
        expect(resolveRenderer(inputs({ tvMode: true, tilt, scene }))).toBe("2d");
      }
    }
  });

  it("Fase 11: la regional inclinada monta GL y lo activa con motor auto/gl y renderer listo", () => {
    for (const motor of ["auto", "gl"] as MotorSetting[]) {
      const i = inputs({ scene: REGIONAL, motor, glReady: true });
      expect(shouldMountGl(i)).toBe(true);
      expect(resolveRenderer(i)).toBe("gl");
    }
  });

  it("los casos GL: cualquier vista (un aeropuerto o regional), sin TV, motor auto/gl y renderer listo", () => {
    for (const motor of ["auto", "gl"] as MotorSetting[]) {
      for (const scene of ESCENAS) {
        for (const tilt of [true, false]) {
          const i = inputs({ motor, scene, tilt, glReady: true });
          expect(shouldMountGl(i)).toBe(true);
          expect(resolveRenderer(i)).toBe("gl");
        }
      }
    }
  });

  it("toda combinacion de la matriz resuelve a exactamente un renderer valido", () => {
    for (const tilt of [true, false]) {
      for (const motor of MOTORES) {
        for (const scene of ESCENAS) {
          for (const glReady of [true, false]) {
            for (const tvMode of [true, false]) {
              const i = inputs({ tilt, motor, scene, glReady, tvMode });
              const r = resolveRenderer(i);
              expect(r === "gl" || r === "2d").toBe(true);
              // Coherencia: GL activo implica canvas montado, y canvas
              // montado sin renderer listo implica 2D (nunca "nadie").
              if (r === "gl") expect(shouldMountGl(i)).toBe(true);
              if (shouldMountGl(i) && !glReady) expect(r).toBe("2d");
            }
          }
        }
      }
    }
  });

  it("Fase 20: la transicion inclinada->cenital con GL listo MANTIENE el GL (misma escena, otra camara)", () => {
    // Antes de la Fase 20 este era el test del bug de la 6.1 (pasar a
    // cenital apagaba GL en el mismo estado derivado). Ahora el
    // contrato es el contrario: el canvas GL no se desmonta entre
    // vistas, el renderer cambia su camara a la vertical, y el 2D no
    // dibuja. La proteccion de la 6.1 sigue: la decision es esta
    // funcion pura, sin refs escritos en el render.
    const antes = inputs({ tilt: true, glReady: true });
    expect(resolveRenderer(antes)).toBe("gl");
    const despues = inputs({ tilt: false, glReady: true });
    expect(resolveRenderer(despues)).toBe("gl");
    expect(shouldMountGl(despues)).toBe(true);
    // Y la vuelta a inclinada sigue en GL con el mismo montaje.
    const vuelta = inputs({ tilt: true, glReady: true });
    expect(resolveRenderer(vuelta)).toBe("gl");
    expect(shouldMountGl(vuelta)).toBe(true);
    // Con Motor 2d la transicion entre vistas nunca monta nada.
    const clasico = inputs({ tilt: false, motor: "2d", glReady: true });
    expect(resolveRenderer(clasico)).toBe("2d");
    expect(shouldMountGl(clasico)).toBe(false);
  });
});
