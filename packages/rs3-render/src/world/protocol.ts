// Messages between the page and the world worker. Buffers are transferred, not copied.
import type { BoundTerrain } from "../terrainLayers.ts";
import type { WaterBuffers } from "../waterMesh.ts";
import type { WaterType } from "../mapWater.ts";
import type { PlacedLight } from "../pointLights.ts";
import type { DdsImage } from "../../../rs3-formats/src/texture.ts";
import type { MaterialUpdate } from "../materialRegistry.ts";
import type { Batch, PackedBatch } from "../modelBatch.ts";
import type { ActorModelData } from "../actorModel.ts";
import type { BakedAnim } from "../animBake.ts";
import type { LocChange, LocInfo, MovingLoc, PlacedSound, ShownLocs } from "../locScene.ts";
import type { Morph } from "../../../rs3-formats/src/morph.ts";
import type { RegionCollision } from "../../../rs3-collision/src/regionCollision.ts";

/** An element of the minimap in a square, in tiles of it. That of a loc which changes with the player's variables does so too. */
export interface MapPlacement { x: number; y: number; plane: number; element: number | Morph }
export interface WorldMapIcon { x: number; y: number; element: number }
/** What the full map shows of its locs, five numbers each: `walls` [x, y, shape, rotation, whether it opens] and `marks` [x, y, sprite, width, height (tiles, 0 when it has the size of the sprite)]. */
export interface WorldMapPlaces { icons: WorldMapIcon[]; walls: Int32Array; marks: Int32Array }
export type EntityInfo = LocInfo;
/** Locs to draw: `table` has [id, x, y, level, type, rotation] for each pick id in the batches, counted from 1. */
export interface PlacedLocs { batches: PackedBatch[]; /** what is not in the batches because it is animated */ moving: MovingLoc[]; table: Int32Array; /** the level each of the table is seen on */ levels: Uint8Array; info: Record<number, EntityInfo>; /** the locs of the table that make sounds */ sounds?: PlacedSound[] }

export interface Floor { level: number; terrain: BoundTerrain; /** its types name material slots, not materials */ water: { buffers: WaterBuffers; type: WaterType }[] }

export const PICTURE = "picture:";

export type ToWorker =
  | { type: "init"; cacheBase: string; /** of the texture memory, see GpuMaterials */ share?: number }
  | { type: "square"; sx: number; sy: number; level: number; /** seen from afar: without the small locs */ far: boolean; changes?: LocChange[]; shown?: ShownLocs; revision: number }
  /** only the usable locs of a square, after one of them changed */
  | { type: "usable"; sx: number; sy: number; level: number; far: boolean; changes?: LocChange[]; shown?: ShownLocs; revision: number }
  /** what an actor looks like, by its model key (actorSource in actorModel.ts) */
  | { type: "actorModel"; key: string }
  | { type: "actorAnim"; key: string; seq: number }
  | { type: "forgetActor"; key: string }
  /** nothing on the page uses the materials sent for `user` any more: a square ("x,y") */
  | { type: "release"; user: string }
  /** collision input of a 64x64 region (same data the server uses, docs/formats/collision.md) */
  | { type: "collision"; rx: number; ry: number }
  /** minimap icons (map functions) of a square: docs/formats/mapicons.md */
  | { type: "mapIcons"; sx: number; sy: number }
  | { type: "worldMapPlaces"; id: number }
  /** a sky box (config 2/29, environment @194): its dome model in tiles around the origin (lighting.md §4.8) */
  | { type: "skybox"; id: number }
  /** a colour grading table of an environment: a sprite of 256x16 */
  | { type: "colourTable"; sprite: number }
  /** what an environment mirrors in water and metal: a material whose texture is a cube map */
  | { type: "reflection"; material: number };
export type FromWorker =
  | { type: "ready"; build: number; defsMs: number }
  /** so much was read of the cache until now */
  | { type: "fetched"; bytes: number }
  | { type: "square"; sx: number; sy: number; far: boolean; env: import("../../../rs3-formats/src/environment.ts").MapEnvironment | null; /** the ground by the level it is seen on; level 0 comes first */ floors: Floor[]; lights: PlacedLight[]; locs: PlacedLocs; usable: PlacedLocs; /** of the changes `usable` was built with */ revision: number; heights: Float32Array; /** [x * 64 + y] tiles whose plane 0 is a bridge deck, stored on level 1 */ bridges: Uint8Array; materials: MaterialUpdate; stats: { fetchMs: number; meshMs: number; locsMs: number; texturesMs: number; batchMs: number; placements: number; drawnModels: number; groups: number; bytes: number; byIndex?: Record<string, number[]> }; notes: string[] }
  /** the map has none there, or one without tiles: no use asking again */
  | { type: "noSquare"; sx: number; sy: number }
  | { type: "usable"; sx: number; sy: number; locs: PlacedLocs; revision: number; materials: MaterialUpdate }
  | { type: "actorModel"; key: string; model: ActorModelData | null; materials: MaterialUpdate; error?: string; ms: number }
  | { type: "actorAnim"; key: string; seq: number; anim: BakedAnim | null; error?: string; ms: number }
  | { type: "collision"; rx: number; ry: number; data: RegionCollision | null; error?: string }
  | { type: "skybox"; id: number; parts: Batch[] | null; materials: MaterialUpdate; error?: string }
  | { type: "colourTable"; sprite: number; image: { width: number; height: number; rgba: Uint8ClampedArray } | null }
  | { type: "reflection"; material: number; image: DdsImage | null }
  | { type: "mapIcons"; sx: number; sy: number; placements: MapPlacement[] }
  | { type: "worldMapPlaces"; id: number; places: WorldMapPlaces | null; error?: string }
  /** square: the square request that failed (only that one is rejected); none = a fatal (init) error */
  | { type: "error"; message: string; square?: [number, number] };
