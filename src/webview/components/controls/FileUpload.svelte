<script lang="ts">
/**
 * A themed file-upload control.
 *
 * Renders a secondary button that triggers a hidden native <input type="file">,
 * the chosen file name (or fallback text), and a Clear button when a file is set.
 * The native input is visually hidden but remains in the DOM so Playwright's
 * setInputFiles can target it.
 */

interface Props {
  /** accept attribute forwarded to the native input, e.g. "image/*". */
  accept?: string;
  /** Button label text. */
  label?: string;
  /** Displayed file name, or '' / undefined when nothing is chosen. */
  fileName?: string;
  /** Text shown when no file is chosen. */
  emptyLabel?: string;
  /** Called when the user picks a file. */
  onchange?: (e: Event) => void;
  /** Called when the user clicks Clear. */
  onclear?: () => void;
  /** aria-label for the outer group. */
  ariaLabel?: string;
}

let {
  accept = '*',
  label = 'Choose file…',
  fileName = '',
  emptyLabel = 'No file',
  onchange,
  onclear,
  ariaLabel,
}: Props = $props();

let inputEl: HTMLInputElement | undefined = $state();

function triggerInput() {
  inputEl?.click();
}
</script>

<!-- role="group" so screen readers announce the group label; the button and name are inside. -->
<div class="file-upload" role="group" aria-label={ariaLabel}>
  <!-- Hidden native input — visually invisible but reachable by setInputFiles. -->
  <input
    bind:this={inputEl}
    type="file"
    {accept}
    class="file-upload-input"
    aria-hidden="true"
    tabindex="-1"
    style="display:none"
    {onchange}
  />
  <button type="button" class="file-upload-btn" onclick={triggerInput} aria-label={label}>
    <span class="codicon codicon-file-media" aria-hidden="true"></span>
    {label}
  </button>
  <span class="file-upload-name" aria-live="polite" title={fileName || emptyLabel}>
    {fileName || emptyLabel}
  </span>
  {#if fileName}
    <button
      type="button"
      class="file-upload-clear"
      onclick={onclear}
      title="Clear"
      aria-label="Clear file"
    >
      <span class="codicon codicon-close" aria-hidden="true"></span>
    </button>
  {/if}
</div>

<style>
  .file-upload {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .file-upload-btn {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 2px 8px;
    font-size: 0.85em;
    white-space: nowrap;
  }
  .file-upload-btn .codicon {
    font-size: 13px;
  }
  .file-upload-name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.85em;
    color: var(--vscode-descriptionForeground, var(--muted, #999));
  }
  .file-upload-clear {
    flex-shrink: 0;
    background: none;
    border: none;
    cursor: pointer;
    padding: 2px;
    color: var(--vscode-descriptionForeground, var(--muted, #999));
    display: flex;
    align-items: center;
  }
  .file-upload-clear:hover {
    color: var(--vscode-editor-foreground, #ccc);
    background: none;
  }
  .file-upload-clear .codicon {
    font-size: 12px;
  }
</style>
