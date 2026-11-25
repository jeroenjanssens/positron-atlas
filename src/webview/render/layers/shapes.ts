/**
 * Shape layer builders (item 8, B4).
 *
 * Returns deck.gl layers for the 'shapes' overlay bucket:
 * PolygonLayer for closed shapes, PathLayer for lines/arrows,
 * and TextLayer for text shapes.
 */

import { PathLayer, PolygonLayer, TextLayer } from '@deck.gl/layers';
import { shapeToPolygon } from '../../atlas/shapes';
import type { Shape } from '../../atlas/shapes';
import type { LineShape, TextShape } from '../../atlas/shapes';
import { NORMAL, type RenderState } from './types';

/** Build deck.gl layers for shapes (item 8, B4). */
export function buildShapesLayers(state: RenderState, layerOpacity: number): unknown[] {
  const { shapes, version } = state;
  if (!shapes.length) return [];
  const result: unknown[] = [];

  // Closed shapes: PolygonLayer for fill + stroke.
  const closedShapes = shapes.filter((s) => s.kind === 'rect' || s.kind === 'ellipse' || s.kind === 'polygon' || s.kind === 'freehand');
  if (closedShapes.length) {
    result.push(
      new PolygonLayer<Shape>({
        id: 'shapes-polygon',
        data: closedShapes,
        getPolygon: (s: Shape) => {
          const poly = shapeToPolygon(s);
          return poly ? poly.map(([x, y]) => [x, y]) : [[0, 0]];
        },
        stroked: true,
        filled: true,
        opacity: layerOpacity,
        getFillColor: (s: Shape) => {
          const c = s.style.fillColor;
          return [c[0], c[1], c[2], c[3]] as [number, number, number, number];
        },
        getLineColor: (s: Shape) => {
          const c = s.style.strokeColor;
          return [c[0], c[1], c[2], c[3]] as [number, number, number, number];
        },
        lineWidthUnits: 'pixels',
        getLineWidth: (s: Shape) => s.style.strokeWidth,
        pickable: true,
        parameters: NORMAL as any,
        updateTriggers: { getPolygon: version, getFillColor: version, getLineColor: version },
      } as any),
    );
  }

  // Open shapes: PathLayer for lines and arrows.
  const lineShapes = shapes.filter((s) => s.kind === 'line' || s.kind === 'arrow') as LineShape[];
  if (lineShapes.length) {
    result.push(
      new PathLayer<LineShape>({
        id: 'shapes-path',
        data: lineShapes,
        getPath: (s: LineShape) => s.points,
        getColor: (s: LineShape) => {
          const c = s.style.strokeColor;
          return [c[0], c[1], c[2], c[3]] as [number, number, number, number];
        },
        widthUnits: 'pixels',
        getWidth: (s: LineShape) => s.style.strokeWidth,
        pickable: true,
        opacity: layerOpacity,
        parameters: NORMAL as any,
        updateTriggers: { getPath: version, getColor: version },
      } as any),
    );
  }

  // Text shapes: TextLayer.
  const textShapes = shapes.filter((s) => s.kind === 'text') as TextShape[];
  if (textShapes.length) {
    result.push(
      new TextLayer<TextShape>({
        id: 'shapes-text',
        data: textShapes,
        getText: (s: TextShape) => s.text,
        getPosition: (s: TextShape) => [s.x, s.y],
        getSize: (s: TextShape) => s.fontSize,
        getColor: (s: TextShape) => {
          const c = s.style.strokeColor;
          return [c[0], c[1], c[2], c[3]] as [number, number, number, number];
        },
        fontFamily: textShapes[0]?.fontFamily ?? 'sans-serif',
        sizeUnits: 'pixels',
        getTextAnchor: 'middle',
        getAlignmentBaseline: 'center',
        pickable: true,
        opacity: layerOpacity,
        parameters: NORMAL as any,
        updateTriggers: { getText: version, getPosition: version, getColor: version },
      } as any),
    );
  }

  return result;
}
