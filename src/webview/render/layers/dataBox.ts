/**
 * 3D data box, floor grid and gizmo layer builder.
 *
 * Returns deck.gl layers for the 'data-box' overlay bucket.
 * No-op in 2D mode.
 */

import { buildDataBoxLayer, buildFloorGridLayer, buildGizmoLayer } from '../boxes';
import type { RenderState } from './types';

/** Build deck.gl layers for the 3D data box, floor grid and gizmo. */
export function buildDataBoxGroupLayer(state: RenderState, layerOpacity: number): unknown[] {
  if (!state.is3D) return [];
  const { dataBoxExtent, dataBoxShowBox, dataBoxShowGrid, dataBoxShowGizmo } = state;
  const result: unknown[] = [];
  if (dataBoxShowBox) {
    const dataLayer = buildDataBoxLayer(dataBoxExtent, layerOpacity);
    if (dataLayer) result.push(dataLayer);
  }
  if (dataBoxShowGrid) {
    const gridLayer = buildFloorGridLayer(dataBoxExtent, 10, layerOpacity);
    if (gridLayer) result.push(gridLayer);
  }
  if (dataBoxShowGizmo) {
    const gizmoLayer = buildGizmoLayer(dataBoxExtent, layerOpacity);
    if (gizmoLayer) result.push(gizmoLayer);
  }
  return result;
}
