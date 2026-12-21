# Quests: what can be played, and what is free to take

The quests a new player meets first: around Lumbridge, and the early ones of free players. How to write one: [QUEST-GUIDE.md](QUEST-GUIDE.md). How to claim one: [TEAMWORK.md](TEAMWORK.md#who-writes-where).

All facts of one quest: `node tools/quest.ts "<name>"`. All quests of free players (60 can be seen in the list): `node tools/quest.ts list free`. A quest that is not below can be taken just the same; add a row.

**Config** is the number for `game.quest`, **stages** the values of its variable for begun and done, **start** where it begins; all from the cache [C]. What happens in a quest is from the wiki's quick guides of December 2026. What the engine lacks for it was judged from them, not tried [I]. **Size** is a guess: S an afternoon's errand, M several places or a fight, L many scenes or a puzzle of its own.

**NPCs:** since 2026-12-13 nearly everybody stands in the world already ([NPC-GUIDE.md](NPC-GUIDE.md#1-look-it-up)); who does not is named below. Outside Lumbridge the places come from older lists, so compare them with the wiki.

## Playable

| Quest | Config | Stages | Start | File |
|---|---|---|---|---|
| Learning the Ropes | 535 | 4 to 98 | the tutorial island | `content/tutorial/` |
| Cook's Assistant | 257 | 1 to 2 | 3209,3215 Lumbridge Castle | `content/quests/cooksAssistant.ts` |
| The Restless Ghost | 27 | 1 to 5 | 3246,3205 Lumbridge church | `content/quests/restlessGhost.ts` |
| The Blood Pact | 335 | 10 to 60 | 3244,3198 Lumbridge graveyard | `content/quests/bloodPact.ts` |
| Goblin Diplomacy | 137 | 1 to 6 | 2957,3510 Goblin Village | `content/quests/goblinDiplomacy.ts`; played through by mouse. Left out on purpose: its two Treasure Hunter keys, as this game has no Treasure Hunter |
| Necromancy! | 493 | 5 to 70 | 3103,3312 the portal outside Draynor | `content/quests/necromancy.ts` ([what it is made of](mechanics/necromancy.md#the-quest-necromancy)) |
| Sheep Shearer (miniquest) | 173 | 1 to 21 | 3206,3290 Fred's farm | `content/quests/sheepShearer.ts`; shearing for everyone in `content/skills/shearing.ts`, Fred in `content/npcs/fred.ts` (mjreed1295-lab, 2026-12-14) |

## Good first ones

The engine has all they need, as far as known. Best first on top.

| Quest | Config | Stages | Start | Size | What there is to do besides talk | Claimed by, date, port |
|---|---|---|---|---|---|---|
| Witch's Potion (miniquest) | 178 | 1 to 3 | 2968,3206 Rimmington | S | Four ingredients, one from a rat; the cauldron changes at 2 | MatthewEpling, 2026-12-21, 8678 |
| Gunnar's Ground | 341 | 5 to 100 | 3099,3422 Barbarian Village | M | Nearly all talk; the NPCs and the village's sign change with varbits of their own; Jeffery (637) and one of the Gudruns (2866) to put down; needs Crafting 5 | |
| Imp Catcher | 72 | 1 to 2 | 3109,3148 floor 1 of the Wizards' Tower | M | Four imps in four places, one task each, in any order: nothing between begun and done, so the beads need variables of their own; a race around an altar | |
| Druidic Ritual | 111 | 2 to 8 | 2924,3484 Taverley | M | Three ingredients by odd ways: a spring in a cave, a walking plant (15107 to 15111, to put down), a fish | |
| Gertrude's Cat | 138 | 1 to 6 | 3151,3411 west of Varrock | M | Fluffs (759) comes and goes by the stage, and is to be put down; 7744 shows her at home from 5 on, and stands there already; the right crate is another one for each player (varbit 9677). The kitten has to follow its owner: `npc.follows`, and again when they come back | |

## Harder

| Quest | Config | Stages | Start | Size | What it needs | Claimed by, date, port |
|---|---|---|---|---|---|---|
| Ernest the Chicken | 15 | 1 to 3 | 3112,3329 Draynor Manor | M | The levers and doors below the manor, for each player by themselves: `walkThrough` opens a door for one | |
| Shield of Arrav | 63 | 1 to 7 | 3208,3494 Varrock Palace | M | Two gangs one after the other, a pickpocketing of its own, books to read | |
| Vampyre Slayer | 258 | 1 to 3 | 3097,3268 Draynor | M | Asks for 10 quest points, so others come first. A boss that comes back once, and stuns | |
| Swept Away | 20 | 5 to 50 | 3082,3297 Draynor | M | Three puzzles: animals into their pens, crates with wrong labels, a pattern | |
| The Knight's Sword | 261 | 1 to 7 | 2977,3342 Falador | M | Mining 10; a cupboard to open while nobody looks; blurite; a pie | |
| Priest in Peril | 276 | 1 to 60 | 3221,3472 Varrock | M | Two fights, a monument to study and a key to exchange, 25 pure essence to hand in | |
| Wolf Whistle | 324 | 5 to 35 | 2930,3448 Taverley | M | Making a pouch at an obelisk, two cutscenes | |
| Pirate's Treasure | 60 | 1 to 4 | 3049,3253 Port Sarim | M | Rum, which no shop in `shops.json` sells; the boat to Karamja; digging. The apron is at Thessalia's in Varrock | |
| What's Mine is Yours | 357 | 4 to 55 | 2959,3439 north of Falador | L | Smithing 5; enemies that come out of rocks; smithing things of its own; cutscenes | |
| Demon Slayer | 51 | 1 to 9 | 3250,3483 Varrock | L | Attack 12; three trials, a crypt full of cultists, a boss with a shield to stand in | |
| Rune Mysteries | 358 | 1 to 170 | 3101,3170 Wizards' Tower | L | Luring a whirl of magic into a beam, an organ to play, a window of questions | |

## Not yet: the engine lacks something

| Quest | Config | Start | What is missing |
|---|---|---|---|
| Myths of the White Lands | 74 | 3206,3243 Lumbridge | Sliding over ice until something stops you, and blocks that each player pushes for themselves |
| Stolen Hearts | 355 | 3094,3275 Draynor | An NPC that walks ahead and watches, a climb over roofs, scales in a window of their own |
| Archaeology 101 | 536 | 3363,3380 | The skill: digging, screening, restoring, relics |
| Three's Company (saga) | 416 | 3429,3700 | A requirement that is not decoded, as for 33 others ([CONTENT.md](CONTENT.md#test-it)) |

## What several of them wait for

In the order of how many quests it opens. Each is a task of its own, for someone who may change the engine. Shops are there since 2026-12-14: [CONTENT.md](CONTENT.md#shops).

1. **NPCs that walk ahead and look around**: Stolen Hearts. Coming along is there (`npc.follows`), but not yet a pet that is an item too, as the kitten of Gertrude's Cat.
2. **More than three places of one's own at a time** (`instances.ts`): the tiles in a projectile's packet would have to be larger.
3. **Objects that differ for one player** without a variable in the cache: Myths of the White Lands.
4. Animations, sounds and what they leave for most monsters: each quest with a fight finds those of its own enemy.
5. The special requirements of 34 quests (client script 7087).
