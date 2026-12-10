<script lang="ts">
import type { Snippet } from 'svelte';
import type { Atlas } from '../atlas.svelte';

interface Props {
  atlas: Atlas;
  /** Stable id; the open/closed state persists with the tab. */
  id: string;
  title: string;
  children: Snippet;
}
let { atlas, id, title, children }: Props = $props();

// When a settings search is active:
//   - hide sections with no matches
//   - force-open sections that have matches (without writing to ui.closed)
// When idle, use the normal persisted open/closed state.
const searching = $derived(atlas.settingsQuery !== '');
const hasMatch = $derived(searching && atlas.settingsResults.sectionHasMatch(id));
const open = $derived(searching ? hasMatch : !atlas.ui.closed.includes(id));
const hidden = $derived(searching && !hasMatch);
</script>

<details class="group" data-section={id} {open} {hidden}
  ontoggle={(e) => {
    // Don't persist the open state while searching (search manages it).
    if (!searching) atlas.setSectionOpen(id, (e.currentTarget as HTMLDetailsElement).open);
  }}>
  <summary>
    <span class="codicon {open ? 'codicon-chevron-down' : 'codicon-chevron-right'}" aria-hidden="true"></span>
    {title}
  </summary>
  <div class="section">
    {@render children()}
  </div>
</details>
