/**
 * Point shadow layer builder.
 *
 * Renders a soft dark disc beneath each point, offset down-right in screen
 * space.  Drawn before the base points (order = -3, after glow at -5) so
 * the shadow appears behind the points but in front of the glow halo.
 *
 * Design
 * ------
 * Each point gets a billboard circle whose fragment shader applies:
 *   – a Gaussian falloff alpha (k = 2 / softness, k = 2 → smooth, k = 0.4 → very soft)
 *   – a uniform dark color (near-black, opacity from shadowOpacity)
 *
 * The vertex shader shifts every sprite by a fixed screen-space offset
 * (SHADOW_OFFSET_X, SHADOW_OFFSET_Y pixels) in the direction of a fixed
 * light direction (down-right), by modifying gl_Position in clip space.
 *
 * Performance
 * -----------
 * The shadow pass is a second full pass over the point data — it doubles the
 * point-draw cost.  At 1 M points on SwiftShader the per-frame cost is roughly
 * the same as the base ScatterplotLayer (sub-linear with point count since fill
 * rate is constant).  Measure with the scenario-point-shadows scenario.
 *
 * Depth fade
 * ----------
 * The shadow layer receives the same DepthFadeExtension as the base layer when
 * depth fade is active, so distant shadows fade along with distant points.
 */

import { LayerExtension } from '@deck.gl/core';
import { ScatterplotLayer } from '@deck.gl/layers';
import type { RenderState } from './types';
import { buildFilterValues, NORMAL } from './types';
import { DataFilterExtension } from '@deck.gl/extensions';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Shadow offset in screen pixels (down-right). */
const SHADOW_OFFSET_X = 3;
const SHADOW_OFFSET_Y = 3;

/** Scale the sprite to this multiple of the point radius for the softness falloff. */
const SHADOW_SPREAD = 2.5;

// ---------------------------------------------------------------------------
// Shader extension: screen-space offset + Gaussian falloff shadow
// ---------------------------------------------------------------------------

/**
 * Shifts the sprite center in screen space by (offsetX, offsetY) pixels and
 * applies a Gaussian falloff for soft-shadow appearance.
 *
 * The vertex offset is applied in clip space:
 *   gl_Position.xy += offset_ndc * gl_Position.w
 * where offset_ndc = offset_px * 2 / viewportSize.
 *
 * The viewport size is passed as a constant inlined into the shader module name
 * so the cache key changes on resize (triggering a recompile, which is fast).
 */
class ShadowExtension extends LayerExtension<{
  offsetX: number;
  offsetY: number;
  viewportW: number;
  viewportH: number;
  softness: number;
}> {
  static override extensionName = 'ShadowExtension';

  override getShaders(extension: ShadowExtension) {
    const { offsetX, offsetY, viewportW, viewportH, softness } = extension.opts;
    const nx = ((offsetX * 2) / viewportW).toFixed(6);
    const ny = ((offsetY * 2) / viewportH).toFixed(6);
    // Gaussian k: larger softness → smaller k → wider Gaussian → softer shadow.
    const k = (2.0 / Math.max(0.1, softness)).toFixed(4);
    return {
      modules: [
        {
          name: `shadow-${offsetX}-${offsetY}-${viewportW}-${viewportH}-${softness.toFixed(2)}`,
          inject: {
            // Offset the sprite center in clip space.
            'vs:DECKGL_FILTER_GL_POSITION': `
              // Shadow offset: shift down-right in screen space.
              gl_Position.x += ${nx} * gl_Position.w;
              gl_Position.y -= ${ny} * gl_Position.w;
            `,
            // Apply Gaussian falloff: replace the hard ScatterplotLayer disc with a soft one.
            'fs:DECKGL_FILTER_COLOR': `
              float _sd = length(geometry.uv);
              if (_sd > 1.0) discard;
              float _sg = exp(-_sd * _sd * ${k});
              color.a *= _sg;
              color.rgb = vec3(0.0);   // force near-black; alpha carries the shadow strength
              color.rgb *= color.a;    // premultiply for correct compositing
            `,
          },
        },
      ],
    };
  }
}

// ---------------------------------------------------------------------------
// Layer builder
// ---------------------------------------------------------------------------

/**
 * Returns the shadow ScatterplotLayer(s) drawn before the base layer.
 * Returns an empty array when shadows are disabled or when there are no points.
 *
 * @param state    Current RenderState.
 * @param opacity  Layer opacity from the overlay registry.
 * @param viewportW  Canvas CSS width in pixels (for NDC offset).
 * @param viewportH  Canvas CSS height in pixels.
 * @param baseExts  Extensions already on the base layer (e.g. DepthFadeExtension).
 */
export function buildShadowLayer(
  state: RenderState,
  opacity: number,
  viewportW = 800,
  viewportH = 600,
): ScatterplotLayer[] {
  if (!state.pointShadowsEnabled || state.sets.length === 0) return [];

  const { sets, filters, version, style, is3D, baseExts } = state;
  const { pointSize } = style;
  const alpha = Math.max(0.01, Math.min(1, opacity * state.pointShadowOpacity));
  if (alpha <= 0.01) return [];

  const dataFilter = new DataFilterExtension({ filterSize: 1 });
  const shadowExt = new ShadowExtension({
    offsetX: SHADOW_OFFSET_X,
    offsetY: SHADOW_OFFSET_Y,
    viewportW,
    viewportH,
    softness: state.pointShadowSoftness,
  });

  // Add the depth-fade extension to the shadow layer when active.
  const exts: unknown[] = [dataFilter, shadowExt, ...baseExts.slice(1)]; // skip the dataFilter from baseExts (we provide our own)

  const layers: ScatterplotLayer[] = [];

  for (let si = 0; si < sets.length; si++) {
    const s = sets[si];
    if (s.length === 0) continue;
    const filter = filters[si] ?? null;
    const nd = s.positionStride ?? 2;
    const filterValues = filter ? buildFilterValues(filter) : state.allVisible(s.length);

    // Shadow radius = pointRadius × SHADOW_SPREAD for the softness falloff.
    const shadowRadius = (s.radii ? 1 : pointSize / 2) * SHADOW_SPREAD;

    const attributes: Record<string, { value: ArrayBufferView; size: number; normalized?: boolean }> = {
      getPosition: { value: s.positions, size: nd },
      getFilterValue: { value: filterValues, size: 1 },
    };
    if (s.radii) {
      attributes['getRadius'] = { value: s.radii, size: 1 };
    }

    // Hidden-points 'fade' mode: skip those points (same filter as base layer).
    // Shadow layer uses the same filter range as the base layer.
    const params = is3D ? { depthWriteEnabled: false, depthCompare: 'less-equal' } : NORMAL;

    layers.push(
      new ScatterplotLayer({
        id: `shadow-${s.id ?? si}`,
        data: { length: s.length, attributes } as any,
        radiusUnits: 'pixels',
        billboard: is3D,
        getRadius: s.radii ? SHADOW_SPREAD : shadowRadius,
        radiusMinPixels: 1,
        radiusMaxPixels: Math.max(shadowRadius * 4, 50),
        stroked: false,
        filled: true,
        antialiasing: true,
        getFillColor: [0, 0, 0, 255] as any,
        opacity: alpha,
        pickable: false,
        parameters: params as any,
        updateTriggers: {
          getPosition: version,
          getFilterValue: version,
        },
        extensions: exts,
        filterRange: [0.5, 1.5] as [number, number],
      } as any),
    );
  }

  return layers;
}
