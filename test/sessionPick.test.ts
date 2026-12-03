/**
 * Choosing the session an Atlas tab reads from. After a Positron restart the saved session is
 * gone, and the DataFrame comes back only when its notebook (which has its own session, not the
 * console's) is rerun: the tab must pick the session that has the variable.
 */
import { describe, expect, it } from 'vitest';
import { pickSession, rankSessions } from '../src/extension/sessionPick';

const s = (sessionId: string, notebookUri?: string) => ({
  metadata: { sessionId, notebookUri: notebookUri ? { toString: () => notebookUri } : undefined },
});

describe('rankSessions', () => {
  const nb = 'file:///work/analysis.ipynb';
  const sessions = [s('console'), s('other-nb', 'file:///work/other.ipynb'), s('nb', nb), s('saved')];

  it('puts the saved session first, then its notebook, then the foreground session', () => {
    const ranked = rankSessions(sessions, { sessionId: 'saved', notebookUri: nb }, 'console');
    expect(ranked.map((x) => x.metadata.sessionId)).toEqual(['saved', 'nb', 'console', 'other-nb']);
  });

  it("prefers the notebook's new session when the saved one is gone", () => {
    const ranked = rankSessions(sessions.slice(0, 3), { sessionId: 'gone', notebookUri: nb }, 'console');
    expect(ranked[0].metadata.sessionId).toBe('nb');
  });

  it('keeps the original order among equals', () => {
    const ranked = rankSessions([s('a'), s('b'), s('c')], { sessionId: 'gone' }, undefined);
    expect(ranked.map((x) => x.metadata.sessionId)).toEqual(['a', 'b', 'c']);
  });
});

describe('pickSession', () => {
  it('takes the first ranked session that has the variable (the notebook, not the console)', async () => {
    const ranked = [s('console'), s('nb', 'file:///work/analysis.ipynb')];
    const has = new Set(['nb']);
    const picked = await pickSession(ranked, async (id) => has.has(id));
    expect(picked?.metadata.sessionId).toBe('nb');
  });

  it('returns undefined when no session has the variable (the tab then waits)', async () => {
    expect(await pickSession([s('console')], async () => false)).toBeUndefined();
  });
});
