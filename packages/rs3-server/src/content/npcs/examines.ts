import type { Content } from "../../content.ts";

/**
 * "Examine" for the NPCs who were written before their files brought one (docs/NPC-GUIDE.md part 4: every NPC file
 * brings a text in our own words, and without one "Examine" says the name). The lines live here rather than in those
 * files because they are other authors' (docs/TEAMWORK.md); each can move into its NPC's file whenever that file is
 * next touched. Who they are: wiki "Hans" revision 37337256, "Wyson the gardener" revision 37313765,
 * "Cook (Lumbridge)" revision 37326806, "Father Aereck" revision 37341503, "Father Urhney" revision 37326803,
 * "Bob" revision 37313706, "Aggie" revision 37341561, "Millie Miller" and "Gillie Groats" as in their files.
 * The words are ours.
 */
const HANS = 0, WYSON = 36, COOK = 278, AERECK = 456, URHNEY = 458, BOB = 519, AGGIE = 922, MILLIE = 3806, GILLIE = 3807;

export default function examines(game: Content) {
  game.examine("npc", HANS, "He has walked this courtyard so often that the stones know his boots.");
  game.examine("npc", WYSON, "Falador Park's head gardener. Woe betide whoever steps on his grass.");
  game.examine("npc", COOK, "The Duke's cook, with the look of a man one missing egg from disaster.");
  game.examine("npc", AERECK, "Lumbridge's priest: cheerful by day, and keeping the church door shut by night.");
  game.examine("npc", URHNEY, "A priest who moved to a swamp for the quiet, and still gets visitors.");
  game.examine("npc", BOB, "Bob of the brilliant axes. He can tell a woodcutter by their hands.");
  game.examine("npc", AGGIE, "Draynor's dye-maker, with a cauldron on the boil and every colour under her fingernails.");
  game.examine("npc", MILLIE, "She runs the mill, and wears a fine dusting of its flour.");
  game.examine("npc", GILLIE, "She milks the Lumbridge cows, and knows every one of them by name.");
}
