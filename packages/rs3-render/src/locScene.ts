import { TILE_UNITS } from "../../rs3-formats/src/units.ts";
import { CacheClient } from "../../rs3-formats/src/client.ts";
import { Index, MapSquareFile, mapSquareGroup } from "../../rs3-formats/src/archive.ts";
import { decodeLocations, type Placement } from "../../rs3-formats/src/locations.ts";
import { menuOptions } from "../../rs3-formats/src/configParts.ts";
import { decodeLocType, type LocType } from "../../rs3-formats/src/locType.ts";
import { NO_VARS, shownId, type Morph } from "../../rs3-formats/src/morph.ts";
import { decodeModel, packedHslToRgb, type Model, type ModelDrawMesh, type Billboard, type ParticleSource } from "../../rs3-formats/src/model.ts";
import { scaleLightness } from "../../rs3-formats/src/clientColour.ts";
import { NO_MATERIAL, greyPull } from "./materialRegistry.ts";
import type { Material } from "../../rs3-formats/src/material.ts";
import { groundHeight, gridIndex, type SquareHeights } from "./heights.ts";
import { AlphaClass, BatchBuilder, type ModelMesh, type PackedBatch } from "./modelBatch.ts";
import type { FloorDefs } from "./squareData.ts";
import { locSounds, type LocSounds } from "../../rs3-formats/src/sound.ts";

/**
 * Locs of one map square -> placed, merged model batches. Spec: docs/formats/locs.md (§ refs below)
 * and docs/formats/models.md. All math in RS world fine units (512 per tile, x east, y up, z north);
 * the output transform converts to renderer tiles (x, y, -z).
 */
const MODELS_KEPT = 600;
/** Grass and the like is left off the minimap, unless it says otherwise (locs.md section 3.6). */
const GROUND_DECORATION = 22, ON_MINIMAP = 73;
/** What a loc that shows another one does not pass on to it. */
const LOOK = ["translate", "scale", "mirror", "recolor", "retexture", "ambient"] as const satisfies readonly (keyof LocType)[];

export class LocDefs {
  private types = new Map<number, LocType | undefined>();
  private models = new Map<number, Promise<Model | null>>();
  readonly notes: string[] = [];
  readonly client: CacheClient;
  constructor(client: CacheClient) { this.client = client; }

  async raw(id: number) {
    if (this.types.has(id)) return this.types.get(id);
    const data = (await this.client.hasGroup(Index.Locs, id >> 8)) ? await this.client.file(Index.Locs, id >> 8, id & 255) : undefined;
    if (!this.types.has(id)) {
      let type: LocType | undefined;
      try { type = data && decodeLocType(data, this.client.build); } catch (e) { this.notes.push(`loc ${id}: ${(e as Error).message}`); }
      this.types.set(id, type);
    }
    return this.types.get(id);
  }

  /**
   * §4: a loc that shows another one, which replaces it. How it is drawn is the shown one's alone (LOOK): the lodestone of Fort Forinthry hung in the air by a shift
   * that only its shell has. What else the shown one leaves out is still the shell's, above all the size, by which it is placed.
   */
  async resolved(id: number, shown = -1): Promise<LocType | undefined> {
    const base = await this.raw(id);
    if (!base || shown < 0) return base;
    const c = await this.raw(shown);
    if (!c) return base;
    const merged: LocType = { ...base };
    for (const k of LOOK) delete merged[k];
    for (const [k, v] of Object.entries(c)) if (v !== undefined && k !== "other") (merged as any)[k] = v;
    return merged;
  }

  model(id: number): Promise<Model | null> {
    let p = this.models.get(id);
    this.models.delete(id); // back in at the end: the order tells which was used last
    if (!p) {
      p = (async () => {
        if (!(await this.client.hasGroup(Index.Models, id))) { this.notes.push(`model ${id} missing`); return null; }
        const data = (await this.client.groupFiles(Index.Models, id)).values().next().value!;
        this.client.forget(Index.Models, id);
        try { return decodeModel(data, this.client.build); }
        catch (e) { this.notes.push(`model ${id}: ${(e as Error).message}`); return null; }
      })();
    }
    this.models.set(id, p);
    return p;
  }
  /** Keep only the models used last; map squares next to each other have many in common. */
  forgetModels() { for (const id of [...this.models.keys()].slice(0, -MODELS_KEPT)) this.models.delete(id); }
}

type Mat3 = number[]; // row-major 3x3
const mul = (a: Mat3, b: Mat3): Mat3 => [0, 1, 2].flatMap((i) => [0, 1, 2].map((j) => a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]));
/** Rotation about +y: x' = x cos + z sin, z' = -x sin + z cos (clockwise seen from above, §3.2). */
const rotY = (a: number): Mat3 => { const c = Math.cos(a), s = Math.sin(a); return [c, 0, s, 0, 1, 0, -s, 0, c]; };
const diag = (x: number, y: number, z: number): Mat3 => [x, 0, 0, 0, y, 0, 0, 0, z];
function quatMat(x: number, y: number, z: number, w: number): Mat3 {
  const n = Math.hypot(x, y, z, w) || 1; x /= n; y /= n; z /= n; w /= n;
  return [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
}
const apply = (m: Mat3, x: number, y: number, z: number): [number, number, number] =>
  [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];

/** A loc that is animated or gives off particles: not in the batches, the page draws it as an actor. One of several parts has its own. */
export interface MovingLoc {
  id: number; /** world tile */ x: number; y: number; plane: number; type: number;
  part: number;
  /** the level it is seen on */
  level: number;
  /** its key in actorSource */
  model: string;
  sequence?: number;
  /** from its model to the world, as THREE.Matrix4 holds it */
  matrix: number[];
}

export interface LocSceneResult {
  moving: MovingLoc[];
  batches: PackedBatch[]; placements: number; drawn: number; meshes: number; notes: string[];
  /** placement table for picking: per placement [locId, localX, localY, plane, type, rotation]; batch pick id = index + 1 */
  table: Int32Array;
  /** per placement, the level it is seen on */
  levels: Uint8Array;
  /** names and menu options of the (morph-resolved) locs placed */
  info: Record<number, LocInfo>;
  /** the sounds of the locs placed */
  sounds?: PlacedSound[];
}

/** A loc that makes sounds, in tiles of the world: where it stands, and its middle, where they come from. Of its own config, not the one it shows. */
export interface PlacedSound { id: number; x: number; y: number; plane: number; middle: { x: number; y: number }; sounds: LocSounds }

/** The locs of a map square as its file has them, without any changes. */
export async function squarePlacements(client: CacheClient, sx: number, sy: number): Promise<Placement[]> {
  const file = await client.file(Index.MapSquares, mapSquareGroup(sx, sy), MapSquareFile.Locations);
  return file ? decodeLocations(file) : [];
}

/**
 * Locs with a name or a menu option are drawn apart from the rest, because only they change while playing (a door that
 * opens, a fire, the top of a felled tree) and rebuilding a whole square takes far longer.
 */
export type LocKind = "fixed" | "usable";

/** Runtime changes to a square's locs (e.g. opened doors, ADR-0005), in order: placements removed and added, local tiles. */
export type LocChange = ({ op: "del"; /** only this loc; without it every loc of the type there */ id?: number } & Pick<Placement, "x" | "z" | "plane" | "type">) | ({ op: "add" } & Placement);

/**
 * The locs of a square with all that `buildSquareLocs` needs once their materials have places; those smaller than `leastSize` (tiles) are left out.
 * `placed`: those of its file (squarePlacements), when they were read already; they are not changed.
 */
export async function collectSquareLocs(client: CacheClient, locs: LocDefs, sx: number, sy: number, visual: Uint8Array[], maxVisual: number, kind: LocKind, changes: LocChange[] = [], leastSize = 0, shown: ShownLocs = {}, placed?: readonly Placement[]) {
  let all = placed ? placed.slice() : await squarePlacements(client, sx, sy);
  for (const c of kind === "usable" ? changes : []) {
    if (c.op === "del") all = all.filter((p) => !((c.id ?? p.id) === p.id && p.x === c.x && p.z === c.z && p.plane === c.plane && p.type === c.type));
    else all.push({ id: c.id, x: c.x, z: c.z, plane: c.plane, type: c.type, rotation: c.rotation });
  }
  const usable = new Map(await Promise.all([...new Set(all.map((p) => p.id))].map(async (id) => [id, isUsable(await locs.raw(id))] as const)));
  all = all.filter((p) => usable.get(p.id) === (kind === "usable"));
  const ids = [...new Set(all.map((p) => p.id))];
  const info: Record<number, LocInfo> = {}, cfgs = new Map<number, LocType>();
  await Promise.all(ids.map(async (id) => {
    const raw = await locs.raw(id), morph = raw?.morph && await morphInfo(locs, raw.morph, shown[id]), hidden = morph && morph.shown < 0;
    const cfg = hidden ? undefined : await locs.resolved(id, morph?.shown);
    if (cfg) cfgs.set(id, cfg);
    if (raw) info[id] = { ...(cfg ? locMenuInfo(cfg) : NOTHING), morph, line: cfg && mapLineOf(cfg), size: [cfg?.width ?? 1, cfg?.length ?? 1], spread: [0, 0] };
  }));
  // §3.1 visual level = max over the footprint tiles on the placement's plane
  const visualOf = new Map<object, number>();
  let placements = all.filter((p) => {
    const c = cfgs.get(p.id);
    if (!c && info[p.id]) return false; // it shows nothing now
    let w = c?.width ?? 1, l = c?.length ?? 1;
    if (p.rotation & 1) [w, l] = [l, w];
    let v = 0;
    for (let dx = 0; dx < w; dx++) for (let dz = 0; dz < l; dz++) {
      const x = p.x + dx, z = p.z + dz;
      if (x <= 64 && z <= 64) v = Math.max(v, visual[p.plane][gridIndex(x, z)]);
    }
    visualOf.set(p, v);
    return v <= maxVisual;
  });
  const modelIds = new Set<number>();
  for (const p of placements) {
    const c = cfgs.get(p.id);
    if (c) for (const sub of subPlacements(p.type)) for (const m of modelsFor(c, sub.modelType)) modelIds.add(m);
  }
  const models = new Map(await Promise.all([...modelIds].map(async (id) => [id, await locs.model(id)] as const)));
  for (const { id, type } of placements) { // what stands in places of several types is as wide as the widest of them
    const c = cfgs.get(id);
    if (!c) continue;
    const boxes = modelsFor(c, subPlacements(type)[0].modelType).flatMap((model) => extentOf(models.get(model)) ?? []);
    const along = (axis: number) => (Math.max(...boxes.map(({ high }) => high[axis])) - Math.min(...boxes.map(({ low }) => low[axis]))) * (c.scale?.[axis] ?? 128) / 128;
    info[id].spread = [Math.max(info[id].spread[0], along(0)), Math.max(info[id].spread[1], along(2))];
    if (c.holdsItems && boxes.length) info[id].top = Math.max(...boxes.map(({ high }) => high[1])) * (c.scale?.[1] ?? 128) / 128;
  }
  if (leastSize) placements = placements.filter((p) => {
    const c = cfgs.get(p.id), scale = Math.max(...(c?.scale ?? []).map((s) => s ?? 128), 128) / 128;
    return c && subPlacements(p.type).some((sub) => modelsFor(c, sub.modelType).some((id) => sizeOf(models.get(id)) * scale >= leastSize));
  });
  return { placements, cfgs, models, info, visual: placements.map((p) => visualOf.get(p) ?? 0), sounds: await soundsOf(locs, placements, sx, sy) };
}

/** The locs that make sounds, by their own config (the client asks the one placed, not the one it shows). */
async function soundsOf(locs: LocDefs, placements: Placement[], sx: number, sy: number): Promise<PlacedSound[]> {
  const byId = new Map(await Promise.all([...new Set(placements.map((p) => p.id))].map(async (id) => {
    const type = await locs.raw(id);
    return [id, type && { sounds: locSounds(type), width: type.width ?? 1, length: type.length ?? 1 }] as const;
  })));
  const out: PlacedSound[] = [];
  for (const { id, x: localX, z: localY, plane, rotation } of placements) {
    const of = byId.get(id);
    if (!of?.sounds) continue;
    const turned = rotation % 2 === 1, x = sx * 64 + localX, y = sy * 64 + localY;
    out.push({ id, x, y, plane, middle: { x: x + (turned ? of.length : of.width) / 2, y: y + (turned ? of.width : of.length) / 2 }, sounds: of.sounds });
  }
  return out;
}

/** Morphing locs count too: the shape they change into may have options. */
const isUsable = (c: LocType | undefined) => {
  if (!c) return false;
  const { name, options } = locMenuInfo(c);
  return !!c.morph || !!name || options.some(Boolean);
};

const extents = new WeakMap<Model, { low: number[]; high: number[] }>();
/** The corners of the box around a model, in tiles. */
function extentOf(model: Model | null | undefined) {
  if (!model?.meshes.length) return null;
  let extent = extents.get(model);
  if (!extent) {
    const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
    for (const { positions } of model.meshes) positions.forEach((v, i) => { low[i % 3] = Math.min(low[i % 3], v / TILE_UNITS); high[i % 3] = Math.max(high[i % 3], v / TILE_UNITS); });
    extents.set(model, extent = { low, high });
  }
  return extent;
}
/** Corner to corner, in tiles. */
function sizeOf(model: Model | null | undefined): number {
  const extent = extentOf(model);
  return extent ? Math.hypot(...extent.high.map((v, i) => v - extent.low[i])) : 0;
}

/** §2.3 model list for a model type; op 5 only when op 1 is absent; no fallback. */
function modelsFor(c: LocType, modelType: number): number[] {
  const lists = c.models ?? c.modelsAlt ?? [];
  return lists.filter((l) => l.type === modelType).flatMap((l) => l.models);
}

/** §3.4 sub-placements per placement type. */
function subPlacements(type: number): { modelType: number; rot: number; offset: number; mirrorZ?: boolean }[] {
  switch (type) {
    case 11: return [{ modelType: 10, rot: Math.PI / 4, offset: 0 }];
    case 2: return [{ modelType: 2, rot: 0, offset: 0, mirrorZ: true }, { modelType: 2, rot: Math.PI / 2, offset: 0 }];
    case 5: return [{ modelType: 4, rot: 0, offset: TILE_UNITS / 6 }];
    case 6: return [{ modelType: 4, rot: Math.PI / 4, offset: 0.6 * TILE_UNITS }];
    case 7: return [{ modelType: 4, rot: (5 * Math.PI) / 4, offset: 0.5 * TILE_UNITS }];
    case 8: return [{ modelType: 4, rot: Math.PI / 4, offset: 0.6 * TILE_UNITS }, { modelType: 4, rot: (5 * Math.PI) / 4, offset: 0.5 * TILE_UNITS }];
    default: return [{ modelType: type, rot: 0, offset: 0 }];
  }
}

/**
 * Recolour/retexture of a config, plus the client's lightness scale: `lightAmbient` is the
 * config's `ambient`; 0, or none, halves every lightness.
 */
export interface Recolours {
  recolor?: [number, number][]; retexture?: [number, number][]; lightAmbient?: number;
  /** a colour the whole model is multiplied by (0 to 255) */
  tint?: readonly number[];
}

const locRecolours = ({ recolor, retexture, ambient }: LocType): Recolours => ({ recolor, retexture, lightAmbient: ambient });

/** A particle system of a loc config as if a small level triangle of the model gave it off. */
const effectSource = ({ id, at: [x, y, z] }: NonNullable<LocType["effects"]>[number]): ParticleSource => ({
  system: true, id, points: new Float32Array([x - 1, y, z - 1, x, y, z + 2, x + 1, y, z - 1]), labels: [-1, -1, -1], bones: [-1, -1, -1],
});

/** The meshes (with its billboards and what gives off particles) of a loc for one kind of place it can stand in, as its config made them. */
export async function locMeshes(locs: LocDefs, id: number, modelType: number): Promise<{ meshes: { mesh: ModelDrawMesh; cfg: Recolours }[]; particles: ParticleSource[]; billboards: { billboard: Billboard; cfg: Recolours }[] }> {
  const cfg = await locs.resolved(id);
  if (!cfg) return { meshes: [], particles: [], billboards: [] };
  const models = await Promise.all(modelsFor(cfg, modelType).map((model) => locs.model(model))), recolours = locRecolours(cfg);
  return { meshes: models.flatMap((model) => (model?.meshes ?? []).map((mesh) => ({ mesh, cfg: recolours }))), particles: [...models.flatMap((model) => model?.particles ?? []), ...(cfg.effects ?? []).map(effectSource)], billboards: models.flatMap((model) => (model?.billboards ?? []).map((billboard) => ({ billboard, cfg: recolours }))) };
}

/** The material a config turns a mesh's material into; -1 = none. */
export function retextured(material: number, cfg: Recolours): number {
  const to = cfg.retexture?.find(([from]) => from === material)?.[1] ?? material;
  return to === 0xffff ? -1 : to;
}

const BY_ALPHA_MODE = [AlphaClass.Opaque, AlphaClass.Cutout, AlphaClass.Blend];

/**
 * The colours the client draws a model with: recolour on the packed HSL (exact match, first wins), the config's
 * lightness scale, the client's colour table (lighting.md §4.4), then, with a material, the pull to the grey of that
 * scale and the brightening (models.md §5). The alpha is kept.
 */
export function bakeColours(colors: Uint8Array, hsl: ArrayLike<number> | null | undefined, cfg: Recolours, mat: Material | null | undefined) {
  const ambient = cfg.lightAmbient ?? 0;
  if (hsl) {
    const recolor = cfg.recolor, byFrom = recolor && recolor.length > 2 ? firstOf(recolor) : undefined;
    for (let i = 0; i < hsl.length; i++) {
      const v = (byFrom ? byFrom.get(hsl[i]) : recolor?.find(([from]) => from === hsl[i])?.[1]) ?? hsl[i];
      colors.set(packedHslToRgb(scaleLightness(v, ambient)), i * 4);
    }
  }
  if (mat) {
    const { fraction, brightness } = greyPull(mat), grey = 2 * (64 + ambient);
    for (let i = 0; i < colors.length; i++) if (i % 4 !== 3) colors[i] = Math.min(255, (colors[i] + (grey - colors[i]) * fraction) * (1 + brightness));
  }
}

/** What each colour becomes, the first that names it winning, as `find` does; found once for each list of recolours. */
const recolorMaps = new WeakMap<object, Map<number, number>>();
function firstOf(recolor: NonNullable<Recolours["recolor"]>): Map<number, number> {
  let map = recolorMaps.get(recolor);
  if (!map) {
    map = new Map();
    for (const [from, to] of recolor) if (!map.has(from)) map.set(from, to);
    recolorMaps.set(recolor, map);
  }
  return map;
}

/** Mesh with the colours the client draws it with, shared by locs and actors. */
export function prepareMesh(src: ModelDrawMesh, cfg: Recolours, defs: FloorDefs, slotOf: (material: number) => number | undefined): ModelMesh {
  const material = retextured(src.material, cfg), mat = defs.materials.get(material), slot = mat ? slotOf(material) : undefined;
  const n = src.positions.length / 3, colors = new Uint8Array(n * 4).fill(255);
  if (src.colors) colors.set(src.colors);
  bakeColours(colors, src.hsl, cfg, mat);
  const { tint } = cfg;
  if (tint) for (let i = 0; i < colors.length; i++) if (i % 4 !== 3) colors[i] *= tint[i % 4] / 255;
  const byMaterial = mat?.refraction ? AlphaClass.Refract : BY_ALPHA_MODE[mat?.alphaMode ?? 0] ?? AlphaClass.Blend;
  return {
    positions: src.positions, normals: src.normals, colors, uvs: src.uvs, indices: src.indices, material: slot ?? NO_MATERIAL,
    alpha: src.vertexAlpha && byMaterial === AlphaClass.Opaque ? AlphaClass.Blend : byMaterial,
  };
}

/** Materials the meshes of a square's locs use. */
export function locMaterials(c: Awaited<ReturnType<typeof collectSquareLocs>>): Set<number> {
  const out = new Set<number>();
  for (const p of c.placements) {
    const cfg = c.cfgs.get(p.id);
    if (cfg) for (const sub of subPlacements(p.type)) for (const id of modelsFor(cfg, sub.modelType)) {
      for (const mesh of c.models.get(id)?.meshes ?? []) out.add(retextured(mesh.material, cfg));
    }
  }
  return out;
}

interface LocMenuInfo { name: string | null; options: (string | null)[] }
const NOTHING: LocMenuInfo = { name: null, options: [] };
/** A loc that shows another one: which it was built with, and the name and options of each it can show. */
export interface LocMorphInfo extends Morph { shown: number; infos: Record<number, LocMenuInfo> }
export interface LocInfo extends LocMenuInfo { morph?: LocMorphInfo; line?: MapLine; /** before it is turned: tiles it covers to the east and north, and how wide and deep what is drawn there is */ size: [number, number]; spread: [number, number]; /** how high items lie on it, in tiles; without it they lie on the ground */ top?: number }
/** A line on the maps: red where it opens; `length` in tiles. */
export interface MapLine { opens: boolean; length: number }
/** What changing locs show, by their own id; those left out look as for a new player. */
export type ShownLocs = Record<number, number>;

async function morphInfo(locs: LocDefs, morph: Morph, shown = shownId(morph, NO_VARS)): Promise<LocMorphInfo> {
  const infos: LocMorphInfo["infos"] = {};
  const ids = [...new Set([...morph.ids, morph.otherwise])], types = await Promise.all(ids.map((id) => (id < 0 ? undefined : locs.raw(id))));
  ids.forEach((id, i) => { const type = types[i]; if (type) infos[id] = locMenuInfo(type); });
  return { ...morph, shown, infos };
}

/** The line the maps have for a loc where it stands as a wall; none when it has a picture for them, which may be an empty one. What can be used counts as a door. */
export function mapLineOf({ mapscene, interactive, options, models, width = 1, length = 1 }: LocType): MapLine | undefined {
  if (mapscene !== undefined) return undefined;
  return { opens: interactive ?? (!!options?.some(Boolean) || models?.[0]?.type === 10), length: Math.max(width, length) };
}
/** From where to where the minimap's line of a wall goes, in tiles from its south-west corner; none for other shapes. */
export function mapWall(shape: number, rotation: number, length: number): [x0: number, y0: number, x1: number, y1: number] | undefined {
  if (shape === 9) return rotation & 1 ? [0, 1, 1, 0] : [0, 0, 1, 1];
  if (![0, 2, 23].includes(shape)) return undefined;
  return ([[0, 0, 0, length], [0, 1, length, 1], [1, 0, 1, length], [0, 0, length, 0]] as const)[rotation].slice() as [number, number, number, number];
}

/** Name and menu options of a loc config. */
export function locMenuInfo(cfg: LocType) {
  return { name: cfg.name && cfg.name !== "null" ? cfg.name : null, options: menuOptions(cfg.options) };
}

/** DERIVED: ground decoration with no name or actions is a surface dressing, not a pick occluder.
 * Keep the original placement ids for lighting/roof homes; only the picking attribute loses these ids.
 * Walls and other solid scenery still occlude. No geometry or invisible loc is added to picking.
 * On an upper floor without ground of its own to draw such a decoration is the floor, as on the cannon platform at 2505,3255:
 * it keeps its id there, else one would point through it at what is below. `hasGround` is asked with tiles of the square.
 */
export function locPickMaterials(materials: Uint16Array, table: Int32Array, info: Record<number, LocInfo>, hasGround: (x: number, y: number, plane: number) => boolean = () => true): Uint16Array {
  const through = new Set<number>();
  for (let i = 0; i < table.length; i += 6) {
    const loc = info[table[i]];
    if (table[i + 4] !== GROUND_DECORATION || !loc || loc.name || loc.options.some(Boolean)) continue;
    const turned = table[i + 5] & 1, [x, y, plane] = [table[i + 1], table[i + 2], table[i + 3]];
    let isFloor = false;
    for (let dx = 0; dx < loc.size[turned]; dx++) for (let dy = 0; dy < loc.size[1 - turned]; dy++) isFloor ||= !hasGround(x + dx, y + dy, plane);
    if (!isFloor) through.add(i / 6 + 1);
  }
  if (!through.size) return materials;
  const picked = materials.slice();
  for (let i = 1; i < picked.length; i += 2) if (through.has(picked[i])) picked[i] = 0;
  return picked;
}

export function buildSquareLocs(c: Awaited<ReturnType<typeof collectSquareLocs>>, defs: FloorDefs, heights: SquareHeights,
  sx: number, sy: number, slotOf: (material: number) => number | undefined): LocSceneResult {
  const rootX = sx * 64 * TILE_UNITS, rootZ = sy * 64 * TILE_UNITS;
  const levels = () => [0, 1, 2, 3].map(() => new BatchBuilder()), builders = levels(), offMap = levels();
  const notes: string[] = [];
  let drawn = 0, meshes = 0;
  const H = (absX: number, absZ: number, plane: number) => groundHeight(heights, plane, absX - rootX, absZ - rootZ, true);

  const moving: MovingLoc[] = [];
  const table = new Int32Array(c.placements.length * 6);
  c.placements.forEach((p, i) => table.set([p.id, p.x, p.z, p.plane, p.type, p.rotation], i * 6));
  for (let pi = 0; pi < c.placements.length; pi++) {
    const p = c.placements[pi];
    const cfg = c.cfgs.get(p.id);
    if (!cfg) { notes.push(`loc ${p.id} missing`); continue; }
    let w = cfg.width ?? 1, l = cfg.length ?? 1;
    if (p.rotation & 1) [w, l] = [l, w];
    const originX = (sx * 64 + p.x + w / 2) * TILE_UNITS, originZ = (sy * 64 + p.z + l / 2) * TILE_UNITS;
    // §3.2 config transform
    const tr = cfg.translate ?? [0, 0, 0];
    let T = [4 * (tr[0] ?? 0), -4 * (tr[1] ?? 0), 4 * (tr[2] ?? 0)];
    const sc = cfg.scale ?? [128, 128, 128];
    let S = [(sc[0] ?? 128) / 128, (sc[1] ?? 128) / 128, (sc[2] ?? 128) / 128];
    if (p.rotation & 1) S = [S[2], S[1], S[0]];
    if (cfg.mirror) S[2] = -S[2];
    let R = rotY((p.rotation * Math.PI) / 2);
    T = [T[0] + originX, T[1], T[2] + originZ];
    const e = p.extra;
    if (e) {
      if (e.translate) T = [T[0] + (e.translate[0] ?? 0), T[1] - (e.translate[1] ?? 0), T[2] + (e.translate[2] ?? 0)];
      if (e.scale) S = S.map((v) => (v * e.scale!) / 128);
      if (e.scaleXYZ) S = S.map((v, i) => (v * (e.scaleXYZ![i] ?? 128)) / 128);
      if (e.rotation) { const [r0, r1, r2, r3] = e.rotation; R = mul(quatMat(-r0 / 32768, r1 / 32768, -r2 / 32768, r3 / 32768), R); }
    }
    const mode = cfg.ceilingOffset !== undefined ? "ceiling" : cfg.followFloor ? "floor" : "simple";
    const baseY = mode === "simple" ? H(originX, originZ, p.plane) : 0;

    const subs = subPlacements(p.type);
    const placed = subs.flatMap((sub, part) => modelsFor(cfg, sub.modelType).map((mid, nth) => ({ sub, part, nth, model: c.models.get(mid) })));
    let minY = 0, maxY = 0;
    if (mode === "ceiling") for (const { model } of placed) for (const m of model?.meshes ?? []) for (let i = 1; i < m.positions.length; i += 3) { minY = Math.min(minY, m.positions[i]); maxY = Math.max(maxY, m.positions[i]); }
    const hRange = maxY - minY;

    const has = (what: "particles" | "billboards") => placed.some(({ model }) => model?.[what].length);
    // an actor does not follow the slope of the ground, which shows less on a fire than on a wall with a billboard
    const moves = mode !== "ceiling" && (cfg.animation !== undefined || !!cfg.effects || has("particles") || (mode === "simple" && has("billboards")));

    for (const { sub, part, nth, model } of placed) {
      if (!model) continue;
      const Rs = mul(R, rotY(sub.rot));
      const Ssub = sub.mirrorZ ? [S[0], S[1], -S[2]] : S;
      const L = mul(Rs, diag(Ssub[0], Ssub[1], Ssub[2]));
      const off = apply(Rs, sub.offset, 0, 0);
      const Tsub = [T[0] + off[0], T[1] + off[1], T[2] + off[2]];
      drawn++;
      if (moves) {
        if (nth > 0) continue; // the actor has all models of the part
        const level = Math.min(3, c.visual[pi] ?? 0), ground = H(originX, originZ, p.plane);
        moving.push({
          id: p.id, x: sx * 64 + p.x, y: sy * 64 + p.z, plane: p.plane, type: p.type, part, level, model: `loc:${c.info[p.id].morph?.shown ?? p.id},${sub.modelType}`, sequence: cfg.animation,
          // the same as `vt` below, with z turned around before and after
          matrix: [L[0], L[3], -L[6], 0, L[1], L[4], -L[7], 0, -L[2], -L[5], L[8], 0, Tsub[0] / TILE_UNITS, (Tsub[1] + ground) / TILE_UNITS, -Tsub[2] / TILE_UNITS, 1],
        });
        continue;
      }
      const recolours = locRecolours(cfg);
      for (const src of model.meshes) {
        meshes++;
        const mesh = prepareMesh(src, recolours, defs, slotOf);
        const vt = (x: number, y: number, z: number, out: Float64Array) => {
          const v = apply(L, x, y, z);
          const px = v[0] + Tsub[0], pz = v[2] + Tsub[2];
          let py = v[1] + Tsub[1];
          if (mode === "simple") py += baseY;
          else if (mode === "floor") py += H(px, pz, p.plane);
          else {
            const wgt = hRange > 0 ? y / hRange : y;
            const fl = H(px, pz, p.plane), ce = H(px, pz, Math.min(3, p.plane + 1)) - (cfg.ceilingOffset ?? 0);
            py = py - y + ce * wgt + fl * (1 - wgt);
          }
          out[0] = px / TILE_UNITS; out[1] = py / TILE_UNITS; out[2] = -pz / TILE_UNITS;
        };
        const nt = (x: number, y: number, z: number, out: Float64Array) => { const v = apply(Rs, x / Ssub[0], y / Ssub[1], z / Ssub[2]); out[0] = v[0]; out[1] = v[1]; out[2] = -v[2]; };
        (p.type === GROUND_DECORATION && !cfg.other[ON_MINIMAP] ? offMap : builders)[Math.min(3, c.visual[pi] ?? 0)].add(mesh, vt, nt, p.x, p.z, pi + 1 <= 0xffff ? pi + 1 : 0);
      }
    }
  }
  const batches: PackedBatch[] = [...builders.flatMap((b, level) => b.build(level)), ...offMap.flatMap((b, level) => b.build(level).map((batch) => ({ ...batch, offMap: true })))];
  return { batches, moving, placements: c.placements.length, drawn, meshes, notes, table, levels: Uint8Array.from(c.visual), info: c.info, sounds: c.sounds };
}
