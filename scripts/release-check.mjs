#!/usr/bin/env node
/**
 * Release consistency check.
 *
 * Usage:
 *   node scripts/release-check.mjs [--tag v1.2.3]
 *
 * With --tag: verifies that the given tag matches all version strings and
 * exits non-zero when anything is out of sync.
 *
 * Without --tag: reads all versions and prints a summary (useful locally).
 *
 * Version sources:
 *   package.json         → "version"
 *   python/positron_atlas_kernel.py → VERSION = "…"
 *   rust/Cargo.toml      → version = "…" (first occurrence)
 *   r/positron_atlas_kernel.R → ATLAS_VERSION <- "…"  (skipped if the file is absent)
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------------------------
// Version readers
// ---------------------------------------------------------------------------

export function readPackageVersion() {
  const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'));
  return pkg.version;
}

export function readKernelVersion() {
  const src = readFileSync(resolve(root, 'python', 'positron_atlas_kernel.py'), 'utf8');
  const m = src.match(/^VERSION\s*=\s*"([^"]+)"/m);
  if (!m) throw new Error('VERSION not found in python/positron_atlas_kernel.py');
  return m[1];
}

export function readCargoVersion() {
  const src = readFileSync(resolve(root, 'rust', 'Cargo.toml'), 'utf8');
  const m = src.match(/^version\s*=\s*"([^"]+)"/m);
  if (!m) throw new Error('version not found in rust/Cargo.toml');
  return m[1];
}

/** Returns the R helper version, or null when the file does not exist. */
export function readRVersion() {
  const path = resolve(root, 'r', 'positron_atlas_kernel.R');
  if (!existsSync(path)) return null;
  const src = readFileSync(path, 'utf8');
  const m = src.match(/^ATLAS_VERSION\s*<-\s*"([^"]+)"/m);
  if (!m) throw new Error('ATLAS_VERSION not found in r/positron_atlas_kernel.R');
  return m[1];
}

// ---------------------------------------------------------------------------
// Changelog extraction
// ---------------------------------------------------------------------------

/**
 * Extract the body of a CHANGELOG section for the given version.
 * Accepts both "## [1.2.3]" (Keep a Changelog) and "## 1.2.3" headings,
 * with an optional date or label suffix (e.g. "## 0.1.0 (unreleased)").
 * Returns the text between the matching heading and the next "## " heading,
 * or null when no match is found.
 */
export function extractChangelogSection(changelog, version) {
  const escaped = version.replace(/[.]/g, '\\.');
  // Match: ## [0.1.0] or ## 0.1.0  (optionally followed by space + anything)
  const pattern = new RegExp(
    `^##\\s+(?:\\[${escaped}\\]|${escaped})(?:\\s[^\\n]*)?\\n`,
    'm',
  );
  const start = changelog.search(pattern);
  if (start === -1) return null;

  const bodyStart = changelog.indexOf('\n', start) + 1;
  const nextHeading = changelog.indexOf('\n## ', bodyStart);
  const body = nextHeading === -1
    ? changelog.slice(bodyStart)
    : changelog.slice(bodyStart, nextHeading);
  return body.trim();
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

function main() {
  const args = process.argv.slice(2);
  const tagIndex = args.indexOf('--tag');
  const tag = tagIndex !== -1 ? args[tagIndex + 1] : null;

  // Strip leading "v" from the tag to get the bare version.
  const tagVersion = tag ? tag.replace(/^v/, '') : null;

  const pkg = readPackageVersion();
  const kernel = readKernelVersion();
  const cargo = readCargoVersion();
  const rVer = readRVersion();

  const versions = { 'package.json': pkg, 'python kernel': kernel, 'rust/Cargo.toml': cargo };
  if (rVer !== null) versions['r/positron_atlas_kernel.R'] = rVer;

  console.log('Version check:');
  for (const [source, ver] of Object.entries(versions)) {
    console.log(`  ${source}: ${ver}`);
  }

  // All tracked versions must agree with each other.
  const unique = [...new Set(Object.values(versions))];
  if (unique.length > 1) {
    console.error('\nVersion mismatch:');
    for (const [source, ver] of Object.entries(versions)) {
      console.error(`  ${source}: ${ver}`);
    }
    process.exit(1);
  }

  const resolvedVersion = unique[0];

  // When called with --tag, the tag must also match.
  if (tagVersion !== null && tagVersion !== resolvedVersion) {
    console.error(`\nTag '${tag}' (${tagVersion}) does not match version ${resolvedVersion}`);
    process.exit(1);
  }

  // Extract and print the CHANGELOG section.
  const changelogPath = resolve(root, 'CHANGELOG.md');
  if (existsSync(changelogPath)) {
    const changelog = readFileSync(changelogPath, 'utf8');
    const section = extractChangelogSection(changelog, resolvedVersion);
    if (section) {
      console.log(`\nChangelog for ${resolvedVersion}:\n`);
      console.log(section);
    } else {
      console.warn(`\nNo CHANGELOG section found for version ${resolvedVersion}.`);
    }
  }

  if (tagVersion !== null) {
    console.log(`\nAll versions match ${resolvedVersion}. Tag ${tag} is consistent.`);
  }
}

// Run main only when this file is executed directly (not when imported in tests).
if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
