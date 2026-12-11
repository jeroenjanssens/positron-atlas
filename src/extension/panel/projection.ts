/** Handlers for projection-related messages: prepare, estimate, project, exact, anchorUmap. */
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { bytesFromPayload } from '../binaryUtil';
import { KernelError } from '../kernelBridge';
import { readSettings } from '../settings';
import { estimateSeconds } from '../../shared/estimate';
import type { KernelOutput, PrepareTaskResult, ProjectTaskResult, ErrorTaskResult } from '../../shared/protocol';
import type { PanelCtx } from './ctx';

type Prepare = Extract<import('../../shared/protocol').ToHost, { type: 'prepare' }>;
type Estimate = Extract<import('../../shared/protocol').ToHost, { type: 'estimate' }>;
type Project = Extract<import('../../shared/protocol').ToHost, { type: 'project' }>;
type Exact = Extract<import('../../shared/protocol').ToHost, { type: 'exact' }>;
type AnchorUmap = Extract<import('../../shared/protocol').ToHost, { type: 'anchorUmap' }>;

export async function handlePrepare(m: Prepare, ctx: PanelCtx): Promise<void> {
  const job = ctx.requireJob();
  const token = ctx.newToken();
  ctx.projectionCurrent = false;
  const settings = readSettings();
  await ctx.bridge.call(
    'prepare',
    job,
    JSON.stringify({
      ...m.options,
      native: settings.nativeCore,
      neighborCacheMB: settings.neighborCacheMB,
    }),
  );
  const s = await ctx.bridge.waitForJob(
    job,
    (st) => {
      ctx.post({ type: 'status', task: 'prepare', status: st });
    },
    token,
  );
  if (s.stage === 'done') {
    const anchors = s.outputs.find((o) => o.kind === 'anchors')!;
    const anchorPos = s.outputs.find((o) => o.kind === 'anchorPos')!;
    const result = s.result as PrepareTaskResult;
    ctx.post({ type: 'prepared', result, anchors: ctx.fileRef(anchors), anchorPos: ctx.fileRef(anchorPos) });
    // coords mode: stream xy outputs after 'prepared' so the webview has
    // allocated allXY first, then signal projection done.
    if (result.coordsMode) {
      for (const o of s.outputs) {
        if (o.kind === 'xy') {
          ctx.post({ type: 'xyChunk', file: ctx.fileRef(o as KernelOutput), total: result.nKept });
        }
      }
      ctx.projectionCurrent = true;
      ctx.post({ type: 'projected', seconds: 0, exact: true });
    }
  } else if (s.stage === 'error') {
    throw new KernelError(s.error ?? 'Preparing the data failed', (s.result as ErrorTaskResult | undefined)?.traceback);
  }
}

export async function handleEstimate(_m: Estimate, ctx: PanelCtx): Promise<void> {
  const native = readSettings().nativeCore;
  const r = await ctx.bridge.call<{ flops: number; rows: number; backend: 'rust' | 'numpy' }>(
    'estimate_projection',
    ctx.requireJob(),
    native,
  );
  ctx.post({ type: 'estimate', seconds: estimateSeconds(r), rows: r.rows });
}

export async function handleProject(m: Project, ctx: PanelCtx): Promise<void> {
  const job = ctx.requireJob();
  const xyPath = path.join(ctx.jobDir.fsPath, `anchor_xy_${Date.now()}.f32`);
  await fs.writeFile(xyPath, bytesFromPayload(m.anchorXY));
  // Keep the anchor XY file so overlay projection can reuse it.
  if (ctx.anchorXYPath) {
    await fs.rm(ctx.anchorXYPath, { force: true }).catch(() => undefined);
  }
  ctx.anchorXYPath = xyPath;
  const settings = readSettings();
  // T2: pass dims to the kernel so it places into 2D or 3D output space.
  await runXYTask(
    'project',
    () =>
      ctx.bridge.call(
        'project',
        job,
        xyPath,
        JSON.stringify({
          metric: m.metric,
          seed: m.seed,
          native: settings.nativeCore,
          dims: m.dims ?? 2,
          refine: m.refine ?? null,
        }),
      ),
    false,
    ctx,
  );
}

export async function handleExact(m: Exact, ctx: PanelCtx): Promise<void> {
  const job = ctx.requireJob();
  // T2: pass dims so the kernel uses n_components=3 for 3D UMAP.
  await runXYTask(
    'exact',
    () => ctx.bridge.call('exact_umap', job, JSON.stringify({ ...m.params, engine: m.engine, dims: m.dims ?? 2 })),
    true,
    ctx,
  );
}

export async function handleAnchorUmap(m: AnchorUmap, ctx: PanelCtx): Promise<void> {
  const job = ctx.requireJob();
  const token = ctx.newToken();
  // T2: pass dims so the kernel uses n_components=3 for 3D anchor UMAP.
  // anchor_umap now runs as a background job: start it, then poll for completion.
  await ctx.bridge.call('anchor_umap', job, JSON.stringify({ ...m.params, dims: m.dims ?? 2 }));
  if (token.isCancellationRequested) return;
  const s = await ctx.bridge.waitForJob(
    job,
    (st) => {
      ctx.post({ type: 'status', task: 'anchor-umap', status: st });
    },
    token,
  );
  if (token.isCancellationRequested) return;
  if (s.stage === 'done') {
    const r = s.result as { file: string; dtype: 'f32'; length: number; shape: number[]; seconds: number };
    ctx.post({
      type: 'anchorXY',
      file: ctx.fileRef({ file: r.file, dtype: 'f32', shape: r.shape }),
      seconds: r.seconds,
    });
  } else if (s.stage === 'error') {
    throw new KernelError(s.error ?? 'anchor_umap failed', (s.result as ErrorTaskResult | undefined)?.traceback);
  }
}

/** Run a kernel task that writes xy chunk files, streaming them to the webview. */
async function runXYTask(task: string, start: () => Promise<unknown>, exact: boolean, ctx: PanelCtx): Promise<void> {
  const job = ctx.requireJob();
  const token = ctx.newToken();
  ctx.projectionCurrent = false;
  await start();
  const seen = new Set<string>();
  const s = await ctx.bridge.waitForJob(
    job,
    (st) => {
      ctx.post({ type: 'status', task, status: st });
      for (const o of st.outputs) {
        if (o.kind === 'xy' && !seen.has(o.file)) {
          seen.add(o.file);
          ctx.post({
            type: 'xyChunk',
            file: ctx.fileRef(o as KernelOutput),
            total: (st.result as ProjectTaskResult | undefined)?.nRows ?? 0,
          });
        }
      }
    },
    token,
  );
  if (s.stage === 'done') {
    ctx.projectionCurrent = true;
    const r = s.result as ProjectTaskResult | undefined;
    ctx.post({ type: 'projected', seconds: r?.seconds ?? 0, exact, backend: r?.backend });
  } else if (s.stage === 'error') {
    throw new KernelError(s.error ?? `${task} failed`, (s.result as ErrorTaskResult | undefined)?.traceback);
  }
}
