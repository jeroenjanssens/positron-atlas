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

import { buildDataBoxLayer, buildGridPlanesLayer, niceStep, snapExtentToStep } from '../boxes';
import type { Extent3D } from '../boxes';
import type { RenderState } from './types';

/** Build deck.gl layers for the 3D data box and floor/wall grid. */
export function buildDataBoxGroupLayer(state: RenderState, layerOpacity: number): unknown[] {
  if (!state.is3D) return [];
  const { dataBoxExtent, dataBoxShowBox, dataBoxShowGrid, cameraRotationOrbit, cameraRotationX } = state;
  const result: unknown[] = [];

  // When the grid is shown, snap the extent to nice step boundaries so the box
  // frame and grid lines share the same plane coordinates and the grid fills
  // each visible face completely.  When grid is off, the box shows the precise
  // data extent.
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
  if (dataBoxShowGrid) {
    // Theme-aware subtle grid colour: use light grey at low opacity.
    const gridColor: [number, number, number, number] = [120, 120, 120, 90];
    const accentColor: [number, number, number, number] = [120, 120, 120, 170];
    // Pass the already-snapped frameExtent so the grid and box frame use
    // identical bounds (buildGridPlanesLayer will re-snap it, which is a no-op
    // since snapping a snapped extent is idempotent).
    const gridLayer = buildGridPlanesLayer(
      frameExtent,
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
