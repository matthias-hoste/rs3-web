import type { Rs3ThreeWorldRenderer } from "../../rs3-render/src/world/Rs3ThreeWorldRenderer.ts";
import { MenuKind, type MenuEntry } from "../../rs3-ui/src/hud/minimenu.ts";
import type { MenuOption } from "../../rs3-ui/src/hud/pointer.ts";
import type { MarkerColour } from "./clickMarker.ts";
import type { WorldMenu } from "./entities/worldMenu.ts";
import type { GameInterface } from "./gameInterface.ts";

interface Host {
  canvas: HTMLCanvasElement;
  world: Rs3ThreeWorldRenderer;
  menu: WorldMenu;
  ui(): GameInterface | null;
  walk(x: number, y: number): void;
  mark(x: number, y: number, colour: MarkerColour): void;
}

/** Finding out what is under the mouse takes the graphics card a while: no more often than this. */
const LOOK_EVERY_MS = 100;
/** While only the view moves (the camera turning) and not the mouse. */
const ORBIT_LOOK_MS = 200;
/** While neither the mouse nor the view moves, only something walking under it changes it: so less often. */
const IDLE_LOOK_MS = 500;
/** Choosing up or down needs the menu. */
const ASKS_FIRST = "Climb";

/** The mouse on the world and on the interface over it: what is under it, clicks, and the right-click menu. */
export class Mouse {
  private readonly host: Host;
  private at = { x: -1, y: -1 };
  private lookedAt = 0;
  /** where the mouse was, and which view, when it last looked */
  private lastX = NaN;
  private lastY = NaN;
  private lastViewVersion = -1;
  /** a look whose answer is still on its way from the graphics card */
  private pickingInFlight = false;
  /** the button went down on a menu or list that was open: that closes it, and the click is not for what is below */
  private chose = false;
  /** what the button went down on: the world, or the interface, with what a click does there. A click that ends on something else is none. */
  private pressed: "world" | MenuOption | undefined = "world";

  constructor(host: Host) {
    this.host = host;
    const { canvas } = host;
    addEventListener("pointermove", (e) => { this.at = { x: e.clientX, y: e.clientY }; });
    addEventListener("pointerdown", (e) => { // before the interface hears of it, whose scripts may put something else there
      const ui = host.ui();
      this.chose = ui?.choosing ?? false;
      this.pressed = ui?.covers(e.clientX, e.clientY) ? ui.options(e.clientX, e.clientY)[0] : "world";
    }, { capture: true });
    canvas.addEventListener("click", (e) => this.click(e.clientX, e.clientY));
    canvas.addEventListener("contextmenu", (e) => { e.preventDefault(); this.openMenu(e.clientX, e.clientY); });
  }

  /** Once per drawn frame: what the hint at the mouse is about. */
  update(now: number) {
    const ui = this.host.ui();
    if (!ui || ui.menu.open || this.pickingInFlight) return;
    const { x, y } = this.at, view = this.host.world.viewVersion ?? 0;
    const mouseMoved = x !== this.lastX || y !== this.lastY, viewChanged = view !== this.lastViewVersion;
    if (now - this.lookedAt < (mouseMoved ? LOOK_EVERY_MS : viewChanged ? ORBIT_LOOK_MS : IDLE_LOOK_MS)) return;
    this.lookedAt = now;
    this.lastX = x; this.lastY = y; this.lastViewVersion = view;
    if (x < 0) { ui.menu.hovered = []; return; }
    if (!this.host.menu.atAsync || ui.covers(x, y)) { ui.menu.hovered = this.entries(x, y); return; }
    this.pickingInFlight = true;
    const aim = ui.aim ?? null;
    // stale when the mouse or the interface moved on while the graphics card was busy; not the view, which turns a little
    // every frame while the camera does: the answer is a frame or two old then, which is better than none
    const stale = () => this.host.ui() !== ui || ui.menu.open || this.at.x !== x || this.at.y !== y || (ui.aim ?? null) !== aim;
    this.host.menu.atAsync(x, y, aim)
      .then((found) => {
        if (found === null) { this.lastX = NaN; return; } // the picker was busy: look again soon, not after the idle wait
        if (!stale()) ui.menu.hovered = this.entries(x, y, found);
      })
      .catch(() => { if (!ui.menu.open) ui.menu.hovered = this.entries(x, y); })
      .finally(() => { this.pickingInFlight = false; });
  }

  /** Everything that can be done at a point; the first is what a click does. `found`: what the menu found there already. */
  private entries(x: number, y: number, found?: ReturnType<WorldMenu["at"]>): MenuEntry[] {
    const { world, menu, walk, mark } = this.host, ui = this.host.ui(), aim = ui?.aim ?? null;
    const done = (entry: MenuEntry, colour: MarkerColour): MenuEntry => ({ ...entry, act: () => { entry.act(); ui?.stopAim(); mark(x, y, colour); } });
    const cancel: MenuEntry = { kind: MenuKind.Other, verb: "Cancel", name: "", act: () => ui?.stopAim() };
    if (ui?.covers(x, y)) return [...ui.options(x, y).map((option) => ({ ...option, kind: MenuKind.Component })), cancel];
    const { first, low } = found ?? menu.at(x, y, aim), tile = world.pickTile(x, y);
    const walking: MenuEntry[] = tile && !aim ? [done({ kind: MenuKind.Other, verb: "Walk here", name: "", act: () => walk(tile.x, tile.y) }, "yellow")] : [];
    return [...first.map((entry) => done(entry, "red")), ...walking, ...low.map((entry) => done(entry, "red")), cancel];
  }

  private click(x: number, y: number) {
    const ui = this.host.ui();
    if (this.chose || ui?.dragged) return;
    if (this.pressed !== "world") {
      const option = ui?.clicked(this.pressed, x, y);
      if (option) option.act(); else ui?.stopAim();
      return;
    }
    if (ui?.covers(x, y)) return;
    const [first] = this.entries(x, y);
    if (first.verb === ASKS_FIRST) this.openMenu(x, y); else first.act();
  }

  private openMenu(x: number, y: number) {
    const entries = this.entries(x, y);
    if (entries.length > 1) this.host.ui()?.openMenu(x, y, entries);
  }
}
