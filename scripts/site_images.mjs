#!/usr/bin/env node
/**
 * scripts/site_images.mjs <area>
 *
 * Generates site screenshots for a documentation area.
 * Reads the manifest from site/shots/<area>.json, runs each scenario
 * in dark and light themes, and writes compressed PNGs to docs/images/site/.
 *
 * Usage:
 *   node scripts/site_images.mjs explore
 *
 * Each manifest entry produces:
 *   docs/images/site/<name>.png       — light theme  (shown with {.light-content})
 *   docs/images/site/<name>-dark.png  — dark theme   (shown with {.dark-content})
 *
 * Manifest format (site/shots/<area>.json):
 *   [{ "name": "explore-color", "scenario": "test/harness/scenario-site-explore-color.json" }, ...]
 *
 * Requirements: pngquant (preferred), oxipng or sips as fallback.
 */

import { execSync, spawnSync } from 'node:child_process';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const root = resolve(__dirname, '..');

const area = process.argv[2];
if (!area) {
  console.error('Usage: node scripts/site_images.mjs <area>');
  console.error('  Example: node scripts/site_images.mjs explore');
  process.exit(1);
}

const manifestPath = resolve(root, `site/shots/${area}.json`);
if (!existsSync(manifestPath)) {
  console.error(`Manifest not found: ${manifestPath}`);
  process.exit(1);
}

const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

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

// Output directories.
const siteImagesDir = resolve(root, 'docs/images/site');
mkdirSync(siteImagesDir, { recursive: true });

const tmpDir = '/tmp/positron-atlas-site-images';
mkdirSync(tmpDir, { recursive: true });

// Scale for screenshots.
const pngScale = pngquant || oxipng ? 2 : 1;
console.log(`PNG scale: ${pngScale}×`);

function runScenario(scenarioFile, theme, outName) {
  const scenarioPath = resolve(root, scenarioFile);
  const args = [
    'test/harness/shot.mjs',
    scenarioPath,
    '--out', tmpDir,
    '--scale', String(pngScale),
    '--theme', theme,
  ];
  run(`node ${args.join(' ')}`);
  // shot.mjs writes the screenshot name from the scenario's last screenshot step.
  // The scenario writes e.g. "explore-color.png"; we rename to outName.
  // Find the actual screenshot name from the scenario.
  const scenario = JSON.parse(readFileSync(scenarioPath, 'utf8'));
  const lastShot = scenario.steps
    .filter(s => s.screenshot && typeof s.screenshot === 'string')
    .map(s => s.screenshot)
    .at(-1);
  if (lastShot && lastShot !== outName) {
    const src = `${tmpDir}/${lastShot}`;
    const dst = `${tmpDir}/${outName}`;
    if (existsSync(src)) {
      execSync(`cp "${src}" "${dst}"`, { cwd: root });
    }
  }
}

function compressPng(src, dst) {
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
    runCapture(`${pngquant} --quality=85-100 --speed=1 --force --output "${dst}" "${downscaled}" || cp "${downscaled}" "${dst}"`);
  } else if (oxipng) {
    execSync(`cp "${downscaled}" "${dst}" && ${oxipng} --opt 3 "${dst}"`, { cwd: root });
  } else {
    execSync(`cp "${downscaled}" "${dst}"`, { cwd: root });
  }
  try { execSync(`rm -f "${downscaled}"`, { cwd: root }); } catch { /* ignore */ }
}

// Process each entry in the manifest.
const results = [];
for (const entry of manifest) {
  const { name, scenario } = entry;
  console.log(`\n${'='.repeat(60)}`);
  console.log(`=== ${name} ===`);

  // Dark theme → <name>-dark.png
  const darkTmpName = `${name}-dark.png`;
  const darkDst = resolve(siteImagesDir, `${name}-dark.png`);
  console.log(`\n--- dark theme ---`);
  runScenario(scenario, 'dark', darkTmpName);
  const darkSrc = `${tmpDir}/${darkTmpName}`;
  if (existsSync(darkSrc)) {
    compressPng(darkSrc, darkDst);
    results.push({ file: `${name}-dark.png`, path: darkDst });
  } else {
    console.error(`  ✗ MISSING dark screenshot: ${darkTmpName}`);
  }

  // Light theme → <name>.png
  const lightTmpName = `${name}.png`;
  const lightDst = resolve(siteImagesDir, `${name}.png`);
  console.log(`\n--- light theme ---`);
  runScenario(scenario, 'light', lightTmpName);
  const lightSrc = `${tmpDir}/${lightTmpName}`;
  if (existsSync(lightSrc)) {
    compressPng(lightSrc, lightDst);
    results.push({ file: `${name}.png`, path: lightDst });
  } else {
    console.error(`  ✗ MISSING light screenshot: ${lightTmpName}`);
  }
}

// Size report.
console.log('\n=== Size report ===');
const limit = 300 * 1024;
let overLimit = false;
for (const { file, path } of results) {
  if (existsSync(path)) {
    const bytesStr = runCapture(`wc -c < "${path}"`);
    const bytes = parseInt(bytesStr.trim(), 10);
    const ok = !isNaN(bytes) && bytes <= limit;
    const kib = isNaN(bytes) ? '?' : `${Math.round(bytes / 1024)} KiB`;
    if (!ok) overLimit = true;
    console.log(`  ${ok ? '✓' : '✗ OVER LIMIT'}  ${kib.padEnd(10)} docs/images/site/${file}`);
  } else {
    console.log(`  ✗  MISSING  docs/images/site/${file}`);
    overLimit = true;
  }
}

if (overLimit) {
  console.error('\nSome images are over 300 KiB or missing. Use a smaller --size in your scenario.');
  process.exit(1);
}

console.log(`\nDone. ${results.length} images written to docs/images/site/.`);
