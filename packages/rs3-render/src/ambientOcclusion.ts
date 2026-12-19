import { TILE_UNITS } from "../../rs3-formats/src/units.ts";
import * as THREE from "three";
import { FullscreenPass, picture } from "./fullscreen.ts";

/** The client's numbers (docs/formats/lighting.md §4.10): reach in tiles, what angle is left out, how strong. */
const REACH = 250 / TILE_UNITS, BIAS = 0.1, POWER = 2.75;

/**
 * How much light of the sky reaches each pixel (1 = all): corners and creases are darker. Horizon-based, from the
 * depths and normals of the scene: four directions with four steps each, turned per pixel in a 4x4 pattern and smoothed after that.
 */
export class AmbientOcclusion {
  private raw = picture(1, 1, { type: THREE.UnsignedByteType, format: THREE.RedFormat });
  private half = this.raw.clone();
  private smooth = this.raw.clone();
  private look = new FullscreenPass({ uDepth: { value: null as THREE.Texture | null }, uNormals: { value: null as THREE.Texture | null }, uView: { value: new THREE.Matrix3() }, uUnproject: { value: new THREE.Matrix4() }, uPixel: { value: new THREE.Vector2() } }, /* glsl */ `
    uniform sampler2D uDepth, uNormals;
    uniform mat3 uView;
    uniform mat4 uUnproject;
    uniform vec2 uPixel;
    vec3 at(vec2 uv) {
      vec4 p = uUnproject * vec4(vec3(uv, textureLod(uDepth, uv, 0.0).r) * 2.0 - 1.0, 1.0);
      return p.xyz / p.w;
    }
    void main() {
      pixel = vec4(1.0);
      if (textureLod(uDepth, vUv, 0.0).r >= 1.0) return;
      vec3 p = at(vUv), n = normalize(uView * (texture(uNormals, vUv).xyz * 2.0 - 1.0));
      ivec2 cell = ivec2(gl_FragCoord.xy) & 3;
      float order = float((cell.x * 5 + cell.y * 7 + cell.x * cell.y * 3) & 15) / 16.0;
      float stride = min(1.0, ${REACH} / -p.z) / uPixel.y / 5.0, sum = 0.0;
      for (int d = 0; d < 4; d++) {
        float angle = (float(d) + order) * 1.5707963;
        for (int s = 0; s < 4; s++) {
          vec2 uv = clamp(vUv + floor(((fract(order * 7.0) + float(s)) * stride + 1.0) * vec2(cos(angle), sin(angle)) + 0.5) * uPixel, 0.0, 1.0);
          vec3 v = at(uv) - p;
          float far = dot(v, v);
          sum += clamp(dot(n, v) / sqrt(max(far, 1e-8)) - ${BIAS}, 0.0, 1.0) * clamp(1.0 - far / ${REACH * REACH}, 0.0, 1.0);
        }
      }
      pixel = vec4(pow(clamp(1.0 - 2.0 * sum / (16.0 * ${1 - BIAS}), 0.0, 1.0), ${POWER}));
    }`);
  private blur = new FullscreenPass({ uDepth: { value: null as THREE.Texture | null }, uFrom: { value: null as THREE.Texture | null }, uStep: { value: new THREE.Vector2() }, uNearFar: { value: new THREE.Vector2() } }, /* glsl */ `
    uniform sampler2D uDepth, uFrom;
    uniform vec2 uStep, uNearFar;
    /** in fine units (512 per tile) */
    float away(vec2 uv) {
      float z = textureLod(uDepth, uv, 0.0).r * 2.0 - 1.0;
      return 512.0 * 2.0 * uNearFar.x * uNearFar.y / (uNearFar.y + uNearFar.x - z * (uNearFar.y - uNearFar.x));
    }
    void main() {
      float middle = away(vUv), sum = 0.0, weights = 0.0;
      for (int k = -3; k <= 3; k++) {
        vec2 uv = vUv + float(k) * uStep;
        float apart = (away(uv) - middle) * 0.1, w = exp2(-float(k * k) / 4.5 - apart * apart);
        sum += textureLod(uFrom, uv, 0.0).r * w;
        weights += w;
      }
      pixel = vec4(sum / weights);
    }`);

  /** At half the size of the scene (`width` x `height`), which is smoothed and then stretched over it. */
  render(renderer: THREE.WebGLRenderer, depth: THREE.Texture, normals: THREE.Texture, sceneWidth: number, sceneHeight: number, camera: THREE.PerspectiveCamera): THREE.Texture {
    const width = Math.max(1, Math.ceil(sceneWidth / 2)), height = Math.max(1, Math.ceil(sceneHeight / 2));
    for (const t of [this.raw, this.half, this.smooth]) if (t.width !== width || t.height !== height) t.setSize(width, height);
    this.look.uniforms.uDepth.value = this.blur.uniforms.uDepth.value = depth;
    this.look.uniforms.uNormals.value = normals;
    this.look.uniforms.uView.value.setFromMatrix4(camera.matrixWorldInverse);
    this.look.uniforms.uUnproject.value.copy(camera.projectionMatrixInverse);
    this.look.uniforms.uPixel.value.set(1 / width, 1 / height);
    this.look.render(renderer, this.raw);
    this.blur.uniforms.uNearFar.value.set(camera.near, camera.far);
    for (const [from, to, x, y] of [[this.raw, this.half, 1 / width, 0], [this.half, this.smooth, 0, 1 / height]] as const) {
      this.blur.uniforms.uFrom.value = from.texture;
      this.blur.uniforms.uStep.value.set(x, y);
      this.blur.render(renderer, to);
    }
    return this.smooth.texture;
  }

  get materials() { return [this.look.material, this.blur.material]; }
  dispose() { for (const t of [this.raw, this.half, this.smooth, this.look, this.blur]) t.dispose(); }
}
