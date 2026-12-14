#!/usr/bin/env node
/**
 * scripts/site_reference.mjs
 *
 * Generates site/reference/_generated/*.qmd and site/reference/_generated/az.json
 * from the TypeScript help registry, keyboard-shortcut bindings, package.json and api.py.
 *
 * Usage:
 *   node scripts/site_reference.mjs           # generate output
 *   node scripts/site_reference.mjs --check   # exit 1 if output is stale
 */

import * as esbuild from 'esbuild';
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const CHECK = process.argv.includes('--check');
const __dir = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dir, '..');
const GEN_DIR = join(ROOT, 'site/reference/_generated');
mkdirSync(GEN_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// 1. Bundle and import TypeScript sources
// ---------------------------------------------------------------------------

const TMP = join(tmpdir(), `site-ref-${process.pid}`);
mkdirSync(TMP, { recursive: true });

await esbuild.build({
  entryPoints: [join(ROOT, 'src/webview/help.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: join(TMP, 'help.mjs'),
});

await esbuild.build({
  entryPoints: [join(ROOT, 'src/webview/input/bindings.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  outfile: join(TMP, 'bindings.mjs'),
});

const { HELP } = await import(join(TMP, 'help.mjs'));
const { BINDINGS } = await import(join(TMP, 'bindings.mjs'));

// ---------------------------------------------------------------------------
// 2. Parse package.json
// ---------------------------------------------------------------------------

const PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8'));
const SETTINGS = PKG.contributes.configuration.properties; // Record<id, schema>
const COMMANDS = PKG.contributes.commands;                  // { command, title, category, enablement? }[]
const KEYBINDINGS = PKG.contributes.keybindings;            // { key, mac?, command, when }[]

// ---------------------------------------------------------------------------
// 3. Parse api.py via Python helper
// ---------------------------------------------------------------------------

const apiJson = execSync(
  `uv run --project python python scripts/_parse_api.py python/positron_atlas/api.py`,
  { cwd: ROOT }
).toString();
const API_MEMBERS = JSON.parse(apiJson);

// Add undocumented module-level attributes
API_MEMBERS.push(
  {
    class: null, kind: 'attribute', name: 'last',
    args: [], return_type: '_AtlasHandle | None',
    docstring: 'The most recently opened Atlas handle, or None if no panel has been opened in this session.',
  },
  {
    class: null, kind: 'attribute', name: 'handles',
    args: [], return_type: 'dict[str, _AtlasHandle]',
    docstring: 'All open Atlas handles keyed by their comm id.',
  }
);

// ---------------------------------------------------------------------------
// 4. UI section definitions (derived from component analysis)
// ---------------------------------------------------------------------------

/** Map tab › Data section order */
const MAP_DATA_IDS = [
  'data.layout', 'data.coordsX', 'data.coordsY', 'data.coordsZ',
  'data.features', 'data.samplePct', 'data.standardize', 'data.pca', 'data.pcaDims',
  'data.anchors', 'data.missingValues', 'data.seed', 'data.apply', 'data.noNumeric',
];

/** Map tab › UMAP section order */
const MAP_UMAP_IDS = [
  'umap.computeMode', 'umap.dims', 'umap.nNeighbors', 'umap.minDist', 'umap.spread',
  'umap.nEpochs', 'umap.metric', 'umap.seed', 'umap.useGpu',
  'umap.repulsionStrength', 'umap.negativeSampleRate', 'umap.learningRate',
  'umap.restart', 'umap.pause', 'umap.resume', 'umap.step', 'umap.stop',
];

/** Map tab › Result section order */
const MAP_RESULT_IDS = [
  'result.placeAll', 'result.refine', 'result.estimate',
];

/** Sections for panel-controls.qmd */
const PANEL_SECTIONS = [
  // Map tab
  { tab: 'Map',     section: 'Data',                    ids: MAP_DATA_IDS   },
  { tab: 'Map',     section: 'UMAP',                    ids: MAP_UMAP_IDS   },
  { tab: 'Map',     section: 'Result',                  ids: MAP_RESULT_IDS },
  // Explore tab
  { tab: 'Explore', section: 'Color', ids: [
    'explore.colorBy', 'explore.treatAsCategories', 'explore.palette',
    'explore.colormap', 'explore.colorRange',
  ]},
  { tab: 'Explore', section: 'Symbol and size', ids: [
    'explore.symbolBy', 'explore.sizeBy',
  ]},
  { tab: 'Explore', section: 'Filter', ids: [
    'explore.filterLayer', 'explore.histFilter',
    'explore.hiddenPoints', 'explore.hiddenColor', 'explore.hiddenOpacity',
  ]},
  { tab: 'Explore', section: 'Display', ids: [
    'explore.mode', 'explore.showPoints', 'explore.pointSize', 'explore.opacity',
    'explore.images', 'explore.imageWidth', 'explore.imageInvert',
  ]},
  { tab: 'Explore', section: '3D', ids: [
    'explore.orthographic3D', 'explore.show3DDataBox',
    'explore.show3DFloorGrid', 'explore.show3DGizmo', 'explore.depthFade',
  ]},
  { tab: 'Explore', section: 'Background and glow', ids: [
    'explore.background',
    'explore.glow', 'explore.glowStyle', 'explore.glowStrength', 'explore.glowRadius',
    'explore.pointShadows', 'explore.pointShadowOpacity', 'explore.pointShadowSoftness',
  ]},
  { tab: 'Explore', section: 'Selection', ids: [
    'explore.selectionEmpty', 'explore.compareSelection',
    'explore.savedSelections', 'explore.compareAvsB',
  ]},
  { tab: 'Explore', section: 'Grid (small multiples)', ids: [
    'grid.enabled', 'grid.layout',
  ]},
  { tab: 'Explore', section: 'Search', ids: [
    'search.query', 'search.step', 'search.filterLabels', 'search.zoomAll',
  ]},
  { tab: 'Explore', section: 'Hover card and tooltip', ids: [
    'hoverCard.showNeighbors',
    'tooltip.titleColumn', 'tooltip.fields',
    'tooltip.linkColumn', 'tooltip.imageUrlColumn', 'tooltip.loadImages',
  ]},
  { tab: 'Explore', section: 'Layers', ids: [
    'layers.visibility',
  ]},
  { tab: 'Explore', section: 'Animate', ids: [
    'time.animateBy', 'time.windowPos', 'time.windowSize',
    'time.animateSpeed', 'time.animateLoop',
  ]},
  { tab: 'Explore', section: 'Tracks', ids: [
    'time.trackId', 'time.trackTime', 'time.trackColorBy',
    'time.fadingTail', 'time.vectors',
  ]},
  // Annotate tab
  { tab: 'Annotate', section: 'Labels', ids: [
    'labels.labelBy', 'labels.placement', 'labels.labelStyle',
    'labels.leaderStyle', 'labels.leaderColor', 'labels.leaderWidth',
    'labels.maxPerGroup', 'labels.minRegionShare', 'labels.maxLabels', 'labels.detail',
    'labels.multiLevel', 'labels.nameBy', 'labels.fineColumn',
    'labels.outlines', 'labels.outlineStyle', 'labels.minSize', 'labels.maxSize',
    'labels.colorText', 'labels.highlightGroups', 'labels.addToFrame',
    'labels.scaleTextWithZoom', 'labels.freezeLayout', 'labels.thawLayout', 'labels.resetPositions',
  ]},
  { tab: 'Annotate', section: 'Label typography', ids: [
    'labels.fontFamily', 'labels.fontWeight', 'labels.minFontWeight', 'labels.maxFontWeight',
    'labels.wrapWidth', 'labels.lineSpacing', 'labels.haloWidth', 'labels.haloColor',
    'labels.textCase',
  ]},
  { tab: 'Annotate', section: 'Tags', ids: [
    'tags.tag', 'tags.column', 'tags.apply',
  ]},
  { tab: 'Annotate', section: 'Brush', ids: [
    'brush.size', 'brush.class', 'brush.fill', 'brush.write',
  ]},
  { tab: 'Annotate', section: 'Shapes', ids: [
    'shapes.type', 'shapes.style', 'shapes.tag',
  ]},
  { tab: 'Annotate', section: 'Title overlay', ids: [
    'titleOverlay.title', 'titleOverlay.subtitle', 'titleOverlay.fontFamily',
    'titleOverlay.fontSize', 'titleOverlay.color',
    'titleOverlay.logo', 'titleOverlay.logoWidth',
  ]},
  { tab: 'Annotate', section: 'Point annotations', ids: [
    'pointAnnotations.list',
  ]},
  // Export tab
  { tab: 'Export', section: 'PNG', ids: [
    'export.png',
  ]},
  { tab: 'Export', section: 'HTML', ids: [
    'export.exportHtml',
  ]},
  { tab: 'Export', section: 'Video', ids: [
    'export.video',
  ]},
  { tab: 'Export', section: 'Write to frame', ids: [
    'export.writeSection', 'export.addCoordinates', 'export.addClusters',
    'export.addTags', 'export.addBrush', 'export.addShapeTag',
    'export.selectionToFrame', 'export.savedSelections',
  ]},
  { tab: 'Export', section: 'Code', ids: [
    'export.copyPython', 'export.copyPolarsUmap', 'export.copyRGgumap',
    'export.copyDataMapPlot', 'export.exportDataMapPlot',
  ]},
];

/** Sections for toolbar-tools.qmd */
const TOOLBAR_SECTIONS = [
  { section: 'Toolbar', ids: [
    'toolbar.pan', 'toolbar.lasso', 'toolbar.fitView', 'toolbar.annotate',
    'toolbar.compass', 'toolbar.undo', 'toolbar.redo',
  ]},
  { section: 'Navigation', ids: [
    'nav.preset', 'nav.scrollGesture', 'nav.zoomToCursor',
    'nav.invertZoom', 'nav.emulateMiddleButton',
  ]},
];

// ---------------------------------------------------------------------------
// 5. Helpers
// ---------------------------------------------------------------------------

/** Cost badge HTML. */
function costBadge(cost) {
  if (!cost || cost === 'none') return '[none]{.cost .cost-none}';
  if (cost === 'live')       return '[live]{.cost .cost-live}';
  if (cost === 'rebuild')    return '[rebuild]{.cost .cost-rebuild}';
  if (cost === 'reprepare')  return '[reprepare]{.cost .cost-reprepare}';
  return `[${cost}]{.cost}`;
}

/** Escape markdown special characters in plain text. */
function esc(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/([`*_[\]<>|])/g, '\\$1');
}

/** Render a keyboard key string as kbd spans. */
function fmtKey(keyStr) {
  if (!keyStr) return '';
  const parts = keyStr.split('+');
  return parts
    .map((p) => {
      const label = {
        ctrl: 'Ctrl', cmd: '⌘', meta: '⌘', alt: '⌥', option: '⌥',
        shift: '⇧', arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓',
        enter: '↩', escape: 'Esc', home: 'Home', space: 'Space',
        numpad0:'Num0', numpad1:'Num1', numpad2:'Num2', numpad3:'Num3',
        numpad4:'Num4', numpad5:'Num5', numpad6:'Num6', numpad7:'Num7',
        numpad8:'Num8', numpad9:'Num9',
      }[p.toLowerCase()] ?? p.toUpperCase();
      return `[${label}]{.kbd}`;
    })
    .join('+');
}

/** Build a one-line entry for the A-Z index. */
function azEntry(name, kind, title, summary, page, anchor) {
  // Use only the first paragraph (before blank line) as a one-line plain-text summary.
  // Strip RST-style ``code`` markup before esc() escapes the backticks.
  const plain = summary.replace(/``([^`]+)``/g, '$1');
  const firstPara = plain.split('\n\n')[0].replace(/\n/g, ' ');
  return { name, kind, title, summary: firstPara.slice(0, 120), page, anchor };
}

// ---------------------------------------------------------------------------
// 6. Generate: settings.qmd
// ---------------------------------------------------------------------------

function genSettings() {
  const lines = [
    '<!-- generated by scripts/site_reference.mjs — do not edit -->',
    '',
  ];
  const azEntries = [];

  // Sort settings by key
  const sorted = Object.entries(SETTINGS).sort(([a], [b]) => a.localeCompare(b));

  for (const [fullKey, schema] of sorted) {
    const shortKey = fullKey.replace(/^positronAtlas\./, '');
    const anchor = `setting-${shortKey}`;
    const desc = schema.markdownDescription || schema.description || '';
    const type = schema.type ?? '';
    const def = schema.default !== undefined ? JSON.stringify(schema.default) : '';
    const hasEnum = Array.isArray(schema.enum) && schema.enum.length > 0;
    const hasRange = schema.minimum !== undefined || schema.maximum !== undefined;

    lines.push(`## \`${shortKey}\` {#${anchor}}`);
    lines.push('');
    lines.push('::: {.ref-entry}');

    // Key + type + default
    const metaParts = [`\`positronAtlas.${shortKey}\``];
    if (type) metaParts.push(`Type: \`${type}\``);
    if (def !== '') metaParts.push(`Default: \`${def}\``);
    if (hasRange) {
      const rangeStr = [
        schema.minimum !== undefined ? `min ${schema.minimum}` : '',
        schema.maximum !== undefined ? `max ${schema.maximum}` : '',
      ].filter(Boolean).join(', ');
      metaParts.push(`Range: ${rangeStr}`);
    }
    lines.push(metaParts.join(' · '));
    lines.push('');

    if (desc) {
      lines.push(desc);
      lines.push('');
    }

    if (hasEnum) {
      const descs = schema.enumDescriptions ?? [];
      lines.push('**Choices:**');
      lines.push('');
      schema.enum.forEach((val, i) => {
        const d = descs[i] ? ` — ${descs[i]}` : '';
        lines.push(`- \`"${val}"\`${d}`);
      });
      lines.push('');
    }

    lines.push(':::');
    lines.push('');

    azEntries.push(azEntry(shortKey, 'setting', shortKey, desc, '/reference/settings.qmd', `#${anchor}`));
  }

  return { qmd: lines.join('\n'), azEntries };
}

// ---------------------------------------------------------------------------
// 7. Generate: commands.qmd
// ---------------------------------------------------------------------------

function genCommands() {
  const lines = [
    '<!-- generated by scripts/site_reference.mjs — do not edit -->',
    '',
  ];
  const azEntries = [];

  // Sort by command id
  const sorted = [...COMMANDS].sort((a, b) => a.command.localeCompare(b.command));

  for (const cmd of sorted) {
    const id = cmd.command;
    const anchor = `cmd-${id}`;
    const title = cmd.title ?? id;
    const category = cmd.category ?? '';
    const when = cmd.enablement ?? cmd.when ?? '';

    lines.push(`## ${esc(title)} {#${anchor}}`);
    lines.push('');
    lines.push('::: {.ref-entry}');

    const metaParts = [`\`${id}\``];
    if (category) metaParts.push(`Category: **${category}**`);
    if (when) metaParts.push(`When: \`${when}\``);
    lines.push(metaParts.join(' · '));

    lines.push(':::');
    lines.push('');

    azEntries.push(azEntry(id, 'command', title, `Command: ${title}`, '/reference/commands.qmd', `#${anchor}`));
  }

  return { qmd: lines.join('\n'), azEntries };
}

// ---------------------------------------------------------------------------
// 8. Generate: keyboard-shortcuts.qmd
// ---------------------------------------------------------------------------

function genKeyboardShortcuts() {
  const lines = [
    '<!-- generated by scripts/site_reference.mjs — do not edit -->',
    '',
  ];
  const azEntries = [];

  // Build a map: actionId → { pkgKey (win/linux), pkgMac }
  const pkgKeyMap = new Map();
  for (const kb of KEYBINDINGS) {
    const id = kb.command.replace(/^positronAtlas\.nav\./, '');
    if (!pkgKeyMap.has(id)) pkgKeyMap.set(id, { key: '', mac: '' });
    const entry = pkgKeyMap.get(id);
    if (kb.mac) entry.mac = kb.mac;
    else if (!entry.key) entry.key = kb.key;
  }

  // Group bindings by section
  const sections = ['navigate', 'select', 'annotate', 'view', 'misc'];
  const grouped = new Map();
  for (const s of sections) grouped.set(s, []);

  // Collect unique entries (skip preset variants that duplicate the main binding)
  const seenMain = new Set();
  const presetBindings = [];

  for (const b of BINDINGS) {
    if (b.preset && b.preset.length > 0) {
      presetBindings.push(b);
      continue;
    }
    if (!seenMain.has(b.actionId)) {
      seenMain.add(b.actionId);
      const sec = b.section ?? 'misc';
      if (grouped.has(sec)) grouped.get(sec).push(b);
    }
  }

  const SECTION_TITLES = {
    navigate: 'Navigate',
    select: 'Select',
    annotate: 'Annotate tools',
    view: 'View',
    misc: 'Miscellaneous',
  };

  for (const sec of sections) {
    const entries = grouped.get(sec);
    if (!entries.length) continue;

    lines.push(`## ${SECTION_TITLES[sec] ?? sec} {.unnumbered}`);
    lines.push('');
    lines.push('| Action | Windows / Linux | macOS | Context |');
    lines.push('|--------|-----------------|-------|---------|');

    for (const b of entries) {
      const anchor = `key-${b.actionId}`;
      const pkg = pkgKeyMap.get(b.actionId) ?? { key: b.key ?? '', mac: b.mac ?? '' };
      const winKey = pkg.key || b.key || b.win || '';
      const macKey = pkg.mac || b.mac || '';
      const winFmt = winKey ? fmtKey(winKey) : '—';
      const macFmt = macKey ? fmtKey(macKey) : (winKey ? fmtKey(winKey) : '—');
      const ctx = b.context === 'both' ? 'always' : b.context ?? '';
      lines.push(`| [${esc(b.label)}]{#${anchor}} | ${winFmt} | ${macFmt} | ${ctx} |`);
      azEntries.push(azEntry(b.actionId, 'shortcut', b.label,
        `Keyboard shortcut: ${b.label}`, '/reference/keyboard-shortcuts.qmd', `#${anchor}`));
    }
    lines.push('');
  }

  // Preset-specific bindings
  if (presetBindings.length > 0) {
    lines.push('## Preset-specific shortcuts {.unnumbered}');
    lines.push('');
    lines.push('These shortcuts are only active for the navigation preset shown.');
    lines.push('');
    lines.push('| Action | Key | Preset | Context |');
    lines.push('|--------|-----|--------|---------|');

    for (const b of presetBindings) {
      const preset = (b.preset ?? []).join(', ');
      const key = fmtKey(b.key ?? '');
      lines.push(`| ${esc(b.label)} | ${key} | ${preset} | ${b.context ?? ''} |`);
    }
    lines.push('');
  }

  return { qmd: lines.join('\n'), azEntries };
}

// ---------------------------------------------------------------------------
// 9. Generate a single help entry block
// ---------------------------------------------------------------------------

function helpEntryBlock(_id, entry, anchor, where) {
  const lines = [];
  lines.push(`#### ${esc(entry.title)} {#${anchor}}`);
  lines.push('');
  lines.push('::: {.ref-entry}');

  // Meta line: title · where · cost
  const meta = [`**${esc(entry.title)}**`, where, costBadge(entry.cost)].filter(Boolean).join(' · ');
  lines.push(meta);
  lines.push('');

  // What
  lines.push(entry.what);
  lines.push('');

  // Intuition
  if (entry.intuition) {
    lines.push(entry.intuition);
    lines.push('');
  }

  // When
  if (entry.when) {
    lines.push(`**When to change it:** ${entry.when}`);
    lines.push('');
  }

  // DataMapPlot equivalent
  if (entry.dataMapPlot) {
    lines.push(`**DataMapPlot / umap-learn equivalent:** \`${entry.dataMapPlot}\``);
    lines.push('');
  }

  lines.push(':::');
  lines.push('');

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 10. Generate: panel-controls.qmd
// ---------------------------------------------------------------------------

function genPanelControls() {
  const lines = [
    '<!-- generated by scripts/site_reference.mjs — do not edit -->',
    '',
  ];
  const azEntries = [];

  // Track placed ids to find unplaced ones later
  const placedIds = new Set();
  let currentTab = '';

  for (const { tab, section, ids } of PANEL_SECTIONS) {
    // Tab heading
    if (tab !== currentTab) {
      currentTab = tab;
      lines.push(`## ${tab} tab {.unnumbered}`);
      lines.push('');
    }
    // Section heading
    lines.push(`### ${section} {.unnumbered}`);
    lines.push('');

    for (const id of ids) {
      const entry = HELP[id];
      if (!entry) {
        lines.push(`<!-- missing help id: ${id} -->`);
        lines.push('');
        continue;
      }
      placedIds.add(id);
      const anchor = `control-${id}`;
      const where = `${tab} › ${section}`;
      lines.push(helpEntryBlock(id, entry, anchor, where));
      azEntries.push(azEntry(id, 'control', entry.title,
        entry.what, '/reference/panel-controls.qmd', `#${anchor}`));
    }
  }

  // Unplaced ids
  const unplaced = Object.keys(HELP).filter(
    (id) => !placedIds.has(id) && !Object.values(TOOLBAR_SECTIONS).flatMap((s) => s.ids).includes(id)
  );
  if (unplaced.length > 0) {
    lines.push('## Unplaced controls {.unnumbered}');
    lines.push('');
    for (const id of unplaced.sort()) {
      const entry = HELP[id];
      if (!entry) continue;
      const anchor = `control-${id}`;
      lines.push(helpEntryBlock(id, entry, anchor, ''));
      azEntries.push(azEntry(id, 'control', entry.title,
        entry.what, '/reference/panel-controls.qmd', `#${anchor}`));
    }
  }

  return { qmd: lines.join('\n'), azEntries, unplaced };
}

// ---------------------------------------------------------------------------
// 11. Generate: toolbar-tools.qmd
// ---------------------------------------------------------------------------

function genToolbarTools() {
  const lines = [
    '<!-- generated by scripts/site_reference.mjs — do not edit -->',
    '',
  ];
  const azEntries = [];

  for (const { section, ids } of TOOLBAR_SECTIONS) {
    lines.push(`## ${section} {.unnumbered}`);
    lines.push('');
    for (const id of ids) {
      const entry = HELP[id];
      if (!entry) {
        lines.push(`<!-- missing help id: ${id} -->`);
        lines.push('');
        continue;
      }
      const anchor = `control-${id}`;
      lines.push(helpEntryBlock(id, entry, anchor, section));
      azEntries.push(azEntry(id, 'control', entry.title,
        entry.what, '/reference/toolbar-tools.qmd', `#${anchor}`));
    }
  }

  return { qmd: lines.join('\n'), azEntries };
}

// ---------------------------------------------------------------------------
// 12. Generate: python-api.qmd
// ---------------------------------------------------------------------------

function genPythonApi() {
  const lines = [
    '<!-- generated by scripts/site_reference.mjs — do not edit -->',
    '',
  ];
  const azEntries = [];

  // Module-level entries first
  const moduleFns = API_MEMBERS.filter((m) => !m.class);
  if (moduleFns.length) {
    lines.push('## Module-level {.unnumbered}');
    lines.push('');
    for (const m of moduleFns) {
      const anchor = `api-${m.name}`;
      const sig = m.kind === 'function'
        ? `atlas.${m.name}(${m.args.join(', ')})`
        : `atlas.${m.name}`;
      lines.push(`### \`${m.name}\` {#${anchor}}`);
      lines.push('');
      lines.push('::: {.ref-entry}');
      lines.push(`\`${sig}\``);
      if (m.return_type) lines.push(` → \`${m.return_type}\``);
      lines.push('');
      if (m.docstring) {
        lines.push(m.docstring);
        lines.push('');
      }
      lines.push(':::');
      lines.push('');
      azEntries.push(azEntry(`atlas.${m.name}`, 'api', m.name,
        m.docstring ?? `atlas.${m.name}`, '/reference/python-api.qmd', `#${anchor}`));
    }
  }

  // Handle class: _AtlasHandle (exposed as the return of atlas.open)
  const handleMembers = API_MEMBERS.filter((m) => m.class === '_AtlasHandle');
  if (handleMembers.length) {
    lines.push('## Atlas handle {.unnumbered}');
    lines.push('');
    lines.push('The object returned by `atlas.open(df)`. All commands are fire-and-forget via comm; `save_png` and `save_html` return a `SaveRequest` and poll a status file.');
    lines.push('');
    for (const m of handleMembers) {
      const anchor = `api-${m.name}`;
      const prefix = m.kind === 'property' ? 'handle.' : 'handle.';
      const sig = m.kind === 'property'
        ? `${prefix}${m.name}`
        : `${prefix}${m.name}(${m.args.join(', ')})`;
      lines.push(`### \`${m.name}\` {#${anchor}}`);
      lines.push('');
      lines.push('::: {.ref-entry}');
      lines.push(`\`${sig}\`${m.return_type ? ` → \`${m.return_type}\`` : ''}`);
      if (m.kind === 'property') lines.push(` _(property)_`);
      lines.push('');
      if (m.docstring) {
        lines.push(m.docstring);
        lines.push('');
      }
      lines.push(':::');
      lines.push('');
      azEntries.push(azEntry(`handle.${m.name}`, 'api', m.name,
        m.docstring ?? `handle.${m.name}`, '/reference/python-api.qmd', `#${anchor}`));
    }
  }

  // SaveRequest class
  const saveMembers = API_MEMBERS.filter((m) => m.class === 'SaveRequest');
  if (saveMembers.length) {
    lines.push('## `SaveRequest` {.unnumbered}');
    lines.push('');
    lines.push('Returned by `save_png` and `save_html`. Check `done` and `error` in a later cell.');
    lines.push('');
    for (const m of saveMembers) {
      const anchor = `api-SaveRequest.${m.name}`;
      const sig = `request.${m.name}`;
      lines.push(`### \`SaveRequest.${m.name}\` {#${anchor}}`);
      lines.push('');
      lines.push('::: {.ref-entry}');
      lines.push(`\`${sig}\`${m.return_type ? ` → \`${m.return_type}\`` : ''}`);
      if (m.kind === 'property') lines.push(` _(property)_`);
      lines.push('');
      if (m.docstring) {
        lines.push(m.docstring);
        lines.push('');
      }
      lines.push(':::');
      lines.push('');
      azEntries.push(azEntry(`SaveRequest.${m.name}`, 'api', `SaveRequest.${m.name}`,
        m.docstring ?? `SaveRequest.${m.name}`, '/reference/python-api.qmd', `#${anchor}`));
    }
  }

  return { qmd: lines.join('\n'), azEntries };
}

// ---------------------------------------------------------------------------
// 13. Generate: a-z.qmd (from all az entries + glossary terms)
// ---------------------------------------------------------------------------

function genAz(allAzEntries) {
  // Parse glossary.qmd for {#term-...} anchors
  const glossaryPath = join(ROOT, 'site/reference/glossary.qmd');
  const glossaryTerms = [];
  if (existsSync(glossaryPath)) {
    const src = readFileSync(glossaryPath, 'utf-8');
    for (const m of src.matchAll(/^#{1,3}\s+(.+?)\s+\{#(term-[^}]+)\}/gm)) {
      glossaryTerms.push({
        name: m[2].replace('term-', ''),
        kind: 'term',
        title: m[1].replace(/`/g, ''),
        summary: `Glossary term: ${m[1].replace(/`/g, '')}`,
        page: '/reference/glossary.qmd',
        anchor: `#${m[2]}`,
      });
    }
  }

  const all = [...allAzEntries, ...glossaryTerms].sort((a, b) =>
    a.name.toLowerCase().localeCompare(b.name.toLowerCase())
  );

  const KIND_BADGE = {
    setting:  '[setting]{.badge .bg-secondary}',
    control:  '[control]{.badge .bg-info}',
    shortcut: '[shortcut]{.badge .bg-warning}',
    command:  '[command]{.badge .bg-primary}',
    api:      '[api]{.badge .bg-success}',
    term:     '[term]{.badge .bg-dark}',
    attribute:'[api]{.badge .bg-success}',
  };

  const lines = [
    '<!-- generated by scripts/site_reference.mjs — do not edit -->',
    '',
  ];

  let currentLetter = '';
  for (const entry of all) {
    const letter = (entry.name[0] ?? '_').toUpperCase();
    if (letter !== currentLetter) {
      currentLetter = letter;
      lines.push(`## ${letter} {.unnumbered}`);
      lines.push('');
    }
    const badge = KIND_BADGE[entry.kind] ?? `[${entry.kind}]{.badge}`;
    const link = `[${esc(entry.title)}](${entry.page}${entry.anchor})`;
    lines.push(`**${link}** ${badge}`);
    lines.push(`:   ${esc(entry.summary)}`);
    lines.push('');
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// 14. Run generator and write (or check) files
// ---------------------------------------------------------------------------

const { qmd: settingsQmd, azEntries: settingsAz }         = genSettings();
const { qmd: commandsQmd, azEntries: commandsAz }         = genCommands();
const { qmd: keysQmd, azEntries: keysAz }                 = genKeyboardShortcuts();
const { qmd: panelQmd, azEntries: panelAz, unplaced }     = genPanelControls();
const { qmd: toolbarQmd, azEntries: toolbarAz }           = genToolbarTools();
const { qmd: apiQmd, azEntries: apiAz }                   = genPythonApi();

const allAzEntries = [
  ...settingsAz, ...commandsAz, ...keysAz, ...panelAz, ...toolbarAz, ...apiAz,
];

const azQmd = genAz(allAzEntries);
const azJson = JSON.stringify(allAzEntries, null, 2);

const FILES = {
  'settings.qmd':            settingsQmd,
  'commands.qmd':            commandsQmd,
  'keyboard-shortcuts.qmd':  keysQmd,
  'panel-controls.qmd':      panelQmd,
  'toolbar-tools.qmd':       toolbarQmd,
  'python-api.qmd':          apiQmd,
  'a-z.qmd':                 azQmd,
  'az.json':                 azJson,
};

let stale = false;

for (const [name, content] of Object.entries(FILES)) {
  const dest = join(GEN_DIR, name);
  if (CHECK) {
    if (!existsSync(dest)) {
      console.error(`STALE: ${dest} does not exist`);
      stale = true;
    } else {
      const existing = readFileSync(dest, 'utf-8');
      if (existing !== content) {
        console.error(`STALE: ${dest} differs from generated output`);
        stale = true;
      }
    }
  } else {
    writeFileSync(dest, content, 'utf-8');
    console.log(`wrote ${dest}`);
  }
}

if (CHECK && !stale) {
  console.log('OK: all generated files are up to date');
}

// Report unplaced help ids
if (unplaced.length > 0) {
  console.warn(`WARNING: ${unplaced.length} help id(s) not placed in any UI section:`);
  for (const id of unplaced) console.warn(`  - ${id}`);
}

// Report API members without docstrings
const noDoc = API_MEMBERS.filter((m) => !m.docstring);
if (noDoc.length > 0) {
  console.warn(`WARNING: ${noDoc.length} API member(s) without docstrings:`);
  for (const m of noDoc) {
    const name = m.class ? `${m.class}.${m.name}` : `atlas.${m.name}`;
    console.warn(`  - ${name}`);
  }
}

if (CHECK && stale) process.exit(1);
