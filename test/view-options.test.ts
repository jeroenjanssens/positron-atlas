/**
 * Unit tests for ViewOptions mutation logic (setView in atlas/render.ts).
 *
 * Tests:
 *   – depthFade boolean migration: true→1, false/absent→0
 *   – depthFadeStrength is preserved when explicitly set
 *   – glowStyle defaults to 'sprites', persists through subsequent setView calls
 *   – pointShadows fields persist through subsequent setView calls
 */

import { describe, expect, it } from 'vitest';
import { depthFadeStrengthOf, setView } from '../src/webview/atlas/render';
import type { ViewOptions } from '../src/webview/atlas/types';
import type { Atlas } from '../src/webview/atlas.svelte';

// ---- helpers ----------------------------------------------------------------

/** Build a minimal Atlas stub for setView. No renderer, no live WebGL. */
function makeAtlas(view: Partial<ViewOptions> = {}): Atlas {
  const baseView: ViewOptions = {
    pointSize: 3,
    opacity: 0.8,
    mode: 'points',
    colormap: 'viridis',
    background: '',
    images: false,
    imageWidth: 0,
    imageInvert: false,
    palette: 'map',
    ...view,
  };
  return {
    view: baseView,
    renderer: null,
    tooltip: null,
    recolor() {},
    updateMapColors() {},
    phase: 'ready',
    paused: false,
    dims: 2,
    colorColumn: null,
    colorMeta: null,
    colormap: 'viridis',
    mapColors: null,
    colorValues: null,
    colorRange: null,
    layers: [],
    legendWidth: () => 0,
  } as unknown as Atlas;
}

// ---- depthFade migration tests ----------------------------------------------

describe('depthFade boolean migration', () => {
  it('depthFade: true → depthFadeStrength 1', () => {
    const atlas = makeAtlas();
    setView(atlas, { depthFade: true });
    expect(atlas.view.depthFadeStrength).toBe(1);
  });

  it('depthFade: false → depthFadeStrength 0', () => {
    const atlas = makeAtlas();
    setView(atlas, { depthFade: false });
    expect(atlas.view.depthFadeStrength).toBe(0);
  });

  it('depthFade absent (undefined) → depthFadeStrength not set', () => {
    const atlas = makeAtlas();
    setView(atlas, { pointSize: 5 });
    expect(atlas.view.depthFadeStrength).toBeUndefined();
  });

  it('depthFadeStrength: 0.5 is preserved as-is', () => {
    const atlas = makeAtlas();
    setView(atlas, { depthFadeStrength: 0.5 });
    expect(atlas.view.depthFadeStrength).toBe(0.5);
  });

  it('depthFadeStrength overrides concurrent depthFade boolean', () => {
    // When both are provided, depthFadeStrength takes precedence (no migration).
    const atlas = makeAtlas();
    setView(atlas, { depthFade: true, depthFadeStrength: 0.3 });
    expect(atlas.view.depthFadeStrength).toBe(0.3);
  });

  it('depthFadeStrength: 1 → same as depthFade: true (strength 1 == full fade)', () => {
    const atlas = makeAtlas();
    setView(atlas, { depthFadeStrength: 1 });
    expect(atlas.view.depthFadeStrength).toBe(1);
  });
});

// ---- glowStyle persistence tests --------------------------------------------

describe('glowStyle persistence', () => {
  it('glowStyle: blur is persisted on atlas.view', () => {
    const atlas = makeAtlas();
    setView(atlas, { glowStyle: 'blur' });
    expect(atlas.view.glowStyle).toBe('blur');
  });

  it('glowStyle: sprites is persisted on atlas.view', () => {
    const atlas = makeAtlas();
    setView(atlas, { glowStyle: 'sprites' });
    expect(atlas.view.glowStyle).toBe('sprites');
  });

  it('glowStyle survives a subsequent setView call that changes something else', () => {
    const atlas = makeAtlas();
    setView(atlas, { glowStyle: 'blur', glow: true });
    setView(atlas, { pointSize: 6 }); // separate call, doesn't mention glowStyle
    expect(atlas.view.glowStyle).toBe('blur');
    expect(atlas.view.glow).toBe(true);
  });
});

// ---- pointShadows persistence tests -----------------------------------------

describe('pointShadows fields persistence', () => {
  it('pointShadows: true is persisted', () => {
    const atlas = makeAtlas();
    setView(atlas, { pointShadows: true, pointShadowOpacity: 0.4, pointShadowSoftness: 3 });
    expect(atlas.view.pointShadows).toBe(true);
    expect(atlas.view.pointShadowOpacity).toBe(0.4);
    expect(atlas.view.pointShadowSoftness).toBe(3);
  });

  it('pointShadows fields survive subsequent setView calls', () => {
    const atlas = makeAtlas();
    setView(atlas, { pointShadows: true, pointShadowOpacity: 0.3, pointShadowSoftness: 2 });
    setView(atlas, { pointSize: 5 });
    expect(atlas.view.pointShadows).toBe(true);
    expect(atlas.view.pointShadowOpacity).toBe(0.3);
    expect(atlas.view.pointShadowSoftness).toBe(2);
  });
});

describe('depthFadeStrengthOf (saved maps)', () => {
  it('maps the old on/off flag: on -> 1 (the previous full fade), off/absent -> 0', () => {
    expect(depthFadeStrengthOf({ depthFade: true })).toBe(1);
    expect(depthFadeStrengthOf({ depthFade: false })).toBe(0);
    expect(depthFadeStrengthOf({})).toBe(0);
  });
  it('prefers and clamps an explicit strength', () => {
    expect(depthFadeStrengthOf({ depthFade: true, depthFadeStrength: 0.3 })).toBe(0.3);
    expect(depthFadeStrengthOf({ depthFadeStrength: 2 })).toBe(1);
    expect(depthFadeStrengthOf({ depthFadeStrength: -1 })).toBe(0);
  });
});
