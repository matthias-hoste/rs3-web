import { TILE_UNITS } from "../../rs3-formats/src/units.ts";
import * as THREE from "three";
import { fogStartFraction, type MapEnvironment, type ToneMap } from "../../rs3-formats/src/environment.ts";
import { PointLights, pointLightGlsl } from "./pointLights.ts";

/**
 * World lighting shared by the terrain, water and model materials (docs/formats/lighting.md §4-§5), following the
 * RS3 client as reproduced by the project owner's OpenRS engine (SceneLighting.cs, Shaders.cs,
 * IrradianceSh.cs, PostProcess.cs):
 *   colour = (ambient * SH(n) + sun * max(N.L, 0) * shadow) * albedo   (linear; vertex colours c*c, textures sRGB-decoded;
 *                                                                        shadow: sunShadow.ts, lighting.md §4.7)
 *   out    = colour * outScatter * (1 - fog) + mix(inScatter, fogColour, fog)
 * after that come the corners, the glow, the film curve and the colour grading (postProcess.ts).
 */
export interface EnvUniforms {
  uSunDir: { value: THREE.Vector3 };       // towards the sun, our axes (x east, y up, z = -north)
  uSunColour: { value: THREE.Vector3 };
  uAmbient: { value: THREE.Vector3 };
  uSH: { value: THREE.Vector4[] };         // 7 packed 2nd-order SH coefficients: the sky light of the square (lightProbe.ts)
  uFogColour: { value: THREE.Vector3 };
  uFogParams: { value: THREE.Vector2 };    // (1 / (end - start), end) in tiles
  uFogAmount: { value: number };           // 0 where the environment turns fog off
  uScatter: { value: THREE.Vector2 };      // (density per tile, start in tiles)
  uScatterTint: { value: THREE.Vector3 };
  uOutScatter: { value: THREE.Vector3 };
  uInScatter: { value: THREE.Vector3 };
  uScatterAmount: { value: number };
  uExposure: { value: number };            // 1 for the world (the output pass exposes); a fixed value for offscreen renders
  /** sun shadow maps (lighting.md §4.7), around the view and far around it: depth textures with compare mode, light view-projections, (-, strength, on, -) */
  uShadowMap: { value: THREE.Texture | null };
  uShadowMatrix: { value: THREE.Matrix4 };
  uFarShadowMap: { value: THREE.Texture | null };
  uFarShadowMatrix: { value: THREE.Matrix4 };
  uShadow: { value: THREE.Vector4 };
  /** angle fog of the sky dome (lighting.md §4.8): exponent = fogStartFraction^@43 x @39, offset = @47 */
  uFogAngle: { value: THREE.Vector2 };
  /** the environment's reflection cube map (@196), for glass and falling water, and (its highest mip, how much it counts (@20); 0 until it is loaded) */
  uReflection: { value: THREE.Texture };
  uReflectionParams: { value: THREE.Vector2 };
  /** 1 for pictures of the minimap, which have a light of their own (lighting.md section 6) */
  uMapLight: { value: number };
  /** how much surfaces without a material shine */
  uMatteHighlight: { value: number };
  /** what the water throws of the sun (waterLight.ts): a map of it from above, the way there, and (height where the bed begins, how high over that it gets less, where there is none, how much of it: 0 = none) */
  uWaterLight: { value: THREE.Texture | null };
  uWaterLightView: { value: THREE.Matrix4 };
  uWaterLightPlace: { value: THREE.Vector4 };
  /** lamps and fires (pointLights.ts) */
  uLights: { value: THREE.DataTexture };
  uLightTiles: { value: THREE.DataArrayTexture };
}

/**
 * The client's default irradiance, until the light around a square has been looked at (9 SH coefficients per channel, packed for the evaluation below), converted to our
 * axes; values and packing from OpenRS IrradianceSh.ClientDefault (owner's code). Gives the blue sky fill from above
 * and dark undersides.
 */
function clientDefaultSH(): THREE.Vector4[] {
  const r = [1.3302392, -0.44519386, 0.019381201, 0.093586482, -0.032141857, -0.014313024, 0.09865848, 0.037541632, 0.27928373];
  const g = [1.9653078, -0.69436967, 0.0075910781, 0.14445055, -0.050623804, 0.014076753, 0.19546963, 0.02476755, 0.520908];
  const b = [2.5657918, -1.1702732, 0.052266583, 0.060212087, 0.068840407, 0.049855206, 0.24441338, -0.013941364, 0.5907138];
  const out: THREE.Vector4[] = [];
  for (let ch = 0; ch < 3; ch++) {
    const c = ch === 0 ? r : ch === 1 ? g : b;
    out[ch] = new THREE.Vector4(c[3] * -0.3257139, c[1] * -0.3257139, -(c[2] * 0.3257139), c[0] * 0.28207651 - c[6] * 0.078842781);
    out[3 + ch] = new THREE.Vector4(c[4] * 0.27311942, -(c[5] * -0.27311942), c[6] * 0.23652834, -(c[7] * -0.27311942));
  }
  out[6] = new THREE.Vector4(r[8] * 0.13655971, g[8] * 0.13655971, b[8] * 0.13655971, 0);
  return out;
}

/** Stands in until there is a shadow map: WebGL draws nothing when a shadow sampler has no depth texture. */
function noShadow() {
  const depth = new THREE.DepthTexture(1, 1);
  depth.compareFunction = THREE.LessEqualCompare;
  depth.needsUpdate = true;
  return depth;
}

export function createEnvUniforms(lights: PointLights = new PointLights()): EnvUniforms {
  return {
    uSunDir: { value: new THREE.Vector3(-0.408, 0.816, 0.408) },
    uSunColour: { value: new THREE.Vector3(0.7, 0.7, 0.7) },
    uAmbient: { value: new THREE.Vector3(1, 1, 1) },
    uSH: { value: clientDefaultSH() },
    uFogColour: { value: new THREE.Vector3(0.5, 0.55, 0.65) },
    uFogParams: { value: new THREE.Vector2(1e-6, 1e6) },
    uFogAmount: { value: 0 },
    uScatter: { value: new THREE.Vector2(0, 1e6) },
    uScatterTint: { value: new THREE.Vector3(1, 1, 1) },
    uOutScatter: { value: new THREE.Vector3(0, 0, 0) },
    uInScatter: { value: new THREE.Vector3(0, 0, 0) },
    uScatterAmount: { value: 0 },
    uExposure: { value: 1 },
    uShadowMap: { value: noShadow() },
    uShadowMatrix: { value: new THREE.Matrix4() },
    uFarShadowMap: { value: noShadow() },
    uFarShadowMatrix: { value: new THREE.Matrix4() },
    uShadow: { value: new THREE.Vector4(0, 1, 0, 0) },
    uFogAngle: { value: new THREE.Vector2(1, 0) },
    uReflection: { value: new THREE.CubeTexture() },
    uReflectionParams: { value: new THREE.Vector2(0, 0) },
    uMapLight: { value: 0 },
    uMatteHighlight: { value: 1 },
    uWaterLight: { value: null },
    uWaterLightView: { value: new THREE.Matrix4() },
    uWaterLightPlace: { value: new THREE.Vector4() },
    ...lights.uniforms,
  };
}

const lin = (c: number) => (c / 255) ** 2.2;
const rgbLinear = (rgb: number) => new THREE.Vector3(lin((rgb >> 16) & 255), lin((rgb >> 8) & 255), lin(rgb & 255));

/** Uniform values for one map square environment, plus its output-pass settings. */
export interface EnvState {
  sunDir: THREE.Vector3; sun: THREE.Vector3; ambient: THREE.Vector3; fog: THREE.Vector3;
  fogStart: number; fogEnd: number; fogAmount: number;
  scatterDensity: number; scatterStart: number; tint: THREE.Vector3; outScatter: THREE.Vector3; inScatter: THREE.Vector3; scatterAmount: number;
  toneMap: ToneMap;
  shadowStrength: number; fogAngleExp: number; fogAngleOffset: number;
  bloom: { scale: number; threshold: number };
  /** colour grading tables (sprites) and how much each one counts */
  grades: [sprite: number, weight: number][];
  /** sky box config id (@194) and reflection map material (@196), -1 = none: switched, not blended */
  skybox: number; reflection: number;
  /** how much of the reflection map shows (@20) */
  reflectionStrength: number;
  /** added to the sky where its light is looked at (@211) */
  probeSkyGain: number;
}

/** `drawDistance`: tiles to where the fog is complete; the client has 29, 64, 96 and 128, plus 2, by its settings. */
export function envState(e: MapEnvironment, drawDistance: number): EnvState {
  const sunLin = rgbLinear(e.sunRgb);
  const fog = rgbLinear(e.fogRgb);
  const end = e.fogCap > 0 ? Math.min(drawDistance, e.fogCap / TILE_UNITS) : drawDistance;
  const sc = e.scattering;
  let inScatter = new THREE.Vector3(...sc.inAmount);
  // the client replaces an in-scatter left at its default (0.3, 0.3, 0.5) by half the fog colour
  if (Math.abs(inScatter.x - 0.3) < 0.002 && Math.abs(inScatter.y - 0.3) < 0.002 && Math.abs(inScatter.z - 0.5) < 0.002) inScatter = fog.clone().multiplyScalar(0.5);
  return {
    sunDir: new THREE.Vector3(e.sunDir[0], -e.sunDir[1], -e.sunDir[2]).normalize(),
    sun: sunLin.clone().multiplyScalar(e.sunIntensity), ambient: sunLin.clone().multiplyScalar(e.ambientIntensity),
    fog, fogStart: end * fogStartFraction(e), fogEnd: end, fogAmount: e.fogEnabled ? 1 : 0,
    scatterDensity: sc.density * TILE_UNITS, scatterStart: sc.start / TILE_UNITS, tint: new THREE.Vector3(...sc.tint),
    outScatter: new THREE.Vector3(...sc.outAmount), inScatter, scatterAmount: sc.enabled ? 1 : 0,
    toneMap: e.toneMap,
    shadowStrength: e.shadowStrength, fogAngleExp: fogStartFraction(e) ** e.fogAngle[1] * e.fogAngle[0], fogAngleOffset: e.fogAngle[2],
    bloom: e.bloom, grades: e.colourRemap ? [[e.colourRemap.sprite, e.colourRemap.weight]] : [],
    skybox: e.skybox, reflection: e.envTexture, reflectionStrength: e.reflection.strength, probeSkyGain: e.probeSkyGain,
  };
}

/** Numbers, vectors and records of them, `t` (0..1) of the way from `a` to `b`; anything else is already `b`'s. */
function mix<T>(a: T, b: T, t: number): T {
  if (typeof a === "number") return (a + ((b as number) - a) * t) as T;
  if (a instanceof THREE.Vector3) return a.clone().lerp(b as THREE.Vector3, t) as T;
  return b;
}

/** Between two environments. Sky, reflections and the kind of film curve are the new one's from the start. */
export function blendEnv(a: EnvState, b: EnvState, t: number): EnvState {
  const out = { ...b } as Record<string, unknown>;
  for (const key of Object.keys(b) as (keyof EnvState)[]) if (key !== "skybox" && key !== "reflection") out[key] = mix(a[key], b[key], t);
  const toneMap = { ...b.toneMap }, film = ["minBlackLum", "maxWhiteLum", "exposureKey", "maxAutoExposure"] as const;
  for (const key of film) toneMap[key] = mix(a.toneMap[key], b.toneMap[key], t);
  const grades = new Map<number, number>();
  for (const [env, share] of [[a, 1 - t], [b, t]] as const) for (const [sprite, weight] of env.grades) grades.set(sprite, (grades.get(sprite) ?? 0) + weight * share);
  const bloom = { scale: mix(a.bloom.scale, b.bloom.scale, t), threshold: mix(a.bloom.threshold, b.bloom.threshold, t) };
  const state = { ...out, toneMap, bloom, grades: [...grades].sort((x, y) => y[1] - x[1]).slice(0, MAX_GRADES) } as EnvState;
  state.sunDir.normalize();
  return state;
}
/**
 * The environment there is to see. It turns evenly into that of the square one walks into, over five seconds, and is all of
 * the new one when one is suddenly somewhere else. [I]: the live server sends times for it and keeps the screen black meanwhile.
 */
export class EnvChange {
  now: EnvState | null = null;
  /** what it is, or is turning into */
  to: EnvState | null = null;
  private from!: EnvState;
  private since = 0;
  private at: { x: number; y: number } | null = null;
  private jumped = true;
  /** Where one looks now, in tiles, and the environment there, which comes later than one does; `time` in milliseconds. */
  look(x: number, y: number, there: EnvState | undefined, time: number) {
    if (this.at && Math.max(Math.abs(x - this.at.x), Math.abs(y - this.at.y)) > JUMP) this.jumped = true;
    this.at = { x, y };
    if (!there) return;
    if (this.jumped) { this.from = this.to = there; this.jumped = false; }
    else if (this.to !== there) { this.from = this.now!; this.to = there; this.since = time; }
    this.now = this.from === there ? there : blendEnv(this.from, there, Math.min(1, (time - this.since) / ENV_CHANGE_MS));
  }
}
/** Further than anybody gets on foot from one picture to the next, in tiles. */
const JUMP = 10, ENV_CHANGE_MS = 5000;

/** Colour grading tables that can be mixed at once, as in the client. */
export const MAX_GRADES = 3;

export function applyEnv(u: EnvUniforms, s: EnvState) {
  u.uSunDir.value.copy(s.sunDir); u.uSunColour.value.copy(s.sun); u.uAmbient.value.copy(s.ambient);
  u.uFogColour.value.copy(s.fog);
  u.uFogParams.value.set(1 / Math.max(s.fogEnd - s.fogStart, 1e-3), s.fogEnd);
  u.uFogAmount.value = s.fogAmount;
  u.uScatter.value.set(s.scatterDensity, s.scatterStart);
  u.uScatterTint.value.copy(s.tint); u.uOutScatter.value.copy(s.outScatter); u.uInScatter.value.copy(s.inScatter);
  u.uScatterAmount.value = s.scatterAmount;
  u.uShadow.value.y = s.shadowStrength;
  u.uFogAngle.value.set(s.fogAngleExp, s.fogAngleOffset);
}

/** GLSL shared by the world materials (needs `cameraPosition`, provided by three.js). */
export const lightingGlsl = /* glsl */ `
  ${pointLightGlsl}
  uniform vec3 uSunDir;
  uniform vec3 uSunColour;
  uniform vec3 uAmbient;
  uniform vec4 uSH[7];
  uniform vec3 uFogColour;
  uniform vec2 uFogParams;
  uniform float uFogAmount;
  uniform vec2 uScatter;
  uniform vec3 uScatterTint;
  uniform vec3 uOutScatter;
  uniform vec3 uInScatter;
  uniform float uScatterAmount;
  uniform float uExposure;
  uniform highp sampler2DShadow uShadowMap, uFarShadowMap;
  uniform mat4 uShadowMatrix, uFarShadowMatrix;
  uniform vec4 uShadow;
  uniform samplerCube uReflection;
  uniform vec2 uReflectionParams;
  uniform float uMatteHighlight, uMapLight;
  uniform highp sampler2D uWaterLight;
  uniform mat4 uWaterLightView;
  uniform vec4 uWaterLightPlace;
  const vec3 MAP_AMBIENT = vec3(0.6059896, 0.5648591, 0.5127604), MAP_SUN = vec3(0.8666667, 0.8078431, 0.7333333), TO_MAP_SUN = vec3(-0.5391639, 0.6469966, 0.5391639);
  vec3 toLinear(vec3 c) { return c * c; }   // the client's decode of vertex colours
  vec3 sh(vec3 n) {
    vec4 n1 = vec4(n, 1.0), b = n1.xyzz * n1.yzzx;
    return vec3(dot(uSH[0], n1), dot(uSH[1], n1), dot(uSH[2], n1)) + vec3(dot(uSH[3], b), dot(uSH[4], b), dot(uSH[5], b))
         + uSH[6].rgb * (n.x * n.x - n.y * n.y);
  }
  /** place in a shadow map, 0..1 each way; w: how much of it counts there, less towards its edge and nothing outside */
  vec4 shadowPlace(mat4 view, vec3 world) {
    vec4 p = view * vec4(world, 1.0);
    vec3 c = p.xyz / p.w * 0.5 + 0.5;
    vec2 edge = min(c.xy, 1.0 - c.xy);
    return vec4(c, c.z >= 1.0 ? 0.0 : clamp(min(edge.x, edge.y) * 10.0, 0.0, 1.0));
  }
  /** share of the sun that gets through: 3x3 taps, each filtered by the card */
  float sunAt(sampler2DShadow map, vec3 c) {
    vec2 texel = 1.0 / vec2(textureSize(map, 0));
    #define TAP(i, j) textureLod(map, vec3(c.xy + vec2(i, j) * texel, c.z), 0.0)
    return (TAP(-1, -1) + TAP(0, -1) + TAP(1, -1) + TAP(-1, 0) + TAP(0, 0) + TAP(1, 0) + TAP(-1, 1) + TAP(0, 1) + TAP(1, 1)) / 9.0;
  }
  // sun shadow (lighting.md §4.7): the near map, past its edge the far one; small normal offsets, larger where the
  // texels are; the environment's strength (@24) lifts shadowed light to 1 - strength
  float shadowAtten(vec3 world, vec3 n, float ndl) {
    if (uShadow.z < 0.5 || ndl <= 0.0) return 1.0;
    vec4 near = shadowPlace(uShadowMatrix, world + n * 0.03);
    float s = 1.0;
    if (near.w < 1.0) {
      vec4 far = shadowPlace(uFarShadowMatrix, world + n * 0.15);
      if (far.w > 0.0) s = mix(1.0, sunAt(uFarShadowMap, far.xyz), far.w);
    }
    if (near.w > 0.0) s = mix(s, sunAt(uShadowMap, near.xyz), near.w);
    return min(1.0, s + 1.0 - uShadow.y);
  }
  /** light of the sun thrown by moving water: on its bed, where the sun gets there, and up at what faces down */
  float waterLight(vec3 world, vec3 n, float sunlit) {
    #ifdef NO_WATER_LIGHT
    return 0.0;
    #else
    if (uWaterLightPlace.w <= 0.0) return 0.0;
    float up = world.y - uWaterLightPlace.x;
    float s = up <= 0.0 ? step(0.999, sunlit) : clamp(-n.y, 0.0, 1.0) * (1.0 - smoothstep(uWaterLightPlace.y, uWaterLightPlace.z, up));
    if (s <= 0.0) return 0.0;
    vec4 p = uWaterLightView * vec4(world, 1.0);
    vec2 c = p.xy / (2.0 * p.w), edge = smoothstep(0.4, 0.5, abs(c));
    s *= max(0.0, 1.0 - edge.x - edge.y);
    if (s <= 0.0) return 0.0;
    // the client's blur: 3x3 texels of a map twice as fine, whose weights come to 13 / 12
    vec4 near = vec4(-0.5, -0.5, 0.5, 0.5) / vec2(textureSize(uWaterLight, 0)).xyxy + c.xyxy + 0.5;
    float sum = textureLod(uWaterLight, near.xy, 0.0).r + textureLod(uWaterLight, near.zy, 0.0).r + textureLod(uWaterLight, near.xw, 0.0).r + textureLod(uWaterLight, near.zw, 0.0).r;
    return sum / 4.0 * 13.0 / 12.0 * s * uWaterLightPlace.w;
    #endif
  }
  /** What is lit. roughness < 0: the older materials' highlight (exponent); else metalness/roughness (models.md §5). */
  struct Surface { vec3 albedo, normal; float metalness, roughness, exponent, highlight, fresnelExponent, nonMetalSpecular; };
  Surface matte(vec3 albedo, vec3 normal) { return Surface(albedo, normal, 0.0, -1.0, 5.0, uMatteHighlight, 5.0, 0.0); }

  vec3 fresnel(vec3 f0, float cosine, float exponent) { return f0 + (1.0 - f0) * pow(1.0 - cosine, exponent); }

  /** light reflected off the surface towards the eye, per unit of light colour x N.L (the client's two BRDFs) */
  vec3 highlight(Surface s, vec3 toEye, vec3 toLight, float ndl) {
    vec3 h = normalize(toEye + toLight);
    float ndh = max(dot(s.normal, h), 0.0), ldh = clamp(dot(toLight, h), 0.0, 1.0);
    if (s.roughness < 0.0) return s.albedo * s.highlight * fresnel(vec3(0.65), ldh, 5.0) * (s.exponent + 2.0) / 8.0 * pow(ndh, s.exponent);
    float a = s.roughness * s.roughness, a2 = a * a;
    float t = ndh * ndh * (a2 - 1.0) + 1.0;
    float spread = a2 / (3.14159 * (t * t + 0.0001));
    float k = 1.0 / sqrt(0.785398 * pow(8192.0, 1.0 - s.roughness) + 1.570796), ndv = max(dot(s.normal, toEye), 0.0);
    float shadowing = 1.0 / ((ndl * (1.0 - k) + k) * (ndv * (1.0 - k) + k) + 0.0001);
    return fresnel(mix(vec3(s.nonMetalSpecular), s.albedo, s.metalness), ldh, s.fresnelExponent) * spread * shadowing;
  }

  /** lamps and fires that reach a tile (east, north, floor in the map files) */
  vec3 lampLight(Surface s, vec3 diffuse, vec3 toEye, vec3 worldPos, ivec3 tile) {
    vec3 sum = vec3(0.0);
    uvec4 ids = lightsAt(tile);
    for (int k = 0; k < LIGHTS_PER_TILE; k++) {
      if (ids[k] == NO_LIGHT) break;
      PointLight l = pointLight(ids[k]);
      if (l.radius == 0.0) break;
      vec3 d = l.position - worldPos;
      float far = dot(d, d) / (l.radius * l.radius);
      if (far >= 1.0) continue;
      vec3 toLight = normalize(d);
      float ndl = dot(s.normal, toLight), around = max((clamp(ndl, -l.wrap, 1.0) + l.wrap) / (1.0 + l.wrap), 0.0), lit = max(ndl, 0.0);
      sum += l.colour * pow(1.0 - far, l.falloff) * (diffuse * around + highlight(s, toEye, toLight, lit) * lit);
    }
    return sum;
  }

  /** how much of what is around it a surface mirrors */
  vec3 mirrorShare(Surface s, vec3 toEye) {
    vec3 f0 = mix(vec3(s.nonMetalSpecular), s.albedo, s.metalness);
    return f0 + (max(vec3(1.0 - s.roughness), f0) - f0) * pow(1.0 - max(dot(s.normal, toEye), 0.0), 5.0);
  }
  /** the surroundings in a surface with a roughness, blurred by it */
  vec3 surroundings(Surface s, vec3 worldPos) {
    vec3 toEye = normalize(cameraPosition - worldPos);
    return mirrorShare(s, toEye) * textureLod(uReflection, reflect(-toEye, s.normal), s.roughness * uReflectionParams.x).rgb * uReflectionParams.y;
  }

  /** linear colour of a lit surface; ambient = the part that corners darken (ambientOcclusion.ts) */
  vec3 shade(Surface s, vec3 worldPos, ivec3 lampTile, out vec3 ambient) {
    if (uMapLight > 0.5) { // the client multiplies encoded colours here; this comes to the same after encoding
      ambient = vec3(0.0);
      return s.albedo * pow(MAP_AMBIENT + MAP_SUN * max(dot(s.normal, TO_MAP_SUN), 0.0), vec3(2.2));
    }
    vec3 toEye = normalize(cameraPosition - worldPos);
    vec3 diffuse = s.albedo;
    if (s.roughness >= 0.0) {
      diffuse *= (1.0 - clamp(mirrorShare(s, toEye), 0.0, 1.0)) * (1.0 - s.metalness);
    }
    float ndl = max(dot(s.normal, uSunDir), 0.0), sunlit = ndl > 0.0 ? shadowAtten(worldPos, s.normal, ndl) : 0.0;
    ambient = uAmbient * max(sh(s.normal), vec3(0.0)) * diffuse;
    ambient += uSunColour * waterLight(worldPos, s.normal, sunlit) * s.albedo; // corners darken it too, and metal gets all of it
    vec3 sun = uSunColour * ndl * sunlit;
    return ambient + sun * (diffuse + highlight(s, toEye, uSunDir, ndl)) + lampLight(s, diffuse, toEye, worldPos, lampTile);
  }

  /** fog and in/out scattering of the air between the eye and the surface */
  vec3 fogged(vec3 c, inout vec3 ambient, vec3 worldPos) {
    vec3 toP = worldPos - cameraPosition;
    float d = length(toP);
    vec3 dir = toP / max(d, 1e-4);
    float m = -max(0.0, d - uScatter.y) * uScatter.x * uScatterAmount;
    vec3 tint = mix(uScatterTint, vec3(1.0), pow(max(0.0, dot(dir, uSunDir)), 2.0));
    vec3 outS = exp(m * uOutScatter), inS = uInScatter * (vec3(1.0) - exp(m * tint));
    float fog = (1.0 - clamp((uFogParams.y - d) * uFogParams.x, 0.0, 1.0)) * uFogAmount;
    ambient *= outS * (1.0 - fog) * uExposure;
    return (c * outS * (1.0 - fog) + mix(inS, uFogColour, fog)) * uExposure;
  }`;
