// Seleccion de renderer (fix Fase 6.1): UNA sola funcion pura decide si
// dibuja WebGL o el canvas 2D, y si el canvas GL debe estar montado.
//
// El bug que corrige: en las Fases 5-6 la decision vivia en un ref
// (glActiveRef) que App escribia DURANTE el render
// (`glActiveRef.current = glEnabled && glStatus === "ready"`). Escribir
// refs durante el render no es confiable: React puede ejecutar pasadas
// de render que nunca se confirman (scheduling concurrente, pasadas
// descartadas) y las escrituras de refs de una pasada descartada NO se
// revierten. Si el ref quedaba en true con el arbol confirmado ya en
// cenital (GlView desmontado), el loop 2D hacia early-return para
// siempre (`if (glActiveRef.current) return;`) y la vista cenital
// quedaba en blanco y congelada, que es lo que reporto el usuario en la
// Pi ("cenital se tranca y no veo nada") mientras la inclinada WebGL
// andaba bien. A eso se sumaba que glStatus nunca volvia a "unknown" al
// desmontar GlView: una vez "ready", quedaba "ready" para siempre.
//
// La regla nueva: la decision se deriva de esta funcion pura (testeada
// sobre la matriz completa de combinaciones) y el ref que lee el loop
// solo se escribe desde efectos y desde el cleanup de desmontaje de
// GlView, nunca durante el render. La vista cenital SIEMPRE resuelve al
// motor 2D y el canvas GL no se monta.
//
// Fase 11: la escena Regional inclinada tambien resuelve a WebGL (el
// renderer GL compone las dos placas en el marco comun). La cenital
// regional sigue en 2D, igual que la cenital de un aeropuerto.
import type { MotorSetting } from "./quality";

export interface RendererInputs {
  // Vista inclinada (true) o cenital (false).
  tilt: boolean;
  // Escena actual (un ICAO o el id de la escena regional).
  scene: string;
  // Id de la escena regional (en App: REGIONAL).
  regionalScene: string;
  // Modo TV (?tv=1): siempre 2D.
  tvMode: boolean;
  // Selector Motor de la Fase 6.
  motor: MotorSetting;
  // El renderer WebGL del GlView montado realmente arranco. Lo reporta
  // el propio GlView al montar/desmontar; nunca se hereda de un montaje
  // anterior.
  glReady: boolean;
}

export type ActiveRenderer = "gl" | "2d";

// ¿Debe estar montado el canvas WebGL? Para cualquier escena inclinada
// (un aeropuerto o la Regional, Fase 11), sin TV y con Motor en
// auto/gl. En cenital (y en TV o Motor 2d) el canvas GL no existe en el
// arbol: no puede tapar el canvas 2D ni dejar un frame viejo visible.
export function shouldMountGl(i: Omit<RendererInputs, "glReady">): boolean {
  void i.regionalScene; // Fase 11: la Regional ya no excluye al WebGL
  return i.motor !== "2d" && i.tilt && !i.tvMode;
}

// Renderer que dibuja: exactamente uno, siempre. Cenital => "2d" sin
// excepciones; WebGL solo si ademas de estar montado su renderer
// confirmo el arranque (glReady).
export function resolveRenderer(i: RendererInputs): ActiveRenderer {
  return shouldMountGl(i) && i.glReady ? "gl" : "2d";
}
