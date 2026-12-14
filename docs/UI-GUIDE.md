# Working on the interface

For someone who has never seen this project and is asked to bring a window, menu or HUD part to life. Read parts 1 to 3, then your brief in part 6. Look the rest up when you need it. [CONTENT.md](CONTENT.md) is about the server's side of the game, ADR-0008 about why the engine is as it is.

Run everything from the repository's root. [C] means seen in the cache or a capture, [I] our guess, [U] unknown.

## 1. The rule

**The interface is the game's own.** Windows, buttons, texts, fonts, icons and layout come from the cache: interfaces (index 3), scripts (index 12), sprites (8), fonts and definitions. We run them. We never rebuild a window.

Why: the cache has the real thing, down to every pixel and every rule, such as which tabs are locked. A copy made by hand is wrong in a hundred small ways, and has to be thrown away when the real one works.

You are breaking the rule when you:

- write HTML, CSS or an `<input>` (the page has one canvas for the interface, and that is all);
- draw a box, a line, a text or a button in our own code, or put its place, size or colour in a constant;
- type over a text or a list that a script, config enum, struct or database row of the cache already has;
- make a script command answer something special for one window (`if (group === 517)`).

Fine: a **script command** that any script can use, a **component type** that the live client also draws itself (minimap, compass, world map), and server code that says what is open and which values things have.

## 2. From packet to pixel

```
server: packages/rs3-server/src          client: packages/rs3-ui/src, unless another package is named
content/*.ts  what a click does          (both) rs3-protocol/src/packets.ts   every packet
bank.ts       a window's own rules                    |
screen.ts     what is open        --->   hud/hud.ts   receive(): opens, sets, runs scripts
panels.ts     the panels at login                     |
vars.ts       player variables           cs2vm.ts     runs the cache's scripts (CS2)
                                         hud/*Commands.ts   what each script command does
                                                      |  changes components
                                         hud/painter.ts, fonts, pictures, modelsView   draw them
                                         rs3-client/src/gameInterface.ts   canvas, mouse, keys, minimap
```

Words: an **interface** (or group) is one window or part of one, e.g. 517 `bank`. A **component** in it is written `517:201`. Scripts can make **children** in a component, written `517:201,4`. **Hooks** are scripts that hang on a component for an event: `load`, `op` (a menu option was picked), `click`, `drag`, `timer`, `vartransmit` (a variable changed), `invtransmit` (a container changed).

| The server | The client's scripts |
|---|---|
| opens and closes interfaces (`if_open`, `if_close`), also those inside one that closes | build the rows, tabs and buttons in them |
| keeps player variables: **varps**, and **varbits**, which are some bits of a varp | read them, and draw again when they change |
| says which menu options and drags a component takes (`if_events`) | say what the options are called |
| sends containers (backpack, bank) | show, sort and filter the items |
| runs a script with arguments where the live game does | open most panels of the ribbon, drop-downs, search boxes, scrolling, window moving |
| decides what a click does (`if_button`) | keep **varcs**, client variables; those the cache marks as kept are saved through the server (`keep_varcs`) |

So first ask: does the client do this alone? A click whose script does everything needs no server code. `tools/try-ui.ts` (part 4) tells you in seconds.

The game screen is interface **1477** (`toplevel_v2`). Windows hang in it in three ways:

- **Panels** (backpack, skills, friends): opened at login by `PANELS` in `panels.ts`, hidden until the player clicks the ribbon (1431). The scripts show and hide them.
- **Big windows** (settings, quests, achievements, grand exchange): one frame, interface 1448 in `1477:750`, with up to five interfaces in it and tabs above. All are in config enum 7699; `node tools/inspect-ui.ts windows` lists them. Opened with `screen.openWindow(number, ...groups)`.
- **Windows of their own** (bank, dialogue, make-x, lodestones): opened in a place of 1477. The usual places are in `Place` in `screen.ts`.

Where to look in `packages/rs3-ui/src/hud/`:

| File | For |
|---|---|
| `hud.ts` | packets, opening and closing, hooks, layout, the 20 ms cycle |
| `componentCommands.ts` | `cc_*` and `if_*`: anything about a component |
| `gameCommands.ts` | items, skills, quests, achievements, options, answers to dialogues |
| `valueCommands.ts` | texts, sums, dates, the database |
| `targetCommands.ts` | the panel about who you fight |
| `absentCommands.ts` | **stubs**: friends, clans, grand exchange and so on answer "nothing there". Making one real means taking it out of here |
| `configs.ts`, `database.ts`, `achievements.ts`, `playerState.ts`, `vars.ts` | the data behind the commands |
| `pointer.ts`, `minimenu.ts`, `lists.ts`, `textInput.ts` | mouse and options, right-click menu, drop-down lists, text boxes |
| `painter.ts`, `models.ts`, `modelsView.ts`, `pictures.ts`, `fonts.ts`, `styles.ts` | drawing |

One folder up are the machine that runs the scripts (`cs2vm.ts`, `scriptEngine.ts`), the components (`scriptComponents.ts`) and what scripts read from the cache (`scriptConfig.ts`). A command is defined once; defining it again is an error. The `lobby*` files, `staticLobby.ts` and `entry.ts` are the old lobby work, which the game does not use.

**What is a click.** The button has to come up on the component where it went down, or on the world when it went down there; anything else does nothing (`Mouse`, `GameInterface.clicked`) [I]. A component keeps its click when scripts make it anew or put something over it in between, as the number field in the bank does with 517:115. A field that scripts have in a window is opened by the server with `dialogue.askNumberIn`, and while one is open typed signs press no shortcuts.

**The walk marker and the flag.** A click on the world, the minimap, a loc, an NPC, a player or an item shows at once a flag on the minimap and a square on the ground (`entities/destination.ts` in the client) [C]. The server corrects them with `map_flag` (`mapFlag.ts`):

- It answers on the tick that handles the click, with the tile where the walk really ends and what was clicked on; it clears both in the tick of the last step, just before the positions, and at once for who is there already [M].
- If the answer names another tile or thing than the square is under, the square shrinks there and a new one grows on the server's tile; also if the server's level is more than 1049 units higher or lower there [C].
- The square is cache model 140162, which script op `setwalkmarker` chooses: the game's own setting "Walk Markers" (varbit 47455, varp 9451 bit 0, on for new accounts) gives -1 for nothing, and the flag stays [C].
- It is multiplied by 240,224,133 for a tile or player, 240,200,0 for an NPC, 19,232,220 for a loc, 224,166,90 for an item; lies 25 units above the ground, tilted as one plane through the ground at the corners of its middle tile; grows in 100 ms, shrinks in 200 ms; and under a large thing is as wide as its shorter side, or 1.25 times that when it is more than 1.5 times longer than wide [C].
- Colour on the Lumbridge bridge: ours (254, 247, 174) in the middle of the line, the live game (254, 252, 188) [M].
- UNRESOLVED: whether the flag moves when the NPC that was clicked on walks on, and whether walks that scripts begin have one. Ours does neither; the flag goes when the script begins.

## 3. Recipe: bring a window to life

The example in *italics* is the achievements window, which was done this way; what it found "today" is from before that.

1. **Find its number.** `node tools/inspect-ui.ts find achievement interface`. The cache has the game's own names for nearly everything. For big windows use `windows`. *Window 22 with four tabs: 1852 and 1857, 1851, 755, 1329.*
2. **See what happens today.** `node tools/try-ui.ts list=1465` lists what can be clicked in an interface, `click=...` clicks it with our real server. *`click=1431:0,5 click=1433:6,1`: the frame appears, empty. The client asked; the server did nothing.*
3. **See how the live game opens it.** `node tools/inspect-ui.ts opened 1218` prints the ticks of a capture around the opening: what was clicked, which variables, events and scripts came. Copy that order. If no capture has it, take a window of the same kind as the example and mark what you assumed with [I]. Captures are not in the repository: without one of your own leave this step out. *No capture has 22, but 15 (skill guide) and 9 (settings) open the same way.*
4. **Open it without writing code.** `node tools/try-ui.ts window=22,1852,1857`, or `modal=<place>,<group>`. Errors name the missing commands and the scripts that led there.
5. **List what else it will need.** `node tools/inspect-ui.ts needs 1852 1857 1851 755 1329`. An error only shows the first gap of a script; this shows all. *Eight commands: `achievement_findcategory`, `findnext`, `getcategorycount` ...*
6. **Write the missing commands** in the `*Commands.ts` file of their subject. Find out what they take and give from the scripts that use them: `uses command achievement_findcategory`, then `script 15331`. Values pushed before the command are its arguments; the `pop_` after it takes the answer. *In `gameCommands.ts`:*
   ```ts
   from("achievement_findnext", 0, () => found.shift() ?? -1); // takes 0 numbers, gives one
   ```
   `from(name, count, fn)` is enough for most. `set` gives you the VM, for texts or several answers (arguments come off the stack last first). `both` makes the `cc_` and the `if_` version. Read data of the cache through `cache`: what is not loaded yet pauses the script and runs the command again later, so **read everything before you change anything**.
7. **Write the server part** in a module in `packages/rs3-server/src/content/`, switched on in `content/index.ts`:
   - Open: set the variables first (for a big window the varbit `WINDOW_NUMBER` and the one with its tab), then `screen.openWindow` or `screen.openModal`.
   - Close: some windows take the keys for themselves when they load (script 8841 with a number and 1). When Esc does nothing after yours went, add it to `TAKES_KEYS` in `screen.ts`. The ribbon's gear over an open window was another way to lose Esc: `giveEscBack` there.
   - Allow: `screen.events(component, bits, from, to)`. Options that a component has in the cache work without it. Children that scripts make, and drags, do not. When a button that a script made does nothing, this is usually missing.
   - React: `game.onButton(component, (player, { child, item, option }) => ...)`. One handler per component; if another module has it, put the choice there. The client can send anything, so check that the item is still there and that the number makes sense.
   - Drag: `game.onDrag(component, (player, from, to) => ...)`, with `IfEvent.DragTarget` and the drag depth in the events.
   - Ask: `await player.askNumber(...)` or `askText`, inside `player.start(...)`.
8. **What goes by itself.** Scrolling, drop-downs, text boxes, hover, sliders and filters are the cache's scripts with `pointer.ts`, `lists.ts` and `textInput.ts`. If one does not work, a hook or command is wrong for *all* windows: fix it there.
9. **What must stay.** Varps, varbits and varcs that the cache marks as kept are saved by `vars.ts`. You do nothing, but do test it: change something, leave, come back.
10. **Closing.** Things in the window beside a modal one (1477:786) show only because `Screen.start` runs script 139: it has the game screen look again whenever something opens or closes. Big windows and modals close with their cross, Esc and walking off; a window with a cross of its own needs a handler for that. Anything opened with plain `screen.open` stays until you close it.
11. **Look at it** with `tools/use-ui.ts`, in two sizes. *Everything opened without an error, and every list said 0 / 0: there is no achievement 0, and the loop stopped there. No errors does not mean right. Compare with something you know: "0 / 23" beside "completing all Easy Tasks (0/23)".*
12. **Write a test** (part 7) and bring the docs up to date.

## 4. Looking things up

Three tools. The first two need no browser or running server, and any number of people can use them at once.

**`tools/inspect-ui.ts`** reads the cache. Where it wants a number, the game's name works too.

| Command | What you get |
|---|---|
| `find <regex> [kind] [--all]` | names. Kinds: component, identkit, category, row, table, enum, interface, container, loc, npc, item, param, quest, animation, sprite, struct, varc, varp, achievement, font, stylesheet, varbit, script |
| `interface <group> [child...]` | the tree: names, sizes, options, events, hooks and what they listen to |
| `script <id>...` | a script with names beside the numbers; `<-- missing` and `<-- stub` mark commands we lack |
| `uses <kind> <x>` | who uses a `script`, `command`, `varp`, `varbit`, `varc`, or any `number` (a component as `1422:55`, or the number of an enum or struct). Takes 15 seconds |
| `varbit`, `varp`, `varc <x>` | which bits of which variable, and the other way round; for a varp or varbit also every NPC and loc that it changes, with the values |
| `enum`, `struct`, `row`, `table <x>` | the definitions |
| `windows` | all big windows with tabs and interfaces, and the frames of all panels |
| `needs <group>... [--within 4]` | commands we lack, with the way there from a hook |
| `opened <group> [--capture file]` | the live game's packets around the opening, from a capture of your own |

```
$ node tools/inspect-ui.ts find worldmap interface
interface  698  worldmap_v2_upsell
interface  1421  worldmap_v2
interface  1422  worldmap_v2_ui
...
$ node tools/inspect-ui.ts varbit 45189
varbit 45189 bank_customop  bits 0 to 3 of  varp 8958 bank_extra
$ node tools/inspect-ui.ts interface bank 93
interface 517 bank  341 components
517:93  default_op_1  layer  [0,0 30x30 modes 0100]  events=0x2  options=["Select"]  op=8903(-2147483645)  ...
$ node tools/inspect-ui.ts uses varp bank_used_slots
uses of varp bank_used_slots
script 1497  script1497(obj obj0, int int1): int  at  53, 73, 76, 79
...
component 517:201 bank__bank_inv  hears it
```

How to read it: big negative arguments of hooks stand for something at the time of the event; -2147483645 is the component itself, -2147483643 its child number, and `filled` in `hud.ts` has them all. `modes` say how x, y, width and height are meant ([interfaces.md](formats/interfaces.md)). `push_var var(0:n)` is a varp, `var(2:n)` a varc. What commands mean is in [cs2.md](formats/cs2.md).

`needs` follows calls and hooks on paper, so it says too much: a few scripts lead to half the game. Believe what is one or two steps from a hook. `try-ui.ts` shows what really runs.

Names of scripts and their arguments come from RSProx's folder on this machine (`~/.rsprox/caches/clientscripts`), names of script commands from `data/rs3/cs2-opcodes-952.json`. RSProx's are other people's work: use them, do not copy the lists into the repository. All other names are in the cache itself, index 67; `tools/ui/cache.ts` reads them.

**`tools/try-ui.ts`** runs our server and the interface in one process, with a player past the tutorial in Lumbridge. Steps: `click=<component>[,child][/option]`, `list=<group>`, `window=`, `modal=`, `varbit=`, `varp=`, `varc=`, `script=`. The player walks nowhere and there is no world, so it is for windows only.

```
$ node tools/try-ui.ts click=1465:11/1
--- click=1465:11/1
  client: if_button component=1465:11 toplevel_v2_minimap__world_map child=65535 item=-1 option=1
  no handler (game.onButton) for: 1465:11 option 1
```

"No handler" comes only when nobody has the component. If the client sent something and no `server:` line follows, a handler is there but ignores this child or option.

**`tools/use-ui.ts`** plays in a real headless browser and takes pictures. Give yourself a port and your own folders, so that you disturb nobody (Git Bash):

```bash
export RS3_CLIENT_DIR=$(pwd -W)/.local/scratch/me/client RS3_PLAYERS_DIR=$(pwd -W)/.local/scratch/me/players RS3_PORT=8260 RS3_SPAWN=3234,3214,0
node scripts/build-client.mjs
node packages/rs3-server/src/main.ts &     # keep its pid; with RS3_SPAWN new players skip the creation screen
node tools/use-ui.ts "http://localhost:8260/?name=tester" .local/scratch/me/shots "wait 1431:0,5" "sleep 6000" "click 1431:0,5" "click 1433:15" "sleep 2500" "pic settings"
```

Build again after a change in `rs3-ui` or `rs3-client`; start the server again after one in `rs3-server`. In the page `rs3.ui.hud` is the interface: `"js rs3.ui.hud.vars.getBit(19001)"` prints a varbit.

## 5. Worked example: the bank

From booth to closed window, in `packages/rs3-server/src/bank.ts` unless another file is named. The line numbers (2026-12-12) drift; the names do not.

1. `content/standard.ts:96` calls `bankContent(game)`. Lines 39 and 40: the option "Bank" of any NPC or object runs `openBank`.
2. `openBank` (26) sends the container with `bank.sendAll()`: packet `items`, container 95. `closeGaps` sets varp 8971 to the number of slots in use. The scripts show no slots beyond that: without it the bank looks empty.
3. `screen.openOver(BANK, Place.bank, ...)` (32) puts 517 in `1477:728` and takes away the windows beside it with script 8862 (`ALLOW_WINDOW` in `screen.ts`).
4. `screen.events(BANK_SLOTS, CLICK_AND_DRAG, 0, 1920)` (33): the slots are children that scripts make, so their ten options and the dragging have to be allowed.
5. On the client `Hud.receive` in `hud.ts` gets `if_open`, reads group 517 and runs its `load` hooks. These make the slots, tabs and buttons. `517:201` listens to the container and to varp 8971, so it draws itself again whenever the server sends either.
6. A right click on an item: `pointer.ts` collects the options, `minimenu.ts` shows them in the game's own menu, interface 1322. Picking "Withdraw-X" sends `if_button` with component 517:201, the slot as child, the item and option 6.
7. `world.ts`, case `if_button`, checks that 517 is open for this player and calls the handler (47). That checks that the item is still in the slot. `player.askNumber("Enter amount:")` (55) opens the game's own question: 1469 in 1418:2, with 1418 over the chat in 1477:795 [C: script 1364]. The amount goes to varp 111, where the scripts read it for the menu.
8. Dragging one slot onto another sends `drag`; `game.onDrag` (61) swaps the two. The quantity buttons (42) set varbit 45189, the note button (43) varp 160. The scripts listen to both and light up the right button.
9. Closing: the cross (41), Esc or walking off. `closeAt` in `screen.ts` sends `if_close`, runs the bank's own clean-up script 9299 and brings the other windows back.
10. Tests: "the bank gives notes ..." in `packages/rs3-server/test/world.test.ts`, "a click on the bank that comes too late ..." in `hostile.test.ts`.

For a big window read `content/bigWindows.ts`, and `content/settings.ts` for what is in one; for one with a loader interface `content/skillGuide.ts`.

## 6. Where things stand, and a brief for each

As of 2026-12-13, measured with `try-ui.ts` (by a click, or opened by hand with `window=` or `modal=`) and `needs`. "Fills" means: its scripts run to the end without an error. It does not mean that what it shows is right.

| Window | Interface | Opened by | Today | Missing commands | Server work |
|---|---|---|---|---|---|
| Login screen | 744, as a root of its own without a server (`rs3-client/src/login.ts`, `loginCommands.ts`) | the page; log out by 1433:86 or 1433:69 | works; unused parts are hidden | authenticator, account recovery, Steam | none known |
| Backpack, worn, skills, prayers, emotes | 1473, 1464, 1466, 1458, 590 | ribbon 1431:0, children 7, 8, 6, 9, 23 | opens, fills | none near | all buttons but item slots, skills and the 22 free emotes (`content/emotes.ts`) |
| Account summary, quest list, music, notes, drops, tracker | 1656, 190, 1416, 1417, 1678, 1854 | 1431:0: 13, 13/3, 22, 22/3, 27, 31 | opens, fills | none near | all buttons |
| Film of pictures | 1197 in 1477:789 | content, `film(player, id)` | works: `film2d.ts` of the client draws into the component of type 27 that script 17562 makes ([formats/films.md](formats/films.md)) | none | which quests play one; whether it may be skipped |
| Abilities | 1617 with 1460, 1452, 1461, 1219, 1883 | 1431:0,10 | opens, fills | none near | nearly all |
| Combat settings | 1503 | 1431:0,12 | opens, fills | none near | its buttons |
| Friends, friends chat, clan, group | 550, 1427, 1110, 1519 | 1431:0: 17, 18/2, 18/3, 18/4 | opens, empty | `friend_*`, `clan_*`, `activeclan*`, `player_group_*` | all, with new packets |
| Familiar | [U] | 1431:0,30 | nothing appears | [U] | open it |
| Minigames (18) | 1344; panel 1661 | 1431:0,13/4 | nothing appears; 1344 fills by hand | none | open it |
| Settings (9) | 365, 1426, 1444, 187+429, 567 | 1433:15 | works, not every control; the graphics tab (1426) is claimed by mjreed1295-lab, 2026-12-14, and now works for the options in G | none near | some kinds of control |
| Edit mode | 1475 | 1433:22 | works | none near | none known |
| Adventure guide (3) | 870, 1628 | 1319:46 or 1433:6,0 | opens after the tutorial; achievement data is fetched as one index so the guide can fill | none that matter | paths, rewards |
| Skill guide (15) | 1218, 1217 | 1466:7 | works | none | none known |
| Achievements (22) | 1852+1857, 1851, 755, 1329 | 1433:6,1 | opens; lists, search and score work | `achievement_find*`, `get*count` | favourites, tracking |
| Quests (17) | 1783+1500 | 1433:6,2 | overview and journal of every quest (`content/questBook.ts`) | none near | the filter, the arrows |
| Bestiary (21) | 753 | 1433:6,3 | opens, fills | `openurlraw` | kill counts |
| Customisations (1) | 1311, 1843; tab 1 [U] | 1431:0,0 and 1433:6,4 | opens from the menu; tab 2 misses `db_filter_column` | `cc_npc_setcustom*` | all |
| "Are you sure?" | 847 in 1477:781 | "Rub" of a lamp for one skill | works (`confirm` in `content/confirm.ts`: script 3959; yes 847:22, no 847:13) | R13 T640 | the box to tick (847:2 to 847:4, 847:23) |
| Shop | 1265 in 1477:781 | "Trade" of an NPC | works (`content/shop.ts`, [CONTENT.md](CONTENT.md#shops)) | none near | Help (`1265:48`), dragging; 1594, another kind of shop |
| Marketplace (7) | 1494, 1498, 853, 828 | 1431:0,4 and 1433:6,5 | opens from the menu, with errors | `store_*`, `shop_*` | leave it, it is not the shop of an NPC |
| Plugins (13) | 1586, 1604; panel 1623 | 1433:6,6; 1431:0,48 | window opens by `openBigWindow`, panel opens | `plugin*` | leave it |
| Grand exchange (5) | 105+107+651+1666, 1638, 1719+1721+1720, 707 | clerk or booth | never; fills by hand | `stockmarket_*`, `oc_find*`, `resume_countdialog_long` | all |
| Powers (2) | 1450, 1456, 1459, 1207, 1880, 1457, each with 1454 and 1436 | [U] | never; fills by hand | none near | all |
| Loadout (16) | 1474+1463+1462 | 1464:20,1 | no handler; fills by hand | none near | open, bonuses |
| RuneMetrics (8) | 1681, 1733, 1679; panels 1588, 1732 | 1465:27/1 to /3 | panel opens | `telemetry_get_*` | all |
| Death | 1626, 1483, 720 | Death, 1464:20,4097; a grave; the hourglass | works (`content/death/`); the server sends the worth of each thing, also on every tab | none near | the tab for dangerous PvP |
| Calendar (14) | 1284 | 1465:32 | no handler; not tried since `if_createnested` is there | [U] | open, events |
| Group (20), group ironman (19) | 1524+1528; 1648, 1640, 1652 | [U] | never; 1648 ends in an error | `player_group_*` | all |
| Bank | 517 | booth, banker | works | none near | tabs, presets, placeholders |
| Well of Souls (talents) | 1222 in 1477:772 | "Manage" of loc 127273 | works (`content/skills/wellOfSouls.ts`, `talents.ts`): script 17733 draws it, the chosen node is varps 11092 and 11093 | none near | what the talents do |
| Ritual site | 1224 in 1477:772; 1661 with 1223, 1171 with 1225 | "Place focus" of the pedestal 127375; coming into the room | works (`content/skills/rituals.ts`, `rituals.ts`, [mechanics/rituals.md](mechanics/rituals.md)): the chosen focus is varp 11181 | `targetmode_active`, `targetmode_cancel` | all rituals but one |
| Trade | 335 with 336 and 449; 334 | "Trade with" on a player, or the line in the chat | works (`content/trade.ts`) | none near | prices, pouch, loans |
| World map | 1421, 1422 | 1465:11/1 | works: map, overview, key, search, links, lodestones | none near | markers |
| Skybox and filters | 623 | 1465:11/4 [I] | never; not started | [U] | all (brief Q) |
| Lodestones | 1092, 1612 | 1465:34, the map | works | none near | quick charges; the four that are built (brief E) |
| Action bar | 1430; more bars 1670 to 1673 | always | slots work | none near | menu, bars, lock, dragging |
| Chat | 137, 1467, 1472, 1471, 1470, 464, 1529, 182 | always | public chat | `chatphrase_*`, `chatcat_*` | filters, channels |

The briefs. *Done when* comes on top of the checklist in part 7.

**A. The opener for all big windows: done, but for some buttons.** `content/bigWindows.ts`. `openBigWindow(player, number, tab?)` opens a window on a tab, or on the one that was open last; `openFromMenu` does it for a button of the menu behind Esc; `onWindowOpened(number, (player, tab) => ...)` is the place for events, variables and scripts that a window needs when it opens. Numbers and tabs are data: child of `1433:6` → enum 13320 → enum 13321 → number; child of `1431:0` → enum 13319 → 13321 → number. Number → struct in enum 7699 → tabs (params 3448 to 3453) → interfaces (params 3456, 3461, 3466, 3471, 3476). Each window has its own varbit for the open tab; script 441 has the list. Still to do: the buttons outside the menu (`1431:0` children 0 and 4, `1464:20,1`, `1465:27`, `1465:32`) do not call it yet. *Done when* each of those opens its window.

**B. Achievements.** Formats and progress are done (`achievementType.ts`, `achievements.ts`); so are the searches, the lists and the score. `achievement_findcategory`, `findsubcat`, `findparents` and `findgraced` give a count, then `achievement_findnext` gives one at a time and -1 at the end [C: script 15331]. Achievement 0 does not exist, so never count up until one is missing. Field 6 is a day number; the three with a day to come make the category "Grace" [I]. To find out: the events of the list in 1851, favourites and tracking (1857, panel 1854). *Done when* the totals fit the cache (Skills 1,144; Area Tasks 672) and finishing one moves them.

**C. Quest list and journal.** List 190 (panel) and 1783, journal 1500, "quest complete" 1244. Script 4021 sets the title, 4017 the number of lines, varp 3936 is the open quest, varbit 14868 the tab. `content/questBook.ts` has both views, the offer (1500:400) and the end of a quest. Quest configs, progress and points work (`quest_*`). A click on quest n is `190:7,n` or `1783:20,n`. Option 1 is the overview and 2 the journal for a quest that is not started; once started or finished it is the other way round [C: script 2162]. Option 3 is the map hint. The lines of a journal are server text and not in the cache; a capture has those of "Learning the Ropes". The overview fills itself (script 4011) when varc 699 has the config id; varc 2554 is the text of the requirements. While a quest is offered varps 118 and 1225 (varbit 3260, the active quest) have its number and `1500:423` is hidden; script 4039 [list, quest, 1] makes the active one white in a list, 0 gives it the colour of its state [C]. The popup of an achievement (script 14708) says "Step Complete!" for what is in the adventure guide, database table 394, itself or by its quest, and has that table's words and picture; everything else is "Achievement Complete!" and is told of in the chat too. DERIVED: all eleven recorded ones fit. To find out: the filter `1783:4` and the arrows 1500:10, 13, 416, 419 (varps 8357 on).

**D. World map.** The largest one. Split it along the order below.
- *Interface.* `1421:0` is the map itself, content type 1400. `1422:38` is the overview (type 1401) and `1422:3` the line of text (1406). The 2026-12-13 capture shows the server replacing the game view with 1421 in `1477:32`, then opening 1422 as a modal in `1477:846` [C]. Varcs 674 and 622 locate the player and focus. On close the server removes 1422, runs 8105, clears the map and its coordinates, and restores the game view. The open and close handlers are in `content/worldMap.ts`.
- *Scripts.* 1369 `worldmap_init` calls 343, which does the work. 2045 is the timer that places arrows and labels, 1372 zooms, 295 and 300 make labels, 1839 the key list, 1373 the overview, 1766 and 1866 the search, 1382 and 1603 hear keys. Commands: `needs 1422 --within 3`, then `uses command worldmap_setmap` and so on. Focus is varc 622, zoom varc 172, arrows varcs 623 to 630. Script 10420 makes `1477:38` hear the mouse wheel.
- *Data.* Index 23 has five groups [C]. **Group 0**: 778 maps. Name and title (each ends in a 0), origin (u32: plane, x, y as in scripts), background colour (u32), u8 1 when `worldmap_getmap` finds it, zoom in percent (u8), u8 [U], u8 count, then 17 bytes for each area: plane and eight u16, the source rectangle followed by the display rectangle. The surface is map 28 `main` with 34 areas; enum 708 is the list of maps to choose from. **Group 4**: for each map a u32 length and a PNG. The surface PNG is 3008 × 3200, the size of its display bounds. **South is at the top.** Data on tiles of two colours follows the PNG. All of it and how the map is drawn: [mapicons.md](formats/mapicons.md#how-the-world-map-is-drawn). **Group 2**: a small PNG of each map. **Group 1**: lists by map square [U]. **Group 3**: 5,271 files of three bytes, colours [U].
- *Icons and names.* World Map icons come from location records in index 41 and static placements in index 42. Map element definitions and filtering are documented in [mapicons.md](formats/mapicons.md#9-world-map-placements-9521). Key list: enums 1805 (data), 1806 (category names), 8351, 8586 (from map element category to its key entry), structs `worldmap_key_*`. Icon packs: the enums `worldmap_key_*_sprite_lookup`.
- *Tooltips.* The painter records each visible icon's bounds and original map element id. The hover handler anchors script 7590 to those bounds in `1422:4`. The script reads `mec_category`, `mec_param`, and the player's state and opens the game's own tooltip, 1486. Varbit 14112 is the Legend setting that hides icon tooltips.
- *Clicks on icons.* An element's first option (op 10) is a script of its category, which the client finds by name in index 12 and runs (`WorldMapPictures.options`). Dungeon links and the question for a lodestone are nothing but that: no server code. What it is and how links light up: [mapicons.md](formats/mapicons.md#what-the-mouse-does-on-the-world-map).
- *Overview.* The client draws the red box and hears the clicks itself, there is no script for them [C]: `drawOverview`, `lookInOverview`.
- *Left.* Markers (`1465:11/2` clears them in the live game). The scripts build the key and draw the player arrow. `worldMapCommands.ts` holds the shared map view used by the controls and painter.
- *Done when* it opens on the player, pans, zooms with wheel and buttons, shows icons and names, switches to a dungeon, the key list filters, and it closes with the cross and Esc.

**E. Lodestones: done, but for quick charges and four stones.** `content/lodestones.ts`; `tutorial/lumbridge.ts` has the first teleport of all and shares its looks. Lodestones have numbers, 1 to 34 [C]: number → tile of its middle in enum 9962, tile → name in enum 5726, name → button of 1092 by the same place in enums 14305 and 13483. Which variable says that one works: script 13702 (varbits 28 to 40 for most; two are quests). Varbit 41 is the last one, which names the second option of the home button (script 5841).
- *From the map.* A click runs script 11280, which shows 1612 in `1422:77` and puts as many children in `1612:11` as the number; "Yes" sends that child [C]. No recording has the click, so what the server does then is [I]: the same as for 1092. It closes the map and looks for itself whether the stone works.
- *The teleport.* Ticks and graphics are of a recording [C]: gone after 17, then nobody sees the player until their client has loaded the place (`arrived`), then they get up and step off to the south. The tutorial's first one is another, with its own music. Walking off, or being attacked before that, ends it, and none begins in a fight [I]. "Quick Teleport" is an ordinary one, as nobody can have charges.
- *Making one work* is the option "Activate" of the loc in the world [C]; graphic and sound are the same at both recorded stones, Varrock and Draynor, and each has a film of the camera, once [C]. The other stones have no film: where their cameras stand is UNRESOLVED. Bandit Camp and Lunar Isle come with their quests.
- *Left.* Charges (`1092:61`, varbit 28623, animation 36968 by its name), and the stones of Menaphos, Anachronia, Fort Forinthry and Wendlewick, which are built or come with a story: they teleport once their varbit is set. The villages of other seasons (31, 32, 34) have no button, as in the live game in December.

**F. Minimap options.** `1465:11` has World Map, Clear your marker, World Select, Skybox and Filter Settings, High Contrast; `1465:27` RuneMetrics; `1465:32` the calendar. The shape is varbit 60446: 1 is round, which new accounts get and which also has interface 1319 in `1465:7` (`ROUND_MAP` in `content/settings.ts`). Drawing: `minimap.ts` in the client, by the rules in [mapicons.md](formats/mapicons.md#5-drawing-on-the-minimap). *Done when* each option does its thing in both shapes, or says that we do not have it.

**G. Settings.** `content/settings.ts` handles checkboxes and lists whose state is one varbit. The live game also allows clicks on `365:13` (pages), `365:17` (links) and `365:20` (children 0 to 300, 3001 to 3058, 3561 to 3663, and 3201 to 3452 for dragging: sliders [I]) [C: the capture of 2026-12-12 15:10]. We do not; begin there. Pages are enum 14569 → database rows. Variables: varps 8172 to 8175. Graphics, keys, sound: 1426, 1444, 187+429. *Done when* every control on every page changes something that is still there after logging in again, or the docs list it as not there.

The graphics tab (1426) is empty in the cache, as the live client draws it itself ([interfaces.md](formats/interfaces.md)), so the client draws its own controls over the tab's place (`graphicsPanel.ts`, `graphicsSettings.ts` in the client; `graphics.ts` in the renderer). What works: the presets Minimum, Low, Medium, High and Ultra, and by hand draw distance, shadows and their quality, anti-aliasing, water detail, ambient occlusion, bloom and game render scaling. Names and the preset table are the live game's (wiki "Graphics settings" revision 37338236); a choice applies at once, is kept on this computer, and an option chosen by hand makes the preset Custom, as there. Ultra is the picture the renderer always drew. Not there: the Ultra+ preset and auto setup, and the options this renderer has no lever for — brightness, remove roofs, VSync, foreground/background FPS caps, interface scaling, cursor scale and custom cursors, loading screens, lighting detail, textures, particle quality, anisotropic filtering, volumetric lighting, default player models, ground decoration, terrain blending, depth of field, smooth camera fade, tree canopy fade, screen sizing, SSAO and FXAA (anti-aliasing is MSAA at every step), and water refraction and caustics as steps of their own (water mirrors from High detail up). UNRESOLVED: what the live game's anti-aliasing qualities are in samples and its shadow qualities in texels; ours are chosen so Ultra is today's picture.

**H. Skill guides.** Scripts and database do all of it, for all skills. Left: compare each with the live game, the members filter `1218:271`, and links from other windows (varc 1753 is the skill, script 5682 shows it). *Done when* all 29 open from 1466 and show their unlocks.

**I. Bank.** Part 5 has what works. Left: tabs (varbits 45143 `bank_tab2` to 45154 `bank_tab13`), search, placeholders, presets (`517:67` to `517:86`; containers 706, 707 and on are `share_preset_*`, what they share is [U]), PIN (13, 14, 759), deposit box (11). The captures have only a plain opening (`opened 517`). *Done when* each is kept after logging in again, and no click can make or lose an item (`hostile.test.ts`).

**J. Grand exchange.** Window 5. The scripts ask the client for each offer: `stockmarket_getoffertype`, `getofferitem`, `getofferprice`, `getoffercount`, `getoffercompletedcount`, `getoffercompletedgold`, `isofferempty`, `isofferfinished`, `isofferadding`. So we need a packet per offer and a place for them in `playerState.ts`; one command is a stub now. Item search: `oc_find` and `oc_findnext`, like the search in B. Collecting 109 and 651, history 1638, sets 1719. Prices: [U], the cache has none but the shop value. *Done when* an offer can be placed, seen, cancelled and collected, and coins and items always add up.

**K. Friends and chat channels.** 550, 1427, 1110, 1519. Nearly all commands are stubs or missing, so the lists are empty. Needs packets for friends (name, world, rank), for members of a channel, and for the chat filters (`chat_getfilter_*`, `chat_setfilter`). Adding a friend asks for the name in the game's own box (`uses command friend_add`: script 112). Begin with friends and private messages (182). *Done when* two browsers can befriend, see each other come and go, and talk in private.

**L. Action bar and ability books.** 1430, slots `1430:66` and every 13th from there (`ACTION_SLOTS`). Books: 1460 melee, 1452 ranged, 1461 magic, 1219 necromancy, 1883 defence. `autoBar.ts` fills the bar; what abilities do belongs to combat. Left for the interface: dragging from a book to a slot (the events in `panels.ts` allow it), choosing a bar (`1430:258` to `1430:261`), the menu `1430:256`, the lock `1430:270`, and tooltips 1451 and 638. *Done when* a bar set up by hand is the same after logging in again.

**M. Worn equipment, stats, loadout.** `1464:20,1` should open window 16: 1474 backpack, 1463 stats, 1462 worn. `1464:20,4097` is "Items Kept On Death", `1464:20,4353` the tool belt. To find out: where 1463 gets its numbers (`interface 1463`, then `uses`). What players call loadouts are the bank's presets (brief I). *Done when* putting something on changes the stats at once, and they fit the item.

**N. Tooltips and right-click menus.** The line at the mouse and the menu work (`minimenu.ts`, 1322; script 12834 opens it). Tooltips of components are made by scripts from the hook `mouserepeat`, e.g. 8799. Left: compare delay, colours and place at the edge of the screen with the live game. *Done when* tooltips of the ribbon, items and abilities stay on the screen in both sizes.

**O. Moving and resizing windows, edit mode.** Works through `content/windows.ts` and 1475. Left: every window at 1280x720 and at a large size, the saved layouts (`1475:48`), the padlock (varbit 19925). *Done when* a layout is the same after logging in again, also in a browser of another size.

**P. Chat tabs.** Windows 18 to 25 of the game screen. Tabs, filters and buttons are children, their events are in `panels.ts`. Left: moving a tab into a window of its own, the filters for game, public and private, coloured time stamps, broadcasts. *Done when* a filter hides its lines, and a moved tab is still there after logging in again.

**Q. Skybox and filters.** For later. The player picks a sky and a colour filter for the whole world, whatever the place. Window 623 belongs to it; on the world map button (`1465:11`) it is the option "Skybox/Filters", the fourth in its list [C]. Enum 15005 names the skies: Clear skybox, Dusk, Dawn, Midday, Throne and so on [C]; scripts 2875, 2876 and 5910 hold the window's texts, among them an advanced part that edits a sky's values and can apply them on login [C]. To find out: how a name leads to an environment, and whether the client does it alone or the server answers with `environment_override`. The renderer needs a second `EnvState` over the square's ([lighting.md](formats/lighting.md) §4.13). Until then mind that retail pictures may have been taken with a sky of this setting. *Done when* each sky looks like the live game's at the same spot, "Clear skybox" gives the square's own light back, and the choice is still there after a reload.

## 7. Checking

- **Pictures.** `use-ui.ts` with `--size 1600x900` and `--size 1280x720`, with the round and the square minimap. Read the console lines it prints. `tools/shot.ts` takes a single picture. Compare with the live game.
- **Replay.** `node tools/replay-capture.ts` lets our client see a capture instead of our server ([captures.md](formats/captures.md)): the live game's values in our interface.
- **Tests.** `packages/rs3-ui/test/hud.test.ts` shows how to run a real interface in a test. For the server, `packages/rs3-server/test/island.ts` makes a world where a test joins, clicks and reads what was sent; see `windows.test.ts`. Clicks that should not work go in `hostile.test.ts`. Run one with `node --test packages/rs3-ui/test/hud.test.ts`, then `npm test` and `npm run typecheck`. Skip a test when the local cache is not there, as the others do.

Mistakes made so far:

| What went wrong | Instead |
|---|---|
| A lookalike in HTML | part 1 |
| A number taken from an old wiki or another client | `find` it and look at it; numbers change between builds |
| A command that answers 0 to silence an error | the window then quietly shows wrong things. Find out, or put it in `absentCommands.ts` with the reason |
| A command that leaves arguments on the stack, or gives the wrong number of answers | another command fails later with "stack underflow". Count in the disassembly |
| Counting up ids until one is missing | ids have gaps |
| Opening a window before its variables are set | it draws itself for the old ones |
| Closing an interface without its clean-up scripts | `opened` shows what else comes; for big windows `closeWindow` in `screen.ts` does it |
| Believing one capture | it shows one player's choices. Take what a new account gets |
| Trusting old docs | ARCHITECTURE and PROTOCOL partly describe an older setup, `packets.ts` and the code are right |

Done means:

- [ ] it opens, works and closes as in the live game: cross, Esc, walking off
- [ ] no console errors, and no missing command that a player can reach, unless the docs say why
- [ ] right in both sizes, with the round and the square minimap, and when the browser is resized while it is open
- [ ] what the player changed is there after logging in again
- [ ] clicks on things that are gone, or not allowed, do nothing
- [ ] no HTML, no places, sizes, colours or texts of our own
- [ ] a focused test; typecheck and all tests pass
- [ ] docs: the table above, and CONTENT.md or a format doc when you learned something
- [ ] no player names, chat or dialogue from captures, and no account names, in tracked files
- [ ] only your own processes stopped, by their pid

## 8. Side by side with others

- One person per brief, after A is done. D, J and K touch few shared lines. L touches combat: ask who has it.
- **Hot files:** `gameCommands.ts`, `componentCommands.ts`, `panels.ts`, `packets.ts`, `content/index.ts`, `content/standard.ts`. Read again right before you edit, change few lines, do not reformat. More than a few commands on one subject go in a file of their own, as `targetCommands.ts`, with one line in `hudCommands.ts`.
- **Packets:** one person at a time changes `packets.ts`. A changed layout raises `PROTOCOL_VERSION`, and then every client has to be built again.
- **Your own of everything:** a port (look with `netstat -ano | grep LISTENING`), `RS3_PLAYERS_DIR`, `RS3_CLIENT_DIR`, a folder in `.local/scratch/`. Never touch `.local/players`: those are real characters.
- Only one headless browser runs at a time; `use-ui.ts` and `shot.ts` wait for each other. `try-ui.ts` waits for nobody.
- Captures stay on the machine they were made on. Never send their content, or anything about the person you work for, to a website.
- Do not commit, push or stash unless you were asked to. Say in the pull request what you changed, what you checked and how, and what is open.
