/**
 * Hover / pin ring layer builder.
 *
 * The ring is a system layer, always rendered last and not controlled by overlayDescs.
 */

import { ScatterplotLayer } from '@deck.gl/layers';
import { NORMAL, type RenderState } from './types';

/** Build the hover / pin ScatterplotLayer ring(s). Always last in the layer array. */
export function buildHoverRingLayers(state: RenderState): ScatterplotLayer[] {
  const {
    hoveredIdx,
    pinnedIdx,
    style: { pointSize },
    is3D,
    findPointPosition,
  } = state;
  const ringIndices: { idx: number; pinned: boolean }[] = [];
  if (hoveredIdx >= 0) ringIndices.push({ idx: hoveredIdx, pinned: false });
  if (pinnedIdx >= 0 && pinnedIdx !== hoveredIdx) ringIndices.push({ idx: pinnedIdx, pinned: true });
  const result: ScatterplotLayer[] = [];
  for (const { idx, pinned } of ringIndices) {
    const pos = findPointPosition(idx);
    if (pos) {
      result.push(
        new ScatterplotLayer({
          id: `ring-${pinned ? 'pin' : 'hover'}-${idx}`,
          data: [pos],
          getPosition: (d: number[]) => d as [number, number] | [number, number, number],
          radiusUnits: 'pixels',
          // In 3D, draw points as camera-facing dots (flat discs look like dashes when tilted).
          billboard: is3D,
          getRadius: pointSize / 2 + 3,
          radiusMinPixels: 4,
          stroked: true,
          filled: false,
          getLineColor: pinned ? [255, 200, 50, 220] : [255, 255, 255, 180],
          lineWidthUnits: 'pixels',
          getLineWidth: pinned ? 2.5 : 1.5,
          pickable: false,
          parameters: NORMAL,
          updateTriggers: { getPosition: idx },
        } as any),
      );
    }
  }
  return result;
}
