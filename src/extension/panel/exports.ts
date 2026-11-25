/** Handlers for export messages: savePng, saveVideo, exportHtml, exportHtmlReady, exportDataMapPlot, apiReply. */
import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import * as fssync from 'node:fs';
import * as path from 'node:path';
import { bytesFromPayload } from '../binaryUtil';
import { writeCommResult } from '../atlasComm';
import type { PanelCtx } from './ctx';

type SavePng = Extract<import('../../shared/protocol').ToHost, { type: 'savePng' }>;
type SaveVideo = Extract<import('../../shared/protocol').ToHost, { type: 'saveVideo' }>;
type ExportDataMapPlot = Extract<import('../../shared/protocol').ToHost, { type: 'exportDataMapPlot' }>;
type ExportHtml = Extract<import('../../shared/protocol').ToHost, { type: 'exportHtml' }>;
type ExportHtmlReady = Extract<import('../../shared/protocol').ToHost, { type: 'exportHtmlReady' }>;

export async function handleSavePng(m: SavePng, ctx: PanelCtx): Promise<void> {
  const uri = await vscode.window.showSaveDialog({
    filters: { 'PNG image': ['png'] },
    defaultUri: vscode.Uri.file(
      path.join(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '', `${ctx.state.variable}-umap.png`),
    ),
  });
  if (uri) {
    await vscode.workspace.fs.writeFile(uri, m.bytes);
  }
}

export async function handleSaveVideo(m: SaveVideo, ctx: PanelCtx): Promise<void> {
  // A save dialog, like the PNG export. ATLAS_E2E_SAVE_DIR (set only by the e2e runner)
  // skips the dialog so the e2e test can check the written file.
  const safeFilename = path.basename(m.filename);
  const e2eDir =
    ctx.atlasCtx.extension.extensionMode === vscode.ExtensionMode.Development
      ? process.env.ATLAS_E2E_SAVE_DIR
      : undefined;
  const uri = e2eDir
    ? vscode.Uri.file(path.join(e2eDir, safeFilename))
    : await vscode.window.showSaveDialog({
        filters: { 'WebM video': ['webm'] },
        defaultUri: vscode.Uri.file(path.join(vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '', safeFilename)),
      });
  if (uri) {
    await vscode.workspace.fs.writeFile(uri, bytesFromPayload(m.bytes));
    ctx.post({ type: 'videoSaved', path: uri.fsPath });
  }
}

export async function handleExportDataMapPlot(m: ExportDataMapPlot, ctx: PanelCtx): Promise<void> {
  const job = ctx.requireJob();
  const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
  const uri = await vscode.window.showSaveDialog({
    filters: { 'HTML file': ['html'] },
    defaultUri: vscode.Uri.file(path.join(workspaceRoot, `${ctx.state.variable}-datamapplot.html`)),
  });
  if (!uri) return;
  let xyPath: string | null = null;
  if (m.anchorXY && m.anchorXY.length > 0) {
    xyPath = path.join(ctx.jobDir.fsPath, `dmp_xy_${Date.now()}.f32`);
    await fs.writeFile(xyPath, bytesFromPayload(m.anchorXY));
  }
  try {
    const opts = JSON.stringify({
      labelColumn: m.labelColumn,
      titleColumn: m.titleColumn,
      title: m.title,
      labelColorMap: m.labelColorMap,
    });
    const r = await ctx.bridge.call<{ ok: boolean; path: string }>('export_datamapplot', job, uri.fsPath, opts, xyPath);
    if (r.ok) {
      ctx.post({ type: 'datamapplotSaved', path: r.path });
      const open = await vscode.window.showInformationMessage(
        `DataMapPlot HTML saved to ${path.basename(r.path)}`,
        'Open',
      );
      if (open === 'Open') {
        await vscode.env.openExternal(uri);
      }
    }
  } finally {
    if (xyPath) {
      await fs.rm(xyPath, { force: true });
    }
  }
}

/**
 * Handle `exportHtml` (X2, step 1/2 on host side):
 *   1. Show save dialog → store pending URI.
 *   2. Fetch tooltip text from kernel.
 *   3. Post `exportHtmlAssembly` back to the webview (which packs, gzips, builds HTML).
 */
export async function handleExportHtml(m: ExportHtml, ctx: PanelCtx): Promise<void> {
  const job = ctx.requireJob();

  // 1. Show save dialog, or use the Python-provided path (C3: Python save_html bypasses dialog).
  let uri: vscode.Uri;
  if (ctx.pendingSaveHtmlPath) {
    uri = vscode.Uri.file(ctx.pendingSaveHtmlPath);
  } else {
    const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? '';
    const picked = await vscode.window.showSaveDialog({
      filters: { 'HTML file': ['html'] },
      defaultUri: vscode.Uri.file(path.join(workspaceRoot, `${ctx.state.variable}-atlas.html`)),
    });
    if (!picked) return;
    uri = picked;
  }
  ctx.pendingExportUri = uri;

  // 2. Fetch tooltip text from kernel for each requested column
  type TextSection = { column: number; utf8: Buffer; offsets: Buffer };
  const textSections: TextSection[] = [];
  for (const col of m.tooltipColumns) {
    try {
      const r = await ctx.bridge.call<{ ok: boolean; utf8File?: string; offsetsFile?: string; count?: number }>(
        'texts',
        job,
        col.index,
        m.maxChars,
      );
      if (r.ok && r.utf8File && r.offsetsFile) {
        const [utf8, offsets] = await Promise.all([
          fs.readFile(path.join(ctx.jobDir.fsPath, r.utf8File)),
          fs.readFile(path.join(ctx.jobDir.fsPath, r.offsetsFile)),
        ]);
        textSections.push({ column: col.index, utf8, offsets });
      }
    } catch (e) {
      ctx.atlasCtx.log.warn(
        `[exportHtml] texts for column ${col.index}: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  // 3. Build combined text arrays
  const nPoints = m.nPoints;
  let textUtf8: Uint8Array | null = null;
  let textOffsets: Uint32Array | null = null;
  if (textSections.length > 0 && m.tooltipColumns.length > 0) {
    const nCols = m.tooltipColumns.length;
    const offsetsPerCol = nPoints + 1;
    textOffsets = new Uint32Array(nCols * offsetsPerCol);
    const utf8Parts: Buffer[] = [];
    let globalOffset = 0;
    for (let ci = 0; ci < nCols; ci++) {
      const colIdx = m.tooltipColumns[ci].index;
      const sec = textSections.find((s) => s.column === colIdx);
      const colOffsets = new Uint32Array(offsetsPerCol);
      if (sec) {
        const srcOffsets = new Uint32Array(sec.offsets.buffer, sec.offsets.byteOffset, sec.offsets.byteLength / 4);
        const colBase = Math.min(srcOffsets.length - 1, nPoints);
        for (let i = 0; i <= colBase; i++) {
          colOffsets[i] = globalOffset + (i < srcOffsets.length ? srcOffsets[i] : srcOffsets[srcOffsets.length - 1]);
        }
        const lastSrc = srcOffsets.length > 0 ? srcOffsets[Math.min(nPoints, srcOffsets.length - 1)] : 0;
        for (let i = colBase + 1; i <= nPoints; i++) {
          colOffsets[i] = globalOffset + lastSrc;
        }
        globalOffset += sec.utf8.length;
        utf8Parts.push(sec.utf8);
      } else {
        colOffsets.fill(globalOffset);
      }
      textOffsets.set(colOffsets, ci * offsetsPerCol);
    }
    const totalLen = utf8Parts.reduce((s, b) => s + b.length, 0);
    const combined = new Uint8Array(totalLen);
    let pos = 0;
    for (const p of utf8Parts) {
      combined.set(p, pos);
      pos += p.length;
    }
    textUtf8 = combined;
  }

  // 4. Resolve the viewer bundle URI (webview-accessible vscode-resource: URI)
  const viewerJsUri = ctx.asWebviewUri(
    vscode.Uri.joinPath(ctx.atlasCtx.extension.extensionUri, 'dist', 'viewer', 'viewer.js'),
  );

  // 5. Send assembly data to webview; it will pack + gzip + post exportHtmlReady
  ctx.post({ type: 'exportHtmlAssembly', viewerJsUri, textUtf8, textOffsets });
}

/**
 * Handle `exportHtmlReady` (X2, step 2/2 on host side):
 * Write the assembled HTML bytes to the file chosen earlier, then notify.
 */
export async function handleExportHtmlReady(m: ExportHtmlReady, ctx: PanelCtx): Promise<void> {
  const uri = ctx.pendingExportUri;
  ctx.pendingExportUri = undefined;
  if (!uri) {
    ctx.atlasCtx.log.warn('[exportHtml] exportHtmlReady received but no pending save URI');
    return;
  }
  const bytes = m.htmlBytes instanceof Uint8Array ? m.htmlBytes : new Uint8Array(m.htmlBytes);
  await vscode.workspace.fs.writeFile(uri, bytes);
  ctx.post({ type: 'htmlExportSaved', path: uri.fsPath });

  // C3: If this export was triggered from Python save_html, write the status file.
  if (ctx.pendingSaveHtmlCmdId && ctx.commApiDir) {
    const cmdId = ctx.pendingSaveHtmlCmdId;
    ctx.pendingSaveHtmlCmdId = undefined;
    ctx.pendingSaveHtmlPath = undefined;
    ctx.pendingCommCmds.delete(cmdId);
    writeCommResult(ctx.commApiDir, cmdId, true);
    return; // Skip the save-dialog notification for programmatic exports.
  }

  const open = await vscode.window.showInformationMessage(`HTML export saved to ${path.basename(uri.fsPath)}`, 'Open');
  if (open === 'Open') {
    await vscode.env.openExternal(uri);
  }
}

/** C3: Python API comm replies. */
export async function handleApiReply(
  m: Extract<import('../../shared/protocol').ToHost, { type: 'apiReply' }>,
  ctx: PanelCtx,
): Promise<void> {
  const pending = ctx.pendingCommCmds.get(m.commandId);
  if (!pending || !ctx.commApiDir) return;
  ctx.pendingCommCmds.delete(m.commandId);
  if (pending.name === 'savePng' && m.ok && m.bytes) {
    // Write PNG bytes to the Python-provided path, then write status file.
    const pngPath = pending.args['path'] as string | undefined;
    if (pngPath) {
      try {
        fssync.mkdirSync(path.dirname(pngPath), { recursive: true });
        fssync.writeFileSync(pngPath, m.bytes);
        writeCommResult(ctx.commApiDir, m.commandId, true);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        writeCommResult(ctx.commApiDir, m.commandId, false, msg);
      }
    } else {
      writeCommResult(ctx.commApiDir, m.commandId, false, 'savePng: no path in command args');
    }
  } else {
    // For all other commands, write a simple ok/error status file.
    writeCommResult(ctx.commApiDir, m.commandId, m.ok, m.error);
  }
  // Commands don't wait for their result in the kernel, so failures are shown here.
  // Strip tracebacks: show only the first line so stack frames don't appear in the UI.
  if (!m.ok) {
    const shortError = (m.error ?? `${pending.name} failed`).split('\n')[0];
    void vscode.window.showWarningMessage(`Atlas (Python API): ${shortError}`);
  }
}
