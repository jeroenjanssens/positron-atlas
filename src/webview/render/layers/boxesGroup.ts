/**
 * Group box layer builder (B2).
 *
 * Returns deck.gl layers for the 'boxes' overlay bucket (2D group boxes,
 * 3D group boxes, and the live lasso bounding-box preview).
 */

import type { TextLayer } from '@deck.gl/layers';
import {
  buildBoxLayers2D,
  buildBoxLayers3D,
  buildBoxLabelLayer,
  type Box2D,
} from '../boxes';
import type { MapLabel, RenderState } from './types';

/** Build deck.gl layers for group boxes (B2). */
export function buildBoxesGroupLayer(state: RenderState, layerOpacity: number): unknown[] {
  const { is3D, boxes3D, boxes2D, lassoBounds } = state;
  if (is3D) {
    if (!boxes3D?.length) return [];
    const result: unknown[] = [];
    for (const l of buildBoxLayers3D(boxes3D, layerOpacity)) result.push(l);
    for (const l of buildBoxLabelLayer(boxes3D, true, layerOpacity)) result.push(l as unknown as TextLayer<MapLabel>);
    return result;
  }
  // 2D group boxes.
  const all2D: Box2D[] = [...(boxes2D ?? [])];
  // Live lasso bounding preview (always on top of group boxes).
  if (lassoBounds) all2D.push(lassoBounds);
  if (!all2D.length) return [];
  const result: unknown[] = [];
  for (const l of buildBoxLayers2D(all2D, layerOpacity, 'boxes-2d')) result.push(l);
  for (const l of buildBoxLabelLayer(all2D, false, layerOpacity)) result.push(l as unknown as TextLayer<MapLabel>);
  return result;
}
