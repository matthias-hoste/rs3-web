import type { Content } from "../../content.ts";

/** Fred the Farmer of Lumbridge: what he says to everyone. Quests add what they need of him (docs/CONTENT.md). Our words (wiki "Fred the Farmer" revision 37313789). */
export const FRED = 758;

export default function fred(game: Content) {
  game.onGreet(FRED, (_, fred) => fred.say("Ah, a visitor! Mind you don't tread on the onions on your way in."));
  game.examine("npc", FRED, "A farmer who has seen better harvests, and worse sheep.");
  game.onTalk(FRED, async (player, fred) => {
    await fred.say("Well now. Not many folk climb up this way unless they want something. What can I do for you?", "asking");
    for (;;) {
      const about = await player.choice(["How is the farm?", "What is that odd sheep in your pen?", "Nothing, thank you."], "Ask Fred");
      if (about === 0) {
        await player.say("How is the farm?", "asking");
        await fred.say("Sheep, onions, and a roof that only leaks where I sleep. Could be worse. The sheep grow wool faster than I can get it off them, mind.");
      } else if (about === 1) {
        await player.say("What is that odd sheep in your pen?", "asking");
        await fred.say("Don't go near that one! That's no sheep. That's a shape-shifter, that is, wearing a sheep like a coat. It hungers, I tell you.", "scared");
        await player.say("It looks like a sheep to me. A badly stuffed one, maybe.", "confused");
        await fred.say("That's what it wants you to think! One day it'll stand up on its hind legs, and then where will we be? In the hills, that's where, with the chickens.", "scared");
      } else return;
    }
  });
}
