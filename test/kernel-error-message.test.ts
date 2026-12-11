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
