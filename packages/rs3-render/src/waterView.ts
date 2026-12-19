import * as THREE from "three";
import type { GpuMaterials } from "./gpuMaterials.ts";
import { worldPicture } from "./fullscreen.ts";
import type { EnvUniforms } from "./lighting.ts";
import type { WaterType } from "./mapWater.ts";
import type { WaterBuffers } from "./waterMesh.ts";
import { WaterLight } from "./waterLight.ts";
import { createWaterMaterial, waterGeometry, type WaterScene } from "./waterMaterial.ts";

/** Pixels of the mirrored picture, which is half as wide and high as the screen: the waves bend it by up to 32 of the screen (waterMaterial.ts). */
const MOST_BENT = 17;
/** Tiles to a side of the parts of a water mesh that `look` sees or not as one. */
const CELL = 8;
/** The mirrored picture is taken again at most this often while the camera moves (the waves hide it), and this often while it stands still: for what walks. */
const REFLECT_MOVING_MS = 32, REFLECT_STILL_MS = 250;

/** Part of a water mesh: what it takes up, and the first corner of each of its triangles (x, y, z). */
interface WaterCell { box: THREE.Box3; corners: Float32Array }
/** The cells of a water mesh, found once. */
function cellsOf(places: ArrayLike<number>): WaterCell[] {
  const found = new Map<number, { box: THREE.Box3; corners: number[] }>(), v = new THREE.Vector3();
  for (let i = 0; i < places.length; i += 9) {
    const key = Math.floor(places[i] / CELL) * 65536 + Math.floor(-places[i + 2] / CELL);
    let cell = found.get(key);
    if (!cell) found.set(key, (cell = { box: new THREE.Box3(), corners: [] }));
    for (let k = i; k < i + 9; k += 3) cell.box.expandByPoint(v.set(places[k], places[k + 1], places[k + 2]));
    cell.corners.push(places[i], places[i + 1], places[i + 2]);
  }
  return [...found.values()].map(({ box, corners }) => ({ box, corners: Float32Array.from(corners) }));
}

/**
 * All water on the screen (docs/formats/terrain.md §5.1): it is drawn over a picture of everything solid, which it bends
 * and darkens, and mirrors the world from a second, smaller picture taken from below the surface.
 */
export class WaterView {
  readonly scene: WaterScene = {
    uBed: { value: null }, uBedAmbient: { value: null }, uBedDepth: { value: null }, uUnproject: { value: new THREE.Matrix4() }, uMirror: { value: null }, uFlat: { value: 0 },
  };
  private meshes = new Map<THREE.Mesh, { sight: Sight; cells: WaterCell[] }>();
  private materials = new Map<string, THREE.ShaderMaterial>();
  private throwing = new Map<string, THREE.ShaderMaterial>();
  readonly light: WaterLight;
  private inSight: { height: number; seen: THREE.Box2 } | undefined;
  private readonly mirror = worldPicture(1, 1, { type: THREE.HalfFloatType });
  private readonly below = new THREE.PerspectiveCamera();
  /** what the mirrored picture was last taken from; `at` 0: to be taken again */
  private lastReflect = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), projection: new THREE.Matrix4(), height: 0, seen: new THREE.Box2(), at: 0, width: 0, heightPx: 0 };
  private readonly shared: GpuMaterials;
  private readonly env: EnvUniforms;

  constructor(materials: GpuMaterials, env: EnvUniforms) {
    this.shared = materials;
    this.env = env;
    this.light = new WaterLight(env);
    this.scene.uMirror.value = this.mirror.texture;
    this.mirror.scissorTest = true;
  }

  /** `throws`: the one for its light */
  material(type: WaterType, throws = false) {
    const key = JSON.stringify(type), known = throws ? this.throwing : this.materials;
    let material = known.get(key);
    if (!material) known.set(key, (material = createWaterMaterial(this.shared, this.env, this.scene, type, throws)));
    return material;
  }

  add(water: WaterBuffers, type: WaterType) {
    const mesh = new THREE.Mesh(waterGeometry(water), this.material(type)), sight = new Sight();
    mesh.renderOrder = 1;
    mesh.onBeforeRender = (renderer) => sight.begin(renderer.getContext() as WebGL2RenderingContext);
    mesh.onAfterRender = () => sight.end();
    this.meshes.set(mesh, { sight, cells: cellsOf(water.positions) });
    this.light.add(mesh, type.light, this.material(type, true));
    mesh.geometry.addEventListener("dispose", () => { this.meshes.delete(mesh); this.light.remove(mesh); sight.dispose(); });
    return mesh;
  }

  resize(width: number, height: number) { this.mirror.setSize(Math.ceil(width / 2), Math.ceil(height / 2)); this.lastReflect.at = 0; }

  set visible(shown: boolean) { for (const material of this.materials.values()) material.visible = shown; }

  /** Looks for the water in view: the height of what is nearest to `focus`, which the client mirrors and lets throw light, and the part of the screen (-1 to 1) that has any. */
  look(camera: THREE.Camera, focus: THREE.Vector3) {
    const toScreen = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), m = toScreen.elements, frustum = new THREE.Frustum().setFromProjectionMatrix(toScreen);
    const seen = new THREE.Box2(), part = new THREE.Box2(), screen = new THREE.Box2(new THREE.Vector2(-1, -1), new THREE.Vector2(1, 1)), at = new THREE.Vector2();
    let height = 0, nearest = Infinity;
    for (const [mesh, { sight, cells }] of this.meshes) {
      if (!mesh.visible || !mesh.parent?.visible || !frustum.intersectsObject(mesh)) { sight.hidden = false; continue; }
      sight.look();
      if (sight.hidden) continue;
      const up = mesh.matrixWorld.elements[13];
      for (const { box, corners } of cells) {
        part.makeEmpty();
        let before = 0;
        for (let k = 0; k < 8; k++) {
          const x = k & 1 ? box.max.x : box.min.x, y = (k & 2 ? box.max.y : box.min.y) + up, z = k & 4 ? box.max.z : box.min.z, w = m[3] * x + m[7] * y + m[11] * z + m[15];
          if (w <= 0) continue;
          before++;
          part.expandByPoint(at.set(m[0] * x + m[4] * y + m[8] * z + m[12], m[1] * x + m[5] * y + m[9] * z + m[13]).divideScalar(w));
        }
        if (!before) continue;
        if (before < 8) part.copy(screen); // it goes on behind the camera
        if (!part.intersectsBox(screen)) continue;
        seen.union(part);
        for (let i = 0; i < corners.length; i += 3) {
          const d = (corners[i] - focus.x) ** 2 + (corners[i + 2] - focus.z) ** 2;
          if (d < nearest) { nearest = d; height = corners[i + 1] + up; }
        }
      }
    }
    this.inSight = nearest < Infinity ? { height, seen: seen.intersect(screen) } : undefined;
  }

  throwLight(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, dtMs: number) { this.light.render(renderer, camera, this.inSight?.height, dtMs); }

  /**
   * Takes the mirrored picture of the world around the water that `look` found, as the client does for one height at a
   * time: only the part of it that is needed. `draw` clears and draws sky and scene. The picture from before is kept
   * for a while: while the camera stands still, and every other frame or so while it moves.
   */
  reflect(renderer: THREE.WebGLRenderer, camera: THREE.PerspectiveCamera, draw: (camera: THREE.Camera) => void) {
    if (!this.inSight) return;
    const { height, seen } = this.inSight, last = this.lastReflect, now = performance.now();
    const still = last.at !== 0 && last.width === this.mirror.width && last.heightPx === this.mirror.height && last.pos.distanceToSquared(camera.position) < 1e-4
      && Math.abs(last.quat.dot(camera.quaternion)) > 0.999999 && Math.abs(height - last.height) < 0.01 && last.projection.equals(camera.projectionMatrix) && last.seen.equals(seen);
    if (now - last.at < (still ? REFLECT_STILL_MS : REFLECT_MOVING_MS)) return;
    last.pos.copy(camera.position); last.quat.copy(camera.quaternion); last.projection.copy(camera.projectionMatrix); last.seen.copy(seen);
    last.height = height; last.at = now; last.width = this.mirror.width; last.heightPx = this.mirror.height;
    const { below } = this, flipped = (v: THREE.Vector3) => v.set(v.x, -v.y, v.z), axis = (i: number) => new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, i);
    // the camera upside down under the surface; turned left to right so that faces keep their front
    const x = flipped(axis(0)).negate(), y = flipped(axis(1)), z = flipped(axis(2)), p = flipped(axis(3));
    p.y += 2 * height;
    below.matrixAutoUpdate = below.matrixWorldAutoUpdate = false;
    below.matrixWorld.makeBasis(x, y, z).setPosition(p);
    below.matrixWorldInverse.copy(below.matrixWorld).invert();
    // only the part of it that is read, which is as far around the water as the waves bend it, turned left to right as well
    const { width, height: rows } = this.mirror, [left, right] = [-seen.max.x, -seen.min.x].map((x, i) => Math.round((x / 2 + 0.5) * width) + (i ? MOST_BENT : -MOST_BENT));
    const [bottom, top] = [seen.min.y, seen.max.y].map((y, i) => Math.round((y / 2 + 0.5) * rows) + (i ? MOST_BENT : -MOST_BENT));
    const x0 = Math.max(0, left), x1 = Math.min(width, right), y0 = Math.max(0, bottom), y1 = Math.min(rows, top);
    this.mirror.viewport.set(x0, y0, x1 - x0, y1 - y0);
    this.mirror.scissor.copy(this.mirror.viewport);
    below.projectionMatrix.makeScale(width / (x1 - x0), rows / (y1 - y0), 1)
      .setPosition((width - x0 - x1) / (x1 - x0), (rows - y0 - y1) / (y1 - y0), 0).multiply(camera.projectionMatrix);
    // the near plane lies in the surface, so that nothing under water is drawn (Lengyel's oblique near plane)
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -height).applyMatrix4(below.matrixWorldInverse), m = below.projectionMatrix.elements;
    const clip = new THREE.Vector4(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant);
    const far = new THREE.Vector4((Math.sign(clip.x) + m[8]) / m[0], (Math.sign(clip.y) + m[9]) / m[5], -1, (1 + m[10]) / m[14]);
    clip.multiplyScalar(2 / clip.dot(far));
    m[2] = clip.x; m[6] = clip.y; m[10] = clip.z + 1; m[14] = clip.w;
    below.projectionMatrixInverse.copy(below.projectionMatrix).invert();

    const before = renderer.getRenderTarget();
    this.visible = false;
    renderer.setRenderTarget(this.mirror);
    draw(below);
    this.visible = true;
    renderer.setRenderTarget(before);
  }

  /** `picture`: where everything solid has been drawn. The water reads it while it draws into the same one, of which it is the resolved copy. Null once it is drawn. */
  over(picture: THREE.WebGLRenderTarget | null, camera: THREE.Camera) {
    const { uBed, uBedAmbient, uBedDepth, uUnproject } = this.scene;
    uBed.value = picture && picture.textures[0]; uBedAmbient.value = picture && picture.textures[1];
    uBedDepth.value = picture && picture.depthTexture;
    uUnproject.value.multiplyMatrices(camera.matrixWorld, camera.projectionMatrixInverse);
  }

  dispose() { this.mirror.dispose(); this.light.dispose(); for (const material of [...this.materials.values(), ...this.throwing.values()]) material.dispose(); }
}

/** Asks the card, each time some water is drawn, whether any of it was seen; the answer comes some frames later. */
class Sight {
  /** all of it was behind something when it was drawn last, as far as known */
  hidden = false;
  private gl: WebGL2RenderingContext | null = null;
  private query: WebGLQuery | null = null;
  private asked = false;
  private asking = false;

  begin(gl: WebGL2RenderingContext) {
    if (this.asked) return;
    this.gl = gl;
    this.query ??= gl.createQuery();
    gl.beginQuery(gl.ANY_SAMPLES_PASSED_CONSERVATIVE, this.query!);
    this.asked = this.asking = true;
  }
  end() {
    if (this.asking) this.gl!.endQuery(this.gl!.ANY_SAMPLES_PASSED_CONSERVATIVE);
    this.asking = false;
  }
  look() {
    if (!this.asked || !this.gl!.getQueryParameter(this.query!, this.gl!.QUERY_RESULT_AVAILABLE)) return;
    this.hidden = !this.gl!.getQueryParameter(this.query!, this.gl!.QUERY_RESULT);
    this.asked = false;
  }
  dispose() { this.gl?.deleteQuery(this.query); }
}
