// "Examine" for the NPCs written before their files brought one (content/npcs/examines.ts): a sentence of ours,
// not the name. The places are where they stand (data/rs3/spawns/captures.json; Aggie and Wyson from virtue.json).
import test from "node:test";
import assert from "node:assert/strict";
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
