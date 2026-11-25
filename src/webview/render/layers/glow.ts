/**
 * GPU glow layer builder.
 *
 * Returns a deck.gl ScatterplotLayer with a Gaussian-falloff fragment shader
 * drawn in the 'glow' overlay slot (behind the base points, respecting the
 * layer order set in atlas/layers.ts).
 *
 * Design
 * ------
 * Each visible point is rendered as a large billboard circle.  The fragment
 * shader replaces the hard circle edge with a Gaussian alpha falloff so the
 * sprites blend into soft halos.  Additive blending makes overlapping sprites
 * accumulate color (dense clusters become brighter).
 *
 * 2D: depth test disabled (like ADDITIVE — pan/zoom never stales the image).
 * 3D: depth write disabled but depth TEST enabled with 'less-equal', so the
 *     base points (drawn earlier with NORMAL_3D which writes depth) occlude
 *     the glow that is behind them.
 *
 * Performance
 * -----------
 * Points are deterministically subsampled to MAX_GLOW_POINTS (50 k) in a
 * single O(n) pass, preserving per-set proportions.  The subsample is
 * memoised in ScatterRenderer (keyed by render version × dimensionality) and
 * is only rebuilt when point data or filters change.
 */

import { LayerExtension } from '@deck.gl/core';
import { ScatterplotLayer } from '@deck.gl/layers';
import type { FilterAttribute, PointSet, RenderState } from './types';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Maximum number of sprite points rendered for the glow. */
export const MAX_GLOW_POINTS = 50_000;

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
  /** RGBA per point (alpha forced to 255). */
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

  for (const { pos, col, nd, pre, visible: _vis } of infos) {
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
        outCol[outIdx * 4 + 3] = 255; // force full alpha; Gaussian + opacity control the blend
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
 * Additive blend — 2D (no depth test).
 * Same as the existing ADDITIVE constant for the base layer.
 */
const GLOW_ADDITIVE_2D = {
  blend: true,
  blendColorSrcFactor: 'src-alpha',
  blendColorDstFactor: 'one',
  blendAlphaSrcFactor: 'one',
  blendAlphaDstFactor: 'one',
  depthWriteEnabled: false,
  depthCompare: 'always',
};

/**
 * Additive blend — 3D with depth testing.
 * depthWriteEnabled=false so the glow doesn't occlude subsequent layers.
 * depthCompare='less-equal' so the base points (which wrote their depth with
 * NORMAL_3D) occlude the glow that is behind them.
 */
const GLOW_ADDITIVE_3D = {
  blend: true,
  blendColorSrcFactor: 'src-alpha',
  blendColorDstFactor: 'one',
  blendAlphaSrcFactor: 'one',
  blendAlphaDstFactor: 'one',
  depthWriteEnabled: false,
  depthCompare: 'less-equal',
};

/**
 * Returns the glow ScatterplotLayer(s) for the 'glow' overlay slot.
 *
 * Returns an empty array when glow is disabled or when there are no points.
 *
 * @param state    Current RenderState (must have glowEnabled, glowData, etc.).
 * @param opacity  Layer opacity from the layer registry (0–1).
 */
export function buildGlowLayer(state: RenderState, opacity: number): ScatterplotLayer[] {
  if (!state.glowEnabled || !state.glowData || state.glowData.count === 0) return [];

  const { glowData, glowStrength, glowRadius, is3D, version } = state;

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
      // opacity = layer-panel opacity × user strength setting
      opacity: opacity * Math.max(0.01, Math.min(1, glowStrength)),
      pickable: false,
      parameters: (is3D ? GLOW_ADDITIVE_3D : GLOW_ADDITIVE_2D) as any,
      updateTriggers: {
        getPosition: version,
        getFillColor: version,
      },
      extensions: [_glowExt],
    } as any),
  ];
}
