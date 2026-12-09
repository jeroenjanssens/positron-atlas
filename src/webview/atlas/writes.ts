/**
 * Pure helper functions for the "To the DataFrame" write entries.
 *
 * These are shared between ExportTab.svelte and the write-entry unit tests
 * so both use exactly the same logic.
 */
import { BRUSH_ERASER_CODE } from './brush';

/** Shape kinds that can tag points (closed shapes only). */
export const TAGGABLE_SHAPE_KINDS = new Set(['rect', 'ellipse', 'polygon', 'freehand']);

/**
 * Count rows that have a pending brush class (not erased).
 * Returns 0 when `codes` is null/undefined.
 */
export function brushPendingCount(codes: Uint16Array | null | undefined): number {
  if (!codes) return 0;
  let n = 0;
  for (let i = 0; i < codes.length; i++) if (codes[i] !== BRUSH_ERASER_CODE) n++;
  return n;
}

/**
 * Returns true when the shape kind supports point-tagging.
 */
export function isTaggableShapeKind(kind: string): boolean {
  return TAGGABLE_SHAPE_KINDS.has(kind);
}
