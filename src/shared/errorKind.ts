/**
 * Pure mapping from an error (code + message) to an ErrorKind.
 *
 * Used by both the real host (atlasPanel.ts) and the harness host (host.js — mirrors this logic
 * inline because host.js is an IIFE injected into the browser and cannot import TS modules).
 */
import type { ErrorKind } from './protocol';

/**
 * Classify an error into an ErrorKind based on the error code and message text.
 *
 * @param code - optional error code (e.g. 'unknown_job' from the kernel helper)
 * @param message - error message string
 */
export function classifyErrorKind(code: string | undefined, message: string): ErrorKind {
  if (code === 'unknown_job') return 'dataReleased';
  if (/Unknown job/i.test(message)) return 'sessionRestarted';
  return 'other';
}
