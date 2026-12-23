// Componente React del renderer WebGL (Fase 5): monta el canvas GL (con
// pointer-events: none, la interaccion sigue en los handlers de App) y crea
// el GlRenderer. Si WebGL no esta disponible o el renderer falla, reporta
// "failed" y App muestra el aviso.
import { useEffect, useRef } from "react";
import { GlRenderer, type GlBridge } from "./renderer";
import { isWebGLAvailable } from "./webgl";

export type GlStatus = "ready" | "failed";

export default function GlView({
  bridge,
  onStatus,
  onUnmount,
}: {
  bridge: GlBridge;
  onStatus: (s: GlStatus) => void;
  // Fix Fase 6.1: App necesita enterarse del desmontaje en el mismo
  // commit (cleanup) para bajar su flag de "GL activo" y resetear el
  // estado a "unknown". Sin esto, el estado "ready" sobrevivía al
  // desmontaje y la vista cenital podía quedar sin renderer que dibuje.
  onUnmount?: () => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const statusRef = useRef(onStatus);
  statusRef.current = onStatus;
  const unmountRef = useRef(onUnmount);
  unmountRef.current = onUnmount;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!isWebGLAvailable()) {
      statusRef.current("failed");
      return;
    }
    let renderer: GlRenderer | null = null;
    // El navegador puede soltar el contexto (memoria, reposo) y devolverlo.
    const onLost = () => statusRef.current("failed");
    const onRestored = () => statusRef.current("ready");
    canvas.addEventListener("webglcontextlost", onLost);
    canvas.addEventListener("webglcontextrestored", onRestored);
    try {
      renderer = new GlRenderer(canvas, bridge);
      renderer.onError = () => statusRef.current("failed");
      // Fase 6: picking por raycast contra los modelos 3D (App lo usa en
      // el click antes que el fallback por anclas proyectadas).
      bridge.pick = (x, y) => renderer?.pick(x, y) ?? null;
      // Fase 38: picking de clima (SIGMET/PIREP) del renderer vivo.
      bridge.pickWeather = (x, y) => renderer?.pickWeather(x, y) ?? null;
      // Fase 12.2: estadisticas del renderer vivo para el detalle de
      // Rendimiento del panel (draw calls, triangulos, memoria).
      bridge.getPerfStats = () => renderer?.getPerfStats() ?? null;
      renderer.start();
      statusRef.current("ready");
    } catch (err) {
      console.error("[Aeropuertitos] No se pudo iniciar WebGL:", err);
      statusRef.current("failed");
    }
    return () => {
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      bridge.pick = null;
      bridge.pickWeather = null;
      bridge.getPerfStats = null;
      try {
        renderer?.dispose();
      } catch {
        // el dispose es best-effort al desmontar
      }
      // Siempre al final del cleanup, pase lo que pase con el dispose:
      // el dueno (App) baja su flag de GL activo en este mismo commit.
      try {
        unmountRef.current?.();
      } catch {
        // el aviso de desmontaje nunca puede romper el desmontaje
      }
    };
  }, [bridge]);

  return <canvas ref={canvasRef} className="map glmap" aria-hidden="true" tabIndex={-1} />;
}
