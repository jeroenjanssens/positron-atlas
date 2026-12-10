/**
 * Settings search — index and matcher for the sidebar search field.
 *
 * Builds a static registry of every sidebar control (by help ID, tab and
 * section / disclosure), then scores a query against the help titles and text.
 * Title matches rank above text matches so the most relevant control appears
 * first on each tab.
 */

import type { HelpEntry } from '../help';
import type { SidebarTab } from './types';
import type { Atlas } from '../atlas.svelte';

// ── Types ──────────────────────────────────────────────────────────────────────

export interface SettingsSearchResult {
  /** The original (non-trimmed) query string. */
  query: string;
  /** All help IDs that matched the query. */
  matchedHelpIds: Set<string>;
  /** Number of matching controls per tab. */
  tabCounts: Record<SidebarTab, number>;
  /** True if any matching control lives in this Section.svelte section. */
  sectionHasMatch(sectionId: string): boolean;
  /** True if any matching control lives in this inline disclosure. */
  disclosureHasMatch(disclosureKey: string): boolean;
}

/** Sentinel returned when the query is empty. */
export const EMPTY_SEARCH_RESULT: SettingsSearchResult = {
  query: '',
  matchedHelpIds: new Set(),
  tabCounts: { explore: 0, annotate: 0, export: 0, layout: 0 },
  sectionHasMatch: () => false,
  disclosureHasMatch: () => false,
};

// ── Static registry ───────────────────────────────────────────────────────────

interface IndexEntry {
  helpId: string;
  tab: SidebarTab;
  /** Id prop on the Section component, or data-section on an inline <details>. */
  sectionId: string;
  /**
   * Set for controls inside an inline <details> disclosure that is NOT a
   * Section.svelte.  Values: 'effects' | 'labelTypography' | 'labelHighlights'
   * | 'labelPositions'.  The parent sectionId is still set so the enclosing
   * section is opened when needed.
   */
  disclosureKey?: string;
}

/**
 * Every sidebar control, keyed by its help ID.
 * Keep the list exhaustive: entries that are missing will not be found.
 * Sections that use an inverted persistence key (brush, shapes) are still
 * indexed by their `data-section` value (without the `_open` suffix).
 *
 * @internal Exported for the drift-guard test in test/settings-search.test.ts.
 */
export const INDEX: IndexEntry[] = [
  // ── Layout tab ──────────────────────────────────────────────────────────
  { helpId: 'data.layout',            tab: 'layout', sectionId: 'layout' },
  { helpId: 'data.coordsX',           tab: 'layout', sectionId: 'data' },
  { helpId: 'data.coordsY',           tab: 'layout', sectionId: 'data' },
  { helpId: 'data.coordsZ',           tab: 'layout', sectionId: 'data' },
  { helpId: 'data.features',          tab: 'layout', sectionId: 'data' },
  { helpId: 'data.samplePct',         tab: 'layout', sectionId: 'data' },
  { helpId: 'data.standardize',       tab: 'layout', sectionId: 'data' },
  { helpId: 'data.pca',               tab: 'layout', sectionId: 'data' },
  { helpId: 'data.pcaDims',           tab: 'layout', sectionId: 'data' },
  { helpId: 'data.anchors',           tab: 'layout', sectionId: 'data' },
  { helpId: 'data.missingValues',     tab: 'layout', sectionId: 'data' },
  { helpId: 'data.seed',              tab: 'layout', sectionId: 'data' },
  { helpId: 'data.apply',             tab: 'layout', sectionId: 'data' },
  { helpId: 'umap.computeMode',       tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.dims',              tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.nNeighbors',        tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.minDist',           tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.spread',            tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.nEpochs',           tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.metric',            tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.seed',              tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.useGpu',            tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.repulsionStrength', tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.negativeSampleRate',tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.learningRate',      tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.restart',           tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.pause',             tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.resume',            tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.step',              tab: 'layout', sectionId: 'umap' },
  { helpId: 'umap.stop',              tab: 'layout', sectionId: 'umap' },
  { helpId: 'result.placeAll',        tab: 'layout', sectionId: 'result' },
  { helpId: 'result.refine',          tab: 'layout', sectionId: 'result' },
  { helpId: 'result.estimate',        tab: 'layout', sectionId: 'result' },

  // ── Explore tab ─────────────────────────────────────────────────────────
  { helpId: 'explore.colorBy',           tab: 'explore', sectionId: 'color' },
  { helpId: 'explore.palette',           tab: 'explore', sectionId: 'color' },
  { helpId: 'explore.treatAsCategories', tab: 'explore', sectionId: 'color' },
  { helpId: 'explore.colormap',          tab: 'explore', sectionId: 'color' },
  { helpId: 'explore.colorRange',        tab: 'explore', sectionId: 'color' },
  { helpId: 'explore.symbolBy',          tab: 'explore', sectionId: 'color' },
  { helpId: 'explore.sizeBy',            tab: 'explore', sectionId: 'size' },
  { helpId: 'explore.filterLayer',       tab: 'explore', sectionId: 'filter' },
  { helpId: 'explore.histFilter',        tab: 'explore', sectionId: 'filter' },
  { helpId: 'explore.hiddenPoints',      tab: 'explore', sectionId: 'filter' },
  { helpId: 'explore.hiddenColor',       tab: 'explore', sectionId: 'filter' },
  { helpId: 'explore.hiddenOpacity',     tab: 'explore', sectionId: 'filter' },
  { helpId: 'time.animateBy',            tab: 'explore', sectionId: 'time' },
  { helpId: 'time.windowPos',            tab: 'explore', sectionId: 'time' },
  { helpId: 'time.windowSize',           tab: 'explore', sectionId: 'time' },
  { helpId: 'time.animateSpeed',         tab: 'explore', sectionId: 'time' },
  { helpId: 'time.animateLoop',          tab: 'explore', sectionId: 'time' },
  { helpId: 'time.trackId',              tab: 'explore', sectionId: 'time' },
  { helpId: 'time.trackTime',            tab: 'explore', sectionId: 'time' },
  { helpId: 'time.trackColorBy',         tab: 'explore', sectionId: 'time' },
  { helpId: 'time.fadingTail',           tab: 'explore', sectionId: 'time' },
  { helpId: 'time.vectors',              tab: 'explore', sectionId: 'time' },
  { helpId: 'explore.mode',              tab: 'explore', sectionId: 'display' },
  { helpId: 'explore.pointSize',         tab: 'explore', sectionId: 'display' },
  { helpId: 'explore.opacity',           tab: 'explore', sectionId: 'display' },
  { helpId: 'explore.showPoints',        tab: 'explore', sectionId: 'display' },
  { helpId: 'explore.images',            tab: 'explore', sectionId: 'display' },
  { helpId: 'explore.imageWidth',        tab: 'explore', sectionId: 'display' },
  { helpId: 'explore.imageInvert',       tab: 'explore', sectionId: 'display' },
  { helpId: 'explore.orthographic3D',    tab: 'explore', sectionId: 'display' },
  { helpId: 'explore.show3DDataBox',     tab: 'explore', sectionId: 'display' },
  { helpId: 'explore.show3DFloorGrid',   tab: 'explore', sectionId: 'display' },
  { helpId: 'explore.show3DGizmo',       tab: 'explore', sectionId: 'display' },
  { helpId: 'explore.depthFade',         tab: 'explore', sectionId: 'display' },
  // Effects inline disclosure (inside Display section)
  { helpId: 'explore.background',        tab: 'explore', sectionId: 'display', disclosureKey: 'effects' },
  { helpId: 'explore.glow',              tab: 'explore', sectionId: 'display', disclosureKey: 'effects' },
  { helpId: 'explore.glowStyle',         tab: 'explore', sectionId: 'display', disclosureKey: 'effects' },
  { helpId: 'explore.glowStrength',      tab: 'explore', sectionId: 'display', disclosureKey: 'effects' },
  { helpId: 'explore.glowRadius',        tab: 'explore', sectionId: 'display', disclosureKey: 'effects' },
  { helpId: 'explore.pointShadows',      tab: 'explore', sectionId: 'display', disclosureKey: 'effects' },
  { helpId: 'explore.pointShadowOpacity',tab: 'explore', sectionId: 'display', disclosureKey: 'effects' },
  { helpId: 'explore.pointShadowSoftness',tab:'explore', sectionId: 'display', disclosureKey: 'effects' },
  { helpId: 'explore.selectionEmpty',    tab: 'explore', sectionId: 'selection' },
  { helpId: 'explore.compareSelection',  tab: 'explore', sectionId: 'selection' },
  { helpId: 'explore.savedSelections',   tab: 'explore', sectionId: 'selection' },
  { helpId: 'explore.compareAvsB',       tab: 'explore', sectionId: 'selection' },
  { helpId: 'layers.visibility',         tab: 'explore', sectionId: 'layers' },
  { helpId: 'grid.enabled',              tab: 'explore', sectionId: 'grid' },
  { helpId: 'grid.layout',               tab: 'explore', sectionId: 'grid' },
  { helpId: 'tooltip.titleColumn',       tab: 'explore', sectionId: 'tooltip' },
  { helpId: 'tooltip.fields',            tab: 'explore', sectionId: 'tooltip' },
  { helpId: 'tooltip.linkColumn',        tab: 'explore', sectionId: 'tooltip' },
  { helpId: 'tooltip.imageUrlColumn',    tab: 'explore', sectionId: 'tooltip' },
  { helpId: 'tooltip.loadImages',        tab: 'explore', sectionId: 'tooltip' },

  // ── Annotate tab ────────────────────────────────────────────────────────
  { helpId: 'labels.labelBy',           tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.labelStyle',        tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.leaderStyle',       tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.leaderColor',       tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.leaderWidth',       tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.placement',         tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.maxPerGroup',       tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.minRegionShare',    tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.maxLabels',         tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.detail',            tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.multiLevel',        tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.nameBy',            tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.outlines',          tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.outlineStyle',      tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.addToFrame',        tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.fineColumn',        tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.minSize',           tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.maxSize',           tab: 'annotate', sectionId: 'labels' },
  { helpId: 'labels.colorText',         tab: 'annotate', sectionId: 'labels' },
  // Appearance disclosure (labelTypography_open in ui.closed = section IS open)
  { helpId: 'labels.fontFamily',        tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelTypography' },
  { helpId: 'labels.fontWeight',        tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelTypography' },
  { helpId: 'labels.minFontWeight',     tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelTypography' },
  { helpId: 'labels.maxFontWeight',     tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelTypography' },
  { helpId: 'labels.wrapWidth',         tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelTypography' },
  { helpId: 'labels.lineSpacing',       tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelTypography' },
  { helpId: 'labels.haloWidth',         tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelTypography' },
  { helpId: 'labels.haloColor',         tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelTypography' },
  { helpId: 'labels.textCase',          tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelTypography' },
  { helpId: 'labels.scaleTextWithZoom', tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelTypography' },
  // Highlights disclosure
  { helpId: 'labels.highlightGroups',   tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelHighlights' },
  // Positions disclosure
  { helpId: 'labels.resetPositions',    tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelPositions' },
  { helpId: 'labels.freezeLayout',      tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelPositions' },
  { helpId: 'labels.thawLayout',        tab: 'annotate', sectionId: 'labels', disclosureKey: 'labelPositions' },
  { helpId: 'titleOverlay.title',       tab: 'annotate', sectionId: 'titleOverlay' },
  { helpId: 'titleOverlay.subtitle',    tab: 'annotate', sectionId: 'titleOverlay' },
  { helpId: 'titleOverlay.fontFamily',  tab: 'annotate', sectionId: 'titleOverlay' },
  { helpId: 'titleOverlay.fontSize',    tab: 'annotate', sectionId: 'titleOverlay' },
  { helpId: 'titleOverlay.color',       tab: 'annotate', sectionId: 'titleOverlay' },
  { helpId: 'titleOverlay.logo',        tab: 'annotate', sectionId: 'titleOverlay' },
  { helpId: 'titleOverlay.logoWidth',   tab: 'annotate', sectionId: 'titleOverlay' },
  { helpId: 'pointAnnotations.list',    tab: 'annotate', sectionId: 'pointAnnotations' },
  { helpId: 'tags.tag',                 tab: 'annotate', sectionId: 'tags' },
  { helpId: 'tags.column',              tab: 'annotate', sectionId: 'tags' },
  { helpId: 'tags.apply',               tab: 'annotate', sectionId: 'tags' },
  // Brush section (inverted: brush_open in closed = section is open)
  { helpId: 'brush.size',               tab: 'annotate', sectionId: 'brush' },
  { helpId: 'brush.fill',               tab: 'annotate', sectionId: 'brush' },
  { helpId: 'brush.class',              tab: 'annotate', sectionId: 'brush' },
  { helpId: 'brush.write',              tab: 'annotate', sectionId: 'brush' },
  // Shapes section (inverted: shapes_open in closed = section is open)
  { helpId: 'shapes.type',              tab: 'annotate', sectionId: 'shapes' },
  { helpId: 'shapes.style',             tab: 'annotate', sectionId: 'shapes' },
  { helpId: 'shapes.tag',               tab: 'annotate', sectionId: 'shapes' },

  // ── Export tab ──────────────────────────────────────────────────────────
  { helpId: 'export.png',               tab: 'export', sectionId: 'export-image' },
  { helpId: 'export.exportHtml',        tab: 'export', sectionId: 'export-html' },
  { helpId: 'export.video',             tab: 'export', sectionId: 'export-video' },
  { helpId: 'export.writeSection',      tab: 'export', sectionId: 'export-frame' },
  { helpId: 'export.addCoordinates',    tab: 'export', sectionId: 'export-frame' },
  { helpId: 'export.addClusters',       tab: 'export', sectionId: 'export-frame' },
  { helpId: 'export.addTags',           tab: 'export', sectionId: 'export-frame' },
  { helpId: 'export.addBrush',          tab: 'export', sectionId: 'export-frame' },
  { helpId: 'export.addShapeTag',       tab: 'export', sectionId: 'export-frame' },
  { helpId: 'export.savedSelections',   tab: 'export', sectionId: 'export-frame' },
  { helpId: 'export.selectionToFrame',  tab: 'export', sectionId: 'export-frame' },
  { helpId: 'export.copyRGgumap',       tab: 'export', sectionId: 'export-code' },
  { helpId: 'export.copyPython',        tab: 'export', sectionId: 'export-code' },
  { helpId: 'export.copyPolarsUmap',    tab: 'export', sectionId: 'export-code' },
  { helpId: 'export.copyDataMapPlot',   tab: 'export', sectionId: 'export-code' },
  { helpId: 'export.exportDataMapPlot', tab: 'export', sectionId: 'export-datamapplot' },
];

// ── DOM filter ───────────────────────────────────────────────────────────────

/**
 * Apply per-row visibility inside every section and disclosure within `root`.
 *
 * When `query` is non-empty:
 *  - For each direct child of a `.section` or `.effects-body` that contains a
 *    `[data-help-id]` button (or IS one itself — orphan Info buttons), the row
 *    is hidden unless any of its help IDs is in `result.matchedHelpIds`.
 *  - For `.hint` / `.muted` rows with no help ID, visibility follows the
 *    immediately preceding controlled row (orphaned hints collapse with their
 *    parent control).
 *  - For `[data-setting-label]` elements (layer cards), the row is hidden
 *    unless every query word appears in the label (case-insensitive).
 *  - Nested `<details>` disclosures (Effects, Appearance …) are hidden when
 *    all their rows are hidden, opened when any row is visible.
 *  - Non-setting chrome inside `.layer-list` (Add DataFrame button, form) is
 *    hidden during any search; the whole list is hidden if no cards match.
 *  - Top-level `details.group` sections are hidden when empty, opened when
 *    any visible row exists.
 *
 * When `query` is empty all hidden states written by this function are cleared.
 *
 * Safe to call repeatedly — idempotent and only sets the `hidden` / `open`
 * attributes (attribute changes), never adds or removes nodes, so a
 * MutationObserver watching `childList` only will not retrigger.
 */
export function applySearchFilter(
  root: Element,
  result: SettingsSearchResult,
  query: string,
): void {
  const q = query.trim().toLowerCase();

  if (!q) {
    // Clear every hidden state we may have stamped; leave open/closed as-is
    root.querySelectorAll<HTMLElement>('[data-search-hidden]').forEach((el) => {
      el.hidden = false;
      el.removeAttribute('data-search-hidden');
    });
    root.querySelectorAll<HTMLElement>('[data-section-match]').forEach((el) => {
      el.removeAttribute('data-section-match');
    });
    return;
  }

  const words = q.split(/\s+/).filter(Boolean);

  // ── 1. Per-row visibility within section bodies ───────────────────────────
  root.querySelectorAll<HTMLElement>('.section, .effects-body').forEach((sectionBody) => {
    // ── 1a. Section-level Info buttons (orphan ⓘ, e.g. layers.visibility) ───
    // The Info component renders as <span class="info-wrap"><button data-help-id="...">
    // When an info-wrap is a DIRECT child of the section body it is an orphan
    // section descriptor.  Rule: always hide it; if it matches, expose the WHOLE
    // section unfiltered and count it as one match instead of showing a bare ⓘ.
    let sectionLevelMatch = false;
    for (const child of sectionBody.children) {
      const el = child as HTMLElement;
      if (el.classList.contains('info-wrap')) {
        const btn = el.querySelector<HTMLElement>('[data-help-id]');
        el.hidden = true;
        el.setAttribute('data-search-hidden', '');
        if (btn && result.matchedHelpIds.has(btn.dataset.helpId ?? '')) {
          sectionLevelMatch = true;
        }
      }
    }

    if (sectionLevelMatch) {
      // Show every non-orphan child unfiltered; mark for counting (counts as 1)
      for (const child of sectionBody.children) {
        const el = child as HTMLElement;
        if (!el.classList.contains('info-wrap')) {
          el.hidden = false;
          el.removeAttribute('data-search-hidden');
        }
      }
      sectionBody.setAttribute('data-section-match', '');
      return; // skip per-row filtering for this section
    }
    sectionBody.removeAttribute('data-section-match');

    // ── 1b. Normal per-row filtering ────────────────────────────────────────
    let lastControlHidden = false;

    for (const child of sectionBody.children) {
      const el = child as HTMLElement;

      // Skip nested <details> — handled in pass 3 below
      if (el.tagName === 'DETAILS') {
        lastControlHidden = false;
        continue;
      }

      // Skip bare info-wrap spans — handled in 1a above (always hidden)
      if (el.classList.contains('info-wrap')) continue;

      // Find Info buttons inside this row element (not the element itself)
      const infoBtns = Array.from(el.querySelectorAll<HTMLElement>('[data-help-id]'));

      if (infoBtns.length > 0) {
        // Controlled row: show if ANY of its help IDs is matched
        const anyMatch = infoBtns.some(
          (btn) => result.matchedHelpIds.has(btn.dataset.helpId ?? ''),
        );
        el.hidden = !anyMatch;
        if (!anyMatch) el.setAttribute('data-search-hidden', '');
        else el.removeAttribute('data-search-hidden');
        lastControlHidden = !anyMatch;
      } else if (el.classList.contains('hint') || el.classList.contains('muted')) {
        // Pure hint row: follow the previous controlled row
        el.hidden = lastControlHidden;
        if (lastControlHidden) el.setAttribute('data-search-hidden', '');
        else el.removeAttribute('data-search-hidden');
      } else {
        // Non-setting structural element (e.g. .layer-list wrapper) —
        // managed by later passes; leave alone here
      }
    }
  });

  // ── 2. Layer cards and chrome inside .layer-list ──────────────────────────
  root.querySelectorAll<HTMLElement>('[data-setting-label]').forEach((el) => {
    // If the containing section had a section-level match, show card unfiltered
    const sectionBody = el.closest<HTMLElement>('.section, .effects-body');
    if (sectionBody?.hasAttribute('data-section-match')) {
      el.hidden = false;
      el.removeAttribute('data-search-hidden');
      return;
    }
    const label = (el.dataset.settingLabel ?? '').toLowerCase();
    const matches = words.every((w) => label.includes(w));
    el.hidden = !matches;
    if (!matches) el.setAttribute('data-search-hidden', '');
    else el.removeAttribute('data-search-hidden');
  });

  root.querySelectorAll<HTMLElement>('.layer-list').forEach((list) => {
    // If the containing section had a section-level match, show chrome unfiltered
    const sectionBody = list.closest<HTMLElement>('.section, .effects-body');
    if (sectionBody?.hasAttribute('data-section-match')) return;

    // Always hide non-setting UI chrome (Add DataFrame button/form) during search
    for (const chrome of list.querySelectorAll<HTMLElement>('.add-overlay-btn, .add-overlay-form')) {
      chrome.hidden = true;
      chrome.setAttribute('data-search-hidden', '');
    }
    // Hide the whole list if no layer card is visible
    const anyCard = list.querySelector('[data-setting-label]:not([data-search-hidden])') !== null;
    list.hidden = !anyCard;
    if (!anyCard) list.setAttribute('data-search-hidden', '');
    else list.removeAttribute('data-search-hidden');
  });

  // ── 3. Nested inline disclosures (<details> inside .section) ─────────────
  // After row-level filtering, determine whether each nested disclosure
  // (Effects, Appearance, Highlights, Positions …) has visible rows.
  // If yes: open it. If no: hide it entirely.
  root.querySelectorAll<HTMLDetailsElement>('.section > details').forEach((disclosure) => {
    // The body may be .effects-body or a nested .section
    const body = disclosure.querySelector<HTMLElement>('.effects-body, .section');
    if (!body) return;
    const hasVisible = Array.from(body.children).some(
      (c) => !(c as HTMLElement).hasAttribute('data-search-hidden')
        && ((c as HTMLElement).matches('[data-help-id]')
          || (c as HTMLElement).querySelector('[data-help-id]') !== null),
    );
    disclosure.hidden = !hasVisible;
    if (!hasVisible) disclosure.setAttribute('data-search-hidden', '');
    else {
      disclosure.removeAttribute('data-search-hidden');
      disclosure.open = true;
    }
  });

  // ── 4. Top-level sections (details.group) ─────────────────────────────────
  // Hide sections with no visible content; open those that have visible content.
  root.querySelectorAll<HTMLDetailsElement>('details.group').forEach((section) => {
    const body = section.querySelector<HTMLElement>('.section');
    if (!body) return;
    const hasVisible = Array.from(body.children).some(
      (c) => !(c as HTMLElement).hasAttribute('data-search-hidden'),
    );
    section.hidden = !hasVisible;
    if (!hasVisible) section.setAttribute('data-search-hidden', '');
    else {
      section.removeAttribute('data-search-hidden');
      section.open = true;
    }
  });
}

// ── Matcher ───────────────────────────────────────────────────────────────────

/**
 * Search settings by query string.
 *
 * Scoring (per word in the query):
 *   2 — word appears in the help entry's title (case-insensitive substring)
 *   1 — word appears in the help entry's body text (what + intuition + when)
 *   0 — no match
 *
 * An entry matches when every query word scores ≥ 1 on that entry.
 * The returned `tabCounts` reflects the number of matching help IDs per tab.
 */
export function searchSettings(
  query: string,
  help: Record<string, HelpEntry>,
): SettingsSearchResult {
  const q = query.trim().toLowerCase();
  if (!q) return EMPTY_SEARCH_RESULT;

  const words = q.split(/\s+/).filter(Boolean);

  const matchedHelpIds = new Set<string>();
  const matchedSections = new Set<string>();
  const matchedDisclosures = new Set<string>();
  const tabCounts: Record<SidebarTab, number> = { explore: 0, annotate: 0, export: 0, layout: 0 };

  // Track which help IDs we have already counted per tab (avoid double-counting
  // when the same ID could theoretically appear twice — it shouldn't, but be safe).
  const counted = new Set<string>();

  for (const entry of INDEX) {
    const h = help[entry.helpId];
    if (!h) continue;

    const titleLc = h.title.toLowerCase();
    const bodyLc = [h.what, h.intuition, h.when ?? ''].join(' ').toLowerCase();

    // All words must match (AND logic); take the max score across words.
    let allMatch = true;
    let maxScore = 0;
    for (const w of words) {
      let wordScore = 0;
      if (titleLc.includes(w)) wordScore = 2;
      else if (bodyLc.includes(w)) wordScore = 1;
      else { allMatch = false; break; }
      if (wordScore > maxScore) maxScore = wordScore;
    }
    if (!allMatch || maxScore === 0) continue;

    matchedHelpIds.add(entry.helpId);
    matchedSections.add(entry.sectionId);
    if (entry.disclosureKey) matchedDisclosures.add(entry.disclosureKey);

    const countKey = `${entry.tab}:${entry.helpId}`;
    if (!counted.has(countKey)) {
      counted.add(countKey);
      tabCounts[entry.tab]++;
    }
  }

  return {
    query,
    matchedHelpIds,
    tabCounts,
    sectionHasMatch: (id: string) => matchedSections.has(id),
    disclosureHasMatch: (key: string) => matchedDisclosures.has(key),
  };
}

/**
 * Update the settings filter query.
 * On the first non-empty call, saves ui.closed so Esc can restore it.
 */
export function setSettingsQuery(atlas: Atlas, q: string): void {
  if (atlas.settingsQuery === '' && q !== '') {
    atlas._settingsPreSearchClosed = [...atlas.ui.closed];
  }
  atlas.settingsQuery = q;
}

/**
 * Clear the settings filter and restore ui.closed to the state before searching.
 * Called by Esc in the search field.
 */
export function clearSettingsQuery(atlas: Atlas): void {
  atlas.settingsQuery = '';
  if (atlas._settingsPreSearchClosed !== null) {
    atlas.ui.closed = atlas._settingsPreSearchClosed;
    atlas._settingsPreSearchClosed = null;
  }
}
