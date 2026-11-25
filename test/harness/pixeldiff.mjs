#!/usr/bin/env node
/**
 * Pixel-level diff between two screenshot directories.
 *
 * Usage:
 *   node test/harness/pixeldiff.mjs <baseline-dir> <branch-dir> [--threshold N] [--out diff-dir]
 *
 * Compares every *.png that appears in both directories.
 * For each pair, counts differing pixels (channel delta > threshold, default 10).
 * Writes a diff PNG to <out> when any pixels differ, using red to mark changed pixels.
 * Exits 0 when all images are identical (within threshold); exits 1 if any differ.
 *
 * Example (after capturing screenshots with shot.mjs --out):
 *   node test/harness/shot.mjs test/harness/scenario-small.json --out /tmp/base
 *   # ... (on refactored branch) ...
 *   node test/harness/shot.mjs test/harness/scenario-small.json --out /tmp/branch
 *   node test/harness/pixeldiff.mjs /tmp/base /tmp/branch
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { deflateSync } from 'node:zlib';
import { parsePngToRgba } from '../png.mjs';

// --------------------------------------------------------------------------
// CLI parsing
// --------------------------------------------------------------------------
const argv = process.argv.slice(2);
const opt = (name, dflt) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : dflt;
};
const positional = argv.filter(
  (a) => !a.startsWith('--') && argv[argv.indexOf(a) - 1] !== '--threshold' && argv[argv.indexOf(a) - 1] !== '--out',
);

const baseDir = positional[0];
const branchDir = positional[1];
const threshold = parseInt(opt('threshold', '10'), 10);
const outDir = opt('out', null);

if (!baseDir || !branchDir) {
  console.error('Usage: node test/harness/pixeldiff.mjs <baseline-dir> <branch-dir> [--threshold N] [--out diff-dir]');
  process.exit(2);
}
if (!existsSync(baseDir)) {
  console.error(`baseline dir not found: ${baseDir}`);
  process.exit(2);
}
if (!existsSync(branchDir)) {
  console.error(`branch dir not found: ${branchDir}`);
  process.exit(2);
}
if (outDir) mkdirSync(outDir, { recursive: true });

// --------------------------------------------------------------------------
// Minimal PNG encoder (8-bit RGBA, no filtering, zlib compression).
// --------------------------------------------------------------------------
function encodePng(w, h, rgba) {
  const crc32 = (() => {
    const table = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
    return (buf, start, len) => {
      let c = 0xffffffff;
      for (let i = start; i < start + len; i++) c = table[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
      return (c ^ 0xffffffff) >>> 0;
    };
  })();

  const writeChunk = (type, data) => {
    const len = data.length;
    const chunk = Buffer.alloc(12 + len);
    chunk.writeUInt32BE(len, 0);
    chunk.write(type, 4, 'ascii');
    if (len) data.copy(chunk, 8);
    chunk.writeUInt32BE(crc32(chunk, 4, 4 + len), 8 + len);
    return chunk;
  };

  // Build raw image data: filter byte (0 = None) + row bytes
  const rowBytes = w * 4;
  const rawRows = Buffer.alloc(h * (1 + rowBytes));
  for (let y = 0; y < h; y++) {
    rawRows[y * (1 + rowBytes)] = 0; // filter type None
    const src = y * rowBytes;
    rgba.copy(rawRows, y * (1 + rowBytes) + 1, src, src + rowBytes);
  }
  const compressed = deflateSync(rawRows, { level: 6 });

  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(w, 0);
  ihdrData.writeUInt32BE(h, 4);
  ihdrData[8] = 8; // bit depth
  ihdrData[9] = 6; // color type RGBA
  ihdrData[10] = 0;
  ihdrData[11] = 0;
  ihdrData[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), // PNG signature
    writeChunk('IHDR', ihdrData),
    writeChunk('IDAT', compressed),
    writeChunk('IEND', Buffer.alloc(0)),
  ]);
}

// --------------------------------------------------------------------------
// Diff logic
// --------------------------------------------------------------------------
function diffImages(baseRgba, branchRgba, w, h, thr) {
  const { data: d1, channels: c1 } = baseRgba;
  const { data: d2, channels: c2 } = branchRgba;
  let diffCount = 0;
  const outRgba = Buffer.alloc(w * h * 4);

  for (let i = 0; i < w * h; i++) {
    const b1 = i * c1,
      b2 = i * c2,
      bo = i * 4;
    const dr = Math.abs((d1[b1] ?? 0) - (d2[b2] ?? 0));
    const dg = Math.abs((d1[b1 + 1] ?? 0) - (d2[b2 + 1] ?? 0));
    const db = Math.abs((d1[b1 + 2] ?? 0) - (d2[b2 + 2] ?? 0));
    const differs = dr > thr || dg > thr || db > thr;
    if (differs) {
      diffCount++;
      // Mark differing pixels in vivid red
      outRgba[bo] = 255;
      outRgba[bo + 1] = 0;
      outRgba[bo + 2] = 0;
      outRgba[bo + 3] = 255;
    } else {
      // Dim identical pixels
      outRgba[bo] = (d1[b1] ?? 0) >> 1;
      outRgba[bo + 1] = (d1[b1 + 1] ?? 0) >> 1;
      outRgba[bo + 2] = (d1[b1 + 2] ?? 0) >> 1;
      outRgba[bo + 3] = 255;
    }
  }
  return { diffCount, outRgba };
}

// --------------------------------------------------------------------------
// Main
// --------------------------------------------------------------------------
const basePngs = readdirSync(baseDir).filter((f) => f.endsWith('.png'));
const branchPngs = new Set(readdirSync(branchDir).filter((f) => f.endsWith('.png')));

const common = basePngs.filter((f) => branchPngs.has(f));
const onlyInBase = basePngs.filter((f) => !branchPngs.has(f));
const onlyInBranch = [...branchPngs].filter((f) => !basePngs.includes(f));

if (onlyInBase.length) console.warn(`⚠  Only in baseline (${onlyInBase.length}): ${onlyInBase.join(', ')}`);
if (onlyInBranch.length) console.warn(`⚠  Only in branch (${onlyInBranch.length}): ${onlyInBranch.join(', ')}`);

if (common.length === 0) {
  console.error('No common PNG files found between the two directories.');
  process.exit(2);
}

let totalDiff = 0;
let totalPixels = 0;
let diffFiles = 0;
const rows = [];

for (const name of common.sort()) {
  const baseBuf = new Uint8Array(readFileSync(join(baseDir, name)));
  const branchBuf = new Uint8Array(readFileSync(join(branchDir, name)));

  let basePng, branchPng;
  try {
    basePng = parsePngToRgba(baseBuf);
  } catch (e) {
    console.error(`Failed to parse ${name} in baseline: ${e.message}`);
    continue;
  }
  try {
    branchPng = parsePngToRgba(branchBuf);
  } catch (e) {
    console.error(`Failed to parse ${name} in branch: ${e.message}`);
    continue;
  }

  if (basePng.w !== branchPng.w || basePng.h !== branchPng.h) {
    console.warn(`  SKIP ${name}: size mismatch ${basePng.w}x${basePng.h} vs ${branchPng.w}x${branchPng.h}`);
    rows.push({ name, status: 'size-mismatch', diffCount: '-', totalPixels: '-', pct: '-' });
    continue;
  }

  const { w, h } = basePng;
  const { diffCount, outRgba } = diffImages(basePng, branchPng, w, h, threshold);
  const pixels = w * h;

  totalPixels += pixels;
  totalDiff += diffCount;
  if (diffCount > 0) diffFiles++;

  const pct = ((diffCount / pixels) * 100).toFixed(3);
  const status = diffCount === 0 ? 'identical' : 'DIFFERS';
  rows.push({ name, status, diffCount, totalPixels: pixels, pct });

  if (diffCount > 0 && outDir) {
    const diffName = name.replace(/\.png$/, '-diff.png');
    const pngBuf = encodePng(w, h, outRgba);
    writeFileSync(join(outDir, diffName), pngBuf);
  }
}

// --------------------------------------------------------------------------
// Report
// --------------------------------------------------------------------------
console.log('');
console.log(`Pixel diff report (threshold: ${threshold}, images compared: ${common.length})`);
console.log('─'.repeat(80));
const pad = (s, n) => String(s).padEnd(n);
console.log(`${pad('File', 46)} ${pad('Status', 10)} ${'Diff px'.padStart(9)} ${'%'.padStart(7)}`);
console.log('─'.repeat(80));
for (const r of rows) {
  const icon = r.status === 'identical' ? '✓' : r.status === 'size-mismatch' ? '?' : '✗';
  console.log(
    `${icon} ${pad(r.name, 44)} ${pad(r.status, 10)} ${String(r.diffCount).padStart(9)} ${String(r.pct).padStart(7)}`,
  );
}
console.log('─'.repeat(80));
const pctTotal = totalPixels > 0 ? ((totalDiff / totalPixels) * 100).toFixed(3) : '0.000';
console.log(`Total: ${common.length} images, ${diffFiles} with differences`);
console.log(
  `Grand total: ${totalDiff.toLocaleString()} / ${totalPixels.toLocaleString()} pixels differ (${pctTotal}%)`,
);
if (outDir && diffFiles > 0) console.log(`Diff images written to: ${outDir}`);
console.log('');

process.exit(diffFiles > 0 ? 1 : 0);
