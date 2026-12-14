/**
 * Shared types and constants for the deck.gl layer builders.
 *
 * Layer builders in this directory take a RenderState snapshot and return Layer[]
 * without side effects, making them unit-testable independent of ScatterRenderer.
 */

import type { LayerExtension } from '@deck.gl/core';
import type { CollisionFilterExtension } from '@deck.gl/extensions';
import type { ScatterplotLayer } from '@deck.gl/layers';
import type { BlendFactor, BlendOperation, CompareFunction } from '@luma.gl/core';
import type { Shape } from '../../atlas/shapes';
import type { Box2D, Box3D, Extent3D, GridSeg } from '../boxes';
import type { FilterAttribute, LabelStyle, MapLabel, PointSet, RenderStyle } from '../renderer';
import type { GlowData } from './glow';

export type { Box2D, Box3D, Extent3D, FilterAttribute, GlowData, GridSeg, LabelStyle, MapLabel, PointSet, RenderStyle };

/**
 * WebGL luma.gl parameters accepted by deck.gl layers.
 * Uses the same field types as luma.gl's `Parameters` so values of this type
 * can be passed to `parameters` without an `as any` cast.
 */
export interface DeckParams {
  blend?: boolean;
  blendColorOperation?: BlendOperation;
  blendAlphaOperation?: BlendOperation;
  blendColorSrcFactor?: BlendFactor;
  blendColorDstFactor?: BlendFactor;
  blendAlphaSrcFactor?: BlendFactor;
  blendAlphaDstFactor?: BlendFactor;
  depthWriteEnabled?: boolean;
  depthCompare?: CompareFunction;
}

/** Additive blending parameters (density mode and per-layer blending override). */
export const ADDITIVE: DeckParams = {
  blend: true,
  blendColorSrcFactor: 'src-alpha',
  blendColorDstFactor: 'one',
  blendAlphaSrcFactor: 'one',
  blendAlphaDstFactor: 'one',
  depthWriteEnabled: false,
  depthCompare: 'always',
};

/** Normal (alpha) blending parameters (2D default). */
export const NORMAL: DeckParams = { depthWriteEnabled: false, depthCompare: 'always' };

/** Normal blending with depth testing for 3D (closer points occlude farther ones). */
export const NORMAL_3D: DeckParams = { depthWriteEnabled: true, depthCompare: 'less-equal' };

/**
 * Binary attribute data format accepted by deck.gl when `data` is an object.
 * Using this type avoids `as any` when constructing layer data.
 */
export interface BinaryData {
  length: number;
  attributes: Record<string, { value: ArrayBufferView; size: number; normalized?: boolean }>;
}

/**
 * State snapshot passed to every layer builder.
 * Callers build this from the renderer's private fields before each render pass.
 */
export interface RenderState {
  // Per-render computed flags
  is3D: boolean;
  density: boolean;
  searchActive: boolean;
  baseExts: LayerExtension[];

  // Style
  style: RenderStyle;

  // Point-set data
  sets: PointSet[];
  filters: (FilterAttribute | null)[];
  searchFilters: (Float32Array | null)[];
  version: number;

  // Grid mode
  gridEnabled: boolean;
  gridPanelColors: (Uint8Array | null)[];

  // Labels
  labels: MapLabel[];
  labelStyle: LabelStyle;
  collision: CollisionFilterExtension;

  // Cluster outlines
  outlines: [number, number][][];
  outlineColor: [number, number, number];
  outlineColors: [number, number, number, number][] | null;

  // Brush overlay
  brushColors: Uint8Array | null;
  brushPositions: Float32Array | null;
  brushN: number;

  // Shapes
  shapes: Shape[];

  // Group boxes
  boxes2D: Box2D[] | null;
  boxes3D: Box3D[] | null;
  lassoBounds: Box2D | null;

  // Data box / floor grid / gizmo
  dataBoxExtent: Extent3D | null;
  dataBoxShowGrid: boolean;
  dataBoxShowBox: boolean;
  dataBoxShowGizmo: boolean;
  /** Camera azimuth (degrees) used to select back walls and fade the 3-plane grid. */
  cameraRotationOrbit: number;
  /** Camera elevation (degrees, 90 = top-down) used to fade horizontal / wall planes. */
  cameraRotationX: number;

  // Show/hide base scatter points (D1)
  showPoints: boolean;

  // GPU Glow
  glowEnabled: boolean;
  /** Glow style: 'sprites' (max-blend Gaussian) or 'blur' (density + Gaussian blur). */
  glowStyle: 'sprites' | 'blur';
  glowStrength: number;
  glowRadius: number;
  /** Pre-subsampled glow sprite data, built by ScatterRenderer._buildGlowData(). */
  glowData: GlowData | null;

  // Point shadows
  pointShadowsEnabled: boolean;
  pointShadowOpacity: number;
  pointShadowSoftness: number;

  // Depth fade
  depthFadeStrength: number;

  // Hover / pin ring
  hoveredIdx: number;
  pinnedIdx: number;

  // Neighbor highlight rings (query row at index 0, then k nearest neighbors)
  neighborIndices: number[];

  // Helper functions bound to the renderer instance
  allVisible: (n: number) => Float32Array;
  hiddenPointsLayer: (
    baseId: string,
    s: PointSet,
    nd: number,
    filterValues: Float32Array,
    colors: Uint8Array,
    hasFilter: boolean,
    layerOpacity: number,
    is3D: boolean,
  ) => ScatterplotLayer | null;
  findPointPosition: (idx: number) => number[] | null;
}

/**
 * Build a Float32Array of filter values (1 = visible, 0 = hidden) for a point set.
 * Uses precomputed values when available (supports combined legend + histogram filters).
 */
export function buildFilterValues(filter: FilterAttribute): Float32Array {
  if (filter.precomputed) return filter.precomputed;
  const n = filter.codes.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    out[i] = filter.hidden.has(filter.codes[i]) ? 0 : 1;
  }
  return out;
}

/** How many points of these sets pass their filters (CPU-side; a set without a filter counts in full). */
export function countFilterPass(
  sets: readonly { length: number }[],
  filters: readonly (FilterAttribute | null)[],
): number {
  let total = 0;
  for (let si = 0; si < sets.length; si++) {
    const filter = filters[si] ?? null;
    if (!filter || (filter.hidden.size === 0 && !filter.precomputed)) {
      total += sets[si]?.length ?? 0;
    } else if (filter.passCount !== undefined) {
      total += filter.passCount;
    } else {
      for (const v of buildFilterValues(filter)) if (v > 0.5) total++;
    }
  }
  return total;
}
