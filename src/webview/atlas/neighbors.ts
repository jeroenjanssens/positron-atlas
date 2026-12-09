/**
 * Neighbors and sort-rows request/response plumbing.
 *
 * ``requestNeighbors(atlas, row, k)`` posts a ``neighbors`` ToHost message and
 * returns a Promise that resolves when the host replies with
 * ``neighborsResult``.  Callers receive ``{ indices, distances }`` with the k
 * nearest kept-row indices sorted ascending by distance.
 *
 * ``requestSortRows(atlas, indicesFile, column, descending)`` posts a
 * ``sortRows`` ToHost message and returns a Promise that resolves with
 * ``{ file, total }`` when the host replies with ``sortRowsResult``.
 *
 * Both functions are no-ops (resolve with empty results) when no job is
 * active yet.  In-flight callbacks are tracked by sequence number so that
 * stale replies from superseded requests are silently dropped.
 */

import type { Atlas } from '../atlas.svelte';
import type { FileRef } from '../../shared/protocol';
import { vscode } from '../vscode';

// ---- Types -------------------------------------------------------------------

export interface NeighborsResult {
  indices: number[];
  distances: number[];
}

export interface SortRowsResult {
  file: FileRef;
  total: number;
}

// ---- Pending callbacks -------------------------------------------------------

/** Map from seq → resolve callback for in-flight neighbors requests. */
const _neighborsPending = new Map<number, (r: NeighborsResult) => void>();

/** Map from seq → resolve callback for in-flight sortRows requests. */
const _sortRowsPending = new Map<number, (r: SortRowsResult) => void>();

// ---- Public API --------------------------------------------------------------

/**
 * Request the k nearest kept-row neighbors to ``row`` in the prepared feature
 * space.  Uses the same metric as the last ``project()`` call.
 *
 * Returns a Promise that resolves with indices and distances sorted ascending.
 * Resolves with empty arrays when ``atlas.phase`` is not ``'ready'``.
 */
export function requestNeighbors(atlas: Atlas, row: number, k: number): Promise<NeighborsResult> {
  if (atlas.phase !== 'ready') {
    return Promise.resolve({ indices: [], distances: [] });
  }
  return new Promise((resolve) => {
    const seq = ++atlas.neighborsSeq;
    _neighborsPending.set(seq, resolve);
    vscode.post({ type: 'neighbors', seq, row, k });
  });
}

/**
 * Request kept-row indices sorted by ``column``.
 *
 * ``indicesFile`` is either ``'all'`` (sort all kept rows) or the filename
 * (not full path) of a uint32 LE file in the job directory.
 *
 * Returns a Promise that resolves with ``{ file, total }`` where ``file`` is a
 * ``FileRef`` pointing to the sorted uint32 LE result in the job directory.
 * Resolves with ``{ file: null, total: 0 }`` when the atlas is not ready.
 */
export function requestSortRows(
  atlas: Atlas,
  indicesFile: string,
  column: number,
  descending = false,
): Promise<SortRowsResult> {
  if (atlas.phase !== 'ready') {
    // Return a sentinel – callers should guard on total === 0.
    return Promise.resolve({ file: { uri: '', dtype: 'u32', shape: [0] }, total: 0 });
  }
  return new Promise((resolve) => {
    const seq = ++atlas.sortRowsSeq;
    _sortRowsPending.set(seq, resolve);
    vscode.post({ type: 'sortRows', seq, indicesFile, column, descending });
  });
}

// ---- Incoming message handlers -----------------------------------------------

/**
 * Handle a ``neighborsResult`` message from the host.
 * Called from the atlas ``onMessage`` switch.
 */
export function onNeighborsResult(
  _atlas: Atlas,
  msg: { type: 'neighborsResult'; seq: number; indices: number[]; distances: number[] },
): void {
  const resolve = _neighborsPending.get(msg.seq);
  if (!resolve) return; // stale or unknown
  _neighborsPending.delete(msg.seq);
  resolve({ indices: msg.indices, distances: msg.distances });
}

/**
 * Handle a ``sortRowsResult`` message from the host.
 * Called from the atlas ``onMessage`` switch.
 */
export function onSortRowsResult(
  _atlas: Atlas,
  msg: { type: 'sortRowsResult'; seq: number; file: FileRef; total: number },
): void {
  const resolve = _sortRowsPending.get(msg.seq);
  if (!resolve) return; // stale or unknown
  _sortRowsPending.delete(msg.seq);
  resolve({ file: msg.file, total: msg.total });
}
