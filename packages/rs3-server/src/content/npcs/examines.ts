import type { Content } from "../../content.ts";

/**
 * "Examine" for the NPCs who were written before their files brought one (docs/NPC-GUIDE.md part 4: every NPC file
 * brings a text in our own words, and without one "Examine" says the name), and for the animals, creatures and
 * landmarks a new player meets around Lumbridge and Draynor. The people's lines live here rather than in those
 * files because they are other authors' (docs/TEAMWORK.md); each can move into its NPC's file whenever that file is
 * next touched. The game's own examine texts are not in this repository (docs/SOURCES.md), so every line here is
 * ours. Who the people are: wiki "Hans" revision 37337256, "Wyson the gardener" revision 37313765,
 * "Cook (Lumbridge)" revision 37326806, "Father Aereck" revision 37341503, "Father Urhney" revision 37326803,
 * "Bob" revision 37313706, "Aggie" revision 37341561, "Millie Miller" and "Gillie Groats" as in their files.
 * The creatures and their numbers are the ones that stand there in data/rs3/spawns/ (captures.json, cache.json,
 * virtue.json); the places are wiki "Lumbridge" revision 37333702, "Draynor Manor" revision 37284006 and
 * "Lumbridge Swamp" revision 37148545. The locs: the stile and the spinning wheel as in content/stiles.ts and the
 * Sheep Shearer report, the mill's as in content/skills/mill.ts, the lodestone as in content/lodestones.ts, the
 * manor stairs and the sewer entrance as in data/rs3/wiki/passages.json.
 */
const HANS = 0, WYSON = 36, COOK = 278, AERECK = 456, URHNEY = 458, BOB = 519, AGGIE = 922, MILLIE = 3806, GILLIE = 3807;
/** The farmyard and the fields: Fred's ram and lambs (his sheep have theirs in content/skills/shearing.ts), the
 * chickens north of the castle, the cows and calves of the dairy farm, the ducks of the river. */
const RAM = 32641, LAMB = 32642, BLACK_LAMB = 32643, CHICKEN = [41, 1017], CHICK = 30870, COW = [81, 32644], CALF = 2310,
  DUCK = [46, 2693, 6113], DUCKLING = [2694, 6112], DRAKE = 6114, PIGLET = 2242, RABBIT = [1192, 26864],
  BUTTERFLY = [27034, 27035, 27036, 27106, 27136, 27138], GUARD_DOG = 14937;
/** What a new player fights, or runs from: the goblins east and west of Lumbridge, the rats and spiders, the imp,
 * and the swamp's frogs, fireflies and wisps. */
const GOBLIN = [8638, 11232, 11233, 11234, 11236, 11238, 11240, 11241, 12353, 12355, 12357], RAT = 47,
  GIANT_RAT = [12348, 20500, 20501], SPIDER = 61, GIANT_SPIDER = [12352, 20499], IMP = 708, SWAMP_FROG = 27733,
  FIREFLY = 24842, WISP = 15233;
/** Draynor: its crows, and the manor's tree, armour and skeleton, which are not as still as they look. */
const CROW = [1754, 1755, 1756, 2252, 4570, 4571], MANOR_TREE = 152, MANOR_ARMOUR = 9354, SKELETON = 3291;
/** Landmarks: Fred's stile and spinning wheel, the mill's hopper, lever, bin and wheat, Draynor's lodestone, the
 * manor's basement stairs and the sewer entrance. */
const STILE = 112215, SPINNING_WHEEL = 5707, HOPPER = 70034, LEVER = 2718, FLOUR_BIN = 36880, WHEAT = [15506, 15507, 15508],
  DRAYNOR_LODESTONE = 69833, MANOR_STAIRS = 47643, SEWER_ENTRANCE = 6434;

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

  game.examine("npc", RAM, "All horns and opinions. The shears stay away from this one.");
  game.examine("npc", LAMB, "Small, woolly and still growing into its legs.");
  game.examine("npc", BLACK_LAMB, "A lamb in a coat the colour of a moonless night.");
  game.examine("npc", CHICKEN, "It struts about the coop as if it owned the place. Perhaps it does.");
  game.examine("npc", CHICK, "A ball of yellow fluff with ambitions.");
  game.examine("npc", COW, "Placider than the farmers, and better fed than most of Lumbridge.");
  game.examine("npc", CALF, "It follows its mother and practises looking harmless.");
  game.examine("npc", DUCK, "It paddles the river as if the current were a rumour.");
  game.examine("npc", DUCKLING, "It keeps close behind its mother, paddling twice as fast.");
  game.examine("npc", DRAKE, "Green-headed and pleased with himself, as drakes are.");
  game.examine("npc", PIGLET, "It roots about Draynor's market looking for whatever fell.");
  game.examine("npc", RABBIT, "It sits very still, in case you have not noticed it.");
  game.examine("npc", BUTTERFLY, "It drifts from flower to flower, in no hurry at all.");
  game.examine("npc", GUARD_DOG, "Lumbridge's guard dog. It takes the job more seriously than the guards.");

  game.examine("npc", GOBLIN, "It eyes your pockets and does the sums badly.");
  game.examine("npc", RAT, "It has seen the inside of every wall in Draynor.");
  game.examine("npc", GIANT_RAT, "A rat grown bold on swamp air and other people's leavings.");
  game.examine("npc", SPIDER, "Eight legs, all of them patient.");
  game.examine("npc", GIANT_SPIDER, "Too many legs, and every one of them too long.");
  game.examine("npc", IMP, "It grins like it knows a joke at your expense. It probably does.");
  game.examine("npc", SWAMP_FROG, "It croaks at the swamp, and the swamp croaks back.");
  game.examine("npc", FIREFLY, "A small light with somewhere to be.");
  game.examine("npc", WISP, "A pale light over the swamp water. Following it is how stories start.");

  game.examine("npc", CROW, "It watches Draynor from above and keeps what it sees to itself.");
  game.examine("npc", MANOR_TREE, "The manor's trees have a reputation. This one is why.");
  game.examine("npc", MANOR_ARMOUR, "A suit of armour standing where nobody left it. Probably.");
  game.examine("npc", SKELETON, "Somebody's ancestor, up and about without permission.");

  game.examine("loc", STILE, "Steps over the fence, worn smooth by farmers and sheep-dodgers.");
  game.examine("loc", SPINNING_WHEEL, "Wool goes in, balls of wool come out, patience is spent either way.");
  game.examine("loc", HOPPER, "Wheat goes in the top. What comes out below is the mill's business.");
  game.examine("loc", LEVER, "The mill's lever. Pull it and the stones get to work.");
  game.examine("loc", FLOUR_BIN, "Where the flour lands, and where cooks come to collect it.");
  game.examine("loc", WHEAT, "Golden wheat, swaying over the field by the mill.");
  game.examine("loc", DRAYNOR_LODESTONE, "Draynor's lodestone, humming faintly with everywhere else.");
  game.examine("loc", MANOR_STAIRS, "Stairs down into the manor's basement. The dark down there is not empty.");
  game.examine("loc", SEWER_ENTRANCE, "A grate into Draynor's sewers. The smell arrives before you do.");
}
