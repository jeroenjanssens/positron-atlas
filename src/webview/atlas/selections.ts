/**
 * Named selections: save, rename, delete, re-apply, stale detection,
 * compare A vs B, write as tag.
 *
 * Encoding: each mask is stored as a base64 string of the raw byte-per-row
 * array (1 byte per kept row, 0 = not selected, 1 = selected — same format
 * as atlas.selection).  For 70,000 kept rows the byte array is 70,000 bytes
 * → ~93,336 base64 characters.  Network messages (compareSelection, selectionFrame)
 * use packBits() to convert to 1 bit per row before sending to the kernel.
 */

import type { Atlas } from '../atlas.svelte';
import type { PrepareOptions, PrepareResult } from '../../shared/protocol';
import { packBits, asByteMask, type ByteMask } from '../select/lasso';
import { vscode } from '../vscode';

// ---- Public types ----------------------------------------------------------

export interface SavedSelection {
  /** Unique identifier (monotonic, never reused). */
  id: number;
  /** User-visible name. */
  name: string;
  /** Number of selected rows at save time. */
  count: number;
  /** Base64-encoded byte-per-row mask (1 byte per kept row, 0 = not selected, 1 = selected). */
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

/** Encode a ByteMask as a compact base64 string. */
export function encodeMask(mask: ByteMask): string {
  let binary = '';
  for (let i = 0; i < mask.length; i++) {
    binary += String.fromCharCode(mask[i]);
  }
  return btoa(binary);
}

/** Decode a base64 mask string back to a ByteMask (byte-per-row format). */
export function decodeMask(encoded: string): ByteMask {
  const binary = atob(encoded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return asByteMask(bytes);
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
  atlas.setSelection(decodeMask(entry.encoded)); // decodeMask returns ByteMask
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
  const maskA = decodeMask(entryA.encoded); // byte-per-row (ByteMask)
  let baseline: import('../select/lasso').BitMask | undefined;
  let nameB = 'all rows';
  if (idB !== null) {
    const entryB = atlas.savedSelections.find((s) => s.id === idB);
    if (entryB && !isStale(entryB, atlas)) {
      baseline = packBits(decodeMask(entryB.encoded)); // kernel expects packed bits
      nameB = entryB.name;
    }
  }
  atlas.comparing = true;
  atlas.comparison = null;
  atlas.comparisonLabel = `${entryA.name} vs ${nameB}`;
  vscode.post({
    type: 'compareSelection',
    seq: ++atlas.compareSeq,
    mask: packBits(maskA), // kernel expects packed bits (BitMask)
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
  const mask = decodeMask(entry.encoded); // byte-per-row: mask[i] is 0 or 1
  const nKept = atlas.nKept;
  const codes = new Uint16Array(nKept).fill(65535);
  for (let i = 0; i < nKept; i++) {
    if (i < mask.length && mask[i]) {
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

/** Save a selection and persist; returns the new entry or null if no selection. */
export function saveSelectionAndPersist(atlas: Atlas, name: string): SavedSelection | null {
  const entry = saveSelection(atlas, name);
  if (entry) atlas.persist();
  return entry;
}

/** Rename a saved selection and persist; returns true if found. */
export function renameSelectionAndPersist(atlas: Atlas, id: number, name: string): boolean {
  const ok = renameSelection(atlas, id, name);
  if (ok) atlas.persist();
  return ok;
}

/** Delete a saved selection and persist. */
export function deleteSelectionAndPersist(atlas: Atlas, id: number): void {
  deleteSelection(atlas, id);
  atlas.persist();
}
