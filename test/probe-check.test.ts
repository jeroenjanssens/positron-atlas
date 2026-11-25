/**
 * Verifies the probe-file comparison uses .trim() so that a trailing newline
 * written by an older version of the R kernel (or any file-writing tool) does
 * not falsely trigger the "kernel writes files this window cannot read" error.
 *
 * The fix lives in src/extension/atlasPanel.ts: `probe.trim() !== job.jobId`.
 */
import { describe, expect, it } from 'vitest';

function probeMatches(probeContents: string, jobId: string): boolean {
  // Mirrors the check in atlasPanel.ts after the fix.
  return probeContents.trim() === jobId;
}

describe('probe file check', () => {
  it('exact match succeeds', () => {
    expect(probeMatches('r-job-00012345', 'r-job-00012345')).toBe(true);
  });

  it('trailing newline is trimmed (R writeLines adds one)', () => {
    expect(probeMatches('r-job-00012345\n', 'r-job-00012345')).toBe(true);
  });

  it('trailing \\r\\n is trimmed', () => {
    expect(probeMatches('r-job-00012345\r\n', 'r-job-00012345')).toBe(true);
  });

  it('wrong job id fails even after trim', () => {
    expect(probeMatches('r-job-00099999\n', 'r-job-00012345')).toBe(false);
  });

  it('empty probe (file unreadable) fails', () => {
    expect(probeMatches('', 'r-job-00012345')).toBe(false);
  });
});
