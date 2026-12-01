import { describe, expect, it } from "vitest";
import { resolveRenderer, shouldMountGl, type RendererInputs } from "./rendererSelect";
import type { MotorSetting } from "./quality";

// Matriz completa de la seleccion de renderer (fix Fase 6.1): el bug
// era que al pasar a cenital el flag de "GL activo" podia quedar
// clavado y el motor 2D no dibujaba nunca mas. Estas pruebas fijan el
// contrato: exactamente un renderer activo por combinacion, y cenital
// SIEMPRE en 2D con el canvas GL desmontado.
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
  it("cenital siempre resuelve a 2D y nunca monta el canvas GL, en toda la matriz", () => {
    for (const motor of MOTORES) {
      for (const scene of ESCENAS) {
        for (const glReady of [true, false]) {
          for (const tvMode of [true, false]) {
            const i = inputs({ tilt: false, motor, scene, glReady, tvMode });
            expect(resolveRenderer(i)).toBe("2d");
            expect(shouldMountGl(i)).toBe(false);
          }
        }
      }
    }
  });

  it("sin glReady nunca hay GL activo (el 2D dibuja la inclinada)", () => {
    for (const motor of MOTORES) {
      const i = inputs({ motor, glReady: false });
      expect(resolveRenderer(i)).toBe("2d");
    }
  });

  it("Motor 2d nunca monta GL ni lo activa, ni siquiera inclinada con GL listo", () => {
    const i = inputs({ motor: "2d", glReady: true });
    expect(shouldMountGl(i)).toBe(false);
    expect(resolveRenderer(i)).toBe("2d");
  });

  it("TV nunca monta GL, ni en un aeropuerto ni en regional", () => {
    expect(shouldMountGl(inputs({ tvMode: true }))).toBe(false);
    expect(resolveRenderer(inputs({ tvMode: true }))).toBe("2d");
    expect(shouldMountGl(inputs({ tvMode: true, scene: REGIONAL }))).toBe(false);
    expect(resolveRenderer(inputs({ tvMode: true, scene: REGIONAL }))).toBe("2d");
  });

  it("Fase 11: la regional inclinada monta GL y lo activa con motor auto/gl y renderer listo", () => {
    for (const motor of ["auto", "gl"] as MotorSetting[]) {
      const i = inputs({ scene: REGIONAL, motor, glReady: true });
      expect(shouldMountGl(i)).toBe(true);
      expect(resolveRenderer(i)).toBe("gl");
    }
  });

  it("Fase 11: la regional con Motor 2d nunca monta GL", () => {
    const i = inputs({ scene: REGIONAL, motor: "2d", glReady: true });
    expect(shouldMountGl(i)).toBe(false);
    expect(resolveRenderer(i)).toBe("2d");
  });

  it("Fase 11: la regional inclinada sin renderer listo monta el canvas pero dibuja el 2D", () => {
    // Mismo contrato que un aeropuerto: si el GL falla o tarda, el 2D
    // regional dibuja (nunca una escena en blanco).
    const i = inputs({ scene: REGIONAL, glReady: false });
    expect(shouldMountGl(i)).toBe(true);
    expect(resolveRenderer(i)).toBe("2d");
  });

  it("los casos GL: inclinada (un aeropuerto o regional), sin TV, motor auto/gl y renderer listo", () => {
    for (const motor of ["auto", "gl"] as MotorSetting[]) {
      for (const scene of ESCENAS) {
        const i = inputs({ motor, scene, glReady: true });
        expect(shouldMountGl(i)).toBe(true);
        expect(resolveRenderer(i)).toBe("gl");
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

  it("la transicion inclinada->cenital con GL listo apaga GL en el mismo estado derivado", () => {
    // Regresion del bug reportado: con el renderer GL listo y activo,
    // basta tilt=false para que la resolucion pase a 2D y el canvas GL
    // se desmonte; no queda ningun estado residual que lo mantenga.
    const antes = inputs({ tilt: true, glReady: true });
    expect(resolveRenderer(antes)).toBe("gl");
    const despues = inputs({ tilt: false, glReady: true });
    expect(resolveRenderer(despues)).toBe("2d");
    expect(shouldMountGl(despues)).toBe(false);
    // Y la vuelta a inclinada con un montaje nuevo aun no listo: 2D
    // dibuja hasta que el renderer nuevo confirme (glReady=false).
    const vuelta = inputs({ tilt: true, glReady: false });
    expect(resolveRenderer(vuelta)).toBe("2d");
    expect(shouldMountGl(vuelta)).toBe(true);
  });
});
