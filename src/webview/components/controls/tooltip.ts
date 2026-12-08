/**
 * Positron-style tooltips for icon buttons: `use:tooltip={{ label, description, shortcut }}`.
 *
 * One shared element in the Positron tooltip colors, below the button (above it when
 * there is no room), kept inside the window. Like Positron's action bars it appears
 * after a short delay, and at once while moving from one button to the next. It also
 * appears on keyboard focus. The node gets `aria-keyshortcuts`; give it an `aria-label`.
 */

export interface TooltipOptions {
  /** The button's name, e.g. "Fit to view". */
  label: string;
  /** One or two sentences on what it does. */
  description?: string;
  /** The formatted keyboard shortcut, e.g. "⌘G" or "Ctrl+G". */
  shortcut?: string | null;
}

/** Hover time before the first tooltip shows (Positron's action bar uses about the same). */
export const SHOW_DELAY_MS = 500;
/** After a tooltip hides, others show without delay for this long. */
export const WARM_MS = 300;
const GAP = 6;
const MARGIN = 4;

let el: HTMLDivElement | null = null;
let owner: HTMLElement | null = null;
let showTimer: ReturnType<typeof setTimeout> | null = null;
let hiddenAt = Number.NEGATIVE_INFINITY;

function element(): HTMLDivElement {
  if (!el) {
    el = document.createElement('div');
    el.className = 'tool-tooltip';
    el.setAttribute('role', 'tooltip');
    el.setAttribute('aria-hidden', 'true'); // the button's aria-label already says it
    el.hidden = true;
    document.body.appendChild(el);
  }
  return el;
}

function render(tip: HTMLDivElement, opts: TooltipOptions): void {
  tip.replaceChildren();
  const head = document.createElement('div');
  head.className = 'tool-tooltip-head';
  const label = document.createElement('span');
  label.className = 'tool-tooltip-label';
  label.textContent = opts.label;
  head.appendChild(label);
  if (opts.shortcut) {
    const kbd = document.createElement('kbd');
    kbd.className = 'tool-tooltip-key';
    kbd.textContent = opts.shortcut;
    head.appendChild(kbd);
  }
  tip.appendChild(head);
  if (opts.description) {
    const desc = document.createElement('div');
    desc.className = 'tool-tooltip-desc';
    desc.textContent = opts.description;
    tip.appendChild(desc);
  }
}

function place(tip: HTMLDivElement, node: HTMLElement): void {
  const r = node.getBoundingClientRect();
  const w = tip.offsetWidth;
  const h = tip.offsetHeight;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let top = r.bottom + GAP;
  if (top + h > vh - MARGIN && r.top - GAP - h >= MARGIN) {
    top = r.top - GAP - h;
  }
  const left = Math.min(Math.max(MARGIN, r.left + r.width / 2 - w / 2), Math.max(MARGIN, vw - w - MARGIN));
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function show(node: HTMLElement, opts: TooltipOptions): void {
  const tip = element();
  owner = node;
  render(tip, opts);
  tip.hidden = false;
  place(tip, node);
}

function hide(node?: HTMLElement): void {
  if (showTimer !== null) {
    clearTimeout(showTimer);
    showTimer = null;
  }
  if (node && owner !== node) return;
  if (el && !el.hidden) {
    el.hidden = true;
    hiddenAt = performance.now();
  }
  owner = null;
}

/** Hide whatever tooltip is showing (Escape, scrolling, the map moving). */
export function hideTooltip(): void {
  hide();
}

export function tooltip(node: HTMLElement, initial: TooltipOptions) {
  let opts = initial;
  const apply = () => {
    if (opts.shortcut) node.setAttribute('aria-keyshortcuts', opts.shortcut);
    else node.removeAttribute('aria-keyshortcuts');
  };
  apply();

  const schedule = () => {
    if (showTimer !== null) clearTimeout(showTimer);
    const warm = (el && !el.hidden) || performance.now() - hiddenAt < WARM_MS;
    if (warm) {
      show(node, opts);
      return;
    }
    showTimer = setTimeout(() => {
      showTimer = null;
      show(node, opts);
    }, SHOW_DELAY_MS);
  };
  const leave = () => hide(node);
  const onFocus = () => {
    if (node.matches(':focus-visible')) show(node, opts);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') hide(node);
  };

  // Pointer events also reach disabled buttons, so "Nothing to undo" still explains itself.
  node.addEventListener('pointerenter', schedule);
  node.addEventListener('pointerleave', leave);
  node.addEventListener('pointerdown', leave);
  node.addEventListener('focus', onFocus);
  node.addEventListener('blur', leave);
  node.addEventListener('keydown', onKey);
  window.addEventListener('scroll', hideTooltip, true);

  return {
    update(next: TooltipOptions) {
      opts = next;
      apply();
      if (owner === node && el && !el.hidden) {
        render(el, opts);
        place(el, node);
      }
    },
    destroy() {
      node.removeEventListener('pointerenter', schedule);
      node.removeEventListener('pointerleave', leave);
      node.removeEventListener('pointerdown', leave);
      node.removeEventListener('focus', onFocus);
      node.removeEventListener('blur', leave);
      node.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', hideTooltip, true);
      hide(node);
    },
  };
}
