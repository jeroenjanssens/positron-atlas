/** Every ⓘ popover's "Read more" link points at an anchor the generated reference defines. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HELP, helpUrl } from '../src/webview/help';

const gen = join(__dirname, '..', 'site', 'reference', '_generated');
const anchors = (page: string) =>
  new Set([...readFileSync(join(gen, `${page}.qmd`), 'utf8').matchAll(/\{#([^}\s]+)\}/g)].map((m) => m[1]));

describe('help popover links', () => {
  it('resolve to existing reference anchors', () => {
    const pages = { 'panel-controls': anchors('panel-controls'), 'toolbar-tools': anchors('toolbar-tools') };
    const broken = Object.keys(HELP).filter((id) => {
      const m = helpUrl(id).match(/\/reference\/([\w-]+)\.html#(.+)$/);
      return !m || !pages[m[1] as keyof typeof pages]?.has(m[2]);
    });
    expect(broken).toEqual([]);
  });
});
