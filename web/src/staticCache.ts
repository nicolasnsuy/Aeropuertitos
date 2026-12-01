// Decision de cache de la capa estatica (fix Fase 4 sobre el cache de la
// Fase 3). El bug original: durante pan/zoom se pegaba la imagen cacheada
// trasladada o escalada SIN limpiar el canvas, y cuando el pegado no cubria
// todo el viewport (pan con desplazamiento, zoom-out con ratio < 1) los
// pixeles de frames anteriores quedaban visibles: bandas y estelas
// (smearing). La regla nueva, demostrable:
//  - El llamador SIEMPRE rellena el fondo completo antes de pegar, asi que
//    ningun pixel de un frame anterior puede sobrevivir: cada pixel del
//    frame es fondo fresco o la imagen pegada.
//  - El pegado solo se usa si la transformacion es cercana: misma escala
//    (pan puro) o ratio dentro de [BLIT_MIN_RATIO, BLIT_MAX_RATIO] y
//    desplazamiento menor al 45% del viewport. Fuera de eso, o cuando la
//    vista ya se asento, se re-renderiza la capa (correctitud primero).
import type { ViewState } from "./view";

export const BLIT_MIN_RATIO = 0.6;
export const BLIT_MAX_RATIO = 1.7;
export const BLIT_MAX_SHIFT_FRAC = 0.45;

export interface StaticCacheEntry {
  key: string;
  view: ViewState;
}

export type StaticPlan =
  | { mode: "render" }
  | { mode: "blit"; tx: number; ty: number; ratio: number };

export function sameView(a: ViewState, b: ViewState): boolean {
  return a.cx === b.cx && a.cy === b.cy && a.scale === b.scale && a.tilt === b.tilt;
}

export function planStatic(
  cache: StaticCacheEntry | null,
  view: ViewState,
  key: string,
  settled: boolean,
  W: number,
  H: number,
  tiltF: number
): StaticPlan {
  if (!cache || cache.key !== key) return { mode: "render" };
  if (sameView(cache.view, view)) {
    return { mode: "blit", tx: 0, ty: 0, ratio: 1 };
  }
  if (settled) return { mode: "render" };
  const ratio = view.scale / cache.view.scale;
  const dxPx = (cache.view.cx - view.cx) * view.scale;
  const dyPx = -(cache.view.cy - view.cy) * view.scale * tiltF;
  if (Math.abs(dxPx) > W * BLIT_MAX_SHIFT_FRAC || Math.abs(dyPx) > H * BLIT_MAX_SHIFT_FRAC) {
    return { mode: "render" };
  }
  if (ratio !== 1 && (ratio < BLIT_MIN_RATIO || ratio > BLIT_MAX_RATIO)) {
    return { mode: "render" };
  }
  return {
    mode: "blit",
    ratio,
    tx: W / 2 - (W / 2) * ratio + dxPx,
    ty: H / 2 - (H / 2) * ratio + dyPx,
  };
}
