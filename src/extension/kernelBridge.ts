import type * as vscode from 'vscode';
import type { PositronApi } from './positron';
import type { JobStatus } from '../shared/protocol';
import type { KernelLanguage } from './language/index';
import { python } from './language/python';

// Re-export pyStr from the Python language module for callers that use it (extension.ts).
export { pyStr } from './language/python';

export class KernelError extends Error {
  constructor(
    message: string,
    readonly detail?: string,
    readonly code?: string,
  ) {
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
  /** The language this bridge talks to. */
  readonly language: KernelLanguage;

  constructor(
    private readonly positron: PositronApi,
    public sessionId: string,
    language: KernelLanguage | string,
    private readonly modulePath: string,
    private readonly version: string,
    private readonly log: vscode.LogOutputChannel,
  ) {
    // Accept a KernelLanguage object or a plain language-id string (backward compat).
    this.language = typeof language === 'string' ? python : language;
  }

  /** Set when the helper vanished from a session it was loaded in (the kernel restarted). */
  restartSeen = false;

  /** Language identifier (e.g. 'python'). */
  get languageId(): string {
    return this.language.id;
  }

  private async evaluate(code: string, token?: vscode.CancellationToken): Promise<unknown> {
    let res: Awaited<ReturnType<PositronApi['runtime']['evaluateCode']>>;
    try {
      res = await this.positron.runtime.evaluateCode(this.language.id, code, token, this.sessionId);
    } catch (e) {
      // Positron rejects with a plain object for kernel errors (e.g. R's stop() in the
      // bootstrap); without this, callers show "[object Object]" instead of the message.
      throw toError(e);
    }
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
    await this.evaluate(this.language.bootstrapCode(this.modulePath, this.version));
    // On the very first load of this session, call cleanup_all() if the helper exposes it.
    // The hasattr guard keeps this safe with older helper versions that lack cleanup_all().
    // The module-level cleanedSessions set guarantees at most one call per session even when
    // multiple panels share the same kernel session.
    if (!cleanedSessions.has(this.sessionId)) {
      cleanedSessions.add(this.sessionId);
      await this.evaluate(this.language.cleanupAllCode()).catch((e) => {
        this.log.debug(`cleanup_all skipped: ${e instanceof Error ? e.message : String(e)}`);
      });
    }
    this.loaded = true;
  }

  /** Call a helper function and parse its JSON result; throws KernelError when ok=false. */
  async call<T = unknown>(fn: string, ...args: unknown[]): Promise<T> {
    await this.ensureLoaded();
    let raw = await this.evaluate(this.language.callCode(fn, args));
    let parsed = parse(raw);
    if (parsed && parsed['ok'] === false && parsed['error'] === '__not_loaded__') {
      // Kernel restarted: the module is gone. Reload and retry once.
      if (this.loaded) this.restartSeen = true;
      await this.ensureLoaded(true);
      raw = await this.evaluate(this.language.callCode(fn, args));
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
        return {
          ok: true,
          jobId,
          task: '',
          stage: 'superseded',
          progress: 0,
          message: '',
          error: null,
          result: {},
          outputs: [],
          elapsed: 0,
          stale: false,
        };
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

/** Turn whatever evaluateCode rejected with into an Error that carries the kernel's message. */
export function toError(e: unknown): Error {
  if (e instanceof Error) return e;
  if (typeof e === 'string') return new KernelError(e);
  if (typeof e === 'object' && e !== null) {
    const o = e as Record<string, unknown>;
    const pick = (...keys: string[]) => keys.map((k) => o[k]).find((v) => typeof v === 'string' && v.length > 0) as
      | string
      | undefined;
    const message = pick('message', 'evalue', 'name', 'ename');
    const tb = Array.isArray(o['traceback']) ? (o['traceback'] as unknown[]).join('\n') : pick('traceback');
    if (message) return new KernelError(message, tb);
    try {
      return new KernelError(JSON.stringify(e).slice(0, 500), tb);
    } catch {
      // fall through for cyclic objects
    }
  }
  return new KernelError(String(e));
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
