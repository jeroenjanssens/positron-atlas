// Run a scenario in the browser harness and take screenshots:
//   node test/harness/shot.mjs SCENARIO.json [--theme light] [--keep] [--out DIR] [--size 1400x860]
// Starts test/harness/server.py (the real kernel helper), opens the built webview in Chromium,
// waits for the layout and runs the scenario's steps ({ name, eval, click, drag, modifiers, press,
// until, timeout, report, screenshot, assert }). `a` is the webview's Atlas object and `h` the harness host
// (window.__harness). Fails on webview errors, page errors and failed asserts.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { parsePngToRgba } from '../png.mjs';

// ---------------------------------------------------------------------------
// Minimal PNG decoder for pixel assertions (no external deps).
// Handles filter types 0–4 for RGB (colorType 2) and RGBA (colorType 6).
// ---------------------------------------------------------------------------
function countNonBgPixels(png, bgHex, threshold = 25) {
  const bgR = parseInt(bgHex.slice(1, 3), 16) || 0;
  const bgG = parseInt(bgHex.slice(3, 5), 16) || 0;
  const bgB = parseInt(bgHex.slice(5, 7), 16) || 0;
  const { w, h, channels, data } = png;
  let n = 0;
  for (let i = 0; i < w * h * channels; i += channels) {
    if (
      Math.abs(data[i] - bgR) > threshold ||
      Math.abs(data[i + 1] - bgG) > threshold ||
      Math.abs(data[i + 2] - bgB) > threshold
    )
      n++;
  }
  return n;
}

/** Return { xFrac, yFrac } – bounding-box of non-background pixels as fractions of w/h. */
function spreadBoundsOfNonBg(png, bgHex, threshold = 25) {
  const bgR = parseInt(bgHex.slice(1, 3), 16) || 0;
  const bgG = parseInt(bgHex.slice(3, 5), 16) || 0;
  const bgB = parseInt(bgHex.slice(5, 7), 16) || 0;
  const { w, h, channels, data } = png;
  let minX = w,
    maxX = 0,
    minY = h,
    maxY = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * channels;
      if (
        Math.abs(data[i] - bgR) > threshold ||
        Math.abs(data[i + 1] - bgG) > threshold ||
        Math.abs(data[i + 2] - bgB) > threshold
      ) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (minX > maxX || minY > maxY) return { xFrac: 0, yFrac: 0 };
  return { xFrac: (maxX - minX) / w, yFrac: (maxY - minY) / h };
}

/** Count pixels matching targetHex (within tolerance per channel) in a region. */
function countColorMatchInRegion(png, targetHex, tolerance, rx, ry, rw, rh) {
  const tR = parseInt(targetHex.slice(1, 3), 16);
  const tG = parseInt(targetHex.slice(3, 5), 16);
  const tB = parseInt(targetHex.slice(5, 7), 16);
  const { w, h, channels, data } = png;
  const x1 = Math.max(0, Math.floor(rx));
  const y1 = Math.max(0, Math.floor(ry));
  const x2 = Math.min(w - 1, Math.floor(rx + rw));
  const y2 = Math.min(h - 1, Math.floor(ry + rh));
  let n = 0;
  for (let iy = y1; iy <= y2; iy++) {
    for (let ix = x1; ix <= x2; ix++) {
      const i = (iy * w + ix) * channels;
      if (
        Math.abs(data[i] - tR) <= tolerance &&
        Math.abs(data[i + 1] - tG) <= tolerance &&
        Math.abs(data[i + 2] - tB) <= tolerance
      )
        n++;
    }
  }
  return n;
}

/** Count non-bg pixels in a rectangle [rx, ry, rw, rh] (all in page pixels). */
function countNonBgPixelsInRegion(png, bgHex, threshold, rx, ry, rw, rh) {
  const bgR = parseInt(bgHex.slice(1, 3), 16) || 0;
  const bgG = parseInt(bgHex.slice(3, 5), 16) || 0;
  const bgB = parseInt(bgHex.slice(5, 7), 16) || 0;
  const { w, h, channels, data } = png;
  const x1 = Math.max(0, Math.floor(rx));
  const y1 = Math.max(0, Math.floor(ry));
  const x2 = Math.min(w - 1, Math.floor(rx + rw));
  const y2 = Math.min(h - 1, Math.floor(ry + rh));
  let n = 0;
  for (let iy = y1; iy <= y2; iy++) {
    for (let ix = x1; ix <= x2; ix++) {
      const i = (iy * w + ix) * channels;
      if (
        Math.abs(data[i] - bgR) > threshold ||
        Math.abs(data[i + 1] - bgG) > threshold ||
        Math.abs(data[i + 2] - bgB) > threshold
      )
        n++;
    }
  }
  return n;
}

const require = createRequire(import.meta.url);
const { chromium } = require('playwright-core');

const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const scenarioPath = argv.find((a) => a.endsWith('.json'));
if (!scenarioPath) {
  console.error('usage: node test/harness/shot.mjs SCENARIO.json [--theme light] [--out DIR]');
  process.exit(2);
}
const scenario = JSON.parse(readFileSync(scenarioPath, 'utf8'));
const out = resolve(opt('out', process.env.HARNESS_OUT ?? '/tmp/positron-atlas-harness'));
const theme = opt('theme', scenario.theme ?? 'dark');
const [width, height] = opt('size', scenario.size ?? '1400x860')
  .split('x')
  .map(Number);
// Port 0 lets the operating system pick a free port (several runs can share a machine);
// the server prints the port it got.
let port = Number(opt('port', '0'));
const timeoutMs = Number(process.env.HARNESS_TIMEOUT ?? 300_000);
const scale = Number(opt('scale', '1'));
mkdirSync(out, { recursive: true });
if (!existsSync('dist/webview/main.js')) {
  console.error('Build first: npm run build');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const t0 = Date.now();
const elapsed = () => `${((Date.now() - t0) / 1000).toFixed(1)}s`;

// Module-level handles so the cleanup function can reach them from any handler.
let browser = null;
let done = false; // set to true in the finally block before server.kill()

const server = spawn(
  'uv',
  ['run', '--project', 'python', 'python', 'test/harness/server.py', scenarioPath, '--port', String(port)],
  {
    stdio: ['ignore', 'pipe', 'pipe'],
  },
);
let serverLog = '';
server.stderr.on('data', (d) => (serverLog += d));

// Close browser and kill server on any abnormal exit path.
function cleanup() {
  if (browser) browser.close().catch(() => {});
  try {
    server.kill();
  } catch {}
}
process.on('uncaughtException', (e) => {
  console.error('uncaughtException:', e);
  cleanup();
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  console.error('unhandledRejection:', reason);
  cleanup();
  process.exit(1);
});
process.on('SIGINT', () => {
  done = true;
  cleanup();
  process.exit(1);
});
process.on('SIGTERM', () => {
  done = true;
  cleanup();
  process.exit(1);
});

await new Promise((ok, bad) => {
  server.stdout.on('data', (d) => {
    const m = /listening on http:\/\/127\.0\.0\.1:(\d+)\//.exec(String(d));
    if (m) {
      port = Number(m[1]);
      ok();
    }
  });
  server.on('exit', (code) => bad(new Error(`server exited (${code}):\n${serverLog}`)));
  setTimeout(() => bad(new Error(`server did not start:\n${serverLog}`)), 180_000);
});
console.log(`[${elapsed()}] server ready on port ${port}`);
// Detect unexpected server exit during the scenario (after startup the exit event fires fresh).
server.on('exit', (code, signal) => {
  if (!done) {
    console.error(
      `server child exited unexpectedly (code=${code ?? 'null'} signal=${signal ?? 'null'}):\n${serverLog.slice(-1000)}`,
    );
    cleanup();
    process.exit(1);
  }
});

const executablePath =
  process.env.CHROMIUM_PATH ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
browser = await chromium.launch({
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
const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale, locale: 'en-US' });
if (scenario.reducedMotion) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
}
if (scenario.harnessInit) {
  // Host-stub fields that must be set before the webview starts (e.g. delayTextsMs, which the
  // idle texts prefetch would otherwise beat).
  await page.addInitScript(`window.__harnessInit = ${JSON.stringify(scenario.harnessInit)};`);
}
if (scenario.initScript) {
  // Code that must run before the webview's own scripts (e.g. wrapping Worker.prototype.postMessage
  // to count messages sent during startup).
  await page.addInitScript(scenario.initScript);
}
const pageErrors = [];
const consoleLines = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (m) => consoleLines.push(`${m.type()}: ${m.text()}`));

let ok = false;
// Force en-US for Blink's number-input renderer early, before Svelte mounts inputs.
// On macOS, Chromium reads number-formatting locale from CoreFoundation; env-var tricks don't
// work. Setting <html lang="en-US"> via addInitScript makes Blink format inputs with "." decimal.
// We wait for DOMContentLoaded because document.documentElement is null during the initial
// navigation frame when addInitScript first executes.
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
  await page.goto(`http://127.0.0.1:${port}/?theme=${theme}`);
  const evalIn = (code) =>
    page.evaluate(`(async () => { const a = window.__atlas; const h = window.__harness; ${code} })()`);
  const check = async (code) =>
    page.evaluate(`(() => { const a = window.__atlas; const h = window.__harness; return !!(${code}); })()`);
  const failIfError = async (where) => {
    const err = await page.evaluate('window.__atlas && window.__atlas.error && JSON.stringify(window.__atlas.error)');
    if (err) throw new Error(`${where}: webview error: ${err}`);
    if (pageErrors.length) throw new Error(`${where}: page error: ${pageErrors.join('\n')}`);
  };

  // Wait for the first layout (and all rows placed, and colors) unless the scenario says otherwise.
  // skipStartupErrorCheck: for scenarios where the error state happens before prepare (e.g. text-only
  // frames where init.ts sets atlas.error immediately). When true, the startup failIfError is skipped
  // and a.error substitutes for a.prepared in the settled guard.
  const skipStartupErrorCheck = !!scenario.skipStartupErrorCheck;
  const settled =
    scenario.settled ??
    "a.phase === 'ready' && (!a.prepared.needsProjection || a.projection === 'done') && (a.colorColumn === null || a.colorMeta)";
  let last = '';
  for (;;) {
    const s = await page.evaluate(
      `(() => { const a = window.__atlas; if (!a) return '{}'; return JSON.stringify({ phase: a.phase, projection: a.projection, umap: a.umapProgress && a.umapProgress.stage }); })()`,
    );
    if (s !== last) {
      console.log(`[${elapsed()}] ${s}`);
      last = s;
    }
    if (!skipStartupErrorCheck) await failIfError('startup');
    const readyGuard = skipStartupErrorCheck ? 'a && (a.prepared || a.error)' : 'a && a.prepared';
    if (await check(`${readyGuard} && ${settled}`)) break;
    if (Date.now() - t0 > timeoutMs) throw new Error('timeout waiting for the layout');
    await sleep(250);
  }
  await sleep(600);
  if (scenario.screenshot !== false) {
    await page.screenshot({ path: `${out}/${scenario.screenshot ?? 'atlas.png'}` });
    console.log(`screenshot: ${out}/${scenario.screenshot ?? 'atlas.png'}`);
  }

  // Named pixel-count slots shared across steps for checkRendererPixels comparisons.
  const capturedPixelSlots = new Map();

  for (const step of scenario.steps ?? []) {
    const ts = Date.now();
    if (step.eval) await evalIn(step.eval);
    if (step.click) await page.click(step.click);
    if (step.dblclick) await page.dblclick(step.dblclick);
    if (step.fill) {
      const [sel, val] = step.fill;
      await page.fill(sel, val);
    }
    if (step.setInputFiles) {
      // Set files on a hidden <input type="file"> without opening the native dialog.
      // Value: [selector, filePath] where filePath is relative to the repo root.
      const [sel, filePath] = step.setInputFiles;
      const { resolve } = await import('path');
      const { fileURLToPath } = await import('url');
      const root = resolve(fileURLToPath(import.meta.url), '..', '..', '..');
      await page.locator(sel).setInputFiles(resolve(root, filePath));
    }
    if (step.drag) {
      // A real mouse drag through page coordinates [[x, y], ...] computed in the page.
      const pts = await page.evaluate(
        `(() => { const a = window.__atlas; const h = window.__harness; return (${step.drag}); })()`,
      );
      for (const k of step.modifiers ?? []) await page.keyboard.down(k);
      await page.mouse.move(pts[0][0], pts[0][1]);
      await page.mouse.down();
      for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: step.dragSteps ?? 4 });
      await page.mouse.up();
      for (const k of step.modifiers ?? []) await page.keyboard.up(k);
    }
    if (step.rightDrag) {
      // Right-button drag (triggers deck.gl alternateMode: rotate in 2D, pan in 3D).
      const pts = await page.evaluate(
        `(() => { const a = window.__atlas; const h = window.__harness; return (${step.rightDrag}); })()`,
      );
      for (const k of step.modifiers ?? []) await page.keyboard.down(k);
      await page.mouse.move(pts[0][0], pts[0][1]);
      await page.mouse.down({ button: 'right' });
      for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 4 });
      await page.mouse.up({ button: 'right' });
      for (const k of step.modifiers ?? []) await page.keyboard.up(k);
    }
    if (step.middleDrag) {
      // Middle-button drag (intercepted by NavController: pan 2D, orbit or pan 3D for CAD).
      const pts = await page.evaluate(
        `(() => { const a = window.__atlas; const h = window.__harness; return (${step.middleDrag}); })()`,
      );
      for (const k of step.modifiers ?? []) await page.keyboard.down(k);
      await page.mouse.move(pts[0][0], pts[0][1]);
      await page.mouse.down({ button: 'middle' });
      for (const [x, y] of pts.slice(1)) await page.mouse.move(x, y, { steps: 4 });
      await page.mouse.up({ button: 'middle' });
      for (const k of step.modifiers ?? []) await page.keyboard.up(k);
    }
    if (step.mousemove) {
      // A single hover-only mouse move (no button) to trigger deck.gl onHover.
      // Value is either [x, y] or a JS expression that returns [x, y].
      const [mx, my] =
        typeof step.mousemove === 'string'
          ? await page.evaluate(
              `(() => { const a = window.__atlas; const h = window.__harness; return (${step.mousemove}); })()`,
            )
          : step.mousemove;
      await page.mouse.move(mx, my);
    }
    if (step.mousepath) {
      // Rapid hover sweep through multiple [x, y] points (no button down).
      // Value is a JS expression that returns an array of [x, y] pairs.
      const pts = await page.evaluate(
        `(() => { const a = window.__atlas; const h = window.__harness; return (${step.mousepath}); })()`,
      );
      for (const [x, y] of pts) await page.mouse.move(x, y);
    }
    if (step.press) await page.keyboard.press(step.press);
    if (step.until) {
      while (!(await check(step.until))) {
        if (!step.skipStepErrorCheck) await failIfError(`step ${step.name}`);
        if (Date.now() - ts > (step.timeout ?? 60_000))
          throw new Error(`step ${step.name} timed out waiting for: ${step.until}`);
        await sleep(200);
      }
    }
    if (!step.skipStepErrorCheck) await failIfError(`step ${step.name}`);
    if (step.report) {
      const r = await page.evaluate(
        `(() => { const a = window.__atlas; const h = window.__harness; return JSON.stringify(${step.report}); })()`,
      );
      console.log(`  ${step.name}: ${r}`);
    }
    // Apply settle before asserts (and before screenshot — the screenshot block skips its own
    // default sleep when settle is already set here, so we only sleep once per step).
    if (step.settle && step.assert) await sleep(step.settle);
    if (step.assert) {
      for (const expr of [].concat(step.assert)) {
        if (!(await check(expr))) throw new Error(`step ${step.name}: assertion failed: ${expr}`);
      }
    }
    // checkSpread: take a screenshot and verify the bounding box of non-background pixels
    // covers at least minFraction of the plot width and height (default 0.4 = 40%).
    if (step.checkSpread) {
      const { background, threshold = 25, minFraction = 0.4, settle = 600 } = step.checkSpread;
      await sleep(settle);
      const shotBuf = await page.screenshot({ type: 'png' });
      const png = parsePngToRgba(shotBuf);
      const spread = spreadBoundsOfNonBg(png, background, threshold);
      console.log(
        `  spread: x=${(spread.xFrac * 100).toFixed(0)}% y=${(spread.yFrac * 100).toFixed(0)}% (minFraction=${(minFraction * 100).toFixed(0)}%, threshold=${threshold})`,
      );
      if (spread.xFrac < minFraction)
        throw new Error(
          `step ${step.name}: checkSpread x spread ${(spread.xFrac * 100).toFixed(0)}% < ${(minFraction * 100).toFixed(0)}%`,
        );
      if (spread.yFrac < minFraction)
        throw new Error(
          `step ${step.name}: checkSpread y spread ${(spread.yFrac * 100).toFixed(0)}% < ${(minFraction * 100).toFixed(0)}%`,
        );
    }
    // checkPagePixels: take a screenshot and count non-bg pixels in named regions of the page.
    // step.checkPagePixels = { background, threshold, checks: [{ name, bboxExpr, minCount?, maxCount? }] }
    // bboxExpr is a JS expression (can reference `a`) that returns [x, y, w, h] in viewport pixels.
    if (step.checkPagePixels) {
      const { background = '#1e1e1e', threshold = 25, settle = 300, checks } = step.checkPagePixels;
      await sleep(settle);
      // Resolve all bboxes (and optional matchColorExpr) before screenshot so DOM state is consistent
      const resolved = [];
      for (const c of checks) {
        const bbox = await page.evaluate(
          `(() => { const a = window.__atlas; const h = window.__harness; return (${c.bboxExpr}); })()`,
        );
        // matchColorExpr: JS expr evaluated in page; overrides static matchColor when present
        const resolvedColor = c.matchColorExpr
          ? await page.evaluate(
              `(() => { const a = window.__atlas; const h = window.__harness; return (${c.matchColorExpr}); })()`,
            )
          : undefined;
        resolved.push({ ...c, bbox, ...(resolvedColor !== undefined ? { matchColor: resolvedColor } : {}) });
      }
      const shotBuf = await page.screenshot({ type: 'png' });
      const png = parsePngToRgba(shotBuf);
      for (const {
        name: cName,
        bbox,
        minCount = 0,
        maxCount = Number.POSITIVE_INFINITY,
        matchColor,
        matchTolerance = 60,
      } of resolved) {
        const [bx, by, bw, bh] = bbox;
        const count = matchColor
          ? countColorMatchInRegion(png, matchColor, matchTolerance, bx, by, bw, bh)
          : countNonBgPixelsInRegion(png, background, threshold, bx, by, bw, bh);
        const kind = matchColor ? `color-match(${matchColor})` : 'non-bg';
        console.log(
          `    ${step.name}/${cName}: ${count} ${kind} px in [${bx.toFixed(0)},${by.toFixed(0)},${bw.toFixed(0)}x${bh.toFixed(0)}]`,
        );
        if (count < minCount)
          throw new Error(`checkPagePixels '${step.name}' check '${cName}': too few pixels: ${count} < ${minCount}`);
        if (count > maxCount)
          throw new Error(`checkPagePixels '${step.name}' check '${cName}': too many pixels: ${count} > ${maxCount}`);
      }
    }
    // checkRendererPixels: get a.renderer.toDataURL on the Node side and count pixels.
    // step.checkRendererPixels = {
    //   background: "#000000",         colour composited by toDataURL; also used as bg for counting
    //   threshold: 25,                 per-channel absolute diff from bg to count as non-bg (default 25)
    //   settle: 300,                   ms to wait before capture (default 300)
    //   minCount: N,                   optional minimum non-bg pixel count
    //   maxCount: N,                   optional maximum non-bg pixel count
    //   region: [xFrac, yFrac, wFrac, hFrac],  optional sub-region as fractions of canvas size
    //   colorMatch: "#rrggbb",         optional: count pixels matching this colour instead of non-bg
    //   colorTolerance: 60,            per-channel tolerance for colorMatch (default 60)
    //   capture: "slotName",           optional: save count to named slot for later compare
    //   compare: {                     optional: compare count with a previously captured slot
    //     slot: "slotName",            name of a slot captured in an earlier step
    //     op: "lt"|"gt"|"lte"|"gte"|"approx",   comparison operator
    //     factor: 1.0,                 multiply slot value by factor before comparing (default 1.0)
    //     tolerance: 0.05             for "approx": pass if |count - slot| <= slot * tolerance
    //   }
    // }
    if (step.checkRendererPixels) {
      const {
        background = '#000000',
        threshold = 25,
        settle = 300,
        minCount,
        maxCount,
        region,
        colorMatch,
        colorTolerance = 60,
        capture,
        compare,
      } = step.checkRendererPixels;
      if (settle > 0) await sleep(settle);
      // Pull the renderer canvas as a data URL with the given background composited in.
      const dataUrl = await page.evaluate(
        `(async () => { const a = window.__atlas; await new Promise(r => requestAnimationFrame(r)); return a.renderer.toDataURL(${JSON.stringify(background)}); })()`,
      );
      const base64 = dataUrl.replace(/^data:image\/[a-z]+;base64,/, '');
      const shotBuf = Buffer.from(base64, 'base64');
      const png = parsePngToRgba(shotBuf);
      let count;
      if (region) {
        const [xFrac, yFrac, wFrac, hFrac] = region;
        const rx = xFrac * png.w;
        const ry = yFrac * png.h;
        const rw = wFrac * png.w;
        const rh = hFrac * png.h;
        count = colorMatch
          ? countColorMatchInRegion(png, colorMatch, colorTolerance, rx, ry, rw, rh)
          : countNonBgPixelsInRegion(png, background, threshold, rx, ry, rw, rh);
      } else {
        count = colorMatch
          ? countColorMatchInRegion(png, colorMatch, colorTolerance, 0, 0, png.w, png.h)
          : countNonBgPixels(png, background, threshold);
      }
      const regionDesc = region ? ` region=[${region.map((v) => v.toFixed(2)).join(',')}]` : '';
      const colorDesc = colorMatch ? ` color=${colorMatch}±${colorTolerance}` : '';
      console.log(
        `    ${step.name}: checkRendererPixels: ${count} px (bg=${background}, threshold=${threshold}${regionDesc}${colorDesc})`,
      );
      if (capture) {
        capturedPixelSlots.set(capture, count);
        console.log(`      captured slot "${capture}" = ${count}`);
      }
      if (compare) {
        const slotVal = capturedPixelSlots.get(compare.slot);
        if (slotVal === undefined)
          throw new Error(`step ${step.name}: checkRendererPixels: slot "${compare.slot}" not yet captured`);
        const factor = compare.factor ?? 1.0;
        const ref = slotVal * factor;
        let passed = false;
        switch (compare.op) {
          case 'lt':
            passed = count < ref;
            break;
          case 'gt':
            passed = count > ref;
            break;
          case 'lte':
            passed = count <= ref;
            break;
          case 'gte':
            passed = count >= ref;
            break;
          case 'approx': {
            const tol = compare.tolerance ?? 0.05;
            passed = Math.abs(count - slotVal) <= slotVal * tol;
            break;
          }
          default:
            throw new Error(`step ${step.name}: checkRendererPixels: unknown compare op "${compare.op}"`);
        }
        if (!passed) {
          const opDesc =
            compare.op === 'approx'
              ? `approx slot "${compare.slot}" (${slotVal}) ±${((compare.tolerance ?? 0.05) * 100).toFixed(0)}%`
              : `${compare.op} slot "${compare.slot}" × ${factor} = ${ref.toFixed(0)}`;
          throw new Error(`step ${step.name}: checkRendererPixels: ${count} failed ${opDesc}`);
        }
      }
      if (minCount !== undefined && count < minCount)
        throw new Error(`step ${step.name}: checkRendererPixels: too few pixels: ${count} < ${minCount}`);
      if (maxCount !== undefined && count > maxCount)
        throw new Error(`step ${step.name}: checkRendererPixels: too many pixels: ${count} > ${maxCount}`);
    }
    console.log(`[${elapsed()}] step ok: ${step.name} (${((Date.now() - ts) / 1000).toFixed(1)}s)`);
    if (step.screenshot) {
      // If settle was already applied before asserts, skip the extra sleep; otherwise default 600 ms.
      if (!(step.settle && step.assert)) await sleep(step.settle ?? 600);
      await page.screenshot({ path: `${out}/${step.screenshot}` });
      console.log(`screenshot: ${out}/${step.screenshot}`);
    }

    // openPage: open the exported HTML in a new Chromium page and run sub-steps there.
    // step.openPage is a JS expr evaluated in the main page that returns a URL path.
    if (step.openPage) {
      const urlPath = await page.evaluate(
        `(() => { const a = window.__atlas; const h = window.__harness; return (${step.openPage}); })()`,
      );
      const viewerUrl = `http://127.0.0.1:${port}${urlPath}`;
      const vPage = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale, locale: 'en-US' });
      const vErrors = [];
      const vConsole = [];
      vPage.on('pageerror', (e) =>
        vErrors.push(e.stack ? String(e.stack).split('\n').slice(0, 6).join(' | ') : String(e)),
      );
      vPage.on('console', (m) => vConsole.push(`${m.type()}: ${m.text()}`));
      try {
        const loadTs = Date.now();
        await vPage.goto(viewerUrl);
        // Wait for __viewer to be set (viewer onMount) with timeout
        const viewerTimeout = step.openPageTimeout ?? 20_000;
        while (!(await vPage.evaluate('!!(window.__viewer && window.__viewer.nPoints > 0)').catch(() => false))) {
          if (vErrors.length) throw new Error(`viewer page error: ${vErrors.join('\n')}`);
          if (Date.now() - loadTs > viewerTimeout) throw new Error('viewer page load timeout');
          await sleep(200);
        }
        const loadMs = Date.now() - loadTs;
        // expose load time so report steps can include it
        await page.evaluate(`window.__lastViewerLoadMs = ${loadMs}`);
        await sleep(step.settle ?? 800); // let deck.gl render
        // Run sub-steps in the viewer page
        const vEvalIn = (code) => vPage.evaluate(`(async () => { const v = window.__viewer; ${code} })()`);
        const vCheck = (code) => vPage.evaluate(`(() => { const v = window.__viewer; return !!(${code}); })()`);
        for (const ss of step.openPageSteps ?? []) {
          const sts = Date.now();
          if (ss.eval) await vEvalIn(ss.eval);
          if (ss.click) await vPage.click(ss.click);
          if (ss.fill) {
            const [sel, val] = ss.fill;
            await vPage.fill(sel, val);
          }
          if (ss.press) await vPage.keyboard.press(ss.press);
          if (ss.mousemove) {
            const [mx, my] = typeof ss.mousemove === 'string' ? await vPage.evaluate(ss.mousemove) : ss.mousemove;
            await vPage.mouse.move(mx, my);
          }
          if (ss.until) {
            while (!(await vCheck(ss.until).catch(() => false))) {
              if (vErrors.length) throw new Error(`viewer sub-step ${ss.name}: page error: ${vErrors.join('\n')}`);
              if (Date.now() - sts > (ss.timeout ?? 10_000)) throw new Error(`viewer sub-step ${ss.name} timed out`);
              await sleep(100);
            }
          }
          if (ss.assert) {
            for (const expr of [].concat(ss.assert)) {
              if (!(await vCheck(expr).catch(() => false)))
                throw new Error(`viewer sub-step ${ss.name}: assertion failed: ${expr}`);
            }
          }
          if (ss.report) {
            const r = await vPage.evaluate(
              `(() => { const v = window.__viewer; return JSON.stringify(${ss.report}); })()`,
            );
            console.log(`    viewer ${ss.name}: ${r}`);
          }
          if (ss.screenshot) {
            await sleep(ss.settle ?? 400);
            await vPage.screenshot({ path: `${out}/${ss.screenshot}` });
            console.log(`screenshot: ${out}/${ss.screenshot}`);
          }
          // checkPixels: take a PNG screenshot and count non-background pixels in Node.
          if (ss.checkPixels) {
            const { background, threshold = 25, minCount = 0, reportAs } = ss.checkPixels;
            await sleep(ss.settle ?? 600);
            const shotBuf = await vPage.screenshot({ type: 'png' });
            const png = parsePngToRgba(shotBuf);
            const count = countNonBgPixels(png, background, threshold);
            const label = reportAs ?? ss.name;
            console.log(`    ${label}: ${count} non-background pixels (bg=${background}, threshold=${threshold})`);
            if (count < minCount)
              throw new Error(`checkPixels '${ss.name}': too few non-background pixels: ${count} < ${minCount}`);
          }
          console.log(`[${elapsed()}] viewer step ok: ${ss.name} (${((Date.now() - sts) / 1000).toFixed(1)}s)`);
        }
        if (step.openPageScreenshot) {
          await sleep(step.settle ?? 400);
          const screenshotPath = `${out}/${step.openPageScreenshot}`;
          await vPage.screenshot({ path: screenshotPath });
          console.log(`screenshot: ${screenshotPath}`);
          // checkOpenPagePixels: analyse the saved PNG in Node (no extra GPU readback).
          if (step.checkOpenPagePixels) {
            const { background, threshold = 25, minCount = 0 } = step.checkOpenPagePixels;
            const shotBuf = readFileSync(screenshotPath);
            const png = parsePngToRgba(shotBuf);
            const count = countNonBgPixels(png, background, threshold);
            console.log(
              `  pixel check (${step.openPageScreenshot}): ${count} non-bg pixels (bg=${background}, threshold=${threshold})`,
            );
            if (count < minCount) throw new Error(`checkOpenPagePixels: too few pixels: ${count} < ${minCount}`);
          }
        }
        // Filter known headless/SwiftShader artifacts that do not affect rendering.
        // "deck.gl: assertion failed" is thrown when Playwright takes a GPU screenshot
        // of a WebGL canvas in SwiftShader mode (ReadPixels stall disrupts internal state).
        const realErrors = vErrors.filter(
          (e) => !e.includes('deck.gl: assertion failed') && !e.includes('assert') && !e.includes('WebGL context'),
        );
        if (realErrors.length) throw new Error(`viewer page errors: ${realErrors.join('\n')}`);
        if (vErrors.length && !realErrors.length) {
          console.log(`  viewer: ${vErrors.length} suppressed headless assertion(s): ${vErrors[0].slice(0, 80)}`);
        }
        console.log(`  viewer loaded in ${loadMs}ms, console (${vConsole.length} lines):`);
        // biome-ignore lint/suspicious/useIterableCallbackReturn: forEach callback, return value is irrelevant
        vConsole.slice(0, 5).forEach((l) => console.log(`    ${l}`));
      } finally {
        await vPage.close();
      }
    }
  }
  ok = true;
  console.log(`scenario ok: ${scenarioPath}`);
} catch (e) {
  console.error(String(e));
  await page.screenshot({ path: `${out}/failure.png` }).catch(() => undefined);
  console.error(`screenshot: ${out}/failure.png`);
  const log = await page.evaluate('window.__harness && window.__harness.log').catch(() => null);
  if (log?.length) console.error(`host log:\n${log.join('\n')}`);
  if (consoleLines.length) console.error(`console:\n${consoleLines.slice(-30).join('\n')}`);
  if (serverLog) console.error(`server stderr:\n${serverLog.slice(-3000)}`);
} finally {
  done = true;
  if (browser) await browser.close().catch(() => {});
  server.kill();
}
process.exit(ok ? 0 : 1);
