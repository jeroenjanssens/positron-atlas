/**
 * GPU glow layer builder.
 *
 * Returns a deck.gl ScatterplotLayer with a Gaussian-falloff fragment shader
 * drawn in the 'glow' overlay slot (order = -5, before the base points at
 * order 0, so points are always rendered on top of the glow).
 *
 * Design
 * ------
 * Each visible point is rendered as a large billboard circle.  The fragment
 * shader replaces the hard circle edge with a Gaussian alpha falloff so the
 * sprites blend into soft halos.  Additive blending makes overlapping sprites
 * accumulate color (dense clusters become brighter).
 *
 * Because the glow layer is drawn BEFORE the base layer in both 2D and 3D:
 *   - The depth buffer is empty when glow sprites are drawn; depthCompare
 *     'always' is used in both modes.
 *   - The base ScatterplotLayer draws points after, overwriting point pixels
 *     with normal blending, so points are always clearly visible.
 *
 * Alpha / density control
 * -----------------------
 * Per-sprite alpha is kept at full (255 in the Uint8 color array) so the
 * deck.gl uint8-normalized attribute path is preserved.  Density scaling is
 * applied through the layer's `opacity` parameter:
 *
 *   layerOpacity = panelOpacity × glowStrength × OPACITY_K / max(1, √count)
 *
 * where `count` is the number of sampled sprites.  Dividing by √count means
 * the total accumulated glow at any pixel scales as √count / count = 1/√count —
 * inversely proportional to the square root of the density — keeping the visual
 * intensity roughly consistent across dataset sizes.  OPACITY_K = 1.5 is tuned
 * so that at Strength 0.4 and ~3 000 points (4 clusters of ~750) the gap pixels
 * inside a cluster receive about 30–45 % of the cluster colour, similar to the
 * previous CPU glow.
 *
 * Performance
 * -----------
 * Points are deterministically subsampled to MAX_GLOW_POINTS (50 k) in a
 * single O(n) pass, preserving per-set proportions.  The subsample is
 * memoised in ScatterRenderer (keyed by render version × dimensionality ×
 * glowStrength) and is only rebuilt when point data or filters change.
 */

import { LayerExtension } from '@deck.gl/core';
import { ScatterplotLayer } from '@deck.gl/layers';
import type { FilterAttribute, PointSet, RenderState } from './types';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Maximum number of sprite points rendered for the glow. */
export const MAX_GLOW_POINTS = 50_000;

/**
 * Layer-opacity tuning constant K in
 *   opacity = panelOpacity × glowStrength × K / max(1, √count).
 * At Strength=0.4 with ~3 000 sprites (four 750-point clusters) this gives
 * opacity ≈ 0.0037 per layer.  With ~480 overlapping sprites per cluster-centre
 * pixel (40 px radius, 50 px cluster) and average Gaussian ≈ 0.20, the
 * accumulated glow at gap pixels ≈ 0.35 × cluster-colour channel — a soft tint
 * similar to the previous CPU glow at the same strength setting.
 * At Strength=1.0 the accumulated tint is ~0.88 × channel (noticeably stronger,
 * but stays below saturation for typical 3 000-point datasets).
 * K=0.5 keeps the glow below the saturation threshold: the saturation condition
 * N_overlap × avg_gauss × opacity < 1 requires opacity < 0.0104; at strength=1
 * opacity = 0.5/√3000 ≈ 0.0091 < 0.0104.  ✓
 */
const OPACITY_K = 0.5;

// ---------------------------------------------------------------------------
// Shader extension: Gaussian falloff sprite
// ---------------------------------------------------------------------------

/**
 * Replaces the hard circle boundary of a ScatterplotLayer with a smooth
 * Gaussian alpha falloff, turning each point into a soft glow sprite.
 *
 * In the ScatterplotLayer fragment shader `geometry.uv == unitPosition` is
 * the normalised position inside the circle: length 0 at the centre, 1 at the
 * outer edge.  We multiply fragColor.a by exp(-d² × 4), which gives:
 *   d=0 → 1.0  (full opacity at centre)
 *   d=1 → ≈0.018  (nearly transparent at the circle rim)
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
              float _gd = length(geometry.uv);
              color.a *= exp(-_gd * _gd * 4.0);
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
  /** RGBA per point; alpha fixed at 255 (density scaling is applied via layer opacity). */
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
 *  - Per-sprite alpha is 255; density scaling is encoded in the layer opacity
 *    at render time (see OPACITY_K).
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
        outCol[outIdx * 4 + 3] = 255; // full alpha; density scaling applied via layer opacity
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
 * Additive blend — both 2D and 3D.
 *
 * The glow layer is drawn at order -5, before the base layer (order 0).
 * The depth buffer is therefore empty when these sprites are rendered;
 * depthCompare 'always' is correct for both modes.
 *
 * depthWriteEnabled=false so the glow sprites don't block subsequent layers
 * (base, outlines, labels, …).
 */
const GLOW_ADDITIVE = {
  blend: true,
  blendColorSrcFactor: 'src-alpha',
  blendColorDstFactor: 'one',
  blendAlphaSrcFactor: 'one',
  blendAlphaDstFactor: 'one',
  depthWriteEnabled: false,
  depthCompare: 'always',
};

/**
 * Returns the glow ScatterplotLayer(s) for the 'glow' overlay slot.
 *
 * Returns an empty array when glow is disabled or when there are no points.
 *
 * Layer opacity is scaled by OPACITY_K / √count so the accumulated glow at
 * any pixel stays proportional to glowStrength, not point density.
 *
 * @param state    Current RenderState (must have glowEnabled, glowData, etc.).
 * @param opacity  Layer opacity from the layer registry (0–1).
 */
export function buildGlowLayer(state: RenderState, opacity: number): ScatterplotLayer[] {
  if (!state.glowEnabled || !state.glowData || state.glowData.count === 0) return [];

  const { glowData, glowStrength, glowRadius, is3D, version } = state;

  // Density-aware layer opacity: dividing by √count keeps the total accumulated
  // glow roughly consistent regardless of point count.
  const densityScale = OPACITY_K / Math.max(1, Math.sqrt(glowData.count));
  const layerOpacity = Math.max(0.001, Math.min(1, opacity * Math.max(0.01, Math.min(1, glowStrength)) * densityScale));

  return [
    new ScatterplotLayer({
      id: 'glow',
      data: {
        length: glowData.count,
        attributes: {
          getPosition: { value: glowData.positions, size: glowData.posStride },
          getFillColor: { value: glowData.colors, size: 4, normalized: true },
        },
      } as any,
      radiusUnits: 'pixels',
      billboard: is3D,
      getRadius: glowRadius,
      radiusMinPixels: 2,
      radiusMaxPixels: Math.max(glowRadius * 4, 200),
      stroked: false,
      filled: true,
      antialiasing: true,
      opacity: layerOpacity,
      pickable: false,
      parameters: GLOW_ADDITIVE as any,
      updateTriggers: {
        getPosition: version,
        getFillColor: version,
      },
      extensions: [_glowExt],
    } as any),
  ];
}
