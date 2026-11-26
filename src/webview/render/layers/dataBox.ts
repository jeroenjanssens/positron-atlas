/**
 * 3D data box, floor grid and gizmo layer builder.
 *
 * Returns deck.gl layers for the 'data-box' overlay bucket.
 * No-op in 2D mode.
 *
 * The orientation gizmo is now rendered as an HTML/SVG overlay (GizmoOverlay.svelte)
 * rather than a deck.gl LineLayer.  dataBoxShowGizmo controls the overlay's visibility;
 * this builder emits no in-scene gizmo layer.
 */

import { buildDataBoxLayer, buildGridPlanesLayer } from '../boxes';
import type { RenderState } from './types';

/** Build deck.gl layers for the 3D data box and floor/wall grid. */
export function buildDataBoxGroupLayer(state: RenderState, layerOpacity: number): unknown[] {
  if (!state.is3D) return [];
  const { dataBoxExtent, dataBoxShowBox, dataBoxShowGrid, cameraRotationOrbit, cameraRotationX } = state;
  const result: unknown[] = [];
  if (dataBoxShowBox) {
    const dataLayer = buildDataBoxLayer(dataBoxExtent, layerOpacity);
    if (dataLayer) result.push(dataLayer);
  }
  if (dataBoxShowGrid) {
    // Theme-aware subtle grid colour: use light grey at low opacity.
    const gridColor: [number, number, number, number] = [120, 120, 120, 90];
    const accentColor: [number, number, number, number] = [120, 120, 120, 170];
    const gridLayer = buildGridPlanesLayer(
      dataBoxExtent,
      layerOpacity,
      gridColor,
      accentColor,
      cameraRotationOrbit,
      cameraRotationX,
    );
    if (gridLayer) result.push(gridLayer);
  }
  // No in-scene gizmo layer: replaced by GizmoOverlay.svelte HTML overlay.
  return result;
}
