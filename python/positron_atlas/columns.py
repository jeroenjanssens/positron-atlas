"""Column-level data access: colors, sizes, histograms, row/rows/texts, add_coordinates.

Also contains the text search function and anchor_umap (kernel-side UMAP).
"""

from __future__ import annotations

# --------------------------------------------------------------------------------------
# colors, rows, write-back
# --------------------------------------------------------------------------------------


def _factorize(frame: _Frame, col: int, rows: np.ndarray) -> tuple[np.ndarray, list[Any]] | None:
    """Vectorized codes for a column's values at ``rows``: (codes with -1 for missing, values).

    Only for dtypes whose values turn into the same text as in the general path (``str`` of the
    numpy values): text, categorical and boolean columns, and integers. Integers with missing
    values are the one difference: pandas (nullable Int64) and polars give them to numpy as
    floats, so the general path labels them "3.0"; here they are "3", as in the data. Returns None
    for other dtypes (floats, dates), which take the general path.
    """
    if frame.kind == "pandas":
        import pandas as pd

        s = frame.obj.iloc[:, col]
        dt = s.dtype
        ok = (
            isinstance(dt, pd.CategoricalDtype)
            or pd.api.types.is_bool_dtype(dt)
            or pd.api.types.is_integer_dtype(dt)
            or pd.api.types.is_string_dtype(dt)
            or dt == object  # noqa: E721
        ) and not (pd.api.types.is_datetime64_any_dtype(dt) or pd.api.types.is_timedelta64_dtype(dt))
        if not ok:
            return None
        sub = s.iloc[rows]
        if dt == object:  # noqa: E721 — dtype('O') == object is True; `is` doesn't work for numpy dtypes
            # Object columns can hold anything (lists, mixed True and 1, ...): factorize their text,
            # exactly what the general path compares, so equal-but-different values (True == 1)
            # stay apart and unhashable values work.
            missing = sub.isna().to_numpy()
            codes = np.full(len(sub), -1, dtype=np.int64)
            text_codes, uniques = pd.factorize(sub[~missing].map(str), use_na_sentinel=True)
            codes[~missing] = text_codes
            return codes, list(uniques)
        codes, uniques = pd.factorize(sub, use_na_sentinel=True)
        return np.asarray(codes, dtype=np.int64), list(uniques)
    if frame.kind != "polars":
        return None  # narwhals / capsule frames take the general (slow) path
    import polars as pl

    s = frame.obj.to_series(col)
    dt = s.dtype
    if not (dt in (pl.String, pl.Categorical, pl.Boolean) or isinstance(dt, pl.Enum) or dt.is_integer()):
        return None
    s = s.gather(rows)
    if dt == pl.Categorical or isinstance(dt, pl.Enum):
        s = s.cast(pl.String)
    # Dense ranks number the distinct values in sorted order, matching s.unique().sort().
    values = s.drop_nulls().unique().sort()
    codes = (s.rank("dense") - 1).fill_null(-1).cast(pl.Int64).to_numpy()
    return np.asarray(codes, dtype=np.int64), values.to_list()


def _color_values(
    frame: _Frame,
    col: int,
    rows: np.ndarray,
    force_categorical: bool = False,
    max_categories: int = _MAX_CATEGORIES,
    fast_categories: bool = True,
) -> tuple[str, np.ndarray, dict[str, Any]]:
    dtype, kind = frame.column_kind(col)
    vals = None
    if kind in ("numeric", "datetime") and not force_categorical:
        vals = frame.column(col, rows)
        fv = _to_float(vals, kind)
        finite = fv[np.isfinite(fv)]
        is_int = kind == "numeric" and finite.size > 0 and np.all(finite == np.round(finite))
        uniq = np.unique(finite[: min(len(finite), 200_000)]) if finite.size else np.array([])
        if not (is_int and len(uniq) <= 12):
            meta: dict[str, Any] = {"kind": "numeric", "dtype": dtype, "isDatetime": kind == "datetime"}
            if finite.size:
                q = np.quantile(finite, [0.0, 0.02, 0.5, 0.98, 1.0])
                meta.update(min=q[0], q02=q[1], median=q[2], q98=q[3], max=q[4])
            meta["nullCount"] = int(len(fv) - finite.size)
            return "f32", fv.astype(np.float32), meta
    # categorical: distinct values as text, their counts, and each row's value
    fast = _factorize(frame, col, rows) if fast_categories else None
    if fast is not None:
        # Vectorized (pandas factorize / polars rank): codes per row (-1 = missing) and the
        # distinct values. Values with the same text are merged, as in the general path.
        raw_codes, values = fast
        nulls = raw_codes < 0
        uniq, merged = np.unique(np.array([str(v) for v in values], dtype=object), return_inverse=True)
        inverse = merged.reshape(-1)[raw_codes[~nulls]]
        counts = np.bincount(inverse, minlength=len(uniq))
        n_rows = len(raw_codes)
    else:
        obj = np.asarray(frame.column(col, rows) if vals is None else vals, dtype=object)
        nulls = np.array([_is_null(v) for v in obj], dtype=bool) if obj.size else np.zeros(0, bool)
        keys = np.array([str(v) for v in obj], dtype=object)
        keys[nulls] = ""
        uniq, inverse, counts = np.unique(keys[~nulls], return_inverse=True, return_counts=True)
        n_rows = len(obj)
    order = _category_order(frame, col, kind, uniq, counts, max_categories)
    top = order[:max_categories]
    remap = np.full(len(uniq), len(top), dtype=np.uint16)  # "Other"
    remap[top] = np.arange(len(top), dtype=np.uint16)
    codes = np.full(n_rows, len(top) + 1, dtype=np.uint16)  # null
    codes[~nulls] = remap[inverse]
    has_other = len(uniq) > len(top)
    meta = {
        "kind": "categorical",
        "dtype": dtype,
        "categories": [str(uniq[i]) for i in top],
        "counts": [int(counts[i]) for i in top],
        "otherCount": int(counts[order[max_categories:]].sum()) if has_other else 0,
        "nullCount": int(nulls.sum()),
        "nUnique": int(len(uniq)),
    }
    return "u16", codes, meta


def _category_order(
    frame: _Frame, col: int, kind: str, uniq: np.ndarray, counts: np.ndarray, max_categories: int = _MAX_CATEGORIES
) -> np.ndarray:
    """Legend order: declared order (pandas Categorical, polars Enum), numeric order for
    numbers and booleans, otherwise most frequent first. Only for few categories."""
    by_freq = np.argsort(-counts, kind="stable")
    if len(uniq) > max_categories:
        return by_freq
    declared = frame.declared_categories(col)
    if declared:
        pos = {c: i for i, c in enumerate(declared)}
        return np.array(
            sorted(range(len(uniq)), key=lambda i: (pos.get(str(uniq[i]), len(pos)), -counts[i])), dtype=np.int64
        )
    if kind in ("numeric", "bool"):
        try:
            vals = [float(u) if u not in ("True", "False") else float(u == "True") for u in uniq]
            return np.argsort(np.array(vals), kind="stable")
        except ValueError:
            pass
    return by_freq


@_guard
def colors(job_id: str, col: int, force_categorical: bool = False, max_categories: int | None = None) -> str:
    """Color values (or category codes) of column ``col`` for the prepared rows.

    Categorical results keep the ``max_categories`` most frequent values (default 20; at most
    65,000 so the codes fit in uint16); the rest become "Other".
    """
    job = _get(job_id)
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")
    top = _MAX_CATEGORIES if max_categories is None else max(1, min(int(max_categories), 65_000))
    dtype, arr, meta = _color_values(job.frame, int(col), job.kept_idx, bool(force_categorical), top)
    fname = f"color_{int(col)}_{uuid.uuid4().hex[:6]}.{dtype}"
    _write(job, fname, arr)
    return _json({"ok": True, "file": fname, "dtype": dtype, "meta": meta, "length": int(len(arr))})


@_guard
def sizes(job_id: str, col: int) -> str:
    """Float32 column values for size-by-column.

    Returns the numeric column values for the prepared rows as float32, suitable for
    square-root scaling on the webview side. NaN for missing values.
    """
    job = _get(job_id)
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")
    col = int(col)
    dtype_str, kind = job.frame.column_kind(col)
    if kind not in ("numeric", "bool"):
        raise ValueError(f"Column {col} is {kind}; size-by requires a numeric or boolean column.")
    vals = job.frame.column(col, job.kept_idx)
    fv = _to_float(vals, kind).astype(np.float32)
    finite = fv[np.isfinite(fv)]
    q01, q99 = (
        np.percentile(finite, [1, 99])
        if len(finite) >= 2
        else (float(finite[0]), float(finite[0]))
        if len(finite) == 1
        else (0.0, 0.0)
    )
    meta = {
        "kind": "numeric",
        "min": float(finite.min()) if len(finite) else 0.0,
        "q01": float(q01),
        "q99": float(q99),
        "max": float(finite.max()) if len(finite) else 0.0,
        "nullCount": int(len(fv) - len(finite)),
    }
    fname = f"sizes_{col}_{uuid.uuid4().hex[:6]}.f32"
    _write(job, fname, fv)
    return _json({"ok": True, "file": fname, "dtype": "f32", "meta": meta, "length": int(len(fv))})


@_guard
def hist_values(job_id: str, col: int) -> str:
    """Float32 column values for the histogram filter.

    Returns the raw numeric column values for the prepared rows, allowing the webview to
    check per-point membership in the brush range.
    """
    job = _get(job_id)
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")
    col = int(col)
    dtype_str, kind = job.frame.column_kind(col)
    if kind not in ("numeric", "bool", "datetime"):
        raise ValueError(f"Column {col} is {kind}; histogram filter requires a numeric or datetime column.")
    vals = job.frame.column(col, job.kept_idx)
    fv = _to_float(vals, kind).astype(np.float32)
    fname = f"histvals_{col}_{uuid.uuid4().hex[:6]}.f32"
    _write(job, fname, fv)
    return _json({"ok": True, "file": fname, "dtype": "f32", "length": int(len(fv))})


@_guard
def histogram(job_id: str, col: int, n_bins: int = 50) -> str:
    """Pre-compute histogram bins for a numeric or datetime column.

    Returns ``n_bins`` uniform bins spanning the 1st–99th percentile of the prepared rows.
    For datetime columns the edges are ms-since-epoch (float64, as float32).
    """
    job = _get(job_id)
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")
    col = int(col)
    n_bins = max(2, min(int(n_bins), 500))
    dtype_str, kind = job.frame.column_kind(col)
    if kind not in ("numeric", "bool", "datetime"):
        raise ValueError(f"Column {col} is {kind}; histogram requires a numeric or datetime column.")
    vals = job.frame.column(col, job.kept_idx)
    fv = _to_float(vals, kind)
    if kind == "datetime":
        # Convert ns → ms for JS Date compatibility.
        fv = fv / 1e6
    finite = fv[np.isfinite(fv)]
    if len(finite) < 2:
        edges = [0.0, 1.0]
        counts = [int(len(finite))]
    else:
        lo, hi = np.percentile(finite, [0.5, 99.5])
        if lo == hi:
            lo = float(finite.min())
            hi = float(finite.max())
        if lo == hi:
            hi = lo + 1.0
        edges_arr = np.linspace(lo, hi, n_bins + 1)
        counts_arr, _ = np.histogram(finite, bins=edges_arr)
        edges = edges_arr.tolist()
        counts = counts_arr.tolist()
    return _json(
        {
            "ok": True,
            "data": {
                "edges": edges,
                "counts": counts,
                "isDatetime": kind == "datetime",
            },
        }
    )


def _anchor_umap_impl(job: _Job, params: dict[str, Any]) -> dict[str, Any]:
    """Background implementation of anchor_umap; called from job.run()."""
    try:
        import polars as pl
        import polars_umap as pu  # type: ignore
    except ImportError as e:
        raise RuntimeError("polars-umap is not installed in this Python environment.") from e
    ndim = int(params.get("dims", 2))  # T2: 2D or 3D output
    n = len(job.anchors)  # type: ignore[arg-type]
    t0 = time.time()
    job.set("fitting", 0.1, f"Running polars-umap on {n:,} anchors")
    vectors = pl.Series("features", np.ascontiguousarray(job.anchors, dtype=np.float32))
    out = pl.DataFrame([vectors]).select(xy=pu.umap("features", **_polars_umap_args(params)))
    xy = np.ascontiguousarray(out["xy"].to_numpy(), dtype=np.float32).reshape(n, ndim)
    fname = f"anchor_xy_{uuid.uuid4().hex[:6]}.f32"
    job.set("writing", 0.9, "Writing anchor positions")
    _write(job, fname, xy)
    return {"file": fname, "dtype": "f32", "shape": [n, ndim], "length": n * ndim, "seconds": time.time() - t0}


@_guard
def anchor_umap(job_id: str, params_json: str = "{}") -> str:
    """Run polars-umap on the anchor rows only (kernel-side anchor UMAP mode).

    Starts a background job that writes anchor_xy_*.f32 to the job dir.
    Returns ``{ok, jobId}``; the host polls ``status()`` for progress and reads
    ``result.file`` when stage reaches ``done``.
    Requires polars-umap to be installed; the error surfaces as stage=error when missing.
    """
    job = _get(job_id)
    if job.anchors is None or job.anchor_pos is None:
        raise RuntimeError("Run prepare first.")
    params = json.loads(params_json)
    job.run("anchor-umap", lambda: _anchor_umap_impl(job, params))
    return _json({"ok": True, "jobId": job.id})


@_guard
def row(job_id: str, i: int, image_cols: list[int] | None = None) -> str:
    """One row for the hover tooltip; optionally also the raw values of the image columns."""
    job = _get(job_id)
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")
    orig = int(job.kept_idx[int(i)])
    out: dict[str, Any] = {"ok": True, "row": orig}
    if image_cols:
        cols = [int(c) for c in image_cols]
        skip = set(cols)
        values = job.frame.row(orig)
        out["values"] = [v for j, v in enumerate(values) if j not in skip][:200]
        out["image"] = [round(float(v), 4) for v in job.frame.block(cols, np.array([orig]))[0]]
        out["imageColumns"] = len(cols)
    else:
        out["values"] = job.frame.row(orig)[:200]
    return _json(out)


def _row_labels(frame: _Frame, orig: np.ndarray) -> list[str]:
    """How the Data Explorer labels these rows: the index label for a pandas frame with a
    non-default index, else the 0-based row number."""
    if frame.kind == "pandas":
        idx = frame.obj.index
        default = (
            getattr(idx, "start", None) == 0 and getattr(idx, "step", None) == 1 and type(idx).__name__ == "RangeIndex"
        )
        if not default:
            return [str(v) for v in idx[orig]]
    return [str(int(o)) for o in orig]


@_guard
def rows(
    job_id: str, indices: list[int], columns: list[int] | None = None, image_columns: list[int] | None = None
) -> str:
    """Fetch several rows at once for the hover cache/prefetch and image annotations.

    Returns a mapping from prepared-row index to list of (name, value) pairs, and ``labels``:
    prepared-row index to the row's label in the DataFrame (what the Data Explorer shows).
    If ``columns`` is given, only those column indices are returned.
    If ``image_columns`` is given, pixel values for those columns are also returned as ``images``.
    """
    job = _get(job_id)
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")
    frame = job.frame
    names = frame.column_names()
    col_indices = [int(c) for c in columns] if columns else list(range(len(names)))
    result: dict[str, list[tuple[str, str]]] = {}
    labels: dict[str, str] = {}
    # Batch: convert requested position indices to original row indices in one shot,
    # then fetch all rows with a single iloc (pandas) or via rows_batch (other frames).
    valid_indices = [i for i in indices if 0 <= int(i) < len(job.kept_idx)]
    orig_arr = np.array([int(job.kept_idx[int(i)]) for i in valid_indices], dtype=np.intp)
    if len(orig_arr) > 0:
        batch = frame.rows_batch(orig_arr)
        for k, i in enumerate(valid_indices):
            all_vals = batch[k]
            # Build a column-index → (name, value) lookup then emit in the caller's requested order.
            idx_to_pair = {j: pair for j, pair in enumerate(all_vals)}
            result[str(i)] = [idx_to_pair[c] for c in col_indices if c in idx_to_pair][:200]
        for i, lab in zip(valid_indices, _row_labels(frame, orig_arr), strict=True):
            labels[str(i)] = lab
    if image_columns:
        img_cols = [int(c) for c in image_columns]
        images: dict[str, list[float]] = {}
        img_orig = np.array([int(job.kept_idx[int(i)]) for i in valid_indices])
        block = frame.block(img_cols, img_orig)
        for idx, i in enumerate(valid_indices):
            images[str(i)] = [round(float(v), 4) for v in block[idx]]
        return _json({"ok": True, "values": result, "labels": labels, "images": images})
    return _json({"ok": True, "values": result, "labels": labels})


@_guard
def texts(job_id: str, column: int, max_chars: int = 120) -> str:
    """Write UTF-8 text values of a column to a file for preloading.

    Writes two files to the job directory:
    - ``texts_<col>_<uuid>.utf8``: concatenated UTF-8 strings (each truncated to max_chars chars)
    - ``texts_<col>_<uuid>.u32``: u32 start offsets (len = nKept + 1 for end of last string)

    Returns the file names, length (number of prepared rows) and the total byte count.
    Budget: if the total UTF-8 bytes exceed 64 MB, raises an error (the caller falls back
    to per-row fetching).
    """
    BUDGET_BYTES = 64 * 1024 * 1024
    job = _get(job_id)
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")
    mc = max(1, int(max_chars))
    frame = job.frame
    col_vals = frame.column(int(column), job.kept_idx)
    # Encode each value as truncated UTF-8.
    parts: list[bytes] = []
    for v in col_vals:
        if _is_null(v):
            s = ""
        else:
            s = _fmt(v, mc)
        parts.append(s.encode("utf-8"))
    total_bytes = sum(len(p) for p in parts)
    if total_bytes > BUDGET_BYTES:
        return _json(
            {
                "ok": False,
                "error": f"texts column {column} exceeds 64 MB budget ({total_bytes} bytes); will fetch per row",
            }
        )
    uid = uuid.uuid4().hex[:6]
    utf8_name = f"texts_{int(column)}_{uid}.utf8"
    offsets_name = f"texts_{int(column)}_{uid}.u32"
    # Build offset array (u32, n+1 entries).
    n = len(parts)
    offsets = np.zeros(n + 1, dtype="<u4")
    pos = 0
    for i, p in enumerate(parts):
        offsets[i] = pos
        pos += len(p)
    offsets[n] = pos
    # Write raw bytes for the UTF-8 blob; use the same atomic rename pattern as _write.
    utf8_path = job.path(utf8_name)
    tmp_utf8 = utf8_path + ".tmp"
    with open(tmp_utf8, "wb") as f:
        for p in parts:
            f.write(p)
    os.replace(tmp_utf8, utf8_path)
    _write(job, offsets_name, offsets)
    return _json(
        {"ok": True, "utf8File": utf8_name, "offsetsFile": offsets_name, "count": n, "bytes": int(total_bytes)}
    )


@_guard
def search(job_id: str, column: int, query: str, limit: int = 100_000, opts_json: str = "{}") -> str:
    """Search a text column of the prepared rows for a substring or regex.

    Returns kept-row indices (u32) of matching rows.  The result is a binary
    file of little-endian uint32 values written into the job directory.

    Vectorized per frame type:
      pandas  → Series.str.contains(case=False, na=False)
      polars  → Series.str.contains(re.IGNORECASE pattern)
      narwhals/other → numpy generic fallback

    Parameters
    ----------
    job_id  : str
    column  : int   – column index in the prepared frame
    query   : str   – search string (substring or regex)
    limit   : int   – cap on the number of returned indices (default 100 000)
    opts_json : str – ``{"regex": false}``
    """
    if not query:
        return _json({"ok": True, "file": None, "count": 0})
    opts = json.loads(opts_json)
    regex = bool(opts.get("regex", False))
    limit = int(limit)
    job = _get(job_id)
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")
    frame = job.frame
    col = int(column)

    # NumPy arrays are all-numeric: no text columns to search.
    if frame.kind == "numpy":
        return _json({"ok": True, "file": None, "count": 0})

    # Try native vectorized search per frame kind.
    if frame.kind == "pandas":
        import pandas as pd

        col_name = frame.column_names()[col]
        series = frame.obj[col_name].iloc[job.kept_idx]
        mask = series.str.contains(query, case=False, regex=regex, na=False).to_numpy(dtype=bool, na_value=False)
    elif frame.kind == "polars":
        import re as _re

        import polars as pl

        col_name = frame.column_names()[col]
        series = frame.obj[col_name].gather(job.kept_idx)
        # Polars str.contains is always regex; build a case-insensitive pattern.
        pat = query if regex else _re.escape(query)
        pat_ci = f"(?i){pat}"
        try:
            mask = series.str.contains(pat_ci).to_numpy(dtype=bool)
        except Exception:  # noqa: BLE001
            # Fallback: numpy generic
            vals = series.to_numpy(allow_copy=True)
            mask = _search_numpy(vals, query, regex)
    else:
        # narwhals / generic: fetch column values and search with numpy
        vals = frame.column(col, job.kept_idx)
        mask = _search_numpy(vals, query, regex)

    # Collect matched kept-row indices (position in the prepared rows array).
    matched = np.where(mask)[0].astype(np.uint32)
    if len(matched) > limit:
        matched = matched[:limit]
    if len(matched) == 0:
        return _json({"ok": True, "file": None, "count": 0})
    uid = uuid.uuid4().hex[:6]
    fname = f"search_{col}_{uid}.u32"
    _write(job, fname, matched)
    return _json({"ok": True, "file": fname, "count": int(len(matched))})


def _search_numpy(vals: np.ndarray, query: str, regex: bool) -> np.ndarray:
    """Case-insensitive substring/regex search on a numpy object array."""
    import re as _re

    if regex:
        try:
            pat = _re.compile(query, _re.IGNORECASE)
        except _re.error:
            pat = _re.compile(_re.escape(query), _re.IGNORECASE)
        mask = np.array([bool(pat.search(str(v))) if not _is_null(v) else False for v in vals], dtype=bool)
    else:
        q_lower = query.lower()
        mask = np.array([q_lower in str(v).lower() if not _is_null(v) else False for v in vals], dtype=bool)
    return mask


@_guard
def add_coordinates(
    job_id: str, xy_path: str, x_name: str = "umap_x", y_name: str = "umap_y", z_name: str = "umap_z"
) -> str:
    """Write coordinates back into the user's DataFrame (NaN for rows not shown).

    T6: When the UMAP result has 3 columns, also writes a umap_z column.
    """
    job = _get(job_id)
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")
    _require_unchanged(job)
    if xy_path:
        raw = np.fromfile(xy_path, dtype="<f4")
        ndim = int(raw.size // max(len(job.kept_idx), 1))
        if ndim not in (2, 3):
            ndim = 2
        xy = raw.reshape(-1, ndim)
    elif job.xy is not None:
        xy = job.xy
        ndim = int(xy.shape[1]) if xy.ndim == 2 else 2
    else:
        raise RuntimeError("No projected coordinates available; pass a coordinate file.")
    if len(xy) != len(job.kept_idx):
        raise ValueError("Coordinate count does not match the prepared rows.")
    n = job.frame.n_rows
    full = np.full((n, ndim), np.nan, dtype=np.float32)
    full[job.kept_idx] = xy
    ns = _user_ns()
    col_names = [x_name, y_name] + ([z_name] if ndim == 3 else [])
    if job.frame.kind == "numpy":
        # NumPy arrays cannot have named columns; return a new array with coords appended.
        new_arr = np.hstack([job.frame.obj, full])
        target = (job.name + "_with_coords") if job.name.isidentifier() else "atlas_with_coords"
        ns[target] = new_arr
        return _json(
            {
                "ok": True,
                "variable": target,
                "columns": col_names,
                "note": (
                    "NumPy arrays cannot hold named columns. "
                    f"The coordinates were appended as the last {ndim} columns of a new array '{target}'."
                ),
            }
        )
    if job.frame.kind == "pandas":
        job.frame.obj[x_name] = full[:, 0]
        job.frame.obj[y_name] = full[:, 1]
        if ndim == 3:
            job.frame.obj[z_name] = full[:, 2]
        target = job.name
        # Our own change (new columns), not the user's: keep the job current.
        job.shape_at_start = (job.frame.n_rows, job.frame.n_cols)
    elif job.frame.kind == "polars":
        import polars as pl

        series = [pl.Series(x_name, full[:, 0]), pl.Series(y_name, full[:, 1])]
        if ndim == 3:
            series.append(pl.Series(z_name, full[:, 2]))
        new = job.frame.obj.with_columns(*series)
        target = job.name if job.name.isidentifier() else "atlas_result"
        ns[target] = new
        job.frame = _Frame(new)
        job.shape_at_start = (job.frame.n_rows, job.frame.n_cols)
    else:
        # narwhals generic path
        assert isinstance(job.frame, _NarwhalsFrame)
        job.frame.add_column_writeback(x_name, full[:, 0])
        job.frame.add_column_writeback(y_name, full[:, 1])
        if ndim == 3:
            job.frame.add_column_writeback(z_name, full[:, 2])
        target = job.name if job.name.isidentifier() else "atlas_result"
        ns[target] = job.frame._native
        job.shape_at_start = (job.frame.n_rows, job.frame.n_cols)
    return _json({"ok": True, "variable": target, "columns": col_names})


# --------------------------------------------------------------------------------------
