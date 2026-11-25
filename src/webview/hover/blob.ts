/**
 * Pure helper functions for working with an UnpackedBlob in the HTML viewer.
 *
 * Extracted from ViewerApp.svelte so they can be unit-tested and shared.
 */

import type { UnpackedBlob, TooltipColumn } from '../../shared/viewerBlob';
export { hexToRgb } from '../color/colormaps';

/**
 * Return the title text for point `i`, or empty string when no title column exists.
 * `titleColIdx` is the index into `blob.header.tooltipCols` (-1 = none).
 */
export function getBlobTitle(titleColIdx: number, blob: UnpackedBlob, i: number): string {
  if (titleColIdx < 0) return '';
  return blob.getText(titleColIdx, i);
}

/**
 * Return the link URL for point `i`, or empty string when no link column exists.
 * `linkColIdx` is the index into `blob.header.tooltipCols` (-1 = none).
 */
export function getBlobLink(linkColIdx: number, blob: UnpackedBlob, i: number): string {
  if (linkColIdx < 0) return '';
  return blob.getText(linkColIdx, i);
}

/**
 * Return all non-empty tooltip [name, value] pairs for point `i`.
 * `tooltipCols` is the full `blob.header.tooltipCols` array.
 */
export function getBlobFields(
  tooltipCols: TooltipColumn[],
  blob: UnpackedBlob,
  i: number,
): [string, string][] {
  return tooltipCols
    .map((c, ci) => [c.name, blob.getText(ci, i)] as [string, string])
    .filter(([, v]) => v.length > 0);
}

/**
 * Search for `query` across the relevant text columns in a blob and return
 * the set of matching point indices.
 *
 * When `titleColIdx >= 0`, only the title column is searched; otherwise all
 * tooltip columns are searched.
 */
export function findBlobMatches(
  query: string,
  titleColIdx: number,
  tooltipCols: TooltipColumn[],
  blob: UnpackedBlob,
  nPoints: number,
): Set<number> {
  const lower = query.toLowerCase();
  const results = new Set<number>();
  const colsToSearch = titleColIdx >= 0 ? [titleColIdx] : tooltipCols.map((_, i) => i);
  for (let i = 0; i < nPoints; i++) {
    for (const ci of colsToSearch) {
      if (blob.getText(ci, i).toLowerCase().includes(lower)) {
        results.add(i);
        break;
      }
    }
  }
  return results;
}
