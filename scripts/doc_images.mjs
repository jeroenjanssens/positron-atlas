#!/usr/bin/env node
/**
 * scripts/doc_images.mjs
 *
 * Regenerates docs/images/ for the documentation pages (not the README).
 * Run via: node scripts/doc_images.mjs
 * Or:      just doc-images
 *
 * Produces PNGs in docs/images/:
 *   cheat-sheet.png   hover-card.png    legend-filter.png  lasso-compare.png
 *   layers.png        search.png        clusters.png       export.png
 *   html-viewer.png   shapes-brush.png  time-tracks.png    r-session.png
 *   data-settings.png placement.png (plain vs refined placement, side by side)
 *
 * settings.png is skipped (requires Positron's own settings UI).
 *
 * Requirements: pngquant (for compression). Falls back to oxipng or ffmpeg.
 * All output PNGs are kept under 300 KiB: downscaled to 2000 px wide, then pngquant.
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
const sips = which('sips');

console.log(`Tools: pngquant=${pngquant ?? 'missing'} oxipng=${oxipng ?? 'missing'} ffmpeg=${ffmpeg ?? 'missing'} sips=${sips ?? 'missing'}`);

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
// Helper: compress a PNG — downscale to 2000 px wide if needed, then pngquant.
// ---------------------------------------------------------------------------
function compressPng(src, dst) {
  // Downscale to at most 2000 px wide to keep files under 300 KiB.
  const downscaled = dst + '.2000.png';
  if (ffmpeg) {
    execSync(
      `${ffmpeg} -y -i "${src}" -vf "scale='min(2000,iw)':-2" -compression_level 1 "${downscaled}" 2>/dev/null || cp "${src}" "${downscaled}"`,
      { cwd: root },
    );
  } else if (sips) {
    execSync(`cp "${src}" "${downscaled}" && ${sips} -Z 2000 "${downscaled}" >/dev/null 2>&1 || true`, { cwd: root });
  } else {
    execSync(`cp "${src}" "${downscaled}"`, { cwd: root });
  }
  if (pngquant) {
    runCapture(`${pngquant} --quality=65-85 --speed=1 --force --output "${dst}" "${downscaled}" || cp "${downscaled}" "${dst}"`);
  } else if (oxipng) {
    execSync(`cp "${downscaled}" "${dst}" && ${oxipng} --opt 3 "${dst}"`, { cwd: root });
  } else {
    execSync(`cp "${downscaled}" "${dst}"`, { cwd: root });
  }
  try { execSync(`rm -f "${downscaled}"`, { cwd: root }); } catch { /* ignore */ }
}

// Scale for static screenshots (pngquant brings 2x shots well under 300 KB).
const pngScale = pngquant || oxipng ? 2 : 1;
console.log(`PNG scale: ${pngScale}×`);

// Scenarios to run, in order. Each entry: [scenarioFile, outputPng].
// A blank scenarioFile means "no new run; compress the already-present tmpDir file."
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
  // New feature screenshots (waves A–O).
  ['test/harness/scenario-docs-rows-panel.json', 'rows-panel.png'],
  ['test/harness/scenario-docs-quick-panel.json', 'quick-panel.png'],
  ['test/harness/scenario-docs-filter-chips.json', 'filter-chips.png'],
  ['test/harness/scenario-docs-progress-chip.json', 'progress-chip.png'],
  ['', 'progress-chip-light.png'],
  ['test/harness/scenario-docs-selections.json', 'selections.png'],
  ['', 'selections-light.png'],
  ['test/harness/scenario-docs-neighbors-docs.json', 'neighbors.png'],
  ['', 'neighbors-light.png'],
  ['test/harness/scenario-docs-settings-search-docs.json', 'settings-search.png'],
  ['', 'settings-search-light.png'],
];

for (const [scenarioFile, outputPng] of scenarios) {
  console.log(`\n=== ${outputPng} ===`);
  if (scenarioFile) runScenario(scenarioFile, { scale: pngScale });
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
