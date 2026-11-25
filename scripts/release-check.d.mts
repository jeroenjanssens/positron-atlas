/** Version string from package.json. */
export function readPackageVersion(): string;

/** VERSION constant from python/positron_atlas_kernel.py. */
export function readKernelVersion(): string;

/** First `version = "…"` from rust/Cargo.toml. */
export function readCargoVersion(): string;

/** ATLAS_VERSION from r/positron_atlas_kernel.R, or null when the file is absent. */
export function readRVersion(): string | null;

/**
 * Extract the CHANGELOG body for the given version.
 * Returns the section text, or null when no heading is found.
 */
export function extractChangelogSection(changelog: string, version: string): string | null;
