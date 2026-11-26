"""Label functions: group naming and label write-back.

``describe_groups`` names clusters by their most distinctive columns;
``write_labels`` writes label strings back into the user's DataFrame.
"""

from __future__ import annotations


@_guard
def describe_groups(
    job_id: str, codes_path: str, k: int, columns: list[int], max_rows: int = 100_000, top: int = 2
) -> str:
    """Name groups (e.g. automatic clusters) by their most distinguishing columns.

    ``codes_path`` holds uint16 group codes per prepared row (0..k-1; k or more = no group).
    For each group, the columns whose group mean differs most from the overall mean, in
    standard deviations (at least 0.5), become a name such as "↑ income ↓ age". Uses the
    original values of ``columns`` (numeric or boolean), not PCA components, on a subsample.
    """
    job = _get(job_id)
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")
    _require_unchanged(job)
    n = len(job.kept_idx)
    codes = np.fromfile(codes_path, dtype="<u2")
    if len(codes) != n:
        raise ValueError(f"Got {len(codes)} codes for {n} prepared rows.")
    k = int(k)
    frame = job.frame
    names = frame.column_names()
    cols = [
        int(c) for c in columns if 0 <= int(c) < frame.n_cols and frame.column_kind(int(c))[1] in ("numeric", "bool")
    ]
    pos = _subsample(np.arange(n), max_rows, 3)
    rows = job.kept_idx[pos]
    g = codes[pos].astype(np.int64)
    in_group = g < k
    counts = np.bincount(g[in_group], minlength=k)[:k]
    z = np.zeros((k, len(cols)), dtype=np.float64)
    for start in range(0, len(cols), 64):
        chunk = cols[start : start + 64]
        x = frame.block(chunk, rows).astype(np.float64)
        ok = np.isfinite(x)
        x0 = np.where(ok, x, 0.0)
        cnt = ok.sum(0)
        mean = x0.sum(0) / np.maximum(cnt, 1)
        var = (np.where(ok, (x - mean) ** 2, 0.0)).sum(0) / np.maximum(cnt - 1, 1)
        sd = np.sqrt(var)
        for j in range(len(chunk)):
            if sd[j] <= 0 or not np.isfinite(sd[j]):
                continue
            m = ok[:, j] & in_group
            s_ = np.bincount(g[m], weights=x0[m, j], minlength=k)[:k]
            c_ = np.bincount(g[m], minlength=k)[:k]
            with np.errstate(invalid="ignore", divide="ignore"):
                z[:, start + j] = np.where(c_ > 0, (s_ / np.maximum(c_, 1) - mean[j]) / sd[j], 0.0)
    out = []
    for gi in range(k):
        order = np.argsort(-np.abs(z[gi]))[:top]
        parts = [f"{'↑' if z[gi, j] > 0 else '↓'} {names[cols[j]]}" for j in order if abs(z[gi, j]) >= 0.5]
        out.append(" ".join(parts))
    return _json({"ok": True, "names": out, "counts": counts.tolist(), "sampled": bool(n > max_rows)})


@_guard
def write_labels(job_id: str, codes_path: str, names: list[str], column: str, keep_others: bool = True) -> str:
    """Write text labels into a string column of the user's DataFrame (tags, cluster names).

    ``codes_path`` holds uint16 codes per prepared row: code i < len(names) writes names[i];
    other codes keep the row's current value (``keep_others``) or set it to missing. Rows that
    were not prepared (sampled out or dropped) are left unchanged, or missing in a new column.
    pandas frames are modified in place; polars frames are rebound to the same name.
    """
    job = _get(job_id)
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")
    _require_unchanged(job)
    column = str(column).strip()
    if not column:
        raise ValueError("The column name is empty.")
    codes = np.fromfile(codes_path, dtype="<u2")
    if len(codes) != len(job.kept_idx):
        raise ValueError(f"Got {len(codes)} codes for {len(job.kept_idx)} prepared rows.")
    names = [str(x) for x in names]
    frame = job.frame
    n = frame.n_rows
    existing = column in frame.column_names()
    key: Any = column
    if existing:
        idx = frame.column_names().index(column)
        key = frame.obj.columns[idx]  # the original label (pandas labels need not be strings)
        old = frame.column(idx)
        values = np.array([None if _is_null(v) else str(v) for v in old], dtype=object)
    else:
        values = np.full(n, None, dtype=object)
    lookup = np.array(names + [None], dtype=object)
    labelled = codes < len(names)
    rows = job.kept_idx
    values[rows[labelled]] = lookup[codes[labelled]]
    if not keep_others:
        values[rows[~labelled]] = None
    written = int(labelled.sum())
    if frame.kind == "numpy":
        return _json(
            {
                "ok": False,
                "error": (
                    "Write labels is not available for NumPy arrays: arrays cannot hold "
                    "named string columns. Use selection_frame to create a subset array, "
                    "or convert to a pandas DataFrame first: import pandas as pd; df = pd.DataFrame(arr)."
                ),
                "unsupported": True,
            }
        )
    if frame.kind == "pandas":
        import pandas as pd

        frame.obj[key] = pd.array(values, dtype="string")
        target = job.name
    elif frame.kind == "polars":
        import polars as pl

        new = frame.obj.with_columns(pl.Series(column, values.tolist(), dtype=pl.String))
        target = job.name if job.name.isidentifier() else "atlas_result"
        _user_ns()[target] = new
        job.frame = _Frame(new)
    else:
        # narwhals generic path: add via native object
        assert isinstance(frame, _NarwhalsFrame)
        str_vals = np.array([None if v is None else str(v) for v in values], dtype=object)
        frame.add_column_writeback(column, str_vals)
        target = job.name if job.name.isidentifier() else "atlas_result"
        _user_ns()[target] = frame._native
    # The shape was unchanged before this call, so the only change is the column added here:
    # don't report it as a change by the user.
    job.shape_at_start = (job.frame.n_rows, job.frame.n_cols)
    return _json({"ok": True, "variable": target, "column": column, "rows": written})
