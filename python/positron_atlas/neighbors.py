"""Nearest-row queries and row sorting for the Positron Atlas kernel.

``neighbors(job_id, row, k)`` returns the k nearest kept rows in the prepared
feature space (same metric as the last projection), sorted ascending by distance.

``sort_rows(job_id, indices_path, column, descending)`` returns the given
kept-row indices sorted by a column's value (nulls last, stable).

Python path: Rust core builds an IVF index over all rows when available; falls
back to chunked numpy brute-force (memory-bounded at ~_NEIGHBORS_CHUNK x dims).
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

    Excludes the query row.  Distance is Euclidean distance for euclidean metric
    and ``1 - cosine_similarity`` for cosine metric.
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

    # Exclude the query row (distance = 0 or closest)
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

    Returns their kept-row indices and distances sorted ascending, excluding
    the query row.  Uses the same metric as the last ``project()`` call
    (defaults to euclidean if project was never called).

    Python uses the Rust IVF index over all rows when available, with a
    chunked numpy brute-force fallback that stays memory-bounded.

    Args:
        job_id: Job identifier.
        row: Prepared-row (kept-row) index of the query point.
        k: Number of nearest neighbors to return.

    Returns:
        ``{"ok": true, "indices": [...], "distances": [...], "backend": "rust"|"numpy"}``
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

    core = _native_core()
    if core is not None:
        # Build (or reuse) the IVF index over all prepared rows.
        index = job.nbr_all_caches.get(metric)
        if index is None:
            x_all = np.ascontiguousarray(x, dtype=np.float32)
            index = core.Index(x_all, seed=0, cosine=cosine)
            job.nbr_all_caches[metric] = index

        q = np.ascontiguousarray(x[row : row + 1], dtype=np.float32)
        if cosine:
            q_norm = np.linalg.norm(q, axis=1, keepdims=True)
            q = q / np.maximum(q_norm, 1e-12)

        # Request k+1 to have room to drop the query row itself.
        idx_raw, sqd_raw = index.neighbors_u32(q, k_actual + 1, 1, None, 65_536)
        idx_arr = idx_raw[0].astype(np.int64)
        sqd_arr = sqd_raw[0].astype(np.float32)

        # Drop the query row.
        keep = idx_arr != np.uint32(row)
        idx_arr = idx_arr[keep][:k_actual]
        sqd_arr = sqd_arr[keep][:k_actual]

        if cosine:
            # ||norm(a) - norm(b)||^2 = 2 - 2*cos(a,b) → cosine dist = sqd/2
            dist_arr = (sqd_arr / 2.0).astype(np.float32)
        else:
            dist_arr = np.sqrt(np.maximum(sqd_arr, 0.0)).astype(np.float32)

        return _json(
            {
                "ok": True,
                "indices": idx_arr.tolist(),
                "distances": dist_arr.tolist(),
                "backend": "rust",
            }
        )

    # Numpy fallback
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


def _sort_rows_by_column(
    vals: np.ndarray, indices: np.ndarray, descending: bool
) -> np.ndarray:
    """Sort ``indices`` by their corresponding ``vals``, nulls last, stable.

    Works for numeric, bool, datetime, string, and categorical column values.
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

    # Try numeric sort first (numeric, bool, datetime).
    try:
        arr = np.asarray(non_null_vals, dtype=np.float64)
        # Handle float NaN inside non-null vals (e.g. np.nan in a numeric column).
        nan_in = np.isnan(arr)
        if nan_in.any():
            real_pos = non_null_pos[~nan_in]
            nan_pos2 = non_null_pos[nan_in]
            order = np.argsort(
                arr[~nan_in] if not descending else -arr[~nan_in], kind="stable"
            )
            sorted_real = indices[real_pos[order]]
            null_all = np.concatenate([indices[nan_pos2], null_idx])
            return np.concatenate([sorted_real, null_all])
        order = np.argsort(arr if not descending else -arr, kind="stable")
        return np.concatenate([non_null_idx[order], null_idx])
    except (TypeError, ValueError):
        pass

    # String / categorical / datetime fallback: sort by str representation.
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

    Args:
        job_id: Job identifier.
        indices_path: Path to a uint32 LE file of kept-row indices, or the
            string ``"all"`` to sort all kept rows.
        column: Column index to sort by.
        descending: If True, sort descending.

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

    # Fetch column values at those original rows.
    vals = job.frame.column(col, orig_rows)

    # Sort.
    sorted_indices = _sort_rows_by_column(vals, indices, bool(descending))

    uid = uuid.uuid4().hex[:6]
    fname = f"sorted_{uid}.u32"
    _write(job, fname, sorted_indices.astype("<u4"))
    return _json({"ok": True, "file": fname, "total": len(sorted_indices)})
