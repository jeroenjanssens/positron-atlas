// Guard: every ToWebview message type in src/shared/protocol.ts has a
// `case '<type>':` in the webview's main message dispatcher
// (src/webview/atlas/dispatch.ts handleMessage()), or is on the out-of-band
// allow-list below.
//
// The dispatcher was split out of atlas.svelte.ts into atlas/dispatch.ts
// (handleMessage function) so that atlas.svelte.ts holds only state and
// one-line delegations.
//
// The allow-list covers types that are handled by a *separate*
// window.addEventListener listener registered outside of handleMessage():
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

/**
 * Find the index one past the closing `}` of the function whose body starts at
 * `openIdx` (the position of the first `{`).  Skips line and block comments,
 * single- and double-quoted strings, and template literals (single-level only;
 * nested template expressions are skipped character-by-character).
 */
function matchingBrace(src: string, openIdx: number): number {
  let depth = 0;
  let i = openIdx;
  while (i < src.length) {
    const ch = src[i];
    // Line comment
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2);
      i = nl < 0 ? src.length : nl + 1;
      continue;
    }
    // Block comment
    if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 2;
      continue;
    }
    // String literals (single or double quote)
    if (ch === '"' || ch === "'") {
      i++;
      while (i < src.length && src[i] !== ch) {
        if (src[i] === '\\') i++;
        i++;
      }
      i++; // consume closing quote
      continue;
    }
    // Template literal (skip to closing backtick without parsing ${…})
    if (ch === '`') {
      i++;
      while (i < src.length && src[i] !== '`') {
        if (src[i] === '\\') i++;
        i++;
      }
      i++; // consume closing backtick
      continue;
    }
    if (ch === '{') depth++;
    if (ch === '}') {
      depth--;
      if (depth === 0) return i + 1;
    }
    i++;
  }
  return src.length;
}

/** Collect case labels from the handleMessage() switch in atlas/dispatch.ts. */
function handleCases(): Set<string> {
  const src = read('src/webview/atlas/dispatch.ts');
  // Find the handleMessage function; we scan only the function body (up to its
  // matching closing brace) so that case labels in any later function are not
  // counted as coverage.
  const fnStart = src.indexOf('export async function handleMessage(');
  expect(fnStart, 'handleMessage() not found in src/webview/atlas/dispatch.ts').toBeGreaterThanOrEqual(0);
  const fnEnd = matchingBrace(src, fnStart);
  const slice = src.slice(fnStart, fnEnd);
  return new Set([...slice.matchAll(/\bcase\s+'([A-Za-z]+)'/g)].map((m) => m[1]));
}

describe('ToWebview dispatch coverage (finding #5)', () => {
  const types = toWebviewTypes();
  const cases = handleCases();

  it('finds more than 10 ToWebview types in protocol.ts', () => {
    expect(types.length).toBeGreaterThan(10);
  });

  it('every ToWebview type has a case in handleMessage() or is on the out-of-band allow-list', () => {
    const uncovered = types.filter((t) => !cases.has(t) && !OUT_OF_BAND.has(t));
    expect(uncovered, 'uncovered ToWebview types — add a case or add to OUT_OF_BAND').toEqual([]);
  });

  it('out-of-band allow-list entries are not in handleMessage() (would be duplicate handling)', () => {
    // Warn if a font message ended up in handleMessage() too — that would be a bug.
    const duplicates = [...OUT_OF_BAND].filter((t) => cases.has(t));
    expect(duplicates, 'OUT_OF_BAND types that also appear in handleMessage()').toEqual([]);
  });
});
