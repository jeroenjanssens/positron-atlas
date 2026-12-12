/**
 * Svelte 5 action: makes a `type="text"` input behave like a locale-independent
 * numeric field.
 *
 * - Accepts "." or "," as the decimal separator (normalises to "." on change).
 * - ArrowUp/ArrowDown step by `step` (Shift: ×10), clamped to [min, max].
 * - Dispatches a bubbling "change" event after every arrow-key step so that the
 *   host component's `onchange` / `commit` handler fires as usual.
 */

export interface NumInputOpts {
  min?: number;
  max?: number;
  step?: number;
}

/** Parse a user-typed string; accepts "," or "." as decimal separator. */
export function parseNum(s: string): number {
  return Number(s.replace(',', '.'));
}

/**
 * Round `v` to the same number of decimal places implied by `step`.
 * Avoids floating-point artifacts when stepping (e.g. 0.1 + 0.01 = 0.11000…).
 */
function roundToStep(v: number, step: number): number {
  if (step <= 0) return v;
  const decimals = Math.max(0, Math.ceil(-Math.log10(step)));
  return parseFloat(v.toFixed(decimals));
}

function clamp(v: number, min: number | undefined, max: number | undefined): number {
  let r = v;
  if (min !== undefined && r < min) r = min;
  if (max !== undefined && r > max) r = max;
  return r;
}

export function numInput(node: HTMLInputElement, opts: NumInputOpts = {}) {
  let { min, max, step = 1 } = opts;

  function onKeydown(e: KeyboardEvent) {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const current = parseNum(node.value);
    if (!Number.isFinite(current)) return;
    const s = step ?? 1;
    const delta = e.shiftKey ? s * 10 : s;
    const raw = current + (e.key === 'ArrowUp' ? delta : -delta);
    const next = clamp(roundToStep(raw, s), min, max);
    node.value = String(next);
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }

  node.addEventListener('keydown', onKeydown);

  return {
    update(newOpts: NumInputOpts) {
      min = newOpts.min;
      max = newOpts.max;
      step = newOpts.step ?? 1;
    },
    destroy() {
      node.removeEventListener('keydown', onKeydown);
    },
  };
}
