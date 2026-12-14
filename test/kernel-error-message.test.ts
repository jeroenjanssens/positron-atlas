/**
 * Positron's evaluateCode rejects with a plain object for kernel errors (for example R's
 * stop() in the helper bootstrap when jsonlite is missing). The bridge must surface the
 * kernel's message, not "[object Object]".
 */
import { describe, expect, it } from 'vitest';
import { KernelBridge, KernelError, toError } from '../src/extension/kernelBridge';

const noopLog = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} } as never;

function rejectingApi(reason: unknown) {
  return {
    runtime: {
      evaluateCode: async () => {
        throw reason;
      },
    },
  } as never;
}

const JSONLITE = "Atlas needs the jsonlite package in this R session: install.packages('jsonlite')";

describe('kernel error messages', () => {
  it('ensureLoaded surfaces the message of a plain-object rejection', async () => {
    const bridge = new KernelBridge(rejectingApi({ name: 'Error', message: JSONLITE }), 's', 'r', '/x.R', '0', noopLog);
    await expect(bridge.ensureLoaded()).rejects.toSatisfy(
      (e: unknown) => e instanceof KernelError && e.message === JSONLITE && String(e).includes('jsonlite'),
    );
  });

  it('reads Jupyter-style ename/evalue and keeps the traceback', () => {
    const e = toError({ ename: 'ValueError', evalue: 'bad input', traceback: ['line 1', 'line 2'] });
    expect(e.message).toBe('bad input');
    expect((e as KernelError).detail).toBe('line 1\nline 2');
  });

  it('passes Errors through and wraps strings', () => {
    const err = new Error('boom');
    expect(toError(err)).toBe(err);
    expect(toError('plain').message).toBe('plain');
  });

  it('falls back to JSON for objects without a message', () => {
    expect(toError({ code: 7 }).message).toBe('{"code":7}');
  });
});

describe('restart detection', () => {
  function sequenceApi(results: unknown[]) {
    let i = 0;
    return {
      runtime: { evaluateCode: async () => ({ result: results[Math.min(i++, results.length - 1)], output: '' }) },
    } as never;
  }
  const notLoaded = JSON.stringify({ ok: false, error: '__not_loaded__' });
  const lost = JSON.stringify({ ok: false, error: 'Job j1 not found', code: 'unknown_job' });

  it('sets restartSeen when the helper vanished from a session it was loaded in', async () => {
    // call → __not_loaded__, bootstrap → null, retried call → unknown_job
    const bridge = new KernelBridge(sequenceApi([notLoaded, null, lost]), 's', 'python', '/m.py', '0', noopLog);
    (bridge as unknown as { loaded: boolean }).loaded = true;
    await expect(bridge.call('status', 'j1')).rejects.toSatisfy(
      (e: unknown) => e instanceof KernelError && e.code === 'unknown_job',
    );
    expect(bridge.restartSeen).toBe(true);
  });

  it('does not set it on the first load', async () => {
    const bridge = new KernelBridge(sequenceApi([null, lost]), 's', 'python', '/m.py', '0', noopLog);
    await expect(bridge.call('status', 'j1')).rejects.toBeInstanceOf(KernelError);
    expect(bridge.restartSeen).toBe(false);
  });
});
