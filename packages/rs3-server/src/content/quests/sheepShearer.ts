import type { Content } from "../../content.ts";
import type { Player } from "../../player.ts";
import { award } from "../../quests.ts";
import { FRED } from "../npcs/fred.ts";
import { BALL_OF_WOOL } from "../skills/shearing.ts";

const BALLS = 20, COINS = 995;
/** What Fred pays afterwards, once, because the wool sold so well (wiki "Fred the Farmer" revision 37313789). UNRESOLVED: since 2 December 2026 the whole 2,000 coins come on completion (wiki "Sheep Shearer (miniquest)" revision 37326795); whether this is still paid on top, the pages do not say plainly. */
const SHEARINGS_COINS = 1940, SHEARINGS = "sheep shearer shearings";

/**
 * Sheep Shearer, the miniquest (wiki "Sheep Shearer (miniquest)" revision 37326795, "/Quick guide" revision
 * 37319049). The words are ours; the order of the choices is the quick guide's. The variable begins at 1 and
 * is done at 21 [C, docs/QUESTS.md], and counts the balls handed in [I]: the stage is one more than that, so
 * smaller deliveries are kept. The 300 Crafting experience and 2,000 coins are the cache's, given by `finish`,
 * and there is no reward in words only: played through in the browser on 2026-12-14, the server started without
 * complaint and the reward window showed exactly those two.
 */
export default function sheepShearer(game: Content) {
  const quest = game.quest(173, {
    picture: BALL_OF_WOOL,
    journal(player) {
      const done = quest.isDone(player), handed = Math.min(BALLS, Math.max(0, quest.stage(player) - 1));
      return [
        { text: "*Fred the Farmer*, north of *Lumbridge*, has sheep that are more wool than sheep. I said I would shear them for him.", done: true }, " ",
        { text: `He wants *${BALLS} balls of wool*. I have handed in ${handed} of them.`, done },
        ...(done ? [] : [
          "The *sheep* are in the pen west of his house, over the *stile*. There are *shears* in the pen, and the black sheep are no use to Fred: their wool does not count.",
          "Wool is spun into balls on the *spinning wheel* in Fred's house. I can hand balls in a few at a time.",
        ]),
        ...(done ? [" ", "<col=EB981F>Fred's sheep can see where they are going again, and so can Fred."] : []),
      ];
    },
  });
  const handed = (player: Player) => Math.min(BALLS, Math.max(0, quest.stage(player) - 1));

  type Speaker = ReturnType<Player["talkTo"]>;
  async function begin(player: Player, fred: Speaker) {
    await fred.say("You look like someone who isn't afraid of sheep. Or of things that only pretend to be sheep.", "asking");
    if ((await player.choice(["It takes all sorts, I suppose.", "I was just passing."])) === 1) {
      await player.say("I was just passing.");
      await fred.say("Then pass carefully. The onions, mind.");
      return;
    }
    await player.say("It takes all sorts, I suppose.");
    if (!(await quest.offer(player))) return;
    await quest.accepted(player, async () => {
      await fred.say(`Right. My sheep are fit to burst with wool. Shear them, spin the wool into balls, and bring me ${BALLS} balls of it.`, "happy");
      await fred.say("The pen is west of the house, over the stile. There are shears in the pen, and a spinning wheel here in the house. The black ones don't count, mind: white wool only.");
      await fred.say("And keep away from the odd one. You'll know it when you see it. It knows you already.", "scared");
      if ((await player.choice(["Of course!", "I'll see what I can do."])) === 0) await player.say("Of course!", "happy");
      else await player.say("I'll see what I can do.");
      await fred.say("You have done this before, I take it?", "asking");
      if ((await player.choice(["I'm something of an expert, actually.", "First time for everything."])) === 0) {
        await player.say("I'm something of an expert, actually.", "happy");
        await fred.say("An expert! Then this will take you no time at all.", "laughing");
      } else {
        await player.say("First time for everything.");
        await fred.say("Then mind your fingers, and the sheep will mind theirs. Off you go.");
      }
      if (player.backpack.count(BALL_OF_WOOL) >= BALLS) {
        await fred.say("Hold on. Is that a backpack full of balls of wool? You came prepared!", "shocked");
        return handOver(player, fred);
      }
    });
  }

  async function handOver(player: Player, fred: Speaker) {
    const left = BALLS - handed(player), carried = player.backpack.count(BALL_OF_WOOL);
    if (!carried) {
      await fred.say(`How are my sheep? I still need ${left} ball${left === 1 ? "" : "s"} of wool. Pen's west of the house, wheel's in here, and white wool only.`, "asking");
      return;
    }
    const take = Math.min(carried, left);
    await player.say("I have some balls of wool for you.", "happy");
    await fred.say(take === left
      ? "That's the lot! Twenty balls, and not a black one among them. My sheep thank you, and so do I."
      : `Good, good. That's ${handed(player) + take} of ${BALLS}. Keep at it; the sheep aren't getting any less woolly.`, "happy");
    // all in one go, after the last page: whoever leaves before it keeps the balls, and nobody hands in twice
    const now = Math.min(player.backpack.count(BALL_OF_WOOL), BALLS - handed(player));
    if (!now || !player.backpack.remove(BALL_OF_WOOL, now)) return;
    if (handed(player) + now >= BALLS) quest.finish(player);
    else quest.advance(player, quest.stage(player) + now);
  }

  async function afterwards(player: Player, fred: Speaker) {
    if (player.counters.get(SHEARINGS)) {
      await fred.say("Sheep are shorn, wool is sold, and the odd one still watches me. Same as ever. Come back any time.", "happy");
      return;
    }
    await fred.say("There you are! That wool of yours sold better than I ever hoped. Better than the sheep deserved, frankly.", "happy");
    await fred.say(`There's ${SHEARINGS_COINS.toLocaleString("en")} coins more in it for you, and I won't hear a word against it.`);
    if (player.counters.get(SHEARINGS)) return;
    player.counters.set(SHEARINGS, 1);
    award(player, COINS, SHEARINGS_COINS);
  }

  game.onTalk(FRED, { ask: quest, when: (player) => quest.isNew(player), run: begin });
  game.onTalk(FRED, { ask: "I'm looking for work.", when: (player) => quest.isNew(player), run: begin });
  game.onTalk(FRED, { ask: "I have some balls of wool for you.", when: (player) => quest.isGoing(player), run: handOver });
  game.onTalk(FRED, { ask: quest, when: (player) => quest.isGoing(player), run: handOver });
  game.onItemOnNpc(BALL_OF_WOOL, FRED, { ask: quest, when: (player) => quest.isGoing(player), run: (player, _, fred) => handOver(player, player.talkTo(fred)) });
  game.onTalk(FRED, { ask: quest, when: (player) => quest.isDone(player), run: afterwards });
}
