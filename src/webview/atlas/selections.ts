/**
 * Named selections: save, rename, delete, re-apply, stale detection,
 * compare A vs B, write as tag.
 *
 * Encoding: each mask is stored as a base64 string of the packed-bits
 * byte array (1 bit per kept row, least-significant bit first — same layout
 * as the existing compareSelection mask).  For 70,000 kept rows the byte
 * array is 8,750 bytes → ~11,668 base64 characters.
 */

import type { Atlas } from '../atlas.svelte';
import type { PrepareOptions, PrepareResult } from '../../shared/protocol';
import { vscode } from '../vscode';

// ---- Public types ----------------------------------------------------------

export interface SavedSelection {
  /** Unique identifier (monotonic, never reused). */
  id: number;
  /** User-visible name. */
  name: string;
  /** Number of selected rows at save time. */
  count: number;
  /** Base64-encoded packed-bits mask (least-significant-first byte order). */
  encoded: string;
  /** Stable signature of the prepared data this selection belongs to. */
  signature: string;
}

// ---- Signature -------------------------------------------------------------

/**
 * Compute a stable string that identifies a preparation.
 * Two calls with the same variable and identical options + result fields
 * return the same string; any change invalidates saved selections.
 */
export function prepareSignature(
  variable: string,
  prepare: PrepareOptions,
  prepared: PrepareResult,
): string {
  const feats = [...prepare.features].sort((a, b) => a - b).join(',');
  const std =
    typeof prepare.standardize === 'boolean'
      ? String(prepare.standardize)
      : prepare.standardize;
  return [
    variable,
    prepared.nKept,
    feats,
    prepare.samplePct,
    std,
    prepare.pca,
    prepare.pcaDims,
    prepare.seed,
  ].join('|');
}

// ---- Encoding --------------------------------------------------------------

/** Encode a selection mask as a compact base64 string. */
export function encodeMask(mask: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < mask.length; i++) {
    binary += String.fromCharCode(mask[i]);
  }
  return btoa(binary);
}

/** Decode a base64 mask string back to a Uint8Array. */
export function decodeMask(encoded: string): Uint8Array {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

// ---- Stale detection -------------------------------------------------------

/** True when the saved selection belongs to a different preparation than the current one. */
export function isStale(saved: SavedSelection, atlas: Atlas): boolean {
  if (!atlas.prepared || !atlas.variable) return true;
  return saved.signature !== prepareSignature(atlas.variable, atlas.prepare, atlas.prepared);
}

// ---- ID counter ------------------------------------------------------------

let _nextId = 1;

/** Seed the monotonic id counter from persisted data (call during restore). */
export function seedIdCounter(entries: SavedSelection[]): void {
  for (const e of entries) {
    if (e.id >= _nextId) _nextId = e.id + 1;
  }
}

// ---- CRUD ------------------------------------------------------------------

/** Save the current selection under a name. Returns the new entry, or null if preconditions fail. */
export function saveSelection(atlas: Atlas, name: string): SavedSelection | null {
  if (!atlas.selection || !atlas.prepared || !atlas.variable) return null;
  const trimmed = name.trim();
  if (!trimmed) return null;
  const sig = prepareSignature(atlas.variable, atlas.prepare, atlas.prepared);
  const entry: SavedSelection = {
    id: _nextId++,
    name: trimmed,
    count: atlas.selectedCount,
    encoded: encodeMask(atlas.selection),
    signature: sig,
  };
  atlas.savedSelections = [...atlas.savedSelections, entry];
  return entry;
}

/** Rename a saved selection by id. Returns true if found. */
export function renameSelection(atlas: Atlas, id: number, name: string): boolean {
  const trimmed = name.trim();
  if (!trimmed) return false;
  const idx = atlas.savedSelections.findIndex((s) => s.id === id);
  if (idx < 0) return false;
  const updated = [...atlas.savedSelections];
  updated[idx] = { ...updated[idx], name: trimmed };
  atlas.savedSelections = updated;
  return true;
}

/** Delete a saved selection by id. */
export function deleteSelection(atlas: Atlas, id: number): void {
  atlas.savedSelections = atlas.savedSelections.filter((s) => s.id !== id);
}

/**
 * Restore a saved selection as the current selection.
 * Returns false if the entry does not exist or is stale.
 */
export function applySelection(atlas: Atlas, id: number): boolean {
  const entry = atlas.savedSelections.find((s) => s.id === id);
  if (!entry || isStale(entry, atlas)) return false;
  atlas.setSelection(decodeMask(entry.encoded));
  return true;
}

// ---- Compare A vs B --------------------------------------------------------

/**
 * Compare saved selection A against saved selection B (or all rows when idB is null).
 * Posts a compareSelection message; the host runs the kernel and posts back a comparison result.
 */
export function compareAvsB(atlas: Atlas, idA: number, idB: number | null): void {
  const entryA = atlas.savedSelections.find((s) => s.id === idA);
  if (!entryA || isStale(entryA, atlas)) return;
  const maskA = decodeMask(entryA.encoded);
  let baseline: Uint8Array | undefined;
  if (idB !== null) {
    const entryB = atlas.savedSelections.find((s) => s.id === idB);
    if (entryB && !isStale(entryB, atlas)) {
      baseline = decodeMask(entryB.encoded);
    }
  }
  atlas.comparing = true;
  atlas.comparison = null;
  vscode.post({
    type: 'compareSelection',
    seq: ++atlas.compareSeq,
    mask: maskA,
    ...(baseline !== undefined ? { baseline } : {}),
  });
}

// ---- Write as tag ----------------------------------------------------------

/**
 * Write a saved selection to a string column through the existing writeLabels message.
 * Does nothing when the entry does not exist or is stale.
 */
export function tagSavedSelection(
  atlas: Atlas,
  id: number,
  tag: string,
  column: string,
): void {
  const entry = atlas.savedSelections.find((s) => s.id === id);
  if (!entry || isStale(entry, atlas)) return;
  const t = tag.trim();
  if (!t || !column.trim()) return;
  const mask = decodeMask(entry.encoded);
  const nKept = atlas.nKept;
  const codes = new Uint16Array(nKept).fill(65535);
  for (let i = 0; i < nKept; i++) {
    const byteIdx = i >> 3;
    const bitIdx = i & 7;
    if (byteIdx < mask.length && (mask[byteIdx] >> bitIdx) & 1) {
      codes[i] = 0;
    }
  }
  vscode.post({
    type: 'writeLabels',
    codes: new Uint8Array(codes.buffer),
    names: [t],
    column: column.trim(),
    keepOthers: true,
    description: `Tag ${entry.count.toLocaleString('en-US')} rows as "${t}" (saved selection "${entry.name}")`,
  });
}
