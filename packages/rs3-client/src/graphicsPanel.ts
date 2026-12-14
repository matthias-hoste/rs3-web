import {
  ANTI_ALIASING, BLOOMS, DRAW_DISTANCES, PRESET_NAMES, RENDER_SCALINGS, SHADOW_QUALITIES, WATER_DETAILS,
  withOption, withPreset, type GraphicsSettings,
} from "./graphicsSettings.ts";

/**
 * The controls of the graphics tab, drawn by the client over the tab's place: interface 1426 is empty in the cache,
 * as the live client draws it itself (docs/formats/interfaces.md), so there is nothing of the game's to click.
 * The panel is a page element over the interface canvas, so its clicks never reach the world or the interface;
 * it takes no keyboard focus, and Escape still reaches the game, which closes the settings window.
 */
interface Row {
  label: string;
  value: (s: GraphicsSettings) => string;
  choose: (s: GraphicsSettings, step: number) => GraphicsSettings;
}

const cycle = (at: number, count: number, step: number) => (at + step + count) % count;
const choice = <K extends "drawDistance" | "shadowQuality" | "antiAliasing" | "waterDetail" | "bloom">(
  label: string, option: K, names: string[],
): Row => ({
  label,
  value: (s) => names[s[option]],
  choose: (s, step) => withOption(s, option, cycle(s[option], names.length, step)),
});
const toggle = <K extends "shadows" | "ambientOcclusion">(label: string, option: K, on: string): Row => ({
  label,
  value: (s) => (s[option] ? on : "Off"),
  choose: (s) => withOption(s, option, !s[option]),
});

const ROWS: Row[] = [
  {
    label: "Preset",
    value: (s) => s.preset,
    choose: (s, step) => {
      const at = PRESET_NAMES.indexOf(s.preset);
      return withPreset(s, PRESET_NAMES[at < 0 ? (step > 0 ? 0 : PRESET_NAMES.length - 1) : cycle(at, PRESET_NAMES.length, step)]);
    },
  },
  choice("Draw Distance", "drawDistance", DRAW_DISTANCES.map((c) => c.name)),
  toggle("Shadows", "shadows", "On"),
  choice("Shadow Quality", "shadowQuality", SHADOW_QUALITIES.map((c) => c.name)),
  choice("Anti-Aliasing", "antiAliasing", ANTI_ALIASING.map((c) => c.name)),
  choice("Water Detail", "waterDetail", WATER_DETAILS),
  toggle("Ambient Occlusion", "ambientOcclusion", "HBAO"),
  choice("Bloom", "bloom", BLOOMS.map((c) => c.name)),
  {
    label: "Game Render Scaling",
    value: (s) => `${s.renderScaling}%`,
    choose: (s, step) => withOption(s, "renderScaling", RENDER_SCALINGS[cycle(RENDER_SCALINGS.indexOf(s.renderScaling), RENDER_SCALINGS.length, step)]),
  },
];

export class GraphicsPanel {
  private element = document.createElement("div");
  private settings: GraphicsSettings;
  private shown = "";
  private changed: (settings: GraphicsSettings) => void;

  constructor(settings: GraphicsSettings, changed: (settings: GraphicsSettings) => void) {
    this.settings = settings;
    this.changed = changed;
    const style = this.element.style;
    Object.assign(style, {
      position: "fixed", zIndex: "2", display: "none", overflowY: "auto", boxSizing: "border-box",
      padding: "10px 14px", background: "rgb(16 12 8 / .92)", color: "#d8c9a3", font: "13px sans-serif",
    });
    // the game's keys are the game's: nothing here takes focus, and only Escape goes through, to close the window
    this.element.addEventListener("mousedown", (e) => e.preventDefault());
    this.element.addEventListener("keydown", (e) => { if (e.key !== "Escape") e.stopPropagation(); });
    this.element.addEventListener("wheel", (e) => e.stopPropagation(), { passive: true });
    this.element.addEventListener("contextmenu", (e) => e.preventDefault());
    document.body.append(this.element);
    this.draw();
  }

  /** Where the graphics tab is on the page, or null when it is not open; called every frame, drawn only on change. */
  place(box: { x: number; y: number; width: number; height: number } | null) {
    const key = box ? `${box.x},${box.y},${box.width},${box.height}` : "";
    if (key === this.shown) return;
    this.shown = key;
    if (!box) { this.element.style.display = "none"; return; }
    Object.assign(this.element.style, {
      display: "block", left: `${box.x}px`, top: `${box.y}px`, width: `${box.width}px`, height: `${box.height}px`,
    });
  }

  private draw() {
    this.element.replaceChildren();
    const title = document.createElement("div");
    title.textContent = "Graphics";
    title.style.cssText = "font-size:15px;margin-bottom:8px;color:#f0e2b6";
    this.element.append(title);
    for (const row of ROWS) {
      const line = document.createElement("div");
      line.style.cssText = "display:flex;align-items:center;gap:6px;padding:3px 0";
      const label = document.createElement("span");
      label.textContent = row.label;
      label.style.cssText = "flex:1";
      const value = document.createElement("span");
      value.textContent = row.value(this.settings);
      value.style.cssText = "min-width:76px;text-align:center;color:#fff";
      line.append(label, this.button("‹", row, -1), value, this.button("›", row, 1));
      this.element.append(line);
    }
    const note = document.createElement("div");
    note.textContent = "The rest of the live game's graphics options are not here yet.";
    note.style.cssText = "margin-top:10px;opacity:.75";
    this.element.append(note);
  }

  private button(text: string, row: Row, step: number) {
    const button = document.createElement("button");
    button.textContent = text;
    button.tabIndex = -1; // Tab belongs to the game
    button.style.cssText = "width:24px;height:22px;border:1px solid #6b5a35;border-radius:3px;background:#2a2113;color:#f0e2b6;cursor:pointer";
    button.addEventListener("click", () => {
      this.settings = row.choose(this.settings, step);
      this.draw();
      this.changed(this.settings);
    });
    return button;
  }
}
