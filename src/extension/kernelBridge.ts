import * as vscode from 'vscode';
import type { PositronApi } from './positron';
import type { JobStatus } from '../shared/protocol';

export const KERNEL_MODULE = '_positron_atlas';

/** Python string literal for an arbitrary JS string (JSON string escapes are valid Python). */
export function pyStr(s: string): string {
  return JSON.stringify(s);
}

/** Expression that loads (or reloads) the helper module without touching the user namespace. */
export function bootstrapCode(modulePath: string, version: string): string {
  const src = [
    'import sys, importlib.util as u',
    `m = sys.modules.get(${pyStr(KERNEL_MODULE)})`,
    `if m is None or getattr(m, "VERSION", None) != ${pyStr(version)} or getattr(m, "__file__", None) != ${pyStr(modulePath)}:`,
    `    s = u.spec_from_file_location(${pyStr(KERNEL_MODULE)}, ${pyStr(modulePath)})`,
    '    m = u.module_from_spec(s)',
    `    sys.modules[${pyStr(KERNEL_MODULE)}] = m`,
    '    s.loader.exec_module(m)',
  ].join('\n');
  // exec in a throwaway dict so no names leak into the user's namespace.
  return `__import__("builtins").exec(${pyStr(src)}, {})`;
}

/** Expression calling module function `fn` with JSON-serializable positional args. */
export function callCode(fn: string, args: unknown[]): string {
  const payload = pyStr(JSON.stringify(args));
  return (
    `(lambda m: m.${fn}(*__import__("json").loads(${payload})) if m is not None ` +
    `else '{"ok": false, "error": "__not_loaded__"}')(__import__("sys").modules.get(${pyStr(KERNEL_MODULE)}))`
  );
}

/**
 * Expression that calls cleanup_all() on the helper if it exists.
 * W1-A adds cleanup_all() to the Python helper; this guard prevents failures
 * when the installed helper predates that change.
 */
export function cleanupAllCode(): string {
  return (
    `(lambda m: m.cleanup_all() if m is not None and hasattr(m, 'cleanup_all') else None)` +
    `(__import__("sys").modules.get(${pyStr(KERNEL_MODULE)}))`
  );
}

export class KernelError extends Error {
  constructor(message: string, readonly detail?: string, readonly code?: string) {
    super(message);
  }
}

/**
 * Session IDs for which cleanup_all() has already been called in this process.
 * Using a module-level set (rather than a per-bridge flag) ensures that if two panels
 * share the same kernel session, only the first one to load the helper calls cleanup_all().
 * This prevents the second panel from evicting jobs that the first panel is still using.
 */
const cleanedSessions = new Set<string>();

/** Talks to the kernel helper through positron.runtime.evaluateCode (silent, JSON results). */
export class KernelBridge {
  private loaded = false;

  constructor(
    private readonly positron: PositronApi,
    public sessionId: string,
    readonly languageId: string,
    private readonly modulePath: string,
    private readonly version: string,
    private readonly log: vscode.LogOutputChannel,
  ) {}

  private async evaluate(code: string, token?: vscode.CancellationToken): Promise<unknown> {
    const res = await this.positron.runtime.evaluateCode(this.languageId, code, token, this.sessionId);
    if (res.output) {
      this.log.debug(`kernel output: ${res.output}`);
    }
    return res.result;
  }

  /** Point the bridge at another session (e.g. after a restart); the helper must be reloaded. */
  retarget(sessionId: string): void {
    if (sessionId !== this.sessionId) {
      this.sessionId = sessionId;
      this.loaded = false;
    }
  }

  async ensureLoaded(force = false): Promise<void> {
    if (this.loaded && !force) {
      return;
    }
    await this.evaluate(bootstrapCode(this.modulePath, this.version));
    // On the very first load of this session, call cleanup_all() if the helper exposes it.
    // W1-A adds cleanup_all(); the hasattr guard makes this safe on older helpers.
    // The module-level cleanedSessions set guarantees at most one call per session even when
    // multiple panels share the same kernel session.
    if (!cleanedSessions.has(this.sessionId)) {
      cleanedSessions.add(this.sessionId);
      await this.evaluate(cleanupAllCode()).catch((e) => {
        this.log.debug(`cleanup_all skipped: ${e instanceof Error ? e.message : String(e)}`);
      });
    }
    this.loaded = true;
  }

  /** Call a helper function and parse its JSON result; throws KernelError when ok=false. */
  async call<T = unknown>(fn: string, ...args: unknown[]): Promise<T> {
    await this.ensureLoaded();
    let raw = await this.evaluate(callCode(fn, args));
    let parsed = parse(raw);
    if (parsed && parsed.ok === false && parsed.error === '__not_loaded__') {
      // Kernel restarted: the module is gone. Reload and retry once.
      await this.ensureLoaded(true);
      raw = await this.evaluate(callCode(fn, args));
      parsed = parse(raw);
    }
    if (!parsed) {
      throw new KernelError(`Unexpected result from kernel for ${fn}: ${String(raw).slice(0, 200)}`);
    }
    if (parsed['ok'] === false) {
      throw new KernelError(
        typeof parsed['error'] === 'string' ? parsed['error'] : `Kernel call ${fn} failed`,
        typeof parsed['traceback'] === 'string' ? parsed['traceback'] : undefined,
        typeof parsed['code'] === 'string' ? parsed['code'] : undefined,
      );
    }
    return parsed as T;
  }

  /** Poll a job until it finishes; reports each status. */
  async waitForJob(
    jobId: string,
    onStatus: (s: JobStatus) => void,
    token?: vscode.CancellationToken,
  ): Promise<JobStatus> {
    let delay = 50;
    for (;;) {
      // A superseded wait just stops polling; the kernel cancels the old thread itself
      // when the next task starts (or on an explicit 'cancel' message).
      if (token?.isCancellationRequested) {
        return { ok: true, jobId, task: '', stage: 'superseded', progress: 0, message: '', error: null, result: {}, outputs: [], elapsed: 0, stale: false };
      }
      const s = await this.call<JobStatus>('status', jobId);
      if (token?.isCancellationRequested) {
        continue;
      }
      onStatus(s);
      if (s.stage === 'done' || s.stage === 'error' || s.stage === 'cancelled') {
        return s;
      }
      await new Promise((r) => setTimeout(r, delay));
      delay = Math.min(150, delay * 1.5);
    }
  }
}

function parse(raw: unknown): Record<string, unknown> | undefined {
  if (typeof raw === 'string') {
    try {
      const v = JSON.parse(raw);
      return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : undefined;
    } catch {
      return undefined;
    }
  }
  if (typeof raw === 'object' && raw !== null) {
    return raw as Record<string, unknown>;
  }
  return undefined;
}
