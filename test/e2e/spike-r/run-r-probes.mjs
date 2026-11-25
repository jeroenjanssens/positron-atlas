#!/usr/bin/env node
// Run the R spike probes in Positron and collect results.
// Usage: node test/e2e/spike-r/run-r-probes.mjs [--keep]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';

const args = process.argv.slice(2);
const keep = args.includes('--keep');
const out = '/tmp/r-spike';
const log = `${out}/log.txt`;
const timeoutMs = Number(process.env.E2E_TIMEOUT ?? 300_000);  // 5 min for R startup
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Kill any stale process using the e2e profile
const e2eDir = '/tmp/positron-atlas-e2e';
spawnSync('pkill', ['-9', '-f', e2eDir]);
await sleep(1000);

// Set up output dir
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const env = {
  ...process.env,
  R_SPIKE_OUT: out,
  R_SPIKE_LOG: log,
  R_SPIKE_PROBE: '1',
  E2E_DIR: e2eDir,
  CDP_PORT: '9333',
};

const proc = spawn('bash', ['test/e2e/spike-r/launch-r.sh'], {
  env,
  stdio: 'ignore',
  detached: true,
});
const kill = () => {
  try { process.kill(-proc.pid, 'SIGKILL'); } catch {}
  spawnSync('pkill', ['-9', '-f', e2eDir]);
};

const t0 = Date.now();
let ok = false;

try {
  console.log('waiting for R session and probes (up to 5 min)...');
  while (true) {
    if (existsSync(log)) {
      const text = readFileSync(log, 'utf8');
      if (text.includes('READY')) { ok = true; break; }
      if (text.includes('ERROR')) {
        console.error('ERROR in log:');
        console.error(text);
        break;
      }
      // Print progress lines
      const lines = text.split('\n').filter(Boolean);
      const last = lines.at(-1) || '';
      if (!last.includes('finding ark') || (Date.now() - t0) % 10000 < 500) {
        process.stdout.write(`\r[${((Date.now()-t0)/1000).toFixed(0)}s] ${last.slice(0,80)}`);
      }
    }
    if (Date.now() - t0 > timeoutMs) {
      console.error('\ntimeout waiting for probes');
      if (existsSync(log)) console.error(readFileSync(log, 'utf8'));
      break;
    }
    await sleep(1000);
  }
  console.log('');

  if (ok) {
    // Print results
    if (existsSync(`${out}/probe-results.json`)) {
      const results = JSON.parse(readFileSync(`${out}/probe-results.json`, 'utf8'));
      console.log('\n=== PROBE RESULTS ===\n');
      for (const [key, val] of Object.entries(results)) {
        const r = val.result;
        const o = val.output;
        const e = val.error;
        const rStr = r !== undefined ? JSON.stringify(r).slice(0, 100) : '(no result)';
        const oStr = o ? ` output=${JSON.stringify(o).slice(0,60)}` : '';
        const eStr = e ? ` ERROR=${e.slice(0,80)}` : '';
        console.log(`  ${key}: result=${rStr}${oStr}${eStr}`);
      }
    }
    if (existsSync(`${out}/runtime.json`)) {
      console.log('\n=== RUNTIME ===');
      console.log(readFileSync(`${out}/runtime.json`, 'utf8'));
    }
    if (existsSync(`${out}/session.json`)) {
      console.log('\n=== SESSION ===');
      console.log(readFileSync(`${out}/session.json`, 'utf8'));
    }
    console.log('\n=== FULL LOG ===');
    if (existsSync(log)) console.log(readFileSync(log, 'utf8'));
  }
} catch (e) {
  console.error(String(e));
} finally {
  if (!keep) kill();
}
process.exit(ok ? 0 : 1);
