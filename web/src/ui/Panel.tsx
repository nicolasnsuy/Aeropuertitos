// Tarjeta unica de la vista de tinta (Fase 23): inicio, paginas internas y
// ficha del avion. En el celular es una hoja inferior.
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  acarsStateText,
  acarsUrl,
  acarsUsageText,
  formatAcarsTime,
  type AcarsMessage,
  type AcarsResponse,
} from "../acars";
import { formatLatLon, parseAcarsMessage, summarizeAcarsFlight } from "../acarsParse";
import { collectionCards } from "../collectionInk";
import type { CollectionState } from "../collection";
import type { GlBridge } from "../gl/renderer";
import { resolveLivery } from "../liveries";
import type { SelectedInfo } from "../selectedInfo";
import type { AirportConfig, LiveAircraft, LiveData } from "../types";
import Preview from "./Preview";

type Page = "inicio" | "coleccion" | "creditos" | "detalle";
export type LightMode = "auto" | "dia" | "noche";

export interface PanelProps {
  bridge: GlBridge;
  airports: AirportConfig[];
  scene: string;
  regional: string;
  onScene: (id: string) => void;
  focus: string;
  regionalIcaos: string[];
  onFocus: (icao: string) => void;
  live: LiveData | null;
  localTime: string | null;
  // Segundos de retraso vigentes, o null en tiempo real.
  delaySec: number | null;
  light: LightMode;
  onLight: (m: LightMode) => void;
  aircraft: LiveAircraft[];
  collection: CollectionState;
  onResetCollection: () => void;
  collapsed: boolean;
  onCollapsed: (v: boolean) => void;
  sel: SelectedInfo | null;
  follow: boolean;
  onFollow: (v: boolean) => void;
  onPick: (hex: string) => void;
  onClear: () => void;
  onTv: () => void;
  fmtAge: (sec: number | null | undefined) => string;
}

export function searchAircraft(list: LiveAircraft[], query: string): LiveAircraft[] {
  const q = query.trim().toUpperCase();
  if (q.length < 2) return [];
  return list
    .filter((a) => [a.callsign, a.reg, a.type].some((v) => v?.toUpperCase().includes(q)))
    .slice(0, 8);
}

const Row = ({ k, children }: { k: string; children: ReactNode }) => (
  <div className="p-row"><span>{k}</span><b>{children}</b></div>
);

export default function Panel(p: PanelProps) {
  const [page, setPage] = useState<Page>("inicio");
  const [query, setQuery] = useState("");
  const { sel } = p;
  const hasSel = sel !== null;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !hasSel) setPage("inicio");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasSel]);

  const hits = useMemo(() => searchAircraft(p.aircraft, query), [p.aircraft, query]);
  const open = hasSel || !p.collapsed;

  const inner = (title: string, back: () => void, body: ReactNode) => (
    <>
      <div className="p-head">
        <button className="p-icon" onClick={back} aria-label="Volver">←</button>
        <h1>{title}</h1>
      </div>
      <div className="p-body">{body}</div>
    </>
  );

  let content: ReactNode;
  if (sel) {
    content = inner(sel.title, p.onClear, <AircraftPage {...p} sel={sel} />);
  } else if (open && page === "coleccion") {
    content = inner("Colección", () => setPage("inicio"), <CollectionPage {...p} />);
  } else if (open && page === "creditos") {
    content = inner("Créditos", () => setPage("inicio"), <Credits />);
  } else if (open && page === "detalle") {
    content = inner("Detalle del aeropuerto", () => setPage("inicio"), <DetailPage {...p} />);
  } else {
    content = (
      <>
        <div className="p-head">
          <h1>Aeropuertitos</h1>
          <button
            className="p-icon"
            onClick={() => p.onCollapsed(!p.collapsed)}
            aria-label={p.collapsed ? "Mostrar menú (M)" : "Ocultar menú (M)"}
            aria-expanded={!p.collapsed}
          >{p.collapsed ? "☰" : "–"}</button>
        </div>
        <div className="p-scenes" role="group" aria-label="Aeropuerto">
          {[...p.airports.map((a) => [a.icao, a.iata]), [p.regional, "Regional"]].map(([id, label]) => (
            <button key={id} aria-pressed={p.scene === id} onClick={() => p.onScene(id)}>{label}</button>
          ))}
        </div>
        {open && (
          <div className="p-body">
            <input
              type="text" placeholder="Buscar vuelo, matrícula o tipo" aria-label="Buscar avión"
              value={query} onChange={(e) => setQuery(e.target.value)}
            />
            {query.trim().length >= 2 ? (
              <div className="p-hits">
                {hits.map((a) => (
                  <button key={a.hex} onClick={() => { setQuery(""); p.onPick(a.hex); }}>
                    <b>{a.callsign || a.reg || a.hex}</b>
                    <span>{[a.type, a.reg].filter(Boolean).join(" · ")}</span>
                  </button>
                ))}
                {hits.length === 0 && <p>Ningún avión coincide.</p>}
              </div>
            ) : (
              <p>
                Los aviones de Dulles y Reagan National, en miniatura. Tocá uno para ver su ficha.{" "}
                {p.delaySec === null
                  ? "En tiempo real."
                  : p.delaySec > 0 ? `Se ve lo que pasó hace ${p.delaySec} s.` : "Cargando el tráfico."}
              </p>
            )}
            <nav>
              <button onClick={() => setPage("coleccion")}>Colección<i>›</i></button>
              <button onClick={p.onTv}>Modo TV<i>›</i></button>
              <button onClick={() => setPage("creditos")}>Créditos<i>›</i></button>
              <button onClick={() => setPage("detalle")}>Detalle del aeropuerto<i>›</i></button>
            </nav>
          </div>
        )}
      </>
    );
  }

  return <section className="ink-panel" aria-label="Aeropuertitos">{content}</section>;
}

function AircraftPage({ sel, bridge, follow, onFollow, fmtAge, airports, scene, regional, aircraft }: PanelProps & { sel: SelectedInfo }) {
  const a = aircraft.find((x) => x.hex === sel.hex);
  const livery = resolveLivery(a?.callsign, sel.reg);
  const age = sel.year ? new Date().getFullYear() - sel.year : null;
  return (
    <>
      <div className="p-preview">
        <Preview
          bridge={bridge} livery={livery} type={sel.type} reg={sel.reg} category={a?.category ?? null}
          spin w={232} h={136}
        />
      </div>
      <p className="p-airline">
        {sel.airlineName ?? sel.liveryAirline ?? "Sin aerolínea"}
        {sel.liverySpecial ? ` · ★ ${sel.liveryName}` : ""}
      </p>
      <Row k="Tipo">{sel.typeDesc ?? sel.type ?? "?"}</Row>
      <Row k="Matrícula">{sel.reg ?? "?"}</Row>
      {age !== null && <Row k="Edad">{age <= 0 ? "nuevo" : `${age} ${age === 1 ? "año" : "años"}`} ({sel.year})</Row>}
      {scene === regional && <Row k="Aeropuerto">{airports.find((x) => x.icao === sel.srcIcao)?.iata ?? sel.srcIcao}</Row>}
      {sel.ground
        ? <Row k="Puesto">{sel.stand ?? "en rodaje"}</Row>
        : <Row k="Altitud">{sel.altFt != null ? `${sel.altFt.toLocaleString("es")} ft` : "?"}</Row>}
      {sel.lastHeardSec == null && <Row k="Velocidad">{sel.speedKt != null ? `${sel.speedKt} kt` : "?"}</Row>}
      <Row k="Última señal">{sel.lastHeardSec != null ? fmtAge(sel.lastHeardSec) : "en vivo"}</Row>
      <button className="p-main" aria-pressed={follow} onClick={() => onFollow(!follow)}>
        {follow ? "Siguiendo" : "Seguir"}
      </button>
      <AcarsSection icao={sel.srcIcao} callsign={a?.callsign ?? null} tail={sel.reg} hex={sel.hex} />
    </>
  );
}

// Fase 33: ACARS a pedido. Nada se carga solo: el boton es el unico
// gatillo, porque del otro lado hay un cupo free de Airframes que
// cuidar (el server ademas guarda en un store local con TTL 5 min).
type AcarsUi =
  | { phase: "idle" }
  | { phase: "loading" }
  | { phase: "error" }
  | { phase: "done"; data: AcarsResponse };

function AcarsSection({ icao, callsign, tail, hex }: { icao: string; callsign: string | null; tail: string | null; hex: string }) {
  const [ui, setUi] = useState<AcarsUi>({ phase: "idle" });
  const hexRef = useRef(hex);
  hexRef.current = hex;
  useEffect(() => { setUi({ phase: "idle" }); }, [hex]);

  const load = async () => {
    const forHex = hex;
    setUi({ phase: "loading" });
    try {
      const res = await fetch(acarsUrl(icao, callsign, tail));
      if (!res.ok) throw new Error(String(res.status));
      const data = (await res.json()) as AcarsResponse;
      if (hexRef.current === forHex) setUi({ phase: "done", data });
    } catch {
      if (hexRef.current === forHex) setUi({ phase: "error" });
    }
  };

  return (
    <>
      <h2>ACARS</h2>
      {ui.phase === "done" && <AcarsResult data={ui.data} />}
      {ui.phase === "error" && <p>No se pudo consultar el servidor.</p>}
      <button className="p-main" disabled={ui.phase === "loading"} onClick={load}>
        {ui.phase === "loading" ? "Buscando…" : ui.phase === "done" ? "Actualizar ACARS" : "Ver ACARS"}
      </button>
    </>
  );
}

// Fase 34: cada mensaje se muestra parseado (acarsParse.ts, puro y
// local): chip de etiqueta con su nombre legible, campos con nombre
// y resumen; el cuerpo crudo queda detras de «ver crudo».
function acarsMetaBits(m: AcarsMessage): string[] {
  const bits: string[] = [];
  const link =
    m.sourceType === "vdl"
      ? "VDL2"
      : m.sourceType === "acars"
        ? "ACARS"
        : m.sourceType === "hfdl"
          ? "HFDL"
          : m.sourceType === "aero-acars" || m.sourceType === "satcom"
            ? "SATCOM"
            : null;
  if (link) bits.push(link);
  if (typeof m.frequency === "number") bits.push(`${m.frequency} MHz`);
  if (m.linkDirection === "downlink") bits.push("↓ del avión");
  if (m.linkDirection === "uplink") bits.push("↑ al avión");
  const ground = m.linkDirection === "downlink" ? m.toHex : m.linkDirection === "uplink" ? m.fromHex : null;
  if (ground) bits.push(`est. ${ground}`);
  if (m.station) bits.push(m.station);
  if (m.blockId) bits.push(`bloque ${m.blockId}`);
  if (m.messageNumber) bits.push(`nº ${m.messageNumber}`);
  if (typeof m.error === "number" && m.error > 0) bits.push(`error ${m.error}`);
  return bits;
}

// Fase 35: memo. La ficha se re-renderiza por causas ajenas (poll de
// 5 s, tick de 1 Hz del retraso, refresco de la ficha a 2 Hz) y sin
// memo los hasta 100 mensajes se re-renderizaban (y re-parseaban)
// enteros en cada uno. El objeto mensaje es estable mientras vive la
// respuesta en el estado, asi que la comparacion por identidad basta;
// el parseo ademas tiene cache por identidad en acarsParse.ts.
const AcarsMsg = memo(function AcarsMsg({ m }: { m: AcarsMessage }) {
  const parsed = parseAcarsMessage(m);
  const raw = (m.text ?? "").trim();
  const showRaw = raw !== "" && raw !== (parsed.summary ?? "").trim();
  return (
    <li className="p-acars-msg">
      <div className="p-acars-meta">
        <span>{formatAcarsTime(m.timestamp)}</span>
        {m.label && <b className="p-acars-chip">{m.label}</b>}
        <span>{parsed.kindName}</span>
        {acarsMetaBits(m).map((b) => (
          <span key={b}>{b}</span>
        ))}
      </div>
      <p className="p-acars-title">{parsed.title}</p>
      {parsed.fields.length > 0 && (
        <dl className="p-acars-fields">
          {parsed.fields.map((f, i) => (
            <div key={i} className="p-acars-field">
              <dt>{f.name}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {parsed.summary && <p className="p-acars-text">{parsed.summary}</p>}
      {showRaw && (
        <details className="p-acars-details">
          <summary>ver crudo</summary>
          <p className="p-acars-raw">{raw}</p>
        </details>
      )}
    </li>
  );
});

const AcarsResult = memo(function AcarsResult({ data }: { data: AcarsResponse }) {
  const note = acarsStateText(data);
  const flight = useMemo(() => summarizeAcarsFlight(data.messages), [data.messages]);
  const oooiParts = flight?.oooi
    ? (["OUT", "OFF", "ON", "IN"] as const)
        .map((k) => {
          const v = flight.oooi?.[k.toLowerCase() as "out" | "off" | "on" | "in"];
          return v ? `${k} ${v}` : null;
        })
        .filter((p): p is string => p !== null)
    : [];
  return (
    <>
      {note && <p>{note}</p>}
      {flight && data.messages.length > 1 && (
        <div className="p-acars-sum">
          <p>
            {flight.total} mensajes: {flight.byKind.map((k) => `${k.count} ${k.name}`).join(" · ")}
          </p>
          {oooiParts.length > 0 && <p>OOOI: {oooiParts.join(" · ")}</p>}
          {flight.lastPosition && (
            <p>
              Última posición: {formatLatLon(flight.lastPosition)}
              {flight.lastPosition.altFt !== null ? ` · ${flight.lastPosition.altFt} ft` : ""} ·{" "}
              {formatAcarsTime(flight.lastPosition.at)}
            </p>
          )}
        </div>
      )}
      {data.messages.length > 0 && (
        <ul className="p-acars-list">
          {data.messages.map((m, i) => (
            <AcarsMsg key={m.id ?? i} m={m} />
          ))}
        </ul>
      )}
      <p className="p-acars-note">{acarsUsageText(data)}</p>
    </>
  );
});

function CollectionPage({ bridge, collection, onResetCollection }: PanelProps) {
  const cards = useMemo(() => collectionCards(collection), [collection]);
  const seen = cards.filter((c) => c.seen).length;
  return (
    <>
      <p>
        {seen === 0 ? "Todavía no viste ninguno." : `${seen} ${seen === 1 ? "avión distinto visto" : "aviones distintos vistos"}.`}
        {" "}Cada aerolínea y tipo cuenta aparte, cuando el avión se ve de cerca en el mapa.
      </p>
      <div className="p-grid">
        {cards.map((c) => {
          const e = collection[c.id];
          return (
            <figure
              key={c.id} className={c.seen ? "seen" : ""}
              title={e ? `Visto ${e.count} ${e.count === 1 ? "vez" : "veces"}. Primera: ${new Date(e.firstSeenAt).toLocaleDateString("es")}${e.lastReg ? `. Última: ${e.lastReg}` : ""}` : "Sin ver todavía"}
            >
              <Preview bridge={bridge} livery={c.livery} type={c.type} reg={c.livery.reg} category={null} spin={false} w={108} h={66} />
              <figcaption>
                <b>{c.livery.special ? `★ ${c.livery.name}` : c.livery.airline}</b>
                <span>{c.typeKnown ? c.type : "tipo sin registrar"}</span>
              </figcaption>
            </figure>
          );
        })}
      </div>
      {seen > 0 && (
        <button
          className="p-main"
          onClick={() => { if (window.confirm("¿Reiniciar la colección? Se borra todo lo visto.")) onResetCollection(); }}
        >Reiniciar la colección</button>
      )}
    </>
  );
}

function DetailPage({ live, localTime, focus, scene, regional, regionalIcaos, onFocus, airports, fmtAge, light, onLight }: PanelProps) {
  const air = live?.aircraft.filter((a) => !a.ground).length ?? 0;
  const ground = (live?.aircraft.length ?? 0) - air;
  const cfg = airports.find((a) => a.icao === focus);
  const m = live?.metar;
  return (
    <>
      {scene === regional ? (
        <div className="p-scenes" role="group" aria-label="Aeropuerto del detalle">
          {regionalIcaos.map((icao) => (
            <button key={icao} aria-pressed={focus === icao} onClick={() => onFocus(icao)}>
              {airports.find((a) => a.icao === icao)?.iata ?? icao}
            </button>
          ))}
        </div>
      ) : <p>{cfg?.name}</p>}
      {localTime && <Row k="Hora local">{localTime}</Row>}
      <Row k="Aterrizan">{live?.atis?.landing.join(", ") || "sin datos"}</Row>
      <Row k="Despegan">{live?.atis?.departing.join(", ") || "sin datos"}</Row>
      <Row k="En el aire">{air}</Row>
      <Row k="En tierra">{ground}</Row>
      <Row k="Puestos ocupados">{live?.stands ? `${live.stands.occupied} de ${live.stands.total}` : "sin datos"}</Row>
      <h2>Tiempo</h2>
      {m ? (
        <>
          <Row k="Viento">{m.windDir ?? "VRB"}° a {m.windKt ?? "?"} kt{m.gustKt ? `, ráfagas ${m.gustKt}` : ""}</Row>
          <Row k="Visibilidad">{m.visibility ?? "?"} SM</Row>
          <Row k="Temperatura">{m.tempC ?? "?"} °C</Row>
          <Row k="Categoría">{m.flightCategory ?? "?"}</Row>
        </>
      ) : <p>Sin METAR todavía.</p>}
      <h2>ATIS {live?.atis?.code ?? ""}</h2>
      <p className="p-atis">{live?.atis?.text ?? "Sin ATIS todavía."}</p>
      <h2>Luz</h2>
      <div className="p-scenes" role="group" aria-label="Luz del mapa">
        {([["auto", "Automática"], ["dia", "Día"], ["noche", "Noche"]] as [LightMode, string][]).map(([id, label]) => (
          <button key={id} aria-pressed={light === id} onClick={() => onLight(id)}>{label}</button>
        ))}
      </div>
      <h2>Fuentes</h2>
      {live && Object.entries(live.feeds).map(([name, f]) => (
        <Row key={name} k={name}>{f.ok ? fmtAge(f.ageSec) : "con error"}</Row>
      ))}
    </>
  );
}

const Credits = () => (
  <>
    <p>Mapa: © OpenStreetMap contributors (ODbL).</p>
    <p>Aviones: adsb.fi (uso personal, no comercial), con respaldo de adsb.lol.</p>
    <p>ATIS: atis.info. Pistas y luces: FAA NASR. METAR: aviationweather.gov.</p>
    <p>ACARS: Airframes.io, solo cuando tocás «Ver ACARS» en la ficha de un avión.</p>
    <p>El tren, los autos, los camiones y los mobile lounges son simulados.</p>
    <p>Inspirado en Tiny SFO. Proyecto de fan, sin afiliación con IAD, DCA, MWAA ni ninguna de las fuentes.</p>
  </>
);
