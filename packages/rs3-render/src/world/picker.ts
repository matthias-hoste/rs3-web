import * as THREE from "three";
import { pixelPickProjection, PickKind } from "../pickMaterial.ts";

export type PixelPick = { kind: "loc"; slot: number; id: number } | { kind: "terrain" } | null;

/** Finds what is drawn at one pixel, by drawing only that pixel with materials that tell what they belong to. */
export class Picker {
  private readonly target = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
  private readonly pixel = new Uint8Array(4);
  /** for `pickAsync`, whose answer comes later: its own picture and pixel, so `pick` cannot draw over it meanwhile */
  private readonly asyncTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
  private readonly asyncPixel = new Uint8Array(4);
  private busy = false;

  /** `slot` and `id` are what the loc materials were made with (createLocPickMaterial). To be called in between other drawing (`aside`). */
  pick(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, x: number, y: number, width: number, height: number): PixelPick {
    this.draw(renderer, scene, camera, x, y, width, height, this.target);
    renderer.readRenderTargetPixels(this.target, 0, 0, 1, 1, this.pixel);
    return decode(this.pixel);
  }

  /**
   * As `pick`, without waiting for the GPU: the pixel is drawn and its read asked for now, the answer comes when the GPU
   * is done. Null at once while an earlier one is still on its way.
   */
  pickAsync(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, x: number, y: number, width: number, height: number): Promise<PixelPick> | null {
    if (this.busy) return null;
    this.busy = true;
    try {
      this.draw(renderer, scene, camera, x, y, width, height, this.asyncTarget);
      return renderer.readRenderTargetPixelsAsync(this.asyncTarget, 0, 0, 1, 1, this.asyncPixel).then(() => decode(this.asyncPixel)).finally(() => { this.busy = false; });
    } catch (e) { this.busy = false; throw e; }
  }

  private draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, x: number, y: number, width: number, height: number, target: THREE.WebGLRenderTarget) {
    const swapped: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [], hidden: THREE.Object3D[] = [];
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh, material = mesh.userData.pickMaterial as THREE.Material | undefined;
      if (!mesh.isMesh || !mesh.visible) return;
      // what has nothing to pick (grass and the like) is seen through anyway, and far squares are too far to be pointed at
      if (material && !mesh.userData.picksNothing && !mesh.parent?.userData.far) { swapped.push([mesh, mesh.material]); mesh.material = material; } else { hidden.push(mesh); mesh.visible = false; }
    });
    const projection = camera.projectionMatrix.clone(), inverse = camera.projectionMatrixInverse.clone();
    camera.projectionMatrix.copy(pixelPickProjection(projection, x, y, width, height));
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    try {
      renderer.setRenderTarget(target);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(scene, camera);
    } finally {
      camera.projectionMatrix.copy(projection); camera.projectionMatrixInverse.copy(inverse);
      for (const [mesh, material] of swapped) mesh.material = material;
      for (const o of hidden) o.visible = true;
    }
  }

  dispose() { this.target.dispose(); this.asyncTarget.dispose(); }
}

function decode(pixel: Uint8Array): PixelPick {
  const [kind, slot, low, high] = pixel, id = low | (high << 8);
  return kind === PickKind.Loc && id > 0 ? { kind: "loc", slot, id } : kind === PickKind.Terrain ? { kind: "terrain" } : null;
}
