import * as THREE from "three";
import { waveAt, type LightWave } from "./mapLights.ts";

/** A light in the world: position in renderer units (y up, z = -north). */
export interface PlacedLight { x: number; y: number; z: number; /** the lowest and highest floor of the map files it shines on */ floors: [number, number]; radius: number; /** the tiles it reaches on them, as in MapLight */ rows: [first: number, count: number][]; colour: [number, number, number]; intensity: number; falloff: number; wrap: number; wave: LightWave; phase: number }

/** Tiles of the lookup picture each way; more than is ever loaded, so a tile's place in it is its coordinate modulo this. */
const TILES = 512;
/** The row after the last light stays empty: that is NO_LIGHT. */
const FLOORS = 4, MAX_LIGHTS = 255, PER_TILE = 4, NO_LIGHT = 255, TEXELS = 3;

/**
 * The lights near each surface without asking all of them: a picture for each floor, with one pixel per tile, names the
 * four strongest that reach it. The maps say for each light which tiles and floors those are; walls stop it nowhere else. `pointLightGlsl` reads it.
 */
export class PointLights {
  private readonly lights = new THREE.DataTexture(new Float32Array((MAX_LIGHTS + 1) * TEXELS * 4), TEXELS, MAX_LIGHTS + 1, THREE.RGBAFormat, THREE.FloatType);
  private readonly tiles = new THREE.DataArrayTexture(new Uint8Array(TILES * TILES * FLOORS * PER_TILE).fill(NO_LIGHT), TILES, TILES, FLOORS);
  readonly uniforms: { uLights: { value: THREE.DataTexture }; uLightTiles: { value: THREE.DataArrayTexture } };
  private placed: PlacedLight[] = [];

  constructor() {
    this.tiles.format = THREE.RGBAIntegerFormat;
    this.tiles.internalFormat = "RGBA8UI";
    this.lights.needsUpdate = this.tiles.needsUpdate = true;
    this.uniforms = { uLights: { value: this.lights }, uLightTiles: { value: this.tiles } };
  }

  /** All lights there are now, the most important ones first. */
  set(lights: PlacedLight[]) {
    this.placed = lights.slice(0, MAX_LIGHTS);
    const tiles = (this.tiles.image.data as Uint8Array).fill(NO_LIGHT), numbers = this.lights.image.data as Float32Array;
    const strengthAt = (l: PlacedLight, x: number, z: number) => l.intensity * Math.max(0, 1 - ((l.x - x) ** 2 + (l.z - z) ** 2) / (l.radius + 1) ** 2);
    this.placed.forEach((l, i) => {
      numbers.set([l.x, l.y, l.z, l.radius, ...l.colour, 0, l.falloff, l.wrap, 0, 0], i * TEXELS * 4);
      const reach = (l.rows.length - 1) / 2, west = Math.floor(l.x) - reach, south = Math.floor(-l.z) - reach;
      l.rows.forEach(([first, count], row) => {
        const y = south + row;
        for (let x = west + first; x < west + first + count; x++) for (let floor = l.floors[0]; floor <= l.floors[1]; floor++) {
          const at = ((floor * TILES + (y & (TILES - 1))) * TILES + (x & (TILES - 1))) * PER_TILE, end = at + PER_TILE, strength = strengthAt(l, x + 0.5, -y - 0.5);
          let k = at;
          while (k < end && tiles[k] !== NO_LIGHT && strengthAt(this.placed[tiles[k]], x + 0.5, -y - 0.5) >= strength) k++;
          if (k < end) { tiles.copyWithin(k + 1, k, end - 1); tiles[k] = i; }
        }
      });
    });
    this.tiles.needsUpdate = true;
  }

  /** Flicker. */
  update(ms: number) {
    if (!this.placed.length) return;
    const numbers = this.lights.image.data as Float32Array;
    this.placed.forEach((l, i) => { numbers[(i * TEXELS + 1) * 4 + 3] = l.intensity * waveAt(l.wave, l.phase, ms); });
    this.lights.needsUpdate = true;
  }

  dispose() { this.lights.dispose(); this.tiles.dispose(); }
}

/**
 * `PointLight`, `lightsAt(tile)` (the numbers of those of a tile, as east, north and floor in the map files; NO_LIGHT after the last)
 * and `pointLight(number)`; `pointLightAt(tile, k)` is both. Stop at the first one with radius 0.
 */
export const pointLightGlsl = /* glsl */ `
  uniform highp sampler2D uLights;
  uniform highp usampler2DArray uLightTiles;
  const int LIGHTS_PER_TILE = ${PER_TILE};
  struct PointLight { vec3 position; float radius; vec3 colour; float falloff, wrap; };
  const uint NO_LIGHT = ${NO_LIGHT}u;
  uvec4 lightsAt(ivec3 tile) { return texelFetch(uLightTiles, ivec3(tile.xy & ${TILES - 1}, tile.z), 0); }
  PointLight pointLight(uint i) {
    vec4 a = texelFetch(uLights, ivec2(0, int(i)), 0), b = texelFetch(uLights, ivec2(1, int(i)), 0), c = texelFetch(uLights, ivec2(2, int(i)), 0);
    return PointLight(a.xyz, a.w, b.rgb * b.a, c.x, c.y);
  }
  PointLight pointLightAt(ivec3 tile, int k) { return pointLight(lightsAt(tile)[k]); }`;
