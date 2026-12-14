/**
 * What the renderer can be told to do less of, for a computer that cannot do all of it. The graphics tab of the
 * settings window (interface 1426) is empty in the cache, as the live client draws it itself
 * (docs/formats/interfaces.md), so the client draws its own controls and hands the choices here.
 * The defaults are what the renderer always did, so nothing changes until somebody chooses otherwise.
 */
export interface GraphicsOptions {
  /** tiles to where the fog is complete; the live client has 29, 64, 96 and 128, plus 2, by its settings (lighting.ts) */
  drawDistance: number;
  /** the sun's shadows at all */
  shadows: boolean;
  /** texels across the near sun shadow map */
  shadowMapSize: number;
  /** texels across the far sun shadow map, which is drawn again only now and then */
  farShadowMapSize: number;
  /** how much of the environment's glow shows, 0 to 1 */
  bloom: number;
  /** the corners-and-creases shading of ambientOcclusion.ts */
  ambientOcclusion: boolean;
  /** multisample anti-aliasing samples of the scene picture; 0 is none */
  samples: number;
  /** the mirrored picture water shows; without it the water is still drawn, unmirrored */
  waterReflections: boolean;
}

export const DEFAULT_GRAPHICS: GraphicsOptions = {
  drawDistance: 130, shadows: true, shadowMapSize: 4096, farShadowMapSize: 4096, bloom: 1, ambientOcclusion: true, samples: 4, waterReflections: true,
};

/** Map squares kept around the focus for a draw distance: enough that the fog, not the edge of the world, ends the view. */
export const radiusOf = (drawDistance: number) => (drawDistance > 66 ? 2 : 1);

const between = (value: number, low: number, high: number, fallback: number) =>
  Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback;

/** Options as they can be used, whatever was asked for: a saved choice may be damaged, and a card may refuse the rest. */
export function usableGraphics(asked: Partial<GraphicsOptions> = {}): GraphicsOptions {
  const d = DEFAULT_GRAPHICS;
  return {
    drawDistance: between(asked.drawDistance ?? d.drawDistance, 16, 130, d.drawDistance),
    shadows: asked.shadows ?? d.shadows,
    shadowMapSize: [512, 1024, 2048, 4096].includes(asked.shadowMapSize ?? 0) ? asked.shadowMapSize! : d.shadowMapSize,
    farShadowMapSize: [512, 1024, 2048, 4096].includes(asked.farShadowMapSize ?? 0) ? asked.farShadowMapSize! : d.farShadowMapSize,
    bloom: between(asked.bloom ?? d.bloom, 0, 1, d.bloom),
    ambientOcclusion: asked.ambientOcclusion ?? d.ambientOcclusion,
    samples: [0, 2, 4, 8].includes(asked.samples ?? -1) ? asked.samples! : d.samples,
    waterReflections: asked.waterReflections ?? d.waterReflections,
  };
}
