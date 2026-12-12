/**
 * positronAtlas.webviewFocused is one global context key shared by all Atlas panels. A late
 * blur from panel A must not clear it while panel B (focused after A) has focus.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const setContextCalls: Array<[string, unknown]> = [];
vi.mock('vscode', () => ({
  commands: {
    executeCommand: async (cmd: string, key: string, value: unknown) => {
      if (cmd === 'setContext') setContextCalls.push([key, value]);
    },
  },
  window: {},
  workspace: { getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) },
  Uri: { joinPath: () => ({}), file: () => ({}) },
}));

const { handleWebviewBlurred, handleWebviewFocused } = await import('../src/extension/panel/misc');
import type { PanelCtx } from '../src/extension/panel/ctx';

let focused: object | undefined;
function panel(): PanelCtx {
  const self = {
    atlasCtx: { log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } },
    setFocused: () => {
      focused = self;
    },
    clearFocusedIfSelf: () => {
      if (focused !== self) return false;
      focused = undefined;
      return true;
    },
  };
  return self as unknown as PanelCtx;
}
const focusMsg = { type: 'webviewFocused' } as const;
const blurMsg = { type: 'webviewBlurred' } as const;

describe('webviewFocused context key', () => {
  beforeEach(() => {
    setContextCalls.length = 0;
    focused = undefined;
  });

  it("ignores a late blur from a panel that isn't the focused one", async () => {
    const a = panel();
    const b = panel();
    await handleWebviewFocused(focusMsg, a);
    await handleWebviewFocused(focusMsg, b); // B takes focus before A's blur arrives
    await handleWebviewBlurred(blurMsg, a);
    expect(setContextCalls.filter(([k]) => k === 'positronAtlas.webviewFocused').at(-1)?.[1]).toBe(true);
  });

  it('clears the key when the focused panel blurs', async () => {
    const a = panel();
    await handleWebviewFocused(focusMsg, a);
    await handleWebviewBlurred(blurMsg, a);
    expect(setContextCalls.at(-1)).toEqual(['positronAtlas.webviewFocused', false]);
  });
});
