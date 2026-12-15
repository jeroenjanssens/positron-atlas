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
 *
 * Error handling: if the host replies with ``ok: false`` or no reply arrives
 * within ``NEIGHBORS_TIMEOUT_MS``, the promise rejects.  ``clearPending()``
 * rejects all in-flight promises (called on panel init / reload).
 */

import type { Atlas } from '../atlas.svelte';
import type { FileRef } from '../../shared/protocol';
import { vscode } from '../vscode';
import { mapNeighbors } from './mapNeighbors';

// ---- Types -------------------------------------------------------------------

export interface NeighborsResult {
  indices: number[];
  distances: number[];
}

export interface SortRowsResult {
  file: FileRef;
  total: number;
}

/** Milliseconds before an unanswered request is rejected. */
export const NEIGHBORS_TIMEOUT_MS = 30_000;

// ---- Pending callbacks -------------------------------------------------------

interface PendingEntry<T> {
  resolve: (r: T) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Map from seq → pending entry for in-flight neighbors requests. */
const _neighborsPending = new Map<number, PendingEntry<NeighborsResult>>();

/** Map from seq → pending entry for in-flight sortRows requests. */
const _sortRowsPending = new Map<number, PendingEntry<SortRowsResult>>();

/** Reject and discard a neighbors entry. */
function _rejectNeighbors(seq: number, reason: string): void {
  const entry = _neighborsPending.get(seq);
  if (!entry) return;
  _neighborsPending.delete(seq);
  clearTimeout(entry.timer);
  entry.reject(new Error(reason));
}

/** Reject and discard a sortRows entry. */
function _rejectSortRows(seq: number, reason: string): void {
  const entry = _sortRowsPending.get(seq);
  if (!entry) return;
  _sortRowsPending.delete(seq);
  clearTimeout(entry.timer);
  entry.reject(new Error(reason));
}

// ---- Public API --------------------------------------------------------------

/**
 * Reject all in-flight neighbors and sortRows promises and clear the maps.
 * Call this on panel init or reload so stale promises never dangle.
 */
export function clearPendingNeighbors(): void {
  for (const seq of [..._neighborsPending.keys()]) {
    _rejectNeighbors(seq, 'Panel reloaded');
  }
  for (const seq of [..._sortRowsPending.keys()]) {
    _rejectSortRows(seq, 'Panel reloaded');
  }
}

/**
 * Request the k nearest kept-row neighbors to ``row`` in the prepared feature
 * space.  Uses the same metric as the last ``project()`` call.
 *
 * Returns a Promise that resolves with indices and distances sorted ascending.
 * Resolves with empty arrays when ``atlas.phase`` is not ``'ready'``.
 * Rejects if the host replies with an error or no reply arrives within
 * ``NEIGHBORS_TIMEOUT_MS``.
 */
export function requestNeighbors(atlas: Atlas, row: number, k: number): Promise<NeighborsResult> {
  if (atlas.phase !== 'ready') {
    return Promise.resolve({ indices: [], distances: [] });
  }
  if (atlas.view?.neighborSpace === 'map') {
    // Nearest on the map: an exact search here in the panel (no kernel round trip). Resolved
    // asynchronously, like the kernel path, so callers behave the same.
    return new Promise((resolve) => setTimeout(() => resolve(mapNeighbors(atlas, row, k)), 0));
  }
  return new Promise((resolve, reject) => {
    const seq = ++atlas.neighborsSeq;
    const timer = setTimeout(() => {
      _neighborsPending.delete(seq);
      reject(new Error(`neighbors request timed out (seq=${seq})`));
    }, NEIGHBORS_TIMEOUT_MS);
    _neighborsPending.set(seq, { resolve, reject, timer });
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
 * Rejects if the host replies with an error or no reply arrives within
 * ``NEIGHBORS_TIMEOUT_MS``.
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
  return new Promise((resolve, reject) => {
    const seq = ++atlas.sortRowsSeq;
    const timer = setTimeout(() => {
      _sortRowsPending.delete(seq);
      reject(new Error(`sortRows request timed out (seq=${seq})`));
    }, NEIGHBORS_TIMEOUT_MS);
    _sortRowsPending.set(seq, { resolve, reject, timer });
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
  msg:
    | { type: 'neighborsResult'; seq: number; ok: true; indices: number[]; distances: number[] }
    | { type: 'neighborsResult'; seq: number; ok: false; error: string },
): void {
  const entry = _neighborsPending.get(msg.seq);
  if (!entry) return; // stale or unknown
  _neighborsPending.delete(msg.seq);
  clearTimeout(entry.timer);
  if (msg.ok) {
    entry.resolve({ indices: msg.indices, distances: msg.distances });
  } else {
    entry.reject(new Error(msg.error));
  }
}

/**
 * Handle a ``sortRowsResult`` message from the host.
 * Called from the atlas ``onMessage`` switch.
 */
export function onSortRowsResult(
  _atlas: Atlas,
  msg:
    | { type: 'sortRowsResult'; seq: number; ok: true; file: FileRef; total: number }
    | { type: 'sortRowsResult'; seq: number; ok: false; error: string },
): void {
  const entry = _sortRowsPending.get(msg.seq);
  if (!entry) return; // stale or unknown
  _sortRowsPending.delete(msg.seq);
  clearTimeout(entry.timer);
  if (msg.ok) {
    entry.resolve({ file: msg.file, total: msg.total });
  } else {
    entry.reject(new Error(msg.error));
  }
}
