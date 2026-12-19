import * as THREE from "three";
import { letGo } from "../../rs3-formats/src/letGo.ts";
import { MATERIAL_ROW_TEXELS, MAX_MATERIALS, TEXTURE_ARRAYS, layersOf, mipLevels, type MaterialUpdate, type TextureUpload } from "./materialRegistry.ts";

const BYTES_AT_ONCE = 3e6;
const formatOf = (gl: WebGL2RenderingContext, colour: boolean) =>
  (colour ? gl.getExtension("WEBGL_compressed_texture_s3tc_srgb")!.COMPRESSED_SRGB_ALPHA_S3TC_DXT5_EXT : gl.getExtension("WEBGL_compressed_texture_s3tc")!.COMPRESSED_RGBA_S3TC_DXT5_EXT);

/**
 * Page side of the world's materials (materialRegistry.ts): the material rows as a data texture and the texture arrays.
 * The arrays are filled through WebGL itself: three.js would keep a copy of every texture in memory and upload whole
 * arrays at once. `uniforms` are shared by every world material.
 */
export class GpuMaterials {
  private rows = new THREE.DataTexture(new Float32Array(MATERIAL_ROW_TEXELS * MAX_MATERIALS * 4), MATERIAL_ROW_TEXELS, MAX_MATERIALS, THREE.RGBAFormat, THREE.FloatType);
  private arrays = TEXTURE_ARRAYS.map(() => new THREE.ExternalTexture());
  readonly uniforms = {
    uMaterials: { value: this.rows },
    uColour512: { value: this.arrays[0] }, uColour256: { value: this.arrays[1] }, uColour128: { value: this.arrays[2] },
    uData512: { value: this.arrays[3] }, uData256: { value: this.arrays[4] }, uData128: { value: this.arrays[5] },
    uTime: { value: 0 },
  };
  private queue: (TextureUpload | (() => void))[] = [];
  private pumping = false;
  private renderer: THREE.WebGLRenderer | null = null;

  private readonly share: number;
  /** `share` of the texture memory the world takes, for a page part that shows little */
  constructor(share = 1) { this.share = share; }

  attach(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    // what our shaders hold flat is the same at all corners. By WebGL's rule it is the last one's, for which Chrome on Windows puts a geometry shader into every program
    const provoking = gl.getExtension("WEBGL_provoking_vertex");
    provoking?.provokingVertexWEBGL(provoking.FIRST_VERTEX_CONVENTION_WEBGL);
    const anisotropy = gl.getExtension("EXT_texture_filter_anisotropic");
    TEXTURE_ARRAYS.forEach((a, i) => {
      const texture = gl.createTexture()!;
      renderer.state.activeTexture(gl.TEXTURE0);
      renderer.state.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, mipLevels(a.size), formatOf(gl, a.colour), a.size, a.size, layersOf(i, this.share));
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      if (anisotropy) gl.texParameterf(gl.TEXTURE_2D_ARRAY, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(a.colour ? 8 : 4, gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      this.arrays[i].sourceTexture = texture;
      // the first thing written to a level makes the driver clear all of it, which takes a while: let it begin
      for (let level = 0; level < mipLevels(a.size); level++) gl.compressedTexSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, 0, 4, 4, 1, formatOf(gl, a.colour), new Uint8Array(16));
    });
    this.pump();
  }

  /** `done` runs once everything is on the card: at once when that is little, else some frames later. In order of the calls. */
  add(update: MaterialUpdate, done: () => void) {
    for (const { slot, values } of update.rows) (this.rows.image.data as Float32Array).set(values, slot * MATERIAL_ROW_TEXELS * 4);
    if (update.rows.length) this.rows.needsUpdate = true;
    this.queue.push(...update.textures, done);
    if (!this.pumping) this.pump();
  }

  /** Upload a few megabytes, then let the page draw before the rest. */
  private pump() {
    this.pumping = false;
    for (let spent = 0; spent < BYTES_AT_ONCE && this.queue.length;) {
      if (typeof this.queue[0] !== "function" && !this.renderer) return; // attach() goes on
      const next = this.queue.shift()!;
      if (typeof next === "function") { next(); continue; }
      const gl = this.renderer!.getContext() as WebGL2RenderingContext, { state } = this.renderer!;
      const { array, layer, mips } = next, { size, colour } = TEXTURE_ARRAYS[array];
      state.activeTexture(gl.TEXTURE0);
      state.bindTexture(gl.TEXTURE_2D_ARRAY, this.arrays[array].sourceTexture as WebGLTexture);
      const format = formatOf(gl, colour);
      mips.forEach((data, level) => {
        gl.compressedTexSubImage3D(gl.TEXTURE_2D_ARRAY, level, 0, 0, layer, size >> level, size >> level, 1, format, data);
        spent += data.length;
      });
      mips.forEach(letGo);
    }
    if (this.queue.length) { this.pumping = true; setTimeout(() => this.pump(), 10); }
  }

  dispose() {
    const gl = this.renderer?.getContext();
    for (const t of this.arrays) if (gl && t.sourceTexture) gl.deleteTexture(t.sourceTexture as WebGLTexture);
    this.rows.dispose();
  }
}
