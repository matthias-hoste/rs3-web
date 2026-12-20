import { Index, MapSquareFile, mapSquareGroup } from "../../../rs3-formats/src/archive.ts";
import { decodeMapEnvironment, type MapEnvironment } from "../../../rs3-formats/src/environment.ts";
import { TileFlag } from "../../../rs3-formats/src/tiles.ts";
import { TILE_UNITS } from "../../../rs3-formats/src/units.ts";
import { computeHeights, gridIndex, groundHeight, type SquareHeights } from "../heights.ts";
import { buildSquareLocs, collectSquareLocs, locMaterials, squarePlacements } from "../locScene.ts";
import { decodeMapLights, type MapLight } from "../mapLights.ts";
import { decodeWaterPatches } from "../mapWater.ts";
import { NO_MATERIAL } from "../materialRegistry.ts";
import { batchTransferables } from "../modelBatch.ts";
import type { PlacedLight } from "../pointLights.ts";
import { loadSquareTiles } from "../squareData.ts";
import { bindTerrainLayers, terrainTransferables } from "../terrainLayers.ts";
import { buildTerrain } from "../terrainMesh.ts";
import { computeVisualLevels } from "../visualLevels.ts";
import { buildWater, waterTransferables } from "../waterMesh.ts";
import type { Floor, FromWorker, ToWorker } from "./protocol.ts";
import { materialTransferables, type Source } from "./source.ts";

type Ask<T extends ToWorker["type"]> = Extract<ToWorker, { type: T }>;
type Answer = [message: FromWorker, transfer: ArrayBuffer[]];

/** Tiles: what is smaller can hardly be seen past the squares next to the player's. */
const FAR_LEAST_SIZE = 3;

function placeLight({ x, z, plane, height, above, below, radius, rows, colour, intensity, falloff, wrap, wave, phase }: MapLight, heights: SquareHeights, sx: number, sy: number): PlacedLight {
  return {
    x: sx * 64 + x, y: groundHeight(heights, plane, x * TILE_UNITS, z * TILE_UNITS, true) / TILE_UNITS + height, z: -(sy * 64 + z), radius, rows, colour, intensity, falloff, wrap, wave, phase,
    floors: [below ? 0 : plane, above ? 3 : plane],
  };
}

/** Only the usable locs of a square. */
export async function buildUsable(source: Source, { sx, sy, level, far, changes, shown, revision }: Ask<"usable">): Promise<Answer> {
  const { client, defs, registry, slotOf } = source, tiles = await loadSquareTiles(client, sx, sy);
  if (!tiles) return [{ type: "noSquare", sx, sy }, []];
  const usable = await collectSquareLocs(client, source.locs, sx, sy, computeVisualLevels(tiles), level, "usable", changes, far ? FAR_LEAST_SIZE : 0, shown);
  const materials = await registry.ensure(`${sx},${sy}`, locMaterials(usable)); // no await after this: see buildSquare
  const locs = buildSquareLocs(usable, defs, computeHeights(tiles), sx, sy, slotOf); // with the sounds of its locs
  return [{ type: "usable", sx, sy, locs, revision, materials }, [...locs.batches.flatMap(batchTransferables), locs.table.buffer as ArrayBuffer, ...materialTransferables(materials)]];
}

/** Ground, water, lights and locs of a square. `othersFirst` waits until nothing more urgent is left to do. */
export async function buildSquare(source: Source, { sx, sy, level, far, changes, shown, revision }: Ask<"square">, othersFirst: () => Promise<void>): Promise<Answer> {
  const { client, defs, registry, slotOf, waterType, lightWaves } = source, group = mapSquareGroup(sx, sy);
  const before = { ...client.stats, byIndex: structuredClone(client.stats.byIndex) }, times = [performance.now()], done = () => times.push(performance.now());
  const tiles = await loadSquareTiles(client, sx, sy);
  if (!tiles) return [{ type: "noSquare", sx, sy }, []];
  done();
  const fileOf = (file: number) => client.file(Index.MapSquares, group, file).catch(() => undefined);
  // the square's lighting and fog (lighting.md section 2.2)
  const environment = await fileOf(MapSquareFile.Environment);
  let env: MapEnvironment | null = null;
  try { env = environment ? decodeMapEnvironment(environment) : null; } catch (e) { defs.notes.push(`environment of ${sx},${sy}: ${(e as Error).message}`); }
  await othersFirst();
  const visual = computeVisualLevels(tiles), heights = computeHeights(tiles);
  const [east, north] = await Promise.all([loadSquareTiles(client, sx + 1, sy), loadSquareTiles(client, sx, sy + 1)]);
  const next = { east: east ? computeHeights(east) : undefined, north: north ? computeHeights(north) : undefined };
  const lightFile = await fileOf(MapSquareFile.PointLights), patchFile = await fileOf(MapSquareFile.WaterPatches), patches = patchFile?.length ? decodeWaterPatches(patchFile) : [];
  // the ground of each level on its own, so that the page can hide the upper ones under a roof
  const grounds = Array.from({ length: level + 1 }, (_, level) => ({
    level, ground: buildTerrain(tiles, defs, level, sx, sy, visual, next, heights), water: buildWater(tiles, defs, level, sx, sy, visual, patches, heights),
  })).filter((g) => g.level === 0 || g.ground.positions.length || g.water.length);
  done();
  const placed = await squarePlacements(client, sx, sy); // read once for both kinds
  const collected = await Promise.all((["fixed", "usable"] as const).map((kind) => collectSquareLocs(client, source.locs, sx, sy, visual, level, kind, changes, far ? FAR_LEAST_SIZE : 0, shown, placed)));
  done();
  const wanted = [
    ...grounds.flatMap(({ ground, water }) => [...ground.materials, ...water.flatMap(({ type }) => { const { waves, foam } = waterType(type); return [...waves, foam]; })]),
    ...collected.flatMap((locs) => [...locMaterials(locs)]),
  ];
  await othersFirst();
  const materials = await registry.ensure(`${sx},${sy}`, wanted);
  // no await from here on: the materials must reach the page before any mesh that uses them
  const waterSlot = (material: number) => slotOf(material) ?? NO_MATERIAL;
  const floors: Floor[] = grounds.map(({ level, ground, water }) => ({
    level, terrain: bindTerrainLayers(ground, slotOf),
    water: water.map((buffers) => { const type = waterType(buffers.type); return { buffers, type: { ...type, waves: [waterSlot(type.waves[0]), waterSlot(type.waves[1])], foam: waterSlot(type.foam) } }; }),
  }));
  done();
  const built = collected.map((locs) => buildSquareLocs(locs, defs, heights, sx, sy, slotOf));
  const [locs, usable] = built.map(({ batches, moving, table, levels, info, sounds }) => ({ batches, moving, table, levels, info, sounds }));
  source.locs.forgetModels();
  client.forget(Index.MapSquares, group);
  done();
  // the ground (water where there is some) that things stand on: 4 levels of 66 x 66 heights
  const ground = new Float32Array(4 * 66 * 66);
  for (let l = 0; l < 4; l++) for (let i = 0; i < 66 * 66; i++) { const water = heights.water[l][i]; ground[l * 4356 + i] = Number.isNaN(water) ? heights.bed[l][i] : water; }
  const lights = (lightFile?.length ? decodeMapLights(lightFile, lightWaves) : []).filter((l) => l.enabled).map((l) => placeLight(l, heights, sx, sy));
  const bridges = new Uint8Array(64 * 64);
  for (let x = 0; x < 64; x++) for (let y = 0; y < 64; y++) if ((tiles.levels[1]?.flags[gridIndex(x, y)] ?? 0) & TileFlag.Bridge) bridges[x * 64 + y] = 1;
  const { groups, bytes, byIndex } = client.stats, [fetchMs, meshMs, locsMs, texturesMs, batchMs] = times.slice(1).map((t, i) => Math.round(t - times[i]));
  return [{
    type: "square", sx, sy, far, env, floors, lights, locs, usable, revision, heights: ground, bridges, materials,
    stats: {
      fetchMs, meshMs, locsMs, texturesMs, batchMs, placements: built.reduce((n, b) => n + b.placements, 0), drawnModels: built.reduce((n, b) => n + b.drawn, 0),
      groups: groups - before.groups, bytes: bytes - before.bytes,
      byIndex: Object.fromEntries(Object.entries(byIndex).map(([k, v]) => [k, [v.groups - (before.byIndex[+k]?.groups ?? 0), v.bytes - (before.byIndex[+k]?.bytes ?? 0)]]).filter(([, [n]]) => Number(n) > 0)),
    },
    notes: [...defs.notes.splice(0), ...source.locs.notes.splice(0), ...grounds.flatMap((g) => g.ground.notes), ...built.flatMap((b) => b.notes)],
  }, [
    ...materialTransferables(materials), ...[...locs.batches, ...usable.batches].flatMap(batchTransferables),
    ...floors.flatMap((f) => [...terrainTransferables(f.terrain), ...f.water.flatMap((w) => waterTransferables(w.buffers))]),
    ground.buffer, bridges.buffer, locs.table.buffer as ArrayBuffer, usable.table.buffer as ArrayBuffer,
  ]];
}
