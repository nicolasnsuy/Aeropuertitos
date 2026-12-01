// Componente React del renderer WebGL (Fase 5): monta el canvas GL sobre
// el canvas 2D (con pointer-events: none, asi la interaccion sigue en los
// handlers de App) y crea el GlRenderer. Si WebGL no esta disponible o el
// renderer falla, reporta "failed" una vez y App muestra el aviso
// "WebGL no disponible, vista clasica" y sigue con el motor 2D.
import { useEffect, useRef } from "react";
import { GlRenderer, type GlBridge } from "./renderer";
import { isWebGLAvailable } from "./webgl";

export type GlStatus = "ready" | "failed";

export default function GlView({
  bridge,
  onStatus,
}: {
  bridge: GlBridge;
  onStatus: (s: GlStatus) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const statusRef = useRef(onStatus);
  statusRef.current = onStatus;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (!isWebGLAvailable()) {
      statusRef.current("failed");
      return;
    }
    let renderer: GlRenderer | null = null;
    try {
      renderer = new GlRenderer(canvas, bridge);
      renderer.onError = () => statusRef.current("failed");
      // Fase 6: picking por raycast contra los modelos 3D (App lo usa en
      // el click antes que el fallback por anclas proyectadas).
      bridge.pick = (x, y) => renderer?.pick(x, y) ?? null;
      renderer.start();
      statusRef.current("ready");
    } catch (err) {
      console.error("[Aeropuertitos] No se pudo iniciar WebGL:", err);
      statusRef.current("failed");
    }
    return () => {
      bridge.pick = null;
      try {
        renderer?.dispose();
      } catch {
        // el dispose es best-effort al desmontar
      }
    };
  }, [bridge]);

  return <canvas ref={canvasRef} className="map glmap" aria-hidden="true" />;
}
