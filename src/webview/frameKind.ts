/**
 * Human-readable display names for the frameKind strings returned by the kernel.
 *
 * Python kinds: 'pandas', 'polars', 'narwhals' (pyarrow/DuckDB/Modin/cuDF via
 * narwhals), 'pyarrow', 'duckdb' (future distinct kinds), 'numpy' (future).
 * R kinds: 'r.data.frame', 'r.tibble', 'r.data.table', 'r.matrix' (future).
 */
export function frameKindLabel(kind: string): string {
  switch (kind) {
    case 'pandas':
      return 'pandas DataFrame';
    case 'polars':
      return 'Polars DataFrame';
    case 'narwhals':
      return 'narwhals frame';
    case 'pyarrow':
      return 'PyArrow Table';
    case 'duckdb':
      return 'DuckDB relation';
    case 'numpy':
      return 'NumPy array';
    case 'r.data.frame':
      return 'R data.frame';
    case 'r.tibble':
      return 'tibble';
    case 'r.data.table':
      return 'data.table';
    case 'r.matrix':
      return 'R matrix';
    default:
      return 'DataFrame';
  }
}
