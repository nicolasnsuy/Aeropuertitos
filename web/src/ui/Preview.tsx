// Canvas de un avion en 3D (Fase 23). Las fotos quietas se dibujan una vez
// por sesion y quedan guardadas.
import { useEffect, useRef } from "react";
import type { GlBridge } from "../gl/renderer";
import type { PreviewJob } from "../gl/preview";
import type { Livery } from "../liveries";

const stills = new Map<string, HTMLCanvasElement>();

export default function Preview({ bridge, livery, type, reg, category, spin, w, h }: {
  bridge: GlBridge; livery: Livery; type: string | null; reg: string | null; category: string | null;
  spin: boolean; w: number; h: number;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const key = `${livery.id}|${type}`;
    const hit = spin ? null : stills.get(key);
    if (hit) {
      canvas.getContext("2d")?.drawImage(hit, 0, 0);
      return;
    }
    const job: PreviewJob = {
      canvas, livery, reg, type, category, spin,
      onDone: () => {
        const copy = document.createElement("canvas");
        copy.width = canvas.width;
        copy.height = canvas.height;
        copy.getContext("2d")?.drawImage(canvas, 0, 0);
        stills.set(key, copy);
      },
    };
    bridge.previews.add(job);
    return () => { bridge.previews.delete(job); };
    // La pintura la define su id: el objeto se recrea en cada consulta.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, livery.id, type, reg, category, spin]);
  return <canvas ref={ref} width={w * 2} height={h * 2} aria-hidden="true" />;
}
