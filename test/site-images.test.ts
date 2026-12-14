/**
 * Every image a site page shows must exist. Paths are site-absolute (/images/...) or relative to
 * the page; site/images is a copy of docs/images made before render (site/copy_images.py).
 */
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { describe, expect, it } from 'vitest';

const site = join(__dirname, '..', 'site');
const docsImages = join(__dirname, '..', 'docs', 'images');

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (name.startsWith('_site') || name.startsWith('.')) return [];
    if (statSync(p).isDirectory()) return pages(p);
    return name.endsWith('.qmd') ? [p] : [];
  });
}

describe('site images', () => {
  it('every image reference resolves to a file', () => {
    const broken: string[] = [];
    for (const page of pages(site)) {
      for (const m of readFileSync(page, 'utf8').matchAll(/!\[[^\]]*\]\(([^)\s]+)/g)) {
        const ref = m[1];
        if (/^https?:/.test(ref)) continue;
        const inSite = ref.startsWith('/') ? join(site, ref.slice(1)) : normalize(join(dirname(page), ref));
        // site/images/** is generated from docs/images/**; check the source.
        const rel = inSite.startsWith(join(site, 'images')) ? inSite.slice(join(site, 'images').length) : null;
        const ok = rel !== null ? existsSync(join(docsImages, rel)) : existsSync(inSite);
        if (!ok) broken.push(`${page.slice(site.length + 1)}: ${ref}`);
      }
    }
    expect(broken).toEqual([]);
  });
});
