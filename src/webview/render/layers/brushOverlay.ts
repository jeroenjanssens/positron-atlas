/**
 * Brush overlay layer builder (item 7, B4).
 *
 * Returns the ScatterplotLayer for the 'brush-overlay' overlay bucket.
 */

import { ScatterplotLayer } from '@deck.gl/layers';
import { NORMAL, type RenderState } from './types';

/** Build the brush overlay ScatterplotLayer (item 7, B4). */
export function buildBrushOverlayLayer(state: RenderState, layerOpacity: number): ScatterplotLayer[] {
  const {
    brushColors,
    brushPositions,
    brushN,
    style: { pointSize },
    is3D,
    version,
  } = state;
  if (!brushColors || !brushPositions || !brushN) return [];
  const n = brushN;
  const positions = brushPositions;
  const colors = brushColors;
  return [
    new ScatterplotLayer({
      id: 'brush-overlay',
      data: {
        length: n,
        attributes: {
          getPosition: { value: positions, size: positions.length / n },
          getFillColor: { value: colors, size: 4 },
        },
      } as any,
      radiusUnits: 'pixels',
      billboard: is3D,
      getRadius: pointSize / 2 + 1,
      radiusMinPixels: 2,
      stroked: false,
      filled: true,
      antialiasing: false,
      opacity: layerOpacity,
      pickable: false,
      parameters: NORMAL,
      updateTriggers: { getPosition: version, getFillColor: version },
    } as any),
  ];
}
