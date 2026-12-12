/**
 * Unit tests for the GPU glow layer builder.
 *
 * These tests cover buildGlowData (subsample helper) and buildGlowLayer (deck.gl layer factory).
 * No live WebGL / Deck instance is required.
 */

import { describe, expect, it } from 'vitest';
import { CollisionFilterExtension, DataFilterExtension } from '@deck.gl/extensions';
import { buildGlowData, buildGlowLayer, MAX_GLOW_POINTS } from '../src/webview/render/layers/glow';
import type { PointSet, FilterAttribute } from '../src/webview/render/renderer';
import type { RenderState } from '../src/webview/render/layers/types';

/** Typed accessor for glow layer internals (deck.gl layer instance private shape). */
interface GlowLayerInternals {
  id: string;
  props: {
    pickable: boolean;
    billboard: boolean;
    opacity: number;
    getRadius: number;
    parameters: {
      depthCompare: string;
      depthWriteEnabled: boolean;
      blendColorOperation: string;
      blendAlphaOperation: string;
      blendColorSrcFactor: string;
      blendColorDstFactor: string;
      blend: boolean;
    };
    updateTriggers: Record<string, number>;
    extensions: { constructor: { extensionName: string } }[];
  };
}

function gl(layer: ReturnType<typeof buildGlowLayer>[0]): GlowLayerInternals {
  return layer as unknown as GlowLayerInternals;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeSet(id: string, n: number, nd: 2 | 3 = 2, colorByte = 128): PointSet {
  const positions = new Float32Array(n * nd);
  const colors = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    positions[i * nd] = i * 1.0;
    positions[i * nd + 1] = i * 2.0;
    if (nd === 3) positions[i * nd + 2] = i * 0.5;
    colors[i * 4] = colorByte;
    colors[i * 4 + 1] = colorByte + 10;
    colors[i * 4 + 2] = colorByte + 20;
    colors[i * 4 + 3] = 200; // source alpha (not carried into glow)
  }
  return { id, positions, colors, length: n, positionStride: nd };
}

function makeFilter(n: number, hiddenIndices: number[]): FilterAttribute {
  const hidden = new Set<number>(hiddenIndices);
  const pre = new Float32Array(n).fill(1);
  for (const i of hiddenIndices) pre[i] = 0;
  return { codes: new Uint16Array(n), hidden, precomputed: pre };
}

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

// ---------------------------------------------------------------------------
// buildGlowData
// ---------------------------------------------------------------------------

describe('buildGlowData', () => {
  it('returns null for empty sets', () => {
    expect(buildGlowData([], [], false)).toBeNull();
  });

  it('returns null when all points are filtered out', () => {
    const s = makeSet('a', 3);
    const f = makeFilter(3, [0, 1, 2]);
    expect(buildGlowData([s], [f], false)).toBeNull();
  });

  it('returns all points when count <= MAX_GLOW_POINTS', () => {
    const n = 100;
    const s = makeSet('a', n);
    const result = buildGlowData([s], [null], false);
    expect(result).not.toBeNull();
    expect(result!.count).toBe(n);
  });

  it('uses posStride=2 in 2D mode', () => {
    const s = makeSet('a', 10, 2);
    const result = buildGlowData([s], [null], false);
    expect(result!.posStride).toBe(2);
    expect(result!.positions.length).toBe(result!.count * 2);
  });

  it('uses posStride=3 in 3D mode', () => {
    const s = makeSet('a', 10, 3);
    const result = buildGlowData([s], [null], true);
    expect(result!.posStride).toBe(3);
    expect(result!.positions.length).toBe(result!.count * 3);
  });

  it('forces alpha to 255 regardless of source color alpha', () => {
    const s = makeSet('a', 5, 2, 100);
    // Source alpha is 200 (set by makeSet); glow should force it to 255.
    const result = buildGlowData([s], [null], false);
    for (let i = 0; i < result!.count; i++) {
      expect(result!.colors[i * 4 + 3]).toBe(255);
    }
  });

  it('copies RGB colors from the source point set', () => {
    const s = makeSet('a', 5, 2, 50);
    const result = buildGlowData([s], [null], false);
    expect(result!.colors[0]).toBe(50);
    expect(result!.colors[1]).toBe(60);
    expect(result!.colors[2]).toBe(70);
  });

  it('excludes filtered-out points', () => {
    const n = 10;
    const s = makeSet('a', n);
    // Hide the first 5 points.
    const f = makeFilter(n, [0, 1, 2, 3, 4]);
    const result = buildGlowData([s], [f], false);
    expect(result!.count).toBe(5);
  });

  it('subsamples deterministically to <= MAX_GLOW_POINTS', () => {
    const big = MAX_GLOW_POINTS * 3;
    const s = makeSet('a', big);
    const r1 = buildGlowData([s], [null], false);
    const r2 = buildGlowData([s], [null], false);
    // Both runs should produce the same count.
    expect(r1!.count).toBeLessThanOrEqual(MAX_GLOW_POINTS);
    expect(r1!.count).toBe(r2!.count);
    // Both runs should produce identical positions.
    for (let i = 0; i < r1!.count * 2; i++) {
      expect(r1!.positions[i]).toBe(r2!.positions[i]);
    }
  });

  it('preserves per-set proportions when subsampling', () => {
    // Two sets of equal size; both should contribute roughly half of MAX_GLOW_POINTS.
    const big = MAX_GLOW_POINTS * 2;
    const s1 = makeSet('a', big, 2, 100);
    const s2 = makeSet('b', big, 2, 200);
    const result = buildGlowData([s1, s2], [null, null], false);
    // Count from s1 (R=100) vs count from s2 (R=200) should be roughly equal.
    let c1 = 0;
    let c2 = 0;
    for (let i = 0; i < result!.count; i++) {
      if (result!.colors[i * 4] === 100) c1++;
      else c2++;
    }
    expect(c1).toBeGreaterThan(result!.count * 0.3);
    expect(c2).toBeGreaterThan(result!.count * 0.3);
  });

  it('handles mixed 2D positions from sets', () => {
    const s = makeSet('a', 4, 2);
    const result = buildGlowData([s], [null], false);
    // First point: x=0, y=0
    expect(result!.positions[0]).toBe(0);
    expect(result!.positions[1]).toBe(0);
    // Second point: x=1, y=2
    expect(result!.positions[2]).toBe(1);
    expect(result!.positions[3]).toBe(2);
  });

  it('extracts z from 3D positions', () => {
    const s = makeSet('a', 4, 3);
    const result = buildGlowData([s], [null], true);
    // Second point: x=1, y=2, z=0.5
    expect(result!.positions[3]).toBe(1); // x
    expect(result!.positions[4]).toBe(2); // y
    expect(result!.positions[5]).toBeCloseTo(0.5); // z
  });

  it('accumulates points from multiple sets', () => {
    const s1 = makeSet('a', 3);
    const s2 = makeSet('b', 5);
    const result = buildGlowData([s1, s2], [null, null], false);
    expect(result!.count).toBe(8);
  });
});

// ---------------------------------------------------------------------------
// buildGlowLayer
// ---------------------------------------------------------------------------

describe('buildGlowLayer', () => {
  it('returns empty array when glowEnabled is false', () => {
    const state = makeState({ glowEnabled: false });
    expect(buildGlowLayer(state, 1)).toHaveLength(0);
  });

  it('returns empty array when glowData is null', () => {
    const state = makeState({ glowEnabled: true, glowData: null });
    expect(buildGlowLayer(state, 1)).toHaveLength(0);
  });

  it('returns empty array when glowData.count is 0', () => {
    const glowData = { positions: new Float32Array(0), colors: new Uint8Array(0), count: 0, posStride: 2 as const };
    const state = makeState({ glowEnabled: true, glowData });
    expect(buildGlowLayer(state, 1)).toHaveLength(0);
  });

  it('returns exactly one layer when glow is enabled with data', () => {
    const s = makeSet('a', 10);
    const glowData = buildGlowData([s], [null], false)!;
    const state = makeState({ glowEnabled: true, glowData, glowStrength: 0.4, glowRadius: 40 });
    const layers = buildGlowLayer(state, 1);
    expect(layers).toHaveLength(1);
  });

  it('layer id is "glow"', () => {
    const s = makeSet('a', 10);
    const glowData = buildGlowData([s], [null], false)!;
    const state = makeState({ glowEnabled: true, glowData, glowStrength: 0.4, glowRadius: 40 });
    const [layer] = buildGlowLayer(state, 1);
    expect(gl(layer).id).toBe('glow');
  });

  it('layer is not pickable', () => {
    const s = makeSet('a', 10);
    const glowData = buildGlowData([s], [null], false)!;
    const state = makeState({ glowEnabled: true, glowData, glowStrength: 0.4, glowRadius: 40 });
    const [layer] = buildGlowLayer(state, 1);
    expect(gl(layer).props.pickable).toBe(false);
  });

  it('layer billboard is false in 2D', () => {
    const s = makeSet('a', 5);
    const glowData = buildGlowData([s], [null], false)!;
    const state = makeState({ is3D: false, glowEnabled: true, glowData, glowStrength: 0.4, glowRadius: 40 });
    const [layer] = buildGlowLayer(state, 1);
    expect(gl(layer).props.billboard).toBe(false);
  });

  it('layer billboard is true in 3D', () => {
    const s = makeSet('a', 5, 3);
    const glowData = buildGlowData([s], [null], true)!;
    const state = makeState({ is3D: true, glowEnabled: true, glowData, glowStrength: 0.4, glowRadius: 40 });
    const [layer] = buildGlowLayer(state, 1);
    expect(gl(layer).props.billboard).toBe(true);
  });

  it('2D uses depthCompare always (glow drawn before base, depth buffer empty)', () => {
    const s = makeSet('a', 5);
    const glowData = buildGlowData([s], [null], false)!;
    const state = makeState({ is3D: false, glowEnabled: true, glowData, glowStrength: 0.4, glowRadius: 40 });
    const [layer] = buildGlowLayer(state, 1);
    expect(gl(layer).props.parameters.depthCompare).toBe('always');
    expect(gl(layer).props.parameters.depthWriteEnabled).toBe(false);
  });

  it('3D also uses depthCompare always (glow drawn before base, depth buffer empty)', () => {
    const s = makeSet('a', 5, 3);
    const glowData = buildGlowData([s], [null], true)!;
    const state = makeState({ is3D: true, glowEnabled: true, glowData, glowStrength: 0.4, glowRadius: 40 });
    const [layer] = buildGlowLayer(state, 1);
    expect(gl(layer).props.parameters.depthCompare).toBe('always');
    expect(gl(layer).props.parameters.depthWriteEnabled).toBe(false);
  });

  it('uses max blending (density-invariant: more sprites cannot raise peak above strength × color)', () => {
    const s = makeSet('a', 100);
    const glowData = buildGlowData([s], [null], false)!;
    const state = makeState({ glowEnabled: true, glowData, glowStrength: 0.4, glowRadius: 40 });
    const [layer] = buildGlowLayer(state, 1);
    const params = gl(layer).props.parameters;
    expect(params.blendColorOperation).toBe('max');
    expect(params.blendAlphaOperation).toBe('max');
    expect(params.blendColorSrcFactor).toBe('one');
    expect(params.blendColorDstFactor).toBe('one');
  });

  it('layer opacity equals glowStrength × STRENGTH_SCALE (peak halo = strength × 0.6 × cluster color)', () => {
    const s = makeSet('a', 100);
    const glowData = buildGlowData([s], [null], false)!;
    const stateWeak = makeState({ glowEnabled: true, glowData, glowStrength: 0.2, glowRadius: 40 });
    const stateStrong = makeState({ glowEnabled: true, glowData, glowStrength: 0.8, glowRadius: 40 });
    const [layerWeak] = buildGlowLayer(stateWeak, 1);
    const [layerStrong] = buildGlowLayer(stateStrong, 1);
    // 0.2 × 0.6 = 0.12; 0.8 × 0.6 = 0.48
    expect(gl(layerWeak).props.opacity).toBeCloseTo(0.12, 2);
    expect(gl(layerStrong).props.opacity).toBeCloseTo(0.48, 2);
  });

  it('layer opacity scales with glowStrength', () => {
    const s = makeSet('a', 100);
    const glowData = buildGlowData([s], [null], false)!;
    const stateWeak = makeState({ glowEnabled: true, glowData, glowStrength: 0.2, glowRadius: 40 });
    const stateStrong = makeState({ glowEnabled: true, glowData, glowStrength: 0.8, glowRadius: 40 });
    const [layerWeak] = buildGlowLayer(stateWeak, 1);
    const [layerStrong] = buildGlowLayer(stateStrong, 1);
    // Higher strength → higher opacity.
    expect(gl(layerStrong).props.opacity).toBeGreaterThan(gl(layerWeak).props.opacity);
  });

  it('sprite radius is glowRadius × SPRITE_SCALE (1.6) for smooth rim fadeout', () => {
    const s = makeSet('a', 5);
    const glowData = buildGlowData([s], [null], false)!;
    const state = makeState({ glowEnabled: true, glowData, glowStrength: 0.4, glowRadius: 60 });
    const [layer] = buildGlowLayer(state, 1);
    // 60 × 1.6 = 96
    expect(gl(layer).props.getRadius).toBeCloseTo(96, 1);
  });

  it('blend is enabled', () => {
    const s = makeSet('a', 5);
    const glowData = buildGlowData([s], [null], false)!;
    const state = makeState({ glowEnabled: true, glowData, glowStrength: 0.4, glowRadius: 40 });
    const [layer] = buildGlowLayer(state, 1);
    expect(gl(layer).props.parameters.blend).toBe(true);
  });

  it('updateTriggers contain the render version', () => {
    const s = makeSet('a', 5);
    const glowData = buildGlowData([s], [null], false)!;
    const version = 7;
    const state = makeState({ glowEnabled: true, glowData, glowStrength: 0.4, glowRadius: 40, version });
    const [layer] = buildGlowLayer(state, 1);
    expect(gl(layer).props.updateTriggers.getPosition).toBe(version);
    expect(gl(layer).props.updateTriggers.getFillColor).toBe(version);
  });

  it('layer has the GlowSpriteExtension attached', () => {
    const s = makeSet('a', 5);
    const glowData = buildGlowData([s], [null], false)!;
    const state = makeState({ glowEnabled: true, glowData, glowStrength: 0.4, glowRadius: 40 });
    const [layer] = buildGlowLayer(state, 1);
    const exts = gl(layer).props.extensions;
    expect(exts).toHaveLength(1);
    // The extension's static name identifies it.
    expect(exts[0].constructor.extensionName).toBe('GlowSpriteExtension');
  });
});
