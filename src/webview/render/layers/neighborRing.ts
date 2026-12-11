/**
 * Neighbor highlight ring layer builder.
 *
 * Draws a teal ring around each highlighted neighbor row (and the query row
 * itself, which appears at the front). The color and style are distinct from
 * the hover / pin rings (white / gold) so the user can tell them apart.
 *
 * Works in both 2D and 3D: billboard=true in 3D so the rings face the camera.
 */

import { ScatterplotLayer } from '@deck.gl/layers';
import { NORMAL, type RenderState } from './types';

/** Teal ring RGBA for neighbor highlights. */
const NEIGHBOR_COLOR: [number, number, number, number] = [50, 220, 220, 180];
/** Slightly brighter ring for the query row itself. */
const QUERY_COLOR: [number, number, number, number] = [80, 255, 255, 220];

/**
 * Build neighbor-highlight ring layers.
 * `state.neighborIndices[0]` is the query row (shown in a brighter ring);
 * the rest are the k nearest neighbors (teal ring).
 */
export function buildNeighborRingLayers(state: RenderState): ScatterplotLayer[] {
  const {
    neighborIndices,
    style: { pointSize },
    is3D,
    findPointPosition,
  } = state;
  if (!neighborIndices || neighborIndices.length === 0) return [];
  const layers: ScatterplotLayer[] = [];
  for (let i = 0; i < neighborIndices.length; i++) {
    const idx = neighborIndices[i];
    const pos = findPointPosition(idx);
    if (!pos) continue;
    const isQuery = i === 0;
    layers.push(
      new ScatterplotLayer({
        id: `neighbor-ring-${i}-${idx}`,
        data: [pos],
        getPosition: (d: number[]) => d as [number, number] | [number, number, number],
        radiusUnits: 'pixels',
        billboard: is3D,
        getRadius: pointSize / 2 + (isQuery ? 5 : 3),
        radiusMinPixels: isQuery ? 5 : 4,
        stroked: true,
        filled: false,
        getLineColor: isQuery ? QUERY_COLOR : NEIGHBOR_COLOR,
        lineWidthUnits: 'pixels',
        getLineWidth: isQuery ? 2.5 : 1.5,
        pickable: false,
        parameters: NORMAL,
        updateTriggers: { getPosition: idx },
      }),
    );
  }
  return layers;
}
