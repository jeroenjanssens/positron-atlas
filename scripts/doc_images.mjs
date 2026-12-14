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
 *
 * Light-theme images are produced by re-running the same scenario with --theme light.
 * The page loads with the full light token set from the start (map canvas, sidebar,
 * Positron CSS variables), which is cleaner than a mid-run class swap.
 */

import { execSync, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePngToRgba } from '../test/png.mjs';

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

console.log(
  `Tools: pngquant=${pngquant ?? 'missing'} oxipng=${oxipng ?? 'missing'} ffmpeg=${ffmpeg ?? 'missing'} sips=${sips ?? 'missing'}`,
);

// Ensure docs/images exists.
const imagesDir = resolve(root, 'docs/images');
mkdirSync(imagesDir, { recursive: true });

// Temporary directory for harness output.
const tmpDir = '/tmp/positron-atlas-doc-images';
mkdirSync(tmpDir, { recursive: true });

// ---------------------------------------------------------------------------
// Helper: run a scenario and collect output screenshots.
// opts.theme: passed as --theme to shot.mjs (overrides scenario's default).
// ---------------------------------------------------------------------------
function runScenario(scenarioFile, opts = {}) {
  const { scale = 1, size, theme } = opts;
  const scenarioPath = resolve(root, scenarioFile);
  const args = ['test/harness/shot.mjs', scenarioPath, '--out', tmpDir, '--scale', String(scale)];
  if (size) {
    args.push('--size', size);
  }
  if (theme) {
    args.push('--theme', theme);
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
    runCapture(
      `${pngquant} --quality=85-100 --speed=1 --force --output "${dst}" "${downscaled}" || cp "${downscaled}" "${dst}"`,
    );
  } else if (oxipng) {
    execSync(`cp "${downscaled}" "${dst}" && ${oxipng} --opt 3 "${dst}"`, { cwd: root });
  } else {
    execSync(`cp "${downscaled}" "${dst}"`, { cwd: root });
  }
  try {
    execSync(`rm -f "${downscaled}"`, { cwd: root });
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Helper: mean luminance (average of R, G, B) for a rectangular region.
// Coordinates are fractions of image width/height (0–1).
// ---------------------------------------------------------------------------
function meanLuminance(png, x1Frac, x2Frac, y1Frac, y2Frac) {
  const { w, h, channels, data } = png;
  const x1 = Math.floor(x1Frac * w);
  const x2 = Math.floor(x2Frac * w);
  const y1 = Math.floor(y1Frac * h);
  const y2 = Math.floor(y2Frac * h);
  let sum = 0;
  let count = 0;
  for (let y = y1; y < y2; y++) {
    for (let x = x1; x < x2; x++) {
      const i = (y * w + x) * channels;
      sum += (data[i] + data[i + 1] + data[i + 2]) / 3;
      count++;
    }
  }
  return count > 0 ? sum / count : 0;
}

// Scale for static screenshots (pngquant brings 2x shots well under 300 KB).
const pngScale = pngquant || oxipng ? 2 : 1;
console.log(`PNG scale: ${pngScale}×`);

// Scenarios to run, in order.
// Each entry: [scenarioFile, outputPng] or [scenarioFile, outputPng, opts].
// opts.theme: passed as --theme to shot.mjs (useful for light variants).
// opts.srcPng: source filename in tmpDir (defaults to outputPng).
//   When a light entry re-runs the same scenario with --theme light, the scenario
//   still writes the original name (e.g. selections.png), so srcPng = 'selections.png'
//   while outputPng = 'selections-light.png'.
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
  // progress-chip: dark run first, then a fresh light run.
  ['test/harness/scenario-docs-progress-chip.json', 'progress-chip.png'],
  [
    'test/harness/scenario-docs-progress-chip.json',
    'progress-chip-light.png',
    { theme: 'light', srcPng: 'progress-chip.png' },
  ],
  // selections / neighbors / settings-search: same pattern — dark then light.
  ['test/harness/scenario-docs-selections.json', 'selections.png'],
  ['test/harness/scenario-docs-selections.json', 'selections-light.png', { theme: 'light', srcPng: 'selections.png' }],
  ['test/harness/scenario-docs-neighbors-docs.json', 'neighbors.png'],
  [
    'test/harness/scenario-docs-neighbors-docs.json',
    'neighbors-light.png',
    { theme: 'light', srcPng: 'neighbors.png' },
  ],
  ['test/harness/scenario-docs-settings-search-docs.json', 'settings-search.png'],
  [
    'test/harness/scenario-docs-settings-search-docs.json',
    'settings-search-light.png',
    { theme: 'light', srcPng: 'settings-search.png' },
  ],
];

// lumStats: keyed by outputPng — luminance of the uncompressed tmpDir PNG, measured
// before pngquant converts to indexed palette (parsePngToRgba only handles RGB/RGBA).
const lumStats = {};

for (const [scenarioFile, outputPng, opts = {}] of scenarios) {
  console.log(`\n=== ${outputPng} ===`);
  if (scenarioFile) runScenario(scenarioFile, { scale: pngScale, theme: opts.theme });
  const srcPng = opts.srcPng ?? outputPng;
  const srcPath = `${tmpDir}/${srcPng}`;
  // Compute luminance on the raw (uncompressed RGBA) Playwright screenshot.
  if (existsSync(srcPath)) {
    try {
      const png = parsePngToRgba(readFileSync(srcPath));
      lumStats[outputPng] = {
        sidebar: meanLuminance(png, 0, 0.2, 0.1, 0.9), // left 20 %: sidebar panel
        mapCorner: meanLuminance(png, 0.2, 1.0, 0.0, 0.2), // upper-right 80 %: map canvas top
      };
    } catch (e) {
      console.warn(`  luminance decode skipped for ${srcPng}: ${e.message}`);
    }
  }
  compressPng(srcPath, `${imagesDir}/${outputPng}`);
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

// ---------------------------------------------------------------------------
// Light-theme guard: each -light.png sidebar must be clearly brighter than its
// dark counterpart (mean luminance > 180 for light, < 100 for dark, 0–255 scale).
// Measured on the raw RGBA screenshot before pngquant converts to indexed palette.
// ---------------------------------------------------------------------------
const LIGHT_SIDEBAR_MIN = 180;
const DARK_SIDEBAR_MAX = 100;

const lightDarkPairs = scenarios
  .map(([, png]) => png)
  .filter((png) => png.endsWith('-light.png'))
  .map((lightPng) => [lightPng.replace(/-light\.png$/, '.png'), lightPng]);

console.log('\n=== Light-theme luminance guard ===');
let guardFailed = false;
for (const [darkPng, lightPng] of lightDarkPairs) {
  const darkLum = lumStats[darkPng];
  const lightLum = lumStats[lightPng];
  if (!darkLum || !lightLum) {
    console.warn(`  ⚠  skipped (no luminance data): ${darkPng} / ${lightPng}`);
    continue;
  }
  console.log(
    `  ${darkPng}:  sidebar=${darkLum.sidebar.toFixed(0).padStart(3)}  map-corner=${darkLum.mapCorner.toFixed(0).padStart(3)}`,
  );
  console.log(
    `  ${lightPng}: sidebar=${lightLum.sidebar.toFixed(0).padStart(3)}  map-corner=${lightLum.mapCorner.toFixed(0).padStart(3)}`,
  );
  if (darkLum.sidebar > DARK_SIDEBAR_MAX) {
    console.error(
      `  ✗ GUARD FAIL: ${darkPng} sidebar=${darkLum.sidebar.toFixed(0)} > ${DARK_SIDEBAR_MAX} — expected dark theme`,
    );
    guardFailed = true;
  }
  if (lightLum.sidebar < LIGHT_SIDEBAR_MIN) {
    console.error(
      `  ✗ GUARD FAIL: ${lightPng} sidebar=${lightLum.sidebar.toFixed(0)} < ${LIGHT_SIDEBAR_MIN} — light theme was not applied`,
    );
    guardFailed = true;
  }
  if (!guardFailed) {
    console.log(
      `  ✓  dark sidebar=${darkLum.sidebar.toFixed(0)} < ${DARK_SIDEBAR_MAX}, light sidebar=${lightLum.sidebar.toFixed(0)} > ${LIGHT_SIDEBAR_MIN}`,
    );
  }
}
if (guardFailed) process.exit(1);

console.log('\nDone. settings.png must be produced separately (requires Positron settings UI).');
