/**
 * Finding #19 – atlas.svelte.ts size budget.
 *
 * atlas.svelte.ts was refactored from 1958 → 1500 lines (R2b, #7).
 * This test fails if the file grows beyond its new baseline plus a small
 * margin of 50 lines, acting as a ratchet against unreviewed backsliding.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const FILE = resolve(__dirname, '../src/webview/atlas.svelte.ts');
const BASELINE = 1500;
const MARGIN = 50;
const MAX = BASELINE + MARGIN;

describe('atlas.svelte.ts size budget', () => {
  it(`must not exceed ${MAX} lines (baseline ${BASELINE} + margin ${MARGIN})`, () => {
    const src = readFileSync(FILE, 'utf8');
    const lines = src.split('\n').length;
    expect(lines, `atlas.svelte.ts has ${lines} lines (limit ${MAX})`).toBeLessThanOrEqual(MAX);
  });
});
