// Sheep Shearer played by packets: the whole miniquest, smaller deliveries, and who walks off (docs/QUEST-GUIDE.md part 6).
import test from "node:test";
import assert from "node:assert/strict";
import { NO_CHILD, type GamePacket } from "../../rs3-protocol/src/index.ts";
import type { Tile } from "../src/actor.ts";
import { component } from "../src/components.ts";
import { of, options } from "./island.ts";
import { CHOICE, CHOICES, NEXT, playWorld, type Me } from "./playWorld.ts";

const FRED = 758, SHEEP = 32638, SHORN = 32639, BLACK_SHEEP = 8876, THE_THING = 3579;
const SHEARS = 1735, WOOL = 1737, BLACK_WOOL = 15415, BALL = 1759, COINS = 995;
const HOUSE: Tile = { x: 3209, y: 3290, plane: 0 }, PEN: Tile = { x: 3195, y: 3292, plane: 0 };
const ACCEPT = "1500:410", DECLINE = "1500:407", MAKE = "1370:31";
const SORTS = "It takes all sorts, I suppose.", OF_COURSE = "Of course!", EXPERT = "I'm something of an expert, actually.";
const WORK = "I'm looking for work.", HAND_IN = "I have some balls of wool for you.";
/** Varbit: the key of the quest that the player is at. */
const ACTIVE = 3260;
/** Nobody's sheep runs away: the chance is decided here (content/skills/shearing.ts). */
const farm = async () => { const played = await playWorld({ start: HOUSE, load: [PEN], random: () => 0.99 }); return { ...played, quest: played.world.content.quests.get(173)! }; };
const begin = async (me: Me, topic: string) => { await me.npc(FRED); return me.talk(topic, SORTS, ACCEPT, OF_COURSE, EXPERT); };

test("Sheep Shearer from the first word to the reward, shorn and spun by hand", options, async () => {
  const { world, quest, enter, tick } = await farm(), me = await enter("Ann"), { player } = me, topic = quest.topic;
  await me.npc(FRED);
  const menu = await me.talk(topic, SORTS, DECLINE);
  assert.ok(quest.isNew(player), "declined");
  assert.equal(menu[0], `${topic}|${WORK}|Talk about something else.`);
  await begin(me, topic);
  assert.deepEqual([quest.isGoing(player), quest.stage(player)], [true, 1]);
  assert.equal(player.vars.bit(ACTIVE), quest.config.key, "it stands out in the lists");

  await me.go(PEN);
  await me.npc(SHEEP, "Shear");
  assert.equal(me.count(WOOL), 0, "not without shears");
  await me.take(SHEARS, { x: 3203, y: 3291, plane: 0 });
  assert.equal(me.count(SHEARS), 1, "the shears in the pen");
  await me.npc(SHEEP, "Shear");
  assert.equal(me.count(WOOL), 1);
  assert.equal(world.npcs.all.filter((npc) => npc.type === SHORN).length, 1, "one sheep shorn");
  await tick(25);
  assert.equal(world.npcs.all.filter((npc) => npc.type === SHORN).length, 0, "the wool grows back");
  await me.npc(BLACK_SHEEP, "Shear");
  assert.deepEqual([me.count(BLACK_WOOL), me.count(WOOL)], [1, 1], "black wool is its own thing");

  await me.go(HOUSE);
  const wheel = world.ground.map.near(HOUSE.x, HOUSE.y, 0, 8).find((loc) => /^spinning wheel$/i.test(world.ground.config(loc.id)?.name ?? ""));
  assert.ok(wheel, "a spinning wheel in Fred's house");
  await me.onLoc(WOOL, wheel.id);
  await me.send({ type: "resume", component: component(MAKE), child: NO_CHILD });
  await tick(10);
  assert.deepEqual([me.count(BALL), me.count(WOOL)], [1, 0], "spun on Fred's wheel");
  assert.equal(player.skills.xpIn("crafting"), 2.5);

  player.backpack.add(BALL, 19);
  await me.npc(FRED); await me.talk(HAND_IN);
  assert.ok(quest.isDone(player));
  assert.deepEqual([me.count(BALL), me.count(COINS), player.skills.xpIn("crafting")], [0, 2000, 302.5]);
  assert.ok(player.screen.isOpen(1244));
  assert.equal(player.vars.bit(ACTIVE), 0);

  player.closeModals(); await tick();
  await me.npc(FRED); await me.talk(topic);
  assert.equal(me.count(COINS), 2000 + 1940, "Fred's Shearings, once");
  await me.npc(FRED); await me.talk(topic);
  assert.equal(me.count(COINS), 2000 + 1940, "and not twice");
});

test("who has the twenty balls already is done at once, and keeps the rest", options, async () => {
  const { quest, enter } = await farm(), me = await enter("Ann");
  me.player.backpack.add(BALL, 25);
  await begin(me, quest.topic);
  assert.ok(quest.isDone(me.player));
  assert.deepEqual([me.count(BALL), me.count(COINS)], [5, 2000]);
});

test("smaller deliveries are kept, and Fred takes no more than he needs", options, async () => {
  const { quest, enter } = await farm(), me = await enter("Ann"), { player } = me;
  await me.npc(FRED); await me.talk(WORK, SORTS, ACCEPT, OF_COURSE, EXPERT);
  assert.ok(quest.isGoing(player), "begun by asking for work");
  await me.npc(FRED); await me.talk(quest.topic);
  assert.equal(quest.stage(player), 1, "nothing to hand in yet");
  player.backpack.add(BALL, 7);
  await me.onNpc(BALL, FRED); await me.talk();
  assert.deepEqual([quest.stage(player), me.count(BALL)], [8, 0], "seven handed in");
  player.backpack.add(BALL, 20);
  await me.npc(FRED); await me.talk(HAND_IN);
  assert.ok(quest.isDone(player));
  assert.equal(me.count(BALL), 7, "thirteen taken, seven kept");
});

test("walking off or leaving at any page never loses a ball, and never pays twice", options, async () => {
  const { world, quest, enter, leave, tick } = await farm();
  for (let pages = 0; pages < 4; pages++) for (const how of ["walk", "leave"]) {
    const name = `${how} ${pages}`, me = await enter(name);
    quest.start(me.player);
    me.player.backpack.add(BALL, 20);
    await me.npc(FRED);
    for (let i = 0; i < pages; i++) { // one click of whatever is open
      const { screen } = me.player, box = Object.keys(NEXT).map(Number).find((group) => screen.isOpen(group));
      if (box || screen.isOpen(CHOICE)) await me.send({ type: "resume", component: component(box ? NEXT[box] : CHOICES[0]), child: NO_CHILD });
    }
    if (how === "walk") await me.send({ type: "walk", x: HOUSE.x, y: HOUSE.y } as GamePacket, 3); else await leave(me.session);
    const back = how === "walk" ? me : await enter(name), done = quest.isDone(back.player);
    assert.deepEqual([back.count(BALL), back.count(COINS)], done ? [0, 2000] : [20, 0], name);
    back.player.closeModals(); await tick();
    if (!done) { await back.npc(FRED); await back.talk(HAND_IN); }
    assert.ok(quest.isDone(back.player), `${name} can still finish`);
    assert.deepEqual([back.count(BALL), back.count(COINS), back.player.skills.xpIn("crafting")], [0, 2000, 300], name);
    await leave(back.session);
  }
  assert.equal(world.online.length, 0);
});

test("Fred chats before, during and after, and examine says something of ours", options, async () => {
  const { quest, enter } = await farm(), me = await enter("Ann"), { player } = me;
  await me.npc(FRED); await me.talk("Talk about something else.", "What is that odd sheep in your pen?", "Nothing, thank you.");
  assert.match(me.heard(), /shape-shifter/);
  me.news(); await me.examineNpc(FRED);
  assert.equal(of(me.news(), "message").length, 1);
  me.news(); await me.examineNpc(THE_THING);
  assert.equal(of(me.news(), "message").length, 1);
  quest.start(player); quest.advance(player, 10);
  await me.npc(FRED); await me.talk("Talk about something else.", "How is the farm?", "Nothing, thank you.");
  assert.match(me.heard(), /grow wool faster/);
  quest.finish(player);
  player.closeModals();
  await me.npc(FRED); await me.talk("Talk about something else.", "How is the farm?", "Nothing, thank you.");
  assert.match(me.heard(), /grow wool faster/);
});
