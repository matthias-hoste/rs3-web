import * as THREE from "three";
import { AmbientOcclusion } from "./ambientOcclusion.ts";
import { FullscreenPass, picture } from "./fullscreen.ts";
import { MAX_GRADES, type EnvState } from "./lighting.ts";

const LUMINANCE = /* glsl */ `float brightnessOf(vec3 c) { return max(dot(c, vec3(0.2125, 0.7154, 0.0721)), 1e-5); }`;
/** How far apart the taps of each blur step are. */
const BLUR_STEPS = [0, 1, 2, 2, 3];
const AVERAGE_SIZE = 64;

/** A colour grading table that changes nothing; tables are 16 squares of 16x16 side by side: red right, green down, blue by square. */
function plainTable() {
  const data = new Uint8Array(256 * 16 * 4);
  for (let i = 0; i < 256 * 16; i++) data.set([(i & 15) * 17, (i >> 8) * 17, ((i >> 4) & 15) * 17, 255], i * 4);
  return data;
}
function tableTexture(data: Uint8Array | Uint8ClampedArray) {
  const t = new THREE.DataTexture(data as Uint8Array<ArrayBuffer>, 256, 16);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}

/**
 * From the lit scene in linear light to the screen, as the client does it (docs/formats/lighting.md §4.6, §4.9, §4.10):
 * corners darken the ambient light, what is very bright glows, the exposure follows the average brightness up to the
 * environment's limit, then its film curve, square root, and its colour grading.
 */
export class PostProcess {
  /** The scene is drawn into this: its colour, how much of that is ambient light, and the normals of the surfaces. */
  readonly scene = picture(1, 1, { count: 3, samples: 4, depthBuffer: true, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType) });
  /** how much of the environment's glow shows, and whether corners darken at all (graphics.ts) */
  bloom = 1;
  ambientOcclusion = true;
  /** where nothing is occluded: what the film pass reads instead of the occlusion picture when that is off */
  private open = (() => { const t = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); t.needsUpdate = true; return t; })();
  private occlusion = new AmbientOcclusion();
  private average = picture(AVERAGE_SIZE, AVERAGE_SIZE, { format: THREE.RedFormat, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
  private glow = [picture(1, 1), picture(1, 1)];
  private tables = new Map<number, THREE.Texture | null>();
  private plain = tableTexture(plainTable());
  private readonly askTable: (sprite: number) => void;

  private measure = new FullscreenPass({ uScene: { value: this.scene.textures[0] } }, /* glsl */ `
    uniform sampler2D uScene;
    ${LUMINANCE}
    void main() { pixel = vec4(log(brightnessOf(min(texture(uScene, vUv).rgb, 1e3)))); }`);
  private bright = new FullscreenPass({ uScene: { value: this.scene.textures[0] }, uThreshold: { value: 1 }, uMost: { value: 1 } }, /* glsl */ `
    uniform sampler2D uScene;
    uniform float uThreshold, uMost;
    ${LUMINANCE}
    void main() {
      vec3 c = texture(uScene, vUv).rgb;
      pixel = vec4(brightnessOf(c) > uThreshold ? clamp(c, 0.0, uMost) : vec3(0.0), 1.0);
    }`);
  private blur = new FullscreenPass({ uFrom: { value: null as THREE.Texture | null }, uStep: { value: new THREE.Vector2() } }, /* glsl */ `
    uniform sampler2D uFrom;
    uniform vec2 uStep;
    void main() {
      pixel = 0.25 * (texture(uFrom, vUv + uStep) + texture(uFrom, vUv - uStep) + texture(uFrom, vUv + uStep * vec2(1, -1)) + texture(uFrom, vUv + uStep * vec2(-1, 1)));
    }`);
  private film = new FullscreenPass({
    uScene: { value: this.scene.textures[0] }, uAmbientPart: { value: this.scene.textures[1] }, uOpen: { value: null as THREE.Texture | null },
    uGlow: { value: null as THREE.Texture | null }, uGlowScale: { value: 0 }, uAverage: { value: this.average.texture },
    uOperator: { value: -1 }, uBlackWhite: { value: new THREE.Vector2() }, uKeyMost: { value: new THREE.Vector2() },
    uTables: { value: Array.from({ length: MAX_GRADES }, (): THREE.Texture => this.plain) }, uWeights: { value: new THREE.Vector3() },
  }, /* glsl */ `
    uniform sampler2D uScene, uAmbientPart, uOpen, uGlow, uAverage, uTables[${MAX_GRADES}];
    uniform float uGlowScale;
    uniform int uOperator; // -1 = no film curve
    uniform vec2 uBlackWhite, uKeyMost;
    uniform vec3 uWeights;
    ${LUMINANCE}
    vec3 curve(vec3 v) {
      if (uOperator == 2) { v = max(v - 0.004, 0.0); v = v * (6.2 * v + 0.5) / (v * (6.2 * v + 1.7) + 0.06); return v * v; }
      if (uOperator == 4) return (v * (0.15 * v + 0.05) + 0.004) / (v * (0.15 * v + 0.5) + 0.06) - 0.02 / 0.3;
      if (uOperator == 5) return clamp(v * (2.51 * v + 0.03) / (v * (2.43 * v + 0.59) + 0.14), 0.0, 1.0);
      return (v * (0.22 * v + 0.03) + 0.002) / (v * (0.22 * v + 0.3) + 0.06) - 0.01 / 0.3;
    }
    /** the two oldest curves work on brightness alone */
    vec3 reinhard(vec3 c, float exposure) {
      float l = brightnessOf(c), black = uBlackWhite.x, white = uBlackWhite.y * uBlackWhite.y;
      if (uOperator == 0) { float e = max(l - black, 0.0) * exposure; return c * e * (1.0 + e / white) / (1.0 + e); }
      float e = max(l * exposure - black, 0.0);
      return c / l * e * (1.0 + e / white) / (1.0 + e);
    }
    vec3 graded(sampler2D table, vec3 c) {
      float blue = min(c.b * 15.0, 14.9999), square = floor(blue);
      vec2 uv = vec2((square * 16.0 + c.r * 15.0 + 0.5) / 256.0, (c.g * 15.0 + 0.5) / 16.0);
      return mix(textureLod(table, uv, 0.0).rgb, textureLod(table, uv + vec2(1.0 / 16.0, 0.0), 0.0).rgb, blue - square);
    }
    void main() {
      vec3 c = texture(uScene, vUv).rgb - texture(uAmbientPart, vUv).rgb * (1.0 - texture(uOpen, vUv).r);
      c = max(c + texture(uGlow, vUv).rgb * uGlowScale, 0.0);
      if (uOperator >= 0) {
        float exposure = min(uKeyMost.x / exp(textureLod(uAverage, vec2(0.5), 16.0).r), uKeyMost.y);
        c = uOperator < 2 ? reinhard(c, exposure) : curve(c * exposure) / curve(vec3(uBlackWhite.y)) - curve(vec3(uBlackWhite.x));
      }
      c = sqrt(clamp(c, 0.0, 1.0));
      pixel = vec4(c * (1.0 - uWeights.x - uWeights.y - uWeights.z)
        + graded(uTables[0], c) * uWeights.x + graded(uTables[1], c) * uWeights.y + graded(uTables[2], c) * uWeights.z, 1.0);
    }`);

  /** `askTable` gets the sprite id of a colour grading table once; answer with `setTable`. */
  constructor(askTable: (sprite: number) => void) {
    this.askTable = askTable;
    this.scene.textures[2].type = THREE.UnsignedByteType;
  }

  resize(width: number, height: number) {
    for (const t of [this.scene, ...this.glow]) t.setSize(width, height);
  }

  /** Multisample anti-aliasing of the scene picture; the picture is made anew, as its samples are its making. */
  setSamples(samples: number) {
    if (this.scene.samples === samples) return;
    this.scene.samples = samples;
    this.scene.dispose();
  }

  setTable(sprite: number, image: { width: number; height: number; rgba: Uint8ClampedArray } | null) {
    if (image?.width === 256 && image.height === 16) this.tables.set(sprite, tableTexture(image.rgba));
  }

  private table(sprite: number) {
    const known = this.tables.get(sprite);
    if (known === undefined) { this.tables.set(sprite, null); this.askTable(sprite); }
    return known ?? this.plain; // until it is there
  }

  /** The drawn scene to the screen. */
  render(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, env: EnvState | null) {
    const { width, height, depthTexture } = this.scene, u = this.film.uniforms;
    u.uOpen.value = this.ambientOcclusion
      ? this.occlusion.render(renderer, depthTexture!, this.scene.textures[2], width, height, camera)
      : this.open;
    this.measure.render(renderer, this.average);
    u.uGlowScale.value = (env?.bloom.scale ?? 0) * this.bloom;
    if (env && env.bloom.scale > 0 && this.bloom > 0) u.uGlow.value = this.renderGlow(renderer, env);
    if (env) {
      const { toneMap, grades } = env;
      u.uOperator.value = toneMap.enabled ? toneMap.operator : -1;
      u.uBlackWhite.value.set(toneMap.minBlackLum, toneMap.maxWhiteLum);
      u.uKeyMost.value.set(toneMap.exposureKey, toneMap.maxAutoExposure);
      u.uTables.value = u.uTables.value.map((_, i) => (grades[i] ? this.table(grades[i][0]) : this.plain));
      u.uWeights.value.set(grades[0]?.[1] ?? 0, grades[1]?.[1] ?? 0, grades[2]?.[1] ?? 0);
    }
    this.film.render(renderer, null);
  }

  private renderGlow(renderer: THREE.WebGLRenderer, { bloom, toneMap }: EnvState) {
    let [from, to] = this.glow;
    this.bright.uniforms.uThreshold.value = bloom.threshold;
    this.bright.uniforms.uMost.value = toneMap.maxAutoExposure;
    this.bright.render(renderer, from);
    for (const step of BLUR_STEPS) {
      this.blur.uniforms.uFrom.value = from.texture;
      this.blur.uniforms.uStep.value.set((step + 0.5) / from.width, (step + 0.5) / from.height);
      this.blur.render(renderer, to);
      [from, to] = [to, from];
    }
    return from.texture;
  }

  get materials() { return [...this.occlusion.materials, ...[this.measure, this.bright, this.blur, this.film].map(({ material }) => material)]; }
  dispose() {
    for (const t of [this.scene, this.average, ...this.glow, this.occlusion, this.measure, this.bright, this.blur, this.film, this.plain, this.open]) t.dispose();
    for (const t of this.tables.values()) t?.dispose();
  }
}
