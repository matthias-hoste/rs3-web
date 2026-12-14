import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SETTINGS, GRAPHICS_PRESETS, rendererGraphics, usableSettings, withOption, withPreset,
} from "../src/graphicsSettings.ts";

test("Ultra is the picture the renderer always drew, and a first visit gets it", () => {
  assert.deepEqual(rendererGraphics(DEFAULT_SETTINGS), {
    drawDistance: 130, shadows: true, shadowMapSize: 4096, farShadowMapSize: 4096,
    bloom: 1, ambientOcclusion: true, samples: 4, waterReflections: true,
  });
  assert.deepEqual(usableSettings(null), DEFAULT_SETTINGS);
  assert.deepEqual(usableSettings("damaged"), DEFAULT_SETTINGS);
});

test("the presets set what the live game's preset table sets, and leave render scaling alone", () => {
  const scaled = { ...DEFAULT_SETTINGS, renderScaling: 60 };
  const minimum = withPreset(scaled, "Minimum");
  assert.equal(minimum.renderScaling, 60);
  assert.deepEqual(rendererGraphics(minimum), {
    drawDistance: 31, shadows: false, shadowMapSize: 1024, farShadowMapSize: 1024,
    bloom: 0, ambientOcclusion: false, samples: 0, waterReflections: false,
  });
  // Medium is the first with bloom and the last without water reflections or ambient occlusion
  const medium = rendererGraphics(withPreset(DEFAULT_SETTINGS, "Medium"));
  assert.deepEqual([medium.drawDistance, medium.bloom, medium.waterReflections, medium.ambientOcclusion], [66, 0.5, false, false]);
  const high = rendererGraphics(withPreset(DEFAULT_SETTINGS, "High"));
  assert.deepEqual([high.drawDistance, high.bloom, high.waterReflections, high.ambientOcclusion], [98, 0.75, true, false]);
  assert.deepEqual(Object.keys(GRAPHICS_PRESETS), ["Minimum", "Low", "Medium", "High", "Ultra"]);
});

test("an option chosen by hand makes the preset custom, and damaged choices read as the defaults", () => {
  const chosen = withOption(DEFAULT_SETTINGS, "drawDistance", 0);
  assert.equal(chosen.preset, "Custom");
  assert.equal(rendererGraphics(chosen).drawDistance, 31);
  const damaged = usableSettings({ preset: "Ultra+", drawDistance: 9, shadows: "yes", renderScaling: 55, bloom: 2 });
  assert.deepEqual(damaged, { ...DEFAULT_SETTINGS, bloom: 2 });
});
