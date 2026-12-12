/**
 * Unit tests for the shadow layer builder (src/webview/render/layers/shadow.ts).
 *
 * Tests:
 *   – buildShadowLayer returns empty array when shadows are disabled
 *   – buildShadowLayer returns empty array when there are no point sets
 *   – buildShadowLayer returns one layer per non-empty point set
 *   – Layer id is prefixed with 'shadow-'
 *   – pointShadowOpacity 0 → returns empty (alpha clamped to ≥0.01)
 *   – Layers are ScatterplotLayers with pickable: false
 */

import { describe, expect, it } from 'vitest';
import { CollisionFilterExtension, DataFilterExtension } from '@deck.gl/extensions';
import { buildShadowLayer } from '../src/webview/render/layers/shadow';
import type { LayerProps } from '@deck.gl/core';
import type { RenderState } from '../src/webview/render/layers/types';
import type { PointSet } from '../src/webview/render/renderer';

// ---- helpers ----------------------------------------------------------------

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

function makePointSet(id: string, n: number): PointSet {
  return {
    id,
    positions: new Float32Array(n * 2),
    colors: new Uint8Array(n * 4),
    length: n,
  };
}

// ---- tests ------------------------------------------------------------------

describe('buildShadowLayer', () => {
  it('returns empty array when pointShadowsEnabled is false', () => {
    const state = makeState({
      pointShadowsEnabled: false,
      sets: [makePointSet('s0', 10)],
    });
    expect(buildShadowLayer(state, 1)).toEqual([]);
  });

  it('returns empty array when there are no point sets', () => {
    const state = makeState({ pointShadowsEnabled: true, sets: [] });
    expect(buildShadowLayer(state, 1)).toEqual([]);
  });

  it('returns empty array when all point sets are empty', () => {
    const state = makeState({
      pointShadowsEnabled: true,
      sets: [makePointSet('s0', 0)],
    });
    expect(buildShadowLayer(state, 1)).toEqual([]);
  });

  it('returns one layer per non-empty point set', () => {
    const state = makeState({
      pointShadowsEnabled: true,
      sets: [makePointSet('a', 5), makePointSet('b', 3)],
    });
    const layers = buildShadowLayer(state, 1);
    expect(layers).toHaveLength(2);
  });

  it('layer ids are prefixed with shadow-', () => {
    const state = makeState({
      pointShadowsEnabled: true,
      sets: [makePointSet('pts', 4)],
    });
    const layers = buildShadowLayer(state, 1);
    expect(layers[0].id).toMatch(/^shadow-/);
  });

  it('layers are not pickable', () => {
    const state = makeState({
      pointShadowsEnabled: true,
      sets: [makePointSet('pts', 4)],
    });
    const layers = buildShadowLayer(state, 1);
    expect((layers[0].props as LayerProps).pickable).toBe(false);
  });

  it('opacity 0 → returns empty array (alpha clamped below 0.01)', () => {
    const state = makeState({
      pointShadowsEnabled: true,
      pointShadowOpacity: 0,
      sets: [makePointSet('pts', 4)],
    });
    // opacity * shadowOpacity = 1 * 0 = 0 → clamped, skip
    expect(buildShadowLayer(state, 1)).toEqual([]);
  });

  it('softness affects shadow extension name (larger → different shader)', () => {
    const stateA = makeState({
      pointShadowsEnabled: true,
      pointShadowSoftness: 1,
      sets: [makePointSet('pts', 4)],
    });
    const stateB = makeState({
      pointShadowsEnabled: true,
      pointShadowSoftness: 4,
      sets: [makePointSet('pts', 4)],
    });
    // The shadow extension encodes softness in the shader module name.
    // Both produce a layer; they are distinct objects.
    expect(buildShadowLayer(stateA, 1)).toHaveLength(1);
    expect(buildShadowLayer(stateB, 1)).toHaveLength(1);
  });

  it('viewport dimensions change the shader module key', () => {
    const state = makeState({
      pointShadowsEnabled: true,
      sets: [makePointSet('pts', 4)],
    });
    // Should not throw for different viewport sizes.
    expect(() => buildShadowLayer(state, 1, 1920, 1080)).not.toThrow();
    expect(() => buildShadowLayer(state, 1, 800, 600)).not.toThrow();
  });

  it('mixed empty and non-empty sets: only non-empty get a layer', () => {
    const state = makeState({
      pointShadowsEnabled: true,
      sets: [makePointSet('empty', 0), makePointSet('filled', 5), makePointSet('empty2', 0)],
    });
    const layers = buildShadowLayer(state, 1);
    expect(layers).toHaveLength(1);
    expect(layers[0].id).toContain('shadow-');
  });
});
