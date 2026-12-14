// "Examine" for the NPCs written before their files brought one, and for the animals, creatures and landmarks
// around Lumbridge and Draynor (content/npcs/examines.ts): a sentence of ours, not the name. The places are where
// they stand (data/rs3/spawns/captures.json, cache.json, virtue.json; Aggie and Wyson from virtue.json) and where
// the locs are placed (content/stiles.ts, content/skills/mill.ts, content/lodestones.ts, data/rs3/wiki/passages.json).
import test from "node:test";
import assert from "node:assert/strict";
import { EXAMINE } from "../../rs3-protocol/src/index.ts";
import type { Tile } from "../src/actor.ts";
import { of, options } from "./island.ts";
import { playWorld } from "./playWorld.ts";

const CASTLE: Tile = { x: 3219, y: 3221, plane: 0 }, KITCHEN: Tile = { x: 3210, y: 3214, plane: 0 },
  CHURCH: Tile = { x: 3246, y: 3206, plane: 0 }, SWAMP: Tile = { x: 3206, y: 3150, plane: 0 },
  AXES: Tile = { x: 3229, y: 3203, plane: 0 }, DRAYNOR: Tile = { x: 3086, y: 3260, plane: 0 },
  MILL: Tile = { x: 3168, y: 3306, plane: 0 }, COWS: Tile = { x: 3255, y: 3273, plane: 0 },
  PARK: Tile = { x: 2988, y: 3386, plane: 0 };

test("Examine says a sentence of ours for Hans, the Cook, both Fathers, Bob, Aggie, Millie, Gillie and Wyson", options, async () => {
  const { enter } = await playWorld({ start: CASTLE, load: [KITCHEN, CHURCH, SWAMP, AXES, DRAYNOR, MILL, COWS, PARK] }), me = await enter("Ann");
  const look = async (at: Tile, npc: number) => {
    await me.go(at); me.news(); await me.examineNpc(npc);
    const said = of(me.news(), "message").map((m) => m.text);
    assert.equal(said.length, 1, `one line for ${npc}`);
    return said[0];
  };
  assert.match(await look(CASTLE, 0), /stones know his boots/); // Hans
  assert.match(await look(KITCHEN, 278), /one missing egg from disaster/); // the Cook
  assert.match(await look(CHURCH, 456), /keeping the church door shut by night/); // Father Aereck
  assert.match(await look(SWAMP, 458), /moved to a swamp for the quiet/); // Father Urhney
  assert.match(await look(AXES, 519), /tell a woodcutter by their hands/); // Bob
  assert.match(await look(DRAYNOR, 922), /every colour under her fingernails/); // Aggie
  assert.match(await look(MILL, 3806), /fine dusting of its flour/); // Millie Miller
  assert.match(await look(COWS, 3807), /knows every one of them by name/); // Gillie Groats
  assert.match(await look(PARK, 36), /steps on his grass/); // Wyson
});

const PEN: Tile = { x: 3196, y: 3292, plane: 0 }, COOP: Tile = { x: 3196, y: 3353, plane: 0 },
  DAIRY: Tile = { x: 3175, y: 3320, plane: 0 }, RIVER: Tile = { x: 3172, y: 3270, plane: 0 },
  GOBLINS_WEST: Tile = { x: 3154, y: 3257, plane: 0 }, GOBLINS_EAST: Tile = { x: 3258, y: 3238, plane: 0 },
  SWAMP_CREATURES: Tile = { x: 3181, y: 3166, plane: 0 }, MANOR: Tile = { x: 3112, y: 3350, plane: 0 },
  FIELD: Tile = { x: 3156, y: 3300, plane: 0 }, MILL_TOP: Tile = { x: 3166, y: 3306, plane: 2 },
  MILL_FLOOR: Tile = { x: 3166, y: 3308, plane: 0 }, FRED: Tile = { x: 3209, y: 3290, plane: 0 },
  LODESTONE: Tile = { x: 3104, y: 3298, plane: 0 }, SEWER: Tile = { x: 3084, y: 3272, plane: 0 },
  RABBITS: Tile = { x: 3189, y: 3228, plane: 0 }, SPIDERS: Tile = { x: 3198, y: 3184, plane: 0 };

test("Examine says a sentence of ours for the animals and landmarks around Lumbridge and Draynor", options, async () => {
  const places = [PEN, COOP, DAIRY, RIVER, GOBLINS_WEST, GOBLINS_EAST, SWAMP_CREATURES, MANOR, FIELD, MILL_TOP, MILL_FLOOR, FRED, LODESTONE, SEWER, DRAYNOR, CASTLE, RABBITS, SPIDERS];
  const { world, enter } = await playWorld({ start: PEN, load: places }), me = await enter("Ann");
  const look = async (at: Tile, npc: number) => {
    await me.go(at); me.news(); await me.examineNpc(npc);
    const said = of(me.news(), "message").map((m) => m.text);
    assert.equal(said.length, 1, `one line for ${npc}`);
    return said[0];
  };
  const lookAt = async (at: Tile, id: number) => {
    await me.go(at);
    const loc = world.ground.map.near(at.x, at.y, at.plane, 12).find((l) => l.id === id);
    assert.ok(loc, `loc ${id} near ${at.x},${at.y},${at.plane}`);
    me.news(); await me.send({ type: "use_loc", id: loc.id, x: loc.x, y: loc.y, level: loc.level, shape: loc.type, option: EXAMINE });
    const said = of(me.news(), "message").map((m) => m.text);
    assert.equal(said.length, 1, `one line for loc ${id}`);
    return said[0];
  };
  assert.match(await look(PEN, 32641), /All horns and opinions/); // ram
  assert.match(await look(PEN, 32642), /still growing into its legs/); // Li'l lamb
  assert.match(await look(PEN, 32643), /moonless night/); // black lamb
  assert.match(await look(COOP, 41), /owned the place/); // chicken
  assert.match(await look(COOP, 1017), /owned the place/); // chicken, the other number
  assert.match(await look(FRED, 30870), /ball of yellow fluff/); // chick
  assert.match(await look(DAIRY, 81), /better fed than most of Lumbridge/); // cow
  assert.match(await look(DAIRY, 32644), /better fed than most of Lumbridge/); // cow, the other number
  assert.match(await look(DAIRY, 2310), /practises looking harmless/); // calf
  assert.match(await look(RIVER, 46), /current were a rumour/); // duck
  assert.match(await look(RIVER, 2694), /paddling twice as fast/); // duckling
  assert.match(await look(RIVER, 6114), /pleased with himself/); // drake
  assert.match(await look(DRAYNOR, 2242), /whatever fell/); // piglet
  assert.match(await look(RABBITS, 1192), /have not noticed it/); // rabbit
  assert.match(await look(GOBLINS_WEST, 27136), /in no hurry at all/); // butterfly
  assert.match(await look(CASTLE, 14937), /more seriously than the guards/); // Lumbridge guard dog
  assert.match(await look(GOBLINS_WEST, 11236), /does the sums badly/); // goblin
  assert.match(await look(GOBLINS_EAST, 12355), /does the sums badly/); // goblin, east of Lumbridge
  assert.match(await look(DRAYNOR, 47), /inside of every wall/); // rat
  assert.match(await look(SWAMP_CREATURES, 20500), /grown bold on swamp air/); // giant rat
  assert.match(await look(SPIDERS, 61), /all of them patient/); // spider
  assert.match(await look(MANOR, 12352), /every one of them too long/); // giant spider
  assert.match(await look(CASTLE, 708), /joke at your expense/); // imp
  assert.match(await look(SWAMP_CREATURES, 27733), /the swamp croaks back/); // swamp frog
  assert.match(await look(SWAMP_CREATURES, 24842), /small light with somewhere to be/); // firefly
  assert.match(await look(SWAMP_CREATURES, 15233), /how stories start/); // will o' the wisp
  assert.match(await look(DRAYNOR, 1754), /keeps what it sees to itself/); // crow
  assert.match(await look(MANOR, 152), /This one is why/); // Draynor Manor tree
  assert.match(await look(MANOR, 9354), /where nobody left it/); // manor armour
  assert.match(await look(MANOR, 3291), /without permission/); // skeleton

  assert.match(await lookAt(PEN, 112215), /worn smooth by farmers/); // Fred's stile
  assert.match(await lookAt(FRED, 5707), /patience is spent either way/); // spinning wheel
  assert.match(await lookAt(MILL_TOP, 70034), /the mill's business/); // hopper
  assert.match(await lookAt(MILL_TOP, 2718), /the stones get to work/); // lever
  assert.match(await lookAt(MILL_FLOOR, 36880), /where cooks come to collect it/); // flour bin
  assert.match(await lookAt(FIELD, 15506), /swaying over the field/); // wheat
  assert.match(await lookAt(LODESTONE, 69833), /humming faintly with everywhere else/); // Draynor lodestone
  assert.match(await lookAt(MANOR, 47643), /not empty/); // manor basement stairs
  assert.match(await lookAt(SEWER, 6434), /smell arrives before you do/); // sewer entrance
});
