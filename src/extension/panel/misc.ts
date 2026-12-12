/**
 * Miscellaneous handlers: data-fetching (colors, row, texts, search…),
 * label/group operations, animation (timeValues, tracks), and UI/state management.
 */
import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { bytesFromPayload } from '../binaryUtil';
import { validateLinkScheme, ImageResolver, isInsideWorkspace } from '../images';
import { readSettings } from '../settings';
import type { ColorMeta, DescribeResult, SizeMeta, HistogramData } from '../../shared/protocol';
import type { PanelCtx } from './ctx';

type Colors = Extract<import('../../shared/protocol').ToHost, { type: 'colors' }>;
type LabelCodes = Extract<import('../../shared/protocol').ToHost, { type: 'labelCodes' }>;
type Sizes = Extract<import('../../shared/protocol').ToHost, { type: 'sizes' }>;
type HistValues = Extract<import('../../shared/protocol').ToHost, { type: 'histValues' }>;
type Histogram = Extract<import('../../shared/protocol').ToHost, { type: 'histogram' }>;
type WriteLabels = Extract<import('../../shared/protocol').ToHost, { type: 'writeLabels' }>;
type DescribeGroups = Extract<import('../../shared/protocol').ToHost, { type: 'describeGroups' }>;
type Row = Extract<import('../../shared/protocol').ToHost, { type: 'row' }>;
type Rows = Extract<import('../../shared/protocol').ToHost, { type: 'rows' }>;
type Texts = Extract<import('../../shared/protocol').ToHost, { type: 'texts' }>;
type OpenLink = Extract<import('../../shared/protocol').ToHost, { type: 'openLink' }>;
type OpenCommand = Extract<import('../../shared/protocol').ToHost, { type: 'openCommand' }>;
type Image = Extract<import('../../shared/protocol').ToHost, { type: 'image' }>;
type AddCoordinates = Extract<import('../../shared/protocol').ToHost, { type: 'addCoordinates' }>;
type Search = Extract<import('../../shared/protocol').ToHost, { type: 'search' }>;
type State = Extract<import('../../shared/protocol').ToHost, { type: 'state' }>;
type Log = Extract<import('../../shared/protocol').ToHost, { type: 'log' }>;
type FontRequest = Extract<import('../../shared/protocol').ToHost, { type: 'fontRequest' }>;
type Fullscreen = Extract<import('../../shared/protocol').ToHost, { type: 'fullscreen' }>;
type TimeValues = Extract<import('../../shared/protocol').ToHost, { type: 'timeValues' }>;
type Tracks = Extract<import('../../shared/protocol').ToHost, { type: 'tracks' }>;
type Neighbors = Extract<import('../../shared/protocol').ToHost, { type: 'neighbors' }>;
type SortRows = Extract<import('../../shared/protocol').ToHost, { type: 'sortRows' }>;

// ---- Data column handlers ----------------------------------------------------

export async function handleColors(m: Colors, ctx: PanelCtx): Promise<void> {
  const r = await ctx.bridge.call<{ file: string; dtype: 'f32' | 'u16'; meta: ColorMeta; length: number }>(
    'colors',
    ctx.requireJob(),
    m.column,
    !!m.forceCategorical,
  );
  ctx.post({
    type: 'colors',
    column: m.column,
    file: ctx.fileRef({ file: r.file, dtype: r.dtype, shape: [r.length] }),
    meta: r.meta,
    length: r.length,
  });
}

export async function handleLabelCodes(m: LabelCodes, ctx: PanelCtx): Promise<void> {
  // Category codes of a column for labels: always categorical, more categories than colors.
  const r = await ctx.bridge.call<{ file: string; dtype: 'f32' | 'u16'; meta: ColorMeta; length: number }>(
    'colors',
    ctx.requireJob(),
    m.column,
    true,
    m.maxCategories,
  );
  ctx.post({
    type: 'labelCodes',
    column: m.column,
    file: ctx.fileRef({ file: r.file, dtype: r.dtype, shape: [r.length] }),
    meta: r.meta,
    length: r.length,
    purpose: m.purpose,
  });
}

export async function handleSizes(m: Sizes, ctx: PanelCtx): Promise<void> {
  const r = await ctx.bridge.call<{ file: string; dtype: 'f32'; meta: SizeMeta; length: number }>(
    'sizes',
    ctx.requireJob(),
    m.column,
  );
  ctx.post({
    type: 'sizes',
    column: m.column,
    file: ctx.fileRef({ file: r.file, dtype: r.dtype, shape: [r.length] }),
    meta: r.meta,
  });
}

export async function handleHistValues(m: HistValues, ctx: PanelCtx): Promise<void> {
  const r = await ctx.bridge.call<{ file: string; dtype: 'f32'; length: number }>(
    'hist_values',
    ctx.requireJob(),
    m.column,
  );
  ctx.post({
    type: 'histValues',
    column: m.column,
    file: ctx.fileRef({ file: r.file, dtype: r.dtype, shape: [r.length] }),
  });
}

export async function handleHistogram(m: Histogram, ctx: PanelCtx): Promise<void> {
  const r = await ctx.bridge.call<{ data: HistogramData }>('histogram', ctx.requireJob(), m.column, m.nBins ?? 50);
  ctx.post({ type: 'histogram', column: m.column, data: r.data });
}

// ---- Row/text handlers -------------------------------------------------------

export async function handleRow(m: Row, ctx: PanelCtx): Promise<void> {
  const r = await ctx.bridge.call<{ row: number; values: [string, string][]; image?: (number | null)[] }>(
    'row',
    ctx.requireJob(),
    m.i,
    m.imageColumns ?? null,
  );
  ctx.post({ type: 'row', i: m.i, row: r.row, values: r.values, image: r.image });
}

export async function handleRows(m: Rows, ctx: PanelCtx): Promise<void> {
  const r = await ctx.bridge.call<{
    ok: boolean;
    values: Record<string, [string, string][]>;
    images?: Record<string, (number | null)[]>;
    labels?: Record<string, string>;
  }>('rows', ctx.requireJob(), m.indices, m.columns ?? null, m.imageColumns ?? null);
  const values: Record<number, [string, string][]> = {};
  for (const [k, v] of Object.entries(r.values)) values[Number(k)] = v;
  // Pixel values for "Points are images" (the harness host did this; this host didn't).
  let images: Record<number, (number | null)[]> | undefined;
  if (r.images) {
    images = {};
    for (const [k, v] of Object.entries(r.images)) images[Number(k)] = v;
  }
  const labels: Record<number, string> = {};
  for (const [k, v] of Object.entries(r.labels ?? {})) labels[Number(k)] = v;
  ctx.post({ type: 'rows', seq: m.seq, values, labels, ...(images ? { images } : {}) });
}

export async function handleTexts(m: Texts, ctx: PanelCtx): Promise<void> {
  const r = await ctx.bridge.call<{ ok: boolean; utf8File?: string; offsetsFile?: string; count?: number }>(
    'texts',
    ctx.requireJob(),
    m.column,
    m.maxChars,
  );
  if (r.ok && r.utf8File && r.offsetsFile) {
    const makeUri = (f: string) => `${ctx.asWebviewUri(vscode.Uri.joinPath(ctx.jobDir, f))}?v=${ctx.nextFileVersion()}`;
    ctx.post({
      type: 'texts',
      column: m.column,
      uri: makeUri(r.utf8File),
      offsetsUri: makeUri(r.offsetsFile),
      count: r.count ?? 0,
    });
  }
}

// ---- Search ------------------------------------------------------------------

export async function handleSearch(m: Search, ctx: PanelCtx): Promise<void> {
  const r = await ctx.bridge.call<{ ok: boolean; file?: string; count: number }>(
    'search',
    ctx.requireJob(),
    m.column,
    m.query,
    m.limit ?? 100_000,
    JSON.stringify({ regex: m.regex ?? false }),
  );
  if (r.ok && r.file && r.count > 0) {
    ctx.post({
      type: 'searchResults',
      column: m.column,
      query: m.query,
      file: ctx.fileRef({ file: r.file, dtype: 'u32', shape: [r.count] }),
      count: r.count,
    });
  } else {
    ctx.post({ type: 'searchEmpty', column: m.column, query: m.query });
  }
}

// ---- Label / group handlers --------------------------------------------------

export async function handleWriteLabels(m: WriteLabels, ctx: PanelCtx): Promise<void> {
  const pick = await vscode.window.showWarningMessage(
    `${m.description} in column ${m.column} of ${ctx.state.variable}? This modifies the DataFrame in your session. This can't be undone in Atlas.`,
    { modal: true },
    'Write Column',
  );
  if (pick !== 'Write Column') return;
  const codesPath = path.join(ctx.jobDir.fsPath, `labels_${Date.now()}.u16`);
  await fs.writeFile(codesPath, bytesFromPayload(m.codes));
  try {
    const r = await ctx.bridge.call<{ variable: string; column: string; rows: number }>(
      'write_labels',
      ctx.requireJob(),
      codesPath,
      m.names,
      m.column,
      m.keepOthers,
    );
    const describe = await ctx.bridge.call<DescribeResult>(
      'describe',
      r.variable,
      JSON.stringify({ maxLazyRows: readSettings().maxLazyRows ?? 10_000_000 }),
    );
    ctx.post({ type: 'labelsWritten', variable: r.variable, column: r.column, rows: r.rows, describe });
    void vscode.window.showInformationMessage(
      `Wrote ${r.rows.toLocaleString('en-US')} labels to ${r.variable}.${r.column}.`,
    );
  } finally {
    await fs.rm(codesPath, { force: true });
  }
}

export async function handleDescribeGroups(m: DescribeGroups, ctx: PanelCtx): Promise<void> {
  const codesPath = path.join(ctx.jobDir.fsPath, `groups_${Date.now()}.u16`);
  await fs.writeFile(codesPath, bytesFromPayload(m.codes));
  try {
    const r = await ctx.bridge.call<{ names: string[] }>(
      'describe_groups',
      ctx.requireJob(),
      codesPath,
      m.k,
      m.columns,
    );
    ctx.post({ type: 'groupNames', seq: m.seq, names: r.names });
  } finally {
    await fs.rm(codesPath, { force: true });
  }
}

// ---- Coordinates / image handlers -------------------------------------------

export async function handleAddCoordinates(m: AddCoordinates, ctx: PanelCtx): Promise<void> {
  const job = ctx.requireJob();
  // T6: in 3D mode also mention umap_z in the confirmation dialog.
  const colList = m.dims === 3 ? 'umap_x, umap_y, and umap_z' : 'umap_x and umap_y';
  const pick = await vscode.window.showWarningMessage(
    `Add columns ${colList} to ${ctx.state.variable}? This modifies the DataFrame in your session. This can't be undone in Atlas.`,
    { modal: true },
    'Add Columns',
  );
  if (pick !== 'Add Columns') return;
  let xyPath = '';
  if (m.anchorXY && !m.useProjection) {
    xyPath = path.join(ctx.jobDir.fsPath, `coords_${Date.now()}.f32`);
    await fs.writeFile(xyPath, bytesFromPayload(m.anchorXY));
  } else if (!ctx.projectionCurrent) {
    throw new Error('Place all rows first, then add the coordinates.');
  }
  const r = await ctx.bridge.call<{ variable: string; columns: string[] }>('add_coordinates', job, xyPath);
  if (xyPath) {
    await fs.rm(xyPath, { force: true });
  }
  ctx.post({ type: 'coordsAdded', variable: r.variable, columns: r.columns });
  void vscode.window.showInformationMessage(`Added ${r.columns.join(', ')} to ${r.variable}.`);
}

export async function handleImage(m: Image, ctx: PanelCtx): Promise<void> {
  if (!ctx.imageResolver) {
    ctx.imageResolver = new ImageResolver(ctx.panelWebview, ctx.jobDir, ctx.atlasCtx.log);
  }
  // The webview's "Load images" choice wins over the remembered one (the state message that
  // also carries it is debounced, so a hover right after changing it would otherwise ask).
  if (m.permission) ctx.imagePermission = m.permission;
  // Ask permission for external URLs or for paths outside the workspace.
  if (ctx.imagePermission === 'ask') {
    const isUrl = /^https?:/i.test(m.src);
    let outsideWs = false;
    if (!isUrl) {
      const ws = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
      const resolved = path.isAbsolute(m.src) ? path.normalize(m.src) : path.resolve(ws, m.src);
      outsideWs = !isInsideWorkspace(resolved, ws);
    }
    if (isUrl || outsideWs) {
      const label = isUrl ? 'external URLs' : 'locations outside the workspace';
      const pick = await vscode.window.showInformationMessage(
        `Positron Atlas: load images from ${label}?`,
        { modal: true },
        'Always',
        'Never',
      );
      ctx.imagePermission = pick === 'Always' ? 'always' : 'never';
      ctx.post({ type: 'imagePermission', granted: ctx.imagePermission === 'always' });
    }
  }
  const uri = await ctx.imageResolver.resolve(m.src, ctx.imagePermission, ctx.panel);
  if (uri) {
    ctx.post({ type: 'imageUri', row: m.row, uri });
  }
}

// ---- UI / state handlers -----------------------------------------------------

export async function handleOpenLink(m: OpenLink, ctx: PanelCtx): Promise<void> {
  if (!validateLinkScheme(m.url)) {
    ctx.atlasCtx.log.warn(`[openLink] rejected unsafe URL: ${m.url}`);
    return;
  }
  await vscode.env.openExternal(vscode.Uri.parse(m.url));
}

export async function handleOpenCommand(m: OpenCommand, ctx: PanelCtx): Promise<void> {
  // Allow only safe, known VS Code command ids to prevent arbitrary command execution.
  const SAFE_COMMANDS = ['workbench.action.openGlobalKeybindings', 'workbench.action.openSettings'];
  if (!SAFE_COMMANDS.includes(m.command)) {
    ctx.atlasCtx.log.warn(`[openCommand] rejected command: ${m.command}`);
    return;
  }
  await vscode.commands.executeCommand(m.command, ...(m.args ?? []));
}

export async function handleOpenDataFrame(
  _m: Extract<import('../../shared/protocol').ToHost, { type: 'openDataFrame' }>,
  _ctx: PanelCtx,
): Promise<void> {
  await vscode.commands.executeCommand('positronAtlas.openDataFrame');
}

export async function handleCancel(
  _m: Extract<import('../../shared/protocol').ToHost, { type: 'cancel' }>,
  ctx: PanelCtx,
): Promise<void> {
  // newToken() cancels the current busy token; calling it here stops any in-flight waitForJob.
  ctx.newToken();
  if (ctx.jobId) {
    await ctx.bridge.call('cancel', ctx.jobId).catch(() => undefined);
  }
}

export async function handleState(m: State, ctx: PanelCtx): Promise<void> {
  ctx.setState(m.state);
  if (m.state.loadImagesFromUrls === 'always' || m.state.loadImagesFromUrls === 'never') {
    ctx.imagePermission = m.state.loadImagesFromUrls;
  }
}

export async function handleLog(m: Log, ctx: PanelCtx): Promise<void> {
  ctx.atlasCtx.log[m.level](`[webview ${ctx.state.variable}] ${m.message}`);
}

export async function handleCopyText(
  m: Extract<import('../../shared/protocol').ToHost, { type: 'copyText' }>,
  _ctx: PanelCtx,
): Promise<void> {
  await vscode.env.clipboard.writeText(m.text);
  void vscode.window.showInformationMessage('Copied to clipboard.');
}

export async function handleHintSeen(
  _m: Extract<import('../../shared/protocol').ToHost, { type: 'hintSeen' }>,
  ctx: PanelCtx,
): Promise<void> {
  await ctx.atlasCtx.extension.globalState.update('atlasHintShownV1', true);
}

/**
 * Webview asks to show the one-time CPU-engine suggestion notification.
 * Sent when cpuEngine=auto, GPU is absent, and the kernel reports a faster engine.
 * The notification is host-side only (VS Code information message) so the webview UI,
 * screenshots and the harness are not affected.
 */
/** The CPU-engine suggestion is shown at most once per window session (and never after "Don't ask again"). */
let cpuEngineSuggested = false;

export async function handleCpuEngineSuggest(
  _m: Extract<import('../../shared/protocol').ToHost, { type: 'cpuEngineSuggest' }>,
  ctx: PanelCtx,
): Promise<void> {
  const neverKey = 'cpuEngineSuggestionNeverV1';
  if (ctx.atlasCtx.extension.globalState.get<boolean>(neverKey, false)) {
    // User previously chose "Don't ask again"; skip silently.
    return;
  }
  if (cpuEngineSuggested) return;
  cpuEngineSuggested = true;
  const use = 'Use the kernel';
  const notNow = 'Not now';
  const never = "Don't ask again";
  const choice = await vscode.window.showInformationMessage(
    'UMAP runs on one CPU thread in this panel (no WebGPU, or WebGPU is turned off). The kernel can run it on all cores and handle more anchors (100,000 anchors take about 12 s there, compared with about 74 s in the panel). Use the kernel for this panel?',
    use,
    notNow,
    never,
  );
  if (choice === use) {
    ctx.post({ type: 'cpuEngineChoice', choice: 'kernel' });
  } else if (choice === never) {
    await ctx.atlasCtx.extension.globalState.update(neverKey, true);
  }
  // 'Not now' or dismissed: no reply needed; webview stays on browser engine.
}

export async function handleFontRequest(m: FontRequest, ctx: PanelCtx): Promise<void> {
  const { seq, family, scripts = ['latin'] } = m;
  try {
    const css = await ctx.fontManager.resolveFontCss(ctx.panelWebview, family, scripts);
    ctx.post({ type: 'fontReady', seq, family, css });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    ctx.atlasCtx.log.warn(`[fonts] ${family}: ${message}`);
    ctx.post({ type: 'fontError', seq, family, message });
  }
}

export async function handleFontCatalog(
  _m: Extract<import('../../shared/protocol').ToHost, { type: 'fontCatalog' }>,
  ctx: PanelCtx,
): Promise<void> {
  try {
    const families = await ctx.fontManager.listFonts();
    ctx.post({ type: 'fontCatalog', families });
  } catch (e) {
    ctx.atlasCtx.log.warn(`[fonts] listFonts: ${e instanceof Error ? e.message : String(e)}`);
  }
}

export async function handleFullscreen(m: Fullscreen, _ctx: PanelCtx): Promise<void> {
  // In Positron, maximize the editor panel (hides the sidebar and status bar).
  const command = m.on ? 'workbench.action.maximizeEditorHideSidebar' : 'workbench.action.evenEditorWidths';
  await vscode.commands.executeCommand(command).then(undefined, () => undefined);
}

export async function handleWebviewFocused(
  _m: Extract<import('../../shared/protocol').ToHost, { type: 'webviewFocused' }>,
  ctx: PanelCtx,
): Promise<void> {
  ctx.setFocused();
  ctx.atlasCtx.log.debug('[keys] context webviewFocused=true');
  await vscode.commands
    .executeCommand('setContext', 'positronAtlas.webviewFocused', true)
    .then(undefined, () => undefined);
}

export async function handleWebviewBlurred(
  _m: Extract<import('../../shared/protocol').ToHost, { type: 'webviewBlurred' }>,
  ctx: PanelCtx,
): Promise<void> {
  // A late blur from another Atlas panel must not clear the key while this one has focus.
  if (!ctx.clearFocusedIfSelf()) {
    ctx.atlasCtx.log.debug('[keys] blur from a panel that is not the focused one (ignored)');
    return;
  }
  ctx.atlasCtx.log.debug('[keys] context webviewFocused=false');
  await vscode.commands
    .executeCommand('setContext', 'positronAtlas.webviewFocused', false)
    .then(undefined, () => undefined);
}

export async function handleNavPresetChanged(
  m: Extract<import('../../shared/protocol').ToHost, { type: 'navPresetChanged' }>,
  ctx: PanelCtx,
): Promise<void> {
  await ctx.setNavPresetContext(m.preset);
}

export async function handleAnnotateToolChanged(
  m: Extract<import('../../shared/protocol').ToHost, { type: 'annotateToolChanged' }>,
  ctx: PanelCtx,
): Promise<void> {
  ctx.atlasCtx.log.debug(`[keys] context annotateTool=${m.tool ?? ''}`);
  await vscode.commands
    .executeCommand('setContext', 'positronAtlas.annotateTool', m.tool ?? '')
    .then(undefined, () => undefined);
}

export async function handleAnimatingChanged(
  m: Extract<import('../../shared/protocol').ToHost, { type: 'animatingChanged' }>,
  _ctx: PanelCtx,
): Promise<void> {
  await vscode.commands
    .executeCommand('setContext', 'positronAtlas.animating', m.animating)
    .then(undefined, () => undefined);
}

// ---- Animation handlers ------------------------------------------------------

export async function handleTimeValues(m: TimeValues, ctx: PanelCtx): Promise<void> {
  const job = ctx.requireJob();
  const r = await ctx.bridge.call<{
    ok: boolean;
    file?: string;
    min?: number;
    max?: number;
    length?: number;
    error?: string;
  }>('time_values', job, m.column);
  if (r.ok && r.file !== undefined) {
    ctx.post({
      type: 'timeValues',
      column: m.column,
      file: ctx.fileRef({ file: r.file, dtype: 'f32', shape: [r.length!] }),
      min: r.min!,
      max: r.max!,
      length: r.length!,
    });
  }
}

export async function handleTracks(m: Tracks, ctx: PanelCtx): Promise<void> {
  const job = ctx.requireJob();
  // Write anchorXY to a temp file so the kernel can use it when job.xy is not available.
  let xyPath: string | null = null;
  if (m.anchorXY) {
    xyPath = path.join(ctx.jobDir.fsPath, `anchor_xy_tracks_${Date.now()}.f32`);
    await fs.writeFile(xyPath, bytesFromPayload(m.anchorXY));
  }
  try {
    const r = await ctx.bridge.call<{
      ok: boolean;
      xy_file?: string;
      starts_file?: string;
      lengths_file?: string;
      time_file?: string;
      id_file?: string;
      id_colors?: number[];
      n_tracks?: number;
      n_points?: number;
      error?: string;
    }>('tracks', job, m.idColumn, m.timeColumn, m.nd, xyPath ?? '');
    if (r.ok && r.xy_file !== undefined) {
      const nd2 = m.nd as 2 | 3;
      ctx.post({
        type: 'tracks',
        result: {
          xyFile: ctx.fileRef({ file: r.xy_file, dtype: 'f32', shape: [r.n_points! * nd2] }),
          startsFile: ctx.fileRef({ file: r.starts_file!, dtype: 'u32', shape: [r.n_tracks!] }),
          lengthsFile: ctx.fileRef({ file: r.lengths_file!, dtype: 'u32', shape: [r.n_tracks!] }),
          timeFile: ctx.fileRef({ file: r.time_file!, dtype: 'f32', shape: [r.n_points!] }),
          idFile: ctx.fileRef({ file: r.id_file!, dtype: 'u32', shape: [r.n_points!] }),
          idColors: r.id_colors!,
          nTracks: r.n_tracks!,
          nPoints: r.n_points!,
          nd: nd2,
        },
      });
    }
  } finally {
    if (xyPath) await fs.rm(xyPath, { force: true });
  }
}

// ---- Neighbors ---------------------------------------------------------------

export async function handleNeighbors(m: Neighbors, ctx: PanelCtx): Promise<void> {
  try {
    const r = await ctx.bridge.call<{ ok: boolean; indices: number[]; distances: number[]; error?: string }>(
      'neighbors',
      ctx.requireJob(),
      m.row,
      m.k,
    );
    if (!r.ok) {
      ctx.post({ type: 'neighborsResult', seq: m.seq, ok: false, error: r.error ?? 'neighbors failed' });
      return;
    }
    ctx.post({ type: 'neighborsResult', seq: m.seq, ok: true, indices: r.indices, distances: r.distances });
  } catch (e) {
    ctx.post({ type: 'neighborsResult', seq: m.seq, ok: false, error: String((e as Error).message ?? e) });
  }
}

// ---- Sort rows ---------------------------------------------------------------

export async function handleSortRows(m: SortRows, ctx: PanelCtx): Promise<void> {
  try {
    const indicesPath =
      m.indicesFile === 'all'
        ? 'all'
        : path.join(ctx.jobDir.fsPath, m.indicesFile);
    const r = await ctx.bridge.call<{ ok: boolean; file: string; total: number; error?: string }>(
      'sort_rows',
      ctx.requireJob(),
      indicesPath,
      m.column,
      m.descending,
    );
    if (!r.ok) {
      ctx.post({ type: 'sortRowsResult', seq: m.seq, ok: false, error: r.error ?? 'sort_rows failed' });
      return;
    }
    ctx.post({
      type: 'sortRowsResult',
      seq: m.seq,
      ok: true,
      file: ctx.fileRef({ file: r.file, dtype: 'u32', shape: [r.total] }),
      total: r.total,
    });
  } catch (e) {
    ctx.post({ type: 'sortRowsResult', seq: m.seq, ok: false, error: String((e as Error).message ?? e) });
  }
}
