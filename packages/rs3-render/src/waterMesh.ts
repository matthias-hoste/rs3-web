import { clientHslToRgb, rgbToClientHsl, scaleUnderlayLightness } from "../../rs3-formats/src/clientColour.ts";
import { TileFlag, type NxtTiles } from "../../rs3-formats/src/tiles.ts";
import type { FloorDefs } from "./squareData.ts";
import { TILE_UNITS } from "../../rs3-formats/src/units.ts";
import { computeHeights, gridIndex, type SquareHeights } from "./heights.ts";
import { patchesAt, type WaterPatch } from "./mapWater.ts";

/**
 * The water of one type in a part of a map square (docs/formats/terrain.md §5): a flat surface at the water height, continued
 * one tile past the water tiles so that it meets the banks. Every corner knows how deep the water is there, and how it
 * flows at all three corners of its triangle: the waves run along each of the three and are mixed between them.
 */
export interface WaterBuffers {
  type: number;
  positions: Float32Array;  // xyz in tiles, world
  colors: Uint8Array;       // rgb linear; a = 255 on water tiles, 0 past them
  depths: Float32Array;     // fine units (512 per tile), negative where the ground is higher
  flows: Float32Array;      // east, north at the triangle's three corners
  strays: Float32Array;     // the same for what the corner strays from the flow
  corners: Uint8Array;      // which of the three it is
}

interface Surface { y: number; rgb: [number, number, number]; /** rgb to the power 2.2 */ linear: number[]; own: boolean }

const DEFAULT_RGB = 0x60769a;
/** Tiles of a part each way: the page finds out for each whether one sees it (waterView.ts). */
const PART = 16;

/** The water each tile of the grid lies under: its own, or the highest at one of its other corners; null where there is none. */
export function waterSurfaces(tiles: NxtTiles, defs: FloorDefs, heights: SquareHeights, level: number): (Surface | null)[] {
  const t = tiles.levels[level], out: (Surface | null)[] = new Array(heights.bed[0].length).fill(null);
  if (!t) return out;
  const own = (x: number, z: number): Surface | null => {
    if (x < -1 || z < -1 || x > 64 || z > 64) return null;
    const i = gridIndex(x, z);
    if (!(t.flags[i] & TileFlag.Water) || !(t.flags[i] & TileFlag.Visible)) return null;
    if (heights.water[level][i] <= heights.bed[level][i]) return null; // dry: the bank of higher water
    const c = defs.overlays.get(t.overlayUnder[i] - 1)?.color;
    const rgb = clientHslToRgb(scaleUnderlayLightness(rgbToClientHsl(c ? (c[0] << 16) | (c[1] << 8) | c[2] : DEFAULT_RGB)));
    return { y: heights.water[level][i], rgb, linear: rgb.map((v) => (v / 255) ** 2.2), own: true };
  };
  for (let x = -1; x <= 64; x++) for (let z = -1; z <= 64; z++) {
    let found = own(x, z);
    if (!found) for (let dx = 0; dx <= 1; dx++) for (let dz = 0; dz <= 1; dz++) {
      const s = own(x + dx, z + dz);
      if (s && (!found || s.y > found.y)) found = { ...s, own: false };
    }
    out[gridIndex(x, z)] = found;
  }
  return out;
}

/** -1..1 for each whole number, always the same (the client's). */
function random(n: number) {
  const v = (n << 13) ^ n;
  return 1 - ((Math.imul(v, Math.imul(Math.imul(v, v), 15731) + 789221) - 771171059) & 0x7fffffff) / 2 ** 30;
}

/** How the water flows at a tile corner, and how it strays from that. It stands still on the edges of the square. */
export function flowAt(over: WaterPatch[], x: number, z: number) {
  if (x % 64 === 0 || z % 64 === 0) return { flow: [0, 0], stray: [0, 0] };
  const moving = over.filter((p) => p.flow[0] || p.flow[1]);
  const flow = [0, 1].map((i) => moving.reduce((sum, p) => sum + p.flow[i], 0) / Math.max(1, moving.length));
  const size = (Math.abs(random(z * TILE_UNITS + 57 * x * TILE_UNITS)) % 1) * 0.75 + 0.25, turn = (Math.abs(random(x * TILE_UNITS + 57 * z * TILE_UNITS)) % 1) * 2 * Math.PI;
  const calm = 1 - Math.min(1, Math.hypot(flow[0], flow[1]) * 0.75);
  return { flow, stray: [Math.cos(turn) * size * calm, Math.sin(turn) * size * calm] };
}

/** The water shown on visual level `level` (as buildTerrain), apart by type and place. */
export function buildWater(tiles: NxtTiles, defs: FloorDefs, level: number, squareX: number, squareZ: number, visual: Uint8Array[], patches: WaterPatch[], /** computeHeights(tiles), when it is known already */ heights?: SquareHeights): WaterBuffers[] {
  const H = heights ?? computeHeights(tiles), corners = new Map<number, { over: WaterPatch[]; flow: number[]; stray: number[] }>();
  const cornerAt = (x: number, z: number) => {
    const key = x * 65 + z, known = corners.get(key);
    if (known) return known;
    const over = patchesAt(patches, x, z), corner = { over, ...flowAt(over, x, z) };
    corners.set(key, corner);
    return corner;
  };
  const parts = new Map<string, { type: number } & Record<"pos" | "col" | "depth" | "flow" | "stray" | "corner", number[]>>();
  for (let tl = level; tl < 4; tl++) {
    const surfaces = waterSurfaces(tiles, defs, H, tl);
    for (let z = 0; z < 64; z++) for (let x = 0; x < 64; x++) {
      const s = surfaces[gridIndex(x, z)];
      if (!s || visual[tl][gridIndex(x, z)] !== level) continue;
      for (const triangle of [[[0, 0], [1, 0], [1, 1]], [[0, 0], [1, 1], [0, 1]]]) {
        const three = triangle.map(([dx, dz]) => cornerAt(x + dx, z + dz));
        const type = Math.max(0, ...three.flatMap(({ over }) => over.map((p) => p.type))); // the client draws each type it touches, this one last
        const key = [type, Math.floor(x / PART), Math.floor(z / PART)].join();
        let out = parts.get(key);
        if (!out) parts.set(key, (out = { type, pos: [], col: [], depth: [], flow: [], stray: [], corner: [] }));
        triangle.forEach(([dx, dz], i) => {
          out.pos.push(squareX * 64 + x + dx, s.y / TILE_UNITS, -(squareZ * 64 + z + dz));
          out.col.push(...s.linear.map((v) => Math.round(v * 255)), s.own ? 255 : 0);
          out.depth.push(s.y - H.bed[tl][gridIndex(x + dx, z + dz)]);
          out.flow.push(...three.flatMap((c) => c.flow));
          out.stray.push(...three.flatMap((c) => c.stray));
          out.corner.push(i);
        });
      }
    }
  }
  return [...parts.values()].map((o) => ({
    type: o.type, positions: Float32Array.from(o.pos), colors: Uint8Array.from(o.col), depths: Float32Array.from(o.depth),
    flows: Float32Array.from(o.flow), strays: Float32Array.from(o.stray), corners: Uint8Array.from(o.corner),
  }));
}

export const waterTransferables = (w: WaterBuffers) => [w.positions, w.colors, w.depths, w.flows, w.strays, w.corners].map((a) => a.buffer as ArrayBuffer);
