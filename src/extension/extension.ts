import * as vscode from 'vscode';
import { getPositron, type PositronApi } from './positron';
import { AtlasPanel, VIEW_TYPE, type AtlasContext, type OpenTarget, readNavSettings } from './atlasPanel';
import { KernelBridge } from './kernelBridge';
import { pyStr } from './language/python';
import { python, r, matchLanguage } from './language/languages';
import { rStr } from './language/r';
import type { PanelState } from '../shared/protocol';
import type { ActionId } from '../webview/input/bindings';
import { isPlainName, parseDataExplorerTabLabel } from './tabLabel';
import { registerAtlasCommHandler } from './atlasComm';

export function activate(context: vscode.ExtensionContext): void {
  const log = vscode.window.createOutputChannel('Positron Atlas', { log: true });
  context.subscriptions.push(log);
  const positron = getPositron();
  const jobsRoot = vscode.Uri.joinPath(context.globalStorageUri, 'jobs');
  void sweepJobs(jobsRoot);

  const requirePositron = (): PositronApi | undefined => {
    if (!positron) {
      void vscode.window.showErrorMessage('Positron Atlas requires Positron (https://positron.posit.co).');
    }
    return positron;
  };
  const ctx = (p: PositronApi): AtlasContext => ({ extension: context, positron: p, log, jobsRoot });

  context.subscriptions.push(
    vscode.commands.registerCommand('positronAtlas.openFromDataExplorer', async () => {
      const p = requirePositron();
      if (!p) {
        return;
      }
      try {
        const target = await targetFromDataExplorer(p, ctx(p));
        if (target) {
          openAtlas(ctx(p), target);
        }
      } catch (e) {
        void vscode.window.showErrorMessage(`Atlas: ${e instanceof Error ? e.message : String(e)}`);
      }
    }),
    vscode.commands.registerCommand('positronAtlas.openDataFrame', async (variable?: string) => {
      const p = requirePositron();
      if (!p) {
        return;
      }
      try {
        const target = await pickDataFrame(p, ctx(p), typeof variable === 'string' ? variable : undefined);
        if (target) {
          openAtlas(ctx(p), target);
        }
      } catch (e) {
        void vscode.window.showErrorMessage(`Atlas: ${e instanceof Error ? e.message : String(e)}`);
      }
    }),
    vscode.commands.registerCommand('positronAtlas.openExample', async () => {
      const p = requirePositron();
      if (!p) {
        return;
      }
      try {
        await runOpenExample(p, ctx(p), context);
      } catch (e) {
        void vscode.window.showErrorMessage(`Atlas: ${e instanceof Error ? e.message : String(e)}`);
      }
    }),
    // ---- Navigation commands -------------------------------------------
    // Forwarded to the focused (or active) Atlas tab only.
    ...(
      [
        'view.reset',
        'view.zoomIn',
        'view.zoomOut',
        'view.panLeft',
        'view.panRight',
        'view.panUp',
        'view.panDown',
        'view.rotateLeft',
        'view.rotateRight',
        'view.resetRotation',
        'view.top',
        'view.front',
        'view.side',
        'view.toggle3D',
        'view.toggle3DOrtho',
        'view.toggleFullScreen',
        'view.showControls',
        'view.toggleGrid',
        'tool.pan',
        'tool.lasso',
        'tool.annotate',
        'tool.brush',
        'tool.shapes',
        'select.esc',
        'edit.undo',
        'edit.redo',
        'select.all',
        'select.clear',
        'brush.sizeUp',
        'brush.sizeDown',
        'shapes.order.front',
        'shapes.order.back',
        'animate.playPause',
      ] as ActionId[]
    ).map((actionId) =>
      vscode.commands.registerCommand(`positronAtlas.nav.${actionId}`, () => {
        const target = AtlasPanel.commandTarget();
        log.debug(`[keys] command nav.${actionId} -> ${target ? 'panel' : 'no target panel (dropped)'}`);
        target?.forwardCommand(actionId);
      }),
    ),
    // ---- Navigation preset quick pick (I4) --------------------------------
    vscode.commands.registerCommand('positronAtlas.navPreset', async () => {
      const PRESETS: Array<{ id: string; label: string; description: string }> = [
        {
          id: 'dataMap',
          label: 'Data map',
          description: 'scroll = zoom, left-drag = pan, right-drag = rotate (default)',
        },
        { id: 'molecular', label: 'Molecular', description: 'scroll = zoom, left-drag = pan/orbit, like PyMOL' },
        { id: 'cad', label: '3D / CAD', description: 'scroll = zoom, middle-drag = pan, left-drag = orbit' },
        { id: 'design', label: 'Design', description: 'Ctrl+scroll = zoom, Space+drag = pan, like Figma' },
      ];
      const current = vscode.workspace.getConfiguration('positronAtlas').get<string>('navigation.preset', 'dataMap');
      const items = PRESETS.map((p) => ({
        label: p.label,
        description: p.description,
        detail: p.id === current ? '$(check) current' : undefined,
        picked: p.id === current,
        id: p.id,
      }));
      const pick = await vscode.window.showQuickPick(items, {
        title: 'Atlas: Navigation preset',
        placeHolder: 'Choose a navigation preset',
      });
      if (pick) {
        await vscode.workspace
          .getConfiguration('positronAtlas')
          .update('navigation.preset', pick.id, vscode.ConfigurationTarget.Global);
      }
    }),
    // ---- Configuration change listener ----------------------------------
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('positronAtlas.navigation')) {
        const nav = readNavSettings();
        for (const panel of AtlasPanel.getAll()) {
          panel.postNavSettings(nav);
        }
      }
    }),
    vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
      async deserializeWebviewPanel(panel: vscode.WebviewPanel, state: PanelState | undefined) {
        log.info(`restoring Atlas tab: ${JSON.stringify({ variable: state?.variable, sessionId: state?.sessionId })}`);
        if (!positron || !state?.variable) {
          panel.dispose();
          return;
        }
        // The session may be gone after a restart; fall back to the foreground Python session.
        let sessionId = state.sessionId;
        const existing = await positron.runtime.getSession(sessionId).then(
          (s) => s,
          () => undefined,
        );
        if (!existing) {
          const fg = await foregroundSession(positron);
          if (fg) {
            sessionId = fg.sessionId;
          }
        }
        AtlasPanel.revive(ctx(positron), panel, { ...state, sessionId });
      },
    }),
    { dispose: () => AtlasPanel.disposeAll() },
    // Register the Positron comm client handler for 'positron.atlas'.
    // Safe to skip when Positron is not available (plain VS Code).
    ...(positron ? [registerAtlasCommHandler(ctx(positron))] : []),
    // Auto-load the kernel helper for every Python session so that
    // `import positron_atlas` works without the user calling atlas.open() first.
    // Also pre-loads the R helper when an R session becomes foreground so it is
    // ready when the user opens a data frame.
    // This listener must be registered at startup — the "onStartupFinished"
    // activationEvent in package.json keeps the extension active so it fires
    // for new sessions before the user opens any Atlas panel.
    ...(positron
      ? [
          positron.runtime.onDidChangeForegroundSession(async (sessionId) => {
            if (!sessionId) return;
            try {
              const session = await positron.runtime.getSession(sessionId);
              if (session && matchLanguage(session.runtimeMetadata)) {
                await autoLoadHelper(ctx(positron), sessionId);
              }
            } catch {
              // session may have disappeared; ignore
            }
          }),
        ]
      : []),
  );
  // Load the helper for all supported sessions that are already running.
  if (positron) {
    void positron.runtime.getActiveSessions().then(
      async (sessions) => {
        for (const s of sessions) {
          if (matchLanguage(s.runtimeMetadata)) {
            await autoLoadHelper(ctx(positron), s.metadata.sessionId);
          }
        }
      },
      () => undefined,
    );
  }
}

export function deactivate(): void {}

/** Load the kernel helper silently for a Python session (best-effort).
 *
 * If the session is not yet idle (e.g. still starting), waits for the
 * `idle` or `ready` state via `onDidChangeRuntimeState` before loading.
 */
async function autoLoadHelper(ctx: AtlasContext, sessionId: string): Promise<void> {
  // Determine which language this session speaks.
  let language = python;
  try {
    const session = await ctx.positron.runtime.getSession(sessionId);
    if (session) {
      const lang = matchLanguage(session.runtimeMetadata);
      if (lang) language = lang;
    }
  } catch {
    /* fall back to Python */
  }
  const bridge = bridgeFor(ctx, sessionId, language);
  const doLoad = async (): Promise<void> => {
    try {
      await bridge.ensureLoaded();
      ctx.log.info(`Atlas helper loaded for session ${sessionId}`);
    } catch (e) {
      ctx.log.warn(`Atlas helper auto-load failed for session ${sessionId}: ${String(e)}`);
    }
  };

  // Retrieve the session to inspect its state.
  let session: Awaited<ReturnType<typeof ctx.positron.runtime.getSession>>;
  try {
    session = await ctx.positron.runtime.getSession(sessionId);
  } catch {
    return;
  }
  if (!session) return;

  const state = session.getRuntimeState?.() ?? 'unknown';
  if (state === 'idle' || state === 'ready') {
    // Session already running — load immediately.
    await doLoad();
  } else if (session.onDidChangeRuntimeState) {
    // Session is still starting; wait for it to become idle.
    await new Promise<void>((resolve) => {
      const disposable = session!.onDidChangeRuntimeState!(async (s: string) => {
        if (s === 'idle' || s === 'ready') {
          disposable.dispose();
          await doLoad();
          resolve();
        }
      });
      // Safety timeout: load anyway after 30 s even if we never see idle.
      setTimeout(() => {
        disposable.dispose();
        void doLoad().then(resolve);
      }, 30_000);
    });
  } else {
    // No state listener available; fall back to a short delay then try.
    await new Promise<void>((r) => setTimeout(r, 3000));
    await doLoad();
  }
}

/** Single entry point used by every UI affordance. */
export function openAtlas(ctx: AtlasContext, target: OpenTarget): AtlasPanel {
  return AtlasPanel.create(ctx, target);
}

/** Find the foreground session if it's a supported language (Python or R); fall back to any supported session. */
async function foregroundSession(p: PositronApi): Promise<{ sessionId: string; languageId: string } | undefined> {
  const fg = await p.runtime.getForegroundSession();
  if (fg) {
    const lang = matchLanguage(fg.runtimeMetadata);
    if (lang) return { sessionId: fg.metadata.sessionId, languageId: lang.id };
  }
  const sessions = await p.runtime.getActiveSessions();
  for (const s of sessions) {
    const lang = matchLanguage(s.runtimeMetadata);
    if (lang) return { sessionId: s.metadata.sessionId, languageId: lang.id };
  }
  return undefined;
}

/** Find the foreground Python session; fall back to any Python session. */
async function foregroundPython(p: PositronApi): Promise<{ sessionId: string; languageId: string } | undefined> {
  const fg = await p.runtime.getForegroundSession();
  if (fg && python.matchesSession(fg.runtimeMetadata)) {
    return { sessionId: fg.metadata.sessionId, languageId: python.id };
  }
  const sessions = await p.runtime.getActiveSessions();
  const py = sessions.find((s) => python.matchesSession(s.runtimeMetadata));
  return py ? { sessionId: py.metadata.sessionId, languageId: python.id } : undefined;
}

function bridgeFor(ctx: AtlasContext, sessionId: string, language = python): KernelBridge {
  const modulePath = language.helperPath(ctx.extension.extensionUri);
  const version = String(ctx.extension.extension.packageJSON.version ?? '0.0.0');
  return new KernelBridge(ctx.positron, sessionId, language, modulePath, version, ctx.log);
}

interface FrameInfo {
  name: string;
  kind: string;
  shape: [number, number] | null;
}

/** Typed shim for the Data Explorer API available in newer Positron builds. */
interface DataExplorerContext {
  displayName?: string;
  source?: { sessionId?: string; fileUri?: string; connectionName?: string };
}
interface PositronWithDataExplorer {
  dataExplorer?: {
    getContext?(): Promise<DataExplorerContext | null>;
  };
}

async function listFrames(ctx: AtlasContext, sessionId: string, language = python): Promise<FrameInfo[]> {
  const res = await bridgeFor(ctx, sessionId, language).call<{ frames: FrameInfo[] }>('list_frames');
  return res.frames;
}

async function targetFromDataExplorer(p: PositronApi, ctx: AtlasContext): Promise<OpenTarget | undefined> {
  let variable: string | undefined;
  let sessionId: string | undefined;
  // Newer Positron builds expose the active Data Explorer's context directly.
  const de = (p as unknown as PositronWithDataExplorer).dataExplorer;
  if (typeof de?.getContext === 'function') {
    const c = await de.getContext();
    if (c) {
      variable = c.displayName;
      sessionId = c.source?.sessionId;
      if (!sessionId && (c.source?.fileUri || c.source?.connectionName)) {
        throw new Error('Atlas works with DataFrames in a Python or R session, not with files or connections.');
      }
    }
  }
  if (!variable) {
    variable = parseDataExplorerTabLabel(vscode.window.tabGroups.activeTabGroup.activeTab?.label);
  }
  if (!variable) {
    return pickDataFrame(p, ctx);
  }
  if (!isPlainName(variable)) {
    // Display names may be expressions or file names; never evaluate those implicitly.
    throw new Error(`"${variable}" is not a variable name. Use "Atlas: Open DataFrame…" to enter an expression.`);
  }
  if (sessionId) {
    const s = await p.runtime.getSession(sessionId);
    const lang = s ? matchLanguage(s.runtimeMetadata) : undefined;
    if (s && !lang) {
      throw new Error(`Atlas supports Python and R sessions (this is ${s.runtimeMetadata.languageName}).`);
    }
    return { variable, sessionId, languageId: (lang ?? python).id };
  }
  // Older builds: find the foreground supported session that has this variable.
  const fg = await foregroundSession(p);
  const sessions = (await p.runtime.getActiveSessions()).filter((s) => matchLanguage(s.runtimeMetadata));
  const candidateIds = [
    ...new Set([fg?.sessionId, ...sessions.map((s) => s.metadata.sessionId)].filter(Boolean) as string[]),
  ];
  for (const id of candidateIds) {
    try {
      const session = await p.runtime.getSession(id);
      const lang = session ? (matchLanguage(session.runtimeMetadata) ?? python) : python;
      const frames = await listFrames(ctx, id, lang);
      if (frames.some((f) => f.name === variable)) {
        return { variable, sessionId: id, languageId: lang.id };
      }
    } catch (e) {
      ctx.log.warn(`list_frames failed in session ${id}: ${String(e)}`);
    }
  }
  if (fg) {
    // Could be an expression; let describe() decide.
    return { variable, sessionId: fg.sessionId, languageId: fg.languageId };
  }
  throw new Error('No running Python or R session found.');
}

async function pickDataFrame(p: PositronApi, ctx: AtlasContext, preset?: string): Promise<OpenTarget | undefined> {
  const fg = await foregroundSession(p);
  if (!fg) {
    throw new Error('Start a Python or R console first.');
  }
  if (preset) {
    return { variable: preset, sessionId: fg.sessionId, languageId: fg.languageId };
  }
  const session = await p.runtime.getSession(fg.sessionId).then(
    (s) => s,
    () => undefined,
  );
  const lang = session ? (matchLanguage(session.runtimeMetadata) ?? python) : python;
  const frames = await listFrames(ctx, fg.sessionId, lang);
  const editor = vscode.window.activeTextEditor;
  let wordAtCursor: string | undefined;
  if (editor) {
    const sel = editor.selection;
    const range = sel.isEmpty ? editor.document.getWordRangeAtPosition(sel.active) : sel;
    wordAtCursor = range ? editor.document.getText(range) : undefined;
  }
  type Item = vscode.QuickPickItem & { variable?: string; custom?: boolean };
  const langLabel =
    lang.id === 'r' ? 'data.frame / tibble / data.table / matrix' : 'pandas / polars DataFrame or NumPy array';
  const items: Item[] = frames
    .filter((f) => f.kind !== 'polars-lazy')
    .map((f) => ({
      label: f.name,
      description: `${f.kind} ${f.shape ? `${f.shape[0].toLocaleString()} × ${f.shape[1].toLocaleString()}` : ''}`,
      variable: f.name,
      picked: f.name === wordAtCursor,
    }));
  items.sort((a, b) => Number(b.picked) - Number(a.picked));
  items.push({ label: '$(edit) Enter an expression…', custom: true, alwaysShow: true });
  const pick = await vscode.window.showQuickPick(items, {
    title: 'Atlas: Open DataFrame',
    placeHolder: `Select a ${langLabel}`,
  });
  if (!pick) {
    return undefined;
  }
  let variable = pick.variable;
  if (pick.custom) {
    const prompt =
      lang.id === 'r'
        ? 'R expression that evaluates to a data frame or matrix (e.g. df, df$sub, mat)'
        : 'Python expression that evaluates to a DataFrame or NumPy array';
    variable = await vscode.window.showInputBox({ prompt, value: wordAtCursor });
  }
  return variable ? { variable, sessionId: fg.sessionId, languageId: fg.languageId } : undefined;
}

// ---------------------------------------------------------------------------
// "Atlas: Open example" command helpers
// ---------------------------------------------------------------------------

/** Metadata for one example dataset shown in the quick pick. */
interface ExampleEntry {
  id: string;
  label: string;
  description: string;
  /** Language of the example: 'python' (default) or 'r'. */
  lang?: 'python' | 'r';
}

/**
 * Example datasets available via "Atlas: Open example".
 * Python examples keep in sync with python/positron_atlas_examples.py.
 * R examples use examples/r/positron_atlas_examples.R.
 */
const EXAMPLES: ExampleEntry[] = [
  { id: 'mnist', label: 'MNIST — handwritten digits', description: '70,000 rows × 784 pixels  |  ~11 MB download' },
  {
    id: 'fashion',
    label: 'Fashion MNIST — clothing images',
    description: '70,000 rows × 784 pixels  |  ~11 MB download',
  },
  { id: 'covtype', label: 'Forest Cover Type', description: '581,012 rows × 10 features  |  ~11 MB download' },
  // R examples — available only when an R session is foreground
  {
    id: 'r_synthetic',
    label: 'Synthetic clusters (R)',
    description: '50,000 rows × 20 features  |  generated from base R',
    lang: 'r',
  },
  {
    id: 'r_covtype',
    label: 'Forest Cover Type (R)',
    description: '581,012 rows × 10 features  |  ~11 MB download',
    lang: 'r',
  },
];

/**
 * Build the Python code that loads one example into the user's namespace.
 * Loads positron_atlas_examples.py by path (same approach as the kernel helper),
 * calls load_example(id) and assigns the result to a variable named after the id.
 * Cleanup names (_u, _s, _m) are prefixed to avoid colliding with user variables.
 */
function buildPythonExampleCode(modulePath: string, exampleId: string): string {
  const lines = [
    'import importlib.util as _u',
    `_s = _u.spec_from_file_location("_positron_atlas_examples", ${pyStr(modulePath)})`,
    '_m = _u.module_from_spec(_s)',
    '_s.loader.exec_module(_m)',
    `${exampleId} = _m.load_example(${pyStr(exampleId)})`,
    'del _u, _s, _m',
  ];
  return lines.join('\n');
}

/**
 * Build the R code that loads one example into the user's global environment.
 * Sources examples/r/positron_atlas_examples.R into a private env, then calls
 * load_example(id) and assigns the result to a variable named after the id.
 */
function buildRExampleCode(modulePath: string, exampleId: string): string {
  const lines = [
    `local({`,
    `  .e <- new.env(parent = baseenv())`,
    `  source(${rStr(modulePath)}, local = .e)`,
    `  ${exampleId} <<- .e$load_example(${rStr(exampleId)})`,
    `  invisible(NULL)`,
    `})`,
  ];
  return lines.join('\n');
}

async function runOpenExample(p: PositronApi, ctx: AtlasContext, extensionCtx: vscode.ExtensionContext): Promise<void> {
  // Determine the foreground session language so we can filter examples.
  const fgPy = await foregroundPython(p);
  const fgR = await (async () => {
    const fg = await p.runtime.getForegroundSession();
    if (fg && r.matchesSession(fg.runtimeMetadata)) return { sessionId: fg.metadata.sessionId };
    const sessions = await p.runtime.getActiveSessions();
    const rs = sessions.find((s) => r.matchesSession(s.runtimeMetadata));
    return rs ? { sessionId: rs.metadata.sessionId } : undefined;
  })();

  // Show only examples matching the available sessions.
  const visibleExamples = EXAMPLES.filter((ex) => {
    if (!ex.lang || ex.lang === 'python') return !!fgPy;
    return ex.lang === 'r' && !!fgR;
  });

  if (visibleExamples.length === 0) {
    throw new Error('Start a Python or R console first.');
  }

  const items = visibleExamples.map((ex) => ({
    label: ex.label,
    description: ex.description,
    _id: ex.id,
    _lang: ex.lang ?? 'python',
  }));
  const pick = await vscode.window.showQuickPick(items, {
    title: 'Atlas: Open example',
    placeHolder: 'Select an example dataset to download and open',
  });
  if (!pick) {
    return;
  }

  const exampleId = pick._id;

  if (pick._lang === 'r') {
    if (!fgR) throw new Error('Start an R console first.');
    const rExamplesPath = vscode.Uri.joinPath(
      extensionCtx.extensionUri,
      'examples',
      'r',
      'positron_atlas_examples.R',
    ).fsPath;
    const code = buildRExampleCode(rExamplesPath, exampleId);
    await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: `Atlas: loading ${pick.label}…`, cancellable: false },
      async () => {
        await p.runtime.executeCode(r.id, code, false, false, undefined, undefined, undefined, fgR.sessionId);
      },
    );
    openAtlas(ctx, { variable: exampleId, sessionId: fgR.sessionId, languageId: r.id });
    return;
  }

  if (!fgPy) throw new Error('Start a Python console first.');
  const examplesPath = vscode.Uri.joinPath(extensionCtx.extensionUri, 'python', 'positron_atlas_examples.py').fsPath;
  const code = buildPythonExampleCode(examplesPath, exampleId);

  await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Atlas: loading ${pick.label}…`, cancellable: false },
    async () => {
      await p.runtime.executeCode(python.id, code, false, false, undefined, undefined, undefined, fgPy.sessionId);
    },
  );
  openAtlas(ctx, { variable: exampleId, sessionId: fgPy.sessionId, languageId: python.id });
}

async function sweepJobs(root: vscode.Uri): Promise<void> {
  // Remove job directories left behind by previous windows (older than a day).
  try {
    const fs = await import('node:fs/promises');
    const entries = await fs.readdir(root.fsPath, { withFileTypes: true });
    const cutoff = Date.now() - 24 * 3600 * 1000;
    for (const e of entries) {
      const p = vscode.Uri.joinPath(root, e.name).fsPath;
      const st = await fs.stat(p);
      if (st.mtimeMs < cutoff) {
        await fs.rm(p, { recursive: true, force: true });
      }
    }
  } catch {
    // root may not exist yet
  }
}
