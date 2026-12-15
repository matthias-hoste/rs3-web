// "Examine" for the generic creatures of wave one (content/npcs/examinesCreatures.ts): a sentence of ours, not
// the name, sampled across the list and across the map. The places are where they stand (data/rs3/spawns/:
// captures.json, cache.json, virtue.json, wiki/spawns-modern-areas.json, wiki/spawns-pins.json). The last group
// is numbers of names begun in examines.ts, examined here to show the rest of their numbers say the same.
import test from "node:test";
import assert from "node:assert/strict";
import type { Tile } from "../src/actor.ts";
import { of, options } from "./island.ts";
import { playWorld } from "./playWorld.ts";

const ZOO: Tile = { x: 2596, y: 3270, plane: 0 }, WEST_ARDY: Tile = { x: 2695, y: 3205, plane: 0 },
  HOBGOBLINS: Tile = { x: 2923, y: 3265, plane: 0 }, BATS: Tile = { x: 2575, y: 3473, plane: 0 },
  VARROCK: Tile = { x: 3325, y: 3475, plane: 0 }, PALACE: Tile = { x: 3230, y: 3500, plane: 0 },
  HILLS: Tile = { x: 2370, y: 3395, plane: 0 }, KHARIDIAN: Tile = { x: 3325, y: 2905, plane: 0 },
  TROLLS: Tile = { x: 2867, y: 3584, plane: 0 }, TAVERLEY: Tile = { x: 2965, y: 3537, plane: 0 },
  WILDERNESS: Tile = { x: 2978, y: 3613, plane: 0 }, CANIFIS: Tile = { x: 3490, y: 3528, plane: 0 },
  DEEP_WILDERNESS: Tile = { x: 3122, y: 3670, plane: 0 }, SLAYER_TOWER: Tile = { x: 3428, y: 3532, plane: 0 },
  GHOSTS: Tile = { x: 2465, y: 3220, plane: 0 }, ABYSSAL: Tile = { x: 3220, y: 3649, plane: 0 },
  FALADOR: Tile = { x: 2957, y: 3195, plane: 0 }, EDGEVILLE: Tile = { x: 3113, y: 3526, plane: 0 },
  WISPS: Tile = { x: 3312, y: 3587, plane: 0 }, SPIDERS: Tile = { x: 3075, y: 3366, plane: 0 },
  COWS: Tile = { x: 2884, y: 3483, plane: 0 }, SHEEP: Tile = { x: 2923, y: 3320, plane: 0 },
  BEARS: Tile = { x: 2633, y: 3274, plane: 0 }, GOBLIN: Tile = { x: 2996, y: 3201, plane: 0 },
  BUTTERFLY: Tile = { x: 2958, y: 3202, plane: 0 };

test("Examine says a sentence of ours for the generic creatures, sampled across the map", options, async () => {
  const places = [ZOO, WEST_ARDY, HOBGOBLINS, BATS, VARROCK, PALACE, HILLS, KHARIDIAN, TROLLS, TAVERLEY,
    WILDERNESS, CANIFIS, DEEP_WILDERNESS, SLAYER_TOWER, GHOSTS, ABYSSAL, FALADOR, EDGEVILLE, WISPS, SPIDERS,
    COWS, SHEEP, BEARS, GOBLIN, BUTTERFLY];
  const { enter } = await playWorld({ start: ZOO, load: places }), me = await enter("Ann");
  const look = async (at: Tile, npc: number) => {
    // Creatures wander; one may be behind a fence when first asked. Ask again until it answers.
    for (let attempt = 0; attempt < 12; attempt++) {
      await me.go(at); me.news(); await me.examineNpc(npc);
      const said = of(me.news(), "message").map((m) => m.text);
      if (said.length === 1) return said[0];
      assert.equal(said.length, 0, `one line for ${npc}`);
    }
    assert.fail(`one line for ${npc}`);
  };
  assert.match(await look(ZOO, 131), /great dignity and greater secrets/); // penguin
  assert.match(await look(ZOO, 132), /deciding what to steal first/); // monkey
  assert.match(await look(ZOO, 128), /minding its own business/); // snake
  assert.match(await look(ZOO, 107), /no interest in negotiation/); // scorpion
  assert.match(await look(ZOO, 95), /quieter/); // white wolf
  assert.match(await look(ZOO, 116), /it is looking at you/); // cyclops
  assert.match(await look(BEARS, 105), /never a good sign/); // grizzly bear
  assert.match(await look(WEST_ARDY, 112), /old as the hills/); // moss giant
  assert.match(await look(HOBGOBLINS, 2686), /proud of both/); // hobgoblin
  assert.match(await look(BATS, 78), /wings like sails/); // giant bat
  assert.match(await look(VARROCK, 412), /hunting by ear/); // bat
  assert.match(await look(PALACE, 105), /never a good sign/); // grizzly bear, the palace bears
  assert.match(await look(HILLS, 4693), /slow hardly matters/); // hill giant
  assert.match(await look(KHARIDIAN, 1993), /log with teeth/); // crocodile
  assert.match(await look(TROLLS, 1106), /when it is hungry/); // mountain troll
  assert.match(await look(TAVERLEY, 55), /cold to meet/); // blue dragon
  assert.match(await look(WILDERNESS, 4680), /Wilderness scrub/); // green dragon
  assert.match(await look(CANIFIS, 1218), /what others leave/); // ghoul
  assert.match(await look(DEEP_WILDERNESS, 49), /fire in its throat/); // hellhound
  assert.match(await look(GHOSTS, 491), /resents the furniture/); // ghost
  assert.match(await look(ABYSSAL, 1615), /liked the view/); // abyssal demon

  // The rest of the numbers of names begun in examines.ts say the same as their first numbers.
  assert.match(await look(FALADOR, 2682), /inside of every wall/); // rat, another number
  assert.match(await look(GOBLIN, 11235), /does the sums badly/); // goblin, another number
  assert.match(await look(EDGEVILLE, 5333), /without permission/); // skeleton, another number
  assert.match(await look(WISPS, 2266), /how stories start/); // will o' the wisp, another number
  assert.match(await look(BUTTERFLY, 154), /in no hurry at all/); // butterfly, another number
  assert.match(await look(SPIDERS, 59), /every one of them too long/); // giant spider, another number
  assert.match(await look(COWS, 14997), /better fed than most of Lumbridge/); // cow, another number
  assert.match(await look(SHEEP, 22655), /ready for the shears/); // sheep, another number
});
