<script lang="ts">
import type { Atlas, SidebarTab } from '../atlas.svelte';
import MapTab from './MapTab.svelte';
import ExploreTab from './ExploreTab.svelte';
import AnnotateTab from './AnnotateTab.svelte';
import ExportTab from './ExportTab.svelte';
import { formatCount } from '../logic';
import { frameKindLabel } from '../frameKind';
import { applySearchFilter } from '../atlas/settingsSearch';
import { keyPlatform, settingsSearchShortcut } from '../input/shortcut';

let { atlas }: { atlas: Atlas } = $props();

const tabs: { id: SidebarTab; label: string; hint: string }[] = [
  { id: 'explore', label: 'Explore', hint: 'Color, size, filter, time, display, selection, layers, grid mode, compare with layout and tooltip' },
  { id: 'annotate', label: 'Annotate', hint: 'Labels, title, annotations, tags, brush tagging and shapes' },
  { id: 'export', label: 'Export', hint: 'Image, interactive HTML, video, to the DataFrame, code and DataMapPlot' },
  { id: 'layout', label: 'Layout', hint: 'Layout mode, data, UMAP parameters and result' },
];

function onKey(e: KeyboardEvent) {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight' && e.key !== 'Home' && e.key !== 'End') return;
  const i = tabs.findIndex((t) => t.id === atlas.ui.tab);
  const next =
    e.key === 'ArrowRight'
      ? i + 1
      : e.key === 'ArrowLeft'
        ? i - 1
        : e.key === 'Home'
          ? 0
          : tabs.length - 1; // End
  e.preventDefault();
  const t = tabs[(next + tabs.length) % tabs.length];
  atlas.setTab(t.id);
  document.getElementById(`tab-${t.id}`)?.focus();
}

// ── Settings search ──────────────────────────────────────────────────────────

let searchInput: HTMLInputElement | undefined = $state();
const searching = $derived(atlas.settingsQuery !== '');
const results = $derived(atlas.settingsResults);
const searchPlaceholder = $derived(
  `Filter settings… (${settingsSearchShortcut(keyPlatform(atlas.platform))})`,
);

/** Focus the search input.  Called from the Ctrl/Cmd+F handler. */
function focusSearch() {
  searchInput?.focus();
  searchInput?.select();
}

/** Handle keydown on the .controls wrapper (for Ctrl/Cmd+F). */
function onControlsKey(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key === 'f' && !e.altKey && !e.shiftKey) {
    e.preventDefault();
    focusSearch();
  }
}

function onSearchInput(e: Event) {
  atlas.setSettingsQuery((e.target as HTMLInputElement).value);
}

function onSearchKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    atlas.clearSettingsQuery();
    // Return focus to the active tab button so the user can keep navigating.
    document.getElementById(`tab-${atlas.ui.tab}`)?.focus();
  }
}

function clearSearch() {
  atlas.clearSettingsQuery();
  document.getElementById(`tab-${atlas.ui.tab}`)?.focus();
}

// ── DOM-level per-row filtering and DOM-based counts ────────────────────────

let tabPanels: HTMLElement | undefined = $state();
/** Per-tab visible-row counts derived from the DOM pass (not the index). */
let domCounts: Record<string, number> = $state({});

/** Count visible control rows per tab panel after applySearchFilter has run.
 *
 * Section-level matched sections (data-section-match) count as 1 regardless
 * of how many rows they contain.  Normal sections count each visible row.
 */
function countVisible(root: HTMLElement): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const t of tabs) {
    const panel = root.querySelector(`#panel-${t.id}`);
    if (!panel) { counts[t.id] = 0; continue; }
    let n = 0;
    // Each section-level matched section counts as one
    n += panel.querySelectorAll('.section[data-section-match], .effects-body[data-section-match]').length;
    // Normal visible rows in sections WITHOUT a section-level match
    for (const el of panel.querySelectorAll<HTMLElement>(
      '.section:not([data-section-match]) > *, .effects-body:not([data-section-match]) > *',
    )) {
      if (el.hasAttribute('data-search-hidden')) continue;
      if (el.tagName === 'DETAILS') continue;
      if (el.classList.contains('hint') || el.classList.contains('muted')) continue;
      if (el.matches('[data-help-id]') || el.querySelector('[data-help-id]')) n++;
    }
    // Layer cards in sections WITHOUT a section-level match
    n += panel.querySelectorAll(
      '.section:not([data-section-match]) [data-setting-label]:not([data-search-hidden]),' +
      '.effects-body:not([data-section-match]) [data-setting-label]:not([data-search-hidden])',
    ).length;
    counts[t.id] = n;
  }
  return counts;
}

$effect(() => {
  if (!tabPanels) return;

  const apply = () => {
    applySearchFilter(tabPanels!, results, atlas.settingsQuery);
    domCounts = atlas.settingsQuery.trim() ? countVisible(tabPanels!) : {};
  };

  apply();

  if (!atlas.settingsQuery.trim()) return;

  // Re-apply after Svelte structural DOM updates (e.g. {#each} re-renders).
  // We watch childList only — setting `hidden` (an attribute change) will
  // NOT retrigger this, so there is no infinite loop.
  const obs = new MutationObserver(apply);
  obs.observe(tabPanels, { childList: true, subtree: true });

  return () => obs.disconnect();
});
</script>

<!-- tabindex="-1" lets the div receive focus events for key routing -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div class="controls" role="region" aria-label="Settings" tabindex="-1" onkeydown={onControlsKey}>
  <header>
    <h1 title={atlas.variable}>{atlas.variable}</h1>
    {#if atlas.describe}
      <div class="sub">
        {frameKindLabel(atlas.describe.frameKind)} · {formatCount(atlas.describe.nRows)} rows × {formatCount(atlas.describe.nCols)} columns
      </div>
    {/if}
  </header>

  <!-- Settings search field (collapses to height 0 when inactive/unfocused) -->
  <div class="settings-search-row" class:active={searching}>
    <div class="settings-search-box" class:active={searching}>
      <span class="codicon codicon-search settings-search-icon" aria-hidden="true"></span>
      <input
        bind:this={searchInput}
        class="settings-search-input"
        type="text"
        placeholder={searchPlaceholder}
        aria-label="Filter settings"
        value={atlas.settingsQuery}
        oninput={onSearchInput}
        onkeydown={onSearchKey}
      />
      {#if searching}
        <button class="settings-search-clear" onclick={clearSearch} title="Clear search (Esc)" aria-label="Clear search">
          <span class="codicon codicon-close" aria-hidden="true"></span>
        </button>
      {/if}
    </div>
  </div>

  <!-- Match count summary: "6 in Explore · 2 in Annotate" (shown while searching) -->
  {#if searching && Object.keys(domCounts).length > 0}
    <div class="settings-search-counts" aria-live="polite">
      {#each tabs.filter(t => (domCounts[t.id] ?? 0) > 0) as t, i (t.id)}
        {#if i > 0}<span class="settings-search-counts-sep" aria-hidden="true">·</span>{/if}
        <button class="settings-search-counts-link" onclick={() => atlas.setTab(t.id)}>{domCounts[t.id]} in {t.label}</button>
      {:else}
        <span class="settings-no-results">No settings match "{atlas.settingsQuery}"</span>
      {/each}
    </div>
  {/if}

  <!-- Positron segmented toggle: 20px high, 6px corners, outlined active item. -->
  <div class="tabs" role="tablist" aria-label="Control groups" tabindex="-1">
    {#each tabs as t (t.id)}
      <button id="tab-{t.id}" role="tab"
        class="tab"
        class:active={atlas.ui.tab === t.id}
        aria-selected={atlas.ui.tab === t.id}
        aria-controls="panel-{t.id}"
        tabindex={atlas.ui.tab === t.id ? 0 : -1}
        title={t.hint}
        onkeydown={onKey}
        onclick={() => atlas.setTab(t.id)}>
        {t.label}
      </button>
    {/each}
  </div>

  <!-- All panels stay mounted (hidden when inactive) so their state survives tab switches.
       Only this part scrolls; the header and the tabs stay at the top. -->
  <div class="tab-panels" bind:this={tabPanels}>
  <div id="panel-explore" class="tab-panel" role="tabpanel" aria-labelledby="tab-explore" hidden={atlas.ui.tab !== 'explore'}>
    <ExploreTab {atlas} />
    {#if searching && atlas.ui.tab === 'explore' && results.tabCounts.explore === 0}
      <div class="settings-no-match" data-testid="settings-no-match">No settings match "{atlas.settingsQuery}"</div>
    {/if}
  </div>
  <div id="panel-annotate" class="tab-panel" role="tabpanel" aria-labelledby="tab-annotate" hidden={atlas.ui.tab !== 'annotate'}>
    <AnnotateTab {atlas} />
    {#if searching && atlas.ui.tab === 'annotate' && results.tabCounts.annotate === 0}
      <div class="settings-no-match" data-testid="settings-no-match">No settings match "{atlas.settingsQuery}"</div>
    {/if}
  </div>
  <div id="panel-export" class="tab-panel" role="tabpanel" aria-labelledby="tab-export" hidden={atlas.ui.tab !== 'export'}>
    <ExportTab {atlas} />
    {#if searching && atlas.ui.tab === 'export' && results.tabCounts.export === 0}
      <div class="settings-no-match" data-testid="settings-no-match">No settings match "{atlas.settingsQuery}"</div>
    {/if}
  </div>
  <div id="panel-layout" class="tab-panel" role="tabpanel" aria-labelledby="tab-layout" hidden={atlas.ui.tab !== 'layout'}>
    <MapTab {atlas} />
    {#if searching && atlas.ui.tab === 'layout' && results.tabCounts.layout === 0}
      <div class="settings-no-match" data-testid="settings-no-match">No settings match "{atlas.settingsQuery}"</div>
    {/if}
  </div>
  </div>
</div>

<style>
/* ── O: settings search ── */
/* Always-visible compact row; height included in sidebar header geometry. */
.settings-search-row { padding: 2px 0 4px; flex-shrink: 0; }
.settings-search-box {
  display: flex;
  align-items: center;
  gap: 4px;
  border: 1px solid var(--vscode-input-border, var(--border));
  border-radius: 4px;
  padding: 2px 6px;
  background: var(--vscode-input-background, var(--panel));
}
.settings-search-box.active { border-color: var(--vscode-focusBorder, #0078d4); }
.settings-search-icon { color: var(--muted); flex: none; font-size: 14px; }
.settings-search-input {
  flex: 1;
  border: none;
  background: transparent;
  color: var(--fg);
  font-size: 12px;
  outline: none;
  padding: 0;
  min-width: 0;
}
/* type="text" avoids conflicting with existing input[type="search"] selectors in harness scenarios */
.settings-search-clear {
  background: transparent;
  border: none;
  color: var(--muted);
  cursor: pointer;
  flex: none;
  padding: 0;
  line-height: 1;
}
.settings-search-clear:hover { color: var(--fg); }
/* Match summary line: "6 in Explore · 2 in Annotate" */
.settings-search-counts {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0;
  padding: 0 0 4px;
  font-size: 11px;
  color: var(--muted);
  line-height: 16px;
}
.settings-search-counts-sep { color: var(--muted); padding: 0 3px; user-select: none; }
.settings-search-counts-link {
  background: transparent;
  border: none;
  padding: 0;
  margin: 0;
  cursor: pointer;
  color: var(--vscode-textLink-foreground, #3794ff);
  font-size: 11px;
  line-height: 16px;
  text-decoration: none;
}
.settings-search-counts-link:hover { text-decoration: underline; }
.settings-no-results {
  font-size: 11px;
  color: var(--muted);
  line-height: 16px;
}
/* data-search-hidden is set via JS on elements in child components → needs :global() */
:global([data-search-hidden]) { display: none !important; }
.settings-no-match {
  color: var(--muted);
  font-size: 0.9em;
  padding: 12px 4px;
  text-align: center;
}
</style>
