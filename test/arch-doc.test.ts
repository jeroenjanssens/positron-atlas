// Guard: every ToHost and ToWebview message type name from
// src/shared/protocol.ts appears as a string somewhere in
// docs/architecture.html, or is on one of the allow-lists below.
//
// Purpose: prevent new messages from being added to the protocol without a
// corresponding entry in the architecture documentation.
//
// Allow-lists
// -----------
// ARCH_UNDOC_TW / ARCH_UNDOC_TH:
//   Types that are currently absent from architecture.html.  Each entry has a
//   TODO comment; remove it once the architecture page is updated.
//   (Don't edit architecture.html in this branch — the docs agent owns it.)
//
// INTERNAL_TW / INTERNAL_TH:
//   Types that are intentionally omitted from the architecture page because
//   they are low-level plumbing not relevant to the main data-flow diagram.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

// ---------------------------------------------------------------------------
// Allow-list: genuinely internal types (font plumbing, pure-UI, no kernel side)
// ---------------------------------------------------------------------------

/** ToWebview types handled out-of-band or with no architecture-level significance. */
const INTERNAL_TW: ReadonlySet<string> = new Set([
  // Font plumbing — handled by a separate window listener (fonts.ts), not the
  // main handle() switch; not relevant to the data-flow diagram.
  'fontReady',
  'fontError',
  'fontCatalog',
  // Single-image bytes reply; hover detail, not a data-flow milestone.
  'imageUri',
  // Permission dialog response for host-initiated image downloads.
  'imagePermission',
  // VS Code navigation settings update; no kernel involvement.
  'settingsChanged',
]);

/** ToHost types that are pure UI notifications with no kernel side. */
const INTERNAL_TH: ReadonlySet<string> = new Set([
  // Font plumbing (counterpart to fontCatalog/fontReady in INTERNAL_TW).
  'fontRequest',
  'fontCatalog',
  // VS Code fullscreen API; no kernel side.
  'fullscreen',
  // globalState write; no data flow.
  'hintSeen',
  // Navigation preset notification; no kernel call.
  'navPresetChanged',
  // Pure UI state changes; no kernel call.
  'animatingChanged',
  'annotateToolChanged',
  // VS Code command palette invocation.
  'openCommand',
  // Clipboard write; no data flow.
  'copyText',
  // Debug logging only.
  'log',
]);

// ---------------------------------------------------------------------------
// Allow-list: types that ARE architecturally relevant but not yet in the page.
// TODO: the docs agent should add these to architecture.html in wave 4 / Stream P.
// ---------------------------------------------------------------------------

const ARCH_UNDOC_TW: ReadonlySet<string> = new Set([
  // TODO: document Python API command pass-through
  'apiCommand',
  // TODO: document add_coordinates confirmation
  'coordsAdded',
  // TODO: document DataMapPlot export saved notification
  'datamapplotSaved',
  // TODO: document HTML export assembly step
  'exportHtmlAssembly',
  // TODO: document describe_groups response
  'groupNames',
  // TODO: document overlay histogram-values response
  'histValuesOverlay',
  // TODO: document HTML export saved notification
  'htmlExportSaved',
  // TODO: document label-column codes response (labelCodes ToWebview)
  'labelCodes',
  // TODO: document write_labels confirmation
  'labelsWritten',
  // TODO: document overlay column-info response
  'overlayDescribe',
  // TODO: document overlay ready notification
  'overlayPrepared',
  // TODO: document overlay removed notification
  'overlayRemoved',
  // TODO: document overlay hover-row response
  'overlayRows',
  // TODO: document projection-complete notification
  'projected',
  // TODO: document search-no-results response
  'searchEmpty',
  // TODO: document overlay search-no-results response
  'searchOverlayEmpty',
  // TODO: document overlay search results response
  'searchOverlayResults',
  // TODO: document main search results response
  'searchResults',
  // TODO: document symbol-by codes response
  'symbolCodes',
  // TODO: document animate time-values response
  'timeValues',
  // TODO: document video export saved notification
  'videoSaved',
]);

const ARCH_UNDOC_TH: ReadonlySet<string> = new Set([
  // TODO: document polars-umap anchor request
  'anchorUmap',
  // TODO: document job cancel request
  'cancel',
  // TODO: document overlay describe request
  'describeOverlay',
  // TODO: document HTML export request
  'exportHtml',
  // TODO: document HTML export ready notification
  'exportHtmlReady',
  // TODO: document overlay histogram-values request
  'histValuesOverlay',
  // TODO: document label-column codes request (labelCodes ToHost)
  'labelCodes',
  // TODO: document overlay row-access request
  'overlayRows',
  // TODO: document overlay prepare request
  'prepareOverlay',
  // TODO: document overlay project request
  'projectOverlay',
  // TODO: document map reload request
  'reload',
  // TODO: document overlay removal request
  'removeOverlay',
  // TODO: document video save request
  'saveVideo',
  // TODO: document overlay search request
  'searchOverlay',
  // TODO: document symbol-by codes request
  'symbolCodes',
  // TODO: document animate time-values request
  'timeValues',
]);

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function extractTypes(src: string, blockStart: string, blockEnd: string): string[] {
  const start = src.indexOf(blockStart);
  if (start < 0) return [];
  const end = src.indexOf(blockEnd, start);
  const block = end >= 0 ? src.slice(start, end) : src.slice(start);
  return [...new Set([...block.matchAll(/type:\s*'([A-Za-z]+)'/g)].map((m) => m[1]))].sort();
}

function toWebviewTypes(): string[] {
  const src = read('src/shared/protocol.ts');
  return extractTypes(src, 'export type ToWebview =', '\nexport interface ApiReplyMsg');
}

function toHostTypes(): string[] {
  const src = read('src/shared/protocol.ts');
  // ToHost is the last union type; block ends at the first blank line after the semicolon.
  const start = src.indexOf('\nexport type ToHost =');
  const rest = src.slice(start);
  const end = rest.search(/;\s*\n\s*\n/);
  const block = end >= 0 ? rest.slice(0, end) : rest;
  return [...new Set([...block.matchAll(/type:\s*'([A-Za-z]+)'/g)].map((m) => m[1]))].sort();
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Architecture-doc message coverage (finding #5 arch guard)', () => {
  const arch = read('docs/architecture.html');
  const twTypes = toWebviewTypes();
  const thTypes = toHostTypes();

  it('finds ToWebview types in protocol.ts', () => {
    expect(twTypes.length).toBeGreaterThan(20);
  });

  it('finds ToHost types in protocol.ts', () => {
    expect(thTypes.length).toBeGreaterThan(20);
  });

  it('every ToWebview type appears in architecture.html or is on an allow-list', () => {
    const unaccounted = twTypes.filter(
      (t) => !arch.includes(t) && !INTERNAL_TW.has(t) && !ARCH_UNDOC_TW.has(t),
    );
    expect(
      unaccounted,
      'ToWebview types not in architecture.html and not allow-listed — add to arch or allow-list',
    ).toEqual([]);
  });

  it('every ToHost type appears in architecture.html or is on an allow-list', () => {
    const unaccounted = thTypes.filter(
      (t) => !arch.includes(t) && !INTERNAL_TH.has(t) && !ARCH_UNDOC_TH.has(t),
    );
    expect(
      unaccounted,
      'ToHost types not in architecture.html and not allow-listed — add to arch or allow-list',
    ).toEqual([]);
  });
});
