/**
 * Pure mapping from an error (code + message) to an ErrorKind.
 *
 * Used by both the real host (atlasPanel.ts) and the harness host (host.js — mirrors this logic
 * inline because host.js is an IIFE injected into the browser and cannot import TS modules).
 */
import type { ErrorKind } from './protocol';

/**
 * Classify an error into an ErrorKind.
 *
 * The kernel reports a lost job as `code: 'unknown_job'` whether it was evicted (idle timeout)
 * or the session restarted; the kernel can't tell the two apart, the host can.
 *
 * @param code - optional error code (e.g. 'unknown_job' from the kernel helper)
 * @param _message - error message string (unused; kept so callers pass what they have)
 * @param restarted - the host saw the session restart since the job was created
 */
export function classifyErrorKind(code: string | undefined, _message: string, restarted = false): ErrorKind {
  if (code === 'unknown_job') return restarted ? 'sessionRestarted' : 'dataReleased';
  return 'other';
}

/**
 * Whether an error is about a job the panel no longer uses: a request started before a reload
 * that finished after the old job was cleaned up. Both kernels name the job in the message
 * ("Unknown job <id>; …"). Such errors are stale and must not fail the reopened map.
 */
export function isStaleJobError(code: string | undefined, message: string, currentJobId: string | undefined): boolean {
  if (code !== 'unknown_job') return false;
  const m = message.match(/Unknown job (\S+?);/);
  return !!m && m[1] !== currentJobId;
}
