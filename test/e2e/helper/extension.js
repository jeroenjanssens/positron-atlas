// Test-only extension: drives a scenario described by $ATLAS_E2E_SCENARIO (a JSON file):
// Python: { "interpreter": "/path/python", "setup": "python code", "variable": "df" }
// R:      { "lang": "r", "setup": "R code", "variable": "df" }
// It starts the runtime, runs the setup code in the console, opens the Atlas view,
// and writes progress lines to $ATLAS_E2E_LOG.
const vscode = require('vscode');
const fs = require('fs');

function log(msg) {
  const f = process.env.ATLAS_E2E_LOG;
  if (f) fs.appendFileSync(f, `${new Date().toISOString()} ${msg}\n`);
}

// ---------------------------------------------------------------------------
// Python helpers (original path)
// ---------------------------------------------------------------------------

async function findPythonRuntime(positron, interpreter) {
  for (let i = 0; i < 120 && !interpreter; i++) {
    // If no interpreter specified, any Python runtime will do.
    const rts = await positron.runtime.getRegisteredRuntimes();
    const rt = rts.find((r) => r.languageId === 'python');
    if (rt) return rt;
    await sleep(1000);
  }
  if (!interpreter) return null;
  for (let i = 0; i < 120; i++) {
    const rts = await positron.runtime.getRegisteredRuntimes();
    const rt = rts.find((r) => r.languageId === 'python' && r.runtimePath === interpreter);
    if (rt) return rt;
    await sleep(1000);
  }
  return null;
}

async function startPythonSession(positron, interpreter) {
  const runtime = await findPythonRuntime(positron, interpreter);
  if (!runtime) throw new Error('python runtime not found');
  log(`runtime ${runtime.runtimeId} ${runtime.runtimePath}`);

  let session;
  for (let attempt = 0; attempt < 5 && !session; attempt++) {
    let candidate;
    if (attempt === 0) {
      await positron.runtime.selectLanguageRuntime(runtime.runtimeId);
      for (let i = 0; i < 120 && !candidate; i++) {
        candidate = (await positron.runtime.getActiveSessions()).find(
          (s) => s.runtimeMetadata.runtimeId === runtime.runtimeId,
        );
        if (!candidate) await sleep(500);
      }
    } else {
      candidate = await positron.runtime.startLanguageRuntime(runtime.runtimeId, `Python (e2e ${attempt})`);
    }
    await sleep(6000);
    const alive =
      candidate &&
      (await positron.runtime.getActiveSessions()).some((s) => s.metadata.sessionId === candidate.metadata.sessionId);
    const state = alive && candidate.getRuntimeState ? await candidate.getRuntimeState() : undefined;
    log(`session ${candidate && candidate.metadata.sessionId} alive=${alive} state=${state}`);
    if (alive && state !== 'exited') session = candidate;
  }
  if (!session) throw new Error('no stable Python session');
  return session;
}

// ---------------------------------------------------------------------------
// R helpers
// ---------------------------------------------------------------------------

async function findArkRuntime(positron) {
  for (let i = 0; i < 120; i++) {
    const rts = await positron.runtime.getRegisteredRuntimes();
    const ark = rts.find((r) => r.languageId === 'r');
    if (ark) return ark;
    await sleep(1000);
  }
  return null;
}

async function startRSession(positron) {
  const runtime = await findArkRuntime(positron);
  if (!runtime) throw new Error('R runtime (ark) not found');
  log(`R runtime ${runtime.runtimeId} ${runtime.runtimePath}`);

  await positron.runtime.selectLanguageRuntime(runtime.runtimeId);
  for (let i = 0; i < 120; i++) {
    const sessions = await positron.runtime.getActiveSessions();
    const s = sessions.find((s) => s.runtimeMetadata.languageId === 'r');
    if (s) {
      await sleep(5000); // let R fully initialize
      const state = s.getRuntimeState ? await s.getRuntimeState() : 'unknown';
      log(`R session ${s.metadata.sessionId} state=${state}`);
      if (state !== 'exited') return s;
    }
    await sleep(1000);
  }
  throw new Error('no stable R session');
}

// ---------------------------------------------------------------------------
// Shared utility
// ---------------------------------------------------------------------------

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------------------------------------------------------------------------
// Polling helpers for scenario control files
// ---------------------------------------------------------------------------

/**
 * Install the run-cell poller for a scenario.
 * When ${e2eOut}/run-cell.json appears (written by a scenario writeFile step),
 * the poller reads it, deletes it, and executes req.code in the kernel session.
 * Works for both Python and R scenarios (uses langId instead of hardcoded 'python').
 * Runs for the lifetime of the Positron process.
 */
function startRunCellPoller(e2eOut, langId, sessionId, positron) {
  const runCellFile = `${e2eOut}/run-cell.json`;
  setInterval(async () => {
    if (!fs.existsSync(runCellFile)) return;
    let req;
    try {
      req = JSON.parse(fs.readFileSync(runCellFile, 'utf8'));
    } catch {
      return;
    }
    try {
      fs.unlinkSync(runCellFile);
    } catch {}
    if (req && req.code) {
      try {
        await positron.runtime.executeCode(
          langId,
          req.code,
          false,
          false,
          undefined,
          undefined,
          undefined,
          sessionId,
        );
        log(`run-cell done: ${req.code.slice(0, 60)}`);
      } catch (e) {
        log(`run-cell error: ${e}`);
      }
    }
  }, 300);
}

/**
 * Install the restart-session poller for a scenario.
 * When ${e2eOut}/restart-session.json appears, the poller calls
 * positron.runtime.restartSession(sessionId), waits until the session is idle,
 * then writes ${e2eOut}/restart-done.json so the scenario can wait for it.
 */
function startRestartSessionPoller(e2eOut, langId, sessionId, positron) {
  const restartFile = `${e2eOut}/restart-session.json`;
  const restartDoneFile = `${e2eOut}/restart-done.json`;
  setInterval(async () => {
    if (!fs.existsSync(restartFile)) return;
    try {
      fs.unlinkSync(restartFile);
    } catch {}
    log('restart-session: calling restartSession');
    try {
      await positron.runtime.restartSession(sessionId);
      log('restart-session: restart started, waiting for idle');
      // Wait until the session (or any same-language session) reaches idle state.
      for (let i = 0; i < 120; i++) {
        await sleep(500);
        const sessions = await positron.runtime.getActiveSessions();
        const s = sessions.find((x) => x.runtimeMetadata.languageId === langId);
        const state = s && s.getRuntimeState ? await s.getRuntimeState() : null;
        if (state === 'idle') break;
      }
      log('restart-session: session idle, writing restart-done.json');
      fs.writeFileSync(restartDoneFile, '1');
    } catch (e) {
      log(`restart-session error: ${e}`);
    }
  }, 300);
}

// ---------------------------------------------------------------------------
// After-reload path: re-run setup code in an existing session
// ---------------------------------------------------------------------------

async function afterReload(positron, sc) {
  const langId = sc.lang === 'r' ? 'r' : 'python';
  let session;
  for (let i = 0; i < 120 && !session; i++) {
    session = (await positron.runtime.getActiveSessions()).find((s) => s.runtimeMetadata.languageId === langId);
    if (!session) await sleep(500);
  }
  if (!session) throw new Error(`no ${langId} session after reload`);
  // Recreate the data only some time after the tab is restored (like rerunning a notebook later).
  if (sc.setupAfterReloadDelayMs) await sleep(sc.setupAfterReloadDelayMs);
  if (sc.setup) {
    await positron.runtime.executeCode(
      langId,
      sc.setup,
      false,
      false,
      undefined,
      undefined,
      undefined,
      session.metadata.sessionId,
    );
  }
  log('setup after reload done');
}

// ---------------------------------------------------------------------------
// activate
// ---------------------------------------------------------------------------

async function activate() {
  const file = process.env.ATLAS_E2E_SCENARIO;
  if (!file) return;
  const marker = `${process.env.ATLAS_E2E_LOG}.reloaded`;
  if (fs.existsSync(marker)) {
    log('after reload');
    try {
      const sc = JSON.parse(fs.readFileSync(file, 'utf8'));
      const positron = globalThis.acquirePositronApi?.();
      await afterReload(positron, sc);
    } catch (e) {
      log(`ERROR after reload: ${e}`);
    }
    return;
  }

  try {
    const sc = JSON.parse(fs.readFileSync(file, 'utf8'));
    const positron = globalThis.acquirePositronApi?.();
    if (!positron) throw new Error('no positron api');

    const isR = sc.lang === 'r';

    // E2E_OUT is the canonical variable; E2E_DIR is kept as a fallback alias for compatibility.
    const e2eOut = process.env.E2E_OUT || process.env.E2E_DIR || '/tmp/positron-atlas-e2e';

    // Clean stale control files from a previous run so pollers start fresh.
    for (const f of ['run-cell.json', 'restart-session.json', 'restart-done.json']) {
      try { fs.unlinkSync(`${e2eOut}/${f}`); } catch {}
    }

    // --- start the session ---
    let session;
    if (isR) {
      session = await startRSession(positron);
    } else {
      sc.interpreter = sc.interpreter || process.env.ATLAS_E2E_PYTHON;
      session = await startPythonSession(positron, sc.interpreter);
    }
    const langId = isR ? 'r' : 'python';
    const sessionId = session.metadata.sessionId;

    // --- run setup code ---
    if (sc.setup) {
      await positron.runtime.executeCode(langId, sc.setup, false, false, undefined, undefined, undefined, sessionId);
      log('setup done');
    }

    // --- Python API path ---
    if (sc.pythonApiCode) {
      const fullCode = sc.pythonApiCode;
      await positron.runtime.executeCode(langId, fullCode, false, false, undefined, undefined, undefined, sessionId);
      log('pythonApiCode done');
      startRunCellPoller(e2eOut, langId, sessionId, positron);
      startRestartSessionPoller(e2eOut, langId, sessionId, positron);
      log('READY');
      return;
    }

    // --- open Atlas ---
    if (sc.viaDataExplorer) {
      // Open the variable in Positron's Data Explorer, then use our toolbar command.
      const viewCmd = isR ? `View(${sc.variable})` : `%view ${sc.variable}`;
      await positron.runtime.executeCode(langId, viewCmd, false, false, undefined, undefined, undefined, sessionId);
      let label;
      for (let i = 0; i < 60; i++) {
        label = vscode.window.tabGroups.activeTabGroup.activeTab?.label;
        if (label && label.startsWith('Data:')) break;
        await sleep(500);
      }
      log(`data explorer tab: ${label}`);
      await sleep(1500);
      if (!sc.noOpen) {
        await vscode.commands.executeCommand('positronAtlas.openFromDataExplorer');
        log('opened atlas from data explorer');
      }
    } else if (sc.variable) {
      await vscode.commands.executeCommand('positronAtlas.openDataFrame', sc.variable);
      log('opened atlas');
    }

    if (sc.reloadAfterMs) {
      await sleep(sc.reloadAfterMs);
      if (sc.deleteBeforeReload) {
        // The restored tab then finds no variable: it has to wait for the setup to recreate it.
        const langId = sc.lang === 'r' ? 'r' : 'python';
        const code = langId === 'r' ? `rm(${sc.variable})` : `del ${sc.variable}`;
        const s = (await positron.runtime.getActiveSessions()).find((x) => x.runtimeMetadata.languageId === langId);
        await positron.runtime.executeCode(
          langId,
          code,
          false,
          false,
          undefined,
          undefined,
          undefined,
          s?.metadata.sessionId,
        );
        log(`deleted ${sc.variable} before reload`);
      }
      fs.writeFileSync(marker, '1');
      log('reloading window');
      await vscode.commands.executeCommand('workbench.action.reloadWindow');
      return;
    }

    // Install pollers for all non-reload scenarios so writeFile steps can
    // trigger kernel execution (run-cell) or session management (restart-session).
    startRunCellPoller(e2eOut, langId, sessionId, positron);
    startRestartSessionPoller(e2eOut, langId, sessionId, positron);
    log('READY');
  } catch (e) {
    const detail = e ? e.stack || e.message || JSON.stringify(e) : String(e);
    log(`ERROR ${detail}`);
  }
}

module.exports = { activate, deactivate() {} };
