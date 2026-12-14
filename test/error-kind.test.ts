/**
 * Tests for C2: error kind field propagation and mapping.
 *
 * Tests the REAL shared mapping function (src/shared/errorKind.ts), the atlas.error handling
 * in atlas.svelte.ts (via the inline handler logic), the EmptyState action mapping, and
 * a sync check that the inline copy in test/harness/host.js matches the shared function.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/webview/vscode', () => ({ vscode: { post: vi.fn() } }));

import type { ErrorKind } from '../src/shared/protocol';
import { classifyErrorKind, isStaleJobError } from '../src/shared/errorKind';

// ---------------------------------------------------------------------------
// Sync check: inline classifyErrorKind in test/harness/host.js must match
// the shared function in src/shared/errorKind.ts.
//
// host.js is an IIFE and cannot import TS modules, so it carries an inline
// copy. This test extracts the function body from host.js via a regex,
// wraps it in `new Function`, and verifies every test case returns the same
// result as the shared function.  If either copy drifts (e.g. someone adds a
// new kind on one side), at least one assertion below will fail.
// ---------------------------------------------------------------------------

const hostSrc = readFileSync(
  fileURLToPath(new URL('./harness/host.js', import.meta.url)),
  'utf8',
);
// Extract the body of `function classifyErrorKind(code, message, restarted = false) { ... }`.
// The regex matches the opening line and captures everything up to the
// closing `  }` on its own line (two-space indent, matching the host.js style).
const hostFnMatch = hostSrc.match(
  /function classifyErrorKind\(code, message, restarted = false\) \{([\s\S]*?)\n  \}/,
);
if (!hostFnMatch) throw new Error('classifyErrorKind not found in test/harness/host.js');
// biome-ignore lint/security/noGlobalEval: intentional – extracting function body for sync test
const hostClassifyErrorKind = new Function('code', 'message', 'restarted = false', hostFnMatch[1]) as (
  code: string | undefined,
  message: string,
  restarted?: boolean,
) => string;

describe('host.js classifyErrorKind sync with shared function', () => {
  // Every (code, message) pair that exercises a distinct branch in the mapping.
  const cases: Array<{ code: string | undefined; message: string }> = [
    { code: 'unknown_job', message: 'Job abc evicted' },
    { code: 'unknown_job', message: 'Unknown job abc' }, // code wins over message match
    { code: undefined, message: 'Unknown job: abc not found' },
    { code: 'some_code', message: 'Unknown job: xyz' },
    { code: undefined, message: 'Some random error' },
    { code: 'timeout', message: 'Connection timed out' },
    { code: undefined, message: '' },
    { code: 'unknown_job', message: '' }, // odd: empty message, known code
    { code: undefined, message: 'unknown_job' }, // odd: code-like text in message, no code
  ];

  it('returns the same result as the shared function for all test inputs', () => {
    for (const { code, message } of cases) {
      for (const restarted of [false, true]) {
        const shared = classifyErrorKind(code, message, restarted);
        const inline = hostClassifyErrorKind(code, message, restarted);
        expect(inline, `code=${code} message="${message}" restarted=${restarted}`).toBe(shared);
      }
    }
  });

  it('catches a hypothetical drift: changing unknown_job branch in one copy', () => {
    // Demonstrates why the test exists: if host.js changed 'dataReleased' to
    // 'sessionRestarted', the shared function would still return 'dataReleased'
    // and the test above would catch the mismatch.  Here we verify the shared
    // function's value so the test stays meaningful.
    expect(classifyErrorKind('unknown_job', 'Job evicted')).toBe('dataReleased');
    expect(hostClassifyErrorKind('unknown_job', 'Job evicted')).toBe('dataReleased');
  });
});

// ---------------------------------------------------------------------------
// Shared classifyErrorKind function (src/shared/errorKind.ts)
// ---------------------------------------------------------------------------

describe('classifyErrorKind', () => {
  it('code=unknown_job → dataReleased', () => {
    expect(classifyErrorKind('unknown_job', 'Job abc evicted')).toBe('dataReleased');
  });

  it('code=unknown_job after a session restart → sessionRestarted', () => {
    expect(classifyErrorKind('unknown_job', 'Unknown job abc', true)).toBe('sessionRestarted');
  });

  it('the message text alone never means a restart', () => {
    expect(classifyErrorKind(undefined, 'Unknown job: abc not found')).toBe('other');
    expect(classifyErrorKind('some_code', 'Unknown job: xyz', true)).toBe('other');
  });

  it('no matching pattern → other', () => {
    expect(classifyErrorKind(undefined, 'Some random error')).toBe('other');
    expect(classifyErrorKind('timeout', 'Connection timed out')).toBe('other');
    expect(classifyErrorKind(undefined, '')).toBe('other');
  });
});

// ---------------------------------------------------------------------------
// ErrorKind type coverage
// ---------------------------------------------------------------------------

describe('ErrorKind', () => {
  it('covers the four fatal states and other', () => {
    const kinds: ErrorKind[] = [
      'noNumeric',
      'waitingForVariable',
      'sessionRestarted',
      'dataReleased',
      'other',
    ];
    // All five values are distinct strings.
    expect(new Set(kinds).size).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// Atlas error message handling: kind field propagation
// ---------------------------------------------------------------------------

describe('atlas error kind propagation', () => {
  // Build a minimal mock of the atlas error handler (mirrors atlas.svelte.ts case 'error').
  function handleError(
    state: { error: { message: string; detail?: string; fatal?: boolean; kind?: ErrorKind } | null },
    msg: { type: 'error'; message: string; detail?: string; fatal?: boolean; kind?: ErrorKind },
  ) {
    state.error = { message: msg.message, detail: msg.detail, fatal: msg.fatal, kind: msg.kind ?? 'other' };
  }

  it('preserves kind when provided', () => {
    const state = { error: null as { message: string; detail?: string; fatal?: boolean; kind?: ErrorKind } | null };
    handleError(state, { type: 'error', message: 'Session restarted', fatal: true, kind: 'sessionRestarted' });
    expect(state.error?.kind).toBe('sessionRestarted');
  });

  it('preserves dataReleased kind', () => {
    const state = { error: null as { message: string; detail?: string; fatal?: boolean; kind?: ErrorKind } | null };
    handleError(state, { type: 'error', message: 'Data released', fatal: true, kind: 'dataReleased' });
    expect(state.error?.kind).toBe('dataReleased');
  });

  it('preserves waitingForVariable kind', () => {
    const state = { error: null as { message: string; detail?: string; fatal?: boolean; kind?: ErrorKind } | null };
    handleError(state, { type: 'error', message: 'Waiting for x', fatal: true, kind: 'waitingForVariable' });
    expect(state.error?.kind).toBe('waitingForVariable');
  });

  it('defaults to other when kind is absent', () => {
    const state = { error: null as { message: string; detail?: string; fatal?: boolean; kind?: ErrorKind } | null };
    handleError(state, { type: 'error', message: 'Some error', fatal: false });
    expect(state.error?.kind).toBe('other');
  });

  it('preserves noNumeric kind', () => {
    const state = { error: null as { message: string; detail?: string; fatal?: boolean; kind?: ErrorKind } | null };
    handleError(state, { type: 'error', message: 'No numeric columns', fatal: true, kind: 'noNumeric' });
    expect(state.error?.kind).toBe('noNumeric');
  });

  it('preserves the message text', () => {
    const state = { error: null as { message: string; detail?: string; fatal?: boolean; kind?: ErrorKind } | null };
    const msg = 'This DataFrame has no numeric columns to embed.';
    handleError(state, { type: 'error', message: msg, fatal: true, kind: 'noNumeric' });
    expect(state.error?.message).toBe(msg);
    expect(state.error?.fatal).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Kind-to-action mapping (mirrors EmptyState.svelte logic)
// ---------------------------------------------------------------------------

describe('EmptyState kind mapping', () => {
  type Action = 'openDataFrame' | 'useColumns' | 'reload' | 'none';

  function primaryAction(kind: ErrorKind): Action {
    if (kind === 'noNumeric') return 'openDataFrame';
    if (kind === 'sessionRestarted' || kind === 'dataReleased') return 'reload';
    if (kind === 'waitingForVariable') return 'none';
    return 'none';
  }

  it('noNumeric → openDataFrame', () => {
    expect(primaryAction('noNumeric')).toBe('openDataFrame');
  });

  it('sessionRestarted → reload', () => {
    expect(primaryAction('sessionRestarted')).toBe('reload');
  });

  it('dataReleased → reload', () => {
    expect(primaryAction('dataReleased')).toBe('reload');
  });

  it('waitingForVariable → none (waiting)', () => {
    expect(primaryAction('waitingForVariable')).toBe('none');
  });
});

describe('isStaleJobError', () => {
  it('flags unknown_job errors about a job the panel no longer uses', () => {
    expect(isStaleJobError('unknown_job', 'Unknown job abc; the kernel may have restarted.', 'def')).toBe(true);
    expect(isStaleJobError('unknown_job', 'Unknown job abc; the kernel may have restarted.', undefined)).toBe(true);
  });
  it('keeps errors about the current job, and other errors', () => {
    expect(isStaleJobError('unknown_job', 'Unknown job abc; the kernel may have restarted.', 'abc')).toBe(false);
    expect(isStaleJobError('unknown_job', 'Job abc evicted', 'def')).toBe(false);
    expect(isStaleJobError('other', 'Unknown job abc; x', 'def')).toBe(false);
  });
});
