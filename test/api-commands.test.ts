/**
 * Tests for src/webview/atlas/api.ts — onApiCommand dispatch.
 *
 * Tests:
 *  - Each supported command name routes to the right action
 *  - Unknown command → error reply
 *  - Argument validation (setDims with invalid value, colorBy with unknown column)
 *  - Error paths: savePng without renderer, annotate without prepared data, saveHtml without prepared
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

// vscode must be mocked before importing api.ts (it is imported at module level).
vi.mock('../src/webview/vscode', () => ({ vscode: { post: vi.fn() } }));

// Mock the action implementations so tests are isolated from their internals.
vi.mock('../src/webview/atlas/colors', () => ({
  setColorColumn: vi.fn(),
}));
vi.mock('../src/webview/atlas/labels', () => ({
  setLabelColumn: vi.fn(),
}));
vi.mock('../src/webview/atlas/annotations', () => ({
  addAnnotation: vi.fn(),
}));

import { vscode } from '../src/webview/vscode';
import { onApiCommand, resolveColumn, isSettled } from '../src/webview/atlas/api';
import type { Atlas } from '../src/webview/atlas.svelte';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeAtlas(overrides: Record<string, unknown> = {}): Atlas {
  return {
    phase: 'ready',
    prepared: { nSampled: 100, nRows: 1000, needsProjection: false },
    projection: 'done',
    colorColumn: null,
    colorMeta: null,
    nKept: 10,
    anchorPos: null,
    allXY: null,
    anchorXY: null,
    describe: {
      columns: [
        { index: 0, name: 'x' },
        { index: 1, name: 'y' },
      ],
    },
    renderer: null,
    layers: [],
    exportHtml: vi.fn(),
    setDims: vi.fn(),
    titleOverlay: { title: '', subtitle: '', fontFamily: '', fontSize: 24, color: '', logoData: '', logoWidth: 0 },
    annotations: new Map(),
    tooltipOpts: null,
    renderVisibleCount: 0,
    apiLatencyMs: 0,
    selection: null,
    ...overrides,
  } as unknown as Atlas;
}

function getLastPost(): Record<string, unknown> | undefined {
  const mock = vi.mocked(vscode.post);
  const calls = mock.mock.calls;
  return calls[calls.length - 1]?.[0] as Record<string, unknown> | undefined;
}

beforeEach(() => {
  vi.mocked(vscode.post).mockClear();
});

// ---------------------------------------------------------------------------
// resolveColumn (already in pythonApi.test.ts, brief coverage here)
// ---------------------------------------------------------------------------

describe('resolveColumn', () => {
  it('resolves by name', () => {
    const atlas = makeAtlas();
    expect(resolveColumn(atlas, { columnName: 'x' })).toBe(0);
  });

  it('resolves by index', () => {
    const atlas = makeAtlas();
    expect(resolveColumn(atlas, { column: 1 })).toBe(1);
  });

  it('returns an error string for unknown name', () => {
    const atlas = makeAtlas();
    const result = resolveColumn(atlas, { columnName: 'nope' });
    expect(typeof result).toBe('string');
    expect(result as string).toMatch(/no column named/i);
  });
});

// ---------------------------------------------------------------------------
// isSettled
// ---------------------------------------------------------------------------

describe('isSettled', () => {
  it('returns true when phase=ready, no projection needed, no color column', () => {
    const atlas = makeAtlas();
    expect(isSettled(atlas)).toBe(true);
  });

  it('returns false when phase is not ready', () => {
    const atlas = makeAtlas({ phase: 'loading' });
    expect(isSettled(atlas)).toBe(false);
  });

  it('returns false when projection is in progress', () => {
    const atlas = makeAtlas({
      prepared: { nSampled: 100, nRows: 1000, needsProjection: true },
      projection: 'running',
    });
    expect(isSettled(atlas)).toBe(false);
  });

  it('returns false when colorColumn is set but colorMeta has not arrived', () => {
    const atlas = makeAtlas({ colorColumn: 0, colorMeta: null });
    expect(isSettled(atlas)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// onApiCommand — colorBy
// ---------------------------------------------------------------------------

describe('onApiCommand — colorBy', () => {
  it('valid column name → replies ok:true', async () => {
    const atlas = makeAtlas();
    await onApiCommand(atlas, 'cmd-1', 'colorBy', { columnName: 'x' });
    const reply = getLastPost();
    expect(reply).toMatchObject({ type: 'apiReply', commandId: 'cmd-1', ok: true });
  });

  it('unknown column name → replies ok:false with error message', async () => {
    const atlas = makeAtlas();
    await onApiCommand(atlas, 'cmd-2', 'colorBy', { columnName: 'missing' });
    const reply = getLastPost();
    expect(reply).toMatchObject({ type: 'apiReply', commandId: 'cmd-2', ok: false });
    expect(reply?.error).toMatch(/colorBy/);
  });
});

// ---------------------------------------------------------------------------
// onApiCommand — labelBy
// ---------------------------------------------------------------------------

describe('onApiCommand — labelBy', () => {
  it('valid column index → replies ok:true', async () => {
    const atlas = makeAtlas();
    await onApiCommand(atlas, 'cmd-3', 'labelBy', { column: 1 });
    const reply = getLastPost();
    expect(reply).toMatchObject({ type: 'apiReply', commandId: 'cmd-3', ok: true });
  });

  it('invalid column index → replies ok:false', async () => {
    const atlas = makeAtlas();
    await onApiCommand(atlas, 'cmd-4', 'labelBy', { column: 999 });
    const reply = getLastPost();
    expect(reply).toMatchObject({ type: 'apiReply', commandId: 'cmd-4', ok: false });
  });
});

// ---------------------------------------------------------------------------
// onApiCommand — setDims
// ---------------------------------------------------------------------------

describe('onApiCommand — setDims', () => {
  it('setDims 2 → calls atlas.setDims and replies ok', async () => {
    const atlas = makeAtlas();
    await onApiCommand(atlas, 'cmd-5', 'setDims', { dims: 2 });
    expect(atlas.setDims).toHaveBeenCalledWith(2);
    const reply = getLastPost();
    expect(reply).toMatchObject({ type: 'apiReply', commandId: 'cmd-5', ok: true });
  });

  it('setDims 3 → calls atlas.setDims(3) and replies ok', async () => {
    const atlas = makeAtlas();
    await onApiCommand(atlas, 'cmd-6', 'setDims', { dims: 3 });
    expect(atlas.setDims).toHaveBeenCalledWith(3);
    expect(getLastPost()?.ok).toBe(true);
  });

  it('setDims invalid value (5) → replies ok:false with error', async () => {
    const atlas = makeAtlas();
    await onApiCommand(atlas, 'cmd-7', 'setDims', { dims: 5 });
    const reply = getLastPost();
    expect(reply?.ok).toBe(false);
    expect(reply?.error).toMatch(/setDims.*dims/i);
  });

  it('setDims 0 → replies ok:false', async () => {
    const atlas = makeAtlas();
    await onApiCommand(atlas, 'cmd-8', 'setDims', { dims: 0 });
    expect(getLastPost()?.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// onApiCommand — annotate (error path)
// ---------------------------------------------------------------------------

describe('onApiCommand — annotate', () => {
  it('when atlas has no prepared data → replies with error', async () => {
    const atlas = makeAtlas({ prepared: null });
    await onApiCommand(atlas, 'cmd-9', 'annotate', { row: 0, text: 'hello' });
    const reply = getLastPost();
    expect(reply?.ok).toBe(false);
    expect(reply?.error).toMatch(/annotate/i);
  });

  it('when row is out of range → replies with error', async () => {
    // prepared exists but no anchorPos and no allXY/anchorXY → no row found
    const atlas = makeAtlas({
      prepared: { nSampled: 10, nRows: 100, needsProjection: false },
      anchorPos: null,
      allXY: null,
      anchorXY: null,
    });
    await onApiCommand(atlas, 'cmd-10', 'annotate', { row: 999, text: 'x' });
    const reply = getLastPost();
    expect(reply?.ok).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// onApiCommand — savePng (error path)
// ---------------------------------------------------------------------------

describe('onApiCommand — savePng', () => {
  it('when renderer is null → replies with error', async () => {
    const atlas = makeAtlas({ renderer: null });
    await onApiCommand(atlas, 'cmd-11', 'savePng', {});
    const reply = getLastPost();
    expect(reply?.ok).toBe(false);
    expect(reply?.error).toMatch(/savePng.*renderer/i);
  });
});

// ---------------------------------------------------------------------------
// onApiCommand — saveHtml (error path)
// ---------------------------------------------------------------------------

describe('onApiCommand — saveHtml', () => {
  it('when atlas has no prepared data → replies with error', async () => {
    const atlas = makeAtlas({ prepared: null });
    await onApiCommand(atlas, 'cmd-12', 'saveHtml', {});
    const reply = getLastPost();
    expect(reply?.ok).toBe(false);
    expect(reply?.error).toMatch(/saveHtml/i);
  });
});

// ---------------------------------------------------------------------------
// onApiCommand — close
// ---------------------------------------------------------------------------

describe('onApiCommand — close', () => {
  it('replies ok:true and posts a reload message', async () => {
    const atlas = makeAtlas();
    await onApiCommand(atlas, 'cmd-13', 'close', {});
    // Two posts: apiReply + reload
    const mock = vi.mocked(vscode.post);
    const calls = mock.mock.calls.map((c) => c[0] as Record<string, unknown>);
    const replyCall = calls.find((c) => c.commandId === 'cmd-13');
    expect(replyCall).toBeDefined();
    expect(replyCall?.ok).toBe(true);
    const reloadCall = calls.find((c) => c.type === 'reload');
    expect(reloadCall).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// onApiCommand — unknown command
// ---------------------------------------------------------------------------

describe('onApiCommand — unknown command', () => {
  it('unknown name → replies ok:false with descriptive error', async () => {
    const atlas = makeAtlas();
    await onApiCommand(atlas, 'cmd-14', 'launchMissiles', {});
    const reply = getLastPost();
    expect(reply?.ok).toBe(false);
    expect(reply?.error).toMatch(/Unknown API command.*launchMissiles/);
  });
});
