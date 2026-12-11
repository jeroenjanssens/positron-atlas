/**
 * Cluster / column label layer builders.
 *
 * Returns TextLayer instances for the 'labels' overlay bucket, split into
 * per-weight-bucket normal layers and an optional badge layer.
 */

import type { LayerExtension } from '@deck.gl/core';
import { TextLayer } from '@deck.gl/layers';
import { type MapLabel, NORMAL, type RenderState } from './types';

/** Build TextLayers for cluster/column labels at the given opacity. */
export function buildLabelsLayers(state: RenderState, layerOpacity: number): TextLayer<MapLabel>[] {
  if (!state.labels.length) return [];
  const { labels, labelStyle, collision, is3D } = state;
  const {
    outline,
    fontFamily,
    fontWeight: baseFontWeight = 600,
    haloWidth: haloW = 10,
    lineHeight: lh = 0.95,
    maxWidth: mw = 9,
  } = labelStyle;
  // Split into badge labels and normal labels; group normal by weight bucket for per-label weight variation.
  const badgeLabels = labels.filter((l) => l.badge);
  const normalLabels = labels.filter((l) => !l.badge);
  // Collect unique weights among normal labels; fall back to baseFontWeight.
  const weightSet = new Set(normalLabels.map((l) => l.weight ?? baseFontWeight));
  const weights = Array.from(weightSet).sort((a, b) => a - b);

  const { sizeUnits: labelSizeUnits = 'pixels' } = labelStyle;
  const commonProps = {
    sizeUnits: labelSizeUnits,
    fontFamily,
    characterSet: 'auto',
    fontSettings: { sdf: true, fontSize: 64, buffer: 16, radius: 16 },
    outlineWidth: haloW,
    outlineColor: outline,
    lineHeight: lh,
    maxWidth: mw,
    wordBreak: 'break-word',
    getTextAnchor: 'middle',
    getAlignmentBaseline: 'center',
    pickable: true, // pickable in both 2D and 3D — needed for label drag
    extensions: [collision] as LayerExtension<unknown>[],
    collisionEnabled: true,
    getCollisionPriority: (d: MapLabel) => d.priority,
    collisionTestProps: { sizeScale: 1.4 },
    parameters: NORMAL,
    opacity: layerOpacity,
    // T3: billboard=true makes labels face the camera in 3D; collision still works in screen space.
    ...(is3D ? { billboard: true } : {}),
  } as const;

  // In 3D mode, include worldZ so labels depth-sort and depth-correct drag works.
  const getPos3D = (d: MapLabel): [number, number, number] => [d.position[0], d.position[1], d.worldZ ?? 0];

  const result: TextLayer<MapLabel>[] = [];

  // Normal labels – one TextLayer per distinct weight bucket.
  for (const w of weights) {
    const bucket = normalLabels.filter((l) => (l.weight ?? baseFontWeight) === w);
    if (!bucket.length) continue;
    result.push(
      new TextLayer<MapLabel>({
        id: `labels-w${w}`,
        data: bucket,
        getText: (d: MapLabel) => d.text,
        getPosition: is3D ? getPos3D : (d: MapLabel) => d.position,
        getSize: (d: MapLabel) => d.size,
        getColor: (d: MapLabel) => d.color,
        fontWeight: w,
        ...commonProps,
      }),
    );
  }

  // Badge labels: filled background, white text, slightly higher collision priority.
  if (badgeLabels.length) {
    result.push(
      new TextLayer<MapLabel>({
        id: 'labels-badges',
        data: badgeLabels,
        getText: (d: MapLabel) => d.text,
        getPosition: is3D ? getPos3D : (d: MapLabel) => d.position,
        getSize: (d: MapLabel) => d.size,
        getColor: [255, 255, 255, 255],
        fontWeight: 800,
        background: true,
        getBackgroundColor: (d: MapLabel) => d.badge ?? [0, 0, 0, 200],
        backgroundPadding: [4, 2, 4, 2],
        getBorderColor: [255, 255, 255, 60],
        getBorderWidth: 1,
        ...commonProps,
        outlineWidth: 0, // badges have solid background; no halo needed
        // biome-ignore lint/suspicious/noExplicitAny: outlineWidth/getBorderColor/getBorderWidth are valid TextLayer props not in TS types
      } as any),
    );
  }

  return result;
}
