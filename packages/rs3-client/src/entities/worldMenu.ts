import type { PickResult, Rs3ThreeWorldRenderer } from "../../../rs3-render/src/world/Rs3ThreeWorldRenderer.ts";
import { MenuKind, type MenuEntry } from "../../../rs3-ui/src/hud/minimenu.ts";
import type { Aim } from "../../../rs3-ui/src/hud/pointer.ts";
import { shownId, type GameVars } from "../../../rs3-formats/src/morph.ts";
import { EXAMINE, IfEvent, type ClientPacket } from "../../../rs3-protocol/src/index.ts";
import type { Entities } from "./entities.ts";
import { Npc } from "./npc.ts";
import { Player } from "./player.ts";

interface PickedLoc { id: number; x: number; y: number; plane: number; type: number }
const LOC_COLOUR = "00ffff", ITEM_COLOUR = "ff9040", NPC_COLOUR = "ffff00", PLAYER_COLOUR = "ffffff";
const coloured = (colour: string, text: string) => `<col=${colour}>${text}</col>`;

/** Colour of a combat level: red for much stronger than the player, green for much weaker. */
export function levelColour(mine: number, theirs: number): string {
  const ahead = mine - theirs;
  if (ahead < -9) return "ff0000";
  if (ahead < -6) return "ff3000";
  if (ahead < -3) return "ff7000";
  if (ahead < 0) return "ffb000";
  if (ahead > 9) return "00ff00";
  if (ahead > 6) return "40ff00";
  if (ahead > 3) return "80ff00";
  if (ahead > 0) return "c0ff00";
  return "ffff00";
}
const withLevel = (name: string, mine: number, theirs: number) => (theirs > 0 ? `${name}${coloured(levelColour(mine, theirs), ` (level: ${theirs})`)}` : name);

/** The menu entries of an NPC in the game's order. Attacking one that is stronger than the player comes after walking (`low`). */
export function npcEntries(options: (string | null)[], { combatLevel, attackFirst }: { combatLevel: number; attackFirst: boolean }, mine: number): { first: number[]; low: number[] } {
  const all = options.flatMap((option, i) => (option ? [i] : [])), attacks = all.filter((i) => options[i]!.toLowerCase() === "attack"), others = all.filter((i) => !attacks.includes(i));
  if (combatLevel > mine) return { first: others, low: attacks };
  return { first: attackFirst ? [...attacks, ...others] : all, low: [] };
}

type Entries = { first: MenuEntry[]; low: MenuEntry[] };

/** Asks the world what is under a point of the screen and what can be done with it. */
export class WorldMenu {
  private readonly world: Rs3ThreeWorldRenderer;
  private readonly entities: Entities;
  private readonly vars: GameVars;
  private readonly send: (packet: ClientPacket) => void;

  constructor(world: Rs3ThreeWorldRenderer, entities: Entities, vars: GameVars, send: (packet: ClientPacket) => void) {
    this.world = world; this.entities = entities; this.vars = vars; this.send = send;
  }

  /** Everything at a point, nearest first. `first` goes above "Walk here" and `low` below it. */
  at(x: number, y: number, aim: Aim | null): Entries {
    return this.entriesAt(x, y, aim, this.world.pickAt(...this.pixelOf(x, y)));
  }

  /** As `at`, without waiting for the graphics card; null when it is still busy with the one before. */
  async atAsync(x: number, y: number, aim: Aim | null): Promise<Entries | null> {
    if (!this.world.pickAtAsync) return this.at(x, y, aim);
    const asked = this.world.pickAtAsync(...this.pixelOf(x, y));
    if (!asked) return null;
    const pick = await asked;
    return this.entriesAt(x, y, aim, pick);
  }

  private pixelOf(x: number, y: number): [number, number, number, number] {
    return [Math.floor(x * devicePixelRatio), Math.floor(y * devicePixelRatio), Math.floor(innerWidth * devicePixelRatio), Math.floor(innerHeight * devicePixelRatio)];
  }

  private entriesAt(x: number, y: number, aim: Aim | null, pick: PickResult): Entries {
    const first: MenuEntry[] = [], low: MenuEntry[] = [], { me } = this.entities, mine = me?.combatLevel ?? 0;
    const add = (entries: Entries) => { first.push(...entries.first); low.push(...entries.low); };
    const piles = new Set<string>(), locs = new Map<string, Entries>(), addLoc = (loc: PickedLoc) => { locs.set(`${loc.x},${loc.y},${loc.plane},${loc.type}`, this.locEntries(loc, aim)); };
    for (const { key } of this.world.actorsAt(x, y)) {
      const being = this.entities.get(key);
      if (being instanceof Npc && being.type) {
        const { index, combatLevel, options } = being, target = withLevel(coloured(NPC_COLOUR, being.name), mine, combatLevel);
        if (aim) {
          if (aim.on & IfEvent.OnNpc) first.push(this.useOn(aim, MenuKind.Npc, target, { type: "use_on_npc", component: aim.component, child: aim.child, item: aim.item, index }));
          continue;
        }
        const entry = (option: number): MenuEntry => ({ kind: MenuKind.Npc, verb: options[option] ?? "Examine", name: target, act: () => this.send({ type: "use_npc", index, option }) });
        const order = npcEntries(options, { combatLevel, attackFirst: !being.type.attackNotFirst }, mine);
        add({ first: order.first.map(entry), low: [...order.low, ...(being.examinable ? [EXAMINE] : [])].map(entry) });
      } else if (being instanceof Player) {
        if (being !== me) add(this.playerEntries(being, mine, aim));
      } else if (key.startsWith("item:")) {
        const pile = key.split(":")[1];
        if (!aim && !piles.has(pile)) add(this.itemEntries(pile));
        piles.add(pile);
      }
      else { const loc = this.entities.movingLocs.get(key); if (loc) addLoc(loc); }
    }
    if (pick?.kind === "loc") addLoc(pick);
    for (const entries of locs.values()) add(entries);
    return { first, low };
  }

  private useOn({ verb, name }: Aim, kind: number, target: string, packet: ClientPacket): MenuEntry {
    return { kind, verb, name: `${name} -> ${target}`, act: () => this.send(packet) };
  }

  private playerEntries(player: Player, mine: number, aim: Aim | null): Entries {
    const { who: { index }, name, combatLevel } = player, target = withLevel(coloured(PLAYER_COLOUR, name), mine, combatLevel);
    if (aim) return { first: aim.on & IfEvent.OnPlayer ? [this.useOn(aim, MenuKind.Player, target, { type: "use_on_player", component: aim.component, child: aim.child, item: aim.item, index })] : [], low: [] };
    const entries = (low: boolean) => this.entities.playerOptions.filter((o) => o.low === low)
      .map(({ option, text }): MenuEntry => ({ kind: MenuKind.Player, verb: text, name: target, act: () => this.send({ type: "use_player", index, option }) }));
    return { first: entries(false), low: entries(true) };
  }

  /** The whole pile, since the items below can hardly be pointed at. */
  private itemEntries(pile: string): Entries {
    const { groundItems } = this.entities;
    const entries = groundItems.pile(pile).map((item) => {
      const name = groundItems.type(item)?.name ?? "", target = coloured(ITEM_COLOUR, item.amount > 1 ? `${name} (${item.amount})` : name);
      const entry = (verb: string, option: number): MenuEntry => ({
        kind: MenuKind.Item, verb, name: target, act: () => this.send({ type: "use_ground_item", id: item.id, x: item.x, y: item.y, plane: item.plane, option }),
      });
      return { first: groundItems.options(item).flatMap((verb, i) => (verb ? [entry(verb, i)] : [])), low: [entry("Examine", EXAMINE)] };
    });
    return { first: entries.flatMap((e) => e.first), low: entries.flatMap((e) => e.low) };
  }

  private locEntries(pick: PickedLoc, aim: Aim | null): Entries {
    const placed = this.world.locInfo(pick), morph = placed?.morph, none = { first: [], low: [] };
    const info = morph ? morph.infos[shownId(morph, this.vars)] : placed;
    if (!info) return none;
    const target = coloured(LOC_COLOUR, info.name ?? ""), loc = { id: pick.id, x: pick.x, y: pick.y, level: pick.plane, shape: pick.type };
    if (aim) {
      if (!(aim.on & IfEvent.OnLoc) || !info.name) return none;
      const { component, child, item } = aim;
      return { first: [this.useOn(aim, MenuKind.Loc, target, { type: "use_on_loc", component, child, item, on: loc })], low: [] };
    }
    const entry = (verb: string, option: number): MenuEntry => ({ kind: MenuKind.Loc, verb, name: target, act: () => this.send({ type: "use_loc", ...loc, option }) });
    return { first: info.options.flatMap((verb, i) => (verb ? [entry(verb, i)] : [])), low: info.name ? [entry("Examine", EXAMINE)] : [] };
  }
}
