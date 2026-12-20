import { defaultLook } from "../../../rs3-formats/src/playerDesign.ts";
import { type LookSlot, type PlayerLook, WearSlot } from "../../../rs3-formats/src/playerLook.ts";
import type { ServerPacket } from "../../../rs3-protocol/src/index.ts";
import { NO_ITEM } from "./animation.ts";
import { Being } from "./being.ts";
import type { Configs } from "./configs.ts";

type LookPacket = Extract<ServerPacket, { type: "look" }>;
type Items = Configs["items"];

/**
 * What a player is made of: the kits of the body, with the items worn over them. An item can also hide the kits of up
 * to two other slots, as a helmet does with hair. Undefined while an item is not loaded yet.
 */
export function lookFrom({ female, kits, colours, worn }: Pick<LookPacket, "female" | "kits" | "colours" | "worn">, items: Pick<Items, "get">): PlayerLook | undefined {
  const slots: LookSlot[] = kits.map((kit) => (kit >= 0 ? { kit } : null));
  for (const [slot, item] of worn.entries()) {
    if (item < 0) continue;
    const type = items.get(item);
    if (type === undefined) return undefined;
    for (const hidden of [type?.wearpos2, type?.wearpos3]) if (hidden !== undefined && slots[hidden] && "kit" in slots[hidden]) slots[hidden] = null;
    slots[slot] = { item };
  }
  const [hair, body, legs, feet, skin] = colours;
  return { female, slots, colours: { hair, body, legs, feet, skin } };
}

export class Player extends Being {
  name = "";
  combatLevel = 3;
  private readonly configs: Configs;
  private readonly modelInfo: (model: string) => { bas: number } | null | undefined;
  private told: LookPacket | null = null;
  private look: PlayerLook = defaultLook();
  private bas = -1;
  /** the model key of `look`, made again only when the look changes */
  private usual: { of: PlayerLook; key: string } | null = null;

  constructor(index: number, x: number, y: number, plane: number, tickMs: number, configs: Configs, modelInfo: Player["modelInfo"]) {
    super({ npc: false, index }, x, y, plane, tickMs, configs);
    this.configs = configs; this.modelInfo = modelInfo;
  }

  /** The look as last told, for pictures of the player in the interface. */
  get currentLook() { return this.look; }

  dress(look: LookPacket) { this.told = look; this.name = look.name; this.combatLevel = look.combatLevel; }

  protected refresh() {
    const look = this.told && lookFrom(this.told, this.configs.items);
    if (look) { this.look = look; this.told = null; }
    if (this.usual?.of !== this.look) this.usual = { of: this.look, key: `player:${JSON.stringify(this.look)}` };
    const usual = this.usual.key, action = this.animator.playing;
    // some animations put something else in the hands, such as a pickaxe
    const held = action && (action.mainHand !== undefined || action.offHand !== undefined);
    this.model = held ? `player:${JSON.stringify(this.holding(action.mainHand, action.offHand))}` : usual;
    this.bas = this.modelInfo(usual)?.bas ?? this.bas;
    return this.configs.stances.get(this.stance >= 0 ? this.stance : this.bas);
  }

  private holding(mainHand?: number, offHand?: number): PlayerLook {
    const slots = [...this.look.slots];
    for (const [slot, item] of [[WearSlot.Weapon, mainHand], [WearSlot.Shield, offHand]] as const) if (item !== undefined) slots[slot] = item === NO_ITEM ? null : { item };
    return { ...this.look, slots };
  }
}
