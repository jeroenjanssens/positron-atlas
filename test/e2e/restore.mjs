// Checks that an Atlas tab is restored (with its settings) after a window reload.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { connect } from './cdp.mjs';

const out = process.env.E2E_OUT ?? '/tmp/positron-atlas-e2e';
const log = `${out}/scenario.log`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const base = JSON.parse(readFileSync('test/e2e/scenario-small.json', 'utf8'));
// --wait: delete the variable before the reload and recreate it 10 s after: the restored tab must
// wait for it and open the map by itself.
const waitMode = process.argv.includes('--wait');
writeFileSync(
  `${out}-restore.json`,
  JSON.stringify({
    ...base,
    reloadAfterMs: 20000,
    ...(waitMode ? { deleteBeforeReload: true, setupAfterReloadDelayMs: 10000 } : {}),
  }),
);
spawnSync('pkill', ['-9', '-f', out]);
await sleep(1000);
rmSync(log, { force: true });
rmSync(`${log}.reloaded`, { force: true });
const proc = spawn('test/e2e/launch.sh', [], {
  env: { ...process.env, ATLAS_E2E_SCENARIO: `${out}-restore.json` },
  stdio: 'ignore',
  detached: true,
});
let ok = false;
let sawWaiting = false;
try {
  const t0 = Date.now();
  while (!(existsSync(log) && readFileSync(log, 'utf8').includes('after reload'))) {
    if (Date.now() - t0 > 180_000) throw new Error('no reload');
    await sleep(500);
  }
  // Before the reload the helper changes nothing; the webview persisted its state itself.
  let st;
  for (let i = 0; i < (process.argv.includes('--keep') ? 20 : 120) && !st; i++) {
    await sleep(1000);
    try {
      const cdp = await connect();
      await sleep(1500);
      const ctx = await cdp.atlasContext();
      if (ctx) {
        const s = JSON.parse(
          await cdp.evaluate(
            'JSON.stringify({ phase: __atlas.phase, variable: __atlas.variable, n: __atlas.prepared && __atlas.prepared.nKept, color: __atlas.colorColumn })',
            ctx,
          ),
        );
        // Restored before the data existed in the new session: the tab waits for the variable
        // and opens the map by itself once the setup has run (no Reload click).
        if (s.phase === 'error' && !sawWaiting) {
          const msg = await cdp.evaluate('__atlas.error && __atlas.error.message', ctx);
          if (/^Waiting for df/.test(String(msg))) {
            sawWaiting = true;
            console.log(`restored tab is waiting: ${msg}`);
          }
        }
        if (s.phase === 'ready') {
          st = s;
          await cdp.screenshot(`${out}/restored.png`);
        }
      }
      cdp.close();
    } catch {}
  }
  if (!st) throw new Error('restored Atlas tab never became ready');
  console.log('restored:', JSON.stringify(st));
  ok = st.variable === 'df' && st.n === 20000 && (!waitMode || sawWaiting);
  if (waitMode && !sawWaiting) console.error('the restored tab never showed "Waiting for df"');
} catch (e) {
  console.error(String(e));
} finally {
  if (!process.argv.includes('--keep')) {
    try {
      process.kill(-proc.pid, 'SIGKILL');
    } catch {}
    spawnSync('pkill', ['-9', '-f', out]);
  }
}
process.exit(ok ? 0 : 1);
