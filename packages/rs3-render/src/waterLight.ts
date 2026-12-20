import * as THREE from "three";
import { TILE_UNITS } from "../../rs3-formats/src/units.ts";
import { picture } from "./fullscreen.ts";
import type { EnvUniforms } from "./lighting.ts";
import type { ThrownLight } from "./mapWater.ts";

/** Texels of the map each way, and bits of light that are thrown onto it. */
const TEXELS = 512;
/** Where the map is taken from, in tiles: so far over the water and so far before the eye. */
const OVER = 10000 / TILE_UNITS, BEFORE_EYE = 7500 / TILE_UNITS;
/** Water so much higher or lower than where the bed begins is not on the map. */
export const SAME_HEIGHT = 256 / TILE_UNITS;
/**
 * How long light takes to come and go. The map glides to water of another height when both are on it, else it is
 * only taken while there is no light: so nothing jumps. The client just changes over.
 */
const CHANGE_MS = 400;

/** Water of one height in a mesh, and the ground it covers (x and z of the world). */
interface Pool { light: ThrownLight; height: number; over: THREE.Box2 }

function poolsOf(mesh: THREE.Mesh, light: ThrownLight): Pool[] {
  const pools = new Map<number, Pool>(), places = mesh.geometry.getAttribute("position").array, at = new THREE.Vector2();
  for (let i = 0; i < places.length; i += 3) {
    let pool = pools.get(places[i + 1]);
    if (!pool) pools.set(places[i + 1], (pool = { light, height: places[i + 1], over: new THREE.Box2() }));
    pool.over.expandByPoint(at.set(places[i], places[i + 2]));
  }
  return [...pools.values()];
}

/** Whether the map for the higher one has the light of both. */
function onOneMap(a: Pool, b: Pool) {
  const [low, high] = a.height < b.height ? [a, b] : [b, a];
  return high.height - high.light.fade[2] / TILE_UNITS - low.height < SAME_HEIGHT;
}

/**
 * The light that moving water throws on what is under and over it (docs/formats/terrain.md §5.2): a map of it from
 * above, which lighting.ts `waterLight` reads. Every pixel of the water seen from there adds its bit of light where
 * the waves bend it to. The client does so with 4096 pixels each way on a map of 2048; here both are 512, and
 * a bit covers the four texels around it. As there is one pixel of water to a texel at any size, each texel gets as much
 * light on average. With both 1024, beside the client's way with the same waves the mean was 1% less, and the
 * correlation 0.95 [MEASURED at Lumbridge's bridge].
 */
export class WaterLight {
  /** draws where each pixel of the water sends its light, with materials of `createWaterMaterial` */
  private readonly water = new THREE.Scene();
  private readonly twins = new Map<THREE.Mesh, { twin: THREE.Mesh; pools: Pool[] }>();
  private readonly rays = picture(TEXELS, TEXELS);
  private readonly map = picture(TEXELS, TEXELS, { format: THREE.RedFormat });
  private readonly above = new THREE.PerspectiveCamera();
  private readonly bits = new THREE.Points(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3, depthTest: false, depthWrite: false,
    transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    uniforms: { uRays: { value: this.rays.texture } },
    vertexShader: /* glsl */ `
      uniform highp sampler2D uRays;
      flat out vec2 vPlace;
      flat out float vLight;
      void main() {
        ivec2 from = ivec2(gl_VertexID % ${TEXELS}, gl_VertexID / ${TEXELS});
        vec3 ray = texelFetch(uRays, from, 0).xyz;
        vec2 to = (vec2(from) + 0.5) / ${TEXELS}.0 * 2.0 - 1.0 + ray.xy;
        vPlace = (to * 0.5 + 0.5) * ${TEXELS}.0;
        vLight = ray.z;
        gl_PointSize = 2.0;
        gl_Position = ray.z > 0.0 ? vec4(to, 0.0, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      layout(location = 0) out highp vec4 light;
      flat in vec2 vPlace;
      flat in float vLight;
      void main() {
        vec2 share = max(1.0 - abs(gl_FragCoord.xy - vPlace), 0.0);
        light = vec4(vLight * share.x * share.y);
      }`,
  }));
  private shown: Pool | undefined;
  private strength = 0;
  private readonly env: EnvUniforms;

  constructor(env: EnvUniforms) {
    this.env = env;
    env.uWaterLight.value = this.map.texture;
    this.above.matrixAutoUpdate = this.above.matrixWorldAutoUpdate = false;
    this.bits.geometry.setDrawRange(0, TEXELS ** 2);
    this.bits.frustumCulled = false;
  }

  get material() { return this.bits.material; }

  /** `material`: the one of `createWaterMaterial` for this */
  add(mesh: THREE.Mesh, light: ThrownLight, material: THREE.Material) {
    const twin = new THREE.Mesh(mesh.geometry, material);
    twin.matrixWorldAutoUpdate = false;
    twin.matrixWorld = mesh.matrixWorld;
    this.water.add(twin);
    this.twins.set(mesh, { twin, pools: poolsOf(mesh, light) });
  }
  remove(mesh: THREE.Mesh) {
    this.twins.get(mesh)?.twin.removeFromParent();
    this.twins.delete(mesh);
  }

  /** Makes the map for what `camera` is about to see. `height`: of the water that the world is mirrored in; without any in view it stays what it was. */
  render(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, height: number | undefined, dtMs: number) {
    const { above, env, twins } = this, middle = new THREE.Vector3(0, 0, -BEFORE_EYE).applyMatrix4(camera.matrixWorld), m = camera.projectionMatrix.elements;
    const seen = new THREE.Box2().setFromCenterAndSize(new THREE.Vector2(middle.x, middle.z), new THREE.Vector2(OVER / m[5], OVER / m[0]).multiplyScalar(2)), pools: Pool[] = [];
    for (const [mesh, { twin, pools: own }] of twins) if ((twin.visible = mesh.visible && !!mesh.parent?.visible)) pools.push(...own);
    const wanted = pools.find((pool) => pool.height === height) ?? this.shown, starts = !this.strength, share = dtMs / CHANGE_MS, place = env.uWaterLightPlace.value;
    if (starts || (wanted && this.shown && onOneMap(wanted, this.shown))) this.shown = wanted;
    const { shown } = this;
    if (!shown || !pools.some((pool) => onOneMap(pool, shown) && pool.over.intersectsBox(seen))) { this.strength = place.w = 0; return; }
    this.strength = THREE.MathUtils.clamp(this.strength + (wanted === shown ? share : -share), 0, 1);
    const { fade, above: [from, to] } = shown.light, under = fade[2] / TILE_UNITS;
    place.lerp(new THREE.Vector4(shown.height - under, from / TILE_UNITS, to / TILE_UNITS), starts ? 1 : Math.min(1, share)).setW(this.strength);
    if (!this.strength) return;
    // the client looks down with east at the top of the map, through the lens of the eye
    above.matrixWorld.makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0)).setPosition(middle.x, place.x + under + OVER, middle.z);
    above.matrixWorldInverse.copy(above.matrixWorld).invert();
    above.projectionMatrix.copy(camera.projectionMatrix);
    above.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    env.uWaterLightView.value.multiplyMatrices(above.projectionMatrix, above.matrixWorldInverse);
    renderer.setClearColor(0x000000, 0);
    for (const [target, scene] of [[this.rays, this.water], [this.map, this.bits]] as const) {
      renderer.setRenderTarget(target);
      renderer.clear();
      renderer.render(scene, above);
    }
  }

  dispose() { this.rays.dispose(); this.map.dispose(); this.bits.geometry.dispose(); this.bits.material.dispose(); }
}
