/**
 * Unit tests for the pure deck.gl layer builder functions in src/webview/render/layers/.
 *
 * Each builder takes a RenderState snapshot and returns Layer[]; no live Deck or WebGL
 * is required to run these tests (deck.gl layer instances are plain objects).
 */

import { describe, expect, it } from 'vitest';
import { CollisionFilterExtension, DataFilterExtension } from '@deck.gl/extensions';
import {
  buildBaseLayers,
  buildLabelsLayers,
  buildOutlinesLayer,
  buildBrushOverlayLayer,
  buildHoverRingLayers,
  buildDataBoxGroupLayer,
} from '../src/webview/render/layers/index';
import type { LayerProps } from '@deck.gl/core';
import type { RenderState } from '../src/webview/render/layers/types';
import type { PointSet, MapLabel } from '../src/webview/render/renderer';

// ---- helpers ----------------------------------------------------------------

/** Minimal RenderState with sane defaults for 2D, no search, no grid. */
function makeState(overrides: Partial<RenderState> = {}): RenderState {
  const collision = new CollisionFilterExtension();
  const dataFilter = new DataFilterExtension({ filterSize: 1 });
  return {
    is3D: false,
    density: false,
    searchActive: false,
    baseExts: [dataFilter],
    style: { pointSize: 4, opacity: 0.9, mode: 'points' },
    sets: [],
    filters: [],
    searchFilters: [],
    version: 1,
    gridEnabled: false,
    gridPanelColors: [],
    labels: [],
    labelStyle: { outline: [30, 30, 30, 255], fontFamily: 'sans-serif' },
    collision,
    outlines: [],
    outlineColor: [200, 200, 200],
    outlineColors: null,
    brushColors: null,
    brushPositions: null,
    brushN: 0,
    shapes: [],
    boxes2D: null,
    boxes3D: null,
    lassoBounds: null,
    dataBoxExtent: null,
    dataBoxShowBox: true,
    dataBoxShowGrid: false,
    dataBoxShowGizmo: false,
    cameraRotationOrbit: 0,
    cameraRotationX: 20,
    showPoints: true,
    glowEnabled: false,
    glowStrength: 0.4,
    glowRadius: 40,
    glowStyle: 'sprites',
    glowData: null,
    depthFadeStrength: 0,
    pointShadowsEnabled: false,
    pointShadowOpacity: 0.35,
    pointShadowSoftness: 2,
    hoveredIdx: -1,
    pinnedIdx: -1,
    neighborIndices: [],
    allVisible: (n) => new Float32Array(n).fill(1),
    hiddenPointsLayer: () => null,
    findPointPosition: () => null,
    ...overrides,
  };
}

/** Build a minimal PointSet for testing. */
function makePointSet(id: string, n: number): PointSet {
  return {
    id,
    positions: new Float32Array(n * 2),
    colors: new Uint8Array(n * 4),
    length: n,
  };
}

// ---- buildBaseLayers --------------------------------------------------------

describe('buildBaseLayers', () => {
  it('returns empty array when sets is empty', () => {
    const layers = buildBaseLayers(makeState({ sets: [] }));
    expect(layers).toHaveLength(0);
  });

  // D1: Show points toggle
  it('returns empty array when showPoints is false, even with non-empty sets', () => {
    const sets = [makePointSet('alpha', 10), makePointSet('beta', 5)];
    const layers = buildBaseLayers(
      makeState({ sets, filters: [null, null], searchFilters: [null, null], showPoints: false }),
    );
    expect(layers).toHaveLength(0);
  });

  it('renders layers normally when showPoints is true', () => {
    const sets = [makePointSet('alpha', 10)];
    const layers = buildBaseLayers(makeState({ sets, filters: [null], searchFilters: [null], showPoints: true }));
    expect(layers).toHaveLength(1);
  });

  it('skips a set with length 0', () => {
    const s = makePointSet('a', 0);
    const layers = buildBaseLayers(makeState({ sets: [s], filters: [null], searchFilters: [null] }));
    expect(layers).toHaveLength(0);
  });

  it('produces one ScatterplotLayer per non-empty set', () => {
    const sets = [makePointSet('alpha', 10), makePointSet('beta', 5)];
    const layers = buildBaseLayers(makeState({ sets, filters: [null, null], searchFilters: [null, null] }));
    expect(layers).toHaveLength(2);
  });

  it('layer ids match points-<set.id>', () => {
    const sets = [makePointSet('alpha', 10), makePointSet('beta', 5)];
    const layers = buildBaseLayers(makeState({ sets, filters: [null, null], searchFilters: [null, null] }));
    expect(layers[0].id).toBe('points-alpha');
    expect(layers[1].id).toBe('points-beta');
  });

  it('updateTriggers.getPosition equals state version', () => {
    const sets = [makePointSet('alpha', 10)];
    const layers = buildBaseLayers(makeState({ sets, filters: [null], searchFilters: [null], version: 42 }));
    const triggers = (layers[0].props as LayerProps).updateTriggers!;
    expect(triggers.getPosition).toBe(42);
  });

  it('updateTriggers.getFillColor equals state version', () => {
    const sets = [makePointSet('alpha', 10)];
    const layers = buildBaseLayers(makeState({ sets, filters: [null], searchFilters: [null], version: 7 }));
    const triggers = (layers[0].props as LayerProps).updateTriggers!;
    expect(triggers.getFillColor).toBe(7);
  });

  it('two-pass search: produces base and highlight layers for each set', () => {
    const n = 10;
    const sets = [makePointSet('s1', n)];
    const sf = new Float32Array(n).fill(1);
    sf[3] = 0; // point 3 is not a search match
    const layers = buildBaseLayers(
      makeState({
        sets,
        filters: [null],
        searchFilters: [sf],
        searchActive: true,
      }),
    );
    expect(layers).toHaveLength(2);
    expect(layers[0].id).toBe('points-s1-base');
    expect(layers[1].id).toBe('points-s1-highlight');
  });

  it('grid mode: produces one layer per panel per set', () => {
    const sets = [makePointSet('g', 10)];
    const panelColors: (Uint8Array | null)[] = [
      new Uint8Array(10 * 4), // panel 0
      new Uint8Array(10 * 4), // panel 1
    ];
    const layers = buildBaseLayers(
      makeState({
        sets,
        filters: [null],
        searchFilters: [null],
        gridEnabled: true,
        gridPanelColors: panelColors,
      }),
    );
    // 2 panels × 1 set = 2 layers
    expect(layers).toHaveLength(2);
    expect(layers[0].id).toBe('g0-points-g');
    expect(layers[1].id).toBe('g1-points-g');
  });
});

// ---- buildLabelsLayers ------------------------------------------------------

describe('buildLabelsLayers', () => {
  it('returns empty array when labels is empty', () => {
    expect(buildLabelsLayers(makeState(), 1)).toHaveLength(0);
  });

  const makeLabel = (text: string, weight?: number): MapLabel => ({
    text,
    position: [0, 0],
    size: 12,
    color: [255, 255, 255, 255],
    priority: 1,
    weight,
  });

  it('produces one TextLayer per distinct weight bucket', () => {
    const labels: MapLabel[] = [makeLabel('A', 400), makeLabel('B', 400), makeLabel('C', 700)];
    const layers = buildLabelsLayers(makeState({ labels }), 1);
    expect(layers).toHaveLength(2);
    expect(layers[0].id).toBe('labels-w400');
    expect(layers[1].id).toBe('labels-w700');
  });

  it('uses default weight 600 when weight is undefined', () => {
    const labels: MapLabel[] = [makeLabel('X')]; // no weight
    const layers = buildLabelsLayers(makeState({ labels }), 1);
    expect(layers).toHaveLength(1);
    expect(layers[0].id).toBe('labels-w600');
  });

  it('adds labels-badges layer when badge labels are present', () => {
    const badgeLabel: MapLabel = {
      text: 'Badge',
      position: [0, 0],
      size: 14,
      color: [255, 255, 255, 255],
      priority: 2,
      badge: [0, 120, 200, 200],
    };
    const normalLabel = makeLabel('Normal');
    const layers = buildLabelsLayers(makeState({ labels: [normalLabel, badgeLabel] }), 1);
    const ids = layers.map((l) => l.id);
    expect(ids).toContain('labels-badges');
    expect(ids).toContain('labels-w600');
  });

  it('badge-only labels produce only the badges layer (no weight bucket)', () => {
    const badgeLabel: MapLabel = {
      text: 'Badge',
      position: [0, 0],
      size: 14,
      color: [255, 255, 255, 255],
      priority: 2,
      badge: [0, 120, 200, 200],
    };
    const layers = buildLabelsLayers(makeState({ labels: [badgeLabel] }), 1);
    expect(layers).toHaveLength(1);
    expect(layers[0].id).toBe('labels-badges');
  });

  it('opacity is passed to the layer', () => {
    const labels: MapLabel[] = [makeLabel('X')];
    const layers = buildLabelsLayers(makeState({ labels }), 0.5);
    expect((layers[0].props as LayerProps).opacity).toBe(0.5);
  });
});

// ---- buildOutlinesLayer -----------------------------------------------------

describe('buildOutlinesLayer', () => {
  it('returns empty array when outlines is empty', () => {
    expect(buildOutlinesLayer(makeState({ outlines: [] }), 1)).toHaveLength(0);
  });

  it('returns one PolygonLayer when outlines are present', () => {
    const outlines: [number, number][][] = [
      [
        [0, 0],
        [1, 0],
        [1, 1],
      ],
    ];
    const layers = buildOutlinesLayer(makeState({ outlines }), 0.8);
    expect(layers).toHaveLength(1);
    expect(layers[0].id).toBe('outlines');
  });

  it('opacity is passed through', () => {
    const outlines: [number, number][][] = [
      [
        [0, 0],
        [1, 0],
      ],
    ];
    const layers = buildOutlinesLayer(makeState({ outlines }), 0.6);
    expect((layers[0].props as LayerProps).opacity).toBe(0.6);
  });
});

// ---- buildBrushOverlayLayer -------------------------------------------------

describe('buildBrushOverlayLayer', () => {
  it('returns empty when brushColors is null', () => {
    expect(buildBrushOverlayLayer(makeState(), 1)).toHaveLength(0);
  });

  it('returns one ScatterplotLayer when brush data is present', () => {
    const n = 5;
    const layers = buildBrushOverlayLayer(
      makeState({
        brushColors: new Uint8Array(n * 4),
        brushPositions: new Float32Array(n * 2),
        brushN: n,
      }),
      1,
    );
    expect(layers).toHaveLength(1);
    expect(layers[0].id).toBe('brush-overlay');
  });
});

// ---- buildHoverRingLayers ---------------------------------------------------

describe('buildHoverRingLayers', () => {
  it('returns empty when no hover or pin', () => {
    expect(buildHoverRingLayers(makeState({ hoveredIdx: -1, pinnedIdx: -1 }))).toHaveLength(0);
  });

  it('returns empty when hovered but findPointPosition returns null', () => {
    const layers = buildHoverRingLayers(makeState({ hoveredIdx: 3, findPointPosition: () => null }));
    expect(layers).toHaveLength(0);
  });

  it('returns one ring when hovered with a valid position', () => {
    const layers = buildHoverRingLayers(
      makeState({
        hoveredIdx: 2,
        findPointPosition: () => [0, 0],
      }),
    );
    expect(layers).toHaveLength(1);
    expect(layers[0].id).toBe('ring-hover-2');
  });

  it('returns two rings when hovered and pinned at different indices', () => {
    const layers = buildHoverRingLayers(
      makeState({
        hoveredIdx: 2,
        pinnedIdx: 5,
        findPointPosition: (idx) => [idx, 0],
      }),
    );
    expect(layers).toHaveLength(2);
    const ids = layers.map((l) => l.id);
    expect(ids).toContain('ring-hover-2');
    expect(ids).toContain('ring-pin-5');
  });

  it('returns one ring (no duplicate) when hovered and pinned at same index', () => {
    const layers = buildHoverRingLayers(
      makeState({
        hoveredIdx: 3,
        pinnedIdx: 3,
        findPointPosition: () => [0, 0],
      }),
    );
    expect(layers).toHaveLength(1);
    expect(layers[0].id).toBe('ring-hover-3');
  });
});

// ---- Layer ordering (integration) ------------------------------------------

describe('layer ordering', () => {
  it('base layers come before outlines and outlines before labels', () => {
    const n = 5;
    const sets = [makePointSet('s', n)];
    const outlines: [number, number][][] = [
      [
        [0, 0],
        [1, 0],
        [0, 1],
      ],
    ];
    const labels: MapLabel[] = [{ text: 'L', position: [0, 0], size: 12, color: [255, 255, 255, 255], priority: 1 }];
    const state = makeState({ sets, filters: [null], searchFilters: [null], outlines, labels });

    const all: string[] = [];
    for (const l of buildBaseLayers(state)) all.push(l.id);
    for (const l of buildOutlinesLayer(state, 1)) all.push(l.id);
    for (const l of buildLabelsLayers(state, 1)) all.push(l.id);

    const baseIdx = all.findIndex((id) => id.startsWith('points-'));
    const outlinesIdx = all.indexOf('outlines');
    const labelsIdx = all.findIndex((id) => id.startsWith('labels-'));

    expect(baseIdx).toBeGreaterThanOrEqual(0);
    expect(outlinesIdx).toBeGreaterThan(baseIdx);
    expect(labelsIdx).toBeGreaterThan(outlinesIdx);
  });

  it('hover ring layers always come after base layers', () => {
    const n = 5;
    const sets = [makePointSet('s', n)];
    const state = makeState({
      sets,
      filters: [null],
      searchFilters: [null],
      hoveredIdx: 0,
      findPointPosition: () => [0, 0],
    });

    const all: string[] = [];
    for (const l of buildBaseLayers(state)) all.push(l.id);
    for (const l of buildHoverRingLayers(state)) all.push(l.id);

    const baseIdx = all.findIndex((id) => id.startsWith('points-'));
    const ringIdx = all.findIndex((id) => id.startsWith('ring-'));
    expect(ringIdx).toBeGreaterThan(baseIdx);
  });
});

// ---- buildFilterValues (via base layers) ------------------------------------

describe('filter integration in buildBaseLayers', () => {
  it('hidden category reduces layer count but does not change id or count with DataFilterExtension', () => {
    // With a filter that hides category 1, the data is still passed — filtering is GPU-side.
    // CPU-side we just check the layer is created with the same id.
    const n = 5;
    const sets = [makePointSet('f', n)];
    const filter = {
      codes: new Uint16Array([0, 1, 0, 1, 0]),
      hidden: new Set([1]), // hide category 1
    };
    const layers = buildBaseLayers(makeState({ sets, filters: [filter], searchFilters: [null] }));
    expect(layers).toHaveLength(1);
    expect(layers[0].id).toBe('points-f');
  });
});

describe('buildDataBoxGroupLayer', () => {
  const extent = [0, 0, 0, 1, 1, 1] as [number, number, number, number, number, number];
  const ids = (st: Partial<RenderState>) =>
    (buildDataBoxGroupLayer(makeState({ is3D: true, dataBoxExtent: extent, ...st }), 1) as { id: string }[]).map(
      (l) => l.id,
    );

  it('emits no deck.gl layers when box is off (grid is Canvas2D overlay, gizmo is HTML overlay)', () => {
    const got = ids({ dataBoxShowBox: false, dataBoxShowGrid: true, dataBoxShowGizmo: true });
    expect(got).not.toContain('data-box-frame');
    // Grid is now rendered on a Canvas2D element behind the deck.gl canvas, not as a deck.gl layer.
    expect(got).not.toContain('data-box-grid');
    // The orientation gizmo is an HTML/SVG overlay, not a deck.gl layer.
    expect(got).not.toContain('data-box-gizmo');
    expect(got).toEqual([]);
  });

  it('draws only the box when grid and gizmo are off', () => {
    expect(ids({ dataBoxShowBox: true, dataBoxShowGrid: false, dataBoxShowGizmo: false })).toEqual(['data-box-frame']);
  });

  it('draws nothing in 2D', () => {
    expect(buildDataBoxGroupLayer(makeState({ is3D: false, dataBoxExtent: extent }), 1)).toEqual([]);
  });
});
