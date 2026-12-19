import { TILE_UNITS } from "../../rs3-formats/src/units.ts";
import { clientHslToRgb, rgbToClientHsl, scaleUnderlayLightness } from "../../rs3-formats/src/clientColour.ts";
import { NXT_GRID, TileFlag, type NxtTiles } from "../../rs3-formats/src/tiles.ts";
import type { FloorDefs } from "./squareData.ts";
import { computeHeights, gridIndex, type SquareHeights } from "./heights.ts";
import { waterSurfaces } from "./waterMesh.ts";

/**
 * Terrain mesh for one map square level, built from the NXT tile file with the model in
 * docs/formats/terrain.md (section refs "§" below). Output is renderer-neutral and transferable.
 *
 * Blend model (§4.5, §7.2): every triangle has 3 material slots, one per corner; vertex k has weight 1
 * in slot k only, so barycentric interpolation blends the corner materials.
 */
export interface TerrainBuffers {
  positions: Float32Array;  // xyz in tiles: x = east, y = up, z = -north (world absolute)
  normals: Int8Array;       // xyz normalized
  colors: Uint8Array;       // rgb of the vertex's own props (§6.3 color)
  layers: Uint8Array;       // 4 per vertex: index in `materials` for slots 0..2 (same on all 3 vertices), 255 = none
  weights: Uint8Array;      // 4 per vertex: one-hot slot weight (255)
  tints: Uint8Array;        // 4 per vertex: light left under water (terrain.md §5), 255 = dry
  indices: Uint32Array;
  materials: number[];      // material ids
  tiling: number[];         // of each material: tiles per texture repeat (§6.3: tiling / 128)
  notes: string[];
}

const G = NXT_GRID;               // 66: local -1..64 (§1.2)

interface Props { color: [number, number, number]; material: number; tiling: number; priority: number }
const MAGENTA: [number, number, number] = [255, 0, 255];
const isMagenta = (c?: [number, number, number]) => !c || (c[0] === 255 && c[1] === 0 && c[2] === 255);

/** §4.1 packed HSL (6 bit h, 3 bit s, 7 bit l) to RGB. */
/** Packed HSL to RGB through the client's table (clientColour.ts). */
export function hslToRgb(v: number): [number, number, number] {
  return clientHslToRgb(v);
}

// §3.1 nodes: [sx, sz, ownerDx, ownerDz, slot]
const NODES: [number, number, number, number, number][] = [
  [0, 1, 0, 1, 0], [0.5, 1, 0, 1, 1], [1, 1, 1, 1, 0], [1, 0.5, 1, 0, 2],
  [1, 0, 1, 0, 0], [0.5, 0, 0, 0, 1], [0, 0, 0, 0, 0], [0, 0.5, 0, 0, 2], [0.5, 0.5, 0, 0, 3],
];
// §3.2 base shapes (r = 0): [overlay nodes, underlay nodes]
const BASE: [number[], number[]][] = [
  [[0, 2, 4, 6], []], [[0, 4, 6], [0, 2, 4]], [[0, 1, 6], [1, 2, 4, 6]], [[1, 2, 4], [0, 1, 4, 6]],
  [[1, 2, 4, 6], [0, 1, 6]], [[0, 1, 4, 6], [1, 2, 4]], [[0, 1, 5, 6], [1, 2, 4, 5]], [[5, 6, 7], [2, 4, 5, 7, 0]],
  [[2, 4, 5, 7, 0], [5, 6, 7]], [[0, 4, 6], [0, 2, 4]], [[0, 4, 6], [0, 2, 4]], [[4, 6, 8], [8, 6, 0, 2, 4]],
];
const rot = (n: number, r: number) => (n === 8 ? 8 : (n + 2 * r) % 8);
function shapeNodes(shape: number): { over: number[]; under: number[] } | null {
  if (shape >= 48) return null;
  const base = shape >> 2;
  let r = shape & 3;
  if (base === 9) r = (r + 1) & 3;      // 36: effective rotation r+1 (approximation of rounded shape)
  if (base === 10) r = (r + 3) & 3;     // 40: effective rotation r+3
  const [o, u] = BASE[base];
  return { over: o.map((n) => rot(n, r)), under: u.map((n) => rot(n, r)) };
}
const DEFAULT_UNDER = [0, 2, 4, 6], FLIPPED_UNDER = [2, 4, 6, 0];
/** §3.3 inversion for water tiles. */
function invertShape(shape: number): number {
  const base = shape - (shape & 3), r = shape & 3, r2 = (r + 2) & 3;
  switch (base) {
    case 0: return 0 + r2; case 4: return 4 + r2; case 8: return 16 + r; case 12: return 20 + r;
    case 16: return 8 + r; case 20: return 12 + r; case 24: return 24 + r2; case 28: return 32 + r;
    case 32: return 28 + r; case 36: return 40 + r; case 40: return 36 + r; default: return 0;
  }
}

/**
 * Terrain mesh for visual level M (§2.5/§6.1): tiles of tile levels M..3 whose visual level is M.
 * Without `visual`, builds tile level M only. `next`: heights of the squares east and north, so that slopes are
 * shaded the same on both sides of the border.
 */
export interface NextHeights { east?: SquareHeights; north?: SquareHeights }
export function buildTerrain(tiles: NxtTiles, defs: FloorDefs, level: number, squareX: number, squareZ: number, visual?: Uint8Array[], next: NextHeights = {}, /** computeHeights(tiles), when it is known already */ heights?: SquareHeights): TerrainBuffers {
  const H = heights ?? computeHeights(tiles);
  if (!visual) return buildTerrainLevel(tiles, defs, level, squareX, squareZ, () => true, next, H);
  const parts: TerrainBuffers[] = [];
  for (let tl = level; tl < 4; tl++) {
    if (!tiles.levels[tl]) continue;
    parts.push(buildTerrainLevel(tiles, defs, tl, squareX, squareZ, (x, z) => visual[tl][gridIndex(x, z)] === level, next, H));
  }
  return mergeTerrain(parts);
}

export function mergeTerrain(parts: TerrainBuffers[]): TerrainBuffers {
  const materials: number[] = [], tiling: number[] = [], index = new Map<number, number>();
  const remaps = parts.map((p) => p.materials.map((m, i) => {
    let g = index.get(m);
    if (g === undefined) { g = materials.length; index.set(m, g); materials.push(m); tiling.push(p.tiling[i]); }
    else tiling[g] = Math.max(tiling[g], p.tiling[i]);
    return g;
  }));
  const cat = <T extends Float32Array | Int8Array | Uint8Array>(ctor: new (n: number) => T, arrs: T[]) => {
    const out = new ctor(arrs.reduce((a, b) => a + b.length, 0)); let o = 0; for (const a of arrs) { out.set(a as any, o); o += a.length; } return out;
  };
  const remapLayers = (arr: Uint8Array, k: number) => arr.map((l) => (l === 255 ? 255 : remaps[k][l]));
  const positions = cat(Float32Array, parts.map((p) => p.positions));
  const indices = new Uint32Array(positions.length / 3).map((_, i) => i);
  return {
    positions, normals: cat(Int8Array, parts.map((p) => p.normals)), colors: cat(Uint8Array, parts.map((p) => p.colors)),
    layers: cat(Uint8Array, parts.map((p, k) => remapLayers(p.layers, k))), weights: cat(Uint8Array, parts.map((p) => p.weights)),
    tints: cat(Uint8Array, parts.map((p) => p.tints)), indices, materials, tiling,
    notes: parts.flatMap((p) => p.notes),
  };
}

function buildTerrainLevel(tiles: NxtTiles, defs: FloorDefs, level: number, squareX: number, squareZ: number, include: (x: number, z: number) => boolean, next: NextHeights, H: SquareHeights): TerrainBuffers {
  const notes: string[] = [];
  const n = G * G;
  const lv = tiles.levels[level];
  if (!lv) throw new Error(`level ${level} missing`);

  // §2.2 cumulative heights (shared with object placement): H
  const y = new Float64Array(n), bedDrop = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const w = H.water[level][i];
    y[i] = Number.isNaN(w) ? H.bed[level][i] : w;
    bedDrop[i] = Number.isNaN(w) ? 0 : w - H.bed[level][i];
  }

  const matProps = (material: number | undefined, tiling: number | undefined) =>
    ({ material: material === undefined || material === 0xffff ? -1 : material, tiling: tiling ?? 128 });
  const underOf = (id: number, packedHsl: number): { props: Props; visible: boolean } | null => {
    if (!id) return null;
    const u = defs.underlays.get(id - 1);
    const visible = !!u && !isMagenta(u.color);
    // underlay lightness x 74/127 before the table, as the client (lighting.md §4.4)
    return { props: { color: hslToRgb(scaleUnderlayLightness(packedHsl)), priority: -1, ...matProps(u?.material, u?.materialTiling) }, visible };
  };
  const overOf = (id: number): { props: Props; visible: boolean; bleeds: boolean } | null => {
    if (!id) return null;
    const o = defs.overlays.get(id - 1);
    if (!o) return null;
    const raw: [number, number, number] = o.color ?? (o.materialByte !== undefined ? [255, 255, 255] : MAGENTA);
    // overlay RGB -> client HSL -> table, as the client (ColourFudge); magenta stays the "invisible" marker
    const color: [number, number, number] = isMagenta(raw) ? raw : hslToRgb(rgbToClientHsl((raw[0] << 16) | (raw[1] << 8) | raw[2]));
    const material = o.materialByte ?? o.material;
    return { props: { color, priority: o.bleedPriority ?? 0, ...matProps(material, o.materialTiling) }, visible: !isMagenta(color), bleeds: !!o.bleedToUnderlay };
  };

  // per tile state (§4, §5)
  interface Tile { under: Props | null; underVisible: boolean; over: Props | null; overVisible: boolean; bleeds: boolean; shape: number; slots: (Props | null)[]; bedY: number }
  const T: (Tile | null)[] = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const f = lv.flags[i];
    if (!(f & TileFlag.Visible)) continue;
    const t: Tile = { under: null, underVisible: false, over: null, overVisible: false, bleeds: false, shape: -1, slots: [], bedY: y[i] };
    if (f & TileFlag.Water) {
      const su = underOf(lv.underlayUnder[i] || lv.underlay[i], lv.underlayColor[i]);
      const shape = invertShape(lv.shape[i] === 0xff ? 0 : lv.shape[i]);
      const bu = underOf(lv.underlay[i], lv.underlayColor[i]);
      const bo = overOf(lv.overlay[i]);
      t.under = bu?.props ?? null; t.underVisible = !!bu?.visible;
      t.shape = shape;
      if (bo?.visible) { t.over = bo.props; t.overVisible = true; t.bleeds = bo.bleeds; }
      else if (su) { t.over = su.props; t.overVisible = true; t.bleeds = true; }
      t.bedY = y[i] - bedDrop[i];
    } else {
      const u = underOf(lv.underlay[i], lv.underlayColor[i]);
      t.under = u?.props ?? null; t.underVisible = !!u?.visible;
      const o = overOf(lv.overlay[i]);
      if (o) { t.over = o.props; t.overVisible = o.visible; t.bleeds = o.bleeds; t.shape = lv.shape[i]; }
    }
    t.slots = [t.under, t.under, t.under, t.under];
    T[i] = t;
  }
  const tileAt = (x: number, z: number) => (x < -1 || z < -1 || x > 64 || z > 64 ? null : T[gridIndex(x, z)]);
  const bedYAt = (x: number, z: number, fallback: number) => { const t = tileAt(x, z); return t ? t.bedY : fallback; };

  // §4.3 overlay bleed (z, then x)
  for (let z = -1; z <= 64; z++) for (let x = -1; x <= 64; x++) {
    const t = tileAt(x, z);
    if (!t || !t.bleeds || !t.over || t.shape < 0) continue;
    const s = shapeNodes(t.shape);
    if (!s) continue;
    for (const nd of s.over) {
      const [, , dx, dz, slot] = NODES[nd];
      const owner = tileAt(x + dx, z + dz);
      if (owner && (owner.slots[slot]?.priority ?? -1) < t.over.priority) owner.slots[slot] = t.over;
    }
  }

  // material -> index in `materials`
  const layerOf = new Map<number, number>(), materials: number[] = [], tiling: number[] = [];
  const layerFor = (p: Props) => {
    if (p.material < 0 || !defs.materials.get(p.material)) return 255;
    let l = layerOf.get(p.material);
    if (l === undefined) {
      if (materials.length >= 254) { notes.push("more than 254 terrain materials"); return 255; }
      l = materials.length; layerOf.set(p.material, l); materials.push(p.material); tiling.push(p.tiling / 128);
    } else tiling[l] = Math.max(tiling[l], p.tiling / 128);
    return l;
  };

  const pos: number[] = [], nrm: number[] = [], col: number[] = [], lay: number[] = [], wts: number[] = [], tint: number[] = [];
  const ox = squareX * 64, oz = squareZ * 64;
  let unknownShapes = 0;

  const vertexY = (x: number, z: number, sx: number, sz: number) => {
    const y00 = bedYAt(x, z, 0), y01 = bedYAt(x + 1, z, y00), y10 = bedYAt(x, z + 1, y00), y11 = bedYAt(x + 1, z + 1, y00);
    return y00 * (1 - sx) * (1 - sz) + y01 * sx * (1 - sz) + y10 * (1 - sx) * sz + y11 * sx * sz;
  };
  // smooth normals at the tile corners from the height differences to the neighbouring corners
  const bedAt = (x: number, z: number) => {
    if (x > 64 && next.east) return next.east.bed[level][gridIndex(x - 64, Math.min(z, 64))];
    if (z > 64 && next.north) return next.north.bed[level][gridIndex(Math.min(x, 64), z - 64)];
    return H.bed[level][gridIndex(Math.min(x, 64), Math.min(z, 64))];
  };
  const cornerNormal = (x: number, z: number) => [bedAt(x - 1, z) - bedAt(x + 1, z), 2 * TILE_UNITS, -(bedAt(x, z - 1) - bedAt(x, z + 1))];
  const vertexNormal = (x: number, z: number, sx: number, sz: number) => {
    const n = [0, 0, 0];
    for (const [dx, dz, w] of [[0, 0, (1 - sx) * (1 - sz)], [1, 0, sx * (1 - sz)], [0, 1, (1 - sx) * sz], [1, 1, sx * sz]]) {
      if (w) cornerNormal(x + dx, z + dz).forEach((v, i) => (n[i] += v * w));
    }
    const len = Math.hypot(...n);
    return n.map((v) => Math.round((v / len) * 127));
  };
  const surfaces = waterSurfaces(tiles, defs, H, level);
  const emitPolygon = (x: number, z: number, nodes: number[], props: Props[]) => {
    const water = surfaces[gridIndex(x, z)];
    for (let k = 2; k < nodes.length; k++) {
      const tri = [0, k - 1, k];
      const p = tri.map((j) => { const [sx, sz] = NODES[nodes[j]]; return [(ox + x + sx), vertexY(x, z, sx, sz) / TILE_UNITS, -(oz + z + sz)]; });
      const e1 = [p[1][0] - p[0][0], p[1][1] - p[0][1], p[1][2] - p[0][2]], e2 = [p[2][0] - p[0][0], p[2][1] - p[0][1], p[2][2] - p[0][2]];
      // front face up: counter-clockwise seen from +y
      if (e1[2] * e2[0] - e1[0] * e2[2] < 0) { [p[1], p[2]] = [p[2], p[1]]; [tri[1], tri[2]] = [tri[2], tri[1]]; }
      const slotProps = tri.map((j) => props[j]);
      const slotLayers = slotProps.map(layerFor);
      for (let k2 = 0; k2 < 3; k2++) {
        pos.push(...p[k2]);
        const [sx, sz] = NODES[nodes[tri[k2]]];
        nrm.push(...vertexNormal(x, z, sx, sz));
        col.push(...slotProps[k2].color);
        const depth = water ? water.y - p[k2][1] * TILE_UNITS : 0;
        tint.push(...(water && depth > 0 ? water.linear.map((c) => Math.round(Math.min(1, (c * 4096) / depth) * 255)) : [255, 255, 255]), level);
        for (let s = 0; s < 4; s++) {
          lay.push(s < 3 ? slotLayers[s] : 255);
          wts.push(s === k2 ? 255 : 0);
        }
      }
    }
  };
  const colorDist = (a: Props | null, b: Props | null) => !a || !b ? Infinity : Math.abs(a.color[0] - b.color[0]) + Math.abs(a.color[1] - b.color[1]) + Math.abs(a.color[2] - b.color[2]);

  // §6.1 emission, z then x; overlay polygon then underlay polygon
  for (let z = 0; z < 64; z++) for (let x = 0; x < 64; x++) {
    const t = tileAt(x, z);
    if (!t || !include(x, z)) continue;
    let s: { over: number[]; under: number[] } | null;
    if (t.shape >= 0) {
      s = shapeNodes(t.shape);
      if (!s) { unknownShapes++; continue; }
    } else {
      const e = tileAt(x + 1, z), nn = tileAt(x, z + 1), ne = tileAt(x + 1, z + 1);
      const flip = e && nn && ne && colorDist(t.under, ne.under) < colorDist(e.under, nn.under);
      s = { over: [], under: flip ? FLIPPED_UNDER : DEFAULT_UNDER };
    }
    // beside a tile without a floor the tile's own goes on to its edge
    const nodeProps = (nd: number, own: Props) => {
      const [, , dx, dz, slot] = NODES[nd];
      return tileAt(x + dx, z + dz)?.slots[slot] ?? own;
    };
    if (t.overVisible && t.over && s.over.length) emitPolygon(x, z, s.over, s.over.map((nd) => (t.bleeds ? nodeProps(nd, t.over!) : t.over!)));
    if (t.underVisible && s.under.length) {
      emitPolygon(x, z, s.under, s.under.map((nd) => {
        const p = nodeProps(nd, t.under!);
        return p.material === -1 && t.under ? { ...p, material: t.under.material, tiling: t.under.tiling } : p;
      }));
    }
  }
  if (unknownShapes) notes.push(`${unknownShapes} tiles with unsupported shape ids (>=48)`);

  const vcount = pos.length / 3;
  const indices = new Uint32Array(vcount);
  for (let k = 0; k < vcount; k++) indices[k] = k;
  return {
    positions: Float32Array.from(pos), normals: Int8Array.from(nrm), colors: Uint8Array.from(col),
    layers: Uint8Array.from(lay), weights: Uint8Array.from(wts), tints: Uint8Array.from(tint), indices, materials, tiling,
    notes,
  };
}
