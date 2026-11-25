/**
 * Tests for scripts/release-check.mjs: version extraction and changelog parsing.
 */
import { describe, expect, it } from 'vitest';
import {
  readPackageVersion,
  readKernelVersion,
  readCargoVersion,
  readRVersion,
  extractChangelogSection,
} from '../scripts/release-check.mjs';

// ---------------------------------------------------------------------------
// Version readers — read from the actual repo files
// ---------------------------------------------------------------------------

describe('version readers', () => {
  it('reads a semver string from package.json', () => {
    const v = readPackageVersion();
    expect(v).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('reads a semver string from the Python kernel', () => {
    const v = readKernelVersion();
    expect(v).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('reads a semver string from rust/Cargo.toml', () => {
    const v = readCargoVersion();
    expect(v).toMatch(/^\d+\.\d+\.\d+/);
  });

  it('all three sources agree', () => {
    const pkg = readPackageVersion();
    const kernel = readKernelVersion();
    const cargo = readCargoVersion();
    expect(kernel).toBe(pkg);
    expect(cargo).toBe(pkg);
  });

  it('returns null for the R version when the R file is absent (expected in wave 1)', () => {
    // r/positron_atlas_kernel.R may not exist in a partial release.
    // readRVersion() must return null, not throw.
    const rVer = readRVersion();
    expect(rVer === null || typeof rVer === 'string').toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Changelog section extraction
// ---------------------------------------------------------------------------

const CHANGELOG = `# Changelog

## [1.2.3] - 2024-01-15

### Added
- Feature A

### Fixed
- Bug B

## [1.2.2] - 2023-12-01

- Older entry.
`;

const CHANGELOG_BARE = `# Changelog

## 0.1.0 (unreleased)

- First release.

## 0.0.9

- Previous.
`;

describe('extractChangelogSection', () => {
  it('extracts the body for a bracketed heading "## [x.y.z]"', () => {
    const body = extractChangelogSection(CHANGELOG, '1.2.3');
    expect(body).toContain('Feature A');
    expect(body).toContain('Bug B');
    expect(body).not.toContain('Older entry');
  });

  it('extracts the body for an older version', () => {
    const body = extractChangelogSection(CHANGELOG, '1.2.2');
    expect(body).toContain('Older entry');
    expect(body).not.toContain('Feature A');
  });

  it('extracts the body for a bare heading "## x.y.z (unreleased)"', () => {
    const body = extractChangelogSection(CHANGELOG_BARE, '0.1.0');
    expect(body).toContain('First release');
    expect(body).not.toContain('Previous');
  });

  it('returns null for a version that does not exist', () => {
    const body = extractChangelogSection(CHANGELOG, '9.9.9');
    expect(body).toBeNull();
  });

  it('handles a last section with no following heading', () => {
    const body = extractChangelogSection(CHANGELOG_BARE, '0.0.9');
    expect(body).toContain('Previous');
  });
});
