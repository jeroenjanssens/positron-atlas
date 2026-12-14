/**
 * test/site-reference.test.ts
 *
 * Drift test for site/reference/_generated/*.qmd and az.json.
 *
 * (a) Every help id, setting, command, keybinding action id and public API
 *     member appears in the generated output with its anchor.
 * (b) The generated files are up to date (generator run in --check mode).
 * (c) Every site-internal reference anchor in site/**\/*.qmd (outside _generated)
 *     points to an anchor that exists in the generated files.
 */

import { describe, expect, it } from 'vitest';
import { execSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { HELP } from '../src/webview/help';
import { BINDINGS } from '../src/webview/input/bindings';

const ROOT = resolve(__dirname, '..');
const GEN_DIR = join(ROOT, 'site/reference/_generated');
const PKG = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf-8'));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function readGen(name: string): string {
  const p = join(GEN_DIR, name);
  if (!existsSync(p)) return '';
  return readFileSync(p, 'utf-8');
}

/** Collect all .qmd files under a directory recursively. */
function qmdFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...qmdFiles(full));
    else if (entry.name.endsWith('.qmd')) out.push(full);
  }
  return out;
}

/** Extract all {#anchor} ids from a QMD string. */
function extractAnchors(src: string): Set<string> {
  const s = new Set<string>();
  for (const m of src.matchAll(/\{#([\w.\-]+)\}/g)) s.add(m[1]);
  // Also match table-row anchor pattern: [{#anchor-id}] inside |...|
  for (const m of src.matchAll(/\[([^\]]+)\]\{#([\w.\-]+)\}/g)) s.add(m[2]);
  return s;
}

/** All anchors across all generated files. */
function allGeneratedAnchors(): Set<string> {
  const files = [
    'settings.qmd',
    'commands.qmd',
    'keyboard-shortcuts.qmd',
    'panel-controls.qmd',
    'toolbar-tools.qmd',
    'python-api.qmd',
    'a-z.qmd',
  ];
  const all = new Set<string>();
  for (const f of files) {
    for (const a of extractAnchors(readGen(f))) all.add(a);
  }
  return all;
}

// ---------------------------------------------------------------------------
// (a) Every source entry appears with its anchor
// ---------------------------------------------------------------------------

describe('(a) all source entries have generated anchors', () => {
  const settingsQmd = readGen('settings.qmd');
  const commandsQmd = readGen('commands.qmd');
  const keysQmd = readGen('keyboard-shortcuts.qmd');
  const panelQmd = readGen('panel-controls.qmd');
  const toolbarQmd = readGen('toolbar-tools.qmd');
  const apiQmd = readGen('python-api.qmd');

  it('all 18 settings appear in settings.qmd with #setting-* anchors', () => {
    for (const key of Object.keys(PKG.contributes.configuration.properties)) {
      const shortKey = key.replace(/^positronAtlas\./, '');
      const anchor = `#setting-${shortKey}`;
      expect(settingsQmd, `Missing anchor for setting ${key}`).toContain(anchor);
    }
  });

  it('all 37 commands appear in commands.qmd with #cmd-* anchors', () => {
    for (const cmd of PKG.contributes.commands as { command: string; title: string }[]) {
      const anchor = `#cmd-${cmd.command}`;
      expect(commandsQmd, `Missing anchor for command ${cmd.command}`).toContain(anchor);
    }
  });

  it('all unique keybinding action ids appear in keyboard-shortcuts.qmd with #key-* anchors', () => {
    const seen = new Set<string>();
    for (const b of BINDINGS) {
      if (b.preset && b.preset.length > 0) continue; // preset-specific shown in separate table
      if (seen.has(b.actionId)) continue;
      seen.add(b.actionId);
      const anchor = `#key-${b.actionId}`;
      expect(keysQmd, `Missing anchor for action ${b.actionId}`).toContain(anchor);
    }
  });

  it('all 172 help ids appear in panel-controls.qmd or toolbar-tools.qmd with #control-* anchors', () => {
    const combined = panelQmd + toolbarQmd;
    for (const id of Object.keys(HELP)) {
      const anchor = `#control-${id}`;
      expect(combined, `Missing anchor for help id ${id}`).toContain(anchor);
    }
  });

  it('atlas.open appears in python-api.qmd with #api-open', () => {
    expect(apiQmd).toContain('#api-open');
  });

  it('handle members appear in python-api.qmd with #api-* anchors', () => {
    const publicNames = [
      'dims',
      'selection',
      'selected_rows',
      'color_by',
      'label_by',
      'annotate',
      'on_select',
      'save_png',
      'save_html',
      'close',
    ];
    for (const name of publicNames) {
      const anchor = `#api-${name}`;
      expect(apiQmd, `Missing anchor for handle.${name}`).toContain(anchor);
    }
  });

  it('SaveRequest members appear in python-api.qmd', () => {
    expect(apiQmd).toContain('#api-SaveRequest.done');
    expect(apiQmd).toContain('#api-SaveRequest.error');
  });
});

// ---------------------------------------------------------------------------
// (b) Generated files are up to date
// ---------------------------------------------------------------------------

describe('(b) generated files are up to date', () => {
  it('node scripts/site_reference.mjs --check exits 0', () => {
    expect(() => execSync('node scripts/site_reference.mjs --check', { cwd: ROOT, stdio: 'pipe' })).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// (c) Internal reference links point to existing anchors
// ---------------------------------------------------------------------------

describe('(c) internal reference links resolve', () => {
  it('every #setting-*, #control-*, #key-*, #cmd-*, #api-* link in site/ resolves', () => {
    const generatedAnchors = allGeneratedAnchors();
    const siteDir = join(ROOT, 'site');
    const generatedDir = join(GEN_DIR);
    const errors: string[] = [];

    for (const qmd of qmdFiles(siteDir)) {
      // Skip generated files themselves
      if (qmd.startsWith(generatedDir)) continue;

      const src = readFileSync(qmd, 'utf-8');
      const relPath = qmd.replace(ROOT + '/', '');

      // Match links like (#setting-X), (#control-X.y), (#key-X.y), (#cmd-X.y), (#api-X)
      for (const m of src.matchAll(/\(#((?:setting|control|key|cmd|api)-[\w.\-]+)\)/g)) {
        const anchor = m[1];
        if (!generatedAnchors.has(anchor)) {
          errors.push(`${relPath}: broken anchor #${anchor}`);
        }
      }
      // Also match [text](/reference/X.qmd#anchor) style
      for (const m of src.matchAll(/\/reference\/[^)#"]*#((?:setting|control|key|cmd|api)-[\w.\-]+)/g)) {
        const anchor = m[1];
        if (!generatedAnchors.has(anchor)) {
          errors.push(`${relPath}: broken anchor #${anchor}`);
        }
      }
    }

    if (errors.length > 0) {
      throw new Error(`Broken reference anchors:\n${errors.join('\n')}`);
    }
  });
});
