// Guard: every ToWebview message type in src/shared/protocol.ts has a
// `case '<type>':` in the webview's main message handler (atlas.svelte.ts
// handle()), or is on the out-of-band allow-list below.
//
// The allow-list covers types that are handled by a *separate*
// window.addEventListener listener registered outside of handle():
//   - fontReady / fontError / fontCatalog  → src/webview/fonts.ts _handleMessage()
//
// To add a type to the allow-list, add it here with a comment explaining
// which listener handles it and why it must be out-of-band.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

/** Types handled out-of-band by a separate addEventListener, not in handle(). */
const OUT_OF_BAND: ReadonlySet<string> = new Set([
  // Handled by src/webview/fonts.ts _handleMessage() — a separate window
  // listener registered via initFonts().  Font messages must bypass the
  // serialised inbox queue so ensureFont() can resolve inside a promise chain
  // that handle() is already running.
  'fontReady',
  'fontError',
  'fontCatalog',
]);

function toWebviewTypes(): string[] {
  const src = read('src/shared/protocol.ts');
  const start = src.indexOf('export type ToWebview =');
  expect(start, 'ToWebview type not found in protocol.ts').toBeGreaterThanOrEqual(0);
  // Block ends before the ApiReplyMsg interface
  const end = src.indexOf('\nexport interface ApiReplyMsg', start);
  const block = end >= 0 ? src.slice(start, end) : src.slice(start);
  return [...new Set([...block.matchAll(/type:\s*'([A-Za-z]+)'/g)].map((m) => m[1]))].sort();
}

/** Collect case labels from the handle() switch in atlas.svelte.ts. */
function handleCases(): Set<string> {
  const src = read('src/webview/atlas.svelte.ts');
  // Find the handle function; it ends at the first '}' on its own line after
  // enough cases.  We scan from the function start and collect case labels.
  const fnStart = src.indexOf('private async handle(msg: ToWebview)');
  expect(fnStart, 'handle(msg: ToWebview) not found in atlas.svelte.ts').toBeGreaterThanOrEqual(0);
  // Collect case labels within the next 10 000 characters (the full switch)
  const slice = src.slice(fnStart, fnStart + 15_000);
  return new Set([...slice.matchAll(/\bcase\s+'([A-Za-z]+)'/g)].map((m) => m[1]));
}

describe('ToWebview dispatch coverage (finding #5)', () => {
  const types = toWebviewTypes();
  const cases = handleCases();

  it('finds more than 10 ToWebview types in protocol.ts', () => {
    expect(types.length).toBeGreaterThan(10);
  });

  it('every ToWebview type has a case in handle() or is on the out-of-band allow-list', () => {
    const uncovered = types.filter((t) => !cases.has(t) && !OUT_OF_BAND.has(t));
    expect(uncovered, 'uncovered ToWebview types — add a case or add to OUT_OF_BAND').toEqual([]);
  });

  it('out-of-band allow-list entries are not in handle() (would be duplicate handling)', () => {
    // Warn if a font message ended up in handle() too — that would be a bug.
    const duplicates = [...OUT_OF_BAND].filter((t) => cases.has(t));
    expect(duplicates, 'OUT_OF_BAND types that also appear in handle()').toEqual([]);
  });
});
