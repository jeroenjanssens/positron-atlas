import { describe, expect, it } from 'vitest';
import { CommandStack, MAX_HISTORY } from '../src/webview/atlas/history';

describe('CommandStack', () => {
  it('MAX_HISTORY is 100', () => {
    expect(MAX_HISTORY).toBe(100);
  });

  it('caps the past stack at MAX_HISTORY entries, dropping the oldest', () => {
    const stack = new CommandStack();
    const undoLog: number[] = [];
    const redoLog: number[] = [];

    // Record MAX_HISTORY + 10 distinct entries (no coalescing: different coalesceKeys).
    for (let i = 0; i < MAX_HISTORY + 10; i++) {
      const captured = i;
      stack.record({
        label: `op ${captured}`,
        undo: () => undoLog.push(captured),
        redo: () => redoLog.push(captured),
        coalesceKey: `key-${captured}`,
      });
    }

    expect(stack.canUndo).toBe(true);
    expect(stack.canRedo).toBe(false);

    // Undo all available entries.
    let count = 0;
    while (stack.canUndo) {
      stack.undo();
      count++;
    }

    // The stack must have held exactly MAX_HISTORY entries (oldest 10 were dropped).
    expect(count).toBe(MAX_HISTORY);

    // The surviving entries are the LATEST MAX_HISTORY (ops 10 … MAX_HISTORY+9).
    // undoLog is filled in LIFO order: last recorded is undone first.
    expect(undoLog[0]).toBe(MAX_HISTORY + 9);
    expect(undoLog[MAX_HISTORY - 1]).toBe(10);
  });

  it('coalesces consecutive entries with the same key within COALESCE_MS', () => {
    const stack = new CommandStack();
    let undoValue = -1;
    const baseNow = 0;

    stack.record(
      { label: 'drag start', undo: () => { undoValue = 0; }, redo: () => {}, coalesceKey: 'drag' },
      baseNow,
    );
    stack.record(
      { label: 'drag end', undo: () => { undoValue = 1; }, redo: () => {}, coalesceKey: 'drag' },
      baseNow + 500, // within 1000 ms
    );

    // Only one entry in past.
    expect(stack.undoLabel).toBe('drag end');
    stack.undo();
    // Undo closure from the FIRST record is preserved.
    expect(undoValue).toBe(0);
    expect(stack.canUndo).toBe(false);
  });
});
