import * as THREE from "three";
import type { GpuMaterials } from "./gpuMaterials.ts";
import { materialGlsl } from "./materialGlsl.ts";
import type { Variant } from "./modelMaterial.ts";
import { actorGlsl } from "./poses.ts";
import type { EnvUniforms } from "./lighting.ts";
import { wholeGlsl } from "./wholeNumbers.ts";

/**
 * A sun shadow map (docs/formats/lighting.md §4.7): an orthographic depth map along the environment's sun direction,
 * `extent` tiles across and `depth` deep, snapped to whole texels so shadows do not shimmer while the camera moves;
 * sampled with 3x3 hardware PCF in lighting.ts `shadowAtten`. Casters: opaque and cutout (alpha-tested) world geometry;
 * blended geometry and water cast nothing.
 */

const casterVertex = /* glsl */ `
  ${wholeGlsl}
  in vec2 aMaterial;
  out vec2 vUv;
  out float vAlpha;
  flat out float vMaterial;
  ${actorGlsl}
  void main() {
    vec3 place = position, facing = normal;
    float opacity = 1.0;
    #ifdef CUTOUT
    opacity = color.a;
    #endif
    poseActor(place, facing, opacity);
    #ifdef CUTOUT
    vUv = uv; vAlpha = opacity; vMaterial = whole(aMaterial.x);
    #endif
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(place, 1.0);
  }`;
const casterFragment = /* glsl */ `
  precision highp float;
  layout(location = 0) out highp vec4 pc_fragColor;
  ${materialGlsl}
  in vec2 vUv;
  in float vAlpha;
  flat in float vMaterial;
  void main() {
    #ifdef CUTOUT
    if (vMaterial <= NO_MATERIAL && vAlpha * surfaceTexel(vMaterial, vUv).a < alphaCutoff(vMaterial)) discard;
    #endif
    pc_fragColor = vec4(1.0);
  }`;

/** What the world, or actors, are drawn with into the shadow maps. A roof that is open for the player still casts its shadow, as in the client. */
export function createCasterMaterial(shared: GpuMaterials, cutout: boolean, variant?: Variant) {
  return new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    vertexColors: cutout,
    side: THREE.DoubleSide,
    colorWrite: false,
    polygonOffset: true, polygonOffsetFactor: 1.5, polygonOffsetUnits: 4,
    defines: { ...variant?.defines, ...(cutout && { CUTOUT: 1 }) },
    uniforms: { ...shared.uniforms, ...variant?.uniforms },
    vertexShader: casterVertex,
    fragmentShader: casterFragment,
  });
}

export class SunShadow {
  readonly target: THREE.WebGLRenderTarget;
  readonly camera: THREE.OrthographicCamera;
  private v = new THREE.Vector3();
  private right = new THREE.Vector3();
  private up = new THREE.Vector3();
  private dummy = new THREE.Vector3();

  private readonly extent: number;
  private texels: number;
  private readonly depth: number;
  private readonly matrix: THREE.Matrix4;
  private readonly shown: { value: THREE.Texture | null };

  /** `map` and `matrix` are where the shaders find it */
  constructor(env: EnvUniforms, map: "uShadowMap" | "uFarShadowMap", matrix: "uShadowMatrix" | "uFarShadowMatrix", extent: number, depth: number, texels: number) {
    this.extent = extent;
    this.texels = texels;
    this.depth = depth;
    this.matrix = env[matrix].value;
    this.camera = new THREE.OrthographicCamera(-extent / 2, extent / 2, extent / 2, -extent / 2, 0.1, depth);
    const texture = new THREE.DepthTexture(texels, texels);
    texture.type = THREE.UnsignedIntType;
    texture.compareFunction = THREE.LessEqualCompare;
    texture.minFilter = texture.magFilter = THREE.LinearFilter; // hardware 2x2 PCF per tap
    this.target = new THREE.WebGLRenderTarget(texels, texels, { depthTexture: texture, depthBuffer: true, format: THREE.RedFormat, type: THREE.UnsignedByteType });
    this.shown = env[map];
  }

  /** Position the light camera: looking along -towardsSun at `focus` (world space), snapped to whole texels. */
  place(focus: THREE.Vector3, towardsSun: THREE.Vector3) {
    const cam = this.camera, dir = this.v.copy(towardsSun).normalize();
    cam.up.set(0, Math.abs(dir.y) > 0.99 ? 0 : 1, Math.abs(dir.y) > 0.99 ? 1 : 0);
    cam.position.copy(focus).addScaledVector(dir, this.depth / 2);
    cam.lookAt(focus);
    cam.updateMatrixWorld(true);
    const texel = this.extent / this.texels;
    const lf = this.dummy.copy(focus).applyMatrix4(cam.matrixWorldInverse);
    const sx = Math.floor(lf.x / texel) * texel - lf.x, sy = Math.floor(lf.y / texel) * texel - lf.y;
    this.right.setFromMatrixColumn(cam.matrixWorld, 0); this.up.setFromMatrixColumn(cam.matrixWorld, 1);
    cam.position.addScaledVector(this.right, -sx).addScaledVector(this.up, -sy);
    cam.updateMatrixWorld(true);
    this.matrix.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
  }

  /**
   * Render the casters: `casterOf` maps each visible mesh to its caster material (or null: hidden for this pass).
   * Materials and visibility are restored afterwards.
   */
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, root: THREE.Object3D, casterOf: (mesh: THREE.Mesh) => THREE.Material | null) {
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [], hidden: THREE.Object3D[] = [];
    root.traverseVisible((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      const m = casterOf(mesh);
      if (m) { swapped.push([mesh, mesh.material]); mesh.material = m; } else hidden.push(mesh);
    });
    for (const o of hidden) o.visible = false;
    const bg = scene.background, prev = renderer.getRenderTarget(), autoClear = renderer.autoClear;
    scene.background = null;
    try {
      renderer.autoClear = true;
      renderer.setRenderTarget(this.target);
      renderer.render(scene, this.camera);
      this.shown.value = this.target.depthTexture; // not before: until now it is no depth texture for WebGL, which refuses to draw with it
    } finally {
      renderer.setRenderTarget(prev);
      renderer.autoClear = autoClear;
      scene.background = bg;
      for (const [mesh, mat] of swapped) mesh.material = mat;
      for (const o of hidden) o.visible = true;
    }
  }

  /** Texels across the map from now on, for a computer that cannot draw the large one every frame. */
  resize(texels: number) {
    if (texels === this.texels) return;
    this.texels = texels;
    this.target.setSize(texels, texels);
  }

  dispose() {
    this.target.depthTexture?.dispose(); this.target.dispose();
  }
}
