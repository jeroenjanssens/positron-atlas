/**
 * Finding #13 – renderer.ts size budget.
 *
 * renderer.ts was split from 2369 → ~1490 lines (R2 #13).
 * This test fails if the file grows beyond its new baseline plus a small
 * margin of 50 lines, acting as a ratchet against unreviewed backsliding.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const FILE = resolve(__dirname, '../src/webview/render/renderer.ts');
const BASELINE = 1500;
const MARGIN = 50;
const MAX = BASELINE + MARGIN;

describe('renderer.ts size budget', () => {
  it(`must not exceed ${MAX} lines (baseline ${BASELINE} + margin ${MARGIN})`, () => {
    const src = readFileSync(FILE, 'utf8');
    const lines = src.split('\n').length;
    expect(lines, `renderer.ts has ${lines} lines (limit ${MAX})`).toBeLessThanOrEqual(MAX);
  });
});
