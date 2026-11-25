// R spike helper extension v2: starts an R session and runs probes.
// Writes results to files in process.env.R_SPIKE_OUT (default /tmp/r-spike).
// Writes "READY" or "ERROR ..." to process.env.R_SPIKE_LOG.
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');

const OUT = process.env.R_SPIKE_OUT || '/tmp/r-spike';
const LOG = process.env.R_SPIKE_LOG || '/tmp/r-spike/log.txt';

function log(msg) {
  if (LOG) fs.appendFileSync(LOG, `${new Date().toISOString()} ${msg}\n`);
  console.log(msg);
}

function write(name, data) {
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, name), typeof data === 'string' ? data : JSON.stringify(data, null, 2));
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function findArkRuntime(positron) {
  for (let i = 0; i < 120; i++) {
    const rts = await positron.runtime.getRegisteredRuntimes();
    const ark = rts.find(r => r.languageId === 'r');
    if (ark) return ark;
    await sleep(1000);
  }
  return null;
}

async function startRSession(positron, runtime) {
  await positron.runtime.selectLanguageRuntime(runtime.runtimeId);
  for (let i = 0; i < 120; i++) {
    const sessions = await positron.runtime.getActiveSessions();
    const s = sessions.find(s => s.runtimeMetadata.languageId === 'r');
    if (s) {
      await sleep(5000);  // let R fully initialize
      return s;
    }
    await sleep(1000);
  }
  return null;
}

async function evalR(positron, sessionId, code, label) {
  try {
    const res = await positron.runtime.evaluateCode('r', code, undefined, sessionId);
    return { label, code, result: res.result, output: res.output, error: null, resKeys: Object.keys(res) };
  } catch (e) {
    return { label, code, result: null, output: null, error: String(e), errorType: typeof e, errorKeys: e && typeof e === 'object' ? Object.keys(e) : [] };
  }
}

async function runProbes(positron, session) {
  const sid = session.metadata.sessionId;
  const results = {};

  // --- Q1: Return shape detail ---
  log('probe Q1: return shape');
  results.q1_char = await evalR(positron, sid, '"hello world"', 'char');
  results.q1_number = await evalR(positron, sid, '42L', 'int');
  results.q1_float = await evalR(positron, sid, '3.14', 'float');
  results.q1_null = await evalR(positron, sid, 'NULL', 'null');
  results.q1_bool = await evalR(positron, sid, 'TRUE', 'bool');
  results.q1_vector = await evalR(positron, sid, 'c(1,2,3)', 'vector');
  results.q1_named_list = await evalR(positron, sid, 'list(a=1, b="x")', 'named_list');
  results.q1_json_string = await evalR(positron, sid, 'jsonlite::toJSON(list(ok=TRUE), auto_unbox=TRUE)', 'json_string');

  // NA values - careful probing
  results.q1_na_bare = await evalR(positron, sid, 'NA', 'na_bare');
  results.q1_na_integer = await evalR(positron, sid, 'NA_integer_', 'na_integer');
  results.q1_na_char = await evalR(positron, sid, 'NA_character_', 'na_char');
  results.q1_na_as_null = await evalR(positron, sid,
    'if (is.na(NA_character_)) NULL else NA_character_', 'na_as_null');
  // Helper always returns JSON strings - NA issue doesn't apply
  results.q1_json_with_na = await evalR(positron, sid,
    'jsonlite::toJSON(list(ok=TRUE, val=NA_character_), null="null", na="null")',
    'json_with_na');

  // --- Q1: Silence and blocking ---
  log('probe Q1: silence/blocking');
  results.q1_silent_arith = await evalR(positron, sid, '1 + 1', 'silent_arith');
  results.q1_cat_output = await evalR(positron, sid, 'cat("hello\\n")', 'cat_output');
  results.q1_message = await evalR(positron, sid, 'message("info msg")', 'message');
  results.q1_warning = await evalR(positron, sid, 'warning("warn msg")', 'warning');
  results.q1_error = await evalR(positron, sid, 'stop("test error")', 'error');
  // History: check if the expression appears in R's history
  results.q1_history = await evalR(positron, sid,
    'tail(utils::history(), 3)',  // check history - may not be supported
    'history_check');

  // Blocking: start a 2-second sleep, then immediately try to evaluate something
  // If evaluateCode blocks, the second call would wait
  log('probe Q1: blocking behavior');
  const t0 = Date.now();
  const sleepPromise = positron.runtime.evaluateCode('r', 'Sys.sleep(2); "slept"', undefined, sid);
  const quickPromise = positron.runtime.evaluateCode('r', '"quick"', undefined, sid);
  const [sleepRes, quickRes] = await Promise.all([sleepPromise, quickPromise]);
  const elapsed = Date.now() - t0;
  results.q1_blocking = {
    sleepResult: sleepRes.result,
    quickResult: quickRes.result,
    totalElapsedMs: elapsed,
    note: elapsed > 3000 ? 'SERIAL (blocking)' : elapsed > 1500 ? 'PARALLEL or quasi-serial' : 'FAST (unexpected)',
  };

  // --- Q2: Bootstrap loading ---
  log('probe Q2: bootstrap');
  const bootstrapCode = [
    'local({',
    '  priv <- new.env(parent=baseenv())',
    '  priv$HELPER_VERSION <- "0.1.0"',
    '  priv$ping <- function() \'{"ok":true,"pong":true}\'',
    '  options(.positron_atlas_env = priv)',
    '  invisible(NULL)',
    '})',
  ].join('\n');
  results.q2_bootstrap = await evalR(positron, sid, bootstrapCode, 'bootstrap');
  results.q2_globalenv_clean = await evalR(positron, sid, 'paste(ls(), collapse=",")', 'ls_global');
  results.q2_ping = await evalR(positron, sid, 'getOption(".positron_atlas_env")$ping()', 'ping');
  results.q2_version = await evalR(positron, sid, 'getOption(".positron_atlas_env")$HELPER_VERSION', 'version');

  // --- Q4: dataExplorer.getContext ---
  log('probe Q4: dataExplorer context');
  await evalR(positron, sid,
    'spike_df <- data.frame(x=1:5, y=c(1.1,2.2,3.3,4.4,5.5), group=c("a","b","a","b","a"), stringsAsFactors=FALSE)',
    'create_df');
  await sleep(500);

  // Open in Data Explorer via View()
  const viewResult = await evalR(positron, sid, 'View(spike_df)', 'view_df');
  results.q4_view_result = viewResult;
  await sleep(3000);  // wait for Data Explorer to open

  // Try to get context from data explorer API
  let deContext = null;
  try {
    const de = (positron).dataExplorer;
    if (typeof de?.getContext === 'function') {
      deContext = await de.getContext();
      results.q4_de_context = {
        hasContext: !!deContext,
        displayName: deContext?.displayName,
        sourceSessionId: deContext?.source?.sessionId,
        sourceLanguage: deContext?.source?.languageId,
        contextKeys: deContext ? Object.keys(deContext) : [],
        sourceKeys: deContext?.source ? Object.keys(deContext.source) : [],
      };
    } else {
      results.q4_de_context = { error: 'dataExplorer.getContext not available', de: typeof de };
    }
  } catch (e) {
    results.q4_de_context = { error: String(e) };
  }

  // Also check the tab label
  const activeTab = vscode.window.tabGroups.activeTabGroup.activeTab;
  results.q4_active_tab = { label: activeTab?.label };

  // Try the Variable Explorer (inspect) approach
  results.q4_inspect = await evalR(positron, sid,
    'tryCatch(ls.str(globalenv()), error=function(e) paste("ls.str error:", conditionMessage(e)))',
    'ls_str_global');

  // --- Q7: View() - confirm Data Explorer opened ---
  log('probe Q7: View() confirmation');
  // Check if any tab with data explorer is open
  const allTabs = vscode.window.tabGroups.all.flatMap(g => g.tabs).map(t => ({ label: t.label, isActive: t.isActive }));
  results.q7_tabs = allTabs;
  results.q7_view_df = await evalR(positron, sid, 'View(spike_df)', 'view_spike');
  await sleep(2000);
  const allTabs2 = vscode.window.tabGroups.all.flatMap(g => g.tabs).map(t => ({ label: t.label, isActive: t.isActive }));
  results.q7_tabs_after_view = allTabs2;

  // --- Q8: Comms ---
  log('probe Q8: comms');
  // Inspect available R namespaces for comm support
  results.q8_loaded_namespaces = await evalR(positron, sid,
    'paste(loadedNamespaces(), collapse=",")', 'loaded_ns');
  // Check ark-specific symbols
  results.q8_ark_check = await evalR(positron, sid,
    'tryCatch(paste(ls(asNamespace("ark")), collapse=","), error=function(e) paste("no ark ns:", conditionMessage(e)))',
    'ark_ns');
  // Check if there's a .ps.rpc function (positron RPC)
  results.q8_ps_symbols = await evalR(positron, sid,
    'tryCatch({nms <- ls(globalenv()); paste(grep("^\\\\.", nms, value=TRUE), collapse=",")}, error=function(e) "")',
    'hidden_global');
  // Check environment names (search path includes ark-injected envs?)
  results.q8_search_path = await evalR(positron, sid,
    'paste(search(), collapse=",")', 'search_path');
  // Check environment for .PositronApi or similar
  results.q8_positron_api = await evalR(positron, sid,
    'tryCatch(ls(.PositronEnv), error=function(e) paste("no .PositronEnv:", conditionMessage(e)))',
    'positron_env');
  // Look for comm functions in all loaded packages
  results.q8_comm_grep = await evalR(positron, sid,
    'tryCatch({pkgs <- loadedNamespaces(); fns <- unlist(lapply(pkgs, function(p) { e <- tryCatch(asNamespace(p), error=function(x) NULL); if (is.null(e)) return(NULL); grep("comm|Comm|rpc|Rpc", ls(e), value=TRUE, ignore.case=TRUE) })); paste(fns, collapse=",")}, error=function(e) paste("error:", conditionMessage(e)))',
    'comm_fns');

  write('probe-results.json', results);
  log('all probes done');
  return results;
}

async function activate() {
  const file = process.env.R_SPIKE_PROBE;
  if (!file) return;

  fs.mkdirSync(OUT, { recursive: true });

  try {
    const positron = globalThis.acquirePositronApi?.();
    if (!positron) throw new Error('no positron api');

    log('finding ark R runtime...');
    const runtime = await findArkRuntime(positron);
    if (!runtime) throw new Error('no R runtime (ark) found');
    log(`found R runtime: ${runtime.runtimeId} ${runtime.runtimePath}`);
    write('runtime.json', {
      runtimeId: runtime.runtimeId,
      runtimePath: runtime.runtimePath,
      languageId: runtime.languageId,
      runtimeName: runtime.runtimeName,
      runtimeVersion: runtime.runtimeVersion,
    });

    log('starting R session...');
    const session = await startRSession(positron, runtime);
    if (!session) throw new Error('no R session started');
    log(`R session: ${session.metadata.sessionId}`);
    write('session.json', {
      sessionId: session.metadata.sessionId,
      languageId: session.runtimeMetadata.languageId,
      languageName: session.runtimeMetadata.languageName,
      runtimePath: session.runtimeMetadata.runtimePath,
    });

    await runProbes(positron, session);
    log('READY');
  } catch (e) {
    const detail = e ? (e.stack || e.message || JSON.stringify(e)) : String(e);
    log(`ERROR ${detail}`);
    write('error.json', { error: detail });
  }
}

module.exports = { activate, deactivate() {} };
