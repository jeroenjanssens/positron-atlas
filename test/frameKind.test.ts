import { describe, expect, it } from 'vitest';
import { frameKindLabel } from '../src/webview/frameKind';

describe('frameKindLabel', () => {
  // Python kinds returned by the kernel today
  it('pandas → pandas DataFrame', () => {
    expect(frameKindLabel('pandas')).toBe('pandas DataFrame');
  });

  it('polars → Polars DataFrame', () => {
    expect(frameKindLabel('polars')).toBe('Polars DataFrame');
  });

  it('narwhals → narwhals frame', () => {
    expect(frameKindLabel('narwhals')).toBe('narwhals frame');
  });

  // Future distinct Python kinds
  it('pyarrow → PyArrow Table', () => {
    expect(frameKindLabel('pyarrow')).toBe('PyArrow Table');
  });

  it('duckdb → DuckDB relation', () => {
    expect(frameKindLabel('duckdb')).toBe('DuckDB relation');
  });

  it('numpy → NumPy array', () => {
    expect(frameKindLabel('numpy')).toBe('NumPy array');
  });

  // R kinds returned by the kernel today
  it('r.data.frame → R data.frame', () => {
    expect(frameKindLabel('r.data.frame')).toBe('R data.frame');
  });

  it('r.tibble → tibble', () => {
    expect(frameKindLabel('r.tibble')).toBe('tibble');
  });

  it('r.data.table → data.table', () => {
    expect(frameKindLabel('r.data.table')).toBe('data.table');
  });

  // Future R kind
  it('r.matrix → R matrix', () => {
    expect(frameKindLabel('r.matrix')).toBe('R matrix');
  });

  // Fallback for unknown kinds
  it('unknown string → DataFrame', () => {
    expect(frameKindLabel('unknown')).toBe('DataFrame');
    expect(frameKindLabel('')).toBe('DataFrame');
    expect(frameKindLabel('something-else')).toBe('DataFrame');
  });
});
