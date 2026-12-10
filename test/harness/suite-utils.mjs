// Pure helper functions for run-suite.mjs.
// Kept in a separate module so vitest can test them without spawning processes.

/**
 * Parse a suite file into a list of scenarios.
 *
 * Rules:
 * - Lines starting with `#` are comments and are skipped.
 * - Blank lines are skipped.
 * - A line that is exactly `# serial` (after stripping leading/trailing
 *   whitespace) marks the start of the serial tail: all subsequent
 *   scenario lines run sequentially at the end, after the parallel pool.
 * - Duplicate paths are removed (first occurrence wins); duplicates are
 *   returned separately so the caller can warn about them.
 *
 * @param {string} text  Raw contents of a suite .txt file.
 * @returns {{ parallel: string[], serial: string[], duplicates: string[] }}
 */
export function parseSuiteFile(text) {
  const lines = text.split('\n');
  const seen = new Set();
  const duplicates = [];
  const parallel = [];
  const serial = [];
  let inSerial = false;

  for (const raw of lines) {
    const line = raw.trim();
    if (line === '') continue;
    if (line === '# serial') {
      inSerial = true;
      continue;
    }
    if (line.startsWith('#')) continue;

    if (seen.has(line)) {
      duplicates.push(line);
      continue;
    }
    seen.add(line);
    if (inSerial) {
      serial.push(line);
    } else {
      parallel.push(line);
    }
  }

  return { parallel, serial, duplicates };
}

/**
 * Build a human-readable summary from a list of completed scenario results.
 *
 * @param {Array<{scenario: string, durationMs: number, status: 'pass'|'fail'|'flaky'}>} results
 * @returns {{
 *   passed: number,
 *   failed: number,
 *   flaky: number,
 *   total: number,
 *   slowest: Array<{scenario: string, durationMs: number, status: string}>,
 *   lines: string[],
 * }}
 */
export function buildSummary(results) {
  const passed = results.filter((r) => r.status === 'pass').length;
  const failed = results.filter((r) => r.status === 'fail').length;
  const flaky = results.filter((r) => r.status === 'flaky').length;
  const total = results.length;

  const sorted = [...results].sort((a, b) => b.durationMs - a.durationMs);
  const slowest = sorted.slice(0, 10);

  const lines = [];
  lines.push('');
  lines.push('─── Results ───────────────────────────────────────────────────────────');
  for (const r of results) {
    const dur = `${(r.durationMs / 1000).toFixed(1)}s`.padStart(7);
    const icon = r.status === 'pass' ? 'pass' : r.status === 'flaky' ? 'FLKY' : 'FAIL';
    lines.push(`  ${icon}  ${dur}  ${r.scenario}`);
  }
  lines.push('');
  lines.push('─── Slowest 10 ─────────────────────────────────────────────────────────');
  for (const r of slowest) {
    const dur = `${(r.durationMs / 1000).toFixed(1)}s`.padStart(7);
    lines.push(`  ${dur}  ${r.scenario}`);
  }
  lines.push('');
  lines.push(
    `Total: ${total} scenarios — ${passed} passed, ${failed} failed, ${flaky} flaky`,
  );

  return { passed, failed, flaky, total, slowest, lines };
}
