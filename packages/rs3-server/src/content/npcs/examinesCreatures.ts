import type { Content } from "../../content.ts";

/**
 * "Examine" for the generic creatures a player meets all over the world, wave one of a longer list: the names with
 * the most placements in data/rs3/spawns/ first, every number that stands under each name, so a goblin is a goblin
 * wherever it is met. The game's own examine texts are not in this repository (docs/SOURCES.md), so every line
 * here is ours (docs/NPC-GUIDE.md part 4). People, named characters and the creatures of one place are not here;
 * they come in later waves, by region. Dragons are split by colour, as their tempers differ; the jadinkos and the
 * spiritual warriors, mages and rangers likewise keep a line each. The last table is the rest of the numbers of
 * names whose first numbers already have a line in content/npcs/examines.ts or content/skills/shearing.ts, with
 * the same words, so no variant is left saying only its name.
 */
/** [the numbers that stand under the name, what "Examine" says] */
const CREATURES: [number[], string][] = [
  [[73, 74, 75, 76, 4392, 4393, 4394, 5293, 5294, 5295, 5296, 5297, 5298, 5300, 5303, 5304, 5305, 5306, 5307, 5308, 5309, 5311, 5312, 5313, 5314, 5315, 5316, 5318, 5319, 5320, 5321, 5322, 5328, 5329, 5330, 5331, 5375, 5376, 5377, 5378, 5379, 5380, 5393, 6099, 6100, 20912, 20913, 20914, 20915, 20916, 20917, 20918, 20919, 20920, 20921, 20922, 20923, 30375, 30377, 30378], "It shambles as if its feet had somewhere better to be, years ago."], // Zombie
  [[1052], "A ghost gone hungry and wrong, out in the swamp mist."], // Ghast
  [[131, 5445, 5449, 5450, 5451, 8690, 8691, 8692], "It waddles with great dignity and greater secrets."], // Penguin
  [[8149, 8150, 8151, 8152, 8153, 8154, 8155, 8156, 8157, 8158, 8159, 8160, 8161, 8162, 8163, 14339], "Death did not get it out of its armour, so it kept walking in it."], // Armoured zombie
  [[62, 1478, 6376, 6377, 16883], "It strings its webs between the jungle trees."], // Jungle spider
  [[132, 1463, 4344, 4363], "It has your measure and is deciding what to steal first."], // Monkey
  [[49, 6210, 22487, 29357], "A hound out of the dark places, with fire in its throat."], // Hellhound
  [[2782], "A patch of dark that moves when nothing casts it."], // Shadow
  [[7610, 7611, 7612, 7691, 7692, 7693, 7694, 7699, 7700, 7701, 7702, 14084, 14086, 14088, 14090, 14092, 14094, 14096, 14098, 22553, 22555, 22557, 22558, 22559, 22560, 22563, 22565, 22566, 22567, 22568], "Morytania's tax collectors, with wings and no mercy."], // Vyrewatch
  [[128, 1479, 4343], "It slides through the grass, minding its own business. Mind yours."], // Snake
  [[1615, 22496, 29342], "It came through a crack in the world and liked the view."], // Abyssal demon
  [[103, 104, 491, 4387, 4388, 5342, 5343, 5344, 5345, 5346, 5347, 5348, 5349, 5350, 5351, 5352, 5369, 5370, 5371, 6094, 6095, 6096, 6097, 6098, 30357, 30359, 30360, 30383], "It drifts through the world it left, and resents the furniture."], // Ghost
  [[2265], "It walks where the Abyss leaks into the world."], // Abyssal walker
  [[107, 1477, 4402, 4403], "Tail up, claws out, and no interest in negotiation."], // Scorpion
  [[115, 374, 2801, 3419, 3451, 8658, 9184, 9185, 26902, 26904], "Large, hungry and not particular about the menu."], // Ogre
  [[78, 3711], "A bat grown huge in the caves, wings like sails."], // Giant bat
  [[95, 96, 97, 4413, 4414], "White as the snow it hunts in, and quieter."], // White wolf
  [[4352], "The jungle made this, and the jungle can keep it."], // Jungle horror
  [[2685, 2686, 2687, 2688, 6275, 13100, 13246], "Bigger than a goblin, meaner than a goblin, proud of both."], // Hobgoblin
  [[1465, 1466, 1467], "Death did not improve its manners."], // Monkey Zombie
  [[1227, 1232], "A great snail of the Myre, slow and slimy and unbothered."], // Myre Blamish Snail
  [[112, 1587, 1588, 1681, 4688, 4706], "Green with moss and old as the hills it lives in."], // Moss giant
  [[502, 503, 504, 505, 5353, 5354, 5355, 5356, 5357, 5358], "It has been dead a long time and holds a grudge about it."], // Undead one
  [[1961, 1962, 1963, 1964, 6753, 6754, 6755, 6756], "Wrapped, dried and thoroughly annoyed at being woken."], // Mummy
  [[63], "Red means deadly, and this one means it twice."], // Deadly red spider
  [[17144], "It bounces about the Ascension dungeon, all legs and teeth."], // Rorarius
  [[5361, 9054], "It rises from the water in a rage of spray."], // Waterfiend
  [[1832, 5750], "It lives in the caves and glows faintly about it."], // Cave bug
  [[7500], "A little beetle of the desert tombs."], // Small scarab
  [[1338, 1339, 1340, 1341, 1342, 1343, 2455, 2456, 2887], "It comes out of the sea caves with teeth first."], // Dagannoth
  [[93, 1973, 5341, 5359], "Somebody was very tall once. The bones kept the height and lost the manners."], // Giant skeleton
  [[110, 1582, 1585, 1586], "A giant that lives in the fire and dresses for it."], // Fire giant
  [[2783, 26243, 29346], "It lives where the light gives up, and it can tell you are there."], // Dark beast
  [[839, 6050, 6051], "Lean from the desert, and always listening for prey."], // Desert wolf
  [[1994], "It trots the desert edges, waiting for something to fall."], // Jackal
  [[5085], "A red butterfly, drifting over the flowers."], // Ruby harvest
  [[140], "Whatever was in there left. The rest stayed to make trouble."], // Soulless
  [[1637, 1638, 1639, 1640, 1641, 1642, 7459, 7460, 8599], "It wobbles towards you, and that is threat enough."], // Jelly
  [[412], "It flutters out at dusk, hunting by ear."], // Bat
  [[28782], "All claws and temper, straight out of the Abyss."], // Abyssal savage
  [[977], "It scuttles about the temple, blessed and unbothered."], // Blessed spider
  [[17145], "It throws its blades and catches them, showing off."], // Gladius
  [[82, 4694, 4695, 4696, 4697, 6101], "Lesser is a relative term. It is still a demon."], // Lesser demon
  [[1976], "A dog-shaped shadow with teeth where the dark is thickest."], // Shadow Hound
  [[6944, 7228, 7229, 7230, 7231, 7232, 7233, 7234, 7235, 7236], "Small, quick and already learning the family trade."], // Baby monkey
  [[146, 450, 451, 1322, 1323, 1324, 1400, 2726, 2727, 9717], "It screams over the harbour and steals what it can."], // Gull
  [[6219, 6229, 6255, 6277], "A warrior's spirit, still fighting its god's war."], // Spiritual warrior
  [[6221, 6231, 6257, 6278], "A mage's spirit, still casting for its god."], // Spiritual mage
  [[28781, 29351], "A beast of the Abyss, built wrong in every direction."], // Abyssal beast
  [[83, 4698, 4699, 4700, 4701], "Greater, and keen that you should notice."], // Greater demon
  [[117, 4689, 4690, 4691, 4692, 4693], "Big, slow and strong enough that slow hardly matters."], // Hill giant
  [[1993, 6779], "It lies in the river like a log with teeth."], // Crocodile
  [[7158], "One of the stronghold's endless cockroaches."], // Cockroach drone
  [[2263], "It fastens on and drinks. Do not let it."], // Abyssal leech
  [[2837, 2838, 2839, 2840, 2841, 2842, 5629, 5630, 5631, 5632, 5633, 5634, 5635, 5636, 5637, 5638, 5639, 5640, 5641, 5642, 5644, 5646, 5647, 5649, 5650, 5651, 5653, 5655, 5656, 5657, 5658, 5659, 5660, 5661, 5662, 5664, 5665], "It died at sea and never quite came ashore."], // Zombie pirate
  [[1633, 1634, 1635, 1636, 6216], "A fiend made of fire, looking for something to share it with."], // Pyrefiend
  [[3406, 7716, 9066], "Cold to the bone, and keen to pass it on."], // Icefiend
  [[1106, 1107, 1108, 1109, 1110, 1111, 1112, 1138, 15075, 15076, 15077, 15078, 15079, 15080], "It comes down from the mountain when it is hungry."], // Mountain troll
  [[1475, 1476], "It watches from the branch, ready to be elsewhere."], // Bird
  [[84, 4702, 4703, 4704, 4705, 20583, 20584, 20586], "Black as a coal cellar, and twice as welcoming."], // Black demon
  [[1456, 1457, 1458], "It shoots from the trees and laughs about it."], // Monkey Archer
  [[1665, 6212, 6213], "By day a neighbour, by night this. Mind the teeth."], // Werewolf
  [[3512, 3513, 3522, 3523, 3524, 3525, 7613, 7622, 7623, 7624, 7625, 14072], "Young for a vampyre, old enough to be dangerous."], // Vampyre Juvinate
  [[1558, 1951, 1952, 1953, 1954, 1955, 1956, 6052], "A wolf of the frozen north, grey as the ice is white."], // Ice wolf
  [[4347], "It whines over the swamp, looking for blood."], // Giant mosquito
  [[17147], "Shielded and patient, it waits for your mistake."], // Scutarius
  [[134], "Small, quiet and venomous. Watch where you put your feet."], // Poison spider
  [[6220, 6230, 6256, 6276], "A ranger's spirit, still loosing arrows for its god."], // Spiritual ranger
  [[21994], "It is named for what it does, and it does it well."], // Ripper Demon
  [[1874], "It waits in the sand for something warm to pass."], // Desert snake
  [[13145, 13146, 13147, 13148, 13149, 13150, 13151, 13152, 13153], "It feeds on the dead of the jungle floor."], // Carrion jadinko
  [[48], "A plump jungle bird, prized by hunters and leeches alike."], // Oomlie bird
  [[7012, 7014], "A jungle cat-thing, quick and hard to corner."], // Pawya
  [[1219], "It waits in the water for something warm to wade in."], // Leech
  [[55, 4681, 4682, 4683, 4684], "Blue as deep water, and just as cold to meet."], // Blue dragon
  [[2807, 2808], "It suns itself on the rocks and darts from shadows."], // Small lizard
  [[1623, 1626, 1627, 1628, 1629], "It takes a special leaf on the spear to hurt this one."], // Turoth
  [[4381, 4382, 4383], "Tall, thin and hooded, like death out for a stroll."], // Ankou
  [[5082], "A dark butterfly, out where the trees grow strange."], // Black warlock
  [[1618, 1619, 6215, 22486], "All eyes and appetite, out of the Slayer Tower."], // Bloodveld
  [[1229, 1234], "Ochre-shelled and slow, grazing the Myre's edges."], // Ochre Blamish Snail
  [[113, 3449, 3450, 6268, 26900, 26901], "A jungle ogre, at home where the trees close in."], // Jogre
  [[5251, 5252], "It rides the locusts of the desert, spear in hand."], // Locust rider
  [[2264], "It guards the Abyss's doorstep, and you are on it."], // Abyssal guardian
  [[7159], "It works the stronghold's tunnels and bites what interrupts."], // Cockroach worker
  [[13133, 13134, 13135, 13136, 13137, 13138, 13139, 13140, 13141], "It hunts the jungle pools, quick in the water."], // Aquatic jadinko
  [[4355], "It waits in the dark of the caves, listening for footsteps."], // Cave horror
  [[5523, 5527], "She guards the troll young and the troll stores alike."], // Ice troll female
  [[21135], "Adamant scales, and a hoard it has no intention of sharing."], // Adamant dragon
  [[840], "A desert beast with a smell that arrives before it does."], // Ugthanki
  [[5250], "It casts from the tombs, and the scarabs answer."], // Scarab mage
  [[1624], "A whirl of dust and teeth out of the desert."], // Dust devil
  [[8832], "The rock itself, up and walking the caverns."], // Living rock protector
  [[13603, 13604, 13605, 13606, 13607], "Full of rum and fight, in that order."], // 'Rum'-pumped crab
  [[25286], "Some things are better left undescribed. This is one."], // Unspeakable horror
  [[941, 4677, 4678, 4679, 4680], "Green as the Wilderness scrub it hunts over."], // Green dragon
  [[7010], "Spiked, shy and worth a fortune to the right hunter."], // Grenwall
  [[1831], "It oozes. That is the whole of its plan, and it works."], // Cave slime
  [[6917, 7285, 7286, 7287, 7288], "A tiny lizard, quick as a blink."], // Baby gecko
  [[1610], "Stone by day in the tower, and not stone enough when it moves."], // Gargoyle
  [[1240], "One of the shadows of Morytania, and not the friendly sort."], // Loar Shadow
  [[116, 4291, 4292, 6078, 6079, 6080, 6081, 6269, 6270], "One eye, and it is looking at you."], // Cyclops
  [[22007], "A mountain of hair and tusk, out of the frozen north."], // Acheron mammoth
  [[18621, 18622], "It fell out of the sky one day and stayed to fight about it."], // Airut
  [[1591], "Iron-scaled, iron-tempered, and breathing fire over both."], // Iron dragon
  [[1593, 1594], "No master, no manners, and a pack somewhere behind it."], // Wild dog
  [[13109, 13110, 13111, 13112, 13113, 13114, 13115, 13116, 13117, 13118], "The common sort, if anything in that jungle is common."], // Common jadinko
  [[1218, 22531], "It haunts the edges of graveyards, waiting for what others leave."], // Ghoul
  [[4404, 4406], "Half man, half bull, all temper."], // Minotaur
  [[4527, 4528, 4529, 4530, 4531, 4532, 4533], "It comes off the ice in the night, and the Fremennik lock their doors."], // Suqah
  [[109], "It lives in the pit and owns everything that falls in."], // Pit Scorpion
  [[105, 1195], "It stands up to look at you, which is never a good sign."], // Grizzly bear
  [[6379], "An ant the size of a dog, busy about the colony."], // Giant ant worker
  [[1829], "A frog grown grand on swamp flies."], // Big frog
];

/** The remaining numbers of names already begun elsewhere, with their line repeated. */
const REST: [number[], string][] = [
  [[2682, 2977, 2978, 2979, 4396, 4415, 30329, 30330, 30331, 30332, 30333, 30334, 30335, 30336, 30338], "It has seen the inside of every wall in Draynor."], // Rat, the other numbers
  [[4261, 4262, 4263, 4264, 4265, 4266, 4267, 4268, 4269, 4270, 4271, 4272, 4273, 4274, 4275, 4276, 4407, 4408, 4409, 4410, 4411, 4412, 4479, 4481, 4482, 4483, 4484, 4485, 4486, 4487, 4488, 4489, 4491, 4492, 4499, 6125, 6126, 6279, 6280, 6281, 6282, 6283, 6405, 6406, 6407, 6408, 6409, 6410, 6416, 6417, 6418, 6419, 6420, 6421, 6427, 6428, 6429, 6430, 6431, 6432, 6438, 6439, 6440, 6441, 6442, 6443, 6449, 6450, 6451, 6452, 6453, 6454, 6458, 6459, 6460, 6461, 6462, 6463, 6464, 6465, 8637, 11235, 11237, 11239, 12354, 12356, 13095, 13097, 13247, 13248, 13249, 13250], "It eyes your pockets and does the sums badly."], // Goblin, the other numbers
  [[90, 91, 92, 1471, 2036, 2037, 4384, 4385, 4386, 5332, 5333, 5334, 5335, 5336, 5337, 5338, 5339, 5340, 5365, 5366, 5367, 5368, 5381, 5386, 5392, 5422, 6091, 6092, 6093, 6764, 6765, 6766, 6767, 6768, 7921, 22481, 30368, 30369], "Somebody's ancestor, up and about without permission."], // Skeleton, the other numbers
  [[681, 1211, 1212, 2266], "A pale light over the swamp water. Following it is how stories start."], // Will o' the wisp, the other numbers
  [[1004, 1221, 1473, 4401], "Eight legs, all of them patient."], // Spider, the other numbers
  [[153, 154, 155, 156, 157, 23913], "It drifts from flower to flower, in no hurry at all."], // Butterfly, the other numbers
  [[1193, 1194, 1404, 4447, 4448, 5829, 7125, 7126, 7127, 26662, 26841, 26842], "It sits very still, in case you have not noticed it."], // Rabbit, the other numbers
  [[59, 60, 4400], "Too many legs, and every one of them too long."], // Giant spider, the other numbers
  [[1401, 1402, 2313, 2314, 2315, 3290, 11256, 11257, 15051, 15052, 15053, 15054, 22101], "It struts about the coop as if it owned the place. Perhaps it does."], // Chicken, the other numbers
  [[86, 87, 446, 2091, 4395, 4922, 4923, 4924, 4926, 4927, 4944, 8828, 8829], "A rat grown bold on swamp air and other people's leavings."], // Giant rat, the other numbers
  [[6211, 31389], "It grins like it knows a joke at your expense. It probably does."], // Imp, the other numbers
  [[3309, 14997, 14998, 14999], "Placider than the farmers, and better fed than most of Lumbridge."], // Cow, the other numbers
  [[3310, 5164, 22655, 26655], "Round, white and ready for the shears."], // Sheep, the other numbers
];

export default function examinesCreatures(game: Content) {
  for (const [ids, line] of [...CREATURES, ...REST]) game.examine("npc", ids, line);
}
