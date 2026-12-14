import { CYCLE_MS } from "../../rs3-formats/src/units.ts";
import type { CacheClient } from "../../rs3-formats/src/client.ts";
import type { WorldMapPlaces } from "../../rs3-render/src/world/protocol.ts";
import { opcodeTableFromEntries, type Cs2OpcodeTable } from "../../rs3-formats/src/cs2.ts";
import type { PlayerLook } from "../../rs3-formats/src/playerLook.ts";
import type { ClientPacket, ServerPacket } from "../../rs3-protocol/src/index.ts";
import { ChatHistory } from "../../rs3-ui/src/hud/chat.ts";
import { FILM_TYPE } from "../../rs3-ui/src/hud/filmCommands.ts";
import { Hud, SCREEN, type HudHost, type Placed } from "../../rs3-ui/src/hud/hud.ts";
import { listBody } from "../../rs3-ui/src/hud/lists.ts";
import type { Login } from "../../rs3-ui/src/hud/loginCommands.ts";
import { Minimenu, type MenuEntry } from "../../rs3-ui/src/hud/minimenu.ts";
import type { ModelPictures } from "../../rs3-ui/src/hud/models.ts";
import { ClientOptions } from "../../rs3-ui/src/hud/options.ts";
import { Painter, type Scene } from "../../rs3-ui/src/hud/painter.ts";
import { AIMING, ANY_HELD, inside, type MenuOption } from "../../rs3-ui/src/hud/pointer.ts";
import { CLIENT, type Vars } from "../../rs3-ui/src/hud/vars.ts";
import { MAP_OVERVIEW, MAP_VIEW } from "../../rs3-ui/src/hud/worldMapCommands.ts";
import { measureVectorTextWith } from "../../rs3-ui/src/scriptConfig.ts";
import type { Rect } from "../../rs3-ui/src/layout.ts";
import type { FilmSound } from "./audio/filmSound.ts";
import { FilmPlayer } from "./film2d.ts";
import { gameKey, NO_KEY } from "./keys.ts";
import { keep, keptList } from "./storage.ts";
import { isInRound, type MapView, type Minimap } from "./minimap.ts";
import { WorldMapPictures } from "./worldMap.ts";
import { mapLayerAt, WorldMapHover } from "./worldMapHover.ts";

/** What the client draws itself: by content type, and the part of the screen the world shows in. */
const MINIMAP = 1338, COMPASS = 1339, MENU_LINE = 1406, WORLD = (SCREEN << 16) | 32;
/** The plain interface fonts (index 59); scripts measure text with them, so they come first. */
const FACES = [0, 1, 2, 3, 4, 5];
/** What scripts read all the time and a little of: panels, scripts, enums, structs, achievements, fonts and styles. */
const INDEXES = [3, 12, 17, 22, 57, 58, 60];
const MAX_CYCLES = 5;
/** Client variable that says what the keyboard is for, and its values while what is typed is a text: in the chat, and in a field of a window (script 9833). */
const KEYBOARD_FOR = 2873, TEXTS = [8, 11];
/** The kind of chat line that a player said. */
const PUBLIC_CHAT = 2;
/** The game's script that opens the right-click menu: where, with how many entries and groups. */
const OPEN_MENU = 12834;
/** The one that closes it, and the key that does so. */
const CLOSE_MENU = 14228, ESCAPE = 13;
/** Bits of the keys held, as shortcuts name them (script 8818 makes them), and the one for "nothing held". */
const CTRL = 1, ALT = 2, SHIFT = 4, NOTHING_HELD = 8;
/** More changes than this are drawn as one. */
const MAX_AREAS = 12;
const FADE_MS = 400;
const LOADING = 499;
/** The settings window's graphics tab, empty in the cache (docs/formats/interfaces.md). */
const GRAPHICS_TAB = 1426;
/** Holding the world map and moving the mouse fewer pixels than this is a click on it. */
const DRAG_FROM = 4;
const SAVED_OPTIONS = "interface options";
const SAVED_VARIABLES = "interface variables", SAVE_AFTER_MS = 500;

export interface InterfaceHost {
  playerName: string;
  options: ClientOptions;
  send(packet: ClientPacket): void;
  walk(x: number, y: number): void;
  worldMapPlaces(id: number): Promise<WorldMapPlaces>;
  face(heading: number): void;
  combatLevel(): number;
  /** how the player looks, null while that is not known */
  look(): PlayerLook | null;
  target: HudHost["target"];
  usePlayer: HudHost["usePlayer"];
  setWalkMarker: HudHost["setWalkMarker"];
  playSound: HudHost["playSound"];
  soundGroup: HudHost["soundGroup"];
  filmSound(): FilmSound;
}

/** What another screen than that of the game needs. */
export interface OtherScreen {
  /** its interface, and the least room that has to be laid out in: a smaller window shows it smaller */
  root: number; room: { width: number; height: number };
  login: Login;
  /** hears of what was clicked, and of keys before the game's scripts do; true when a key was for it */
  pressed(uid: number): void;
  key(key: number): boolean;
}

/** The client's settings, kept in the browser. */
export function savedOptions(changed: () => void): ClientOptions {
  const options = new ClientOptions(keptList(SAVED_OPTIONS));
  options.onChange = () => { changed(); keep(SAVED_OPTIONS, JSON.stringify(options.entries())); };
  return options;
}

/** Keep the script variables that the client remembers on this computer, such as which icons the world map shows. Returns what ends that. */
function keepVariables(vars: Vars) {
  vars.remember(keptList(SAVED_VARIABLES));
  let waiting: ReturnType<typeof setTimeout> | undefined;
  const save = () => { waiting = undefined; keep(SAVED_VARIABLES, JSON.stringify(vars.kept)); };
  vars.onKept = () => { waiting ??= setTimeout(save, SAVE_AFTER_MS); };
  return () => { vars.onKept = () => {}; if (waiting) { clearTimeout(waiting); save(); } };
}

/** The game's interface on a canvas over the world: draws it, and hands it the mouse, the keyboard and what the server says. */
export class GameInterface {
  readonly menu = new Minimenu();
  private readonly canvas = document.createElement("canvas");
  private readonly g = this.canvas.getContext("2d")!;
  readonly hud: Hud;
  private readonly painter: Painter;
  private readonly models: ModelPictures;
  /** what the server said last of the player's looks; scripts of the creation screen show a choice before it answers */
  private look: PlayerLook | null = null;
  private readonly minimap: Minimap;
  private readonly worldMap: WorldMapPictures;
  private readonly worldMapHover: WorldMapHover;
  private readonly cache: CacheClient;
  /** the film of pictures that plays, from its packet until its window has gone */
  film: FilmPlayer | null = null;
  private readonly host: InterfaceHost;
  private readonly chat = new ChatHistory();
  private clock = 0;
  private unspent = 0;
  private held = { shift: false, ctrl: false, alt: false };
  /** when each shortcut last did something, in cycles */
  private readonly repeated = new Map<string, number>();
  private readonly other?: OtherScreen;
  /** pixels of the page for one of the interface */
  private scale = 1;
  private drawnAt = -1;
  private arrangedAt = -1;
  /** components that change by themselves: the maps, and models that move */
  private lively: Placed[] = [];
  private stale = true;
  /** how many pictures, fonts and the like have come */
  private loads = 0;
  /** false until the scripts have laid out the screen; before that it shows parts they hide or move */
  laidOut = false;
  private drawnMinimap = "";
  private drawnWorldMap = "";
  /** where the world map was taken hold of, and what was in its middle */
  private mapDrag: { x: number; y: number; center: { x: number; y: number } } | null = null;
  /** the button went down on the overview, where the mouse says what the map shows */
  private inOverview = false;
  /** the button went down on the world map itself, and not on something over it */
  private fromMap = false;
  private view: MapView = { x: 0, y: 0, plane: 0, heading: 0 };
  private heard = 0;
  /** whether the last press was a drag, so that it is no click */
  dragged = false;
  private readonly ended = new AbortController();
  /** Ends keeping variables for the next visit. All screens keep them in one place, so this one must be done before the next one begins. */
  stopKeeping = () => {};

  /** Null when this build has no table of script commands (docs/formats/cs2.md). */
  static async create(cache: CacheClient, models: ModelPictures, minimap: Minimap, host: InterfaceHost, other?: OtherScreen): Promise<GameInterface | null> {
    const [table] = await Promise.all([fetch("/cs2-opcodes.json").catch(() => null), ...INDEXES.map((index) => cache.loadIndex(index))]);
    if (!table?.ok) return null;
    const made = new GameInterface(cache, opcodeTableFromEntries(await table.json()), models, minimap, host, other);
    measureVectorTextWith(made.painter.fonts.measure, made.painter.fonts.height);
    made.stopKeeping = keepVariables(made.hud.vars);
    await Promise.all([made.hud.prepare(), ...FACES.map((source) => made.painter.fonts.loadFace(source).catch(() => {}))]);
    return made;
  }

  private constructor(cache: CacheClient, opcodes: Cs2OpcodeTable, models: ModelPictures, minimap: Minimap, host: InterfaceHost, other?: OtherScreen) {
    this.cache = cache; this.host = host; this.minimap = minimap; this.models = models; this.other = other;
    const loaded = () => { this.stale = true; this.loads++; };
    models.redraw = loaded;
    this.painter = new Painter(cache, this.models, loaded);
    this.hud = new Hud(cache, opcodes, { width: innerWidth, height: innerHeight }, {
      clock: () => this.clock, held: () => this.held, playerName: () => host.playerName, send: (packet) => host.send(packet), chat: this.chat, menu: this.menu, options: host.options,
      appearance: this.models, combatLevel: () => host.combatLevel(), target: host.target, usePlayer: host.usePlayer,
      tile: () => (this.view.plane << 28) | (Math.floor(this.view.x) << 14) | Math.floor(this.view.y), setWalkMarker: host.setWalkMarker, playSound: host.playSound, soundGroup: host.soundGroup,
      stopFilm: () => this.endFilm(),
      chosen: (contentType, option) => { if (contentType === COMPASS && option <= 2) host.face(option === 1 ? 0 : Math.PI); },
      login: other?.login, pressed: other?.pressed,
    }, other?.root);
    this.worldMap = new WorldMapPictures(cache, this.painter, this.hud, host.worldMapPlaces, loaded);
    this.worldMapHover = new WorldMapHover(this.hud, this.worldMap);
    const told = new Set<string>();
    this.hud.onError = (message) => { if (!told.has(message)) { told.add(message); console.error(message); } };
    this.canvas.style.cssText = "position: fixed; inset: 0; width: 100%; height: 100%; pointer-events: none; z-index: 1";
    document.getElementById("world")!.after(this.canvas);
    this.resize();
    const { signal } = this.ended;
    addEventListener("keyup", (e) => this.hold(e), { signal });
    addEventListener("blur", () => { this.held = { shift: false, ctrl: false, alt: false }; }, { signal });
  }

  /** Loads pictures and a font before they are needed. */
  load(sprites: number[], font: number) { const { pictures, fonts } = this.painter; for (const id of sprites) pictures.sprite(id); fonts.pen(font); }

  /** Whether the game's own "LOADING" lies over everything. */
  get isCovered() { return this.hud.holder(LOADING) !== undefined; }

  /**
   * Where the settings window's graphics tab (interface 1426) lies on the page, or null when it is not open.
   * The tab is empty in the cache, as the live client draws it itself, so the client draws its controls there
   * (graphicsPanel.ts); its place is the mount the server put it in, as laid out with everything else.
   */
  graphicsTab(): { x: number; y: number; width: number; height: number } | null {
    const uid = this.hud.holder(GRAPHICS_TAB);
    const box = uid === undefined ? undefined : this.hud.layout().shown.get(uid)?.box;
    if (!box || box.width <= 0 || box.height <= 0) return null;
    const s = this.scale;
    return { x: box.x * s, y: box.y * s, width: box.width * s, height: box.height * s };
  }

  /** Whether it can be seen with everything in place. */
  get stands() { return this.laidOut && !this.hud.isBusy; }

  /** Fades away what is under another screen by now. */
  dispose() {
    this.stopKeeping();
    this.film?.close();
    this.ended.abort();
    this.canvas.style.transition = `opacity ${FADE_MS}ms`;
    this.canvas.style.opacity = "0";
    setTimeout(() => this.canvas.remove(), FADE_MS);
  }

  /** Everything the server says, in the order it was said. */
  receive(packet: ServerPacket) {
    switch (packet.type) {
      case "message": this.chat.add(packet.kind, packet.text, packet.name, this.clock); break;
      case "chat": this.chat.add(PUBLIC_CHAT, packet.text.replace(/[<>]/g, (ch) => (ch === "<" ? "<lt>" : "<gt>")), packet.name, this.clock); break;
      case "minimap": this.minimap.state = packet.state; break;
      case "film_play": this.playFilm(packet.id); break;
      default: this.hud.receive(packet);
    }
  }
  private playFilm(id: number) {
    this.film?.close();
    this.film = new FilmPlayer(id, this.cache, this.host.filmSound(), () => this.host.send({ type: "film_end", id }));
  }
  /** The player's own wish: the server hears of it as of any end. */
  private endFilm() { this.film?.finish(); }
  /** Whether a film of pictures covers everything. */
  get showsFilm() { return this.film !== null && this.filmPlace() !== undefined; }
  private filmPlace() { return this.lively.find(isFilm); }

  varbit(id: number) { return this.hud.vars.getBit(id); }
  /** Goes up when player variables change here, which may be after their packet: the interface loads its data first. */
  get varsClock() { return this.hud.vars.changes.player.clock; }

  resize() {
    this.canvas.width = Math.round(innerWidth * devicePixelRatio); this.canvas.height = Math.round(innerHeight * devicePixelRatio);
    const { width, height } = this.other?.room ?? { width: 0, height: 0 };
    this.scale = Math.min(1, innerWidth / width, innerHeight / height);
    this.hud.resize(Math.round(innerWidth / this.scale), Math.round(innerHeight / this.scale));
    this.stale = true;
  }

  /** Once per drawn frame. */
  update(passedMs: number, view: MapView) {
    this.view = view;
    const look = this.host.look();
    if (look !== this.look) this.look = this.models.look = look;
    this.unspent = Math.min(this.unspent + passedMs, CYCLE_MS * MAX_CYCLES);
    for (; this.unspent >= CYCLE_MS; this.unspent -= CYCLE_MS) {
      this.clock++;
      this.hud.cycle();
      this.worldMapHover.update(this.choosing);
      if (this.heard !== this.chat.changes) { this.heard = this.chat.changes; this.hud.broadcast("chattransmit"); }
    }
    this.writeMenuLine();
    if (this.film && !this.film.update(passedMs, this.showsFilm)) this.film = null;
    this.draw();
  }

  // --- drawing

  private writeMenuLine() {
    const { hud } = this, node = [...hud.layout().shown.values()].find(({ definition }) => definition.contentType === MENU_LINE), content = node?.definition.content, text = this.menu.line;
    if (node && content?.kind === "text" && content.text !== text) hud.components.edit(node.uid, { content: { ...content, text } });
  }

  private draw() {
    this.laidOut ||= this.hud.isOpen && !this.hud.isBusy;
    if (!this.laidOut) return;
    if (this.hud.worldMap.id === -1) this.worldMap.close();
    const { x: mouseX, y: mouseY } = this.hud.pointer.mouse;
    this.worldMap.mouse = this.hud.worldMap.id !== -1 && !this.choosing && mapLayerAt(this.hud, mouseX, mouseY) ? { x: mouseX, y: mouseY } : null;
    const { hud, view } = this, { placed, shown } = hud.layout();
    if (hud.arranged !== this.arrangedAt) { this.arrangedAt = hud.arranged; this.stale = true; this.lively = [...shown.values()].filter((node) => isMap(node) || isFilm(node) || node.definition.content.kind === "model"); }
    const areas: Rect[] = [];
    if (hud.revision !== this.drawnAt) { this.drawnAt = hud.revision; areas.push(...hud.takeChanged().map((node) => this.reach(node))); }
    const worldMap = hud.worldMap.id === -1 ? "" : `${hud.worldMap.look},${this.worldMap.revision},${this.worldMap.lit},${this.loads},${this.varsClock}`;
    const minimap = `${view.x},${view.y},${view.plane},${view.heading},${this.minimap.zoom},${this.minimap.revision},${this.varsClock},${this.minimap.moving}`;
    const worldMapMoved = worldMap !== this.drawnWorldMap, minimapMoved = minimap !== this.drawnMinimap;
    this.drawnWorldMap = worldMap; this.drawnMinimap = minimap;
    const moved = (node: Placed) => (isFilm(node) ? this.film !== null : isWorldMap(node) ? worldMapMoved : isMap(node) ? minimapMoved : this.models.animated(node));
    for (const node of this.lively) if (moved(node)) areas.push(this.reach(node));
    if (hud.input.focused !== null && shown.has(hud.input.focused)) areas.push(shown.get(hud.input.focused)!.box); // its caret blinks
    const all = this.stale ? [this.whole] : joined(areas);
    this.stale = false;
    if (!all.length) return;
    const { open } = hud.lists, node = open && shown.get(open.uid), { x, y } = hud.pointer.mouse;
    const scene: Scene = {
      list: open && node ? { ...open, node, row: hud.lists.rowAt(x, y) } : null,
      seconds: performance.now() / 1000, dragged: hud.pointer.dragged, focused: hud.input.focused, isOver: (uid) => hud.pointer.isOver(uid), isPressed: (uid) => hud.pointer.isPressed(uid),
      special: (g, node) => this.special(g, node),
    };
    for (const area of all) {
      this.g.setTransform(devicePixelRatio * this.scale, 0, 0, devicePixelRatio * this.scale, 0, 0);
      this.painter.paint(this.g, placed, area, scene);
    }
  }

  private get whole(): Rect { return { x: 0, y: 0, width: innerWidth / this.scale, height: innerHeight / this.scale }; }

  /** What to draw again for a component: texts, models and what is dragged can stick out of their box, up to the layer around them. */
  private reach(node: Placed): Rect {
    const { kind } = node.definition.content, { x, y, width, height } = node.box;
    const around = this.hud.layout().shown.get(this.hud.components.container(node.uid));
    if (this.hud.pointer.dragged?.uid === node.uid) return this.whole;
    if ((kind === "text" || kind === "model") && around) return around.box;
    return { x: Math.floor(x) - 1, y: Math.floor(y) - 1, width: Math.ceil(width) + 2, height: Math.ceil(height + (kind === "list" ? listBody(node).height : 0)) + 2 };
  }

  private special(g: CanvasRenderingContext2D, node: Placed) {
    const { uid, box, definition: { contentType } } = node;
    if (isFilm(node)) { const { subtitleFont: font } = this.hud; this.film?.draw(g, box, font < 0 ? undefined : this.painter.fonts.pen(font)); return true; }
    if (uid === WORLD) { g.clearRect(box.x, box.y, box.width, box.height); return false; } // the world is below this canvas
    if (contentType === MAP_VIEW || contentType === MAP_OVERVIEW) {
      this.worldMap.draw(g, box, this.hud.worldMap, contentType === MAP_OVERVIEW, this.drawnWorldMap);
      return true;
    }
    if (contentType === MINIMAP) { this.minimap.draw(g, box, this.view, this.hud.roundMap); return false; }
    if (contentType !== COMPASS) return false;
    this.minimap.drawCompass(g, box, this.view.heading); // its own sprite is only the shape of the dial
    return true;
  }

  // --- mouse

  /** Something of the interface that is about to be used on something. */
  get aim() { return this.hud.pointer.aim; }
  stopAim() { this.hud.pointer.stopAim(); }

  /** Whether a menu or a list is open to choose from. */
  get choosing() { return this.menu.open || this.hud.lists.open !== null; }

  private stopChoosing() {
    if (this.menu.open) this.hud.run(CLOSE_MENU, []);
    if (this.hud.lists.open) this.hud.lists.toggle(this.hud.lists.open.uid);
  }

  /** Whether a point is on the interface, so a click there is not for the world. */
  covers(pageX: number, pageY: number) { return this.coversAt(pageX / this.scale, pageY / this.scale); }
  private coversAt(x: number, y: number) {
    if (this.hud.worldMap.id !== -1 || this.hud.root !== SCREEN) return true;
    const { path, blocked } = this.hud.pointer.at(x, y), { components } = this.hud, world = path.findIndex(({ uid }) => uid === WORLD);
    if (world < 0) return blocked;
    return this.hud.pointer.options(x, y).length > 0 || path.slice(0, world).some(({ uid, definition }) => (definition.contentType === MINIMAP && this.minimapAt(x, y) !== undefined) || ["click", "drag", "op"].some((event) => components.listenerOf(uid, event)));
  }

  /** The minimap when a point is on it; beside the round one is the world. */
  private minimapAt(x: number, y: number) {
    const map = this.hud.pointer.at(x, y).path.find((n) => n.definition.contentType === MINIMAP);
    return map && (!this.hud.roundMap || isInRound(map.box, x, y)) ? map : undefined;
  }

  /** What can be done at a point of the interface, the first being what a click does. */
  options(pageX: number, pageY: number): MenuOption[] {
    const x = pageX / this.scale, y = pageY / this.scale;
    const own = this.hud.pointer.options(x, y), map = this.minimapAt(x, y);
    if (this.hud.worldMap.id !== -1) {
      const layer = mapLayerAt(this.hud, x, y), on = layer && this.hud.pointer.address(layer.uid);
      return on ? [...own, ...this.worldMap.options(x, y).map((option) => ({ ...option, on }))] : own;
    }
    if (!map || this.minimap.state !== 0) return own;
    const tile = this.minimap.tileAt(map.box, x, y, this.view);
    return [...own, { verb: "Walk here", name: "", on: this.hud.pointer.address(map.uid), act: () => this.host.walk(tile.x, tile.y) }];
  }

  /** What a click does that began on `pressed` and ends at a point: nothing when that is off its component, which may have been drawn anew or covered since. */
  clicked(pressed: MenuOption | undefined, pageX: number, pageY: number): MenuOption | undefined {
    const on = pressed?.on, [first] = this.options(pageX, pageY);
    if (!on) return undefined;
    if (first?.on?.component === on.component && first.on.child === on.child) return first;
    const node = this.hud.pointer.shownAt(on);
    return node && inside(node.box, pageX / this.scale, pageY / this.scale) ? pressed : undefined;
  }

  openMenu(x: number, y: number, entries: MenuEntry[]) { this.hud.run(OPEN_MENU, [Math.round(x / this.scale), Math.round(y / this.scale), ...this.menu.show(entries)]); }

  move(pageX: number, pageY: number) {
    const x = pageX / this.scale, y = pageY / this.scale;
    const map = this.hud.worldMap;
    if (map.id === -1) this.mapDrag = null;
    if (this.mapDrag && (this.dragged || Math.hypot(this.mapDrag.x - x, this.mapDrag.y - y) >= DRAG_FROM)) {
      const { center } = this.mapDrag;
      map.jumpTo({ x: center.x + (this.mapDrag.x - x) / map.pixelsPerTile, y: center.y - (this.mapDrag.y - y) / map.pixelsPerTile });
      this.dragged = true;
    }
    this.hud.pointer.move(x, y);
    if (this.inOverview) this.lookInOverview();
  }
  /** The overview says where to look as long as the mouse is on it: false when it is not. */
  private lookInOverview() {
    const { pointer, worldMap } = this.hud, { x, y } = pointer.mouse, small = pointer.at(x, y).path.find(({ definition }) => definition.contentType === MAP_OVERVIEW);
    if (worldMap.id !== -1 && small) worldMap.jumpIn(worldMap.overviewOf(small.box), x, y);
    return small !== undefined;
  }
  /** Whether the mouse is on the open world map, not on something over it. */
  private get onMap() { const { pointer: { mouse }, worldMap } = this.hud; return worldMap.id !== -1 && mapLayerAt(this.hud, mouse.x, mouse.y) !== undefined; }
  press() {
    this.dragged = false;
    this.fromMap = this.onMap;
    const { pointer, worldMap } = this.hud, { x, y } = pointer.mouse;
    if (worldMap.id !== -1 && !this.choosing && !pointer.options(x, y).length) {
      this.inOverview = this.lookInOverview();
      if (this.fromMap) this.mapDrag = { x, y, center: worldMap.center };
    }
    this.hud.pointer.press();
  }
  release() {
    // what the map has at a point is for a press that began on the map
    this.dragged ||= this.inOverview || this.fromMap !== this.onMap;
    this.mapDrag = null;
    this.inOverview = false;
    this.dragged = this.hud.pointer.release() || this.dragged;
  }
  /** True when something under the mouse scrolls, or covers the world. */
  wheel(notches: number) {
    const { pointer } = this.hud, { x, y } = pointer.mouse;
    if (this.minimap.state === 0 && this.minimapAt(x, y)) { this.minimap.wheel(notches); return true; }
    return pointer.wheel(notches) === "heard" || this.coversAt(x, y);
  }

  // --- keyboard

  private get writing() { return TEXTS.includes(this.hud.vars.get(CLIENT, KEYBOARD_FOR) as number); }
  get typing() {
    const { components, input } = this.hud, { shown } = this.hud.layout();
    // a panel that listens to the keyboard is a text to fill in
    return this.writing || input.focused !== null || components.listening("key").some((uid) => uid >>> 16 !== SCREEN && shown.has(uid));
  }
  private hold(e: KeyboardEvent) {
    const writes = e.getModifierState("AltGraph"); // the key for the third sign on a key, which Windows also calls Ctrl and Alt
    this.held = { shift: e.shiftKey, ctrl: e.ctrlKey && !writes, alt: e.altKey && !writes };
  }

  /** True when the key did something. */
  key(e: KeyboardEvent): boolean {
    this.hold(e);
    const { hud } = this, key = gameKey(e.code), character = e.key.length === 1 ? e.key.codePointAt(0)! : -1;
    if (this.other?.key(key)) return true;
    if (key === ESCAPE && this.choosing) { this.stopChoosing(); return true; }
    if (hud.input.key(key, character)) return true;
    const plain = character !== -1 && !this.held.ctrl && !this.held.alt;
    // a key can be both: the scripts take shortcuts away when they want what is typed for themselves
    const shortcut = !(this.writing && plain) && this.shortcut(key, e.repeat);
    return this.told(key, character) || shortcut;
  }
  private told(key: number, character: number) {
    const { hud } = this, { shown } = hud.layout();
    return hud.components.listening("key").filter((uid) => shown.has(uid) && hud.fire(uid, "key", { key, character })).length > 0;
  }
  /** The first line of a text, sign by sign as if it was typed; only while there is something to fill in. */
  paste(text: string) {
    if (!this.typing) return;
    for (const sign of text.trim().split(/[\r\n]/)[0]) if (!this.hud.input.key(NO_KEY, sign.codePointAt(0)!)) this.told(NO_KEY, sign.codePointAt(0)!);
  }

  /** The shown components can have keys for their options. */
  private shortcut(key: number, again: boolean): boolean {
    const held = (this.held.alt ? ALT : 0) | (this.held.ctrl ? CTRL : 0) | (this.held.shift ? SHIFT : 0);
    for (const { uid, definition } of this.hud.layout().shown.values()) for (const shortcut of definition.shortcuts) {
      if (shortcut.key !== key || (shortcut.held !== ANY_HELD && (shortcut.held & ~NOTHING_HELD) !== held)) continue;
      const name = `${uid} ${shortcut.option}`, since = this.clock - (this.repeated.get(name) ?? -Infinity);
      if (again && (shortcut.rate < 0 || since < shortcut.rate)) return true;
      this.repeated.set(name, this.clock);
      if (shortcut.option === AIMING) this.hud.pointer.aimWith(uid); else this.hud.pointer.choose(uid, shortcut.option);
      return true;
    }
    return false;
  }
}

const isWorldMap = ({ definition: { contentType } }: Placed) => contentType === MAP_VIEW || contentType === MAP_OVERVIEW;
const isFilm = ({ definition: { content } }: Placed) => content.kind === "opaque" && content.type === FILM_TYPE;
const isMap = ({ definition: { contentType } }: Placed) => [MINIMAP, COMPASS, MAP_VIEW, MAP_OVERVIEW].includes(contentType);

/** Areas that touch each other become one, and so do all when they are many. */
function joined(areas: Rect[]): Rect[] {
  const both = (a: Rect, b: Rect): Rect => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y }; };
  const out: Rect[] = [];
  for (let area of areas) {
    for (let i = 0; i < out.length;) {
      const { x, y, width, height } = out[i];
      if (area.x <= x + width && x <= area.x + area.width && area.y <= y + height && y <= area.y + area.height) { area = both(area, out[i]); out.splice(i, 1); i = 0; } else i++;
    }
    out.push(area);
  }
  return out.length > MAX_AREAS ? [out.reduce(both)] : out;
}
