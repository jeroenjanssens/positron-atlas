/**
 * Cluster outline layer builder.
 *
 * Returns the PolygonLayer for the 'outlines' overlay bucket.
 */

import { PolygonLayer } from '@deck.gl/layers';
import { NORMAL, type RenderState } from './types';

/** Build the PolygonLayer for cluster outlines at the given opacity. */
export function buildOutlinesLayer(state: RenderState, layerOpacity: number): PolygonLayer[] {
  if (!state.outlines.length) return [];
  const [r, g, b] = state.outlineColor;
  const perColors = state.outlineColors;
  return [
    new PolygonLayer<[number, number][]>({
      id: 'outlines',
      data: state.outlines,
      getPolygon: (d: [number, number][]) => d,
      stroked: true,
      filled: true,
      opacity: layerOpacity,
      getFillColor: perColors
        ? (_d: [number, number][], { index }: { index: number }) => {
            const c = perColors[index] ?? [r, g, b, 14];
            return [c[0], c[1], c[2], 14] as [number, number, number, number];
          }
        : [r, g, b, 14],
      getLineColor: perColors
        ? (_d: [number, number][], { index }: { index: number }) => {
            const c = perColors[index] ?? [r, g, b, 150];
            return [c[0], c[1], c[2], 150] as [number, number, number, number];
          }
        : [r, g, b, 150],
      lineWidthUnits: 'pixels',
      getLineWidth: 1.25,
      pickable: false,
      parameters: NORMAL,
      updateTriggers: { getFillColor: state.version, getLineColor: state.version },
    }),
  ];
}
