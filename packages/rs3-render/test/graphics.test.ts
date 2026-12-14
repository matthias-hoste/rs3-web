import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_GRAPHICS, radiusOf, usableGraphics } from "../src/graphics.ts";

test("the default graphics are what the renderer always did", () => {
  assert.deepEqual(usableGraphics(), DEFAULT_GRAPHICS);
  assert.deepEqual(usableGraphics({}), {
    drawDistance: 130, shadows: true, shadowMapSize: 4096, farShadowMapSize: 4096,
    bloom: 1, ambientOcclusion: true, samples: 4, waterReflections: true,
  });
});

test("a draw distance keeps the squares its fog needs, and no more", () => {
  assert.deepEqual([31, 66, 98, 130].map(radiusOf), [1, 1, 2, 2]);
});

test("options a card could not do read as the defaults instead", () => {
  const usable = usableGraphics({ drawDistance: Number.NaN, shadowMapSize: 3000, farShadowMapSize: 2048, bloom: 7, samples: 3 });
  assert.equal(usable.drawDistance, 130);
  assert.equal(usable.shadowMapSize, 4096);
  assert.equal(usable.farShadowMapSize, 2048);
  assert.equal(usable.bloom, 1);
  assert.equal(usable.samples, 4);
});
