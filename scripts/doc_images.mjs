#!/usr/bin/env node
/**
 * scripts/doc_images.mjs
 *
 * Regenerates docs/images/ for the documentation pages (not the README).
 * Run via: node scripts/doc_images.mjs
 * Or:      just doc-images
 *
 * Produces 12 PNGs in docs/images/:
 *   cheat-sheet.png   hover-card.png    legend-filter.png  lasso-compare.png
 *   layers.png        search.png        clusters.png       export.png
 *   html-viewer.png   shapes-brush.png  time-tracks.png    r-session.png
 *   data-settings.png placement.png (plain vs refined placement, side by side)
 *
 * settings.png is skipped (requires Positron's own settings UI).
 *
 * Requirements: pngquant (for compression). Falls back to oxipng or ffmpeg.
 */

import { execSync, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

function run(cmd, opts = {}) {
  console.log(`\n> ${cmd}`);
  execSync(cmd, { stdio: 'inherit', cwd: root, ...opts });
}

function runCapture(cmd, opts = {}) {
  const r = spawnSync(cmd, { shell: true, cwd: root, encoding: 'utf8', ...opts });
  return r.stdout?.trim() ?? '';
}

function which(tool) {
  const r = spawnSync('which', [tool], { encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

const pngquant = which('pngquant');
const oxipng = which('oxipng');
const ffmpeg = which('ffmpeg');

console.log(`Tools: pngquant=${pngquant ?? 'missing'} oxipng=${oxipng ?? 'missing'} ffmpeg=${ffmpeg ?? 'missing'}`);

// Ensure docs/images exists.
const imagesDir = resolve(root, 'docs/images');
mkdirSync(imagesDir, { recursive: true });

// Temporary directory for harness output.
const tmpDir = '/tmp/positron-atlas-doc-images';
mkdirSync(tmpDir, { recursive: true });

// ---------------------------------------------------------------------------
// Helper: run a scenario and collect output screenshots.
// ---------------------------------------------------------------------------
function runScenario(scenarioFile, opts = {}) {
  const { scale = 1, size } = opts;
  const scenarioPath = resolve(root, scenarioFile);
  const args = ['test/harness/shot.mjs', scenarioPath, '--out', tmpDir, '--scale', String(scale)];
  if (size) {
    args.push('--size', size);
  }
  run(`node ${args.join(' ')}`);
}

// ---------------------------------------------------------------------------
// Helper: compress a PNG with pngquant --quality=75-90.
// ---------------------------------------------------------------------------
function compressPng(src, dst) {
  if (pngquant) {
    runCapture(`${pngquant} --quality=75-90 --speed=1 --force --output "${dst}" "${src}" || cp "${src}" "${dst}"`);
  } else if (oxipng) {
    execSync(`cp "${src}" "${dst}" && ${oxipng} --opt 3 "${dst}"`, { cwd: root });
  } else if (ffmpeg) {
    execSync(
      `${ffmpeg} -y -i "${src}" -vf scale=920:-2 -compression_level 9 "${dst}" 2>/dev/null || cp "${src}" "${dst}"`,
      { cwd: root },
    );
  } else {
    execSync(`cp "${src}" "${dst}"`, { cwd: root });
  }
}

// Scale for static screenshots (pngquant brings 2x shots well under 300 KB).
const pngScale = pngquant || oxipng ? 2 : 1;
console.log(`PNG scale: ${pngScale}×`);

// Scenarios to run, in order. Each entry: [scenarioFile, outputPng].
const scenarios = [
  ['test/harness/scenario-docs-cheat-sheet.json', 'cheat-sheet.png'],
  ['test/harness/scenario-docs-hover-card.json', 'hover-card.png'],
  ['test/harness/scenario-docs-legend-filter.json', 'legend-filter.png'],
  ['test/harness/scenario-docs-lasso-compare.json', 'lasso-compare.png'],
  ['test/harness/scenario-docs-layers.json', 'layers.png'],
  ['test/harness/scenario-docs-search.json', 'search.png'],
  ['test/harness/scenario-docs-clusters.json', 'clusters.png'],
  ['test/harness/scenario-docs-export.json', 'export.png'],
  ['test/harness/scenario-docs-html-viewer.json', 'html-viewer.png'],
  ['test/harness/scenario-docs-shapes-brush.json', 'shapes-brush.png'],
  ['test/harness/scenario-docs-time-tracks.json', 'time-tracks.png'],
  ['test/harness/scenario-docs-r-session.json', 'r-session.png'],
  ['test/harness/scenario-docs-placement.json', 'data-settings.png'],
];

for (const [scenarioFile, outputPng] of scenarios) {
  console.log(`\n=== ${outputPng} ===`);
  runScenario(scenarioFile, { scale: pngScale });
  compressPng(`${tmpDir}/${outputPng}`, `${imagesDir}/${outputPng}`);
}

// placement.png: the map area (right of the 300 px sidebar) of the plain and the refined
// placement, side by side. scenario-docs-placement.json wrote both screenshots.
if (ffmpeg) {
  const side = 300 * pngScale;
  const tmpPair = `${tmpDir}/placement-pair.png`;
  execSync(
    `${ffmpeg} -y -i "${tmpDir}/placement-plain.png" -i "${tmpDir}/placement-refined.png" ` +
      `-filter_complex "[0]crop=iw-${side}:ih:${side}:0[a];[1]crop=iw-${side}:ih:${side}:0[b];[a][b]hstack,scale=1800:-2" ` +
      `"${tmpPair}" 2>/dev/null`,
    { cwd: root },
  );
  compressPng(tmpPair, `${imagesDir}/placement.png`);
  scenarios.push(['', 'placement.png']);
}

// ---------------------------------------------------------------------------
// Size report
// ---------------------------------------------------------------------------
console.log('\n=== Size report ===');
const limit = 300 * 1024;
for (const [, outputPng] of scenarios) {
  const f = `${imagesDir}/${outputPng}`;
  if (existsSync(f)) {
    const bytesStr = runCapture(`wc -c < "${f}"`);
    const bytes = parseInt(bytesStr.trim(), 10);
    const ok = !isNaN(bytes) && bytes <= limit ? '✓' : '✗ OVER LIMIT';
    const kib = isNaN(bytes) ? '?' : `${Math.round(bytes / 1024)}KiB`;
    console.log(`  ${ok}  ${kib.padEnd(8)} docs/images/${outputPng}`);
  } else {
    console.log(`  ✗  MISSING  docs/images/${outputPng}`);
  }
}

console.log('\nDone. settings.png must be produced separately (requires Positron settings UI).');
