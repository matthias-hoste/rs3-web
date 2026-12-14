import * as THREE from "three";
import type { EnvUniforms } from "../lighting.ts";
import { SunShadow } from "../sunShadow.ts";

const FAR_MS = 3000, AHEAD = 40;
const casterOf = (mesh: THREE.Mesh): THREE.Material | null => (mesh.material as THREE.Material).userData.caster ?? null;

/** The shadows of the sun (lighting.md section 4.7): sharp ones near the player, others far around. */
export class Shadows {
  private readonly near: SunShadow;
  /** drawn again only now and then, for it takes the whole world */
  private readonly far: SunShadow;
  private farOf = { focus: new THREE.Vector3(Infinity), sun: new THREE.Vector3(), at: 0 };
  private readonly focus = new THREE.Vector3();
  constructor(env: EnvUniforms) {
    this.near = new SunShadow(env, "uShadowMap", "uShadowMatrix", 72, 160, 4096);
    this.far = new SunShadow(env, "uFarShadowMap", "uFarShadowMatrix", 288, 500, 4096);
  }

  /** Texels across the near and far maps from now on; the far one is drawn again at once, at its new size. */
  resize(near: number, far: number) {
    this.near.resize(near);
    this.far.resize(far);
    this.farOf.at = 0;
  }

  /** Around where the view meets the ground, at most 40 tiles ahead of the camera. */
  draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, root: THREE.Object3D, camera: THREE.Camera, ground: number, sun: THREE.Vector3) {
    const e = camera.matrixWorld.elements, down = e[9];
    const ahead = down > 0.05 ? Math.min(AHEAD, Math.max(0, (e[13] - ground) / down)) : 30;
    this.focus.set(e[12] - e[8] * ahead, ground, e[14] - e[10] * ahead);
    this.near.place(this.focus, sun);
    this.near.render(renderer, scene, root, casterOf);
    const { farOf } = this, now = performance.now(), age = now - farOf.at;
    if (age < FAR_MS && (age < FAR_MS / 10 || (farOf.focus.distanceTo(this.focus) < 24 && farOf.sun.distanceTo(sun) < 0.01))) return;
    this.far.place(this.focus, sun);
    this.far.render(renderer, scene, root, casterOf);
    this.farOf = { focus: this.focus.clone(), sun: sun.clone(), at: now };
  }

  dispose() { this.near.dispose(); this.far.dispose(); }
}
