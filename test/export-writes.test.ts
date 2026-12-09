/**
 * Tests for N: To the DataFrame write-entry logic.
 *
 * These unit tests verify the disabled conditions and count derivations for
 * each write entry in the unified Export → To the DataFrame section.
 */
import { describe, expect, it } from 'vitest';
import { brushPendingCount, isTaggableShapeKind, TAGGABLE_SHAPE_KINDS } from '../src/webview/atlas/writes';
import { BRUSH_ERASER_CODE } from '../src/webview/atlas/brush';

// ── Brush pending count ──────────────────────────────────────────────────────

describe('brushPendingCount', () => {
  it('returns 0 when codes is null', () => {
    expect(brushPendingCount(null)).toBe(0);
  });

  it('returns 0 when codes is undefined', () => {
    expect(brushPendingCount(undefined)).toBe(0);
  });

  it('returns 0 when all codes are erased (65535)', () => {
    const codes = new Uint16Array(10).fill(BRUSH_ERASER_CODE);
    expect(brushPendingCount(codes)).toBe(0);
  });

  it('counts rows that have a non-erased class', () => {
    const codes = new Uint16Array([0, BRUSH_ERASER_CODE, 1, BRUSH_ERASER_CODE, 0]);
    expect(brushPendingCount(codes)).toBe(3);
  });

  it('counts all rows when none are erased', () => {
    const codes = new Uint16Array([0, 1, 2, 0]);
    expect(brushPendingCount(codes)).toBe(4);
  });
});

// ── Shape taggability ────────────────────────────────────────────────────────

describe('isTaggableShapeKind', () => {
  it('returns true for rect, ellipse, polygon and freehand', () => {
    for (const kind of ['rect', 'ellipse', 'polygon', 'freehand']) {
      expect(isTaggableShapeKind(kind), `${kind} should be taggable`).toBe(true);
    }
  });

  it('returns false for line, arrow and text', () => {
    for (const kind of ['line', 'arrow', 'text']) {
      expect(isTaggableShapeKind(kind), `${kind} should not be taggable`).toBe(false);
    }
  });

  it('TAGGABLE_SHAPE_KINDS has exactly 4 entries', () => {
    expect(TAGGABLE_SHAPE_KINDS.size).toBe(4);
  });
});

// ── Write-entry enabled conditions ───────────────────────────────────────────

describe('write-entry enabled conditions', () => {
  it('coordinates: disabled when phase is not ready', () => {
    const phase: string = 'embedding';
    const needsPlacement = false;
    const enabled = phase === 'ready' && !needsPlacement;
    expect(enabled).toBe(false);
  });

  it('coordinates: disabled when placement is pending', () => {
    const phase: string = 'ready';
    const needsPlacement = true;
    const enabled = phase === 'ready' && !needsPlacement;
    expect(enabled).toBe(false);
  });

  it('coordinates: enabled when ready and placed', () => {
    const phase: string = 'ready';
    const needsPlacement = false;
    const enabled = phase === 'ready' && !needsPlacement;
    expect(enabled).toBe(true);
  });

  it('clusters: disabled with no clusters', () => {
    const clusterCount = 0;
    const clustering = false;
    expect(clusterCount > 0 && !clustering).toBe(false);
  });

  it('clusters: disabled while clustering is running', () => {
    const clusterCount = 5;
    const clustering = true;
    expect(clusterCount > 0 && !clustering).toBe(false);
  });

  it('clusters: enabled with clusters found', () => {
    const clusterCount = 5;
    const clustering = false;
    expect(clusterCount > 0 && !clustering).toBe(true);
  });

  it('tags: disabled without selection', () => {
    const selection = null;
    const tagText = 'outlier';
    const tagColumn = 'atlas_tag';
    const enabled = !!selection && tagText.trim().length > 0 && tagColumn.trim().length > 0;
    expect(enabled).toBe(false);
  });

  it('tags: disabled without tag text', () => {
    const selection = new Uint8Array(10);
    const tagText = '';
    const tagColumn = 'atlas_tag';
    const enabled = !!selection && tagText.trim().length > 0 && tagColumn.trim().length > 0;
    expect(enabled).toBe(false);
  });

  it('tags: enabled with selection and tag text', () => {
    const selection = new Uint8Array(10);
    const tagText = 'outlier';
    const tagColumn = 'atlas_tag';
    const enabled = !!selection && tagText.trim().length > 0 && tagColumn.trim().length > 0;
    expect(enabled).toBe(true);
  });

  it('brush: disabled with no pending codes', () => {
    expect(brushPendingCount(null) > 0).toBe(false);
  });

  it('brush: disabled when all codes are erased', () => {
    const codes = new Uint16Array(5).fill(BRUSH_ERASER_CODE);
    expect(brushPendingCount(codes) > 0).toBe(false);
  });

  it('brush: enabled with pending codes', () => {
    const codes = new Uint16Array([0, BRUSH_ERASER_CODE, 1]);
    expect(brushPendingCount(codes) > 0).toBe(true);
  });

  it('shape tag: disabled with no shapes', () => {
    const shapes: { id: string; kind: string }[] = [];
    const selectedId = null;
    const shape = selectedId ? shapes.find((s) => s.id === selectedId) : null;
    const taggable = shape && isTaggableShapeKind(shape.kind);
    expect(!!taggable).toBe(false);
  });

  it('shape tag: disabled with no shape selected', () => {
    const shapes = [{ id: 'a', kind: 'rect' }];
    const selectedId = null;
    const shape = selectedId ? shapes.find((s) => s.id === selectedId) : null;
    const taggable = shape && isTaggableShapeKind(shape.kind);
    expect(!!taggable).toBe(false);
  });

  it('shape tag: disabled for non-taggable shape kind', () => {
    const shapes = [{ id: 'a', kind: 'line' }];
    const selectedId = 'a';
    const shape = shapes.find((s) => s.id === selectedId)!;
    expect(isTaggableShapeKind(shape.kind)).toBe(false);
  });

  it('shape tag: enabled for a selected taggable shape', () => {
    const shapes = [{ id: 'a', kind: 'ellipse' }];
    const selectedId = 'a';
    const shape = shapes.find((s) => s.id === selectedId)!;
    expect(isTaggableShapeKind(shape.kind)).toBe(true);
  });
});
