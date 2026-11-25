/**
 * KernelLanguage registry.
 *
 * R3 adds the R implementation by importing it here and appending it to LANGUAGES.
 * Everything else in the codebase calls `findLanguage` / `matchLanguage`; it does not
 * import individual language modules directly.
 */
import type { KernelLanguage } from './index';
import { python } from './python';
import { r } from './r';

/** All registered language implementations, in priority order (foreground session wins). */
const LANGUAGES: KernelLanguage[] = [python, r];

/** Find a language by its id string (e.g. 'python'). */
export function findLanguage(id: string): KernelLanguage | undefined {
  return LANGUAGES.find((l) => l.id === id);
}

/** Find the language matching a session's runtimeMetadata. */
export function matchLanguage(meta: { languageId: string }): KernelLanguage | undefined {
  return LANGUAGES.find((l) => l.matchesSession(meta));
}

export type { KernelLanguage };
export { python, r };
