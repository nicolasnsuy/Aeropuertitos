import { useEffect, useMemo, useRef, useState } from "react";
import type { AirportConfig, Geometry, LiveAircraft, LiveData, NasrData, TaxiRouteData } from "./types";
import { airlineForCallsign } from "./airlines";

const R = 6371000;
const DEG = Math.PI / 180;

function project(lat: number, lon: number, oLat: number, oLon: number): [number, number] {
  return [
    (lon - oLon) * DEG * R * Math.cos(oLat * DEG),
    (lat - oLat) * DEG * R,
  ];
}

interface Track {
  prev: [number, number];
  curr: [number, number];
  prevAt: number;
  currAt: number;
  data: LiveAircraft;
}

const KIND_STYLE: Record<string, { fill?: string; stroke?: string; width?: number }> = {
  apron: { fill: "#cfc9b8" },
  terminal: { fill: "#e8e2d4", stroke: "#8a8378" },
  hangar: { fill: "#d9d4c7", stroke: "#8a8378" },
  runway: { stroke: "#565a5f", width: 45 },
  taxiway: { stroke: "#b9b9b4", width: 18 },
  parking_position: { stroke: "#a33b32", width: 2 },
};

function drawPlane(ctx: CanvasRenderingContext2D, size: number) {
  // Silueta simple de avion vista desde arriba, nariz hacia -Y (norte).
  const s = size;
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.lineTo(s * 0.16, -s * 0.25);
  ctx.lineTo(s * 0.95, s * 0.35);
  ctx.lineTo(s * 0.95, s * 0.55);
  ctx.lineTo(s * 0.16, s * 0.38);
  ctx.lineTo(s * 0.13, s * 0.8);
  ctx.lineTo(s * 0.45, s * 1.0);
  ctx.lineTo(s * 0.45, s * 1.12);
  ctx.lineTo(0, s * 0.95);
  ctx.lineTo(-s * 0.45, s * 1.12);
  ctx.lineTo(-s * 0.45, s * 1.0);
  ctx.lineTo(-s * 0.13, s * 0.8);
  ctx.lineTo(-s * 0.16, s * 0.38);
  ctx.lineTo(-s * 0.95, s * 0.55);
  ctx.lineTo(-s * 0.95, s * 0.35);
  ctx.lineTo(-s * 0.16, -s * 0.25);
  ctx.closePath();
}

// Salida y puesta del sol (algoritmo NOAA simplificado), en minutos UTC.
// Regla de noche de la Fase 2: es de dia desde 30 min antes de la salida del
// sol hasta 30 min despues de la puesta (aprox. el crepusculo civil); el
// resto es noche.
function sunMinutesUTC(date: Date, lat: number, lon: number): { sunrise: number; sunset: number } {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const doy = Math.floor((date.getTime() - start) / 86400000);
  const lngHour = lon / 15;
  const calc = (isRise: boolean) => {
    const t = doy + ((isRise ? 6 : 18) - lngHour) / 24;
    const M = 0.9856 * t - 3.289;
    let L = M + 1.916 * Math.sin(M * DEG) + 0.02 * Math.sin(2 * M * DEG) + 282.634;
    L = ((L % 360) + 360) % 360;
    let RA = Math.atan(0.91764 * Math.tan(L * DEG)) / DEG;
    RA = ((RA % 360) + 360) % 360;
    RA += Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90;
    RA /= 15;
    const sinDec = 0.39782 * Math.sin(L * DEG);
    const cosDec = Math.cos(Math.asin(sinDec));
    const cosH = (Math.cos(90.833 * DEG) - sinDec * Math.sin(lat * DEG)) / (cosDec * Math.cos(lat * DEG));
    if (cosH > 1 || cosH < -1) return isRise ? 0 : 1439;
    let H = Math.acos(cosH) / DEG;
    if (isRise) H = 360 - H;
    H /= 15;
    const T = H + RA - 0.06571 * t - 6.622;
    let UT = T - lngHour;
    UT = ((UT % 24) + 24) % 24;
    return UT * 60;
  };
  return { sunrise: calc(true), sunset: calc(false) };
}

function isNightAtAirport(cfg: AirportConfig, now = new Date()): boolean {
  const { sunrise, sunset } = sunMinutesUTC(now, cfg.lat, cfg.lon);
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  return !(mins >= sunrise - 30 && mins <= sunset + 30);
}

function fmtAge(sec: number | null | undefined): string {
  if (sec == null) return "sin datos";
  if (sec < 5) return "ahora";
  if (sec < 90) return `hace ${sec} s`;
  return `hace ${Math.round(sec / 60)} min`;
}

export default function App() {
  const tvMode = new URLSearchParams(location.search).get("tv") === "1";
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [airports, setAirports] = useState<AirportConfig[]>([]);
  const [icao, setIcao] = useState("KIAD");
  const [geometry, setGeometry] = useState<Geometry | null>(null);
  const [live, setLive] = useState<LiveData | null>(null);
  const [search, setSearch] = useState("");
  const [selectedHex, setSelectedHex] = useState<string | null>(null);
  const [follow, setFollow] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [nasr, setNasr] = useState<NasrData | null>(null);
  const [mode, setMode] = useState<"auto" | "dia" | "noche">("auto");
  const [nightTick, setNightTick] = useState(0);
  const [taxiRoute, setTaxiRoute] = useState<TaxiRouteData | null>(null);

  const viewRef = useRef({ cx: 0, cy: 0, scale: 0.09 }); // centro en metros, px por metro
  const dragRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const tracksRef = useRef<Map<string, Track>>(new Map());
  const liveRef = useRef<LiveData | null>(null);
  const selectedRef = useRef<string | null>(null);
  const followRef = useRef(false);
  const tvRef = useRef<{ hex: string | null; since: number }>({ hex: null, since: 0 });
  const nightRef = useRef(false);
  const routeRef = useRef<TaxiRouteData | null>(null);
  const lightsRef = useRef<{ x: number; y: number; c: string; r: number }[]>([]);
  liveRef.current = live;
  selectedRef.current = selectedHex;
  followRef.current = follow;
  routeRef.current = taxiRoute;

  const cfgNow = airports.find((a) => a.icao === icao);
  const night = mode === "noche" ? true : mode === "dia" ? false : cfgNow ? isNightAtAirport(cfgNow) : false;
  nightRef.current = night;
  void nightTick;

  // Reloj para reevaluar el modo automatico dia/noche cada minuto
  useEffect(() => {
    const id = setInterval(() => setNightTick((t) => t + 1), 60000);
    return () => clearInterval(id);
  }, []);

  // Datos NASR (luces de pista) del aeropuerto elegido
  useEffect(() => {
    setNasr(null);
    fetch(`/geometry/${icao}-nasr.json`)
      .then((r) => (r.ok ? r.json() : null))
      .then(setNasr)
      .catch(() => setNasr(null));
  }, [icao]);

  // Carga de aeropuertos y geometria
  useEffect(() => {
    fetch("/api/airports").then((r) => r.json()).then(setAirports).catch(() => {});
  }, []);

  useEffect(() => {
    setGeometry(null);
    setSelectedHex(null);
    tracksRef.current.clear();
    fetch(`/api/geometry/${icao}`)
      .then((r) => r.json())
      .then((g) => {
        setGeometry(g);
        // Encuadre inicial segun la extension de la geometria
        let max = 1000;
        for (const f of g.features) for (const [x, y] of f.path) max = Math.max(max, Math.abs(x), Math.abs(y));
        const minSide = Math.min(window.innerWidth, window.innerHeight);
        viewRef.current = { cx: 0, cy: 0, scale: minSide / (2.3 * max) };
      })
      .catch(() => {});
  }, [icao]);

  // Poll de datos en vivo cada 5 s
  useEffect(() => {
    let alive = true;
    const load = () => {
      fetch(`/api/live/${icao}`)
        .then((r) => r.json())
        .then((d: LiveData) => {
          if (!alive) return;
          setLive(d);
          const now = performance.now();
          const map = tracksRef.current;
          const seen = new Set<string>();
          for (const a of d.aircraft) {
            seen.add(a.hex);
            const pos = project(a.lat, a.lon, d.airport.lat, d.airport.lon);
            const t = map.get(a.hex);
            if (t) {
              t.prev = t.curr;
              t.prevAt = t.currAt;
              t.curr = pos;
              t.currAt = now;
              t.data = a;
            } else {
              map.set(a.hex, { prev: pos, curr: pos, prevAt: now, currAt: now, data: a });
            }
          }
          for (const hex of [...map.keys()]) if (!seen.has(hex)) map.delete(hex);
        })
        .catch(() => {});
    };
    load();
    const id = setInterval(load, 5000);
    return () => { alive = false; clearInterval(id); };
  }, [icao]);

  const selected = useMemo(
    () => live?.aircraft.find((a) => a.hex === selectedHex) ?? null,
    [live, selectedHex]
  );

  // Ruta de rodaje predicha del avion seleccionado (solo en tierra).
  // Regla: si esta en un stand o en movimiento va a la pista de despegue (dep);
  // si esta detenido fuera de stand, va a la zona de terminales (arr).
  const departingKey = live?.atis?.departing.join(",") ?? "";
  useEffect(() => {
    if (!selected || !selected.ground) {
      setTaxiRoute(null);
      return;
    }
    const to = selected.stand || (selected.speedKt ?? 0) > 2 ? "dep" : "arr";
    let alive = true;
    fetch(`/api/taxi-route/${icao}?fromLat=${selected.lat}&fromLon=${selected.lon}&to=${to}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (alive) setTaxiRoute(d); })
      .catch(() => { if (alive) setTaxiRoute(null); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [icao, selected?.hex, selected?.ground, selected?.stand, departingKey]);

  // Luces de pista precalculadas (borde cada 60 m, centerline cada 15 m si
  // NASR dice que la pista lo tiene). Solo se dibujan de noche.
  const lights = useMemo(() => {
    if (!geometry || !nasr) return [] as { x: number; y: number; c: string; r: number }[];
    const pts: { x: number; y: number; c: string; r: number }[] = [];
    const nasrByRef = new Map<string, NasrData["runways"][number]>();
    for (const r of nasr.runways) {
      nasrByRef.set(r.id.toUpperCase(), r);
      nasrByRef.set(r.id.split("/").reverse().join("/").toUpperCase(), r);
    }
    for (const f of geometry.features) {
      if (f.kind !== "runway" || f.path.length < 2) continue;
      const nr = f.ref ? nasrByRef.get(f.ref.toUpperCase()) : undefined;
      const a = f.path[0];
      const b = f.path[f.path.length - 1];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const len = Math.hypot(dx, dy);
      if (len < 100) continue;
      const ux = dx / len, uy = dy / len;
      const nx = -uy, ny = ux;
      const halfW = (f.width && f.width > 0 ? f.width : 45) / 2 + 3;
      if (nr?.edgeLights) {
        for (let d = 0; d <= len; d += 60) {
          for (const s of [-1, 1]) {
            pts.push({ x: a[0] + ux * d + nx * halfW * s, y: a[1] + uy * d + ny * halfW * s, c: "#ffd98a", r: 7 });
          }
        }
      }
      if (nr?.ends.some((e) => e.centerline)) {
        for (let d = 7; d < len; d += 15) {
          pts.push({ x: a[0] + ux * d, y: a[1] + uy * d, c: "#ffffff", r: 5 });
        }
      }
    }
    return pts;
  }, [geometry, nasr]);
  lightsRef.current = lights;

  // Loop de dibujo
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    let raf = 0;

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const dpr = window.devicePixelRatio || 1;
      const W = window.innerWidth, H = window.innerHeight;
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr; canvas.height = H * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const isNight = nightRef.current;
      ctx.fillStyle = isNight ? "#243528" : "#b7c9a8";
      ctx.fillRect(0, 0, W, H);

      const view = viewRef.current;
      const now = performance.now();

      // Modo TV / seguir: centrar en el avion elegido
      let followHex: string | null = null;
      if (tvMode) {
        const air = [...tracksRef.current.values()].filter((t) => !t.data.ground);
        if (!tvRef.current.hex || now - tvRef.current.since > 45000 || !tracksRef.current.has(tvRef.current.hex)) {
          const pick = air[Math.floor(Math.random() * Math.max(air.length, 1))];
          tvRef.current = { hex: pick?.data.hex ?? null, since: now };
        }
        followHex = tvRef.current.hex;
        if (view.scale < 0.35) view.scale = 0.35;
      } else if (followRef.current) {
        followHex = selectedRef.current;
      }
      if (followHex) {
        const t = tracksRef.current.get(followHex);
        if (t) {
          const k = Math.min(1, Math.max(0, (now - t.prevAt) / Math.max(1, t.currAt - t.prevAt)));
          view.cx = t.prev[0] + (t.curr[0] - t.prev[0]) * k;
          view.cy = t.prev[1] + (t.curr[1] - t.prev[1]) * k;
        }
      }

      const toScreen = (x: number, y: number): [number, number] => [
        W / 2 + (x - view.cx) * view.scale,
        H / 2 - (y - view.cy) * view.scale,
      ];

      // Geometria
      if (geometry) {
        const NIGHT_STYLE: Record<string, { fill?: string; stroke?: string; width?: number }> = {
          apron: { fill: "#4c4c45" },
          terminal: { fill: "#5d594f", stroke: "#2c2c28" },
          hangar: { fill: "#52504a", stroke: "#2c2c28" },
          runway: { stroke: "#33373b", width: 45 },
          taxiway: { stroke: "#40464a", width: 18 },
          parking_position: { stroke: "#7e2d26", width: 2 },
        };
        const styleSet = isNight ? NIGHT_STYLE : KIND_STYLE;
        const order = ["apron", "taxiway", "runway", "terminal", "hangar", "parking_position"];
        const sorted = [...geometry.features].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
        for (const f of sorted) {
          const st = styleSet[f.kind] || { stroke: "#999" };
          ctx.beginPath();
          f.path.forEach(([x, y], i) => {
            const [sx, sy] = toScreen(x, y);
            if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
          });
          if (f.polygon) {
            ctx.closePath();
            if (st.fill) { ctx.fillStyle = st.fill; ctx.fill(); }
            if (st.stroke) { ctx.strokeStyle = st.stroke; ctx.lineWidth = 1; ctx.stroke(); }
          } else {
            const wMeters = f.width && f.width > 0 ? f.width : st.width ?? 10;
            ctx.strokeStyle = st.stroke || "#999";
            ctx.lineWidth = Math.max(1, wMeters * view.scale);
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.stroke();
            if (f.kind === "runway" && f.ref && view.scale > 0.05) {
              // Numero de pista en ambos extremos
              ctx.fillStyle = "#fff";
              ctx.font = `600 ${Math.max(9, 30 * view.scale)}px system-ui, sans-serif`;
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              const parts = f.ref.split("/");
              const ends: [number, [number, number]][] = [[0, [f.path[0][0], f.path[0][1]]], [1, f.path[f.path.length - 1]]];
              ends.forEach(([idx, p], j) => {
                const label = parts[j] || parts[0];
                if (!label) return;
                const [sx, sy] = toScreen(p[0], p[1]);
                ctx.fillText(label, sx, sy);
              });
            }
          }
        }
      }

      // De noche: brillo verde de centerline de taxiways y luces de pista NASR
      if (isNight && geometry) {
        ctx.save();
        ctx.strokeStyle = "rgba(64, 255, 170, 0.20)";
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        for (const f of geometry.features) {
          if (f.kind !== "taxiway" || f.polygon) continue;
          ctx.beginPath();
          f.path.forEach(([x, y], i) => {
            const [sx, sy] = toScreen(x, y);
            if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
          });
          ctx.stroke();
        }
        for (const p of lightsRef.current) {
          const [sx, sy] = toScreen(p.x, p.y);
          if (sx < -20 || sy < -20 || sx > W + 20 || sy > H + 20) continue;
          const r = Math.max(1.6, p.r * view.scale);
          ctx.globalAlpha = 0.22;
          ctx.fillStyle = p.c;
          ctx.beginPath(); ctx.arc(sx, sy, r * 2.1, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 0.95;
          ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
        }
        ctx.restore();
      }

      // Stands: ocupados con marcador lleno, libres como puntos tenues
      const standsList = liveRef.current?.stands?.list ?? [];
      if (standsList.length && view.scale > 0.05) {
        for (const s of standsList) {
          const [sx, sy] = toScreen(s.x, s.y);
          if (sx < -10 || sy < -10 || sx > W + 10 || sy > H + 10) continue;
          if (s.occupied) {
            ctx.fillStyle = "#e67e22";
            ctx.strokeStyle = "#1d2733";
            ctx.lineWidth = 1;
            ctx.beginPath(); ctx.arc(sx, sy, Math.max(3, 9 * view.scale), 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          } else {
            ctx.fillStyle = isNight ? "rgba(255,255,255,0.20)" : "rgba(29,39,51,0.20)";
            ctx.beginPath(); ctx.arc(sx, sy, Math.max(1.5, 5 * view.scale), 0, Math.PI * 2); ctx.fill();
          }
        }
      }

      // Ruta de rodaje predicha del avion seleccionado (punteada, es estimacion)
      const route = routeRef.current;
      if (route && selectedRef.current) {
        ctx.save();
        ctx.strokeStyle = "#ffd54a";
        ctx.lineWidth = 2.5;
        ctx.setLineDash([9, 8]);
        ctx.beginPath();
        route.points.forEach(([x, y], i) => {
          const [sx, sy] = toScreen(x, y);
          if (i === 0) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        });
        ctx.stroke();
        ctx.restore();
      }

      // Aviones interpolados
      const q = search.trim().toUpperCase();
      for (const t of tracksRef.current.values()) {
        const a = t.data;
        if (q && !(a.callsign || "").toUpperCase().includes(q) && !(a.reg || "").toUpperCase().includes(q) && !(a.type || "").toUpperCase().includes(q)) continue;
        const k = Math.min(1, Math.max(0, (now - t.prevAt) / Math.max(1, t.currAt - t.prevAt)));
        const x = t.prev[0] + (t.curr[0] - t.prev[0]) * k;
        const y = t.prev[1] + (t.curr[1] - t.prev[1]) * k;
        const [sx, sy] = toScreen(x, y);
        if (sx < -60 || sy < -60 || sx > W + 60 || sy > H + 60) continue;
        const base = a.category === "A5" || a.category === "A4" ? 15 : a.category === "A3" ? 12 : 9;
        const size = Math.max(6, base * Math.min(1.6, Math.max(0.55, view.scale * 2.2))) * (a.ground ? 0.75 : 1);
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(((a.track ?? 0) * Math.PI) / 180);
        ctx.globalAlpha = a.ground ? 0.65 : 1;
        drawPlane(ctx, size);
        const airline = airlineForCallsign(a.callsign);
        ctx.fillStyle = selectedRef.current === a.hex ? "#ffd54a" : airline?.color ?? "#ffffff";
        ctx.fill();
        ctx.lineWidth = 1.2;
        ctx.strokeStyle = "#1d2733";
        ctx.stroke();
        ctx.restore();
        if (view.scale > 0.045 || selectedRef.current === a.hex) {
          ctx.font = "600 10px system-ui, sans-serif";
          ctx.textAlign = "left";
          ctx.textBaseline = "middle";
          const label = a.callsign || a.reg || a.hex;
          ctx.fillStyle = "rgba(255,255,255,0.75)";
          const w = ctx.measureText(label).width;
          ctx.fillRect(sx + size + 3, sy - 7, w + 4, 14);
          ctx.fillStyle = "#1d2733";
          ctx.fillText(label, sx + size + 5, sy);
        }
      }
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [geometry, search, tvMode]);

  // Interaccion: pan, zoom, click para seleccionar
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onDown = (e: PointerEvent) => {
      dragRef.current = { x: e.clientX, y: e.clientY, moved: false };
      canvas.classList.add("dragging");
      canvas.setPointerCapture(e.pointerId);
    };
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = e.clientX - d.x, dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      if (d.moved) {
        const v = viewRef.current;
        v.cx -= dx / v.scale;
        v.cy += dy / v.scale;
        d.x = e.clientX; d.y = e.clientY;
        if (followRef.current) setFollow(false);
      }
    };
    const onUp = (e: PointerEvent) => {
      canvas.classList.remove("dragging");
      const d = dragRef.current;
      dragRef.current = null;
      if (!d || d.moved) return;
      // Hit test: avion mas cercano a 22 px
      const v = viewRef.current;
      let best: string | null = null;
      let bestDist = 24;
      for (const t of tracksRef.current.values()) {
        const sx = window.innerWidth / 2 + (t.curr[0] - v.cx) * v.scale;
        const sy = window.innerHeight / 2 - (t.curr[1] - v.cy) * v.scale;
        const dist = Math.hypot(sx - e.clientX, sy - e.clientY);
        if (dist < bestDist) { bestDist = dist; best = t.data.hex; }
      }
      setSelectedHex(best);
      if (!best) setFollow(false);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = viewRef.current;
      const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15;
      v.scale = Math.min(2.5, Math.max(0.02, v.scale * factor));
    };
    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, []);

  const airborne = live?.aircraft.filter((a) => !a.ground).length ?? 0;
  const onGround = (live?.aircraft.length ?? 0) - airborne;

  return (
    <>
      <canvas ref={canvasRef} className="map" />
      {!tvMode && (
        <div className="panel">
          <h1>Aeropuertitos</h1>
          <select value={icao} onChange={(e) => setIcao(e.target.value)} aria-label="Aeropuerto">
            {airports.map((a) => (
              <option key={a.icao} value={a.icao}>
                {a.iata} · {a.name}
              </option>
            ))}
          </select>

          <h2>Detalle del aeropuerto</h2>
          <div className="row"><span>Aterrizan</span><b>{live?.atis?.landing.join(", ") || "sin datos"}</b></div>
          <div className="row"><span>Despegan</span><b>{live?.atis?.departing.join(", ") || "sin datos"}</b></div>
          <div className="row"><span>En el aire</span><b>{airborne}</b></div>
          <div className="row"><span>En tierra</span><b>{onGround}</b></div>
          <div className="row"><span>Puertas ocupadas</span><b>{live?.stands ? `${live.stands.occupied} de ${live.stands.total}` : "sin datos"}</b></div>

          <h2>Modo visual</h2>
          <select value={mode} onChange={(e) => setMode(e.target.value as "auto" | "dia" | "noche")} aria-label="Modo dia/noche">
            <option value="auto">Automático ({night ? "noche" : "día"} en {icao.replace(/^K/, "")})</option>
            <option value="dia">Día</option>
            <option value="noche">Noche</option>
          </select>
          {night && nasr && <p className="sub">Luces de pista según FAA NASR: borde {nasr.runways[0]?.edgeLights ?? ""} y centerline donde la pista lo tiene.</p>}

          <h2>Buscar</h2>
          <input type="text" placeholder="Callsign, matrícula o tipo..." value={search} onChange={(e) => setSearch(e.target.value)} />

          <h2>ATIS {live?.atis?.code ? `· Info ${live.atis.code}` : ""}</h2>
          {live?.atis ? (
            <>
              <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                <span className="atis-code">{live.atis.code ?? "?"}</span>
                <span className="sub">
                  {live.atis.time ? `${live.atis.time}Z` : ""}
                  <br />Actualizado {fmtAge(live.feeds.atis?.ageSec)}
                </span>
              </div>
              <p className="atis-text">{live.atis.text}</p>
            </>
          ) : (
            <p className="sub">Sin ATIS todavía.</p>
          )}

          <h2>METAR</h2>
          {live?.metar ? (
            <>
              <div className="row"><span>Viento</span><b>{live.metar.windDir ?? "VRB"}° a {live.metar.windKt ?? "?"} kt{live.metar.gustKt ? `, ráfagas ${live.metar.gustKt} kt` : ""}</b></div>
              <div className="row"><span>Visibilidad</span><b>{live.metar.visibility ?? "?"} SM</b></div>
              <div className="row"><span>Temperatura</span><b>{live.metar.tempC ?? "?"} °C</b></div>
              <div className="row"><span>Categoría</span><b>{live.metar.flightCategory ?? "?"}</b></div>
            </>
          ) : (
            <p className="sub">Sin METAR todavía.</p>
          )}

          <h2>Fuentes en vivo</h2>
          {live &&
            Object.entries(live.feeds).map(([name, f]) => (
              <div className="row" key={name}>
                <span>{name}</span>
                <b className={f.ok ? "feed-ok" : "feed-bad"}>{f.ok ? fmtAge(f.ageSec) : "con error"}</b>
              </div>
            ))}

          {selected && (
            <div className="detail">
              <h3>{selected.callsign || selected.reg || selected.hex}</h3>
              {airlineForCallsign(selected.callsign) && (
                <div className="row">
                  <span>Aerolínea</span>
                  <b>
                    <span style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, background: airlineForCallsign(selected.callsign)!.color, marginRight: 5, border: "1px solid #1d2733" }} />
                    {airlineForCallsign(selected.callsign)!.name}
                  </b>
                </div>
              )}
              <div className="row"><span>Matrícula</span><b>{selected.reg ?? "?"}</b></div>
              {selected.ground && <div className="row"><span>Stand/Puerta</span><b>{selected.stand ?? "fuera de stand"}</b></div>}
              {selected.ground && taxiRoute && (
                <div className="row">
                  <span>Ruta predicha</span>
                  <b>{Math.round(taxiRoute.lengthM)} m{taxiRoute.target.type === "dep" ? ` a pista ${taxiRoute.target.runway ?? ""}` : " a terminales"}</b>
                </div>
              )}
              <div className="row"><span>Tipo</span><b>{selected.type ?? "?"} {selected.desc ? `· ${selected.desc}` : ""}</b></div>
              <div className="row"><span>Año</span><b>{selected.year ?? "?"}</b></div>
              <div className="row"><span>Altitud</span><b>{selected.ground ? "en tierra" : `${selected.altFt ?? "?"} ft`}</b></div>
              <div className="row"><span>Velocidad</span><b>{selected.speedKt ?? "?"} kt</b></div>
              <div className="row"><span>Rumbo</span><b>{selected.track ?? "?"}°</b></div>
              <div className="row"><span>Vertical</span><b>{selected.vertRate ?? "?"} ft/min</b></div>
              <div className="row"><span>Squawk</span><b>{selected.squawk ?? "?"}</b></div>
              <div className="row"><span>Posición</span><b>{fmtAge(selected.seenSec)}</b></div>
              <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
                <button className={follow ? "on" : ""} onClick={() => setFollow(!follow)}>
                  {follow ? "Siguiendo" : "Seguir"}
                </button>
                <button onClick={() => { setSelectedHex(null); setFollow(false); }}>Cerrar</button>
              </div>
            </div>
          )}

          <h2>Créditos</h2>
          <p className="sub">
            <button onClick={() => setShowAbout(!showAbout)}>{showAbout ? "Ocultar" : "Ver atribuciones"}</button>
          </p>
          {showAbout && (
            <div className="sub">
              <p>Mapa: © OpenStreetMap contributors (ODbL). Aviones: adsb.fi (uso personal, no comercial) con respaldo de adsb.lol. ATIS: atis.info. Datos de pistas: FAA NASR. METAR: aviationweather.gov.</p>
              <p>Proyecto interno de fan, sin afiliación con IAD, MWAA, adsb.fi, atis.info ni ninguna de las fuentes. Sin login, para uso en la red local.</p>
            </div>
          )}
        </div>
      )}
    </>
  );
}
