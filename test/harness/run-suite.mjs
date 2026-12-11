#!/usr/bin/env node
// Run a named harness suite in parallel.
//
//   node test/harness/run-suite.mjs <suite> [options]
//
// Options:
//   --jobs N         Concurrency (default: half the CPU count, capped at 6)
//   --filter STR     Only run scenarios whose path contains STR
//
// Suite names map to test/harness/suites/<name>.txt.
// Lines starting with "#" are comments; a line "# serial" sends all
// subsequent scenarios to a sequential tail run after the parallel pool.

import { spawn } from 'node:child_process';
import { cpus } from 'node:os';
import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { parseSuiteFile, buildSummary } from './suite-utils.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// ---------------------------------------------------------------------------
// CLI parsing
// ---------------------------------------------------------------------------
const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
// First positional argument: not a flag and not the value of a --flag.
const suiteName = argv.find((a, i) => !a.startsWith('--') && (i === 0 || !argv[i - 1].startsWith('--')));
if (!suiteName) {
  console.error('usage: node test/harness/run-suite.mjs <suite> [--jobs N] [--filter STR]');
  console.error('  suite: default | mnist | r | big (or any name in test/harness/suites/)');
  process.exit(2);
}

const filterStr = opt('filter', null);
const defaultJobs = Math.max(1, Math.min(Math.floor(cpus().length / 2), 6));
const jobs = Math.max(1, Number(opt('jobs', defaultJobs)));

// ---------------------------------------------------------------------------
// Load suite file
// ---------------------------------------------------------------------------
const suiteFile = join(ROOT, 'test', 'harness', 'suites', `${suiteName}.txt`);
let suiteText;
try {
  suiteText = readFileSync(suiteFile, 'utf8');
} catch {
  console.error(`Suite file not found: ${suiteFile}`);
  console.error('Available suites: default, mnist, r, big');
  process.exit(2);
}

const { parallel: parallelRaw, serial: serialRaw, duplicates } = parseSuiteFile(suiteText);

if (duplicates.length > 0) {
  console.warn(`WARNING: ${duplicates.length} duplicate(s) removed from suite "${suiteName}":`);
  for (const d of duplicates) console.warn(`  ${d}`);
}

// Apply --filter
const applyFilter = (list) =>
  filterStr ? list.filter((s) => s.includes(filterStr)) : list;
const parallel = applyFilter(parallelRaw);
const serial = applyFilter(serialRaw);
const total = parallel.length + serial.length;

if (total === 0) {
  console.error(
    filterStr
      ? `No scenarios match filter "${filterStr}" in suite "${suiteName}".`
      : `Suite "${suiteName}" is empty.`,
  );
  process.exit(2);
}

// ---------------------------------------------------------------------------
// Per-run temp root: each scenario gets its own subdirectory.
// This prevents collisions when scenarios run concurrently.
// ---------------------------------------------------------------------------
const runRoot = mkdtempSync(join(tmpdir(), `positron-atlas-harness-${suiteName}-`));
console.log(`\nHarness suite: ${suiteName}  (${total} scenarios, --jobs ${jobs})`);
console.log(`Run output:    ${runRoot}`);
if (filterStr) console.log(`Filter:        "${filterStr}"`);
console.log('');

const wallStart = Date.now();

// ---------------------------------------------------------------------------
// Run one scenario via shot.mjs.
// attempt is 'try1' (first pass) or 'retry' (sequential retry).
// Returns { scenario, durationMs, exitCode, logFile, outDir }.
// First-attempt files:  <stem>.try1.log  and  <stem>/
// Retry files:          <stem>.retry.log and  <stem>.retry/
// Both are kept on disk so flake forensics can compare them.
// ---------------------------------------------------------------------------
function runScenario(scenario, label, attempt = 'try1') {
  const stem = basename(scenario, '.json');
  const outDir = join(runRoot, attempt === 'try1' ? stem : `${stem}.${attempt}`);
  const logFile = join(runRoot, `${stem}.${attempt}.log`);
  mkdirSync(outDir, { recursive: true });

  return new Promise((resolve) => {
    const t0 = Date.now();
    const logStream = createWriteStream(logFile);
    const child = spawn(
      process.execPath,
      [
        join(ROOT, 'test', 'harness', 'shot.mjs'),
        join(ROOT, scenario),
        '--port', '0',
        '--out', outDir,
      ],
      { cwd: ROOT },
    );
    child.stdout.on('data', (d) => logStream.write(d));
    child.stderr.on('data', (d) => logStream.write(d));
    child.on('close', (code) => {
      logStream.end();
      resolve({
        scenario,
        label: label ?? scenario,
        durationMs: Date.now() - t0,
        exitCode: code ?? 1,
        logFile,
        outDir,
      });
    });
  });
}

// ---------------------------------------------------------------------------
// Worker pool — runs `parallel` scenarios with up to `jobs` concurrent.
// ---------------------------------------------------------------------------
async function runPool(scenarios) {
  const results = [];
  let idx = 0;
  let done = 0;

  async function worker() {
    while (idx < scenarios.length) {
      const i = idx++;
      const scenario = scenarios[i];
      const stem = basename(scenario, '.json');
      process.stdout.write(`  [start] ${stem}\n`);
      const result = await runScenario(scenario, undefined, 'try1');
      done++;
      const icon = result.exitCode === 0 ? 'pass ' : 'FAIL ';
      const dur = `${(result.durationMs / 1000).toFixed(1)}s`;
      process.stdout.write(`  [${icon}] ${dur.padStart(7)}  ${stem} (${done}/${scenarios.length})\n`);
      results.push(result);
    }
  }

  const workers = Array.from({ length: Math.min(jobs, scenarios.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

// ---------------------------------------------------------------------------
// Sequential run — for the serial tail and for retries.
// attempt: 'try1' for the serial tail, 'retry' for the retry pass.
// ---------------------------------------------------------------------------
async function runSequential(scenarios, label, attempt = 'try1') {
  const results = [];
  for (const scenario of scenarios) {
    const stem = basename(scenario, '.json');
    process.stdout.write(`  [start] ${stem}${label ? ` (${label})` : ''}\n`);
    const result = await runScenario(scenario, label ? `${scenario} [${label}]` : scenario, attempt);
    const icon = result.exitCode === 0 ? 'pass ' : 'FAIL ';
    const dur = `${(result.durationMs / 1000).toFixed(1)}s`;
    process.stdout.write(`  [${icon}] ${dur.padStart(7)}  ${stem}${label ? ` (${label})` : ''}\n`);
    results.push(result);
  }
  return results;
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

// 1. Run the parallel pool.
if (parallel.length > 0) {
  console.log(`Running ${parallel.length} scenario(s) in parallel (jobs=${jobs})...`);
}
const poolResults = await runPool(parallel);

// 2. Run the serial tail.
if (serial.length > 0) {
  console.log(`\nRunning ${serial.length} serial scenario(s)...`);
}
const serialResults = await runSequential(serial);

const allFirst = [...poolResults, ...serialResults];

// 3. Collect failures and retry each one once, sequentially.
const firstPassFailed = allFirst.filter((r) => r.exitCode !== 0);

let retryResults = [];
if (firstPassFailed.length > 0) {
  console.log(`\nRetrying ${firstPassFailed.length} failed scenario(s) once (sequential)...`);
  retryResults = await runSequential(
    firstPassFailed.map((r) => r.scenario),
    'retry',
    'retry',
  );
}

// 4. Build the final result list.
const retryMap = new Map(retryResults.map((r) => [r.scenario, r]));

const finalResults = allFirst.map((r) => {
  if (r.exitCode === 0) return { scenario: r.scenario, durationMs: r.durationMs, status: 'pass' };
  const retry = retryMap.get(r.scenario);
  if (retry && retry.exitCode === 0) {
    return { scenario: r.scenario, durationMs: r.durationMs + retry.durationMs, status: 'flaky' };
  }
  return { scenario: r.scenario, durationMs: r.durationMs, status: 'fail' };
});

// 5. Print summary.
const wallMs = Date.now() - wallStart;
const { lines, failed } = buildSummary(finalResults);
for (const line of lines) console.log(line);

// Print log paths for failing scenarios (both first attempt and retry, for forensics).
const failedResults = allFirst.filter((r) => r.exitCode !== 0 && retryMap.get(r.scenario)?.exitCode !== 0);
if (failedResults.length > 0) {
  console.log('\n─── Failing logs ───────────────────────────────────────────────────────');
  for (const r of failedResults) {
    console.log(`  try1:  ${r.logFile}`);
    const retryR = retryMap.get(r.scenario);
    if (retryR) console.log(`  retry: ${retryR.logFile}`);
  }
}

// Print flaky list explicitly.
const flakyList = finalResults.filter((r) => r.status === 'flaky');
if (flakyList.length > 0) {
  console.log('\n─── Flaky (passed on retry) ─────────────────────────────────────────────');
  for (const r of flakyList) {
    console.log(`  ${r.scenario}`);
  }
}

console.log(`\nWall time: ${(wallMs / 1000).toFixed(1)}s  (CPU count: ${cpus().length})\n`);

process.exit(failed > 0 ? 1 : 0);
