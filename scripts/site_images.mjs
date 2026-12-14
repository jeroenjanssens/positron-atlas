#!/usr/bin/env node
/**
 * Screenshots for the documentation site (site/), from harness scenarios.
 *
 *   node scripts/site_images.mjs            # every manifest in site/shots/
 *   node scripts/site_images.mjs explore    # only site/shots/explore.json
 *   node scripts/site_images.mjs explore filter   # only entries named "filter"
 *
 * A manifest is a JSON array; one entry per picture:
 *   {
 *     "name": "filter",                                   // output: docs/images/site/filter.png
 *     "scenario": "test/harness/scenario-site-filter.json",
 *     "screenshot": "filter.png",                         // the file the scenario's step writes
 *     "size": "1400x860",                                 // optional viewport, default 1400x860
 *     "themes": ["light", "dark"]                         // optional, default both
 *   }
 * The light picture is <name>.png and the dark one <name>-dark.png. Each scenario runs once per
 * theme (shot.mjs --theme). Pictures are downscaled to at most 2000 px wide and compressed
 * with pngquant (quality 85–100), like scripts/doc_images.mjs. Needs pngquant and ffmpeg (or sips).
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const shotsDir = join(root, 'site', 'shots');
const outDir = join(root, 'docs', 'images', 'site');
const tmpRoot = join(process.env.TMPDIR ?? '/tmp', 'positron-atlas-site-images');

const which = (tool) => {
  const r = spawnSync('which', [tool], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
};
const pngquant = which('pngquant');
const ffmpeg = which('ffmpeg');
const sips = which('sips');

const [area, only] = process.argv.slice(2);
const manifests = readdirSync(shotsDir)
  .filter((f) => f.endsWith('.json'))
  .filter((f) => !area || f === `${area}.json`);
if (manifests.length === 0) {
  console.error(area ? `no manifest site/shots/${area}.json` : 'no manifests in site/shots/');
  process.exit(1);
}

function compress(src, dst) {
  const scaled = `${dst}.tmp.png`;
  if (ffmpeg) {
    execFileSync(ffmpeg, ['-y', '-loglevel', 'error', '-i', src, '-vf', "scale='min(2000,iw)':-2", scaled]);
  } else {
    copyFileSync(src, scaled);
    if (sips) spawnSync(sips, ['-Z', '2000', scaled]);
  }
  const q = pngquant
    ? spawnSync(pngquant, ['--quality=85-100', '--speed=1', '--force', '--output', dst, scaled])
    : null;
  if (!q || q.status !== 0) copyFileSync(scaled, dst);
  rmSync(scaled, { force: true });
}

mkdirSync(outDir, { recursive: true });
let failures = 0;
for (const file of manifests) {
  const entries = JSON.parse(readFileSync(join(shotsDir, file), 'utf8'));
  for (const e of entries) {
    if (only && e.name !== only) continue;
    for (const theme of e.themes ?? ['light', 'dark']) {
      const tmp = join(tmpRoot, `${e.name}-${theme}`);
      rmSync(tmp, { recursive: true, force: true });
      mkdirSync(tmp, { recursive: true });
      const args = ['test/harness/shot.mjs', e.scenario, '--out', tmp, '--scale', '2', '--theme', theme];
      if (e.size) args.push('--size', e.size);
      console.log(`\n> ${e.name} (${theme})`);
      const r = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
      const shot = join(tmp, e.screenshot);
      if (r.status !== 0 || !existsSync(shot)) {
        console.error(`FAILED: ${e.name} (${theme})`);
        failures++;
        continue;
      }
      const dst = join(outDir, theme === 'dark' ? `${e.name}-dark.png` : `${e.name}.png`);
      compress(shot, dst);
      console.log(`wrote ${dst.replace(`${root}/`, '')} (${Math.round(statSync(dst).size / 1024)} KB)`);
    }
  }
}
rmSync(tmpRoot, { recursive: true, force: true });
process.exit(failures ? 1 : 0);
