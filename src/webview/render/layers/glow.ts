/**
 * GPU glow layer builder.
 *
 * Returns a deck.gl ScatterplotLayer with a Gaussian-falloff fragment shader
 * drawn in the 'glow' overlay slot (order = -5, before the base points at
 * order 0, so points are always rendered on top of the glow).
 *
 * Design — max blending with premultiplied alpha
 * -----------------------------------------------
 * Each visible point is rendered as a large billboard circle.  The fragment
 * shader applies a Gaussian alpha falloff and then premultiplies the RGB:
 *
 *   color.a  *= gaussian(d)             →  strength × gaussian(d)
 *   color.rgb *= color.a                →  cluster_rgb × strength × gaussian(d)
 *
 * The blend mode is `max` on both colour and alpha channels
 * (factors one/one on src and dst).  With max blending:
 *
 *   framebuffer = max(all sprite contributions at that pixel)
 *               = cluster_rgb × strength × max_gaussian
 *               ≤ cluster_rgb × strength
 *
 * No matter how many sprites overlap, the halo never exceeds
 * `strength × cluster_color`.  Because strength ≤ 1.0 and the base
 * ScatterplotLayer draws the actual points afterward with normal `over`
 * blending (which writes the full cluster_rgb, strength = 1), points are
 * always clearly brighter than the glow beneath them.
 *
 * Density scaling removed: with max blending, more sprites only find a
 * closer sprite to the target pixel — they cannot increase the peak value.
 * The 50 k subsample is kept so the layer count stays manageable.
 *
 * Theme correctness
 * -----------------
 * deck.gl's WebGL canvas uses premultipliedAlpha = true, so the browser
 * composites the framebuffer values directly:
 *
 *   final_color = (cluster_rgb × strength) + bg × (1 − strength)
 *
 * This is correct on dark AND light themes without any special handling.
 *
 * Performance
 * -----------
 * Points are deterministically subsampled to MAX_GLOW_POINTS (50 k) in a
 * single O(n) pass, preserving per-set proportions.  The subsample is
 * memoised in ScatterRenderer (keyed by render version × dimensionality)
 * and rebuilt only when point data or filters change.
 */

import { LayerExtension } from '@deck.gl/core';
import { ScatterplotLayer } from '@deck.gl/layers';
import type { DeckParams, FilterAttribute, PointSet, RenderState } from './types';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Maximum number of sprite points rendered for the glow. */
export const MAX_GLOW_POINTS = 50_000;

/**
 * Scale factor applied to glowRadius when sizing the sprite quad.
 *
 * The Gaussian k=5 falls to effectively zero (< 1%) at the sprite rim, so the
 * quad must be wider than the user-visible Radius to deliver the same visual
 * extent as k=2 would at 1×.  With SPRITE_SCALE=1.6 the 20%-brightness
 * iso-line sits at ~0.57 × (1.6 × R) ≈ 0.91 × R, close to the original.
 */
const SPRITE_SCALE = 1.6;

/**
 * Global dimmer applied to glowStrength before computing layer opacity.
 *
 * Without this scalar, strength=0.4 produces a halo that is perceptibly
 * brighter and more solid than main's CPU canvas glow at the same setting.
 * Multiplying by 0.6 brings default (strength=0.4 → peak=0.24) into rough
 * parity with the CPU glow while strength=1.0 → peak=0.6 is a strong but
 * still soft halo.
 */
const STRENGTH_SCALE = 0.6;

// ---------------------------------------------------------------------------
// Shader extension: Gaussian falloff sprite with premultiplied alpha
// ---------------------------------------------------------------------------

/**
 * Replaces the hard circle boundary of a ScatterplotLayer with a smooth
 * Gaussian alpha falloff and premultiplies the RGB channel for max blending.
 *
 * In the ScatterplotLayer fragment shader `geometry.uv == unitPosition` is
 * the normalised position inside the circle: length 0 at the centre, 1 at the
 * outer edge.  The sprite quad is enlarged to radius × SPRITE_SCALE (1.6) so
 * the user-visible halo extent stays close to the Radius setting.
 *
 * The Gaussian k=5.0 gives:
 *   d=0.0 → 1.00  (full at centre)
 *   d=0.5 → 0.29  (29 % at half-radius)
 *   d=1.0 → 0.007 (< 1 % at the sprite rim — smooth, no scalloping)
 *
 * Using k=5 instead of k=2 ensures each sprite fades to effectively zero at
 * its rim so the max-of-discs operation never produces a scalloped outline.
 *
 * After multiplying alpha by the Gaussian, we premultiply RGB so max blending
 * in screen space computes:
 *   framebuffer_premult = max(cluster_rgb × strength × g, prev)
 *                       ≤ cluster_rgb × strength
 *
 * Layer opacity (= glowStrength × STRENGTH_SCALE) is applied by deck.gl to
 * color.a before this hook runs, so the peak premultiplied RGB at the cluster
 * centre = cluster_rgb × opacity × g ≤ cluster_rgb × strength × STRENGTH_SCALE.
 */
class GlowSpriteExtension extends LayerExtension {
  static override extensionName = 'GlowSpriteExtension';

  override getShaders() {
    return {
      modules: [
        {
          name: 'glow-sprite',
          inject: {
            'fs:DECKGL_FILTER_COLOR': `
              // geometry.uv == unitPosition: length 0 (centre) → 1 (rim).
              // k=5: exp(-5) ≈ 0.007 at rim → no scalloping on cluster edge.
              float _gd = length(geometry.uv);
              float _g = exp(-_gd * _gd * 5.0);
              color.a *= _g;
              // Premultiply so max-blend gives peak = strength × cluster_rgb.
              // The base layer then overwrites point pixels with full color.
              color.rgb *= color.a;
            `,
          },
        },
      ],
    };
  }
}

/** Singleton — reused across all glow layer instances. */
const _glowExt = new GlowSpriteExtension();

// ---------------------------------------------------------------------------
// Glow data type
// ---------------------------------------------------------------------------

export interface GlowData {
  /** Interleaved x,y (posStride=2) or x,y,z (posStride=3). */
  positions: Float32Array;
  /** RGBA per point; alpha fixed at 255 (strength scaling is applied via layer opacity). */
  colors: Uint8Array;
  /** Number of points. */
  count: number;
  /** Number of floats per position: 2 (2D) or 3 (3D). */
  posStride: 2 | 3;
}

// ---------------------------------------------------------------------------
// Subsample helper
// ---------------------------------------------------------------------------

/**
 * Build the subsampled glow sprite data from the renderer's current point sets.
 *
 * Rules:
 *  - Only includes points that pass the current filter (precomputed[i] > 0.5).
 *  - Caps at MAX_GLOW_POINTS by taking every k-th point (k = ceil(total/max)),
 *    preserving per-set proportions.
 *  - Deterministic: for a given sets array the same points are always chosen.
 *  - Uses the first two position components (x, y); in 3D appends the third (z).
 *  - Per-sprite alpha is 255; density scaling is NOT needed with max blending
 *    (more sprites can never raise the peak above strength × cluster_color).
 *
 * @param sets    Current PointSets from the renderer.
 * @param filters Current FilterAttributes aligned with sets.
 * @param is3D    When true positions carry a third (z) component.
 */
export function buildGlowData(sets: PointSet[], filters: (FilterAttribute | null)[], is3D: boolean): GlowData | null {
  const posStride: 2 | 3 = is3D ? 3 : 2;

  // ---- Phase 1: count visible points per set --------------------------------
  interface SetInfo {
    pos: Float32Array;
    col: Uint8Array;
    nd: number;
    pre: Float32Array | null;
    visible: number;
  }
  const infos: SetInfo[] = [];
  let totalVisible = 0;

  for (let si = 0; si < sets.length; si++) {
    const s = sets[si];
    if (s.length === 0) continue;
    const pre = filters[si]?.precomputed ?? null;
    let visible = 0;
    if (pre) {
      for (let i = 0; i < s.length; i++) if (pre[i] > 0.5) visible++;
    } else {
      visible = s.length;
    }
    if (visible === 0) continue;
    infos.push({ pos: s.positions, col: s.colors, nd: s.positionStride ?? 2, pre, visible });
    totalVisible += visible;
  }

  if (totalVisible === 0) return null;

  // ---- Phase 2: determine sampling stride -----------------------------------
  const stride = totalVisible > MAX_GLOW_POINTS ? Math.ceil(totalVisible / MAX_GLOW_POINTS) : 1;
  const sampled = Math.ceil(totalVisible / stride);

  // ---- Phase 3: fill output arrays -----------------------------------------
  const outPos = new Float32Array(sampled * posStride);
  const outCol = new Uint8Array(sampled * 4);
  let outIdx = 0;
  let globalOrdinal = 0; // ordinal within all visible points (for deterministic stride)

  for (const { pos, col, nd, pre } of infos) {
    const setLen = pos.length / nd; // actual array length / stride
    for (let i = 0; i < setLen; i++) {
      if (pre && pre[i] <= 0.5) continue;
      if (globalOrdinal % stride === 0 && outIdx < sampled) {
        outPos[outIdx * posStride] = pos[i * nd];
        outPos[outIdx * posStride + 1] = pos[i * nd + 1];
        if (posStride === 3) outPos[outIdx * posStride + 2] = nd >= 3 ? pos[i * nd + 2] : 0;
        outCol[outIdx * 4] = col[i * 4];
        outCol[outIdx * 4 + 1] = col[i * 4 + 1];
        outCol[outIdx * 4 + 2] = col[i * 4 + 2];
        outCol[outIdx * 4 + 3] = 255; // full alpha; strength scaling applied via layer opacity
        outIdx++;
      }
      globalOrdinal++;
    }
  }

  return { positions: outPos, colors: outCol, count: outIdx, posStride };
}

// ---------------------------------------------------------------------------
// Layer builder
// ---------------------------------------------------------------------------

/**
 * Max blend — both 2D and 3D.
 *
 * Max blending (operation: 'max', factors: one/one) means each pixel in the
 * framebuffer gets the maximum premultiplied RGBA value from all overlapping
 * sprites.  This bounds the halo at strength × cluster_color regardless of
 * how many sprites overlap — no accumulation.
 *
 * The glow layer is drawn at order -5, before the base layer (order 0).
 * The depth buffer is empty when these sprites are rendered; depthCompare
 * 'always' is correct for both 2D and 3D.
 *
 * depthWriteEnabled=false so the glow sprites don't block subsequent layers.
 */
const GLOW_MAX: DeckParams = {
  blend: true,
  blendColorOperation: 'max',
  blendAlphaOperation: 'max',
  blendColorSrcFactor: 'one',
  blendColorDstFactor: 'one',
  blendAlphaSrcFactor: 'one',
  blendAlphaDstFactor: 'one',
  depthWriteEnabled: false,
  depthCompare: 'always',
};

/**
 * Returns the glow ScatterplotLayer(s) for the 'glow' overlay slot.
 *
 * Returns an empty array when glow is disabled, when the style is 'blur'
 * (the blur glow is rendered externally via GlowBlurRenderer), or when
 * there are no points.
 *
 * Layer opacity = glowStrength so the peak halo brightness at the cluster
 * centre equals strength × cluster_color.  No density scaling is needed
 * because max blending is density-invariant.
 *
 * @param state    Current RenderState (must have glowEnabled, glowData, etc.).
 * @param opacity  Layer opacity from the layer registry (0–1).
 */
export function buildGlowLayer(state: RenderState, opacity: number): ScatterplotLayer[] {
  if (!state.glowEnabled || !state.glowData || state.glowData.count === 0) return [];
  // Blur style is rendered via GlowBlurRenderer (secondary canvas), not via deck.gl layers.
  if (state.glowStyle === 'blur') return [];

  const { glowData, glowStrength, glowRadius, is3D, version } = state;

  // Peak halo = glowStrength × STRENGTH_SCALE × cluster_color.
  // STRENGTH_SCALE (0.6) keeps default glow close to main's CPU canvas glow.
  const layerOpacity = Math.max(
    0.01,
    Math.min(1, opacity * Math.max(0.01, Math.min(1, glowStrength)) * STRENGTH_SCALE),
  );

  return [
    new ScatterplotLayer({
      id: 'glow',
      // biome-ignore lint/suspicious/noExplicitAny: deck.gl LayerData<T> doesn't include normalized in BinaryAttribute
      data: {
        length: glowData.count,
        attributes: {
          getPosition: { value: glowData.positions, size: glowData.posStride },
          getFillColor: { value: glowData.colors, size: 4, normalized: true },
        },
        // biome-ignore lint/suspicious/noExplicitAny: binary attribute data ({length, attributes}) has no exported deck.gl type for this layer's data prop
      } as any,
      radiusUnits: 'pixels',
      billboard: is3D,
      // Sprite quad is SPRITE_SCALE × glowRadius so k=5 Gaussian fades to
      // near-zero at the rim while the visible halo extent matches the setting.
      getRadius: glowRadius * SPRITE_SCALE,
      radiusMinPixels: 2,
      radiusMaxPixels: Math.max(glowRadius * SPRITE_SCALE * 4, 200),
      stroked: false,
      filled: true,
      antialiasing: true,
      opacity: layerOpacity,
      pickable: false,
      parameters: GLOW_MAX,
      updateTriggers: {
        getPosition: version,
        getFillColor: version,
      },
      extensions: [_glowExt],
    }),
  ];
}
