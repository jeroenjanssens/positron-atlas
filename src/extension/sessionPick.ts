/** Choosing the session an Atlas tab reads its variable from (see AtlasPanel.ensureSession). */

export interface SessionLike {
  metadata: { sessionId: string; notebookUri?: { toString(): string } };
}

/**
 * Order candidate sessions for a tab: its saved session first, then the session of the notebook it
 * came from, then the foreground session, then the rest (in their original order).
 */
export function rankSessions<S extends SessionLike>(
  sessions: S[],
  saved: { sessionId: string; notebookUri?: string },
  foregroundId: string | undefined,
): S[] {
  const rank = (s: S): number => {
    if (s.metadata.sessionId === saved.sessionId) return 0;
    if (saved.notebookUri && s.metadata.notebookUri?.toString() === saved.notebookUri) return 1;
    if (foregroundId && s.metadata.sessionId === foregroundId) return 2;
    return 3;
  };
  return sessions
    .map((s, i) => ({ s, i, r: rank(s) }))
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.s);
}

/** The first session (in rank order) that has the variable, or undefined. */
export async function pickSession<S extends SessionLike>(
  ranked: S[],
  hasVariable: (sessionId: string) => Promise<boolean>,
): Promise<S | undefined> {
  for (const s of ranked) {
    if (await hasVariable(s.metadata.sessionId)) return s;
  }
  return undefined;
}
