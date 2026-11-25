/** Handlers for overlay-layer messages: prepareOverlay, projectOverlay, removeOverlay, … */
import { KernelError } from '../kernelBridge';
import type {
  KernelOutput,
  ProjectTaskResult,
  OverlayPrepareTaskResult,
  ErrorTaskResult,
  ColumnInfo,
} from '../../shared/protocol';
import type { PanelCtx } from './ctx';
import { readSettings } from '../settings';

type PrepareOverlay = Extract<import('../../shared/protocol').ToHost, { type: 'prepareOverlay' }>;
type ProjectOverlay = Extract<import('../../shared/protocol').ToHost, { type: 'projectOverlay' }>;
type RemoveOverlay = Extract<import('../../shared/protocol').ToHost, { type: 'removeOverlay' }>;
type OverlayRows = Extract<import('../../shared/protocol').ToHost, { type: 'overlayRows' }>;
type SymbolCodes = Extract<import('../../shared/protocol').ToHost, { type: 'symbolCodes' }>;
type DescribeOverlay = Extract<import('../../shared/protocol').ToHost, { type: 'describeOverlay' }>;
type SearchOverlay = Extract<import('../../shared/protocol').ToHost, { type: 'searchOverlay' }>;
type HistValuesOverlay = Extract<import('../../shared/protocol').ToHost, { type: 'histValuesOverlay' }>;

export async function handlePrepareOverlay(m: PrepareOverlay, ctx: PanelCtx): Promise<void> {
  // S1: validate the variable expression before passing to the kernel.
  if (!ctx.bridge.language.isValidExpression(m.variable)) {
    ctx.post({
      type: 'error',
      message: `Invalid layer variable: "${m.variable}". Use a name, dotted attribute, or string/integer subscript (e.g. df, df.sub, df["col"], df[0]).`,
      fatal: false,
    });
    return;
  }
  const job = ctx.requireJob();
  const token = ctx.newToken();
  await ctx.bridge.call('prepare_overlay', job, m.variable, m.layerId);
  const s = await ctx.bridge.waitForJob(
    job,
    (st) => {
      ctx.post({ type: 'status', task: 'overlay-prepare', status: st });
    },
    token,
  );
  if (s.stage === 'done') {
    const r = s.result as OverlayPrepareTaskResult;
    ctx.post({
      type: 'overlayPrepared',
      layerId: r.layerId,
      variable: m.variable,
      nRows: r.nRows,
      nKept: r.nKept,
      dims: r.dims,
    });
  } else if (s.stage === 'error') {
    throw new KernelError(s.error ?? 'Overlay prepare failed', (s.result as ErrorTaskResult | undefined)?.traceback);
  }
}

export async function handleProjectOverlay(m: ProjectOverlay, ctx: PanelCtx): Promise<void> {
  const job = ctx.requireJob();
  if (!ctx.anchorXYPath) {
    throw new Error('No anchor XY available. Run the base projection first.');
  }
  const token = ctx.newToken();
  const settings = readSettings();
  const layerId = m.layerId;
  await ctx.bridge.call(
    'project_overlay',
    job,
    layerId,
    ctx.anchorXYPath,
    JSON.stringify({ metric: m.metric, seed: m.seed, native: settings.nativeCore }),
  );
  const seen = new Set<string>();
  const s = await ctx.bridge.waitForJob(
    job,
    (st) => {
      ctx.post({ type: 'status', task: 'overlay-project', status: st });
      for (const o of st.outputs) {
        if (o.kind === 'overlayXy' && !seen.has(o.file)) {
          seen.add(o.file);
          ctx.post({
            type: 'xyChunk',
            file: ctx.fileRef(o as KernelOutput),
            total: (st.result as ProjectTaskResult | undefined)?.nRows ?? 0,
            layerId,
          });
        }
      }
    },
    token,
  );
  if (s.stage === 'done') {
    // All chunks already streamed; signal completion via a final xyChunk sweep.
    for (const o of s.outputs) {
      if (o.kind === 'overlayXy' && !seen.has(o.file)) {
        seen.add(o.file);
        ctx.post({
          type: 'xyChunk',
          file: ctx.fileRef(o as KernelOutput),
          total: (s.result as ProjectTaskResult | undefined)?.nRows ?? 0,
          layerId,
        });
      }
    }
  } else if (s.stage === 'error') {
    throw new KernelError(s.error ?? 'Overlay projection failed', (s.result as ErrorTaskResult | undefined)?.traceback);
  }
}

export async function handleRemoveOverlay(m: RemoveOverlay, ctx: PanelCtx): Promise<void> {
  const job = ctx.jobId;
  if (job) {
    await ctx.bridge.call('remove_overlay', job, m.layerId).catch(() => undefined);
  }
  ctx.post({ type: 'overlayRemoved', layerId: m.layerId });
}

export async function handleOverlayRows(m: OverlayRows, ctx: PanelCtx): Promise<void> {
  const job = ctx.jobId;
  if (!job) return;
  let r: { ok: boolean; values: Record<string, [string, string][]> };
  try {
    r = await ctx.bridge.call<{ ok: boolean; values: Record<string, [string, string][]> }>(
      'overlay_rows',
      job,
      m.layerId,
      m.indices,
      m.columns ?? null,
    );
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/layer.*not found|unknown.*layer/i.test(msg)) {
      ctx.atlasCtx.log.debug(`[${ctx.state.variable}] overlay_rows: layer removed (${msg})`);
    } else {
      ctx.atlasCtx.log.warn(`[${ctx.state.variable}] overlay_rows: ${msg}`);
      ctx.post({ type: 'error', message: `Layer data unavailable: ${msg}`, fatal: false });
    }
    return;
  }
  if (!r.ok) return;
  const values: Record<number, [string, string][]> = {};
  for (const [k, v] of Object.entries(r.values)) values[Number(k)] = v;
  ctx.post({ type: 'overlayRows', seq: m.seq, layerId: m.layerId, values });
}

export async function handleSymbolCodes(m: SymbolCodes, ctx: PanelCtx): Promise<void> {
  const r = await ctx.bridge.call<{
    file: string;
    dtype: 'f32' | 'u16';
    meta: import('../../shared/protocol').ColorMeta;
    length: number;
  }>(
    'colors',
    ctx.requireJob(),
    m.column,
    true, // forceCategorical
    8, // maxCategories (N_SYMBOLS)
  );
  const meta = r.meta as import('../../shared/protocol').CategoricalColorMeta;
  ctx.post({
    type: 'symbolCodes',
    column: m.column,
    file: ctx.fileRef({ file: r.file, dtype: r.dtype, shape: [r.length] }),
    categories: meta.kind === 'categorical' ? meta.categories : [],
  });
}

export async function handleDescribeOverlay(m: DescribeOverlay, ctx: PanelCtx): Promise<void> {
  const job = ctx.jobId;
  if (!job) return;
  try {
    const r = await ctx.bridge.call<{ ok: boolean; columns: ColumnInfo[] }>('describe_overlay', job, m.layerId);
    if (r.ok) {
      ctx.post({ type: 'overlayDescribe', layerId: m.layerId, columns: r.columns });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/layer.*not found|unknown.*layer/i.test(msg)) {
      ctx.atlasCtx.log.debug(`[${ctx.state.variable}] describe_overlay: layer removed (${msg})`);
    } else {
      ctx.atlasCtx.log.warn(`[${ctx.state.variable}] describe_overlay: ${msg}`);
      ctx.post({ type: 'error', message: `Could not load layer info: ${msg}`, fatal: false });
    }
  }
}

export async function handleSearchOverlay(m: SearchOverlay, ctx: PanelCtx): Promise<void> {
  const job = ctx.jobId;
  if (!job) return;
  try {
    const r = await ctx.bridge.call<{ ok: boolean; file?: string; count: number }>(
      'search_overlay',
      job,
      m.layerId,
      m.column,
      m.query,
      m.limit ?? 100_000,
    );
    if (r.ok && r.file && r.count > 0) {
      ctx.post({
        type: 'searchOverlayResults',
        layerId: m.layerId,
        query: m.query,
        file: ctx.fileRef({ file: r.file, dtype: 'u32', shape: [r.count] }),
        count: r.count,
      });
    } else {
      ctx.post({ type: 'searchOverlayEmpty', layerId: m.layerId, query: m.query });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/layer.*not found|unknown.*layer/i.test(msg)) {
      ctx.atlasCtx.log.debug(`[${ctx.state.variable}] search_overlay: layer removed (${msg})`);
    } else {
      ctx.atlasCtx.log.warn(`[${ctx.state.variable}] search_overlay: ${msg}`);
      ctx.post({ type: 'error', message: `Layer search failed: ${msg}`, fatal: false });
    }
  }
}

export async function handleHistValuesOverlay(m: HistValuesOverlay, ctx: PanelCtx): Promise<void> {
  const job = ctx.jobId;
  if (!job) return;
  try {
    const r = await ctx.bridge.call<{ ok: boolean; file: string; dtype: 'f32'; length: number }>(
      'hist_values_overlay',
      job,
      m.layerId,
      m.column,
    );
    if (r.ok) {
      ctx.post({
        type: 'histValuesOverlay',
        layerId: m.layerId,
        column: m.column,
        file: ctx.fileRef({ file: r.file, dtype: r.dtype, shape: [r.length] }),
      });
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (/layer.*not found|unknown.*layer/i.test(msg)) {
      ctx.atlasCtx.log.debug(`[${ctx.state.variable}] hist_values_overlay: layer removed (${msg})`);
    } else {
      ctx.atlasCtx.log.warn(`[${ctx.state.variable}] hist_values_overlay: ${msg}`);
      ctx.post({ type: 'error', message: `Layer filter values unavailable: ${msg}`, fatal: false });
    }
  }
}
