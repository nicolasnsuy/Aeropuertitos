// Deteccion de WebGL (Fase 5): funcion pura e inyectable para poder
// testear el camino de fallback sin un navegador. Si WebGL no esta
// disponible o falla al inicializar, la app sigue con el motor canvas 2D
// de las Fases 1-4 (ver GlView.tsx y el aviso "WebGL no disponible").

export type CanvasFactory = () => HTMLCanvasElement | null;

function defaultFactory(): HTMLCanvasElement | null {
  try {
    if (typeof document === "undefined") return null;
    return document.createElement("canvas");
  } catch {
    return null;
  }
}

// Devuelve true si se puede obtener un contexto WebGL (2 o 1) usable.
// El contexto de prueba se pierde enseguida para no gastar recursos.
export function isWebGLAvailable(factory: CanvasFactory = defaultFactory): boolean {
  try {
    const canvas = factory();
    if (!canvas) return false;
    const get = (canvas as HTMLCanvasElement).getContext as
      | ((type: string) => unknown)
      | undefined;
    if (typeof get !== "function") return false;
    const ctx =
      (get.call(canvas, "webgl2") as WebGL2RenderingContext | null) ??
      (get.call(canvas, "webgl") as WebGLRenderingContext | null) ??
      (get.call(canvas, "experimental-webgl") as WebGLRenderingContext | null);
    if (!ctx) return false;
    try {
      const ext = (ctx as WebGLRenderingContext).getExtension?.("WEBGL_lose_context");
      ext?.loseContext();
    } catch {
      // perder el contexto es opcional; la deteccion ya fue positiva
    }
    return true;
  } catch {
    return false;
  }
}
