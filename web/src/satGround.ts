// Composicion satelital (Fase 12): carga los tiles de Esri World
// Imagery a traves del proxy propio (/api/sat), los compone en canvas
// alineados al marco local de cada placa (base y regiones de detalle) y
// aplica la calificacion nocturna. La matematica vive en satMath.ts.
//
// Reglas de degradacion: si los tiles de una placa todavia no llegaron,
// compose* devuelve null y el llamador usa el suelo Detallado mientras
// tanto (la base se reconstruye cuando el set esperado se completa, via
// onChange; las regiones se reintentan desde el renderer). Si la mitad
// o mas de un set falla (sin red o servicio caido), la placa se marca
// fallida por la sesion y el llamador cae a Detallado con aviso; el
// fallo se resetea al cambiar de escena.
import { texturePlan, type GroundExtent } from "./gl/groundTexture";
import { GHOST_MUTE_ALPHA, GHOST_MUTE_COLOR, type WorldPolygon } from "./ghostMute";
import {
  SAT_NIGHT_GRADE,
  chooseZoom,
  satTileKey,
  satTileUrl,
  tileDrawRect,
  tilesForExtent,
  type LatLon,
  type SatTileRef,
} from "./satMath";

// Atribucion de la imagery, visible en pantalla con el modo activo.
export const SAT_ATTRIBUTION = "Imagery © Esri, Maxar, Earthstar Geographics";

export interface SatPlateInfo {
  icao: string;
  origin: LatLon;
  // Desplazamiento de la placa dentro del marco de la escena (Regional).
  offset: [number, number];
  // Fase 12.1 (R4): zonas de atenuacion de aviones fantasma en el
  // marco LOCAL de la placa (ver ghostMute.ts). Se hornean en cada
  // composicion (base y regiones), nunca son una capa por frame.
  muteZones?: WorldPolygon[];
}

const IMAGE_CACHE_CAP = 1200;

export class SatGroundManager {
  onChange: (() => void) | null = null;
  onPlateFailed: ((icao: string) => void) | null = null;

  private images = new Map<string, HTMLImageElement>();
  // Fase 12.2: tope de imagenes satelitales decodificadas en memoria,
  // ajustable por escalon de calidad (App lo fija por escalon: Alta
  // 1600 desde la Fase 17, Media 600, Baja 300; este 1200 es solo el
  // default si nadie lo ajusta). Cada imagen son 256x256 px
  // decodificados: memoria que compite con las texturas.
  private imageCap = IMAGE_CACHE_CAP;

  setImageCap(n: number): void {
    this.imageCap = Math.max(50, Math.floor(n) || IMAGE_CACHE_CAP);
    while (this.images.size > this.imageCap) {
      const oldest = this.images.keys().next().value as string | undefined;
      if (!oldest) break;
      this.images.delete(oldest);
    }
  }
  private pending = new Map<string, Promise<boolean>>();
  private failedTiles = new Set<string>();
  private failedPlates = new Set<string>();
  // Sets de tiles que una base esta esperando: al completarse uno se
  // avisa UNA vez (no por imagen) para reconstruir la escena.
  private awaited = new Map<string, Set<string>>();

  isFailed(icao: string): boolean {
    return this.failedPlates.has(icao);
  }

  resetFailures(): void {
    this.failedPlates.clear();
    this.failedTiles.clear();
  }

  private loadImage(t: SatTileRef): Promise<boolean> {
    const key = satTileKey(t);
    if (this.images.has(key)) return Promise.resolve(true);
    if (this.failedTiles.has(key)) return Promise.resolve(false);
    const hit = this.pending.get(key);
    if (hit) return hit;
    const p = new Promise<boolean>((resolve) => {
      try {
        const img = new Image();
        img.onload = () => {
          this.images.set(key, img);
          if (this.images.size > this.imageCap) {
            const oldest = this.images.keys().next().value as string | undefined;
            if (oldest && oldest !== key) this.images.delete(oldest);
          }
          this.pending.delete(key);
          this.checkAwaited();
          resolve(true);
        };
        img.onerror = () => {
          this.failedTiles.add(key);
          this.pending.delete(key);
          resolve(false);
        };
        img.src = satTileUrl(t);
      } catch {
        this.failedTiles.add(key);
        this.pending.delete(key);
        resolve(false);
      }
    });
    this.pending.set(key, p);
    return p;
  }

  private checkAwaited(): void {
    for (const [icao, keys] of this.awaited) {
      let done = true;
      for (const k of keys) {
        if (!this.images.has(k)) { done = false; break; }
      }
      if (done) {
        this.awaited.delete(icao);
        this.onChange?.();
      }
    }
  }

  // Asegura la carga de un set; devuelve true si ya esta completo.
  // Registra el set como esperado por la placa (para onChange) y marca
  // la placa fallida si la mayoria del set no se pudo bajar.
  private ensureSet(icao: string, tiles: SatTileRef[]): boolean {
    if (this.failedPlates.has(icao)) return false;
    let all = true;
    const keys = new Set<string>();
    for (const t of tiles) {
      keys.add(satTileKey(t));
      if (!this.images.has(satTileKey(t))) all = false;
    }
    if (all) return true;
    this.awaited.set(icao, keys);
    let errors = 0;
    let settled = 0;
    for (const t of tiles) {
      if (this.images.has(satTileKey(t))) { settled++; continue; }
      void this.loadImage(t).then((ok) => {
        settled++;
        if (!ok) errors++;
        if (settled === tiles.length && errors > tiles.length / 2 && !this.failedPlates.has(icao)) {
          this.failedPlates.add(icao);
          this.awaited.delete(icao);
          this.onPlateFailed?.(icao);
          this.onChange?.();
        }
      });
    }
    return false;
  }

  private gradeNight(src: HTMLCanvasElement): HTMLCanvasElement {
    const out = document.createElement("canvas");
    out.width = src.width;
    out.height = src.height;
    const g = out.getContext("2d");
    if (!g) return src;
    g.drawImage(src, 0, 0);
    const [r, gg, b] = SAT_NIGHT_GRADE.multiply;
    g.globalCompositeOperation = "multiply";
    g.fillStyle = `rgb(${Math.round(r * 255)}, ${Math.round(gg * 255)}, ${Math.round(b * 255)})`;
    g.fillRect(0, 0, out.width, out.height);
    g.globalCompositeOperation = "source-over";
    g.globalAlpha = SAT_NIGHT_GRADE.overlayAlpha;
    g.fillStyle = SAT_NIGHT_GRADE.overlayColor;
    g.fillRect(0, 0, out.width, out.height);
    g.globalAlpha = 1;
    return out;
  }

  private compose(
    plate: SatPlateInfo,
    localExtent: GroundExtent,
    widthPx: number,
    heightPx: number,
    ppm: number,
    night: boolean
  ): HTMLCanvasElement | null {
    const z = chooseZoom(1 / ppm, plate.origin.lat);
    const tiles = tilesForExtent(localExtent, plate.origin, z);
    if (!this.ensureSet(plate.icao, tiles)) return null;
    const c = document.createElement("canvas");
    c.width = Math.max(1, widthPx);
    c.height = Math.max(1, heightPx);
    const g = c.getContext("2d");
    if (!g) return null;
    // Fondo neutro por si algun tile puntual falta (cobertura parcial):
    // un gris verdoso que no canta contra la foto.
    g.fillStyle = "#6f7264";
    g.fillRect(0, 0, c.width, c.height);
    for (const t of tiles) {
      const img = this.images.get(satTileKey(t));
      if (!img) continue;
      const r = tileDrawRect(t, localExtent, plate.origin, ppm);
      g.drawImage(img, r.dx, r.dy, r.dw, r.dh);
    }
    // Fase 12.1 (R4): velo anti-fantasma horneado sobre plataformas y
    // entornos de stands (la foto trae aviones estacionados de otro
    // dia). Va antes de la calificacion nocturna: la noche lo oscurece
    // como al resto de la foto.
    if (plate.muteZones?.length) {
      g.save();
      g.globalAlpha = GHOST_MUTE_ALPHA;
      g.fillStyle = GHOST_MUTE_COLOR;
      for (const poly of plate.muteZones) {
        g.beginPath();
        poly.forEach(([x, y], i) => {
          const px = (x - localExtent.minX) * ppm;
          const py = heightPx - (y - localExtent.minY) * ppm;
          if (i === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        });
        g.closePath();
        g.fill();
      }
      g.restore();
    }
    return night ? this.gradeNight(c) : c;
  }

  // Canvas base de una placa: `extentScene` es la extension de suelo en
  // el marco de la ESCENA; la composicion se hace en el marco local de
  // la placa y el resultado cubre exactamente esa extension al ppm del
  // plan de textura, igual que el render procedural.
  composeBase(
    plate: SatPlateInfo,
    extentScene: GroundExtent,
    maxPx: number,
    night: boolean
  ): HTMLCanvasElement | null {
    if (this.failedPlates.has(plate.icao)) return null;
    const local: GroundExtent = {
      minX: extentScene.minX - plate.offset[0],
      maxX: extentScene.maxX - plate.offset[0],
      minY: extentScene.minY - plate.offset[1],
      maxY: extentScene.maxY - plate.offset[1],
    };
    const plan = texturePlan(local, maxPx);
    return this.compose(plate, local, plan.widthPx, plan.heightPx, plan.ppm, night);
  }

  // Canvas de una region de detalle (tile de la Fase 8.2) en el marco de
  // la escena, al ppm pedido.
  composeRegion(
    plate: SatPlateInfo,
    rectScene: GroundExtent,
    ppm: number,
    night: boolean
  ): HTMLCanvasElement | null {
    if (this.failedPlates.has(plate.icao)) return null;
    const local: GroundExtent = {
      minX: rectScene.minX - plate.offset[0],
      maxX: rectScene.maxX - plate.offset[0],
      minY: rectScene.minY - plate.offset[1],
      maxY: rectScene.maxY - plate.offset[1],
    };
    const widthPx = Math.max(1, Math.round((local.maxX - local.minX) * ppm));
    const heightPx = Math.max(1, Math.round((local.maxY - local.minY) * ppm));
    return this.compose(plate, local, widthPx, heightPx, ppm, night);
  }
}
