/**
 * Lightweight memoization helpers for the webview hot paths (P3).
 */

/**
 * Wrap a function so that it re-uses the previous result when every argument
 * is strictly equal (===) to the corresponding argument of the last call.
 *
 * Useful when the same typed-array references arrive repeatedly across render
 * frames, e.g. `gatherU16(colorValues, anchorPos)` before projection settles.
 */
export function memoByIdentity<A extends readonly unknown[], R>(
  fn: (...args: A) => R,
): (...args: A) => R {
  let lastArgs: A | null = null;
  let lastResult: R;
  return function (...args: A): R {
    if (lastArgs !== null && args.length === lastArgs.length) {
      let same = true;
      for (let i = 0; i < args.length; i++) {
        if (args[i] !== lastArgs[i]) {
          same = false;
          break;
        }
      }
      if (same) return lastResult;
    }
    lastArgs = args as unknown as A;
    lastResult = fn(...args);
    return lastResult;
  };
}
