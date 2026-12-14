/**
 * Brush overlay layer builder.
 *
 * Returns the ScatterplotLayer for the 'brush-overlay' overlay bucket.
 */

import { ScatterplotLayer } from '@deck.gl/layers';
import { NORMAL, type RenderState } from './types';

/** Build the brush overlay ScatterplotLayer. */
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
      // biome-ignore lint/suspicious/noExplicitAny: deck.gl LayerData<T> attributes keyed by accessor name aren't tracked as BinaryAttribute
      data: {
        length: n,
        attributes: {
          getPosition: { value: positions, size: positions.length / n },
          getFillColor: { value: colors, size: 4 },
        },
        // biome-ignore lint/suspicious/noExplicitAny: binary attribute data ({length, attributes}) has no exported deck.gl type for this layer's data prop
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
    }),
  ];
}
