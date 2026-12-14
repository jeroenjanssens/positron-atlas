// End-to-end check in a real Positron:
//   node test/e2e/run.mjs [scenario.json] [--keep]
// Launches an isolated Positron (test/e2e/launch.sh), lets the helper extension start Python,
// create a DataFrame and open Atlas, then waits for the layout and takes screenshots.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs';
import { connect } from './cdp.mjs';
import { parsePngToRgba, drawnPixels } from '../png.mjs';

const args = process.argv.slice(2);
const keep = args.includes('--keep');
const scenario = args.find((a) => a.endsWith('.json'));
const out = process.env.E2E_OUT ?? process.env.E2E_DIR ?? '/tmp/positron-atlas-e2e';
const log = `${out}/scenario.log`;
const timeoutMs = Number(process.env.E2E_TIMEOUT ?? 240_000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const env = { ...process.env };
// E2E_OUT is the canonical output directory variable used by run.mjs.
// E2E_DIR is used by launch.sh and the helper extension; keep them aligned so the
// helper always finds the same directory even when only one variable was set by the caller.
env.E2E_OUT ??= out;
env.E2E_DIR ??= out;
// Saves skip the dialog in development mode when this is set (see saveVideo in atlasPanel.ts).
env.ATLAS_E2E_SAVE_DIR ??= `${out}/videos`;
rmSync(env.ATLAS_E2E_SAVE_DIR, { recursive: true, force: true }); // no stale files from earlier runs
mkdirSync(env.ATLAS_E2E_SAVE_DIR, { recursive: true });
if (scenario) {
  // Replace ${E2E_OUT} placeholders so scenario JSON can be portable across output directories.
  const scenarioPath = new URL(scenario, `file://${process.cwd()}/`).pathname;
  // biome-ignore lint/suspicious/noTemplateCurlyInString: intentional literal placeholder in scenario JSON
  const substituted = readFileSync(scenarioPath, 'utf8').replaceAll('${E2E_OUT}', out);
  mkdirSync(out, { recursive: true });
  const effectivePath = `${out}/scenario-effective.json`;
  writeFileSync(effectivePath, substituted);
  env.ATLAS_E2E_SCENARIO = effectivePath;
}
// A leftover instance on the same profile hijacks the launch (single-instance lock); kill it.
spawnSync('pkill', ['-9', '-f', out]);
await sleep(1000);
rmSync(log, { force: true });
const scenarioDef = scenario ? JSON.parse(readFileSync(env.ATLAS_E2E_SCENARIO, 'utf8')) : {};
const proc = spawn('test/e2e/launch.sh', [], { env, stdio: 'ignore', detached: true });
const kill = () => {
  try {
    process.kill(-proc.pid, 'SIGKILL');
  } catch {}
  spawnSync('pkill', ['-9', '-f', out]);
};

const t0 = Date.now();
let ok = false;
try {
  while (!(existsSync(log) && /READY|ERROR/.test(readFileSync(log, 'utf8')))) {
    if (Date.now() - t0 > timeoutMs) throw new Error('timeout waiting for scenario');
    await sleep(500);
  }
  const text = readFileSync(log, 'utf8');
  process.stdout.write(text);
  if (text.includes('ERROR')) throw new Error('scenario failed');
  let cdp;
  while (!cdp) {
    cdp = await connect().catch(() => undefined);
    if (!cdp) await sleep(500);
  }
  // Enable focus emulation on the main workbench target so key events reach VS Code's
  // keybinding service even when the window is hidden (I6: no bringToFront/osascript).
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(() => {});
  let ctx;
  // biome-ignore lint/suspicious/noAssignInExpressions: polling loop idiom
  while (!(ctx = await cdp.atlasContext())) {
    if (Date.now() - t0 > timeoutMs) {
      console.error(cdp.logs.join('\n'));
      console.error([...cdp.contexts.values()].map((c) => c.origin).join('\n'));
      throw new Error('Atlas webview not found');
    }
    await sleep(500);
  }
  let last = '';
  for (;;) {
    const s = await cdp.evaluate(
      `(() => { const a = window.__atlas; return JSON.stringify({ phase: a.phase, projection: a.projection, error: a.error, prepared: a.prepared, umap: a.umapProgress, status: a.kernelStatus, timings: a.timings, colorMeta: a.colorMeta && a.colorMeta.kind }); })()`,
      ctx,
    );
    if (s !== last) {
      console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s] ${s}`);
      last = s;
    }
    const st = JSON.parse(s);
    if (st.error && !scenarioDef.expectError) {
      console.error(cdp.logs.join('\n'));
      throw new Error(`webview error: ${st.error.message}`);
    }
    // expectError: true — scenario expects the Atlas error phase (e.g. noNumeric); treat it as settled.
    if (st.error && scenarioDef.expectError) break;
    const settled =
      st.phase === 'ready' && (!st.prepared?.needsProjection || st.projection === 'done' || process.env.E2E_NO_PROJECT);
    // Frames without a categorical column (e.g. a NumPy array) never get a color legend.
    if (settled && (st.colorMeta || scenarioDef.noColor || process.env.E2E_NO_COLOR)) break;
    if (Date.now() - t0 > timeoutMs) throw new Error('timeout waiting for layout');
    await sleep(500);
  }
  await sleep(1000);
  await cdp.screenshot(`${out}/atlas.png`);
  console.log(`screenshot: ${out}/atlas.png`);
  // Optional scripted steps: { name, eval, until, timeout, screenshot }
  const steps = scenarioDef.steps ?? [];
  for (const step of steps) {
    const ts = Date.now();
    if (step.eval) await cdp.evaluate(`(async () => { const a = window.__atlas; ${step.eval} })()`, ctx);
    // evalOuter: run code in the main Positron workbench page (not the Atlas webview iframe).
    // Used to interact with VS Code UI elements such as confirmation dialogs.
    if (step.evalOuter) await cdp.evaluate(`(async () => { ${step.evalOuter} })()`, undefined);
    // clickDialogButton: find a button in the main-page DOM by its visible text and click it via
    // Input.dispatchMouseEvent.  Works even when VS Code's custom modal dialog blocks JS evaluate.
    // DOM.* commands run at the browser infrastructure level, independent of the JS event loop.
    if (step.clickDialogButton) {
      const target = String(step.clickDialogButton);
      const { root } = await cdp.send('DOM.getDocument', { depth: 0 });
      const { nodeIds } = await cdp.send('DOM.querySelectorAll', {
        nodeId: root.nodeId,
        selector: 'button,.monaco-button',
      });
      let found = false;
      for (const nodeId of nodeIds) {
        const { outerHTML } = await cdp.send('DOM.getOuterHTML', { nodeId });
        const textContent = outerHTML
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (!textContent.includes(target)) continue;
        const { model } = await cdp.send('DOM.getBoxModel', { nodeId });
        if (!model) continue;
        const [x1, y1, x2, , , , x4] = model.border; // border box: [tl, tr, br, bl] × 2
        const cx = (x1 + x2) / 2;
        const cy = (y1 + (model.border[7] ?? y1 + model.height)) / 2;
        for (const type of ['mousePressed', 'mouseReleased']) {
          await cdp.send('Input.dispatchMouseEvent', { type, x: cx, y: cy, button: 'left', clickCount: 1 });
        }
        console.log(`  ${step.name}: clicked "${target}" at (${cx.toFixed(0)}, ${cy.toFixed(0)})`);
        found = true;
        break;
      }
      if (!found) throw new Error(`step ${step.name}: button "${target}" not found in dialog`);
    }
    // clickMap: a real mouse click in the middle of the Atlas map (page coordinates of the
    // webview's canvas), so the webview gets keyboard focus the way a user gives it.
    if (step.clickMap) {
      // A covered window gets no requestAnimationFrame (Chromium occlusion). launch.sh starts
      // Positron hidden with the no-backgrounding flags, so only raise it in foreground mode;
      // otherwise the window would steal focus from the user.
      if (process.env.ATLAS_E2E_FOREGROUND) await cdp.send('Page.bringToFront').catch(() => undefined);
      const r = JSON.parse(
        await cdp.evaluate(
          `(() => { const f = [...document.querySelectorAll('iframe')].find((e) => e.getBoundingClientRect().width > 300); const b = f.getBoundingClientRect(); return JSON.stringify({ x: b.left + b.width * 0.6, y: b.top + b.height * 0.5 }); })()`,
        ),
      );
      for (const type of ['mousePressed', 'mouseReleased']) {
        await cdp.send('Input.dispatchMouseEvent', { type, x: r.x, y: r.y, button: 'left', clickCount: 1 });
      }
      await sleep(500);
    }
    // hoverProbe: N — measure the screen-to-world mapping with the real mouse. Calibrates
    // window → webview client coordinates from two real mouse moves (catches offsets and
    // zoom), then for N sample points moves the mouse onto the point's drawn position (deck's
    // own viewport projection) and records which point Atlas reports as hovered.
    if (step.hoverProbe) {
      if (process.env.ATLAS_E2E_FOREGROUND) await cdp.send('Page.bringToFront').catch(() => undefined);
      await cdp.evaluate(
        `(() => { if (!window.__ptrHook) { window.__ptrHook = true; document.addEventListener('pointermove', (e) => { window.__lastPtr = [e.clientX, e.clientY]; }, true); } return true; })()`,
        ctx,
      );
      const box = JSON.parse(
        await cdp.evaluate(
          `(() => { const f = [...document.querySelectorAll('iframe')].find((e) => e.getBoundingClientRect().width > 300); const b = f.getBoundingClientRect(); return JSON.stringify({ l: b.left, t: b.top, w: b.width, h: b.height }); })()`,
        ),
      );
      const move = async (x, y) => {
        await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' });
        await sleep(60);
      };
      const ptr = async () => JSON.parse(await cdp.evaluate('JSON.stringify(window.__lastPtr || null)', ctx));
      const w1 = [box.l + box.w * 0.55, box.t + box.h * 0.35];
      const w2 = [box.l + box.w * 0.85, box.t + box.h * 0.8];
      await move(...w1);
      const c1 = await ptr();
      await move(...w2);
      const c2 = await ptr();
      const sx = (w2[0] - w1[0]) / (c2[0] - c1[0]);
      const sy = (w2[1] - w1[1]) / (c2[1] - c1[1]);
      const toWin = (c) => [w1[0] + (c[0] - c1[0]) * sx, w1[1] + (c[1] - c1[1]) * sy];
      const pts = JSON.parse(
        await cdp.evaluate(
          `(() => { const a = window.__atlas; const r = a.renderer; const vps = r.deck.getViewports(); const vp = vps[${Number(step.hoverPanel ?? 0)}] || vps[0]; const ox = vp.x || 0, oy = vp.y || 0; const cv = r.deck.getCanvas().getBoundingClientRect(); const is3 = a.dims === 3; const xy = a.anchorXY; const n = a.prepared.nAnchors; const nd = is3 ? 3 : 2; const out = []; const desired = ${Number(step.hoverProbe)}; const maxCandidates = desired * 4; const stride = Math.max(1, Math.floor(n / maxCandidates)); for (let i = 0; i < n && out.length < maxCandidates; i += stride) { const p = vp.project(is3 ? [xy[nd*i], xy[nd*i+1], xy[nd*i+2]] : [xy[nd*i], xy[nd*i+1]]); if (p[0] < 10 || p[1] < 10 || p[0] > vp.width - 10 || p[1] > vp.height - 10) continue; out.push({ i, cx: cv.left + ox + p[0], cy: cv.top + oy + p[1] }); } return JSON.stringify({ out, dims: a.dims, dpr: devicePixelRatio, grid: a.grid.enabled, panel: ${Number(step.hoverPanel ?? 0)}, nPanels: vps.length }); })()`,
          ctx,
        ),
      );
      // Skip probe points whose pixel is covered by a non-canvas element (a visible overlay
      // control such as a MapQuickPanel select or a FilterChip button): hovering there while
      // an interactive control is on top is correct product behaviour, not a bug.
      //
      // Two-phase approach:
      // Phase 1 — classify ALL candidates in the pool via elementFromPoint (no mouse moves).
      //   Skip rate is computed over the full pool, so it is stable across runs regardless of
      //   where UMAP places points.  Fail if >40% of the POOL is covered by overlays (would
      //   mean the product is hiding most of the canvas behind UI chrome).
      // Phase 2 — hover-probe the first targetN uncovered candidates.
      //   Fail if fewer than 20 uncovered candidates were found.
      const targetN = Number(step.hoverProbe);
      const skippedOverlay = [];
      const uncoveredCandidates = [];
      for (const p of pts.out) {
        const elemInfo = JSON.parse(
          await cdp.evaluate(
            `(() => { const el = document.elementFromPoint(${p.cx}, ${p.cy}); return JSON.stringify({ tag: el?.tagName ?? null, id: el?.id ?? null, cls: (typeof el?.className === 'string' ? el.className : '').split(' ').filter(Boolean).slice(0, 3).join(' ') }); })()`,
            ctx,
          ),
        );
        if (elemInfo.tag !== 'CANVAS') {
          skippedOverlay.push({ ...p, elem: elemInfo });
        } else {
          uncoveredCandidates.push(p);
        }
      }
      const rows = [];
      for (const p of uncoveredCandidates.slice(0, targetN)) {
        await move(...toWin([p.cx, p.cy]));
        await sleep(200);
        const got = JSON.parse(
          await cdp.evaluate(
            `(() => { const a = window.__atlas; const r = a.renderer; const h = r.hoveredIdx; const lp = window.__lastPtr; if (h < 0) return JSON.stringify({ h, lp }); const vps = r.deck.getViewports(); const vp = vps[${Number(step.hoverPanel ?? 0)}] || vps[0]; const ox = vp.x || 0, oy = vp.y || 0; const cv = r.deck.getCanvas().getBoundingClientRect(); const is3 = a.dims === 3; const nd = is3 ? 3 : 2; const ai = a.anchorPos ? a.anchorPos.indexOf(h) : h; const xy = a.anchorXY; const q = ai >= 0 ? vp.project(is3 ? [xy[nd*ai], xy[nd*ai+1], xy[nd*ai+2]] : [xy[nd*ai], xy[nd*ai+1]]) : null; return JSON.stringify({ h, ai, lp, dx: q ? cv.left + ox + q[0] - lp[0] : null, dy: q ? cv.top + oy + q[1] - lp[1] : null }); })()`,
            ctx,
          ),
        );
        rows.push({
          want: p.i,
          ...got,
          ptrErr: got.lp ? [Math.round(got.lp[0] - p.cx), Math.round(got.lp[1] - p.cy)] : null,
        });
      }
      const hits = rows.filter((r) => r.ai === r.want).length;
      const errs = rows.filter((r) => r.dx !== null && r.dx !== undefined).map((r) => Math.hypot(r.dx, r.dy));
      errs.sort((x, y) => x - y);
      const unhovered = rows.filter((r) => !(r.h >= 0)).length;
      // Skip rate over the full candidate pool (pts.out.length = 4 × targetN).
      const totalCandidates = pts.out.length;
      const skipRate = totalCandidates > 0 ? skippedOverlay.length / totalCandidates : 0;
      if (step.hoverMaxErr !== undefined) {
        if (uncoveredCandidates.length < 20)
          throw new Error(
            `step ${step.name}: only ${uncoveredCandidates.length} uncovered probe points found in pool (need at least 20); ${skippedOverlay.length}/${totalCandidates} pool candidates covered by overlay`,
          );
        if (skipRate > 0.4)
          throw new Error(
            `step ${step.name}: ${skippedOverlay.length}/${totalCandidates} pool candidates covered by overlay (> 40% limit); overlays: ${JSON.stringify(skippedOverlay.map((s) => s.elem))}`,
          );
        const worst = errs[errs.length - 1] ?? Number.POSITIVE_INFINITY;
        if (unhovered > 0 || worst > step.hoverMaxErr) {
          throw new Error(
            `step ${step.name}: hover mapping off — ${unhovered} of ${rows.length} points not hovered, worst error ${worst.toFixed(1)} px (limit ${step.hoverMaxErr})`,
          );
        }
      }
      if (skippedOverlay.length > 0)
        console.log(
          `  ${step.name}: skipped ${skippedOverlay.length} overlay-covered probe(s): ${JSON.stringify(skippedOverlay.map((s) => s.elem))}`,
        );
      console.log(
        `  ${step.name}: ${JSON.stringify({ n: rows.length, skippedOverlay: skippedOverlay.length, candidates: totalCandidates, unhovered, dims: pts.dims, dpr: pts.dpr, grid: pts.grid, panel: pts.panel, nPanels: pts.nPanels, scale: [sx, sy], exactHits: hits, medianErrPx: errs[Math.floor(errs.length / 2)] ?? null, maxErrPx: errs[errs.length - 1] ?? null, sample: rows.slice(0, 4) })}`,
      );
    }
    // key: a real key press sent to the workbench (VS Code's keybinding service sees it),
    // e.g. { "key": "?", "code": "Slash", "modifiers": 8 } (8 = Shift).
    if (step.key) {
      const k = { key: step.key, code: step.code ?? '', modifiers: step.modifiers ?? 0 };
      // keyText: explicit text for the keyDown event (e.g. "\r" for Enter); overrides auto-detect.
      const keyText = step.keyText !== undefined ? step.keyText : step.key.length === 1 ? step.key : undefined;
      // Precondition: the host has set the context keys the keybinding's `when` clause needs
      // (read from the debug [keys] lines in the Atlas log). Without this a press can race the
      // host's setContext and the failure looks like a lost key.
      const need = { webviewFocused: 'true', ...(step.keyContext ?? {}) };
      const atlasLog = `${process.env.E2E_DIR ?? out}/logs/window1/exthost/jeroenjanssens.positron-atlas/Positron Atlas.log`;
      const contextNow = () => {
        const cur = {};
        try {
          for (const line of readFileSync(atlasLog, 'utf8').split('\n')) {
            const m = line.match(/\[keys\] context (\w+)=(.*)$/);
            if (m) cur[m[1]] = m[2].trim();
          }
        } catch {}
        return cur;
      };
      for (const t0k = Date.now(); ; ) {
        const cur = contextNow();
        if (Object.entries(need).every(([key, v]) => cur[key] === String(v))) break;
        if (Date.now() - t0k > 5000) {
          throw new Error(
            `step ${step.name}: host context never reached ${JSON.stringify(need)}; last seen ${JSON.stringify(cur)}`,
          );
        }
        await sleep(100);
      }
      // Record whether the webview sees the key, for the diagnostics on a timeout below.
      await cdp.evaluate(
        `(() => { window.__e2eKeys = []; if (!window.__e2eKeyHook) { window.__e2eKeyHook = true; window.addEventListener('keydown', (e) => window.__e2eKeys.push(e.key), true); } })()`,
        ctx,
      );
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', ...k, text: keyText });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...k });
      await sleep(300);
      const seen = await cdp.evaluate('JSON.stringify(window.__e2eKeys)', ctx);
      console.log(`  ${step.name}: keydown seen by the webview: ${seen}`);
    }
    if (step.until) {
      for (;;) {
        const v = await cdp.evaluate(`(() => { const a = window.__atlas; return !!(${step.until}); })()`, ctx);
        if (v) break;
        const err = await cdp.evaluate('window.__atlas.error && window.__atlas.error.message', ctx);
        if (err) throw new Error(`step ${step.name}: webview error: ${err}`);
        if (Date.now() - ts > (step.timeout ?? 60000)) {
          if (step.key) {
            // Where did the key go? (webview saw it / which frame had focus)
            const inWebview = await cdp.evaluate(
              `JSON.stringify({ keysSeen: window.__e2eKeys, hasFocus: document.hasFocus(), active: document.activeElement && (document.activeElement.tagName + '.' + document.activeElement.className) })`,
              ctx,
            );
            const inWorkbench = await cdp.evaluate(
              `JSON.stringify({ hasFocus: document.hasFocus(), active: document.activeElement && (document.activeElement.tagName + '.' + String(document.activeElement.className).slice(0, 80)) })`,
              undefined,
            );
            let keysLog = '';
            try {
              const logFile = `${process.env.E2E_DIR ?? out}/logs/window1/exthost/jeroenjanssens.positron-atlas/Positron Atlas.log`;
              keysLog = readFileSync(logFile, 'utf8')
                .split('\n')
                .filter((l) => l.includes('[keys]'))
                .slice(-8)
                .join('\n');
            } catch {}
            throw new Error(
              `step ${step.name} timed out; key diagnostics: webview ${inWebview}, workbench ${inWorkbench}\nhost [keys] log:\n${keysLog}`,
            );
          }
          throw new Error(`step ${step.name} timed out`);
        }
        await sleep(250);
      }
    }
    // untilOuter: poll a condition in the main workbench page (not the Atlas webview iframe).
    if (step.untilOuter) {
      for (;;) {
        const v = await cdp.evaluate(`(() => { return !!(${step.untilOuter}); })()`, undefined);
        if (v) break;
        if (Date.now() - ts > (step.timeout ?? 60000)) throw new Error(`step ${step.name} timed out`);
        await sleep(250);
      }
    }
    if (step.report)
      console.log(
        `  ${step.name}: ${await cdp.evaluate(`(() => { const a = window.__atlas; return JSON.stringify(${step.report}); })()`, ctx)}`,
      );
    if (step.checkFile) {
      while (!existsSync(step.checkFile)) {
        if (Date.now() - ts > (step.timeout ?? 30000))
          throw new Error(`step ${step.name}: file not found: ${step.checkFile}`);
        await sleep(300);
      }
      await sleep(300); // let the writer finish
      const sz = statSync(step.checkFile).size;
      if (sz === 0) throw new Error(`step ${step.name}: file is empty: ${step.checkFile}`);
      console.log(`  ${step.name}: ${step.checkFile} (${sz} bytes)`);
      if (step.minDrawnPixels) {
        const n = drawnPixels(parsePngToRgba(readFileSync(step.checkFile)));
        console.log(`  ${step.name}: ${n} drawn pixels`);
        if (n < step.minDrawnPixels)
          throw new Error(`step ${step.name}: only ${n} drawn pixels (want ${step.minDrawnPixels})`);
      }
    }
    // checkNewestFile: { dir, ext, headerHex, minBytes } waits for a file with that
    // extension in dir and checks its first bytes (e.g. "1a45dfa3" for WebM).
    if (step.checkNewestFile) {
      const { dir, ext, headerHex = '', minBytes = 1 } = step.checkNewestFile;
      let file;
      for (;;) {
        const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(ext)) : [];
        if (files.length) {
          file = `${dir}/${files.sort().at(-1)}`;
          break;
        }
        if (Date.now() - ts > (step.timeout ?? 30000)) throw new Error(`step ${step.name}: no ${ext} file in ${dir}`);
        await sleep(300);
      }
      await sleep(300);
      const buf = readFileSync(file);
      const head = buf.subarray(0, headerHex.length / 2).toString('hex');
      console.log(`  ${step.name}: ${file} (${buf.length} bytes, header ${head})`);
      if (head !== headerHex.toLowerCase() || buf.length < minBytes)
        throw new Error(`step ${step.name}: unexpected file ${file}`);
    }
    if (step.waitFile) {
      while (!existsSync(step.waitFile)) {
        if (Date.now() - ts > (step.timeout ?? 30000))
          throw new Error(`step ${step.name}: file never appeared: ${step.waitFile}`);
        await sleep(300);
      }
      console.log(`  ${step.name}: ${step.waitFile} (${statSync(step.waitFile).size} bytes)`);
    }
    if (step.writeFile) {
      const content = typeof step.writeContent === 'string' ? step.writeContent : JSON.stringify(step.writeContent);
      writeFileSync(step.writeFile, content);
      console.log(`  ${step.name}: wrote ${step.writeFile}`);
    }
    if (step.readFile) {
      const content = existsSync(step.readFile) ? readFileSync(step.readFile, 'utf8').trim() : '(not found)';
      console.log(`  ${step.name}: ${content}`);
      if (step.expect !== undefined && content !== String(step.expect))
        throw new Error(`step ${step.name}: got ${content}, want ${step.expect}`);
    }
    if (step.sleepMs) await sleep(step.sleepMs);
    console.log(`step ok: ${step.name} (${((Date.now() - ts) / 1000).toFixed(1)}s)`);
    if (step.screenshot) {
      await sleep(800);
      await cdp.screenshot(`${out}/${step.screenshot}`);
      console.log(`screenshot: ${out}/${step.screenshot}`);
    }
  }
  if (cdp.logs.length) console.log(`webview console:\n${cdp.logs.join('\n')}`);
  cdp.close();
  ok = true;
} catch (e) {
  console.error(String(e));
  try {
    const cdp = await connect();
    await cdp.screenshot(`${out}/failure.png`);
    console.error(`screenshot: ${out}/failure.png`);
    cdp.close();
  } catch {}
} finally {
  if (!keep) kill();
}
process.exit(ok ? 0 : 1);
