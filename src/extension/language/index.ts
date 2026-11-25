/**
 * Language abstraction for the kernel helper.
 *
 * Python implements this for 0.1.0.  R3 adds an R implementation
 * and registers it in `languages.ts`.
 */
export interface KernelLanguage {
  /** Language identifier matching runtimeMetadata.languageId. */
  readonly id: 'python' | 'r';
  /** True when a session's metadata belongs to this language. */
  matchesSession(meta: { languageId: string }): boolean;
  /**
   * Absolute path to the kernel helper file.
   * @param extUri  The extension's install root (vscode.Uri or any object with fsPath).
   */
  helperPath(extUri: { fsPath: string }): string;
  /** Bootstrap expression that loads (or reloads) the helper without polluting the user namespace. */
  bootstrapCode(helperPath: string, version: string): string;
  /** Expression that calls cleanup_all() on the helper (idempotent guard). */
  cleanupAllCode(): string;
  /** Expression calling module function `fn` with JSON-serialisable positional args. */
  callCode(fn: string, args: unknown[]): string;
  /** Code to open `varName` in the Data Explorer (e.g. %view in Python, View() in R). */
  viewFrameCode(varName: string): string;
  /** True when `expr` is a safe DataFrame expression (S1 allow-list). */
  isValidExpression(expr: string): boolean;
  /** Extract a user-facing error message and optional code from a caught evaluateCode error. */
  parseError(e: unknown): { message: string; code?: string };
}
