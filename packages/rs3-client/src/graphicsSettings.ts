import type { GraphicsOptions } from "../../rs3-render/src/graphics.ts";
import { keep, kept } from "./storage.ts";

/**
 * The graphics settings the player chooses, and what they mean for the renderer. The names, the presets and which
 * options each preset sets are the live game's (wiki "Graphics settings" revision 37338236: six presets Min to
 * Ultra+, and choosing an option by hand turns on "custom"). Only options this renderer has a lever for are here;
 * the rest of that page (brightness, textures, particles, volumetric lighting and more) is listed as not there in
 * docs/UI-GUIDE.md section G. Ultra is what the renderer always did, so a first visit looks as it did.
 * UNRESOLVED: what the live game's anti-aliasing qualities are in samples, and its shadow qualities in texels;
 * the numbers below are ours, chosen so Ultra is today's picture. Its FXAA (the Medium preset) is MSAA here,
 * as there is no FXAA pass. Ultra+ is not offered: it would be more than the renderer ever drew.
 */
export interface GraphicsSettings {
  /** a preset's name, or "Custom" once an option is chosen by hand */
  preset: string;
  drawDistance: number;
  shadows: boolean;
  shadowQuality: number;
  antiAliasing: number;
  waterDetail: number;
  ambientOcclusion: boolean;
  bloom: number;
  /** game render scaling, percent; presets do not change it, as in the live game */
  renderScaling: number;
}

/** One choice of an option: what it is called, and what the renderer is told. */
export interface GraphicsChoice<T> { name: string; value: T }

export const DRAW_DISTANCES: GraphicsChoice<number>[] = [
  { name: "Low", value: 31 }, { name: "Medium", value: 66 }, { name: "High", value: 98 }, { name: "Ultra", value: 130 },
];
export const SHADOW_QUALITIES: GraphicsChoice<[number, number]>[] = [
  { name: "Low", value: [1024, 1024] }, { name: "Medium", value: [2048, 1024] },
  { name: "High", value: [4096, 2048] }, { name: "Ultra", value: [4096, 4096] },
];
export const ANTI_ALIASING: GraphicsChoice<number>[] = [
  { name: "Off", value: 0 }, { name: "Low", value: 2 }, { name: "Medium", value: 4 }, { name: "High", value: 8 },
];
export const WATER_DETAILS = ["Low", "Medium", "High", "Ultra"];
export const BLOOMS: GraphicsChoice<number>[] = [
  { name: "Off", value: 0 }, { name: "Low", value: 0.5 }, { name: "Medium", value: 0.75 }, { name: "High", value: 1 },
];
/** 50 to 200 in steps of 10, as the live game has it */
export const RENDER_SCALINGS = Array.from({ length: 16 }, (_, i) => 50 + i * 10);

type Preset = Omit<GraphicsSettings, "preset" | "renderScaling">;
/** The preset table of the wiki page above, for the options that are here. */
export const GRAPHICS_PRESETS: Record<string, Preset> = {
  Minimum: { drawDistance: 0, shadows: false, shadowQuality: 0, antiAliasing: 0, waterDetail: 0, ambientOcclusion: false, bloom: 0 },
  Low: { drawDistance: 0, shadows: true, shadowQuality: 0, antiAliasing: 0, waterDetail: 0, ambientOcclusion: false, bloom: 0 },
  Medium: { drawDistance: 1, shadows: true, shadowQuality: 1, antiAliasing: 1, waterDetail: 1, ambientOcclusion: false, bloom: 1 },
  High: { drawDistance: 2, shadows: true, shadowQuality: 2, antiAliasing: 2, waterDetail: 2, ambientOcclusion: false, bloom: 2 },
  Ultra: { drawDistance: 3, shadows: true, shadowQuality: 3, antiAliasing: 2, waterDetail: 3, ambientOcclusion: true, bloom: 3 },
};
export const PRESET_NAMES = Object.keys(GRAPHICS_PRESETS);

export const DEFAULT_SETTINGS: GraphicsSettings = { preset: "Ultra", ...GRAPHICS_PRESETS.Ultra, renderScaling: 100 };

const SAVED = "graphics settings";
const at = (value: unknown, choices: readonly unknown[], fallback: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= 0 && value < choices.length ? value : fallback;

/** Settings as they can be used, whatever was kept: a damaged or older record reads as the defaults it cannot name. */
export function usableSettings(saved: unknown): GraphicsSettings {
  const d = DEFAULT_SETTINGS, s = (saved && typeof saved === "object" ? saved : {}) as Partial<GraphicsSettings>;
  return {
    preset: typeof s.preset === "string" && (s.preset in GRAPHICS_PRESETS || s.preset === "Custom") ? s.preset : d.preset,
    drawDistance: at(s.drawDistance, DRAW_DISTANCES, d.drawDistance),
    shadows: typeof s.shadows === "boolean" ? s.shadows : d.shadows,
    shadowQuality: at(s.shadowQuality, SHADOW_QUALITIES, d.shadowQuality),
    antiAliasing: at(s.antiAliasing, ANTI_ALIASING, d.antiAliasing),
    waterDetail: at(s.waterDetail, WATER_DETAILS, d.waterDetail),
    ambientOcclusion: typeof s.ambientOcclusion === "boolean" ? s.ambientOcclusion : d.ambientOcclusion,
    bloom: at(s.bloom, BLOOMS, d.bloom),
    renderScaling: typeof s.renderScaling === "number" && RENDER_SCALINGS.includes(s.renderScaling) ? s.renderScaling : d.renderScaling,
  };
}

/** The settings this computer kept, or the defaults on a first visit. */
export function savedGraphics(): GraphicsSettings {
  try { return usableSettings(JSON.parse(kept(SAVED) ?? "null")); } catch { return { ...DEFAULT_SETTINGS }; }
}

export function keepGraphics(settings: GraphicsSettings) {
  keep(SAVED, JSON.stringify(settings));
}

/** A preset chosen: its options, and the render scaling left as it was. */
export function withPreset(settings: GraphicsSettings, preset: string): GraphicsSettings {
  const chosen = GRAPHICS_PRESETS[preset];
  return chosen ? { ...settings, ...chosen, preset } : settings;
}

/** One option chosen by hand: the preset is custom from then on, as in the live game. */
export function withOption<K extends keyof GraphicsSettings>(settings: GraphicsSettings, option: K, value: GraphicsSettings[K]): GraphicsSettings {
  return { ...settings, [option]: value, preset: "Custom" };
}

/** What the renderer is told. Water mirrors from High detail up, as in the live game. */
export function rendererGraphics(settings: GraphicsSettings): GraphicsOptions {
  const [shadowMapSize, farShadowMapSize] = SHADOW_QUALITIES[settings.shadowQuality].value;
  return {
    drawDistance: DRAW_DISTANCES[settings.drawDistance].value,
    shadows: settings.shadows,
    shadowMapSize, farShadowMapSize,
    bloom: BLOOMS[settings.bloom].value,
    ambientOcclusion: settings.ambientOcclusion,
    samples: ANTI_ALIASING[settings.antiAliasing].value,
    waterReflections: settings.waterDetail >= 2,
  };
}
