import { FOV, Rs3ThreeWorldRenderer } from "../../rs3-render/src/world/Rs3ThreeWorldRenderer.ts";
import { CloseCode, isPlayerName, MessageKind, NO_CHILD, RUN_BUTTON, walkTargetOf, type ClientPacket, type ServerPacket } from "../../rs3-protocol/src/index.ts";
import { CacheClient } from "../../rs3-formats/src/client.ts";
import { loadClickMarker, type MarkerColour } from "./clickMarker.ts";
import { Arriving } from "./arriving.ts";
import { AudioPlayer, MUTED } from "./audio.ts";
import { loginSong } from "./audio/loginSong.ts";
import { Connection } from "./connection.ts";
import { CameraReturn, CutsceneCamera, viewOf } from "./cutsceneCamera.ts";
import { Entities } from "./entities/entities.ts";
import { OverheadView } from "./entities/overheadView.ts";
import { Npc } from "./entities/npc.ts";
import { Player } from "./entities/player.ts";
import { targetOf } from "./entities/target.ts";
import { WorldMenu } from "./entities/worldMenu.ts";
import { FollowCamera } from "./followCamera.ts";
import { GameInterface, savedOptions, type InterfaceHost } from "./gameInterface.ts";
import { GraphicsPanel } from "./graphicsPanel.ts";
import { keepGraphics, rendererGraphics, savedGraphics, type GraphicsSettings } from "./graphicsSettings.ts";
import { ModelPictures } from "../../rs3-ui/src/hud/models.ts";
import { listen } from "./listen.ts";
import { leaveGame, LoginScreen, tokenOf, wasLeft } from "./login.ts";
import { Minimap, type MapView } from "./minimap.ts";
import { Mouse } from "./mouse.ts";
import { Roofs } from "./roofs.ts";
import { keep, kept } from "./storage.ts";

/**
 * The game page: the game's own login screen, then the world with the game's interface over it.
 * Click to walk or use things, right-click for a menu, R switches between walking and running, Enter starts a chat line.
 *   ?name=   enter as this player at once; the login screen comes only when the server wants a password
 *   ?cache=  cache service address, on the computer the server runs on: a link must not bring someone else's files
 */

const params = new URLSearchParams(location.search);
const isHere = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
const cacheBase = (isHere && params.get("cache")) || location.origin;
const canvas = document.getElementById("world") as HTMLCanvasElement;
const status = document.getElementById("status")!;
const showStatus = (text: string) => { status.textContent = text; };
/** Remembered once the world was seen here: from then on most of it is in the browser. */
const VISITED = "visited";
const NO_SONG = -1, NOWHERE: MapView = { x: 0, y: 0, plane: 0, heading: 0 };

async function start() {
  showStatus("Loading…");
  const cache = await CacheClient.connect(cacheBase).catch(() => { throw new Error(`The game's files at ${cacheBase} do not answer.`); });
  // the graphics this computer chose last time (graphicsSettings.ts); Ultra, as it always was, on a first visit
  let graphics: GraphicsSettings = savedGraphics();
  const world = new Rs3ThreeWorldRenderer({ cacheBase, workerUrl: "/world-worker.js", maxVisualLevel: 3, graphics: rendererGraphics(graphics) });
  world.attach(canvas);
  const camera = new FollowCamera();

  const roofs = new Roofs((rx, ry) => world.regionCollision(rx, ry));
  const minimap = new Minimap(world, cache), models = new ModelPictures(cache);
  let showMarker = (_x: number, _y: number, _colour: MarkerColour) => {};
  loadClickMarker(cache).then((show) => { showMarker = show; }, (e) => console.error("click marker:", e));

  let cutscene: CutsceneCamera | null = null, returning: CameraReturn | null = null;
  const arriving = new Arriving((at) => connection.send({ type: "arrived", ...at }), () => document.hidden);
  document.addEventListener("visibilitychange", () => arriving.hidden());
  let connected = false;
  /** Tells the server what was clicked on, and shows at once where that is. */
  const go = (packet: ClientPacket) => {
    if (!connected) return; // nobody would say when it is over
    connection.send(packet);
    const target = walkTargetOf(packet);
    if (target) entities.destination.aim(target);
  };
  const walkTo = (x: number, y: number) => go({ type: "walk", x, y });
  const pressRun = () => connection.send({ type: "if_button", component: RUN_BUTTON, child: NO_CHILD, item: -1, option: 1 });
  const varps = new Map<number, number>();
  let ui: GameInterface | null = null;
  let varsSeen = 0;
  const vars = { varp: (id: number) => varps.get(id) ?? 0, varbit: (id: number) => ui?.varbit(id) ?? 0 };
  const entities = new Entities(world, cache, vars), overheads = new OverheadView(world, entities, cache, vars), audio = new AudioPlayer(cache, world, (id) => connection.send({ type: "song_end", id }));
  minimap.entities = entities; minimap.vars = vars;
  world.onLocsChanged = (sx, sy) => minimap.refresh(sx, sy);
  world.vars = vars;
  const options = savedOptions(() => audio.follow(options, connected));
  audio.follow(options, connected);
  /** what the server said before the interface was there */
  const early: ServerPacket[] = [];
  const host: InterfaceHost = {
    get playerName() { return entities.me?.name || (login.who?.name ?? ""); },
    options,
    send: (packet) => connection.send(packet),
    combatLevel: () => entities.me?.combatLevel ?? 0,
    look: () => entities.me?.currentLook ?? null,
    target: (index) => { const npc = entities.find({ npc: true, index }); return npc instanceof Npc ? targetOf(npc, world) : null; },
    usePlayer(option, name) {
      const same = (other: string) => other.replaceAll("\u00a0", " ").toLowerCase() === name.replaceAll("\u00a0", " ").toLowerCase();
      const other = [...entities.all].find((being) => being instanceof Player && being !== entities.me && same(being.name));
      if (other) go({ type: "use_player", index: other.who.index, option: option - 1 });
      else ui?.receive({ type: "message", kind: MessageKind.Game, name: "", text: `Unable to find ${name}.` }); // UNRESOLVED: the live game's words
    },
    walk: (x, y) => walkTo(x, y),
    worldMapPlaces: async (id) => {
      const { places, error } = await world.worldMapPlaces(id);
      if (!places) throw new Error(error);
      return places;
    },
    face: (heading) => camera.face(heading),
    setWalkMarker: (model) => { entities.destination.model = model; },
    playSound: (sound) => audio.play(sound),
    soundGroup: (group, plays) => audio.group(group, plays),
    filmSound: () => audio.filmSound(),
  };
  /** whether there is a world to see without the interface, or with it once it stands */
  let uiTried = false;
  const makeInterface = () => GameInterface.create(cache, models, minimap, host).then((made) => {
    if (!made) { console.error("No /cs2-opcodes.json: running without the game's interface (docs/formats/cs2.md)."); return; }
    for (const packet of early.splice(0)) made.receive(packet);
    ui = made;
  }).catch((e) => console.error("interface:", e)).finally(() => { uiTried = true; });
  const onPacket = (p: ServerPacket) => {
    entities.receive(p);
    if (p.type === "welcome") { connected = true; login.welcome(); audio.follow(options, connected); audio.loginSong(NO_SONG); makeInterface(); }
    else if (p.type === "camera") { if (p.reset) cutscene = returning = null; else camera.force(p.pitch / 8, p.yaw / 8); }
    else if (p.type === "cutscene_camera") { cutscene = new CutsceneCamera(p); returning = null; }
    else if (p.type === "camera_return") { if (cutscene) returning = new CameraReturn(cutscene); cutscene = null; }
    else if (p.type === "place") arriving.place(p);
    else if (p.type === "varps") for (const { id, value } of p.values) varps.set(id, value);
    else if (p.type === "locs") { world.changeLocs([
      ...p.removed.map((l) => ({ op: "del" as const, id: l.id, x: l.x, y: l.y, plane: l.level, type: l.shape })),
      ...p.added.map((l) => ({ op: "add" as const, id: l.id, x: l.x, y: l.y, plane: l.level, type: l.shape, rotation: l.rotation })),
    ], p.reset); }
    if (ui) ui.receive(p); else early.push(p);
    audio.receive(p);
  };
  const connection = new Connection(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}`, cache.cacheId, {
    packet: onPacket,
    refused: (reason, message) => login.refused(reason, message),
    kept: (token) => login.kept(token),
    lost: (code, reason) => {
      if (code === CloseCode.LoggedOut) { leaveGame(); return; }
      const was = connected;
      if (!was) login.lost(code, reason);
      connected = false;
      entities.destination.receive({ type: "map_flag", to: [] });
      say(reason || "Connection lost. Trying again…", ...(was && reason ? ["Reload the page to play here."] : []));
    },
  });
  const login: LoginScreen = new LoginScreen({ connection, openScreen: (screen) => {
    loginSong(cache).then((id) => { if (!connected) audio.loginSong(id); }, (e) => console.error("login song:", e));
    return GameInterface.create(cache, models, minimap, host, screen);
  } });
  const front = () => login.ui ?? (connected ? ui : null);
  const say = (...lines: string[]) => { showStatus(lines.join("\n")); login.tell(lines.join("<br>")); };

  let ratio = 0;
  const resize = () => {
    ratio = devicePixelRatio;
    // game render scaling: the world picture finer or coarser than the page, the interface as it was
    world.resize(innerWidth, innerHeight, devicePixelRatio * graphics.renderScaling / 100);
    overheads.resize();
    for (const screen of [ui, login.ui]) screen?.resize();
  };
  addEventListener("resize", resize);
  resize();
  // the settings window's graphics tab is the client's to draw (graphicsPanel.ts); a choice applies at once and is kept
  const panel = new GraphicsPanel(graphics, (chosen) => {
    graphics = chosen;
    keepGraphics(graphics);
    world.setGraphics(rendererGraphics(graphics));
    resize();
  });
  listen(canvas, camera, front, pressRun);
  const menu = new WorldMenu(world, entities, vars, go);
  const mouse = new Mouse({ canvas, world, menu, ui: front, walk: walkTo, mark: (x, y, colour) => showMarker(x, y, colour) });

  let last = performance.now(), arrived = false;
  const frame = (now: number) => {
    requestAnimationFrame(frame);
    const passed = now - last, dt = Math.min(100, passed);
    last = now;
    if (ratio !== devicePixelRatio) resize(); // moved to another screen, which is no event
    camera.update(dt);
    login.ui?.update(passed, NOWHERE);
    panel.place(ui?.graphicsTab() ?? null); // over the graphics tab while it is open, gone when it closes
    status.hidden = !!login.ui?.laidOut || !!ui?.isCovered; // they say the same themselves
    const { me } = entities;
    if (!me) return;
    entities.move(passed);
    const { x, y } = me;
    ui?.update(passed, { x, y, plane: me.plane, heading: camera.heading }); // also while there is no world yet
    // either also loads the map around what it looks at
    cutscene?.update(passed);
    if (cutscene) world.setFreeCamera(cutscene.place, cutscene.target, me.plane, cutscene.fov);
    else {
      const own = camera.at(x, y, me.plane, (...at) => world.groundHeight(...at)), on = returning?.towards(viewOf(own, world.groundHeight(x, y, me.plane), FOV), passed) ?? null;
      if (on) world.setFreeCamera(on.place, on.target, me.plane, on.fov); else { returning = null; world.setCamera(own); }
    }
    world.openRoofs(roofs.open(me, world.cameraTile), me.plane);
    const here = world.hasArrived(x, y);
    if (here === document.body.classList.contains("travelling")) document.body.classList.toggle("travelling", !here);
    if (!here) {
      if (me.model !== undefined) world.actors.info(me.model); // already loads it
      if (connected) say(`Loading the world… ${Math.round((world.fetched + cache.stats.bytes) / 1e6)} MB`, ...(kept(VISITED) ? [] : ["The first visit takes about a minute."]));
      return;
    }
    if (connected) showStatus("");
    arriving.drawn();
    const drawn = entities.draw(passed);
    audio.update(passed, { x, y, plane: me.plane, heading: camera.heading }, drawn, me.key);
    if (!ui?.showsFilm) { world.render(dt); overheads.draw(); } // nothing of it can be seen
    if (login.ui && uiTried && (!ui || ui.stands)) login.close();
    if (!arrived) { arrived = true; keep(VISITED, "1"); }
    mouse.update(now);
    if (ui && ui.varsClock !== varsSeen) { varsSeen = ui.varsClock; world.varsChanged(); audio.mute(MUTED.map((bit) => ui!.varbit(bit) === 1)); }
  };
  requestAnimationFrame(frame);
  (window as any).rs3 = { world, camera, audio, entities, get me() { return entities.me; }, get ui() { return ui; }, login }; // for the console
  const asked = params.get("name") ?? "";
  if (isPlayerName(asked) && !wasLeft()) login.enter({ name: asked, token: tokenOf(asked), password: null, isNew: false, remember: true, insist: true });
  else await login.open(asked);
}

start().catch((e) => { console.error(e); showStatus((e as Error).message); });
