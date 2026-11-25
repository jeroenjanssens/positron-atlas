#!/usr/bin/env node
/**
 * scripts/readme_images.mjs
 *
 * Regenerates docs/images/ from harness scenarios.
 * Run via: node scripts/readme_images.mjs
 * Or:      just readme-images
 *
 * Produces:
 *   docs/images/labels-around.png
 *   docs/images/3d.png
 *   docs/images/grid.png
 *   docs/images/annotations.png
 *   docs/images/hero.gif
 *
 * Does NOT produce data-explorer.png (requires Positron's own UI).
 *
 * Requirements: ffmpeg (for GIF assembly). Optimizes PNGs with pngquant or oxipng if available.
 */

import { execSync, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync, copyFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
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

const ffmpeg = which('ffmpeg');
const sips = which('sips');
const pngquant = which('pngquant');
const oxipng = which('oxipng');

console.log(`Tools: ffmpeg=${ffmpeg ?? 'missing'} sips=${sips ?? 'missing'} pngquant=${pngquant ?? 'missing'} oxipng=${oxipng ?? 'missing'}`);

if (!ffmpeg) {
  console.error('ERROR: ffmpeg is required for GIF assembly. Install it and retry.');
  process.exit(1);
}

// Ensure docs/images exists.
const imagesDir = resolve(root, 'docs/images');
mkdirSync(imagesDir, { recursive: true });

// Temporary directory for harness output.
const tmpDir = '/tmp/positron-atlas-readme-images';
mkdirSync(tmpDir, { recursive: true });

// ---------------------------------------------------------------------------
// Helper: run a scenario and collect output screenshots.
// ---------------------------------------------------------------------------
function runScenario(scenarioFile, opts = {}) {
  const { theme = 'dark', scale = 1, size } = opts;
  const scenarioPath = resolve(root, scenarioFile);
  const args = [
    'test/harness/shot.mjs',
    scenarioPath,
    '--theme', theme,
    '--out', tmpDir,
    '--scale', String(scale),
  ];
  if (size) { args.push('--size', size); }
  run(`node ${args.join(' ')}`);
}

// ---------------------------------------------------------------------------
// Helper: compress a PNG in-place (best available tool).
// ---------------------------------------------------------------------------
function compressPng(src, dst) {
  if (pngquant) {
    // pngquant writes to <name>-fs8.png; rename to dst
    const tmp = dst + '.pq.png';
    runCapture(`${pngquant} --force --quality=65-85 --strip --output "${tmp}" "${src}" && mv "${tmp}" "${dst}" || cp "${src}" "${dst}"`);
  } else if (oxipng) {
    execSync(`cp "${src}" "${dst}" && ${oxipng} --opt 3 "${dst}"`, { cwd: root });
  } else {
    // Fall back to ffmpeg downscale (920px wide) which keeps all PNGs under 300 KiB.
    // sips alone cannot compress enough for a full 70k-point Fashion-MNIST screenshot.
    execSync(`${ffmpeg} -y -i "${src}" -vf scale=920:-2 -compression_level 9 "${dst}" 2>/dev/null || cp "${src}" "${dst}"`, { cwd: root });
  }
}

// Scale for static screenshots.
// 2× looks sharper but needs pngquant or oxipng to stay under 300 KB.
// Fall back to 1× when neither is available (Playwright PNG compresses well at 1×).
const pngScale = (pngquant || oxipng) ? 2 : 1;
console.log(`PNG scale: ${pngScale}× (use pngquant or oxipng for 2× without over-limit files)`);

// ---------------------------------------------------------------------------
// 1. labels-around.png
// ---------------------------------------------------------------------------
console.log('\n=== labels-around.png ===');
runScenario('test/harness/scenario-readme-labels-around.json', { theme: 'dark', scale: pngScale });
compressPng(`${tmpDir}/labels-around.png`, `${imagesDir}/labels-around.png`);

// ---------------------------------------------------------------------------
// 2. 3d.png
// ---------------------------------------------------------------------------
console.log('\n=== 3d.png ===');
runScenario('test/harness/scenario-readme-3d.json', { theme: 'dark', scale: pngScale });
compressPng(`${tmpDir}/3d.png`, `${imagesDir}/3d.png`);

// ---------------------------------------------------------------------------
// 3. grid.png
// ---------------------------------------------------------------------------
console.log('\n=== grid.png ===');
runScenario('test/harness/scenario-readme-grid.json', { theme: 'dark', scale: pngScale });
compressPng(`${tmpDir}/grid.png`, `${imagesDir}/grid.png`);

// ---------------------------------------------------------------------------
// 4. annotations.png
// ---------------------------------------------------------------------------
console.log('\n=== annotations.png ===');
runScenario('test/harness/scenario-readme-annotations.json', { theme: 'dark', scale: pngScale });
compressPng(`${tmpDir}/annotations.png`, `${imagesDir}/annotations.png`);

// ---------------------------------------------------------------------------
// 5. hero.gif (from scenario-readme-hero.json animation frames)
// ---------------------------------------------------------------------------
console.log('\n=== hero.gif ===');
runScenario('test/harness/scenario-readme-hero.json', { theme: 'dark', scale: 1 });

// Build an ffmpeg concat input list with per-frame durations.
// Frames: early UMAP, mid UMAP, colored clusters, labels overlay, lasso
// Durations chosen for good pacing: animation frames short (show motion), result frames longer.
const frames = [
  { file: `${tmpDir}/hero-01-anim-early.png`, duration: 1.5 },
  { file: `${tmpDir}/hero-02-anim-mid.png`,   duration: 1.5 },
  { file: `${tmpDir}/hero-03-color.png`,       duration: 2.5 },
  { file: `${tmpDir}/hero-04-labels.png`,      duration: 2.5 },
  { file: `${tmpDir}/hero-05-lasso.png`,       duration: 3.0 },
];

const concatList = frames
  .map((f) => `file '${f.file}'\nduration ${f.duration}`)
  .join('\n');
// ffmpeg concat demuxer: last frame must be listed twice to fix duration.
const lastFrame = frames[frames.length - 1];
const concatInput = concatList + `\nfile '${lastFrame.file}'`;
const concatPath = `${tmpDir}/hero-concat.txt`;
writeFileSync(concatPath, concatInput);

const palette = `${tmpDir}/hero-palette.png`;
const gifOut = `${imagesDir}/hero.gif`;

// Two-pass palettegen/paletteuse for quality GIF.
run(
  `${ffmpeg} -y -f concat -safe 0 -i "${concatPath}" ` +
  `-vf "fps=12,scale=960:-1:flags=lanczos,palettegen=max_colors=128:stats_mode=diff" ` +
  `"${palette}"`,
);
run(
  `${ffmpeg} -y -f concat -safe 0 -i "${concatPath}" -i "${palette}" ` +
  `-lavfi "fps=12,scale=960:-1:flags=lanczos [x]; [x][1:v] paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle" ` +
  `"${gifOut}"`,
);

// ---------------------------------------------------------------------------
// Size report
// ---------------------------------------------------------------------------
console.log('\n=== Size report ===');
const outputs = [
  `${imagesDir}/labels-around.png`,
  `${imagesDir}/3d.png`,
  `${imagesDir}/grid.png`,
  `${imagesDir}/annotations.png`,
  `${imagesDir}/hero.gif`,
];
for (const f of outputs) {
  if (existsSync(f)) {
    const size = runCapture(`du -h "${f}" | cut -f1`);
    // wc -c works on both macOS and Linux
    const bytesStr = runCapture(`wc -c < "${f}"`);
    const bytes = parseInt(bytesStr.trim(), 10);
    const limit = f.endsWith('.gif') ? 4 * 1024 * 1024 : 300 * 1024;
    const ok = !isNaN(bytes) && bytes <= limit ? '✓' : '✗ OVER LIMIT';
    const kib = isNaN(bytes) ? '?' : `${Math.round(bytes / 1024)}KiB`;
    console.log(`  ${ok}  ${kib.padEnd(8)} ${f.replace(root + '/', '')}`);
  } else {
    console.log(`  ✗  MISSING  ${f.replace(root + '/', '')}`);
  }
}

console.log('\nDone. data-explorer.png must be produced separately (requires Positron UI).');
