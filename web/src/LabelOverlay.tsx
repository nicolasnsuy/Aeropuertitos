// Etiquetas de los aviones sobre el canvas WebGL (Fase 22). Va en un canvas
// aparte: el texto queda nitido y no pasa por el trazo de tinta.
// Driven by GlRenderer via bridge.onAnchorsUpdated so it shares the renderer's
// frame cadence and never runs a duplicate rAF loop.
import { useEffect, useRef } from "react";
import { LABEL_H, placeLabelsInto, type LabelJob, type PlacedLabel } from "./labels";
import { shouldDrawAircraftLabel } from "./labelVisibility";
import { aircraftSize } from "./aircraftTypes";
import type { GlAircraftState, GlBridge } from "./gl/renderer";
// Fase 35: las dos unicas fuentes posibles, construidas una vez (el
// string se armaba por avion y por frame).
const FONT = "600 10.5px system-ui, sans-serif";
const FONT_ITALIC = "italic 600 10.5px system-ui, sans-serif";

export default function LabelOverlay({
  bridge,
  byHex,
  stale = false,
}: {
  bridge: GlBridge;
  byHex: Map<string, GlAircraftState>;
  stale?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current, ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const widths = new Map<string, number>();
    // Fase 35: jobs y colocadas en pools reutilizados entre frames
    // (antes: un objeto job por avion rotulado y el array de
    // colocadas nuevo en cada frame del overlay).
    const jobs: LabelJob[] = [];
    const placed: PlacedLabel[] = [];
    let hadLabels = false;
    const draw = () => {
      if (document.hidden) return;
      const W = window.innerWidth, H = window.innerHeight, dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.round(W * dpr), h = Math.round(H * dpr);
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; hadLabels = true; }
      const { scale } = bridge.getView();
      const selected = bridge.getSelectedHex(), night = bridge.getNight();
      let jobN = 0;
      for (const [hex, [x, y]] of bridge.anchors) {
        const a = byHex.get(hex);
        if (!a) continue;
        const moving = !a.ground || (a.speedKt ?? 0) >= 2;
        if (!shouldDrawAircraftLabel(scale, hex, selected, moving)) continue;
        const text = a.callsign || a.reg || hex, italic = !!a.remembered;
        const font = italic ? FONT_ITALIC : FONT;
        const key = font + text;
        let tw = widths.get(key);
        if (tw === undefined) {
          ctx.font = font;
          widths.set(key, (tw = ctx.measureText(text).width));
        }
        const size = aircraftSize(a.type, a.category);
        let job = jobs[jobN];
        if (!job) {
          job = { id: "", text: "", italic: false, x: 0, y: 0, w: 0, gap: 0, priority: 0 };
          jobs[jobN] = job;
        }
        job.id = hex;
        job.text = text;
        job.italic = italic;
        job.x = x;
        job.y = y;
        job.w = tw + 10;
        job.gap = Math.max(size.length, size.span) * scale * 0.4 * bridge.getAircraftSizeFactor() + 5;
        job.priority = hex === selected ? 3 : moving ? 2 : italic ? 0 : 1;
        jobN++;
      }
      jobs.length = jobN;
      if (!jobs.length && !hadLabels) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);
      hadLabels = jobs.length > 0;
      if (!jobs.length) return;
      ctx.textBaseline = "middle";
      for (const { job, left, top } of placeLabelsInto(jobs, W, H, placed)) {
        ctx.font = `${job.italic ? "italic " : ""}600 10.5px system-ui, sans-serif`;
        ctx.globalAlpha = stale ? 0.45 : job.italic ? 0.82 : 1;
        ctx.fillStyle = stale ? "#c8c4b8" : job.priority === 3 ? "#ffd54a" : night ? "#2b3358" : "#fffdf7";
        ctx.strokeStyle = night ? "#8b95c4" : "#2b3150";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(left + 0.5, top + 0.5, job.w - 1, LABEL_H - 1, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = job.priority === 3 || !night ? "#2b3150" : "#eef1ff";
        ctx.fillText(job.text, left + 5, top + LABEL_H / 2 + 0.5);
      }
      ctx.globalAlpha = 1;
    };
    bridge.onAnchorsUpdated = draw;
    draw();
    return () => {
      if (bridge.onAnchorsUpdated === draw) bridge.onAnchorsUpdated = null;
    };
  }, [bridge, byHex, stale]);
  return <canvas ref={ref} className="map glmap" aria-hidden="true" />;
}
