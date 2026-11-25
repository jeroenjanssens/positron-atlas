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

/**
 * Return a stable subarray view for the given (source, start, end) triple.
 *
 * TypedArray.subarray() always allocates a new view object, which breaks
 * identity-based memoization (the new object !== the previous one, even if the
 * underlying buffer and range are identical). stableSubarray caches views in a
 * WeakMap keyed by the source array, so the same view object is returned on
 * every call with the same arguments. When the source array is garbage-collected
 * the cache entries are cleaned up automatically.
 *
 * Usage:
 *   // instead of:   atlas.colorValues.subarray(0, placed)
 *   //         use:  stableSubarray(atlas.colorValues, 0, placed)
 */
type SubarraySource = { subarray(start: number, end: number): SubarraySource };
const _subarrayCache = new WeakMap<object, Map<string, unknown>>();

export function stableSubarray<T extends SubarraySource>(src: T, start: number, end: number): T {
  let byKey = _subarrayCache.get(src as object);
  if (!byKey) {
    byKey = new Map<string, unknown>();
    _subarrayCache.set(src as object, byKey);
  }
  const key = `${start}:${end}`;
  let view = byKey.get(key) as T | undefined;
  if (!view) {
    view = src.subarray(start, end) as T;
    byKey.set(key, view);
  }
  return view;
}
