import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  createMotionState,
  createMotionSample,
  motionOnFix,
  motionSample,
  type MotionFix,
} from "./motion";
import { sampleDelayed, type BufferedFix } from "./playback";
import { createFixGateState, gateFix } from "./fixGate";
import {
  buildGroundNav,
  buildTaxiIndex,
  groundSegmentPath,
  taxiSnap,
  type GroundNav,
} from "./taxiSnap";
import type { GeoFeature } from "./types";

// Fase 40: el avion "en el pasto, cruzado" de la captura de AUA41.
// Investigacion (numeros en el README): con fixes perfectos el modelo
// de la Fase 13 y la Hermite con retraso mantienen al avion sobre la
// calle (loop sostenido R=35 a 12,6 kt: <= 12,8 m; ruta real D->J con
// retraso: <= 5,0 m). El defecto confirmado es la ingestion: UN fix
// de posicion disparado (spike MLAT/ADS-B de ~70 m, con el
// velocimetro reportando rodaje normal) se adoptaba tal cual en los
// DOS modos, porque motionOnFix solo reinicia sin correccion pasados
// los 1.200 m y el buffer guardaba el spike para la Hermite, que
// hasta lo sobrepasa. Medido sobre la ruta real D->J de KIAD: un
// spike perpendicular de 70 m sacaba el avion 68,6 m de su calle en
// tiempo real y 95,7 m con retraso (rumbo hasta 177°). La puerta de
// fixGate.ts corre en el unico punto de ingestion y lo retiene.

const geo = JSON.parse(
  readFileSync(new URL("../public/geometry/KIAD.json", import.meta.url), "utf8")
);
const features: GeoFeature[] = geo.features;
const nav: GroundNav = buildGroundNav(features);
const index = buildTaxiIndex(features);

function nearestNode(x: number, y: number): number {
  let best = -1, bd = Infinity;
  for (let i = 0; i < nav.nodes.length; i++) {
    const d = Math.hypot(nav.nodes[i][0] - x, nav.nodes[i][1] - y);
    if (d < bd) { bd = d; best = i; }
  }
  return best;
}

function dijkstra(a: number, b: number): [number, number][] {
  const dist = new Map<number, number>([[a, 0]]);
  const prev = new Map<number, number>();
  const done = new Set<number>();
  for (;;) {
    let cur = -1, cd = Infinity;
    for (const [n, d] of dist) if (!done.has(n) && d < cd) { cd = d; cur = n; }
    if (cur < 0 || cur === b) break;
    done.add(cur);
    for (const [m, w] of nav.adj[cur]) {
      const nd = cd + w;
      if (nd < (dist.get(m) ?? Infinity)) { dist.set(m, nd); prev.set(m, cur); }
    }
  }
  const pts: [number, number][] = [];
  let cur: number | undefined = b;
  while (cur !== undefined) { pts.push(nav.nodes[cur]); cur = prev.get(cur); }
  return pts.reverse();
}

function buildRoute(pts: [number, number][]) {
  const cum = [0];
  for (let i = 1; i < pts.length; i++)
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  const total = cum[cum.length - 1];
  function at(s: number): { x: number; y: number; headingDeg: number } {
    s = Math.max(0, Math.min(total, s));
    let i = 1;
    while (i < cum.length - 1 && cum[i] < s) i++;
    const segLen = cum[i] - cum[i - 1] || 1;
    const f = (s - cum[i - 1]) / segLen;
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    return {
      x: ax + (bx - ax) * f,
      y: ay + (by - ay) * f,
      headingDeg: ((Math.atan2(bx - ax, by - ay) * 180) / Math.PI + 360) % 360,
    };
  }
  function nearest(p: { x: number; y: number }): { d: number; headingDeg: number } {
    let bd = Infinity, bh = 0;
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
      const vx = bx - ax, vy = by - ay;
      const L2 = vx * vx + vy * vy || 1;
      let t = ((p.x - ax) * vx + (p.y - ay) * vy) / L2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(ax + vx * t - p.x, ay + vy * t - p.y);
      if (d < bd) { bd = d; bh = ((Math.atan2(vx, vy) * 180) / Math.PI + 360) % 360; }
    }
    return { d: bd, headingDeg: bh };
  }
  return { total, at, nearest };
}

function angErr(a: number, b: number): number {
  let d = Math.abs((a - b) % 360);
  if (d > 180) d = 360 - d;
  return d;
}

const SPEED = 6.5; // m/s (~12,6 kt)
const FIX_DT = 5; // s, la cadencia del poll

function makeFixes(
  route: ReturnType<typeof buildRoute>,
  durS: number,
  corruptAtSec = -1,
  jumpM = 70
): BufferedFix[] {
  const fixes: BufferedFix[] = [];
  for (let t = 0; t <= durS; t += FIX_DT) {
    const p = route.at(SPEED * t);
    const f: MotionFix = {
      x: p.x, y: p.y, altFt: 0, ground: true,
      gsKt: SPEED / 0.514444, trackDeg: p.headingDeg, vrFpm: 0,
    };
    if (t === corruptAtSec) {
      // Spike PERPENDICULAR a la marcha (a la izquierda del rumbo).
      const r = (p.headingDeg * Math.PI) / 180;
      f.x += -Math.cos(r) * jumpM;
      f.y += Math.sin(r) * jumpM;
    }
    fixes.push({ ...f, atMs: t * 1000 });
  }
  return fixes;
}

function gated(fixes: BufferedFix[]): BufferedFix[] {
  const g = createFixGateState();
  return fixes.filter((f) => gateFix(g, f, f.atMs));
}

// Emulacion fiel del snapToTaxi de App.tsx (Fase 22/31).
function makeSnapper() {
  let cur: [number, number, number, number] | null = null;
  return (x: number, y: number, headingDeg: number | null, speedKt: number, dt: number) => {
    let tx = 0, ty = 0, tw = 0, th = 0;
    if (headingDeg != null && speedKt >= 0.5) {
      const hit = taxiSnap(index, x, y, headingDeg);
      if (hit) { tx = hit.dx; ty = hit.dy; tw = hit.k; th = hit.headingDeg; }
    }
    if (!cur) {
      if (!tw) return { x, y, headingDeg };
      cur = [0, 0, 0, th];
    }
    const k = Math.min(1, dt * 1.5);
    cur[0] += (tx - cur[0]) * k;
    cur[1] += (ty - cur[1]) * k;
    cur[2] += (tw - cur[2]) * k;
    if (tw) cur[3] = th;
    if (!tw && Math.hypot(cur[0], cur[1]) < 0.05 && cur[2] < 0.02) {
      cur = null;
      return { x, y, headingDeg };
    }
    let h = headingDeg;
    if (h != null) {
      const d = ((cur[3] - h + 540) % 360) - 180;
      h = ((h + d * cur[2]) % 360 + 360) % 360;
    }
    return { x: x + cur[0], y: y + cur[1], headingDeg: h };
  };
}

interface Metrics { maxLat: number; maxHeadErr: number }

function runRT(route: ReturnType<typeof buildRoute>, fixes: BufferedFix[]): Metrics {
  const st = createMotionState();
  const out = createMotionSample();
  const snap = makeSnapper();
  const durMs = fixes[fixes.length - 1].atMs;
  let fi = 0;
  const m: Metrics = { maxLat: 0, maxHeadErr: 0 };
  for (let t = 0; t <= durMs; t += 250) {
    while (fi < fixes.length && fixes[fi].atMs <= t) { motionOnFix(st, fixes[fi], fixes[fi].atMs); fi++; }
    motionSample(st, t, out);
    if (!out.valid) continue;
    const s = snap(out.x, out.y, out.headingDeg, out.speedMs / 0.514444, 0.25);
    const near = route.nearest(s);
    m.maxLat = Math.max(m.maxLat, near.d);
    if (s.headingDeg != null) m.maxHeadErr = Math.max(m.maxHeadErr, angErr(s.headingDeg, near.headingDeg));
  }
  return m;
}

function runDelayed(route: ReturnType<typeof buildRoute>, fixes: BufferedFix[]): Metrics {
  const out = createMotionSample();
  const m: Metrics = { maxLat: 0, maxHeadErr: 0 };
  const resolver = (a: BufferedFix, b: BufferedFix) => groundSegmentPath(nav, a.x, a.y, b.x, b.y);
  for (let t = 0; t <= fixes[fixes.length - 1].atMs; t += 250) {
    sampleDelayed(fixes, t, out, resolver);
    if (!out.valid) continue;
    const near = route.nearest(out);
    m.maxLat = Math.max(m.maxLat, near.d);
    if (out.headingDeg != null) m.maxHeadErr = Math.max(m.maxHeadErr, angErr(out.headingDeg, near.headingDeg));
  }
  return m;
}

describe("fase40: ruta real D->J de KIAD con un spike de posicion", () => {
  const route = buildRoute(dijkstra(nearestNode(1400, -728), nearestNode(1447, -1044)));
  const durS = Math.floor(route.total / SPEED);
  const clean = makeFixes(route, durS);
  // Spike a mitad de la recta de J (t=40 s, rumbo sur).
  const spiked = makeFixes(route, durS, 40, 70);

  it("la reproduccion: sin puerta el spike saca el avion de la calle en los dos modos", () => {
    expect(runRT(route, spiked).maxLat).toBeGreaterThan(50);
    expect(runDelayed(route, spiked).maxLat).toBeGreaterThan(60);
  });

  it("con puerta, en tiempo real el spike no se ve: la excursion es la del vuelo limpio", () => {
    const base = runRT(route, clean);
    const prot = runRT(route, gated(spiked));
    expect(prot.maxLat).toBeLessThanOrEqual(base.maxLat + 3);
  });

  it("con puerta, con retraso el spike desaparece (posicion y rumbo acotados)", () => {
    const prot = runDelayed(route, gated(spiked));
    expect(prot.maxLat).toBeLessThanOrEqual(10);
    expect(prot.maxHeadErr).toBeLessThanOrEqual(75);
    // Y el vuelo limpio con retraso ya era bueno: la puerta no lo toca.
    expect(runDelayed(route, gated(clean)).maxLat).toBeLessThanOrEqual(10);
  });

  it("la puerta deja pasar todos los fixes limpios de la ruta", () => {
    expect(gated(clean).length).toBe(clean.length);
  });
});

// Loop sostenido de 180° (la forma de la captura: la calle rodea una
// isla). Verdad sintetica suave (circunferencia R=35) porque la ruta
// del grafo cose dos curvas de empalme y su direccion instantanea
// pega un latigazo que ningun avion real hace; lo que se mide aca es
// el modelo, no el cose.
describe("fase40: loop sostenido de 180° R=35 a 12,6 kt", () => {
  const V = 6.5, R = 35, T0 = 10;
  const ARC_T = (Math.PI * R) / V;
  function truthPos(t: number): { x: number; y: number; headingDeg: number } {
    if (t <= T0) return { x: V * t, y: 0, headingDeg: 90 };
    const cx = V * T0, cy = -R;
    if (t <= T0 + ARC_T) {
      const phi = (V * (t - T0)) / R;
      return {
        x: cx + R * Math.sin(phi),
        y: cy + R * Math.cos(phi),
        headingDeg: 90 + (phi * 180) / Math.PI,
      };
    }
    const t2 = t - T0 - ARC_T;
    return { x: cx - V * t2, y: -2 * R, headingDeg: 270 };
  }
  function distToTruth(x: number, y: number, t: number): number {
    let best = Infinity;
    for (let dt = -8; dt <= 8; dt += 0.1) {
      const p = truthPos(Math.max(0, t + dt));
      best = Math.min(best, Math.hypot(p.x - x, p.y - y));
    }
    return best;
  }
  function runLoop(useGate: boolean, spike: boolean): number {
    const st = createMotionState();
    const out = createMotionSample();
    const gate = createFixGateState();
    let maxD = 0;
    for (let t = 0; t <= 40000; t += 250) {
      if (t % 5000 === 0) {
        const ts = t / 1000;
        const p = truthPos(ts);
        const f: MotionFix = {
          x: p.x, y: p.y, altFt: 0, ground: true,
          gsKt: V / 0.514444, trackDeg: p.headingDeg, vrFpm: 0,
        };
        if (spike && ts === 15) f.x += 70; // spike al este en plena curva
        if (!useGate || gateFix(gate, f, t)) motionOnFix(st, f, t);
      }
      motionSample(st, t, out);
      if (out.valid) maxD = Math.max(maxD, distToTruth(out.x, out.y, t / 1000));
    }
    return maxD;
  }

  it("con fixes perfectos el modelo se mantiene sobre la calle todo el loop (candidato 2 descartado)", () => {
    expect(runLoop(false, false)).toBeLessThanOrEqual(15);
  });

  it("un spike en plena curva: sin puerta se adopta entero; con puerta la excursion se acota al costo de predecir un intervalo", () => {
    expect(runLoop(false, true)).toBeGreaterThan(60);
    expect(runLoop(true, true)).toBeLessThanOrEqual(45);
  });
});
