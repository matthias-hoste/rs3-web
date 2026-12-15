import { footprint } from "../../../rs3-collision/src/walkMap.ts";
import { DIRECTIONS } from "../../../rs3-protocol/src/index.ts";
import type { Content } from "../content.ts";
import type { Player } from "../player.ts";

/**
 * Stiles, the fence steps with "Climb over": 23 locs in the cache pin (tools/loc.ts stile), among them
 * 112215 human_wooden_fence_sty_v1 at Fred's farm, 3199,3286, type 10, 1 by 2 tiles, rotation 0. None was
 * handled, so the sheep pen could not be entered for Sheep Shearer. A stile is no wall: it stands in the
 * fence line and is crossed along its longer side, from the tile before it to the tile beyond it.
 * UNRESOLVED: the climb animation and how long the crossing takes; no recording has one. The steps are
 * walked at the player's own pace. A 1 by 1 stile's crossing way is guessed from its rotation.
 */
export function stiles(game: Content) {
  game.onLoc("any", "Climb over", async (player, stile) => {
    const [w, h] = footprint(stile);
    const vertical = w === h ? stile.rotation % 2 === 0 : h > w;
    // the two ends: the tile before the stile and the tile beyond it, along the crossing way
    const ends = vertical
      ? [{ x: clamp(player.x, stile.x, stile.x + w - 1), y: stile.y - 1 }, { x: clamp(player.x, stile.x, stile.x + w - 1), y: stile.y + h }]
      : [{ x: stile.x - 1, y: clamp(player.y, stile.y, stile.y + h - 1) }, { x: stile.x + w, y: clamp(player.y, stile.y, stile.y + h - 1) }];
    const near = Math.abs(player.x - ends[0].x) + Math.abs(player.y - ends[0].y) <= Math.abs(player.x - ends[1].x) + Math.abs(player.y - ends[1].y) ? 0 : 1;
    for (const side of [near, 1 - near]) {
      const from = ends[side], to = ends[1 - side];
      if (!player.world.ground.map.canStand(to.x, to.y, stile.plane)) continue;
      if (player.x !== from.x || player.y !== from.y) await player.walkTo(from.x, from.y);
      if (player.x !== from.x || player.y !== from.y) continue; // that end cannot be reached from here; try the other
      await cross(player, from, to);
      return;
    }
    player.message("Nothing interesting happens.");
  });
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Walks the straight line over the stile, through the fence it stands in. */
async function cross(player: Player, from: { x: number; y: number }, to: { x: number; y: number }) {
  const step = DIRECTIONS.findIndex(([x, y]) => x === Math.sign(to.x - from.x) && y === Math.sign(to.y - from.y));
  const steps = Math.abs(to.x - from.x) + Math.abs(to.y - from.y);
  await player.uninterrupted(async () => {
    player.route = Array.from({ length: steps }, () => step);
    player.passing = true;
    try { await player.until(() => player.route.length === 0); } finally { player.passing = false; }
  });
}
