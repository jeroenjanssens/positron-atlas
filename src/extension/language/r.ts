import * as path from 'node:path';
import type { KernelLanguage } from './index';
import { isAllowedOverlayVariableR } from '../varName';

/**
 * Escape an arbitrary JS string as an R double-quoted string literal.
 *
 * JSON.stringify already encodes string content as JSON escape sequences
 * (e.g. a literal newline in a value becomes the two-character sequence \n).
 * All we need is to re-escape the two characters that differ between JSON and
 * R double-quoted strings: backslash → \\ and double-quote → \".
 *
 * This is safe for all JSON payload content including embedded quotes,
 * backslashes, unicode, and control characters.
 *
 * Test cases verified in test/kernel-language.test.ts.
 */
export function rStr(s: string): string {
  return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

/** R KernelLanguage implementation. */
export const r: KernelLanguage = {
  id: 'r',

  matchesSession(meta) {
    return meta.languageId === 'r';
  },

  helperPath(extUri) {
    return path.join(extUri.fsPath, 'r', 'positron_atlas_kernel.R');
  },

  /**
   * Bootstrap expression that:
   * 1. Checks whether the helper is already loaded with the correct version.
   * 2. Verifies that jsonlite is available (clear error if not).
   * 3. Sources the helper into a private env stored in options(.positron_atlas_env).
   *
   * The env's parent is baseenv() (not globalenv()) so the helper cannot see
   * user variables and must qualify all package calls.  This matches how
   * test/contract/r_driver.R loads it.
   */
  bootstrapCode(helperPath, version) {
    return [
      `local({`,
      `  e <- getOption(".positron_atlas_env")`,
      `  if (!is.null(e) && identical(e$ATLAS_VERSION, ${rStr(version)})) return(invisible(NULL))`,
      `  if (!requireNamespace("jsonlite", quietly = TRUE)) {`,
      `    stop("Atlas needs the jsonlite package in this R session: install.packages('jsonlite')")`,
      `  }`,
      `  priv <- new.env(parent = baseenv())`,
      `  sys.source(${rStr(helperPath)}, envir = priv, keep.source = FALSE)`,
      `  options(.positron_atlas_env = priv)`,
      `  invisible(NULL)`,
      `})`,
    ].join('\n');
  },

  cleanupAllCode() {
    return [
      `local({`,
      `  e <- getOption(".positron_atlas_env")`,
      `  if (!is.null(e) && is.function(e$cleanup_all)) e$cleanup_all()`,
      `  invisible(NULL)`,
      `})`,
    ].join('\n');
  },

  /**
   * Expression that calls the helper function `fn` with positional args.
   *
   * Args are encoded as a JSON array and decoded inside R with jsonlite::fromJSON.
   * simplifyVector=FALSE keeps lists as R lists rather than coercing to vectors.
   *
   * The outer (function(){...})() wrapper makes the whole expression a single
   * R expression that evaluateCode can run as silent = TRUE.
   */
  callCode(fn, args) {
    const payload = rStr(JSON.stringify(args));
    return [
      `(function() {`,
      `  local({`,
      `    e <- getOption(".positron_atlas_env")`,
      `    if (is.null(e)) return('{"ok":false,"error":"__not_loaded__"}')`,
      `    args <- jsonlite::fromJSON(${payload}, simplifyVector = FALSE)`,
      `    do.call(e$${fn}, args)`,
      `  })`,
      `})()`,
    ].join('\n');
  },

  viewFrameCode(varName) {
    return `View(${varName})`;
  },

  /** R-specific expression validator (variable allow-list extension). */
  isValidExpression(expr) {
    return isAllowedOverlayVariableR(expr);
  },

  /**
   * R errors from evaluateCode are plain JS objects (not Error instances)
   * with keys {code, data, message, name} as documented in docs/r-support.md §1.
   * String(e) → '[object Object]'; the message is in e.message.
   */
  parseError(e) {
    const message =
      e instanceof Error
        ? e.message
        : typeof e === 'object' && e !== null && 'message' in e
          ? String((e as { message: unknown }).message)
          : String(e);
    return { message };
  },
};
