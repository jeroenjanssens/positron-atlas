/** Handlers for selection messages: selectionFrame, compareSelection, selectionChanged. */
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { bytesFromPayload } from '../binaryUtil';
import type { SelectionComparison } from '../../shared/protocol';
import type { PanelCtx } from './ctx';

type SelectionFrame = Extract<import('../../shared/protocol').ToHost, { type: 'selectionFrame' }>;
type CompareSelection = Extract<import('../../shared/protocol').ToHost, { type: 'compareSelection' }>;
type SelectionChanged = Extract<import('../../shared/protocol').ToHost, { type: 'selectionChanged' }>;

export async function handleSelectionFrame(m: SelectionFrame, ctx: PanelCtx): Promise<void> {
  const r = await withMask(
    m.mask,
    // An empty base name means the kernel's default (<variable>_selection, or <variable>_sel in R).
    (p) =>
      ctx.bridge.call<{ variable: string; rows: number }>('selection_frame', ctx.requireJob(), p, m.baseName ?? ''),
    ctx,
  );
  // Also create selection frames for overlay layers.
  const overlayFrames: { variable: string; rows: number }[] = [];
  if (m.overlayMasks?.length) {
    for (const om of m.overlayMasks) {
      try {
        const ovr = await withMask(
          om.mask,
          (p) =>
            ctx.bridge.call<{ ok: boolean; variable: string; rows: number }>(
              'overlay_selection_frame',
              ctx.requireJob(),
              om.layerId,
              p,
            ),
          ctx,
        );
        if (ovr.ok) overlayFrames.push({ variable: ovr.variable, rows: ovr.rows });
      } catch (e) {
        ctx.atlasCtx.log.warn(`overlay_selection_frame for ${om.layerId} failed: ${e}`);
      }
    }
  }
  ctx.post({
    type: 'selectionFrame',
    variable: r.variable,
    rows: r.rows,
    overlayFrames: overlayFrames.length ? overlayFrames : undefined,
  });
  const totalMsg = overlayFrames.length
    ? `Created ${r.variable} (${r.rows.toLocaleString('en-US')}) and ${overlayFrames.map((f) => `${f.variable} (${f.rows.toLocaleString('en-US')})`).join(', ')}.`
    : `Created ${r.variable} with ${r.rows.toLocaleString('en-US')} selected ${r.rows === 1 ? 'row' : 'rows'}.`;
  void vscode.window.showInformationMessage(totalMsg);
  // Open the new frame in the Data Explorer (viewFrameCode is the stable path for in-session variables).
  // The frame exists either way, so a failure here is only logged.
  try {
    await ctx.atlasCtx.positron.runtime.executeCode(
      ctx.bridge.language.id,
      ctx.bridge.language.viewFrameCode(r.variable),
      false,
      false,
      undefined,
      undefined,
      undefined,
      ctx.state.sessionId,
    );
  } catch (e) {
    ctx.atlasCtx.log.warn(
      `could not open ${r.variable} in the Data Explorer: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
}

export async function handleCompareSelection(m: CompareSelection, ctx: PanelCtx): Promise<void> {
  if (m.baseline) {
    // Compare A vs B: write both masks and pass baseline_path as 3rd argument.
    const result = await withMask(
      m.mask,
      async (maskPath) => {
        return await withMask(
          m.baseline!,
          (baselinePath) =>
            ctx.bridge.call<SelectionComparison & { ok: true }>(
              'compare_selection',
              ctx.requireJob(),
              maskPath,
              baselinePath,
            ),
          ctx,
        );
      },
      ctx,
    );
    ctx.post({ type: 'comparison', seq: m.seq, result });
  } else {
    const result = await withMask(
      m.mask,
      (p) => ctx.bridge.call<SelectionComparison & { ok: true }>('compare_selection', ctx.requireJob(), p),
      ctx,
    );
    ctx.post({ type: 'comparison', seq: m.seq, result });
  }
}

export async function handleSelectionChanged(m: SelectionChanged, ctx: PanelCtx): Promise<void> {
  // Forward the selection mask to the Python kernel handle via comm.
  if (ctx.commClient) {
    // Use snake_case for the wire: Python's _on_msg reads "mask_b64".
    const mask_b64 = m.mask ? Buffer.from(m.mask).toString('base64') : null;
    void Promise.resolve(
      ctx.commClient.performRpc<unknown>({
        type: 'selectionChanged',
        mask_b64,
        nKept: m.nKept,
        jobId: ctx.jobId ?? null,
      }),
    ).catch((e) =>
      ctx.atlasCtx.log.warn(`atlas comm: selection not delivered: ${e instanceof Error ? e.message : String(e)}`),
    );
  } else {
    ctx.atlasCtx.log.debug('selectionChanged: no Python API handle for this tab');
  }
}

/** Write a selection mask into the job directory for one kernel call. */
async function withMask<T>(mask: Uint8Array | string, fn: (p: string) => Promise<T>, ctx: PanelCtx): Promise<T> {
  const maskPath = path.join(ctx.jobDir.fsPath, `selection_${Date.now()}.bits`);
  await fs.writeFile(maskPath, bytesFromPayload(mask));
  try {
    return await fn(maskPath);
  } finally {
    await fs.rm(maskPath, { force: true });
  }
}
