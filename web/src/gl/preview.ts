// Vista previa de un avion (Fase 23): ficha que gira y miniaturas de la
// coleccion. Usa el renderer del mapa: dibuja en una esquina de su canvas
// antes del cuadro normal, que la tapa, y copia el resultado a un canvas 2D.
import * as THREE from "three";
import type { Livery } from "../liveries";
import { buildAircraft, disposeAircraftLights, liveryMaterials, type BuiltAircraft } from "./aircraftModel";
import { InkPass } from "./ink";
import { modelParams, type ModelParams } from "./modelParams";

export interface PreviewJob {
  canvas: HTMLCanvasElement;
  livery: Livery;
  reg: string | null;
  type: string | null;
  category: string | null;
  // Vuelta continua; si no, una sola foto y se avisa.
  spin: boolean;
  onDone?: () => void;
}

const STILL_YAW = -0.65;
const ELEV = (24 * Math.PI) / 180;
const STILLS_PER_FRAME = 2;

export class AircraftPreview {
  private scene = new THREE.Scene();
  private cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 600);
  private ink = new InkPass();
  private hemi = new THREE.HemisphereLight("#fff", "#fff", Math.PI);
  private sun = new THREE.DirectionalLight("#fff", Math.PI);
  private pivot = new THREE.Group();
  private live: { job: PreviewJob; built: BuiltAircraft; params: ModelParams } | null = null;

  constructor() {
    this.scene.background = new THREE.Color("#e9e4d6");
    this.sun.position.set(80, 160, 110);
    this.scene.add(this.hemi, this.sun, this.pivot);
  }

  run(r: THREE.WebGLRenderer, jobs: Set<PreviewJob>, nowMs: number, night: boolean): void {
    if (this.live && !jobs.has(this.live.job)) this.drop();
    if (!jobs.size) return;
    // De noche los materiales del avion estan levantados (liftForNight).
    const k = night ? 1 / 1.9 : 1;
    this.hemi.color.setRGB(0.6 * k, 0.63 * k, 0.74 * k);
    this.hemi.groundColor.copy(this.hemi.color);
    this.sun.color.setRGB(0.4 * k, 0.37 * k, 0.26 * k);
    let stills = 0;
    for (const job of jobs) {
      if (!job.spin && stills++ >= STILLS_PER_FRAME) continue;
      if (this.live?.job !== job) {
        this.drop();
        const params = modelParams(job.type, job.category, job.livery.prefix);
        const lod = job.spin ? "full" : "simple";
        const built = buildAircraft(params, liveryMaterials(job.livery, job.reg, params, lod), lod);
        built.lights.group.visible = false;
        built.group.position.set(0, -params.tailHeight * 0.42, 0);
        this.pivot.add(built.group);
        this.live = { job, built, params };
      }
      this.draw(r, job, job.spin ? STILL_YAW + nowMs / 3500 : STILL_YAW);
      if (!job.spin) {
        jobs.delete(job);
        job.onDone?.();
      }
    }
    const size = r.getSize(new THREE.Vector2());
    r.setViewport(0, 0, size.x, size.y);
  }

  private draw(r: THREE.WebGLRenderer, job: PreviewJob, yaw: number): void {
    const gl = r.domElement;
    const ctx = job.canvas.getContext("2d");
    if (!ctx) return;
    const fit = Math.min(1, gl.width / job.canvas.width, gl.height / job.canvas.height);
    const w = Math.floor(job.canvas.width * fit), h = Math.floor(job.canvas.height * fit);
    const p = this.live!.params;
    const aspect = w / h;
    const reach = Math.max(p.length, p.span);
    // Entra de punta a punta en cualquier angulo del giro.
    const half = Math.max(
      reach * (job.spin ? 0.53 : 0.49),
      aspect * (reach * 0.56 * Math.sin(ELEV) + p.tailHeight * 0.62)
    );
    const c = this.cam;
    c.left = -half;
    c.right = half;
    c.top = half / aspect;
    c.bottom = -half / aspect;
    c.position.set(0, Math.sin(ELEV) * 300, Math.cos(ELEV) * 300);
    c.lookAt(0, 0, 0);
    c.updateProjectionMatrix();
    this.pivot.rotation.y = yaw;
    this.ink.render(r, this.scene, c, w / r.getPixelRatio() / (half * 2), false, { w, h });
    ctx.drawImage(gl, 0, gl.height - h, w, h, 0, 0, job.canvas.width, job.canvas.height);
  }

  private drop(): void {
    if (!this.live) return;
    this.pivot.remove(this.live.built.group);
    disposeAircraftLights(this.live.built.lights);
    this.live = null;
  }

  dispose(): void {
    this.drop();
    this.ink.dispose();
  }
}
