#!/usr/bin/env node
/**
 * scripts/hero_gif.mjs
 *
 * Records a continuous-motion hero GIF using CDP Page.startScreencast.
 * Records real browser frames during: UMAP animation → color → labels → lasso.
 *
 * Usage:
 *   node scripts/hero_gif.mjs [--out docs/images/hero.gif]
 *
 * Requirements: ffmpeg
 */
import { spawn, execSync } from 'node:child_process';
import { mkdirSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const gifOut = resolve(root, opt('out', 'docs/images/hero.gif'));
const framesDir = '/tmp/positron-atlas-hero-frames';

// Clean up and recreate frames dir.
if (existsSync(framesDir)) rmSync(framesDir, { recursive: true });
mkdirSync(framesDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const elapsed = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

// ---------------------------------------------------------------------------
// Start the Python test server.
// ---------------------------------------------------------------------------
const scenarioPath = resolve(root, 'test/harness/scenario-readme-hero.json');
const server = spawn(
  'uv',
  ['run', '--project', 'python', 'python', 'test/harness/server.py', scenarioPath, '--port', '0'],
  {
    stdio: ['ignore', 'pipe', 'pipe'],
    cwd: root,
  },
);
let serverLog = '';
server.stderr.on('data', (d) => (serverLog += d));
let port = 0;
await new Promise((ok, bad) => {
  server.stdout.on('data', (d) => {
    const m = /listening on http:\/\/127\.0\.0\.1:(\d+)\//.exec(String(d));
    if (m) {
      port = Number(m[1]);
      ok();
    }
  });
  server.on('exit', (code) => bad(new Error(`server exited (${code}):\n${serverLog}`)));
  setTimeout(() => bad(new Error('server did not start in 180s')), 180_000);
});
console.log(`[${elapsed()}] server ready on port ${port}`);

// ---------------------------------------------------------------------------
// Launch browser.
// ---------------------------------------------------------------------------
const executablePath =
  process.env.CHROMIUM_PATH ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const browser = await chromium.launch({
  executablePath,
  args: [
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--lang=en-US',
    '--accept-lang=en-US',
    '--force-locale-for-testing=en-US',
  ],
  // Force ICU/libc locale so number inputs use "." not "," regardless of host OS locale.
  env: { ...process.env, LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' },
});
const page = await browser.newPage({ viewport: { width: 960, height: 600 }, deviceScaleFactor: 1, locale: 'en-US' });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));

// Collected screencast frames: { path, timestamp (seconds) }.
const frames = [];
let frameCount = 0;
let ok = false;

// Force en-US for Blink's number-input renderer early, before Svelte mounts inputs.
await page.addInitScript(() => {
  const setLang = () => {
    if (document.documentElement) document.documentElement.lang = 'en-US';
  };
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setLang);
  } else {
    setLang();
  }
});
try {
  await page.goto(`http://127.0.0.1:${port}/?theme=dark`);

  const check = (code) =>
    page.evaluate(`(() => { const a = window.__atlas; const h = window.__harness; return !!(${code}); })()`);
  const evalIn = (code) =>
    page.evaluate(`(async () => { const a = window.__atlas; const h = window.__harness; ${code} })()`);
  const failIfError = async (where) => {
    const err = await page.evaluate('window.__atlas && window.__atlas.error && JSON.stringify(window.__atlas.error)');
    if (err) throw new Error(`${where}: webview error: ${err}`);
    if (pageErrors.length) throw new Error(`${where}: page error: ${pageErrors.join('\n')}`);
  };

  // Wait for data preparation (server runs setup code and kernel.prepare()).
  console.log(`[${elapsed()}] waiting for data preparation...`);
  const prepStart = Date.now();
  while (!(await check('a && a.prepared !== null'))) {
    await failIfError('prepare');
    if (Date.now() - prepStart > 300_000) throw new Error('timeout waiting for a.prepared');
    await sleep(300);
  }
  console.log(`[${elapsed()}] data prepared`);

  // Clear auto-color and dismiss the navigation hint before animation begins.
  await evalIn('a.showHint = false; a.setColorColumn(null)');

  // Wait until UMAP is in the optimizing stage so we capture the actual animation.
  console.log(`[${elapsed()}] waiting for UMAP optimizing stage...`);
  const umapWait = Date.now();
  while (!(await check("a.phase === 'embedding' && a.umapProgress && a.umapProgress.stage === 'optimizing'"))) {
    await failIfError('umap-start');
    if (Date.now() - umapWait > 300_000) throw new Error('timeout waiting for UMAP to start optimizing');
    await sleep(300);
  }
  console.log(`[${elapsed()}] UMAP optimizing — starting CDP screencast`);

  // ---------------------------------------------------------------------------
  // CDP Page.startScreencast — captures real browser frames as JPEG.
  // ---------------------------------------------------------------------------
  const cdp = await page.context().newCDPSession(page);

  cdp.on('Page.screencastFrame', async (evt) => {
    const path = `${framesDir}/frame-${String(frameCount).padStart(6, '0')}.jpg`;
    // writeFileSync is intentionally synchronous here (fast, keeps frame order).
    writeFileSync(path, Buffer.from(evt.data, 'base64'));
    frames.push({ path, timestamp: evt.metadata.timestamp });
    frameCount++;
    // Must ack each frame before the browser sends the next one.
    await cdp.send('Page.screencastFrameAck', { sessionId: evt.sessionId }).catch(() => {});
  });

  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 85,
    maxWidth: 1280,
    everyNthFrame: 1,
  });

  // ---------------------------------------------------------------------------
  // Phase 1: UMAP animation — capture the entire optimization run.
  // ---------------------------------------------------------------------------
  console.log(`[${elapsed()}] capturing UMAP animation...`);
  const umapCompleteWait = Date.now();
  while (!(await check("a.phase === 'ready' && (!a.prepared.needsProjection || a.projection === 'done')"))) {
    await failIfError('umap-complete');
    if (Date.now() - umapCompleteWait > 600_000) throw new Error('timeout waiting for UMAP to complete');
    await sleep(500);
  }
  console.log(`[${elapsed()}] UMAP complete — ${frames.length} frames so far`);

  // ---------------------------------------------------------------------------
  // Phase 2: Color by label — smooth color transition.
  // ---------------------------------------------------------------------------
  await evalIn("const col = a.describe.columns.find(c => c.name === 'label'); a.setColorColumn(col.index)");
  while (!(await check("a.colorMeta && a.colorMeta.kind === 'categorical' && a.colorMeta.categories.length === 10"))) {
    await sleep(200);
  }
  console.log(`[${elapsed()}] color applied — capturing 2.5s of color transition...`);
  await sleep(2500);

  // ---------------------------------------------------------------------------
  // Phase 3: Labels fade in.
  // ---------------------------------------------------------------------------
  await evalIn(`
    const col = a.describe.columns.find(c => c.name === 'label');
    document.querySelector('#tab-annotate').click();
    await new Promise(r => setTimeout(r, 300));
    const sel = document.querySelector('select[aria-label="Label by"]');
    if (sel) {
      sel.value = String(col.index);
      sel.dispatchEvent(new Event('change', { bubbles: true }));
    }
  `);
  while (!(await check('a.labelCount === 10'))) await sleep(200);
  // Re-fit the view now that labels are visible and legend width is known, so no
  // label is hidden behind the legend panel. Product note: fitView called at UMAP
  // completion runs before around-labels are computed, so it can't avoid this overlap
  // on its own — this re-fit corrects that.
  await evalIn('a.fitView()');
  console.log(`[${elapsed()}] labels active + fitView — capturing 2.5s of label fade-in...`);
  await sleep(2500);

  // Switch back to Map tab so the full plot area is visible for the lasso.
  await page.click('#tab-map');
  while (!(await check("a.ui.tab === 'map'"))) await sleep(100);
  await sleep(500);

  // ---------------------------------------------------------------------------
  // Phase 4: Lasso drag around Sneaker cluster (~40 intermediate points).
  // ---------------------------------------------------------------------------
  await evalIn("a.tool = 'lasso'");
  await sleep(100);

  // Compute screen coordinates for a circular lasso around the Sneaker centroid.
  // anchorPos[i] maps anchor index i → row index in colorValues, so we must use
  // cv[anchorPos[i]] (not cv[i]) to get the correct color for each anchor.
  const lassoPts = await page.evaluate(`(() => {
    const a = window.__atlas;
    const plotRect = document.querySelector('.plot').getBoundingClientRect();
    const cv = a.colorValues;
    const xy = a.anchorXY;
    const ap = a.anchorPos;
    const na = a.prepared.nAnchors;
    const cats = a.colorMeta.categories;
    const sneakerIdx = cats.indexOf('Sneaker');
    const pts = [];
    for (let i = 0; i < na; i++) {
      const rowIdx = ap ? ap[i] : i;
      if (cv && cv[rowIdx] === sneakerIdx) pts.push([xy[2*i], xy[2*i+1]]);
    }
    const src = pts.length > 0 ? pts : [[xy[0], xy[1]]];
    const wx = src.reduce((s, p) => s + p[0], 0) / src.length;
    const wy = src.reduce((s, p) => s + p[1], 0) / src.length;
    const sc = a.renderer.projectWorld(wx, wy);
    const radius = 90;
    // 42 points for a smooth circle: one full loop (40 steps) + 2 extra to close cleanly.
    return Array.from({ length: 42 }, (_, idx) => {
      const angle = (idx / 40) * 2 * Math.PI;
      return [
        plotRect.left + sc[0] + radius * Math.cos(angle),
        plotRect.top  + sc[1] + radius * Math.sin(angle),
      ];
    });
  })()`);

  console.log(`[${elapsed()}] drawing lasso (42 screen points)...`);
  await page.mouse.move(lassoPts[0][0], lassoPts[0][1]);
  await page.mouse.down();
  for (const [x, y] of lassoPts.slice(1)) {
    await page.mouse.move(x, y);
    await sleep(30); // ~33fps of mouse movement → visible lasso drawing in the GIF
  }
  await page.mouse.up();

  // Wait for the selection to be computed and highlighted.
  console.log(`[${elapsed()}] waiting for selection...`);
  const selStart = Date.now();
  while (!(await check('a.selectedCount > 0'))) {
    if (Date.now() - selStart > 30_000) {
      console.warn('[warn] selection timeout, continuing');
      break;
    }
    await sleep(200);
  }
  const selCount = await page.evaluate('window.__atlas ? window.__atlas.selectedCount : 0');
  console.log(`[${elapsed()}] selection: ${selCount} rows — capturing highlight (2.5s)...`);
  await sleep(2500);

  // ---------------------------------------------------------------------------
  // Stop screencast.
  // ---------------------------------------------------------------------------
  await cdp.send('Page.stopScreencast');
  // Brief pause to let any in-flight frames flush.
  await sleep(200);
  console.log(`[${elapsed()}] screencast stopped — ${frames.length} total frames captured`);

  if (frames.length < 30) throw new Error(`Only ${frames.length} frames captured — not enough for a good GIF.`);
  ok = true;
} catch (e) {
  console.error(`\n[error] ${String(e)}`);
  await page.screenshot({ path: `${framesDir}/failure.png` }).catch(() => {});
  if (serverLog) console.error(`server stderr:\n${serverLog.slice(-2000)}`);
} finally {
  await browser.close();
  server.kill();
}

if (!ok) process.exit(1);

// ---------------------------------------------------------------------------
// Write concat file for ffmpeg (accurate per-frame durations from CDP timestamps).
// ---------------------------------------------------------------------------
console.log(`\n[${elapsed()}] writing ffmpeg concat file (${frames.length} frames)...`);
const concatLines = [];
for (let i = 0; i < frames.length; i++) {
  concatLines.push(`file '${frames[i].path}'`);
  const dur =
    i < frames.length - 1 ? Math.max(0.001, frames[i + 1].timestamp - frames[i].timestamp).toFixed(5) : '0.08333'; // ~12fps fallback for the last frame
  concatLines.push(`duration ${dur}`);
}
// ffmpeg concat demuxer: last file must appear twice to avoid truncation.
concatLines.push(`file '${frames[frames.length - 1].path}'`);
const concatPath = `${framesDir}/concat.txt`;
writeFileSync(concatPath, concatLines.join('\n'));

// ---------------------------------------------------------------------------
// Two-pass palettegen / paletteuse GIF assembly.
// Filtergraph as specified: fps=12 + lanczos scale + diff-mode palette.
// ---------------------------------------------------------------------------
mkdirSync(resolve(gifOut, '..'), { recursive: true });
const palettePath = `${framesDir}/palette.png`;

// Speed factor: CDP captures frames whenever the browser repaints (~1-3fps for UMAP,
// idle for static pauses). Playing back in real-time would be 60s+; 6x speed gives
// a crisp ~11s GIF that shows the full progression without being sluggish.
// Width is set to 840px (down from 960) to stay under the 4 MiB limit while still
// looking sharp on retina displays where the README image is viewed at ~420px.
const speedFactor = 6;
const gifWidth = 840;

console.log(`\n[${elapsed()}] pass 1: building palette (${speedFactor}x speed, ${gifWidth}px wide)...`);
execSync(
  `ffmpeg -y -f concat -safe 0 -i "${concatPath}" ` +
    `-vf "setpts=PTS/${speedFactor},fps=12,scale=${gifWidth}:-1:flags=lanczos,palettegen=max_colors=256:stats_mode=diff" ` +
    `-frames:v 1 -update 1 "${palettePath}"`,
  { stdio: 'inherit', cwd: root },
);

console.log(`\n[${elapsed()}] pass 2: encoding GIF...`);
execSync(
  `ffmpeg -y -f concat -safe 0 -i "${concatPath}" -i "${palettePath}" ` +
    `-lavfi "setpts=PTS/${speedFactor},fps=12,scale=${gifWidth}:-1:flags=lanczos [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" ` +
    `"${gifOut}"`,
  { stdio: 'inherit', cwd: root },
);

// ---------------------------------------------------------------------------
// Verification: count distinct frames with mpdecimate.
// ---------------------------------------------------------------------------
console.log(`\n[${elapsed()}] verifying distinct frames with mpdecimate...`);
try {
  const verifyOut = execSync(`ffmpeg -i "${gifOut}" -vf mpdecimate -fps_mode vfr -f null - 2>&1 | tail -8`, {
    encoding: 'utf8',
    cwd: root,
  });
  console.log(verifyOut.trim());
} catch (e) {
  // ffmpeg -f null always exits non-zero, so catch stdout from the error.
  if (e.stdout) console.log(e.stdout.trim());
  if (e.stderr) console.log(e.stderr.slice(-1000).trim());
}

// Size check.
const sizeBytes = parseInt(execSync(`wc -c < "${gifOut}"`, { encoding: 'utf8' }).trim(), 10);
const sizeMiB = (sizeBytes / 1024 / 1024).toFixed(2);
const limit = 4 * 1024 * 1024;
const sizeOk = sizeBytes <= limit;
console.log(`\nGIF: ${sizeMiB} MiB (${sizeBytes} bytes) — ${sizeOk ? '✓ under 4 MiB' : '✗ OVER 4 MiB limit'}`);
console.log(`Frames captured: ${frames.length}`);
console.log(`Output: ${gifOut}`);

if (!sizeOk) {
  console.error('GIF is over 4 MiB. Consider reducing quality or frame count.');
  process.exit(1);
}
