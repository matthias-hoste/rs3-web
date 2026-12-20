import * as THREE from "three";
import type { EnvUniforms } from "../lighting.ts";
import { SunShadow } from "../sunShadow.ts";

const FAR_MS = 3000, AHEAD = 40;
/** While the focus, the sun and the world stay as they were, the near map is drawn again only this often: for what walks. */
const NEAR_IDLE_MS = 60;
/** Flat ground clutter (grass, pebbles) casts nothing. */
const casterOf = (mesh: THREE.Mesh): THREE.Material | null => mesh.userData.offMap ? null : (mesh.material as THREE.Material).userData.caster ?? null;

/** The shadows of the sun (lighting.md section 4.7): sharp ones near the player, others far around. */
export class Shadows {
  private readonly near: SunShadow;
  /** drawn again only now and then, for it takes the whole world */
  private readonly far: SunShadow;
  private farOf = { focus: new THREE.Vector3(Infinity), sun: new THREE.Vector3(), at: 0, sceneVersion: -1 };
  private nearOf = { focus: new THREE.Vector3(Infinity), sun: new THREE.Vector3(), at: 0, sceneVersion: -1 };
  private readonly focus = new THREE.Vector3();
  constructor(env: EnvUniforms) {
    this.near = new SunShadow(env, "uShadowMap", "uShadowMatrix", 52, 160, 2048);
    this.far = new SunShadow(env, "uFarShadowMap", "uFarShadowMatrix", 288, 500, 2048);
  }

  /**
   * Around where the view meets the ground, at most 40 tiles ahead of the camera. The far map is drawn again only when
   * the world changed (`sceneVersion`), the focus moved far or the sun turned, and not more than every FAR_MS / 10. The
   * near map at once when any of those changed at all, else every NEAR_IDLE_MS (it is snapped to whole texels, so what
   * stands still casts the same).
   */
  draw(renderer: THREE.WebGLRenderer, scene: THREE.Scene, root: THREE.Object3D, camera: THREE.Camera, ground: number, sun: THREE.Vector3, sceneVersion = 0) {
    const e = camera.matrixWorld.elements, down = e[9];
    const ahead = down > 0.05 ? Math.min(AHEAD, Math.max(0, (e[13] - ground) / down)) : 30;
    this.focus.set(e[12] - e[8] * ahead, ground, e[14] - e[10] * ahead);
    const { nearOf, farOf } = this, now = performance.now();
    const moved = nearOf.at === 0 || nearOf.sceneVersion !== sceneVersion || nearOf.focus.distanceTo(this.focus) >= 0.5 || nearOf.sun.distanceTo(sun) >= 0.005;
    if (moved || now - nearOf.at >= NEAR_IDLE_MS) {
      this.near.place(this.focus, sun);
      this.near.render(renderer, scene, root, casterOf);
      nearOf.focus.copy(this.focus); nearOf.sun.copy(sun); nearOf.at = now; nearOf.sceneVersion = sceneVersion;
    }
    const age = now - farOf.at;
    if (farOf.at !== 0 && age < FAR_MS / 10) return;
    if (farOf.sceneVersion === sceneVersion && farOf.focus.distanceTo(this.focus) < 24 && farOf.sun.distanceTo(sun) < 0.01) return;
    this.far.place(this.focus, sun);
    this.far.render(renderer, scene, root, casterOf);
    this.farOf = { focus: this.focus.clone(), sun: sun.clone(), at: now, sceneVersion };
  }

  dispose() { this.near.dispose(); this.far.dispose(); }
}
