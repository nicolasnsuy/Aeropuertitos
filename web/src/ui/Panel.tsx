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
import { intlLocale, setLang, translate } from "../i18n";
import { useLang } from "../useLang";
import type { CollectionState } from "../collection";
import type { GlBridge } from "../gl/renderer";
import { resolveLivery } from "../liveries";
import { formatRouteLine, routeForAircraft } from "../route";
import type { SelectedInfo } from "../selectedInfo";
import type { AirportConfig, LiveAircraft, LiveData, NasStatus, WxData, WxTaf, WxWinds } from "../types";
import { formatTafVisib, nasEventDetail, splitWxString, type WxLayers } from "../wx";
import { radarAppliesToAirport } from "../radar";
import Preview from "./Preview";

type Page = "inicio" | "coleccion" | "creditos" | "detalle";
export type LightMode = "auto" | "dia" | "noche";

export interface PanelProps {
  bridge: GlBridge;
  airports: AirportConfig[];
  scene: string;
  onScene: (id: string) => void;
  focus: string;
  live: LiveData | null;
  localTime: string | null;
  osmTimestamp?: string | null;
  // Fase 38: clima AWC del aeropuerto de enfoque y toggles de capa.
  wx: WxData | null;
  wxLayers: WxLayers;
  onWxLayers: (layers: WxLayers) => void;
  // Fase 43: radar NEXRAD (toggle, y hora de la imagen vigente).
  radarOn: boolean;
  onRadar: (on: boolean) => void;
  radarAt: number | null;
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
  routeOn?: boolean;
  onRouteOn?: (v: boolean) => void;
}

export function searchAircraft(list: LiveAircraft[], query: string): LiveAircraft[] {
  const q = query.trim().toUpperCase();
  if (q.length < 2) return [];
  return list
    .filter((a) => [a.callsign, a.reg, a.type, a.hex].some((v) => v?.toUpperCase().includes(q)))
    .slice(0, 8);
}

const Row = ({ k, children }: { k: string; children: ReactNode }) => (
  <div className="p-row"><span>{k}</span><b>{children}</b></div>
);

function formatVisibility(value: string | null | undefined, unit: string | null | undefined, empty: string): string {
  if (value == null || value === "") return empty;
  const u = unit?.trim();
  return u ? `${value} ${u}` : value;
}

export default function Panel(p: PanelProps) {
  const [page, setPage] = useState<Page>("inicio");
  const [query, setQuery] = useState("");
  const lang = useLang();
  const tr = (k: string, params?: Record<string, string | number>) => translate(lang, k, params);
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
        <button className="p-icon" onClick={back} aria-label={tr("common.back")}>←</button>
        <h1>{title}</h1>
      </div>
      <div className="p-body">{body}</div>
    </>
  );

  let content: ReactNode;
  if (sel) {
    content = inner(sel.title, p.onClear, <AircraftPage {...p} sel={sel} />);
  } else if (open && page === "coleccion") {
    content = inner(tr("nav.collection"), () => setPage("inicio"), <CollectionPage {...p} />);
  } else if (open && page === "creditos") {
    content = inner(tr("nav.credits"), () => setPage("inicio"), <Credits />);
  } else if (open && page === "detalle") {
    content = inner(tr("nav.detail"), () => setPage("inicio"), <DetailPage {...p} />);
  } else {
    content = (
      <>
        <div className="p-head">
          <h1>Aeropuertitos</h1>
          <button
            className="p-icon"
            onClick={() => p.onCollapsed(!p.collapsed)}
            aria-label={p.collapsed ? tr("menu.show") : tr("menu.hide")}
            aria-expanded={!p.collapsed}
          >{p.collapsed ? "☰" : "–"}</button>
        </div>
        <div className="p-scenes" role="group" aria-label={tr("panel.airport")}>
          {p.airports.map((a) => (
            <button key={a.icao} aria-pressed={p.scene === a.icao} onClick={() => p.onScene(a.icao)}>{a.iata}</button>
          ))}
        </div>
        {open && (
          <div className="p-body">
            <input
              type="text" placeholder={tr("search.placeholder")} aria-label={tr("search.aria")}
              value={query} onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && hits[0]) { setQuery(""); p.onPick(hits[0].hex); }
              }}
            />
            {query.trim().length === 1 && <p>{tr("search.hint")}</p>}
            {query.trim().length >= 2 ? (
              <div className="p-hits">
                {hits.map((a) => (
                  <button key={a.hex} onClick={() => { setQuery(""); p.onPick(a.hex); }}>
                    <b>{a.callsign || a.reg || a.hex}</b>
                    <span>{[a.type, a.reg].filter(Boolean).join(" · ")}</span>
                  </button>
                ))}
                {hits.length === 0 && <p>{tr("search.noMatch")}</p>}
              </div>
            ) : (
              <p>
                {tr("home.intro")}{" "}
                {p.delaySec === null
                  ? tr("home.realtime")
                  : p.delaySec > 0 ? tr("home.delayed", { n: p.delaySec }) : tr("home.loadingTraffic")}
              </p>
            )}
            {query.trim().length < 2 && (
              <>
                <p className="p-wx-note">{tr("home.rememberedLegend")}</p>
                {p.aircraft.length > 0 && (
                  <div className="p-hits" role="listbox" aria-label={tr("home.aircraftList")}>
                    {p.aircraft.slice(0, 12).map((a) => (
                      <button key={a.hex} role="option" onClick={() => p.onPick(a.hex)}>
                        <b>{a.callsign || a.reg || a.hex}</b>
                        <span>{[a.type, a.reg].filter(Boolean).join(" · ")}</span>
                      </button>
                    ))}
                  </div>
                )}
                <div className="p-scenes" role="group" aria-label={tr("wx.layers")}>
                  <button aria-pressed={p.wxLayers.sigmet} onClick={() => p.onWxLayers({ ...p.wxLayers, sigmet: !p.wxLayers.sigmet })}>
                    {tr("wx.layerSigmet")}
                  </button>
                  <button aria-pressed={p.wxLayers.pirep} onClick={() => p.onWxLayers({ ...p.wxLayers, pirep: !p.wxLayers.pirep })}>
                    {tr("wx.layerPirep")}
                  </button>
                  <button aria-pressed={p.radarOn} onClick={() => p.onRadar(!p.radarOn)}>
                    {tr("wx.layerRadar")}
                  </button>
                </div>
              </>
            )}
            <nav>
              <button onClick={() => setPage("coleccion")}>{tr("nav.collection")}<i>›</i></button>
              <button onClick={p.onTv}>{tr("nav.tv")}<i>›</i></button>
              <button onClick={() => setPage("creditos")}>{tr("nav.credits")}<i>›</i></button>
              <button onClick={() => setPage("detalle")}>{tr("nav.detail")}<i>›</i></button>
            </nav>
            <h2>{tr("settings.language")}</h2>
            <div className="p-scenes" role="group" aria-label={tr("settings.language")}>
              {(["es", "en"] as const).map((l) => (
                <button key={l} aria-pressed={lang === l} onClick={() => setLang(l)}>
                  {l === "es" ? "Español" : "English"}
                </button>
              ))}
            </div>
          </div>
        )}
      </>
    );
  }

  return <section className="ink-panel" aria-label="Aeropuertitos">{content}</section>;
}

function AircraftPage({ sel, bridge, follow, onFollow, fmtAge, aircraft, live, routeOn, onRouteOn }: PanelProps & { sel: SelectedInfo }) {
  const lang = useLang();
  const tr = (k: string, params?: Record<string, string | number>) => translate(lang, k, params);
  const a = aircraft.find((x) => x.hex === sel.hex);
  // Fase 41: ruta resuelta por el server (viene en el payload de
  // /api/live solo si existe y es plausible para este avion). Sin
  // ruta no se muestra nada: ni error ni marcador vacio.
  const route = routeForAircraft(live, a?.callsign ?? null);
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
        {sel.airlineName ?? sel.liveryAirline ?? tr("card.noAirline")}
        {sel.liverySpecial ? ` · ★ ${sel.liveryName}` : ""}
      </p>
      <Row k={tr("card.type")}>{sel.typeDesc ?? sel.type ?? tr("common.noData")}</Row>
      <Row k={tr("card.reg")}>{sel.reg ?? tr("common.noData")}</Row>
      {age !== null && <Row k={tr("card.age")}>{age <= 0 ? tr("card.new") : `${age} ${age === 1 ? tr("card.yearOne") : tr("card.yearMany")}`} ({sel.year})</Row>}
      {sel.ground
        ? <Row k={tr("card.stand")}>{sel.stand ?? tr("card.taxiing")}</Row>
        : <Row k={tr("card.altitude")}>{sel.altFt != null ? `${sel.altFt.toLocaleString(intlLocale(lang))} ft` : tr("common.noData")}</Row>}
      {route
        ? <Row k={tr("card.route")}>{formatRouteLine(route)}</Row>
        : <Row k={tr("card.route")}>{tr("card.routeUnknown")}</Row>}
      {route && <p className="p-acars-note">{tr("card.routeSource", { source: route.source })}</p>}
      {!sel.remembered && <Row k={tr("card.speed")}>{sel.speedKt != null ? `${sel.speedKt} kt` : tr("common.noData")}</Row>}
      {sel.headingDeg != null && <Row k={tr("card.heading")}>{`${Math.round(sel.headingDeg)}°`}</Row>}
      {sel.vertRateFpm != null && <Row k={tr("card.vertRate")}>{`${sel.vertRateFpm} ft/min`}</Row>}
      {sel.squawk && <Row k={tr("card.squawk")}>{sel.squawk}</Row>}
      <Row k={tr("card.lastSignal")}>{
        sel.remembered || (sel.lastHeardSec != null && sel.lastHeardSec > 2)
          ? fmtAge(sel.lastHeardSec)
          : tr("card.live")
      }</Row>
      {sel.remembered && <p className="p-acars-note">{tr("card.remembered")}</p>}
      {sel.srcType === "opensky" && <p className="p-acars-note">{tr("card.sourceOpensky")}</p>}
      <button className="p-main" aria-pressed={follow} onClick={() => onFollow(!follow)}>
        {follow ? tr("card.following") : tr("card.follow")}
      </button>
      {sel.ground && onRouteOn && (
        <button className="p-main" aria-pressed={!!routeOn} onClick={() => onRouteOn(!routeOn)}>
          {tr("card.routeToggle")}
        </button>
      )}
      {sel.ground && routeOn && <p className="p-acars-note">{tr("card.routePredicted")}</p>}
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
  const lang = useLang();
  const tr = (k: string, params?: Record<string, string | number>) => translate(lang, k, params);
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
      {ui.phase === "error" && <p>{tr("acars.serverError")}</p>}
      <button className="p-main" disabled={ui.phase === "loading"} onClick={load}>
        {ui.phase === "loading" ? tr("acars.searching") : ui.phase === "done" ? tr("acars.refresh") : tr("acars.view")}
      </button>
    </>
  );
}

// Fase 34: cada mensaje se muestra parseado (acarsParse.ts, puro y
// local): chip de etiqueta con su nombre legible, campos con nombre
// y resumen; el cuerpo crudo queda detras de «ver crudo».
function acarsMetaBits(m: AcarsMessage, lang: "es" | "en"): string[] {
  const tr = (k: string, params?: Record<string, string | number>) => translate(lang, k, params);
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
  if (m.linkDirection === "downlink") bits.push(tr("acars.meta.fromAircraft"));
  if (m.linkDirection === "uplink") bits.push(tr("acars.meta.toAircraft"));
  const ground = m.linkDirection === "downlink" ? m.toHex : m.linkDirection === "uplink" ? m.fromHex : null;
  if (ground) bits.push(tr("acars.meta.station", { v: ground }));
  if (m.station) bits.push(m.station);
  if (m.blockId) bits.push(tr("acars.meta.block", { v: m.blockId }));
  if (m.messageNumber) bits.push(tr("acars.meta.number", { v: m.messageNumber }));
  if (typeof m.error === "number" && m.error > 0) bits.push(tr("acars.meta.error", { v: m.error }));
  return bits;
}

// Fase 35: memo. La ficha se re-renderiza por causas ajenas (poll de
// 5 s, tick de 1 Hz del retraso, refresco de la ficha a 2 Hz) y sin
// memo los hasta 100 mensajes se re-renderizaban (y re-parseaban)
// enteros en cada uno. El objeto mensaje es estable mientras vive la
// respuesta en el estado, asi que la comparacion por identidad basta;
// el parseo ademas tiene cache por identidad en acarsParse.ts.
const AcarsMsg = memo(function AcarsMsg({ m }: { m: AcarsMessage }) {
  // Fase 37: el idioma entra por hook (la suscripcion fuerza el
  // re-render al cambiar) y el parseo se pide en ese idioma: la
  // cache del parser es por idioma, nunca sirve el parseo anterior.
  const lang = useLang();
  const parsed = parseAcarsMessage(m, lang);
  const raw = (m.text ?? "").trim();
  const showRaw = raw !== "" && raw !== (parsed.summary ?? "").trim();
  return (
    <li className="p-acars-msg">
      <div className="p-acars-meta">
        <span>{formatAcarsTime(m.timestamp, lang)}</span>
        {m.label && <b className="p-acars-chip">{m.label}</b>}
        <span>{parsed.kindName}</span>
        {acarsMetaBits(m, lang).map((b) => (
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
          <summary>{translate(lang, "acars.viewRaw")}</summary>
          <p className="p-acars-raw">{raw}</p>
        </details>
      )}
    </li>
  );
});

const AcarsResult = memo(function AcarsResult({ data }: { data: AcarsResponse }) {
  const lang = useLang();
  const tr = (k: string, params?: Record<string, string | number>) => translate(lang, k, params);
  const note = acarsStateText(data, lang);
  const flight = useMemo(() => summarizeAcarsFlight(data.messages, lang), [data.messages, lang]);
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
            {tr("acars.messages", { n: flight.total })}: {flight.byKind.map((k) => `${k.count} ${k.name}`).join(" · ")}
          </p>
          {oooiParts.length > 0 && <p>OOOI: {oooiParts.join(" · ")}</p>}
          {flight.lastPosition && (
            <p>
              {tr("acars.lastPosition")}: {formatLatLon(flight.lastPosition)}
              {flight.lastPosition.altFt !== null ? ` · ${flight.lastPosition.altFt} ft` : ""} ·{" "}
              {formatAcarsTime(flight.lastPosition.at, lang)}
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
      <p className="p-acars-note">{acarsUsageText(data, lang)}</p>
    </>
  );
});

function CollectionPage({ bridge, collection, onResetCollection }: PanelProps) {
  const lang = useLang();
  const tr = (k: string, params?: Record<string, string | number>) => translate(lang, k, params);
  const cards = useMemo(() => collectionCards(collection), [collection]);
  const seen = cards.filter((c) => c.seen).length;
  return (
    <>
      <p>
        {seen === 0 ? tr("collection.none") : `${tr(seen === 1 ? "collection.seenOne" : "collection.seenMany", { n: seen })}.`}
        {" "}{tr("collection.explainer")}
      </p>
      <div className="p-grid">
        {cards.map((c) => {
          const e = collection[c.id];
          return (
            <figure
              key={c.id} className={c.seen ? "seen" : ""}
              title={e ? tr("collection.seenTitle", {
                count: e.count,
                times: tr(e.count === 1 ? "collection.timesOne" : "collection.timesMany"),
                date: new Date(e.firstSeenAt).toLocaleDateString(intlLocale(lang)),
                last: e.lastReg ?? "",
              }) : tr("collection.notSeen")}
            >
              <Preview bridge={bridge} livery={c.livery} type={c.type} reg={c.livery.reg} category={null} spin={false} w={108} h={66} />
              <figcaption>
                <b>{c.livery.special ? `★ ${c.livery.name}` : c.livery.airline}</b>
                <span>{c.typeKnown ? c.type : tr("collection.typeUnknown")}</span>
              </figcaption>
            </figure>
          );
        })}
      </div>
      {seen > 0 && (
        <button
          className="p-main"
          onClick={() => { if (window.confirm(tr("collection.resetConfirm"))) onResetCollection(); }}
        >{tr("collection.reset")}</button>
      )}
    </>
  );
}

function DetailPage({ live, localTime, focus, airports, fmtAge, light, onLight, wx, wxLayers, onWxLayers, radarOn, onRadar, radarAt, osmTimestamp }: PanelProps) {
  const lang = useLang();
  const tr = (k: string, params?: Record<string, string | number>) => translate(lang, k, params);
  const air = live?.aircraft.filter((a) => !a.ground).length ?? 0;
  const ground = (live?.aircraft.length ?? 0) - air;
  const cfg = airports.find((a) => a.icao === focus);
  const m = live?.metar;
  const atisCovered = focus.startsWith("K");
  return (
    <>
      <p>{cfg?.name}</p>
      {localTime && <Row k={tr("detail.localTime")}>{localTime}</Row>}
      <Row k={tr("detail.landing")}>{live?.atis?.landing.join(", ") || (atisCovered ? tr("common.noData") : tr("detail.atisUncovered"))}</Row>
      <Row k={tr("detail.departing")}>{live?.atis?.departing.join(", ") || (atisCovered ? tr("common.noData") : tr("detail.atisUncovered"))}</Row>
      <Row k={tr("detail.airborne")}>{air}</Row>
      <Row k={tr("detail.ground")}>{ground}</Row>
      <Row k={tr("detail.stands")}>{live?.stands ? tr("detail.standsValue", { occupied: live.stands.occupied, total: live.stands.total }) : tr("common.noData")}</Row>
      <h2>{tr("detail.weather")}</h2>
      {m ? (
        <>
          <Row k={tr("detail.wind")}>{tr("detail.windValue", { dir: m.windDir ?? "VRB", kt: m.windKt ?? tr("common.noData"), gust: m.gustKt ?? "" })}</Row>
          <Row k={tr("detail.visibility")}>{formatVisibility(m.visibility, m.visibilityUnit, tr("common.noData"))}</Row>
          <Row k={tr("detail.temperature")}>{m.tempC != null ? `${m.tempC} °C` : tr("common.noData")}</Row>
          <Row k={tr("detail.category")}>{m.flightCategory ?? tr("common.noData")}</Row>
          {m.obsTime
            ? <Row k={tr("detail.observed")}>{m.obsTime}</Row>
            : live?.feeds?.metar?.ageSec != null
              ? <Row k={tr("detail.fetched")}>{fmtAge(live.feeds.metar.ageSec)}</Row>
              : null}
        </>
      ) : <p>{tr("detail.noMetar")}</p>}
      <h2>ATIS {live?.atis?.code ?? ""}</h2>
      <p className="p-atis">{live?.atis?.text ?? (atisCovered ? tr("detail.noAtis") : tr("detail.atisUncovered"))}</p>
      {live?.atis?.time
        ? <p className="p-wx-note">{tr("detail.observed")}: {live.atis.time}</p>
        : live?.atis && live.feeds?.atis?.ageSec != null
          ? <p className="p-wx-note">{tr("detail.fetched")}: {fmtAge(live.feeds.atis.ageSec)}</p>
          : null}
      <h2>{tr("wx.taf")}</h2>
      {wx?.taf ? <TafBlock taf={wx.taf} /> : <p>{tr("wx.tafNone")}</p>}
      {wx?.taf?.issueTime && <p className="p-wx-note">{tr("detail.issued")}: {wx.taf.issueTime}</p>}
      <h2>{tr("wx.winds")}</h2>
      {wx?.winds ? <WindsBlock winds={wx.winds} /> : <p>{tr("wx.windsNone")}</p>}
      <h2>{tr("nas.title")}</h2>
      {wx?.nas ? <NasBlock nas={wx.nas} /> : <p>{tr("nas.none")}</p>}
      {wx?.nas?.applicable && wx.nas.updateTime && <p className="p-wx-note">{tr("detail.observed")}: {wx.nas.updateTime}</p>}
      <h2>{tr("wx.layers")}</h2>
      <div className="p-scenes" role="group" aria-label={tr("wx.layers")}>
        <button aria-pressed={wxLayers.sigmet} onClick={() => onWxLayers({ ...wxLayers, sigmet: !wxLayers.sigmet })}>
          {tr("wx.layerSigmet")}
        </button>
        <button aria-pressed={wxLayers.pirep} onClick={() => onWxLayers({ ...wxLayers, pirep: !wxLayers.pirep })}>
          {tr("wx.layerPirep")}
        </button>
        <button aria-pressed={radarOn} onClick={() => onRadar(!radarOn)}>
          {tr("wx.layerRadar")}
        </button>
      </div>
      <p className="p-wx-note">{tr("wx.coverage")}</p>
      {!radarAppliesToAirport(focus)
        ? <p className="p-wx-note">{tr("wx.radarUnavailable")}</p>
        : radarOn && radarAt != null
          ? <p className="p-wx-note">{tr("wx.radarAt", { time: wxUtcFmt.format(radarAt) })}</p>
          : null}
      {wx && wx.sigmets.length > 0 && <p>{tr("wx.activeSigmets", { n: wx.sigmets.length })}</p>}
      {wx && wx.pireps.length > 0 && <p>{tr("wx.activePireps", { n: wx.pireps.length })}</p>}
      <h2>{tr("detail.light")}</h2>
      <div className="p-scenes" role="group" aria-label={tr("detail.lightGroup")}>
        {([["auto", "light.auto"], ["dia", "light.day"], ["noche", "light.night"]] as [LightMode, string][]).map(([id, key]) => (
          <button key={id} aria-pressed={light === id} onClick={() => onLight(id)}>{tr(key)}</button>
        ))}
      </div>
      {osmTimestamp && <Row k={tr("detail.osm")}>{osmTimestamp}</Row>}
      <p className="p-wx-note">{tr("detail.heightFallback")}</p>
      <h2>{tr("detail.sources")}</h2>
      {live && Object.entries(live.feeds).map(([name, f]) => (
        <Row key={name} k={name}>{
          name === "atis" && !atisCovered
            ? tr("detail.atisUncovered")
            : f.ok ? fmtAge(f.ageSec) : tr("detail.feedError")
        }</Row>
      ))}
      {wx && Object.entries(wx.feeds).map(([name, f]) => (
        <Row key={`wx-${name}`} k={`wx ${name}`}>{f.ok ? fmtAge(f.ageSec) : tr("detail.feedError")}</Row>
      ))}
    </>
  );
}

// Fase 38: formateador UTC corto compartido por los bloques de clima.
const wxUtcFmt = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "UTC",
  hour12: false,
});

// Fase 38: TAF decodificado por periodos (cambio, vigencia, viento,
// visibilidad, tiempo presente traducido token a token y nubes) con
// el crudo detras de un desplegable, como el ATIS.
function TafBlock({ taf }: { taf: WxTaf }) {
  const lang = useLang();
  const tr = (k: string, params?: Record<string, string | number>) => translate(lang, k, params);
  const tok = (code: string) => {
    const k = `wx.tok.${code}`;
    const v = tr(k);
    return v === k ? code : v;
  };
  return (
    <div className="p-taf">
      {taf.periods.map((p, i) => {
        const wxText = p.wx
          ? splitWxString(p.wx)
              .map((g) =>
                [
                  g.intensity === "VC" ? tok("VC") : g.intensity,
                  ...g.tokens.map(tok),
                ]
                  .filter(Boolean)
                  .join(" ")
              )
              .join(", ")
          : "";
        const cloudsText = p.clouds
          .map((c) => {
            const k = `wx.cover.${c.cover}`;
            const name = tr(k) === k ? c.cover : tr(k);
            return `${name}${c.baseFt != null ? ` ${c.baseFt} ft` : ""}${c.type ? ` ${c.type}` : ""}`;
          })
          .join(", ");
        const parts = [
          p.windDir != null || p.windKt != null
            ? tr("detail.windValue", {
                dir: p.windDir ?? "VRB",
                kt: p.windKt ?? "?",
                gust: p.gustKt ?? "",
              })
            : "",
          formatTafVisib(p.visib) ?? "",
          wxText,
          cloudsText,
        ].filter(Boolean);
        return (
          <div key={i} className="p-taf-period">
            <div className="p-taf-head">
              {p.change ? `${tr(`wx.change.${p.change}`)} ` : ""}
              {p.prob != null ? `${tr("wx.prob", { n: p.prob })} ` : ""}
              {wxUtcFmt.format(new Date(p.from))}–{wxUtcFmt.format(new Date(p.to))}Z
            </div>
            <div className="p-taf-line">{parts.join(" · ")}</div>
          </div>
        );
      })}
      <details className="p-taf-raw">
        <summary>{tr("wx.tafRaw")}</summary>
        <p className="p-atis">{taf.raw}</p>
      </details>
    </div>
  );
}

// Fase 38: vientos en altura FD como tabla compacta, o el estado
// honesto cuando el producto no esta disponible para el aeropuerto.
function WindsBlock({ winds }: { winds: WxWinds }) {
  const lang = useLang();
  const tr = (k: string, params?: Record<string, string | number>) => translate(lang, k, params);
  if (winds.status === "no-disponible") return <p>{tr("wx.windsUnavailable")}</p>;
  if (winds.status !== "ok" || winds.levels.length === 0) return <p>{tr("wx.windsNone")}</p>;
  return (
    <>
      {winds.station && <p>{tr("wx.windStation", { v: winds.station })}</p>}
      <table className="p-winds">
        <thead>
          <tr>
            <th>{tr("wx.level")}</th>
            <th>{tr("detail.wind")}</th>
            <th>{tr("detail.temperature")}</th>
          </tr>
        </thead>
        <tbody>
          {winds.levels.map((l) => (
            <tr key={l.ft}>
              <td>{l.ft.toLocaleString(intlLocale(lang))} ft</td>
              <td>
                {l.dir != null && l.kt != null
                  ? `${String(l.dir).padStart(3, "0")}° / ${l.kt} kt`
                  : "-"}
              </td>
              <td>{l.tempC != null ? `${l.tempC} °C` : "-"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

// Fase 42: estado NAS de la FAA para el aeropuerto en foco. Fuera
// de EEUU la seccion muestra la nota de alcance (patron de estados
// honestos de la Fase 38); sin eventos activos, el estado calmo.
// El motivo y los tiempos son texto de la FAA y van tal cual; solo
// las etiquetas de tipo y los conectores salen del diccionario.
function NasBlock({ nas }: { nas: NasStatus }) {
  const lang = useLang();
  const tr = (k: string, params?: Record<string, string | number>) => translate(lang, k, params);
  if (!nas.applicable) return <p>{tr("nas.notApplicable")}</p>;
  if (nas.events.length === 0) return <p>{tr("nas.none")}</p>;
  return (
    <div className="p-nas">
      {nas.events.map((e, i) => {
        const detail = nasEventDetail(e, tr);
        return (
          <div key={`${e.kind}:${e.airport}:${i}`} className="p-nas-event">
            <div className="p-nas-kind">{tr(`nas.kind.${e.kind}`)}</div>
            {detail && <div className="p-nas-line">{detail}</div>}
            {e.reason && <div className="p-nas-line">{e.reason}</div>}
          </div>
        );
      })}
    </div>
  );
}

const Credits = () => {
  const lang = useLang();
  const tr = (k: string) => translate(lang, k);
  return (
    <>
      <p>{tr("credits.map")}</p>
      <p>{tr("credits.aircraft")}</p>
      <p>{tr("credits.atis")}</p>
      <p>{tr("credits.wx")}</p>
      <p>{tr("credits.nas")}</p>
      <p>{tr("credits.radar")}</p>
      <p>{tr("credits.acars")}</p>
      <p>{tr("credits.routes")}</p>
      <p>{tr("credits.simulated")}</p>
      <p>{tr("credits.fan")}</p>
    </>
  );
};
