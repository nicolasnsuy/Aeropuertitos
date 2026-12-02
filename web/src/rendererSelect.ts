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
// GlView, nunca durante el render.
//
// Fase 11: la escena Regional inclinada tambien resuelve a WebGL (el
// renderer GL compone las dos placas en el marco comun).
//
// Fase 20: la CENITAL tambien resuelve a WebGL. La misma escena 3D se
// mira desde arriba (camara sobre la vertical, norte arriba, sin
// sombras: ver cameraOrbit.CENITAL_ORBIT y el bridge getTopDown), asi
// que `tilt` ya no compuerta el montaje: montan GL la inclinada y la
// cenital, de un aeropuerto o de la Regional, siempre que el Motor sea
// auto/gl y no sea modo TV. Motor "2d" sigue siendo el clasico exacto
// en las dos vistas, y si WebGL falla o tarda, el 2D dibuja la vista
// que sea (nunca una escena en blanco): el fallback cubre la cenital
// igual que la inclinada.
import type { MotorSetting } from "./quality";

export interface RendererInputs {
  // Vista inclinada (true) o cenital (false). Desde la Fase 20 no
  // compuerta la seleccion (ambas vistas son WebGL); queda en la
  // firma porque App la pasa y la matriz de tests la documenta.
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

// ¿Debe estar montado el canvas WebGL? Para cualquier escena (un
// aeropuerto o la Regional, Fase 11) y cualquier vista (inclinada o
// cenital, Fase 20), sin TV y con Motor en auto/gl. Con Motor 2d o en
// TV el canvas GL no existe en el arbol: no puede tapar el canvas 2D
// ni dejar un frame viejo visible.
export function shouldMountGl(i: Omit<RendererInputs, "glReady">): boolean {
  void i.regionalScene; // Fase 11: la Regional ya no excluye al WebGL
  void i.tilt; // Fase 20: la cenital ya no excluye al WebGL
  return i.motor !== "2d" && !i.tvMode;
}

// Renderer que dibuja: exactamente uno, siempre. WebGL solo si ademas
// de estar montado su renderer confirmo el arranque (glReady); si no,
// el 2D dibuja la vista vigente, inclinada o cenital.
export function resolveRenderer(i: RendererInputs): ActiveRenderer {
  return shouldMountGl(i) && i.glReady ? "gl" : "2d";
}
