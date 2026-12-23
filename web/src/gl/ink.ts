// Dibujo de tinta (Fase 19): materiales de tono plano y un pase final que
// traza el contorno donde se quiebran la profundidad o la normal.
import * as THREE from "three";
import { INK } from "../mode";
import { INK_LINE, INK_LINE_NIGHT } from "../palette";

// Capa de lo que NO lleva contorno (suelo, luces, charcos, halos): la camara
// la ve en el pase de color y no en el de normales.
export const NO_OUTLINE_LAYER = 1;

let ramp: THREE.DataTexture | null = null;
// Tres tonos: sombra, pared al sol y plano horizontal.
function toonRamp(): THREE.DataTexture {
  if (ramp) return ramp;
  const steps = [0, 0, 0, 0, 0, 0.3, 0.62, 0.62, 1, 1];
  ramp = new THREE.DataTexture(
    new Uint8Array(steps.map((v) => Math.round(v * 255))), steps.length, 1, THREE.RedFormat
  );
  ramp.magFilter = THREE.NearestFilter;
  ramp.minFilter = THREE.NearestFilter;
  ramp.needsUpdate = true;
  return ramp;
}

// Material de superficie: de tono plano en la vista de tinta y PBR en la
// clasica. Los llamadores solo usan lo que las dos clases comparten.
export function surface(params: THREE.MeshStandardMaterialParameters): THREE.MeshStandardMaterial {
  if (!INK) return new THREE.MeshStandardMaterial(params);
  const { roughness: _r, metalness: _m, envMapIntensity: _e, ...rest } = params;
  return new THREE.MeshToonMaterial({ ...rest, gradientMap: toonRamp() }) as unknown as THREE.MeshStandardMaterial;
}

// Cuanto contorno se ve segun la escala (px por metro): de lejos se apaga
// para que el campo no quede negro.
export function inkStrength(scale: number): { line: number; crease: number } {
  const ss = (a: number, b: number) => {
    const t = Math.min(1, Math.max(0, (scale - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  return { line: 0.25 + 0.65 * ss(0.12, 0.7), crease: 0.5 * ss(0.35, 1.2) };
}

const FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tColor, tNormal, tDepth;
uniform vec2 px;
uniform float range, mPerPx, line, crease;
uniform vec3 ink;
float dep(vec2 o) { return texture2D(tDepth, vUv + o * px).x * range; }
vec3 nor(vec2 o) { return texture2D(tNormal, vUv + o * px).xyz * 2.0 - 1.0; }
void main() {
  vec4 base = texture2D(tColor, vUv);
  float d = dep(vec2(0.0));
  float dl = dep(vec2(-1.0, 0.0)), dr = dep(vec2(1.0, 0.0));
  float du = dep(vec2(0.0, 1.0)), dd = dep(vec2(0.0, -1.0));
  // Segunda derivada: en un plano vale 0 aunque este inclinado. Positiva
  // solo del lado cercano: la linea mide un pixel y queda sobre el objeto.
  float lap = max(dl + dr - 2.0 * d, du + dd - 2.0 * d);
  float th = max(0.7, mPerPx * 2.5);
  float sil = smoothstep(th, th * 1.8, lap);
  vec3 n = nor(vec2(0.0));
  float cr = 0.0;
  if (d < range * 0.999) {
    float e = max(1.0 - dot(n, nor(vec2(1.0, 0.0))), 1.0 - dot(n, nor(vec2(0.0, -1.0))));
    cr = smoothstep(0.22, 0.5, e);
  }
  float a = max(sil * line, cr * crease);
  gl_FragColor = vec4(mix(base.rgb, ink, a), 1.0);
  #include <colorspace_fragment>
}`;

export class InkPass {
  private samples = 4;
  private color = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
  private geo = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
  });

  private normalMat = new THREE.MeshNormalMaterial();
  private mat = new THREE.ShaderMaterial({
    uniforms: {
      tColor: { value: this.color.texture },
      tNormal: { value: this.geo.texture },
      tDepth: { value: this.geo.depthTexture },
      px: { value: new THREE.Vector2() },
      range: { value: 1 },
      mPerPx: { value: 1 },
      line: { value: 1 },
      crease: { value: 1 },
      ink: { value: new THREE.Color() },
    },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }",
    fragmentShader: FRAG,
    depthTest: false,
    depthWrite: false,
  });
  private quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.mat);
  private quadScene = new THREE.Scene();
  private quadCam = new THREE.OrthographicCamera();
  private size = new THREE.Vector2();

  constructor() {
    this.quad.frustumCulled = false;
    this.quadScene.add(this.quad);
  }

  setSamples(n: number): void {
    const next = Math.max(0, Math.floor(n));
    if (next === this.samples) return;
    this.samples = next;
    const w = Math.max(1, this.color.width);
    const h = Math.max(1, this.color.height);
    this.color.dispose();
    this.color = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: next });
    this.mat.uniforms.tColor.value = this.color.texture;
  }

  render(
    r: THREE.WebGLRenderer, scene: THREE.Scene, cam: THREE.OrthographicCamera,
    scale: number, night: boolean,
    // Recuadro (px reales) de la esquina de abajo a la izquierda; sin el, todo.
    box?: { w: number; h: number }
  ): void {
    r.getDrawingBufferSize(this.size);
    if (box) this.size.set(box.w, box.h);
    const { x: w, y: h } = this.size;
    if (this.color.width !== w || this.color.height !== h) {
      this.color.setSize(w, h);
      this.geo.setSize(w, h);
    }
    cam.layers.enable(NO_OUTLINE_LAYER);
    r.setRenderTarget(this.color);
    r.render(scene, cam);

    const bg = scene.background;
    cam.layers.disable(NO_OUTLINE_LAYER);
    scene.background = null;
    scene.overrideMaterial = this.normalMat;
    r.setRenderTarget(this.geo);
    r.setClearColor("#8080ff", 1);
    r.clear();
    r.render(scene, cam);
    scene.overrideMaterial = null;
    scene.background = bg;
    cam.layers.enable(NO_OUTLINE_LAYER);

    const u = this.mat.uniforms;
    const s = inkStrength(scale);
    // El ancho es constante en pantalla: cerca de 1,2 px CSS.
    const step = Math.max(1, Math.round(r.getPixelRatio() * 0.6));
    u.px.value.set(step / w, step / h);
    u.range.value = cam.far - cam.near;
    u.mPerPx.value = step / (scale * r.getPixelRatio());
    u.line.value = s.line;
    u.crease.value = s.crease;
    u.ink.value.set(night ? INK_LINE_NIGHT : INK_LINE);
    r.setRenderTarget(null);
    if (box) r.setViewport(0, 0, w / r.getPixelRatio(), h / r.getPixelRatio());
    r.render(this.quadScene, this.quadCam);
  }

  dispose(): void {
    this.color.dispose();
    this.geo.depthTexture?.dispose();
    this.geo.dispose();
    this.normalMat.dispose();
    this.mat.dispose();
    this.quad.geometry.dispose();
  }
}
