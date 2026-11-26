/**
 * 3D data box layer builder.
 *
 * Returns deck.gl layers for the 'data-box' overlay bucket.
 * No-op in 2D mode.
 *
 * The orientation gizmo is rendered as an HTML/SVG overlay (GizmoOverlay.svelte).
 * The floor/wall grid is rendered by ScatterRenderer._renderGridCanvas() on a Canvas2D
 * element placed behind the deck.gl canvas — zero deck.gl overhead on orbit.
 * This builder only emits the data-box-frame LineLayer.
 */

import { buildDataBoxLayer, niceStep, snapExtentToStep } from '../boxes';
import type { Extent3D } from '../boxes';
import type { RenderState } from './types';

/** Build deck.gl layers for the 3D data box frame. */
export function buildDataBoxGroupLayer(state: RenderState, layerOpacity: number): unknown[] {
  if (!state.is3D) return [];
  const { dataBoxExtent, dataBoxShowBox, dataBoxShowGrid } = state;
  const result: unknown[] = [];

  // When the grid is shown, snap the extent to nice step boundaries so the box
  // frame shares the same plane coordinates as the Canvas2D grid lines.
  // When grid is off, the box shows the precise data extent.
  let frameExtent: Extent3D | null = dataBoxExtent;
  if (dataBoxShowGrid && dataBoxExtent) {
    const rawDx = dataBoxExtent[3] - dataBoxExtent[0];
    const rawDy = dataBoxExtent[4] - dataBoxExtent[1];
    const rawDz = dataBoxExtent[5] - dataBoxExtent[2];
    const maxSpan = Math.max(rawDx, rawDy, rawDz, 1e-6);
    const step = niceStep(maxSpan, 10);
    frameExtent = snapExtentToStep(dataBoxExtent, step);
  }

  if (dataBoxShowBox) {
    const dataLayer = buildDataBoxLayer(frameExtent, layerOpacity);
    if (dataLayer) result.push(dataLayer);
  }
  // Grid is rendered on the Canvas2D overlay by ScatterRenderer._renderGridCanvas().
  // No in-scene gizmo layer: replaced by GizmoOverlay.svelte HTML overlay.
  return result;
}
