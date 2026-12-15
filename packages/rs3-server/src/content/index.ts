import fs from "node:fs";
import path from "node:path";
import { Content } from "../content.ts";
import { bigWindows } from "./bigWindows.ts";
import { covers } from "./covers.ts";
import { creation } from "./creation.ts";
import { death } from "./death/index.ts";
import { emotes } from "./emotes.ts";
import { films } from "./film.ts";
import { fort } from "./fortForinthry.ts";
import { gates } from "./gates.ts";
import { guidePanels } from "./guidePanel.ts";
import { itemSpawns } from "./itemSpawns.ts";
import { lamps } from "./lamps.ts";
import { lodestones } from "./lodestones.ts";
import { monsters } from "./monsters.ts";
import { patrols } from "./patrols.ts";
import { questBook } from "./questBook.ts";
import { session } from "./session.ts";
import { settings } from "./settings.ts";
import { shops } from "./shop.ts";
import { shyBirds } from "./shyBirds.ts";
import { songs } from "./songs.ts";
import { stiles } from "./stiles.ts";
import { skillGuide } from "./skillGuide.ts";
import { combatControls } from "./skills/combat.ts";
import { constitution } from "./skills/constitution.ts";
import { cooking } from "./skills/cooking.ts";
import { facilities } from "./skills/facilities.ts";
import { farming } from "./skills/farming.ts";
import { firemaking } from "./skills/firemaking.ts";
import { fishing } from "./skills/fishing.ts";
import { making } from "./skills/making.ts";
import { metal } from "./skills/metal.ts";
import { mill } from "./skills/mill.ts";
import { milking } from "./skills/milking.ts";
import { shearing } from "./skills/shearing.ts";
import { prayer } from "./skills/prayer.ts";
import { wellOfSouls } from "./skills/wellOfSouls.ts";
import { woodcutting } from "./skills/woodcutting.ts";
import { ritualSite } from "./skills/rituals.ts";
import { runecrafting } from "./skills/runecrafting.ts";
import { slayer } from "./skills/slayer.ts";
import { thieving } from "./skills/thieving.ts";
import { standard } from "./standard.ts";
import { trading } from "./trade.ts";
import { tutorial } from "./tutorial/index.ts";
import { inTutorial } from "./tutorial/progress.ts";
import { windows } from "./windows.ts";
import { worldMap } from "./worldMap.ts";

type Module = (game: Content) => void;

/**
 * Quests and NPCs need no line here: every file in these two folders is switched on, in the order of their names, quests
 * first. That is also the order in which a player is offered what several files have for the same thing.
 */
const FOLDERS = ["quests", "npcs"];
const FOUND = await Promise.all(FOLDERS.flatMap((folder) => fs.readdirSync(path.join(import.meta.dirname, folder)).filter((file) => file.endsWith(".ts")).sort()
  .map(async (file) => moduleOf(`${folder}/${file}`, await import(`./${folder}/${file}`)))));
/** What a file of these folders exports. What is wrong with one is told with its name: it stops the game for all the others. */
export function moduleOf(file: string, { default: write }: { default?: unknown }) {
  if (typeof write !== "function") throw new Error(`content/${file} has no default export that takes the game. What helps a quest goes in a folder of its own, e.g. quests/<quest>/`);
  return (game: Content) => {
    try { game.from(file, () => write(game)); } catch (e) { throw new Error(`content/${file}: ${(e as Error).message}`, { cause: e }); }
  };
}

/**
 * All content of the game. Add any other module here to switch it on (docs/CONTENT.md). With `skipCreation` new players do
 * not make a character first.
 */
export function allContent({ skipCreation = false } = {}): Content {
  const game = new Content(), add = (...modules: Module[]) => { for (const write of modules) game.from(write.name, () => write(game)); };
  game.from("creation", () => creation(game, skipCreation)); // first, so that its screen is there before all the panels
  add(standard, trading, shops, monsters, windows, bigWindows, questBook, lamps, emotes, settings, session, worldMap, lodestones, death);
  const onRead = game.from("guidePanels", () => guidePanels(game));
  game.from("skillGuide", () => skillGuide(game, onRead, inTutorial));
  add(combatControls, constitution, prayer, making, facilities, farming, metal, fishing, woodcutting, firemaking, cooking, runecrafting, thieving, slayer, wellOfSouls, ritualSite, mill, milking, shearing, itemSpawns, shyBirds, gates, covers, stiles, patrols, fort, songs, films);
  game.from("tutorial", () => tutorial(game, onRead));
  for (const write of FOUND) write(game);
  return game;
}
