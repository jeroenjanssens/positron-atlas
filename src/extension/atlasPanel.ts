import { webviewCsp } from '../shared/csp';
import { classifyErrorKind, isStaleJobError } from '../shared/errorKind';
import * as vscode from 'vscode';
import { pickSession, rankSessions } from './sessionPick';
import { isPlainName } from './tabLabel';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import { KernelBridge, KernelError } from './kernelBridge';
import { findLanguage, python } from './language/languages';
import type { PositronApi } from './positron';
import type { RuntimeClientInstance } from '@posit-dev/positron';
import { bytesFromPayload } from './binaryUtil';
import type {
  DescribeResult,
  FileRef,
  JobStatus,
  NavigationSettings,
  PanelState,
  ToHost,
  ToWebview,
} from '../shared/protocol';
import { FontManager } from './fonts';
import type { ImageResolver } from './images';
import { readSettings, readNavSettings, readUserKeybindings } from './settings';
import type { PanelCtx, HandlerMap, AtlasCtxLike, FontManagerLike } from './panel/ctx';
// Handler sub-modules
import { handlePrepare, handleEstimate, handleProject, handleExact, handleAnchorUmap } from './panel/projection';
import {
  handlePrepareOverlay,
  handleProjectOverlay,
  handleRemoveOverlay,
  handleOverlayRows,
  handleSymbolCodes,
  handleDescribeOverlay,
  handleSearchOverlay,
  handleHistValuesOverlay,
} from './panel/overlays';
import {
  handleSavePng,
  handleSaveVideo,
  handleExportDataMapPlot,
  handleExportHtml,
  handleExportHtmlReady,
  handleApiReply,
} from './panel/exports';
import { handleSelectionFrame, handleCompareSelection, handleSelectionChanged } from './panel/selection';
import {
  handleColors,
  handleLabelCodes,
  handleSizes,
  handleHistValues,
  handleHistogram,
  handleRow,
  handleRows,
  handleTexts,
  handleSearch,
  handleWriteLabels,
  handleDescribeGroups,
  handleAddCoordinates,
  handleImage,
  handleOpenLink,
  handleOpenCommand,
  handleOpenDataFrame,
  handleCancel,
  handleState,
  handleLog,
  handleCopyText,
  handleHintSeen,
  handleCpuEngineSuggest,
  handleFontRequest,
  handleFontCatalog,
  handleFullscreen,
  handleWebviewFocused,
  handleWebviewBlurred,
  handleNavPresetChanged,
  handleAnnotateToolChanged,
  handleAnimatingChanged,
  handleTimeValues,
  handleTracks,
  handleNeighbors,
  handleSortRows,
} from './panel/misc';

export const VIEW_TYPE = 'positronAtlas.view';

export interface AtlasContext {
  extension: vscode.ExtensionContext;
  positron: PositronApi;
  log: vscode.LogOutputChannel;
  jobsRoot: vscode.Uri;
}

export interface OpenTarget {
  variable: string;
  sessionId: string;
  languageId: string;
}

// Re-export settings helpers — extension.ts and tests import from here.
export { readSettings, readNavSettings, parseJsonc, readUserKeybindings } from './settings';

/** One editor tab showing one DataFrame. */
export class AtlasPanel implements PanelCtx {
  private static readonly panels = new Set<AtlasPanel>();
  /** The panel whose webview has keyboard focus. */
  private static focused: AtlasPanel | undefined;

  // ---- PanelCtx — fields accessed by handler sub-modules ----------------------
  readonly bridge: KernelBridge;
  readonly jobDir: vscode.Uri;
  readonly fontManager: FontManagerLike;
  jobId: string | undefined;
  projectionCurrent = false;
  anchorXYPath: string | undefined;
  imagePermission: 'always' | 'never' | 'ask' = 'ask';
  imageResolver: ImageResolver | undefined;
  pendingExportUri: vscode.Uri | undefined;
  pendingSaveHtmlCmdId: string | undefined;
  pendingSaveHtmlPath: string | undefined;
  commClient: RuntimeClientInstance | undefined;
  commApiDir = '';
  pendingCommCmds = new Map<string, { name: string; args: Record<string, unknown> }>();

  // ---- Private fields ---------------------------------------------------------
  private fileVersion = 0;
  private disposed = false;
  /** The session restarted since the current job was created (see watchSession). */
  private restartedSinceJob = false;
  private watchedSession: string | undefined;
  private sessionStateSub: vscode.Disposable | undefined;
  /** Set while the tab waits for its variable to be (re)defined in a session. */
  private waiting: vscode.Disposable | undefined;
  private busy: vscode.CancellationTokenSource | undefined;
  private _state: PanelState;
  private readonly _panel: vscode.WebviewPanel;
  private readonly _ctx: AtlasContext;
  private readonly _handlers: HandlerMap;

  // ---- PanelCtx getters -------------------------------------------------------
  get state(): PanelState {
    return this._state;
  }
  get atlasCtx(): AtlasCtxLike {
    return this._ctx;
  }
  get panel(): vscode.WebviewPanel {
    return this._panel;
  }
  get panelWebview(): vscode.Webview {
    return this._panel.webview;
  }

  // ---- Factory methods --------------------------------------------------------

  static create(ctx: AtlasContext, target: OpenTarget): AtlasPanel {
    const fontManager = new FontManager(ctx.extension, ctx.log);
    const panel = vscode.window.createWebviewPanel(VIEW_TYPE, `Atlas: ${target.variable}`, vscode.ViewColumn.Active, {
      enableScripts: true,
      retainContextWhenHidden: true,
      localResourceRoots: [
        vscode.Uri.joinPath(ctx.extension.extensionUri, 'dist'),
        vscode.Uri.joinPath(ctx.extension.extensionUri, 'media', 'fonts'),
        ctx.jobsRoot,
        fontManager.localResourceRoot,
      ],
    });
    return new AtlasPanel(ctx, panel, { ...target }, fontManager);
  }

  static revive(ctx: AtlasContext, panel: vscode.WebviewPanel, state: PanelState): AtlasPanel {
    const fontManager = new FontManager(ctx.extension, ctx.log);
    panel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(ctx.extension.extensionUri, 'dist'),
        vscode.Uri.joinPath(ctx.extension.extensionUri, 'media', 'fonts'),
        ctx.jobsRoot,
        fontManager.localResourceRoot,
      ],
    };
    return new AtlasPanel(ctx, panel, state, fontManager);
  }

  private constructor(ctx: AtlasContext, panel: vscode.WebviewPanel, state: PanelState, fontManager: FontManager) {
    this._ctx = ctx;
    this._panel = panel;
    this._state = state;
    this.fontManager = fontManager;
    if (state.loadImagesFromUrls) {
      this.imagePermission = state.loadImagesFromUrls as 'always' | 'never' | 'ask';
    }
    const language = findLanguage(state.languageId) ?? python;
    const modulePath = language.helperPath(ctx.extension.extensionUri);
    const version = String(ctx.extension.extension.packageJSON.version ?? '0.0.0');
    this.bridge = new KernelBridge(ctx.positron, state.sessionId, language, modulePath, version, ctx.log);
    this.watchSession(state.sessionId);
    this.jobDir = vscode.Uri.joinPath(ctx.jobsRoot, crypto.randomUUID());
    this._handlers = this.buildHandlers();
    panel.webview.html = this.html();
    panel.webview.onDidReceiveMessage((m: ToHost) => this.onMessage(m).catch((e) => this.fail(e)));
    panel.onDidDispose(() => this.dispose());
    AtlasPanel.panels.add(this);
  }

  private buildHandlers(): HandlerMap {
    return {
      ready: async () => {
        await this.init();
      },
      reload: async () => {
        if (this.jobId) {
          await this.bridge.call('cleanup', this.jobId).catch(() => undefined);
          this.jobId = undefined;
        }
        await this.init();
      },
      prepare: handlePrepare,
      estimate: handleEstimate,
      project: handleProject,
      exact: handleExact,
      anchorUmap: handleAnchorUmap,
      colors: handleColors,
      labelCodes: handleLabelCodes,
      sizes: handleSizes,
      histValues: handleHistValues,
      histogram: handleHistogram,
      row: handleRow,
      rows: handleRows,
      texts: handleTexts,
      search: handleSearch,
      writeLabels: handleWriteLabels,
      describeGroups: handleDescribeGroups,
      compareSelection: handleCompareSelection,
      selectionFrame: handleSelectionFrame,
      selectionChanged: handleSelectionChanged,
      addCoordinates: handleAddCoordinates,
      image: handleImage,
      openLink: handleOpenLink,
      openCommand: handleOpenCommand,
      openDataFrame: handleOpenDataFrame,
      cancel: handleCancel,
      savePng: handleSavePng,
      saveVideo: handleSaveVideo,
      exportDataMapPlot: handleExportDataMapPlot,
      exportHtml: handleExportHtml,
      exportHtmlReady: handleExportHtmlReady,
      apiReply: handleApiReply,
      copyText: handleCopyText,
      state: handleState,
      log: handleLog,
      fontRequest: handleFontRequest,
      fontCatalog: handleFontCatalog,
      fullscreen: handleFullscreen,
      webviewFocused: handleWebviewFocused,
      webviewBlurred: handleWebviewBlurred,
      navPresetChanged: handleNavPresetChanged,
      annotateToolChanged: handleAnnotateToolChanged,
      animatingChanged: handleAnimatingChanged,
      hintSeen: handleHintSeen,
      cpuEngineSuggest: handleCpuEngineSuggest,
      timeValues: handleTimeValues,
      tracks: handleTracks,
      prepareOverlay: handlePrepareOverlay,
      projectOverlay: handleProjectOverlay,
      removeOverlay: handleRemoveOverlay,
      overlayRows: handleOverlayRows,
      symbolCodes: handleSymbolCodes,
      describeOverlay: handleDescribeOverlay,
      searchOverlay: handleSearchOverlay,
      histValuesOverlay: handleHistValuesOverlay,
      neighbors: handleNeighbors,
      sortRows: handleSortRows,
    };
  }

  // ---- Static helpers ---------------------------------------------------------

  static disposeAll(): void {
    for (const p of [...AtlasPanel.panels]) {
      p._panel.dispose();
    }
  }

  static getAll(): AtlasPanel[] {
    return [...AtlasPanel.panels];
  }

  /**
   * The panel a command applies to: the focused one (keyboard shortcuts only fire while an
   * Atlas webview has focus), else the active Atlas tab (command palette).
   */
  static commandTarget(): AtlasPanel | undefined {
    return AtlasPanel.focused ?? [...AtlasPanel.panels].find((p) => p._panel.active);
  }

  // ---- PanelCtx methods -------------------------------------------------------

  post(msg: ToWebview): void {
    if (!this.disposed) {
      void this._panel.webview.postMessage(msg);
    }
  }

  nextFileVersion(): number {
    return ++this.fileVersion;
  }

  fileRef(out: { file: string; dtype: FileRef['dtype']; shape: number[]; offset?: number }): FileRef {
    const uri = this._panel.webview.asWebviewUri(vscode.Uri.joinPath(this.jobDir, out.file));
    return { uri: `${uri.toString()}?v=${++this.fileVersion}`, dtype: out.dtype, shape: out.shape, offset: out.offset };
  }

  fail(e: unknown, fatal = false): void {
    let message = e instanceof Error ? e.message : String(e);
    if (isStaleJobError(e instanceof KernelError ? e.code : undefined, message, this.jobId)) {
      // A request from before a reload, about the job that reload cleaned up.
      this._ctx.log.info(`[${this._state.variable}] ignoring a stale error: ${message}`);
      return;
    }
    const lang = this.bridge.language.id === 'r' ? 'R' : 'Python';
    const kind = classifyErrorKind(
      e instanceof KernelError ? e.code : undefined,
      message,
      this.restartedSinceJob || this.bridge.restartSeen,
    );
    if (kind === 'dataReleased') {
      message = `This map's data was released by the ${lang} session. Reload to rebuild it.`;
      fatal = true;
      this.jobId = undefined;
    } else if (kind === 'sessionRestarted') {
      message = `The ${lang} session restarted. Reload to load the data again.`;
      fatal = true;
      this.jobId = undefined;
    }
    const detail = e instanceof KernelError ? e.detail : e instanceof Error ? e.stack : undefined;
    this._ctx.log.error(`[${this._state.variable}] ${message}${detail ? `\n${detail}` : ''}`);
    this.post({ type: 'error', message, detail, fatal, kind });
  }

  setState(next: PanelState): void {
    this._state = {
      ...next,
      variable: this._state.variable,
      sessionId: this._state.sessionId,
      languageId: this._state.languageId,
      notebookUri: this._state.notebookUri,
    };
  }

  newToken(): vscode.CancellationToken {
    this.busy?.cancel();
    this.busy = new vscode.CancellationTokenSource();
    return this.busy.token;
  }

  requireJob(): string {
    if (!this.jobId) {
      throw new Error('The data is not loaded yet.');
    }
    return this.jobId;
  }

  async setNavPresetContext(preset: string): Promise<void> {
    await vscode.commands
      .executeCommand('setContext', 'positronAtlas.navPreset', preset)
      .then(undefined, () => undefined);
  }

  setFocused(): void {
    AtlasPanel.focused = this;
  }

  clearFocusedIfSelf(): boolean {
    if (AtlasPanel.focused !== this) return false;
    AtlasPanel.focused = undefined;
    return true;
  }

  asWebviewUri(uri: vscode.Uri): string {
    return this._panel.webview.asWebviewUri(uri).toString();
  }

  // ---- Session management -----------------------------------------------------

  /** Wait (up to a minute) for the session, or any Python or R session, to be available. */
  /**
   * Point the bridge at a session that has the variable. Candidates are the running sessions of
   * this tab's language, in order: the saved session, the session of the same notebook, the
   * foreground session, the rest. After a restart the saved session is gone, and the variable
   * may only exist again once the notebook (which has its own session, not the console's) has
   * been rerun.
   *
   * Returns 'missing' when sessions run but none has the variable (yet); throws when no session
   * of the language starts within a minute.
   */
  private async ensureSession(): Promise<'ok' | 'missing'> {
    const rt = this._ctx.positron.runtime;
    const lang = this.bridge.language;
    const variable = this._state.variable;
    // Expressions (`df[df.x > 0]`) can't be looked up as a variable: take the first candidate.
    const checkable = isPlainName(variable);
    for (let i = 0; i < 120; i++) {
      const sessions = await rt.getActiveSessions();
      const fg = await rt.getForegroundSession();
      const candidates = rankSessions(
        sessions.filter((s) => lang.matchesSession(s.runtimeMetadata)),
        this._state,
        fg?.metadata.sessionId,
      );
      if (candidates.length) {
        const s = checkable
          ? await pickSession(candidates, (id) => this.sessionHasVariable(id, variable))
          : candidates[0];
        if (!s) return 'missing';
        this.useSession(s);
        return 'ok';
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    throw new Error('No Python or R session is running. Start one, then click Reload.');
  }

  private useSession(s: { metadata: { sessionId: string; notebookUri?: vscode.Uri } }): void {
    const id = s.metadata.sessionId;
    if (id !== this._state.sessionId) {
      this._ctx.log.info(`[${this._state.variable}] using session ${id} (was ${this._state.sessionId})`);
    }
    this._state = {
      ...this._state,
      sessionId: id,
      notebookUri: s.metadata.notebookUri?.toString() ?? this._state.notebookUri,
    };
    this.bridge.retarget(id);
    this.watchSession(id);
  }

  /** Remember a restart of the session so a lost job is reported as a restart, not a release. */
  private watchSession(id: string): void {
    if (this.watchedSession === id) return;
    this.watchedSession = id;
    this.sessionStateSub?.dispose();
    this.sessionStateSub = undefined;
    void Promise.resolve(this._ctx.positron.runtime.getSession(id))
      .then((s) => {
        if (this.watchedSession !== id) return;
        this.sessionStateSub = s?.onDidChangeRuntimeState?.((st) => {
          if (st === 'restarting' || st === 'exited') this.restartedSinceJob = true;
        });
      })
      .catch(() => undefined);
  }

  /** Whether the session's Variables pane has a top-level variable with this name. */
  private async sessionHasVariable(sessionId: string, name: string): Promise<boolean> {
    try {
      const vars = await this._ctx.positron.runtime.getSessionVariables(sessionId, [[name]]);
      return (vars?.[0]?.length ?? 0) > 0;
    } catch {
      return false;
    }
  }

  /**
   * The variable isn't in any session: show that, and load the map as soon as it appears —
   * checked after code runs in any session (e.g. rerunning the notebook) and every few seconds.
   */
  private waitForVariable(): void {
    if (this.waiting) return;
    const { variable } = this._state;
    const lang = this.bridge.language.id === 'r' ? 'R' : 'Python';
    this.post({
      type: 'error',
      message: `Waiting for ${variable}: it isn't defined in any ${lang} session. Run the code that creates it (for example, rerun the notebook) and the map opens by itself.`,
      fatal: true,
      kind: 'waitingForVariable',
    });
    let checking = false;
    const check = async () => {
      if (checking || this.disposed) return;
      checking = true;
      try {
        if ((await this.ensureSession().catch(() => 'missing' as const)) === 'ok') {
          this.stopWaiting();
          await this.init();
        }
      } finally {
        checking = false;
      }
    };
    const timer = setInterval(() => void check(), 3000);
    const onExec = this._ctx.positron.runtime.onDidExecuteCode(() => void setTimeout(() => void check(), 500));
    this.waiting = {
      dispose: () => {
        clearInterval(timer);
        onExec.dispose();
      },
    };
  }

  private stopWaiting(): void {
    this.waiting?.dispose();
    this.waiting = undefined;
  }

  /** Try to start a Python session (best-effort). */
  private async startPythonSession(): Promise<void> {
    try {
      const runtimes = await this._ctx.positron.runtime.getRegisteredRuntimes();
      const py = runtimes.find((r) => r.languageId === 'python');
      if (py) {
        await this._ctx.positron.runtime.startLanguageRuntime(py.runtimeId, 'Atlas (new session)');
      }
    } catch {
      // Best-effort; user will start the console manually.
    }
  }

  /** Try to start an R session (best-effort). */
  private async startRSession(): Promise<void> {
    try {
      const runtimes = await this._ctx.positron.runtime.getRegisteredRuntimes();
      const ark = runtimes.find((rt) => rt.languageId === 'r');
      if (ark) {
        await this._ctx.positron.runtime.startLanguageRuntime(ark.runtimeId, 'Atlas (new session)');
      }
    } catch {
      // Best-effort; user will start the console manually.
    }
  }

  /**
   * Map kernel error messages to user-friendly text for init-time errors.
   */
  private friendlyInitError(e: unknown): string {
    const raw = e instanceof Error ? e.message : String(e);
    if (/no numeric column/i.test(raw)) {
      return `"${this._state.variable}" has no numeric columns. Atlas works with DataFrames that contain at least one numeric column.`;
    }
    if (/not.*dataframe|unsupported.*type|cannot.*open|not.*supported|not.*tabular/i.test(raw)) {
      const isR = this.bridge.language.id === 'r';
      return isR
        ? `"${this._state.variable}" is not a supported R frame type. Atlas works with data.frame, tibble, and data.table.`
        : `"${this._state.variable}" is not a supported DataFrame type. Atlas works with pandas and polars DataFrames.`;
    }
    return raw;
  }

  private async init(): Promise<void> {
    await fs.mkdir(this.jobDir.fsPath, { recursive: true });
    this.stopWaiting();
    try {
      if ((await this.ensureSession()) === 'missing') {
        this.waitForVariable();
        return;
      }
    } catch (e) {
      const action = await vscode.window.showErrorMessage(
        `Positron Atlas: No Python or R session is running. Start a session to view ${this._state.variable}.`,
        'Start Python Console',
        'Start R Console',
      );
      if (action === 'Start Python Console') {
        void this.startPythonSession();
      } else if (action === 'Start R Console') {
        void this.startRSession();
      }
      this.fail(e, true);
      return;
    }
    let describe: DescribeResult | undefined;
    for (let attempt = 0; !describe; attempt++) {
      try {
        describe = await this.bridge.call<DescribeResult>(
          'describe',
          this._state.variable,
          JSON.stringify({ maxLazyRows: readSettings().maxLazyRows ?? 10_000_000 }),
        );
      } catch (e) {
        // Not defined (yet) in this session, e.g. an expression whose variable isn't there:
        // wait for it instead of failing.
        if (/is not defined|not found in globalenv/i.test(String(e))) {
          this.waitForVariable();
          return;
        }
        if (attempt >= 10 || !/session has exited|No session available/i.test(String(e))) {
          const friendly = this.friendlyInitError(e);
          this.fail(friendly !== (e instanceof Error ? e.message : String(e)) ? new Error(friendly) : e, true);
          return;
        }
        this._ctx.log.info(`[${this._state.variable}] ${String(e)}; retrying`);
        await new Promise((r) => setTimeout(r, 1000));
        try {
          if ((await this.ensureSession()) === 'missing') {
            this.waitForVariable();
            return;
          }
        } catch (e2) {
          this.fail(e2, true);
          return;
        }
      }
    }
    const job = await this.bridge.call<{ jobId: string }>(
      'create_job',
      this._state.variable,
      this.jobDir.fsPath,
      JSON.stringify({ maxLazyRows: readSettings().maxLazyRows ?? 10_000_000 }),
    );
    const probe = await fs.readFile(path.join(this.jobDir.fsPath, '.probe'), 'utf8').catch(() => '');
    const lang = this.bridge.language.id;
    if (probe.trim() !== job.jobId) {
      this.fail(
        new Error(
          `The ${lang === 'r' ? 'R' : 'Python'} kernel writes files that this window cannot read (is the kernel running on another machine?). ` +
            'Atlas needs the kernel and the extension host on the same file system.',
        ),
        true,
      );
      return;
    }
    this.jobId = job.jobId;
    this.restartedSinceJob = false;
    this.bridge.restartSeen = false;
    const nat = describe.native;
    this._ctx.log.info(
      `[${this._state.variable}] row placement: ${nat?.available ? `Rust core ${nat.version} (${nat.target})` : lang === 'r' ? `base R` : `numpy${nat?.reason ? ` (${nat.reason})` : ''}`}`,
    );
    // Fetch capabilities from the helper (best-effort; the helper always supports this).
    let capabilities: { functions: string[] } | undefined;
    try {
      const cap = await this.bridge.call<{ functions: string[] }>('capabilities');
      if (Array.isArray(cap.functions)) {
        capabilities = { functions: cap.functions };
      }
    } catch {
      // capabilities() is not strictly required; proceed without gating
    }
    const userKeybindings = await readUserKeybindings(this._ctx.extension.globalStorageUri);
    const showHint = !this._ctx.extension.globalState.get<boolean>('atlasHintShownV1', false);
    this.post({
      type: 'init',
      variable: this._state.variable,
      sessionId: this._state.sessionId,
      notebookUri: this._state.notebookUri,
      languageId: lang,
      describe,
      settings: readSettings(),
      state: this._state,
      platform: process.platform,
      userKeybindings,
      showHint,
      capabilities,
    });
    await this.setNavPresetContext(readNavSettings().preset);
  }

  // ---- Message dispatch -------------------------------------------------------

  private async onMessage(m: ToHost): Promise<void> {
    type AnyHandler = (m: ToHost, ctx: PanelCtx) => Promise<void>;
    await (this._handlers[m.type] as AnyHandler)(m, this);
  }

  // ---- Public API (used by extension.ts and atlasComm.ts) ---------------------

  /**
   * Forward a VS Code command id to this panel's webview.
   * Called by navigation command registrations in extension.ts.
   */
  forwardCommand(id: string): void {
    this.post({ type: 'command', id });
  }

  /**
   * Push updated navigation settings to this panel's webview.
   * Called when positronAtlas.navigation configuration changes.
   */
  postNavSettings(nav: NavigationSettings): void {
    this.post({ type: 'settingsChanged', nav });
  }

  // ---- Python API comm methods --------------------------------------------

  /** Return a snapshot of this panel's state (used by atlasComm to find panels by variable). */
  getState(): PanelState {
    return { ...this._state };
  }

  /** Attach a Positron comm client to this panel. Any previous client is replaced. */
  setCommClient(client: RuntimeClientInstance, apiDir: string): void {
    this.commClient?.dispose();
    this.commClient = client;
    this.commApiDir = apiDir;
    this.pendingCommCmds.clear();
    this.pendingSaveHtmlCmdId = undefined;
    this.pendingSaveHtmlPath = undefined;
  }

  /**
   * Post an ``apiCommand`` message to the webview for one Python API call.
   * The result arrives back as an ``apiReply`` message in ``onMessage``.
   */
  dispatchCommCommand(cmdId: string, name: string, args: Record<string, unknown>): void {
    this.pendingCommCmds.set(cmdId, { name, args });
    if (name === 'saveHtml' && typeof args['path'] === 'string') {
      this.pendingSaveHtmlCmdId = cmdId;
      this.pendingSaveHtmlPath = args['path'];
    }
    this.post({ type: 'apiCommand', commandId: cmdId, name, args });
  }

  /** Remove the comm client from this panel (called when comm closes). */
  clearCommClient(): void {
    this.commClient = undefined;
    this.commApiDir = '';
    this.pendingCommCmds.clear();
    this.pendingSaveHtmlCmdId = undefined;
    this.pendingSaveHtmlPath = undefined;
  }

  // ---- Webview HTML -----------------------------------------------------------

  private html(): string {
    const webview = this._panel.webview;
    const dist = vscode.Uri.joinPath(this._ctx.extension.extensionUri, 'dist', 'webview');
    const script = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'main.js'));
    const style = webview.asWebviewUri(vscode.Uri.joinPath(dist, 'main.css'));
    const nonce = crypto.randomBytes(16).toString('base64');
    const csp = webviewCsp(webview.cspSource, nonce);
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<link rel="stylesheet" href="${style}">
<title>Atlas</title>
</head>
<body>
<div id="app"></div>
<script type="module" nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
  }

  // ---- Lifecycle --------------------------------------------------------------

  private dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopWaiting();
    this.busy?.cancel();
    this.sessionStateSub?.dispose();
    AtlasPanel.panels.delete(this);
    if (AtlasPanel.focused === this) AtlasPanel.focused = undefined;
    if (this.jobId) {
      void this.bridge.call('cleanup', this.jobId).catch(() => undefined);
    }
    void fs.rm(this.jobDir.fsPath, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function isStatus(x: unknown): x is JobStatus {
  return !!x && typeof x === 'object' && 'stage' in (x as object);
}

export { bytesFromPayload };
