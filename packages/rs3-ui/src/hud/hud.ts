import type { Cs2OpcodeTable } from "../../../rs3-formats/src/cs2.ts";
import { decodeInterfaceComponent, INTERFACE_INDEX, LISTENERS, type InterfaceComponent } from "../../../rs3-formats/src/interfaceComponent.ts";
import type { GamePacket, ServerPacket } from "../../../rs3-protocol/src/index.ts";
import { DataNotLoaded } from "../cs2vm.ts";
import { placeComponent, spaces, type Rect } from "../layout.ts";
import type { Groups, Hook } from "../scriptComponents.ts";
import { createMachine } from "../scriptEngine.ts";
import { PARAM_CONFIG_GROUP } from "../paramType.ts";
import type { Changes } from "./changes.ts";
import type { PlayerLook } from "../../../rs3-formats/src/playerLook.ts";
import type { ChatHistory } from "./chat.ts";
import { hudCommands } from "./hudCommands.ts";
import { LoadedCache, type CacheSource } from "./loadedCache.ts";
import { Lists } from "./lists.ts";
import type { Login } from "./loginCommands.ts";
import type { Minimenu } from "./minimenu.ts";
import type { ClientOptions } from "./options.ts";
import { PlayerState } from "./playerState.ts";
import { Pointer } from "./pointer.ts";
import { STYLE_NONE, Styles } from "./styles.ts";
import { TARGET_PANEL, TARGET_SCRIPT, type Target } from "./targetCommands.ts";
import { TextInput } from "./textInput.ts";
import { CLIENT, PLAYER, VAR_GROUPS, Vars } from "./vars.ts";
import { WorldMap } from "./worldMapCommands.ts";

/** The in-game screen: the window frames, with a slot for each panel. The login screen is the other one there is (loginCommands.ts). */
export const SCREEN = 1477;
/** Client variables with the window being dragged, -1 for none. At 0 the game would "drop" window 0 at the start. */
const DRAGGED = [3467, 4105];
/** The group of "no component", -1. */
const NO_GROUP = 0xffff;
const VARIABLES = new Set<ServerPacket["type"]>(["varps", "long_varps", "varbits", "varcs", "varc_longs", "items", "stats"]);
/** Scripts and packets are handled for so long at a time; then the page gets a turn. */
const SLICE_MS = 6;
/** Cycles between telling the server which client variables to keep. */
const KEEP_EVERY = 25;

/** Values a script hook asks for in its arguments, filled in when it fires. */
const HookValue = { mouseX: -2147483647, mouseY: -2147483646, component: -2147483645, option: -2147483644, child: -2147483643, dropComponent: -2147483642, dropChild: -2147483641, key: -2147483640, character: -2147483639, optionName: "event_opbase", text: "event_text" } as const;

export interface HookContext { mouse?: { x: number; y: number }; option?: number; drop?: number; key?: number; character?: number; text?: string }

/** What the interface needs from the game around it. */
export interface HudHost {
  /** client cycles of 20 ms since the start */
  clock(): number;
  held(): { shift: boolean; ctrl: boolean; alt: boolean };
  playerName(): string;
  send(packet: GamePacket): void;
  chat: ChatHistory;
  menu: Minimenu;
  options: ClientOptions;
  /** how the player looks, for the panels that show or change it */
  appearance: { look: PlayerLook | null };
  combatLevel(): number;
  /** the tile the player is on, as scripts pack it: plane << 28 | x << 14 | y */
  tile(): number;
  /** picks an option of the player with this name, from 1 */
  usePlayer(option: number, name: string): void;
  /** an NPC the player fights, null while it is not around */
  target(npc: number): Target | null;
  /** an option of a component the game fills in itself (the compass) was picked */
  chosen?(contentType: number, option: number): void;
  /** the model (-1: none) that shows on the ground where the player walks to */
  setWalkMarker?(model: number): void;
  /** a component was clicked, before its options do anything: also a button whose script only opens a website */
  pressed?(uid: number): void;
  /** who hears of it when the login screen logs in */
  login?: Login;
  playSound?(sound: { id: number; loops: number; delay: number; volume?: number; rate?: number; /** waits for `soundGroup` to start this one */ group?: number }): void;
  soundGroup?(group: number, plays: boolean): void;
  /** the player skips the film of pictures */
  stopFilm?(): void;
}

/** A visible component and where it is on the screen. */
export interface Placed { uid: number; definition: InterfaceComponent; box: Rect; children: Placed[] }
type Args = (number | string)[];
interface Mount { group: number; modal: boolean; /** opened by a script, not by the server */ own: boolean }
type Step = { outcome: "done" | "idle" } | { outcome: "waits"; on: DataNotLoaded };

/** The components of each panel. One is read when it is first touched, as scripts and packets often are about a panel the server opens only later. */
class Panels extends Map<number, Map<number, InterfaceComponent>> {
  private readonly read: (group: number) => Map<number, InterfaceComponent>;
  constructor(read: Panels["read"]) { super(); this.read = read; }
  override get(group: number) { return super.get(group) ?? (group === NO_GROUP ? undefined : this.read(group)); }
}

/**
 * Runs the game's own interface: the components, scripts and settings from the cache, as the server's packets drive
 * them. Scripts and packets are handled one after another; one that needs data which is not loaded yet makes the rest wait.
 */
export class Hud {
  /** the interface that everything else hangs in */
  readonly root: number;
  readonly vars: Vars;
  readonly player = new PlayerState();
  readonly cache: LoadedCache;
  readonly worldMap: WorldMap;
  readonly styles: Styles;
  readonly groups: Groups = new Panels((group) => this.read(group));
  readonly pointer: Pointer;
  readonly input: TextInput;
  readonly lists: Lists;
  /** what hangs in each component that holds a panel */
  readonly mounts = new Map<number, Mount>();
  /** who the player fights, as it is right now */
  target: Target | null = null;
  private fought = -1;
  /** life points of NPCs, by their index */
  private readonly life = new Map<number, { now: number; most: number }>();
  /** goes up whenever something looks different */
  revision = 0;
  isOpen = false;
  /** the scripts choose whether the minimap is cut out round or square */
  roundMap = false;
  /** what the subtitles of films are written in */
  subtitleFont = -1;
  onError = (message: string) => console.error(message);
  /** the component each open panel hangs in */
  private readonly holders = new Map<number, number>();
  /** what the server lets the player do with components (docs: IfEvent in rs3-protocol), the last said first */
  private readonly events = new Map<number, { from: number; to: number; events: number }[]>();
  private readonly host: HudHost;
  private readonly machine: ReturnType<typeof createMachine>;
  private readonly scripts: { script: number; args: Args; active: number }[] = [];
  private readonly packets: ServerPacket[] = [];
  private cycles = 0;
  private running = false;
  private busy: Promise<void> | null = null;
  private idle: (() => void)[] = [];
  private readonly sizes = new Map<number, string>();
  private readonly canvas: Rect;
  private arrangement = 0;
  private placedAt = -1;
  private placed: Placed[] = [];
  private readonly shown = new Map<number, Placed>();
  private toldAt = "";
  private readonly changed = new Set<number>();
  /** who listens to which kind of change */
  private readonly news: [event: string, changes: Changes][];

  constructor(source: CacheSource, opcodes: Cs2OpcodeTable, canvas: { width: number; height: number }, host: HudHost, root = SCREEN) {
    this.canvas = { x: 0, y: 0, ...canvas };
    this.host = host; this.root = root;
    this.cache = new LoadedCache(source);
    this.worldMap = new WorldMap(this.cache);
    this.styles = new Styles(this.cache);
    this.vars = new Vars(this.cache);
    this.pointer = new Pointer(this, host);
    this.input = new TextInput(this);
    this.lists = new Lists(this);
    this.news = [["vartransmit", this.vars.changes.player], ["varctransmit", this.vars.changes.client], ["varcstrtransmit", this.vars.changes.clientText], ["invtransmit", this.player.itemChanges], ["stattransmit", this.player.statChanges]];
    this.machine = createMachine(this.cache, this.groups, opcodes, this.canvas, {
      mounts: this.holders,
      changed: (uid) => {
        this.revision++;
        if (uid === undefined) { this.arrangement++; return; }
        const node = this.shown.get(uid);
        if (node) { node.definition = this.components.get(uid); this.changed.add(uid); }
      },
      commands: (context) => hudCommands(context, host, this),
    });
  }

  get components() { return this.machine.components; }
  get targetLife() { return this.life.get(this.fought) ?? { now: 0, most: 0 }; }
  handles(command: string) { return this.machine.handles(command); }

  /** Load what the variables need; they can be set from then on. */
  async prepare() { await Promise.all([...VAR_GROUPS, PARAM_CONFIG_GROUP].map((group) => this.cache.load(2, group))); }

  /** Open the screen itself; the server opens panels in it. */
  private open() {
    this.groups.get(this.root); // waits here while it or a stylesheet of it is not loaded yet
    for (const id of DRAGGED) this.vars.set(CLIENT, id, -1);
    this.isOpen = true;
    this.show(this.root);
  }

  // --- what the server says

  /** Handle a packet about the interface after the ones before it, and after the scripts they started. */
  receive(packet: ServerPacket) {
    if (packet.type === "if_open") this.cache.load(INTERFACE_INDEX, packet.group).catch(() => {}); // already while others are waiting
    this.packets.push(packet);
    this.start();
  }

  /** Nothing may have changed yet when this throws {@link DataNotLoaded}: it is tried again once the data is there. */
  private handle(p: ServerPacket) {
    const { components: c, vars } = this;
    const content = (uid: number, patch: object) => { const { content: now } = c.get(uid); c.edit(uid, { content: { ...now, ...patch } as typeof now }); };
    switch (p.type) {
      case "varps": for (const { id, value } of p.values) vars.hear(id, value); break;
      case "long_varps": for (const { id, value } of p.values) vars.setLong(PLAYER, id, value); break;
      case "varbits": for (const { id, value } of p.values) vars.setBit(id, value); break;
      case "varc_longs": for (const { id, value } of p.values) vars.setLong(CLIENT, id, BigInt(value)); break;
      case "varcs": for (const { id, value } of p.numbers) vars.hearClient(id, value); for (const { id, value } of p.texts) vars.setString(CLIENT, id, value); break;
      case "items": this.player.items(p); break;
      case "stats": this.player.learn(p); break;
      case "target": this.fought = p.who[0]?.npc ? p.who[0].index : -1; break;
      case "npc_life": this.life.set(p.index, p); break;
      case "script": this.run(p.id, p.args); break;
      case "if_open": this.openSub(p.parent, { group: p.group, modal: p.modal, own: false }); break;
      case "if_close": this.closeSub(p.parent); break;
      case "if_text": {
        const of = c.get(p.component).content;
        if (of.kind === "text") content(p.component, { text: p.text });
        else if (of.kind === "button") content(p.component, { label: { ...of.label, text: p.text } });
        break;
      }
      case "if_hide": c.setHidden(p.component, p.hidden); break;
      case "if_events": {
        const known = this.events.get(p.component) ?? [];
        this.events.set(p.component, [p, ...known.filter((k) => k.from < p.from || k.to > p.to)]);
        break;
      }
      case "if_animation": if (c.get(p.component).content.kind === "model") content(p.component, { animation: p.animation }); break;
      case "if_npc_head": if (c.get(p.component).content.kind === "model") content(p.component, { shows: "npcHead", id: p.npc }); break;
      case "if_player_head": if (c.get(p.component).content.kind === "model") content(p.component, { shows: "playerHead", id: 0 }); break;
      case "if_item": this.showItem(p.component, p.item, p.amount, "some"); break;
      case "if_sprite": c.graphic(p.component, p.sprite); break;
    }
  }

  /** Put an item in a picture or model component, -1 for none. `number`: whether its amount is told, see the graphic content. */
  showItem(uid: number, id: number, amount: number, number: "none" | "some" | "always") {
    const { content, width } = this.components.get(uid);
    if (content.kind === "graphic") this.components.edit(uid, { content: { ...content, item: id < 0 ? undefined : { id, amount, number } } });
    else if ("sprite" in content) this.components.edit(uid, { content: { ...content, sprite: { ...content.sprite, item: id < 0 ? undefined : { id, amount, number } } } });
    else if (content.kind === "model") {
      const view = id < 0 ? null : this.machine.config.itemView(id, amount), across = content.aspectWidth || width;
      this.components.edit(uid, { content: view
        ? { ...content, shows: "item", id, amount, angle: view.angle, offset: view.offset, zoom: across > 0 ? Math.trunc((view.zoom * 32) / across) : view.zoom }
        : { ...content, shows: "item", id: -1 } });
    }
  }

  /** What the player may do with a component: what the server said last, or else what the component itself says. */
  eventsOf(uid: number) {
    const origin = this.components.origin(uid), index = origin?.index ?? -1;
    const said = this.events.get(origin?.parent ?? uid)?.find(({ from, to }) => index >= from && index <= to);
    return said ? said.events : this.components.get(uid).events;
  }

  // --- panels

  /** Hang a panel in a component instead of what is there. */
  openSub(uid: number, mount: Mount) {
    if (!this.components.exists(uid)) return;
    this.groups.get(mount.group); // waits here while it or a stylesheet of it is not loaded yet
    const elsewhere = this.holders.get(mount.group);
    if (elsewhere !== undefined) this.unhang(elsewhere, mount.group);
    this.unhang(uid, mount.group);
    this.mounts.set(uid, mount);
    this.holders.set(mount.group, uid);
    this.show(mount.group);
    this.announceSubs();
  }
  /** The player closes the modal panels; the server hears of it and ends what it was doing with them. */
  closeModal() {
    const open = [...this.mounts].filter(([, mount]) => mount.modal);
    if (!open.length) return;
    for (const [uid] of open) this.unhang(uid);
    this.announceSubs();
    this.host.send({ type: "close_modal", groups: open.map(([, { group }]) => group) });
  }
  closeSub(uid: number) { if (this.unhang(uid)) this.announceSubs(); }

  /** Take a panel away. What happened to it is forgotten, except for one that is opened again at once. */
  private unhang(uid: number, opening = -1) {
    const mount = this.mounts.get(uid);
    if (!mount) return false;
    this.mounts.delete(uid); this.holders.delete(mount.group);
    if (mount.group !== opening) {
      this.groups.delete(mount.group);
      this.components.closeGroup(mount.group);
      for (const of of [...this.events.keys()]) if (of >>> 16 === mount.group) this.events.delete(of);
    }
    // what scripts had hung in the panel goes with it
    for (const [held, inner] of [...this.mounts]) if (inner.own && held >>> 16 === mount.group) this.unhang(held);
    return true;
  }
  private isShown(group: number) { return group === this.root || this.holders.has(group); }
  private announceSubs() { for (const uid of this.components.listening("subchange")) if (this.isShown(uid >>> 16)) this.fire(uid, "subchange"); }

  /** The component a panel hangs in. */
  holder(group: number) { return this.holders.get(group); }

  private read(group: number) {
    const components = new Map([...this.cache.groupFiles(INTERFACE_INDEX, group)].map(([id, data]) => {
      const component = decodeInterfaceComponent(data), { stylesheet, content } = component;
      return [id, stylesheet === STYLE_NONE ? component : { ...component, content: this.styles.apply(stylesheet, content) }];
    }));
    this.groups.set(group, components);
    for (const [id, { listeners, triggers }] of components) {
      const [vars, invs, stats, clientVars, clientStrings] = triggers;
      const lists: Record<string, number[]> = { vartransmit: vars, invtransmit: invs, stattransmit: stats, varctransmit: clientVars, varcstrtransmit: clientStrings };
      LISTENERS.forEach((event, slot) => {
        const [script, ...args] = listeners[slot] ?? [];
        if (typeof script === "number") this.components.listen((group << 16) | id, event, { script, arguments: args, triggers: lists[event] });
      });
    }
    return components;
  }
  private show(group: number) {
    this.revision++; this.arrangement++;
    for (const id of [...this.groups.get(group)!.keys()]) this.fire((group << 16) | id, "load");
  }

  // --- scripts

  /** Run a script after the ones already waiting. */
  run(script: number, args: Args = [], active = -1) {
    this.scripts.push({ script, args, active });
    this.start();
  }

  /** Run a component's hook for an event; false when it has none. */
  fire(uid: number, event: string, context: HookContext = {}) {
    const hook = this.components.listenerOf(uid, event);
    if (!hook) return false;
    this.run(hook.script, this.filled(hook, uid, context), uid);
    return true;
  }

  /** A hook's arguments with what it asks for filled in. */
  filled(hook: Hook, uid: number, { mouse, option, drop, key, character, text }: HookContext = {}): Args {
    const origin = this.components.origin(uid), target = drop === undefined ? undefined : this.components.origin(drop);
    const values = new Map<number | string, number | string>([
      [HookValue.component, origin?.parent ?? uid], [HookValue.child, origin?.index ?? -1], [HookValue.dropComponent, target?.parent ?? drop ?? -1], [HookValue.dropChild, target?.index ?? -1],
      [HookValue.mouseX, mouse?.x ?? 0], [HookValue.mouseY, mouse?.y ?? 0], [HookValue.option, option ?? 0], [HookValue.key, key ?? -1], [HookValue.character, character ?? -1],
      [HookValue.optionName, this.components.get(uid).actionName], [HookValue.text, text ?? ""],
    ]);
    return hook.arguments.map((a) => values.get(a) ?? a);
  }

  /** Whether packets or scripts are waiting. */
  get isBusy() { return this.busy !== null; }
  /** When everything waiting has been handled. */
  settled(): Promise<void> { return this.busy ? new Promise((r) => this.idle.push(r)) : Promise.resolve(); }

  private start() {
    if (this.busy || this.running) return;
    const until = performance.now() + SLICE_MS;
    let step: Step;
    do step = this.next(false); while (step.outcome === "done" && performance.now() < until);
    if (step.outcome !== "idle") this.busy = this.finish(step.outcome === "waits" ? step.on : null);
  }

  private async finish(missing: DataNotLoaded | null) {
    for (let until = 0;;) {
      if (performance.now() >= until) { await new Promise((r) => setTimeout(r)); until = performance.now() + SLICE_MS; }
      if (missing) await this.cache.resolve(missing).catch((e) => { this.onError(`hud data: ${e.message}`); this.machine.abandon(); missing = null; });
      let step: Step;
      do { step = this.next(missing !== null); missing = null; } while (step.outcome === "done" && performance.now() < until);
      if (step.outcome === "idle") break;
      if (step.outcome === "waits") missing = step.on;
    }
    this.busy = null;
    for (const done of this.idle.splice(0)) done();
  }

  /** Carry on with the paused script, or run the next one, or handle the next packet. */
  private next(resume: boolean): Step {
    const waits = (e: unknown, what: string): Step => {
      if (e instanceof DataNotLoaded) return { outcome: "waits", on: e };
      this.onError(`${what}: ${(e as Error).message}`);
      return { outcome: "done" };
    };
    this.running = true;
    try {
      if (resume && this.machine.paused()) {
        try { this.machine.resume(); } catch (e) { return waits(e, "hud script"); }
      } else if (this.scripts.length) {
        const { script, args, active } = this.scripts[0];
        try {
          // a hook may be for a component that an earlier script deleted
          if (active === -1 || this.components.exists(active)) this.machine.run(script, args, active);
        } catch (e) {
          if (e instanceof DataNotLoaded && !this.machine.paused()) return { outcome: "waits", on: e }; // the script itself is not there yet
          this.scripts.shift();
          return waits(e, `hud script ${script}`);
        }
        this.scripts.shift();
      } else if (this.packets.length) {
        const [packet] = this.packets;
        try {
          // scripts choose the layout by the variables, so the screen opens after the ones that come first
          if (!this.isOpen && !VARIABLES.has(packet.type)) { this.open(); return { outcome: "done" }; }
          this.handle(packet);
        } catch (e) {
          if (!(e instanceof DataNotLoaded)) this.packets.shift();
          return waits(e, "hud packet");
        }
        this.packets.shift();
      } else return { outcome: "idle" };
    } finally { this.running = false; }
    return { outcome: "done" };
  }

  /** Once per client cycle of 20 ms: timers, and listeners for changes and sizes. */
  cycle() {
    if (this.busy) return;
    // the first one lets the windows find their place
    if (this.isOpen && ++this.cycles === 2) this.host.send({ type: "ready" });
    if (this.cycles % KEEP_EVERY === 0) {
      const values = this.vars.takeUntold();
      if (values.length) this.host.send({ type: "keep_varcs", values });
    }
    const { shown } = this.layout();
    this.pointer.cycle();
    this.worldMap.cycle();
    for (const uid of this.components.listening("timer")) if (shown.has(uid)) this.fire(uid, "timer");
    this.target = this.fought >= 0 && this.holders.has(TARGET_PANEL) ? this.host.target(this.fought) : null;
    if (this.target) this.run(TARGET_SCRIPT);
    // someone who was hidden hears afterwards what happened
    const now = `${this.arrangement} ${this.components.hooksChanged()} ${this.news.map(([, { clock }]) => clock)}`;
    if (now === this.toldAt) return;
    this.toldAt = now;
    for (const [event, changes] of this.news) for (const uid of this.components.listening(event)) {
      const hook = this.components.listenerOf(uid, event); // one before it may have unbound it
      if (!hook || !shown.has(uid)) continue;
      const seen = this.components.seen(uid, event);
      if (seen === changes.clock) continue;
      this.components.see(uid, event, changes.clock);
      if (changes.concern(hook.triggers ?? [], seen)) this.fire(uid, event);
    }
    this.announceSizes();
  }

  /** Tell everyone who listens for a kind of news, such as new chat lines. */
  broadcast(event: string) { const { shown } = this.layout(); for (const uid of this.components.listening(event)) if (shown.has(uid)) this.fire(uid, event); }

  private announceSizes() {
    for (const uid of this.components.listening("resize")) if (this.isShown(uid >>> 16)) {
      const { width, height } = this.components.bounds(uid), size = `${width},${height}`, before = this.sizes.get(uid);
      this.sizes.set(uid, size);
      if (before !== undefined && before !== size) this.fire(uid, "resize");
    }
  }

  resize(width: number, height: number) {
    if (width === this.canvas.width && height === this.canvas.height) return;
    this.announceSizes(); // so that everyone's size before this is known
    Object.assign(this.canvas, { width, height });
    this.revision++; this.arrangement++;
  }

  // --- what is where

  /** The visible components in drawing order, as a tree and by their id. */
  layout(): { placed: Placed[]; shown: ReadonlyMap<number, Placed> } {
    if (this.placedAt !== this.arrangement) {
      this.placedAt = this.arrangement;
      this.shown.clear();
      this.placed = this.isOpen ? this.place(this.root, this.canvas) : [];
    }
    return { placed: this.placed, shown: this.shown };
  }

  private place(group: number, space: Rect): Placed[] {
    const byParent = new Map<number, [number, InterfaceComponent][]>();
    for (const [id, definition] of this.groups.get(group)!) {
      if (definition.visibilityFlags & 1) continue;
      const parent = definition.parent === null || definition.parent === id /* some name themselves */ ? -1 : definition.parent, siblings = byParent.get(parent);
      if (siblings) siblings.push([id, definition]); else byParent.set(parent, [[id, definition]]);
    }
    const within = (parent: number, around: Rect, holder?: InterfaceComponent): Placed[] => {
      const inside = byParent.get(parent) ?? [], room = holder && spaces(holder.content, around, inside.map(([, one]) => one));
      return inside.map(([id, definition], i) => {
        const uid = (group << 16) | id, box = placeComponent(definition, room?.[i] ?? around), { content } = definition;
        let inner = box;
        if (content.kind === "layer") {
          const [scrollX, scrollY] = this.components.scrolled(uid);
          inner = { x: box.x - scrollX, y: box.y - scrollY, width: content.scrollWidth || box.width, height: content.scrollHeight || box.height };
        }
        const node: Placed = { uid, definition, box, children: within(id, inner, definition) };
        this.shown.set(uid, node);
        const mount = this.mounts.get(uid);
        if (mount) node.children.push(...this.place(mount.group, inner));
        return node;
      });
    };
    return within(-1, space);
  }

  /** A component looks different without having changed itself, such as a button under the mouse. */
  redraw(uid: number) { this.changed.add(uid); this.revision++; }
  /** Visible components that changed their looks since the last time this was asked. */
  takeChanged(): Placed[] {
    const { shown } = this.layout(), changed = [...this.changed].flatMap((uid) => shown.get(uid) ?? []);
    this.changed.clear();
    return changed;
  }
  /** goes up whenever something moved, came or went */
  get arranged() { return this.arrangement; }
}
