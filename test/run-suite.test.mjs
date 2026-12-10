// Tests for the pure utility functions used by run-suite.mjs.
import { describe, it, expect } from 'vitest';
import { parseSuiteFile, buildSummary } from './harness/suite-utils.mjs';

// ---------------------------------------------------------------------------
// parseSuiteFile
// ---------------------------------------------------------------------------
describe('parseSuiteFile', () => {
  it('parses a plain list', () => {
    const text = 'test/harness/scenario-a.json\ntest/harness/scenario-b.json\n';
    const { parallel, serial, duplicates } = parseSuiteFile(text);
    expect(parallel).toEqual(['test/harness/scenario-a.json', 'test/harness/scenario-b.json']);
    expect(serial).toEqual([]);
    expect(duplicates).toEqual([]);
  });

  it('strips blank lines and comments', () => {
    const text = [
      '# This is a comment',
      '',
      'test/harness/scenario-a.json',
      '  ',
      '# another comment',
      'test/harness/scenario-b.json',
    ].join('\n');
    const { parallel, serial } = parseSuiteFile(text);
    expect(parallel).toEqual(['test/harness/scenario-a.json', 'test/harness/scenario-b.json']);
    expect(serial).toEqual([]);
  });

  it('splits on # serial marker', () => {
    const text = [
      'test/harness/scenario-a.json',
      '# serial',
      'test/harness/scenario-b.json',
      'test/harness/scenario-c.json',
    ].join('\n');
    const { parallel, serial } = parseSuiteFile(text);
    expect(parallel).toEqual(['test/harness/scenario-a.json']);
    expect(serial).toEqual(['test/harness/scenario-b.json', 'test/harness/scenario-c.json']);
  });

  it('removes duplicates and reports them', () => {
    const text = [
      'test/harness/scenario-a.json',
      'test/harness/scenario-b.json',
      'test/harness/scenario-a.json',
    ].join('\n');
    const { parallel, duplicates } = parseSuiteFile(text);
    expect(parallel).toEqual(['test/harness/scenario-a.json', 'test/harness/scenario-b.json']);
    expect(duplicates).toEqual(['test/harness/scenario-a.json']);
  });

  it('handles an empty file', () => {
    const { parallel, serial, duplicates } = parseSuiteFile('');
    expect(parallel).toEqual([]);
    expect(serial).toEqual([]);
    expect(duplicates).toEqual([]);
  });

  it('handles a file with only comments', () => {
    const { parallel } = parseSuiteFile('# only comments\n# nothing else\n');
    expect(parallel).toEqual([]);
  });

  it('duplicates that fall in the serial section are also removed', () => {
    const text = [
      'test/harness/scenario-a.json',
      '# serial',
      'test/harness/scenario-a.json',
      'test/harness/scenario-b.json',
    ].join('\n');
    const { parallel, serial, duplicates } = parseSuiteFile(text);
    expect(parallel).toEqual(['test/harness/scenario-a.json']);
    expect(serial).toEqual(['test/harness/scenario-b.json']);
    expect(duplicates).toEqual(['test/harness/scenario-a.json']);
  });
});

// ---------------------------------------------------------------------------
// buildSummary
// ---------------------------------------------------------------------------
describe('buildSummary', () => {
  const makeResult = (scenario, durationMs, status) => ({ scenario, durationMs, status });

  it('counts pass, fail, flaky', () => {
    const results = [
      makeResult('scenario-a.json', 1000, 'pass'),
      makeResult('scenario-b.json', 2000, 'fail'),
      makeResult('scenario-c.json', 3000, 'flaky'),
    ];
    const { passed, failed, flaky, total } = buildSummary(results);
    expect(passed).toBe(1);
    expect(failed).toBe(1);
    expect(flaky).toBe(1);
    expect(total).toBe(3);
  });

  it('reports the top 10 slowest in descending order', () => {
    const results = Array.from({ length: 15 }, (_, i) =>
      makeResult(`s-${i}.json`, (i + 1) * 1000, 'pass'),
    );
    const { slowest } = buildSummary(results);
    expect(slowest).toHaveLength(10);
    // Should be sorted descending by durationMs
    expect(slowest[0].durationMs).toBe(15000);
    expect(slowest[9].durationMs).toBe(6000);
  });

  it('returns fewer than 10 slowest when there are fewer results', () => {
    const results = [makeResult('s.json', 500, 'pass')];
    const { slowest } = buildSummary(results);
    expect(slowest).toHaveLength(1);
  });

  it('produces summary lines containing the totals', () => {
    const results = [
      makeResult('scenario-a.json', 1000, 'pass'),
      makeResult('scenario-b.json', 2000, 'fail'),
    ];
    const { lines } = buildSummary(results);
    const joined = lines.join('\n');
    expect(joined).toContain('1 passed');
    expect(joined).toContain('1 failed');
  });

  it('handles an empty result list', () => {
    const { passed, failed, flaky, total, slowest } = buildSummary([]);
    expect(passed).toBe(0);
    expect(failed).toBe(0);
    expect(flaky).toBe(0);
    expect(total).toBe(0);
    expect(slowest).toEqual([]);
  });
});
