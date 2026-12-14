// The ground-item spawns of data/rs3/wiki/item-spawns.json lie where the wiki says, and come back when taken.
import test from "node:test";
import assert from "node:assert/strict";
import type { Tile } from "../src/actor.ts";
import { options } from "./island.ts";
import { playWorld } from "./playWorld.ts";

const KNIFE = 946, KITCHEN: Tile = { x: 3208, y: 3212, plane: 0 }, KNIFE_AT: Tile = { x: 3205, y: 3212, plane: 0 };
/** A sample from each place the file covers: item, x, y, plane. */
const SAMPLE = [
  [882, 3205, 3227, 0], [1205, 3213, 3216, 1], [1265, 3229, 3215, 2], [1203, 3248, 3245, 0], [558, 3206, 3208, 0], // Lumbridge
  [1139, 3120, 3361, 0], [590, 3112, 3369, 2], [1511, 3087, 3265, 0], // Draynor and its manor
  [559, 3193, 3494, 0], [995, 3228, 3504, 0], [1171, 3204, 3515, 0], [946, 3218, 3418, 1], [1734, 3286, 3491, 0], // Varrock
  [1939, 3168, 3168, 0], [1917, 3077, 3439, 0], // the swamp, Gunnarsgrunn
] as const;

test("what lies about in Lumbridge, Draynor and Varrock is there, and is back after it is taken", options, async () => {
  const { world, enter, tick } = await playWorld({ start: KITCHEN }), me = await enter("Ann");
  const lies = (item: number, x: number, y: number, plane: number) => world.groundItems.all.some((i) => i.id === item && i.x === x && i.y === y && i.plane === plane);
  for (const [item, x, y, plane] of SAMPLE) assert.ok(lies(item, x, y, plane), `${item} at ${x},${y},${plane}`);

  await me.take(KNIFE, KNIFE_AT);
  assert.equal(me.count(KNIFE), 1, "the knife in Lumbridge Castle kitchen");
  assert.ok(!lies(KNIFE, KNIFE_AT.x, KNIFE_AT.y, 0), "gone once taken");
  await tick(105);
  assert.ok(lies(KNIFE, KNIFE_AT.x, KNIFE_AT.y, 0), "back after its hundred ticks");
  await me.take(KNIFE, KNIFE_AT);
  assert.equal(me.count(KNIFE), 2, "and can be taken again");
});
