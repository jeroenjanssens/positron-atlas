/**
 * Help texts for every user-facing setting and control in the Atlas sidebar and plot toolbar.
 *
 * Each entry has:
 *   title       – the control label as shown in the UI
 *   what        – one sentence: what it does
 *   intuition   – 1–3 sentences building intuition; mentions typical values and
 *                 what you see when you raise or lower the setting
 *   when        – (optional) when to change it from the default
 *   cost        – what a change triggers:
 *                   'reprepare' – click Apply; the full data-preparation pipeline reruns
 *                   'rebuild'   – UMAP restarts from scratch (new kNN graph + optimisation)
 *                   'live'      – applied to the running UMAP without rebuilding
 *                   'none'      – display-only or action button; no computation
 *   dataMapPlot – the equivalent umap-learn / DataMapPlot option, when one exists
 */

export interface HelpEntry {
  title: string;
  what: string;
  intuition: string;
  when?: string;
  cost: 'live' | 'rebuild' | 'reprepare' | 'none';
  dataMapPlot?: string;
}

import { HELP_DATA } from './help/data';
import { HELP_UMAP } from './help/umap';
import { HELP_EXPLORE } from './help/explore';
import { HELP_ANNOTATE } from './help/annotate';
import { HELP_EXPORT } from './help/export';
import { HELP_TOOLBAR } from './help/toolbar';

export const HELP: Record<string, HelpEntry> = {
  ...HELP_DATA,
  ...HELP_UMAP,
  ...HELP_EXPLORE,
  ...HELP_ANNOTATE,
  ...HELP_EXPORT,
  ...HELP_TOOLBAR,
};

/** Look up a help entry by its dot-separated id.  Returns undefined when not found. */
export function getHelp(id: string): HelpEntry | undefined {
  return HELP[id];
}

/** The documentation site; each help entry has a reference entry there. */
export const DOCS_URL = 'https://positron-atlas.jeroenjanssens.com';

/** URL of the reference entry for a help id (same anchors as scripts/site_reference.mjs). */
export function helpUrl(id: string): string {
  const page = id.startsWith('toolbar.') || id.startsWith('nav.') ? 'toolbar-tools' : 'panel-controls';
  return `${DOCS_URL}/reference/${page}.html#control-${id}`;
}
