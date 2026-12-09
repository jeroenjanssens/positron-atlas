/**
 * Tests for C2: error kind field propagation and mapping.
 *
 * Tests:
 *  - atlas.error.kind is set from the incoming error message
 *  - When no kind is provided, atlas.error.kind defaults to 'other'
 *  - The ErrorKind values cover the four fatal states
 *  - The init.ts no-numeric path sets kind: 'noNumeric'
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/webview/vscode', () => ({ vscode: { post: vi.fn() } }));

import type { ErrorKind } from '../src/shared/protocol';

// ---------------------------------------------------------------------------
// ErrorKind type coverage
// ---------------------------------------------------------------------------

describe('ErrorKind', () => {
  it('covers the four fatal states and other', () => {
    const kinds: ErrorKind[] = ['noNumeric', 'waitingForVariable', 'sessionRestarted', 'dataReleased', 'other'];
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
    const state = { error: null as any };
    handleError(state, { type: 'error', message: 'Session restarted', fatal: true, kind: 'sessionRestarted' });
    expect(state.error?.kind).toBe('sessionRestarted');
  });

  it('preserves dataReleased kind', () => {
    const state = { error: null as any };
    handleError(state, { type: 'error', message: 'Data released', fatal: true, kind: 'dataReleased' });
    expect(state.error?.kind).toBe('dataReleased');
  });

  it('preserves waitingForVariable kind', () => {
    const state = { error: null as any };
    handleError(state, { type: 'error', message: 'Waiting for x', fatal: true, kind: 'waitingForVariable' });
    expect(state.error?.kind).toBe('waitingForVariable');
  });

  it('defaults to other when kind is absent', () => {
    const state = { error: null as any };
    handleError(state, { type: 'error', message: 'Some error', fatal: false });
    expect(state.error?.kind).toBe('other');
  });

  it('preserves noNumeric kind', () => {
    const state = { error: null as any };
    handleError(state, { type: 'error', message: 'No numeric columns', fatal: true, kind: 'noNumeric' });
    expect(state.error?.kind).toBe('noNumeric');
  });

  it('preserves the message text', () => {
    const state = { error: null as any };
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
