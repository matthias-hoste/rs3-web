import type { Content } from "../../content.ts";
import type { Npc } from "../../npc.ts";
import type { Player } from "../../player.ts";
import { FULL } from "../../repeat.ts";
import { hasTool } from "../../toolbelt.ts";

export const SHEARS = 1735, WOOL = 1737, BALL_OF_WOOL = 1759;
const BLACK_WOOL = 15415;
/** The sheep of Fred's pen and the same sheep shorn (docs/QUESTS.md); the black sheep and its shorn form (wiki "Sheep (black)" revision 37255528: 32636 or 32637, UNRESOLVED which of the two this one becomes). The rams, the lambs and the odd one cannot be shorn (wiki "Sheep Shearer (miniquest)/Quick guide" revision 37319049). */
const SHEEP = 32638, SHORN = 32639, BLACK_SHEEP = 8876, BLACK_SHORN = 32636, RAM = 32641, LAMB = 32642, BLACK_LAMB = 32643, THE_THING = 3579;
/** The wool grows back after 12 seconds (wiki "Sheep Shearer (miniquest)/Quick guide" revision 37319049). */
const REGROW_TICKS = 20;
/** UNRESOLVED: a sheep sometimes runs away (wiki "Sheep Shearer (miniquest)" revision 37326795); how often, nobody wrote down. One time in four, here. */
const RUNS_AWAY = 0.25;

/**
 * Shearing sheep, for everyone, quest or not (wiki "Sheep" revision 37252476, "Wool" revision 37240029,
 * "Shears" revision 37240012, "Black wool" revision 37244581). The words are ours. UNRESOLVED: the movement
 * and any sound of shearing, and whether it gives experience; none of the pages says, so there is none here.
 */
export function shearing(game: Content) {
  const shear = (wool: number, shorn: number) => (player: Player, sheep: Npc) => {
    if (!hasTool(player, SHEARS)) { player.message("You need a pair of shears to shear a sheep."); return; }
    if (!player.backpack.free) { player.message(FULL); return; }
    if (sheep.type === shorn) return; // somebody else was quicker
    if (player.world.random() < RUNS_AWAY) {
      player.message("The sheep takes one look at the shears and trots off.");
      const away = () => Math.floor(player.world.random() * 5) - 2;
      sheep.goal = { x: sheep.x + away(), y: sheep.y + away(), plane: sheep.plane };
      return;
    }
    const coated = sheep.type;
    sheep.become(shorn);
    player.give(wool);
    player.message("Snip, snip. You take the sheep's coat off in one piece.");
    player.world.after(REGROW_TICKS, () => { if (sheep.type === shorn) sheep.become(coated); });
  };
  game.onNpc(SHEEP, "Shear", shear(WOOL, SHORN));
  game.onItemOnNpc(SHEARS, SHEEP, (player, _, sheep) => shear(WOOL, SHORN)(player, sheep));
  game.onNpc(BLACK_SHEEP, "Shear", shear(BLACK_WOOL, BLACK_SHORN));
  game.onItemOnNpc(SHEARS, BLACK_SHEEP, (player, _, sheep) => shear(BLACK_WOOL, BLACK_SHORN)(player, sheep));

  const refuse = (text: string) => (player: Player) => player.message(text);
  game.onNpc(RAM, "Shear", refuse("The ram lowers its head at you. Shearing that is not worth the bruises."));
  game.onNpc([LAMB, BLACK_LAMB], "Shear", refuse("It is only a lamb. There is hardly a handful of wool on it yet."));
  game.onNpc(THE_THING, "Shear", refuse("Something about this sheep is very wrong. You keep your shears to yourself."));

  game.examine("npc", SHEEP, "Round, white and ready for the shears.");
  game.examine("npc", SHORN, "Freshly shorn, and a little embarrassed about it.");
  game.examine("npc", BLACK_SHEEP, "Its coat is black from nose to tail.");
  game.examine("npc", THE_THING, "A sheep, surely. Why does it stand like that?");
}
