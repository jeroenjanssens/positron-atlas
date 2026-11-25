import * as path from 'node:path';
import type { KernelLanguage } from './index';
import { isAllowedOverlayVariable } from '../varName';

/** Module name used in sys.modules for the Python kernel helper. */
export const KERNEL_MODULE = '_positron_atlas';

/** Python string literal for an arbitrary JS string (JSON string escapes are valid Python). */
export function pyStr(s: string): string {
  return JSON.stringify(s);
}

/** Python KernelLanguage implementation.  Reproduces the exact code strings from kernelBridge.ts. */
export const python: KernelLanguage = {
  id: 'python',

  matchesSession(meta) {
    return meta.languageId === 'python';
  },

  helperPath(extUri) {
    return path.join(extUri.fsPath, 'python', 'positron_atlas_kernel.py');
  },

  bootstrapCode(helperPath, version) {
    const src = [
      'import sys, importlib.util as u',
      `m = sys.modules.get(${pyStr(KERNEL_MODULE)})`,
      `if m is None or getattr(m, "VERSION", None) != ${pyStr(version)} or getattr(m, "__file__", None) != ${pyStr(helperPath)}:`,
      `    s = u.spec_from_file_location(${pyStr(KERNEL_MODULE)}, ${pyStr(helperPath)})`,
      '    m = u.module_from_spec(s)',
      `    sys.modules[${pyStr(KERNEL_MODULE)}] = m`,
      '    s.loader.exec_module(m)',
    ].join('\n');
    return `__import__("builtins").exec(${pyStr(src)}, {})`;
  },

  cleanupAllCode() {
    return (
      `(lambda m: m.cleanup_all() if m is not None and hasattr(m, 'cleanup_all') else None)` +
      `(__import__("sys").modules.get(${pyStr(KERNEL_MODULE)}))`
    );
  },

  callCode(fn, args) {
    const payload = pyStr(JSON.stringify(args));
    return (
      `(lambda m: m.${fn}(*__import__("json").loads(${payload})) if m is not None ` +
      `else '{"ok": false, "error": "__not_loaded__"}')(__import__("sys").modules.get(${pyStr(KERNEL_MODULE)}))`
    );
  },

  viewFrameCode(varName) {
    return `%view ${varName}`;
  },

  /** Overlay variable allow-list: delegates to the shared isAllowedOverlayVariable regex. The R helper extends this for R-specific forms. */
  isValidExpression(expr) {
    return isAllowedOverlayVariable(expr);
  },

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
