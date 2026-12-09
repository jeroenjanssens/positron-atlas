"""Nearest-row queries and row sorting for the Positron Atlas kernel.

``neighbors(job_id, row, k)`` returns the k nearest kept rows in the prepared
feature space (same metric as the last projection), sorted ascending by distance.
Always exact (chunked numpy brute-force); never approximate.

``sort_rows(job_id, indices_path, column, descending)`` returns the given
kept-row indices sorted by a column's value.  Sort rules (both languages):

- Numeric: ascending/descending by value.  NaN treated as null (last).
- Bool: False < True.
- Datetime: chronological (earlier first ascending).
- Categorical (pandas CategoricalDtype / polars Categorical or Enum): by
  category / level order, not alphabetically.  The category order is whatever
  was set in the Series (matches R factor level order).
- String: Unicode code-point order (same as Python's default str comparison
  and R's ``method="radix"`` byte comparison for ASCII).
- Nulls last in BOTH ascending and descending order; stable.
"""

from __future__ import annotations

# --------------------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------------------

_NEIGHBORS_CHUNK = 65_536  # rows per distance-computation chunk


def _brute_neighbors(
    x: np.ndarray,
    row: int,
    k: int,
    cosine: bool,
) -> tuple[np.ndarray, np.ndarray]:
    """Chunked brute-force kNN over all rows; returns (int64 indices, float32 distances).

    Always exact.  Excludes the query row.  Distance is Euclidean distance for
    euclidean metric and ``1 - cosine_similarity`` for cosine metric.
    """
    n = len(x)
    q = np.ascontiguousarray(x[row], dtype=np.float32)
    if cosine:
        q_norm = float(np.linalg.norm(q))
        if q_norm > 0:
            q = q / q_norm

    all_d: list[np.ndarray] = []
    all_i: list[np.ndarray] = []
    for start in range(0, n, _NEIGHBORS_CHUNK):
        end = min(n, start + _NEIGHBORS_CHUNK)
        xc = np.ascontiguousarray(x[start:end], dtype=np.float32)
        if cosine:
            norms = np.linalg.norm(xc, axis=1, keepdims=True)
            np.maximum(norms, 1e-12, out=norms)
            xc /= norms
            d = np.maximum(0.0, 1.0 - (q @ xc.T)).astype(np.float32)
        else:
            diff = xc - q
            d = np.sqrt(np.einsum("ij,ij->i", diff, diff)).astype(np.float32)
        all_d.append(d)
        all_i.append(np.arange(start, end, dtype=np.int64))

    distances = np.concatenate(all_d)
    indices = np.concatenate(all_i)

    # Exclude the query row.
    mask = indices != row
    distances = distances[mask]
    indices = indices[mask]

    k_actual = min(k, len(distances))
    if k_actual < len(distances):
        part = np.argpartition(distances, k_actual - 1)[:k_actual]
        distances = distances[part]
        indices = indices[part]

    order = np.argsort(distances, kind="stable")
    return indices[order], distances[order]


# --------------------------------------------------------------------------------------
# neighbors
# --------------------------------------------------------------------------------------


@_guard
def neighbors(job_id: str, row: int, k: int) -> str:
    """k nearest kept rows to ``row`` in the prepared feature space.

    Always exact: uses chunked numpy brute-force (memory-bounded at
    ~_NEIGHBORS_CHUNK × dims per pass).  Returns kept-row indices and
    distances sorted ascending, excluding the query row.

    Uses the same metric as the last ``project()`` call (defaults to euclidean
    if project was never called).

    Args:
        job_id: Job identifier.
        row: Prepared-row (kept-row) index of the query point.
        k: Number of nearest neighbors to return.

    Returns:
        ``{"ok": true, "indices": [...], "distances": [], "backend": "numpy"}``
    """
    job = _get(job_id)
    if job.features is None or job.kept_idx is None:
        raise RuntimeError("Run prepare first.")
    _require_unchanged(job)

    n_kept = len(job.kept_idx)
    row = int(row)
    if row < 0 or row >= n_kept:
        raise ValueError(f"Row {row} is outside the kept set [0, {n_kept}).")

    k_req = int(k)
    k_actual = max(0, min(k_req, n_kept - 1))
    if k_actual == 0:
        return _json({"ok": True, "indices": [], "distances": [], "backend": "numpy"})

    metric = job.last_metric
    cosine = metric == "cosine"
    x = job.features  # shape: [n_kept, d]

    idx_arr, dist_arr = _brute_neighbors(x, row, k_actual, cosine)
    return _json(
        {
            "ok": True,
            "indices": idx_arr.tolist(),
            "distances": dist_arr.tolist(),
            "backend": "numpy",
        }
    )


# --------------------------------------------------------------------------------------
# sort_rows
# --------------------------------------------------------------------------------------


def _cat_sort_key(frame: Any, col: int, orig_rows: np.ndarray) -> tuple[np.ndarray, np.ndarray] | None:
    """Return (int64 sort codes, bool null_mask) for a categorical column, or None.

    Codes respect the declared category / level order (not alphabetical).
    Missing values get code = -1 and null_mask = True.
    Returns None when the column is not a true categorical (e.g. plain object column
    whose column_kind is 'categorical' by inference).
    """
    try:
        import pandas as pd
        if frame.kind == "pandas":
            s = frame.obj.iloc[:, col]
            if not isinstance(s.dtype, pd.CategoricalDtype):
                return None
            s_at = s.iloc[orig_rows]
            codes = s_at.cat.codes.to_numpy(dtype=np.int64)   # -1 = NaN
            null_mask = codes == -1
            return codes, null_mask
    except (ImportError, AttributeError):
        pass

    try:
        import polars as pl
        if frame.kind == "polars":
            s = frame.obj.to_series(col)
            if s.dtype not in (pl.Categorical, pl.Enum) and not isinstance(s.dtype, (pl.Categorical, pl.Enum)):
                return None
            s_at = s.gather(orig_rows)
            null_mask = s_at.is_null().to_numpy()
            # Physical representation: unsigned integer = category index in category order
            phys = s_at.to_physical().to_numpy(allow_copy=True)
            # Map to int64, NaN → -1
            codes = np.where(null_mask, -1, phys.astype(np.int64)).astype(np.int64)
            return codes, null_mask
    except (ImportError, AttributeError):
        pass

    return None


def _sort_rows_by_column(
    vals: np.ndarray, indices: np.ndarray, descending: bool, col_kind: str = "other"
) -> np.ndarray:
    """Sort ``indices`` by their corresponding ``vals``, nulls last, stable.

    Rules:
    - Numeric / bool / datetime: by numeric value (using _to_float).
    - String / other: code-point order (np.argsort on str representation).
    - Nulls last in BOTH directions.
    """
    n = len(vals)
    if n == 0:
        return indices

    null_mask = np.array([_is_null(v) for v in vals], dtype=bool)
    non_null_pos = np.flatnonzero(~null_mask)
    null_pos = np.flatnonzero(null_mask)

    if len(non_null_pos) == 0:
        return indices  # all null

    non_null_vals = vals[non_null_pos]
    non_null_idx = indices[non_null_pos]
    null_idx = indices[null_pos]

    # Numeric / bool / datetime: convert to float64 and sort numerically.
    if col_kind in ("numeric", "bool", "datetime"):
        try:
            arr = _to_float(non_null_vals, col_kind)
            # Treat any residual NaN as null (e.g. np.nan in numeric column).
            nan_in = np.isnan(arr)
            if nan_in.any():
                real_part = arr[~nan_in]
                real_idx = non_null_idx[~nan_in]
                nan_idx = non_null_idx[nan_in]
                order = np.argsort(real_part if not descending else -real_part, kind="stable")
                return np.concatenate([real_idx[order], nan_idx, null_idx])
            order = np.argsort(arr if not descending else -arr, kind="stable")
            return np.concatenate([non_null_idx[order], null_idx])
        except (TypeError, ValueError):
            pass
    elif col_kind == "other":
        # Try numeric conversion as a best-effort fallback for mixed/unknown types.
        try:
            arr = np.asarray(non_null_vals, dtype=np.float64)
            nan_in = np.isnan(arr)
            if nan_in.any():
                real_part = arr[~nan_in]
                real_idx = non_null_idx[~nan_in]
                nan_idx = non_null_idx[nan_in]
                order = np.argsort(real_part if not descending else -real_part, kind="stable")
                return np.concatenate([real_idx[order], nan_idx, null_idx])
            order = np.argsort(arr if not descending else -arr, kind="stable")
            return np.concatenate([non_null_idx[order], null_idx])
        except (TypeError, ValueError):
            pass

    # String / categorical (plain object) fallback: code-point order.
    str_vals = np.array([str(v) for v in non_null_vals])
    order = np.argsort(str_vals, kind="stable")
    if descending:
        order = order[::-1]
    return np.concatenate([non_null_idx[order], null_idx])


@_guard
def sort_rows(
    job_id: str, indices_path: str, column: int, descending: bool = False
) -> str:
    """Sort kept-row indices by a column's value.

    Sort rules: numeric by value; bool False < True; datetime chronologically;
    categorical by category order (not alphabetically); string by code-point order;
    nulls last in both directions; stable.

    Args:
        job_id: Job identifier.
        indices_path: Path to a uint32 LE file of kept-row indices, or the
            string ``"all"`` to sort all kept rows.
        column: Column index to sort by.
        descending: If True, sort descending (nulls still last).

    Returns:
        ``{"ok": true, "file": "sorted_<uid>.u32", "total": N}``
        where ``file`` lives in the job directory.
    """
    job = _get(job_id)
    _require_unchanged(job)
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")

    n_kept = len(job.kept_idx)

    # Read the index list.
    if indices_path == "all":
        indices = np.arange(n_kept, dtype=np.uint32)
    else:
        indices = np.fromfile(indices_path, dtype="<u4")

    if len(indices) == 0:
        uid = uuid.uuid4().hex[:6]
        fname = f"sorted_{uid}.u32"
        _write(job, fname, np.empty(0, dtype="<u4"))
        return _json({"ok": True, "file": fname, "total": 0})

    # Validate range.
    if int(np.max(indices)) >= n_kept:
        raise ValueError(
            f"Some indices are out of range [0, {n_kept}). "
            f"Max given: {int(np.max(indices))}."
        )

    col = int(column)
    if col < 0 or col >= job.frame.n_cols:
        raise ValueError(f"Column {col} is out of range [0, {job.frame.n_cols}).")

    # Fetch original row indices for each kept-row index.
    orig_rows = job.kept_idx[indices.astype(np.intp)]

    # Determine the column's kind for sort dispatching.
    col_kind = job.frame.column_kind(col)[1]

    # --- Categorical: sort by category / level order, not alphabetically ---
    if col_kind == "categorical":
        cat_result = _cat_sort_key(job.frame, col, orig_rows)
        if cat_result is not None:
            codes, null_mask = cat_result
            null_pos = np.flatnonzero(null_mask)
            non_null_pos = np.flatnonzero(~null_mask)
            if len(non_null_pos) == 0:
                sorted_indices = indices
            else:
                sort_codes = codes[non_null_pos]
                non_null_idx = indices[non_null_pos]
                null_idx = indices[null_pos]
                order = np.argsort(sort_codes if not descending else -sort_codes, kind="stable")
                sorted_indices = np.concatenate([non_null_idx[order], null_idx])
            uid = uuid.uuid4().hex[:6]
            fname = f"sorted_{uid}.u32"
            _write(job, fname, sorted_indices.astype("<u4"))
            return _json({"ok": True, "file": fname, "total": len(sorted_indices)})
        # Fall through for plain-object "categorical" (string) columns.
        col_kind = "string"

    # --- All other types ---
    vals = job.frame.column(col, orig_rows)
    sorted_indices = _sort_rows_by_column(vals, indices, bool(descending), col_kind)

    uid = uuid.uuid4().hex[:6]
    fname = f"sorted_{uid}.u32"
    _write(job, fname, sorted_indices.astype("<u4"))
    return _json({"ok": True, "file": fname, "total": len(sorted_indices)})
