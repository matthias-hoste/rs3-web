import { TILE_UNITS } from "../../../rs3-formats/src/units.ts";
import * as THREE from "three";
import type { GpuMaterials } from "../gpuMaterials.ts";
import { lightingGlsl, type EnvUniforms } from "../lighting.ts";
import { materialGlsl } from "../materialGlsl.ts";
import { startEmitter, type Emitter, type EmitterType, type Sprite, type Triangle } from "../particles.ts";

/** Farther from the middle of the view (in tiles), or this far out of sight, they stand still and are not drawn: a flame there is a few pixels. */
const REACH = 32, OUT_OF_SIGHT = 3;
/** A page that was hidden does not catch up. */
const LONGEST_STEP_MS = 100;
const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const;
/** What a sprite's `additive` is in the shader for billboards. */
const BILLBOARD = 2;
/** Anything fainter is not worth drawing. */
const FAINTEST = 0.01;

/** Draws all particles of the world as one mesh: those that cover what is behind them from far to near, then those that only add light. */
export class ParticleLayer {
  readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly camera: THREE.Camera;
  private running: Emitter[] = [];
  private billboards: Sprite[] = [];
  private readonly view = new THREE.Frustum();

  constructor(camera: THREE.Camera, materials: GpuMaterials, env: EnvUniforms) {
    this.camera = camera;
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), particleMaterial(materials, env));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3; // after everything else that is see-through
    this.resize(1024);
  }

  /** Corners of the triangles in world space (tiles, as three.js has them), nine numbers each. */
  start(types: EmitterType[], corners: ArrayLike<number>): Emitter[] {
    const started = types.map((type, i) => startEmitter(type, triangleAt(corners, i)));
    this.running.push(...started);
    return started;
  }
  move(emitters: Emitter[], corners: ArrayLike<number>) { emitters.forEach((e, i) => e.move(triangleAt(corners, i))); }
  /** A picture that faces the camera, for the next frame only. */
  show(look: Pick<Sprite, "red" | "green" | "blue" | "alpha" | "material" | "halfWidth" | "halfHeight" | "turn" | "nearer">, [x, y, z]: ArrayLike<number> & Iterable<number>) {
    this.billboards.push({ ...look, place: new THREE.Vector3(x, y, -z).multiplyScalar(TILE_UNITS), additive: false, u: 0, v: 0, width: 1, height: 1 });
  }

  update(passedMs: number, middle: { x: number; y: number }) {
    this.view.setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse));
    const seconds = Math.min(passedMs, LONGEST_STEP_MS) / 1000, near = new Set(this.running.filter(({ place }) => Math.hypot(place.x / TILE_UNITS - middle.x, place.z / TILE_UNITS - middle.y) < REACH && this.sees(place)));
    for (const emitter of near) emitter.update(seconds);
    this.running = this.running.filter((e) => !e.over && (near.has(e) || !e.released));
    this.draw([...[...near].flatMap((e) => e.sprites()), ...this.billboards.splice(0)].filter((s) => s.alpha > FAINTEST && s.halfWidth > 0));
  }

  private sees(place: THREE.Vector3) { return this.view.intersectsSphere(new THREE.Sphere(toWorld(place).divideScalar(TILE_UNITS), OUT_OF_SIGHT)); }

  private draw(sprites: Sprite[]) {
    const eye = new THREE.Vector3().setFromMatrixPosition(this.camera.matrixWorld), right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    const ahead = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 2).negate();
    const ordered = sprites.map((sprite) => { const at = toWorld(sprite.place).divideScalar(TILE_UNITS);
      if (sprite.nearer) at.addScaledVector(SCRATCH_TOWARDS.subVectors(eye, at).normalize(), sprite.nearer / TILE_UNITS);
      return { sprite, at, depth: SCRATCH_TOWARDS.subVectors(at, eye).dot(ahead) }; })
      .sort((a, b) => Number(a.sprite.additive) - Number(b.sprite.additive) || b.depth - a.depth);
    const { geometry } = this.mesh;
    if (ordered.length * 4 > geometry.getAttribute("position").count) this.resize(ordered.length * 2);
    const [position, uv, colour, look, fade] = (["position", "uv", "aColour", "aLook", "aFade"] as const).map((name) => geometry.getAttribute(name) as THREE.BufferAttribute);
    ordered.forEach(({ sprite: s, at }, i) => {
      let across = right, along = up;
      if (s.along && s.along.lengthSq() > 1e-8) {
        along = toWorldInto(SCRATCH_ALONG, s.along).normalize();
        across = SCRATCH_ACROSS.copy(along).cross(s.normal ? toWorldInto(SCRATCH_TOWARDS, s.normal) : SCRATCH_TOWARDS.subVectors(eye, at)).normalize();
      }
      const cos = Math.cos(s.turn), sin = Math.sin(s.turn);
      CORNERS.forEach(([cx, cy], corner) => {
        const v = i * 4 + corner, w = (cx * s.halfWidth) / TILE_UNITS, h = (cy * s.halfHeight) / TILE_UNITS, x = w * cos - h * sin, y = w * sin + h * cos;
        position.setXYZ(v, at.x + across.x * x + along.x * y, at.y + across.y * x + along.y * y, at.z + across.z * x + along.z * y);
        uv.setXY(v, s.u + (cx < 0 ? s.width : 0), s.v + (cy < 0 ? s.height : 0));
        colour.setXYZW(v, s.red, s.green, s.blue, s.alpha);
        look.setXYZ(v, s.material, s.nearer !== undefined ? BILLBOARD : Number(s.additive), s.fade ? s.width : 0);
        fade.setXYZW(v, s.u + s.width / 2, s.v + s.height / 2, s.fade?.from ?? 0, s.fade?.over ?? 0);
      });
    });
    for (const attribute of [position, uv, colour, look, fade]) { attribute.clearUpdateRanges(); attribute.addUpdateRange(0, ordered.length * 4 * attribute.itemSize); attribute.needsUpdate = true; }
    geometry.setDrawRange(0, ordered.length * 6);
    this.mesh.visible = ordered.length > 0;
  }

  private resize(sprites: number) {
    const geometry = new THREE.BufferGeometry(), index = new Uint32Array(sprites * 6);
    for (let i = 0; i < sprites; i++) index.set([0, 1, 2, 0, 2, 3].map((corner) => i * 4 + corner), i * 6);
    for (const [name, size] of [["position", 3], ["uv", 2], ["aColour", 4], ["aLook", 3], ["aFade", 4]] as const) geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(sprites * 4 * size), size).setUsage(THREE.DynamicDrawUsage));
    geometry.setIndex(new THREE.BufferAttribute(index, 1));
    this.mesh.geometry.dispose();
    this.mesh.geometry = geometry;
  }

  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}

/** Between the game's axes and those of three.js: north is the other way. */
const toWorld = ({ x, y, z }: THREE.Vector3) => new THREE.Vector3(x, y, -z);
const toWorldInto = (to: THREE.Vector3, { x, y, z }: THREE.Vector3) => to.set(x, y, -z);
/** used over and over while drawing, so that each sprite makes no new ones */
const SCRATCH_ALONG = new THREE.Vector3(), SCRATCH_ACROSS = new THREE.Vector3(), SCRATCH_TOWARDS = new THREE.Vector3();
const triangleAt = (corners: ArrayLike<number>, i: number): Triangle => [0, 3, 6].map((c) => new THREE.Vector3(corners[i * 9 + c], corners[i * 9 + c + 1], -corners[i * 9 + c + 2]).multiplyScalar(TILE_UNITS)) as Triangle;

function particleMaterial(shared: GpuMaterials, env: EnvUniforms) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    side: THREE.DoubleSide,
    transparent: true, depthWrite: false,
    // the shader multiplies by the opacity itself, so that one blending does for both kinds
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    uniforms: { ...shared.uniforms, ...env },
    vertexShader: /* glsl */ `
      in vec4 aColour, aFade;
      in vec3 aLook;
      out vec4 vColour;
      out vec3 vWorldPos;
      out vec2 vUv;
      flat out vec4 vFade; // middle, where it starts, over what distance
      flat out vec3 vLook; // material, whether it only adds light (2: a billboard), width of the part of a moving texture
      void main() {
        vColour = aColour; vFade = aFade; vLook = aLook; vUv = uv; vWorldPos = position;
        gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      precision highp float;
      layout(location = 0) out highp vec4 pc_fragColor;
      #define gl_FragColor pc_fragColor
      layout(location = 1) out highp vec4 outAmbient;
      layout(location = 2) out highp vec4 outNormal;
      ${materialGlsl}
      ${lightingGlsl}
      in vec4 vColour;
      in vec3 vWorldPos;
      in vec2 vUv;
      flat in vec4 vFade;
      flat in vec3 vLook;
      void main() {
        bool additive = vLook.y == 1.0, billboard = vLook.y == 2.0;
        vec4 c = vec4(vColour.rgb * vColour.rgb, vColour.a);
        vec2 dx = dFdx(vUv), dy = dFdy(vUv), at = vUv;
        if (vLook.z > 0.0) at.x += vLook.z * floor(vUv.y); // a moving texture goes on in the next column
        if (vLook.x < NO_MATERIAL) {
          Material m = readMaterial(vLook.x);
          if (m.diffuse.x >= 0.0) c *= sampleMap(m.diffuse, at, dx, dy);
          if (m.version < 0.5 && m.normal.x >= 0.0) {
            float glow = 1.0 + sampleMap(m.normal, at, dx, dy).r * m.glowScale;
            c.rgb *= billboard ? glow * glow : glow;
          }
        }
        if (billboard) c.a *= c.a; // the client squares all of its colour
        if (vFade.w > 0.0) { float near = 1.0 - clamp((distance(vUv, vFade.xy) - vFade.z) / vFade.w, 0.0, 1.0); c.a *= near * near; }
        if (c.a <= 0.01) discard;
        vec3 none = vec3(0.0), seen = fogged(c.rgb, none, vWorldPos);
        if (additive) seen -= fogged(vec3(0.0), none, vWorldPos);
        gl_FragColor = vec4(seen * c.a, additive ? 0.0 : c.a);
        outAmbient = vec4(0.0, 0.0, 0.0, gl_FragColor.a);
        outNormal = vec4(0.0);
        #include <colorspace_fragment>
      }`,
  });
}
