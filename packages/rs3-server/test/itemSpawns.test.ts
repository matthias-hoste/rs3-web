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
  [882, 2944, 3332, 0], [1351, 2970, 3376, 1], [1985, 2894, 3376, 0], [1944, 3018, 3291, 0], // Falador and its farm
  [877, 3028, 3259, 1], [1005, 3009, 3204, 0], [1963, 3009, 3207, 0], // Port Sarim
  [1265, 2963, 3219, 0], [1321, 2965, 3214, 1], // Rimmington
  [6662, 2984, 3112, 0], [6663, 2984, 3114, 0], // Mudskipper Point
  [1978, 2914, 3450, 0], [313, 2906, 3411, 0], [231, 2906, 3297, 0], // Taverley, Hobgoblin Peninsula
  [1925, 2958, 3512, 0], [590, 3008, 3448, 0], [1103, 2985, 9817, 0], [1913, 2870, 9878, 0], // Goblin Village, the Dwarven Mine
  [590, 3026, 3573, 3], [526, 2917, 9796, 0], [1590, 2900, 9765, 0], // Black Knights' Fortress, Taverley Dungeon
] as const;

test("what lies about in Lumbridge, Draynor, Varrock and Asgarnia is there, and is back after it is taken", options, async () => {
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
