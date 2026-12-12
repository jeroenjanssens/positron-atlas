<script lang="ts">
import { numInput, parseNum } from './numInput.js';

interface Props {
  value?: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  wide?: boolean;
  ariaLabel?: string;
  onchange?: (e: Event) => void;
  oninput?: (e: Event) => void;
}
let {
  value = $bindable(0),
  min,
  max,
  step = 1,
  disabled = false,
  wide = false,
  ariaLabel,
  onchange,
  oninput,
}: Props = $props();

function clamp(v: number): number {
  let r = v;
  if (min !== undefined && r < min) r = min;
  if (max !== undefined && r > max) r = max;
  return r;
}

function handleChange(e: Event) {
  const inp = e.target as HTMLInputElement;
  const v = parseNum(inp.value);
  if (Number.isFinite(v)) {
    value = clamp(v);
    inp.value = String(value);
  }
  onchange?.(e);
}

function handleInput(e: Event) {
  oninput?.(e);
}
</script>

<input
  class="ctrl-num"
  class:wide
  type="text"
  inputmode="decimal"
  spellcheck="false"
  autocomplete="off"
  value={String(value)}
  {min}
  {max}
  {step}
  {disabled}
  aria-label={ariaLabel}
  use:numInput={{ min, max, step }}
  onchange={handleChange}
  oninput={handleInput}
/>
