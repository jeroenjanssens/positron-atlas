/**
 * Tests that KernelBridge propagates the `code` field from kernel error responses
 * into KernelError, enabling callers to distinguish known error conditions such as
 * `unknown_job` (job evicted after idle timeout) from generic failures.
 *
 * The bridge is tested with a stubbed evaluator that returns controlled JSON.
 */
import { describe, expect, it } from 'vitest';
import type * as vscode from 'vscode';
import { KernelBridge, KernelError } from '../src/extension/kernelBridge';
import type { PositronApi } from '../src/extension/positron';

/** Minimal mock of vscode.LogOutputChannel. */
const noopLog = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
} as unknown as vscode.LogOutputChannel;

/** Minimal mock of PositronApi — only evaluateCode is used. */
function makeApi(result: unknown) {
  return {
    runtime: {
      evaluateCode: async () => ({ result, output: '' }),
    },
  } as unknown as PositronApi;
}

describe('KernelBridge error code propagation', () => {
  it('throws KernelError with code=unknown_job when kernel returns code:"unknown_job"', async () => {
    const response = JSON.stringify({ ok: false, error: 'Job abc not found', code: 'unknown_job' });
    const bridge = new KernelBridge(makeApi(response), 'sess-1', 'python', '/fake/module.py', '0.0.0', noopLog);
    // Simulate already-loaded state so ensureLoaded() does not bootstrap.
    (bridge as unknown as { loaded: boolean }).loaded = true;

    await expect(bridge.call('status', 'abc')).rejects.toSatisfy(
      (e: unknown) => e instanceof KernelError && e.code === 'unknown_job',
    );
  });

  it('propagates code=undefined when kernel error has no code field', async () => {
    const response = JSON.stringify({ ok: false, error: 'Something went wrong' });
    const bridge = new KernelBridge(makeApi(response), 'sess-2', 'python', '/fake/module.py', '0.0.0', noopLog);
    (bridge as unknown as { loaded: boolean }).loaded = true;

    await expect(bridge.call('status', 'abc')).rejects.toSatisfy(
      (e: unknown) => e instanceof KernelError && e.code === undefined,
    );
  });

  it('propagates an arbitrary code string from the kernel response', async () => {
    const response = JSON.stringify({ ok: false, error: 'Session gone', code: 'session_gone' });
    const bridge = new KernelBridge(makeApi(response), 'sess-3', 'python', '/fake/module.py', '0.0.0', noopLog);
    (bridge as unknown as { loaded: boolean }).loaded = true;

    await expect(bridge.call('noop')).rejects.toSatisfy(
      (e: unknown) => e instanceof KernelError && e.code === 'session_gone',
    );
  });

  it('does not set code on success responses', async () => {
    const response = JSON.stringify({ ok: true, result: 42 });
    const bridge = new KernelBridge(makeApi(response), 'sess-4', 'python', '/fake/module.py', '0.0.0', noopLog);
    (bridge as unknown as { loaded: boolean }).loaded = true;

    // Successful calls do not throw, so just confirm the result arrives.
    const result = await bridge.call<{ ok: boolean; result: number }>('noop');
    expect(result).toMatchObject({ ok: true, result: 42 });
  });
});
