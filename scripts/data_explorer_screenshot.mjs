#!/usr/bin/env node
/**
 * scripts/data_explorer_screenshot.mjs
 *
 * Captures docs/images/data-explorer.png: Positron's Data Explorer showing df
 * with the "Open in Atlas" toolbar button visible.
 *
 * Launches Positron hidden via test/e2e/launch.sh (noOpen scenario — Data Explorer
 * opens but Atlas does not, so the Data Explorer editor tab is active).
 *
 * Usage:
 *   node scripts/data_explorer_screenshot.mjs
 *   ATLAS_E2E_PYTHON=/path/to/python node scripts/data_explorer_screenshot.mjs
 */

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connect } from '../test/e2e/cdp.mjs';

const __filename = fileURLToPath(import.meta.url);
const root = resolve(dirname(__filename), '..');

const E2E_DIR = '/tmp/pa-e2e-data-explorer';
const CDP_PORT = 9449;
const OUT_DIR = '/tmp/pa-e2e-data-explorer';
const DEST = resolve(root, 'docs/images/data-explorer.png');
const PYTHON = process.env.ATLAS_E2E_PYTHON ?? resolve(root, '.venv-e2e/bin/python');
const SCENARIO = resolve(root, 'test/e2e/scenario-readme-data-explorer.json');
const LOG = `${E2E_DIR}/scenario.log`;
const TIMEOUT_MS = 120_000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(OUT_DIR, { recursive: true });
rmSync(LOG, { force: true });

// Kill any leftover Positron instance on this profile.
spawnSync('pkill', ['-9', '-f', E2E_DIR]);
await sleep(1000);

console.log('Launching Positron (hidden)…');
const env = {
  ...process.env,
  ATLAS_E2E_PYTHON: PYTHON,
  ATLAS_E2E_SCENARIO: SCENARIO,
  ATLAS_E2E_LOG: LOG,
  E2E_DIR,
  CDP_PORT: String(CDP_PORT),
};

const proc = spawn('test/e2e/launch.sh', [], { env, cwd: root, stdio: 'ignore', detached: true });
const kill = () => {
  try {
    process.kill(-proc.pid, 'SIGKILL');
  } catch {}
  spawnSync('pkill', ['-9', '-f', E2E_DIR]);
};
process.on('exit', kill);
process.on('SIGINT', () => {
  kill();
  process.exit(130);
});

let ok = false;
try {
  // Wait for the helper to log READY (Data Explorer is open, noOpen=true so Atlas is not).
  const t0 = Date.now();
  console.log('Waiting for Data Explorer to open…');
  while (true) {
    if (Date.now() - t0 > TIMEOUT_MS) throw new Error('Timeout waiting for READY');
    if (existsSync(LOG)) {
      const text = readFileSync(LOG, 'utf8');
      if (text.includes('ERROR')) throw new Error(`Scenario error:\n${text}`);
      if (text.includes('READY')) break;
    }
    await sleep(500);
  }
  console.log('READY — Data Explorer is open');

  // Brief pause for the UI to fully render (editor toolbar, Open in Atlas button).
  await sleep(2500);

  // Connect CDP and capture a full Positron window screenshot.
  let cdp;
  const t1 = Date.now();
  while (!cdp) {
    cdp = await connect(CDP_PORT).catch(() => undefined);
    if (!cdp && Date.now() - t1 > 15_000) throw new Error('CDP connect timeout');
    if (!cdp) await sleep(500);
  }
  console.log('CDP connected — taking screenshot');
  mkdirSync(resolve(root, 'docs/images'), { recursive: true });
  await cdp.screenshot(DEST);
  cdp.close();
  console.log(`Saved: ${DEST}`);
  const bytes = parseInt(spawnSync('wc', ['-c', DEST], { encoding: 'utf8' }).stdout.split(/\s/)[0], 10);
  console.log(`Size: ${Math.round(bytes / 1024)} KiB`);
  ok = true;
} catch (e) {
  console.error(`FAILED: ${e.message}`);
} finally {
  kill();
}
process.exit(ok ? 0 : 1);
