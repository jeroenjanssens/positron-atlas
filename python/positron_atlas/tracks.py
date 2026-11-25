"""Time slider and track visualisation (C2: items 10 and 11).

``time_values`` normalises a column for the animate time slider;
``tracks`` builds trajectory paths sorted by ID then time.
"""

from __future__ import annotations

# ---------------------------------------------------------------------------
# C2 — Time slider + tracks (items 10 and 11)
# ---------------------------------------------------------------------------


@_guard
def time_values(job_id: str, col: int) -> str:
    """Return normalised float32 column values for the animate time-slider (C2, item 10).

    Reads the column at index col from the kept rows, normalises to [0,1], and writes
    a little-endian float32 binary file to the job directory.
    Returns {"ok": True, "file": path, "min": float, "max": float, "length": int}.
    """
    job = _get(job_id)
    col = int(col)
    rows = job.kept_idx if job.kept_idx is not None else np.arange(job.frame.n_rows)
    vals = job.frame.column(col, rows)
    _, kind = job.frame.column_kind(col)
    fv = _to_float(vals, kind)
    lo = float(np.nanmin(fv)) if fv.size else 0.0
    hi = float(np.nanmax(fv)) if fv.size else 1.0
    if hi == lo:
        hi = lo + 1.0
    normed = ((fv - lo) / (hi - lo)).astype(np.float32)
    normed = np.clip(normed, 0.0, 1.0)
    fname = f"time_values_{uuid.uuid4().hex[:8]}.f32"
    _write(job, fname, normed)
    return _json({"ok": True, "file": fname, "min": lo, "max": hi, "length": int(len(normed))})


@_guard
def tracks(job_id: str, id_col: int, time_col: int, nd: int = 2, xy_path: str = "") -> str:
    """Build track paths sorted by ID then time (C2, item 11).

    Groups kept rows by id_col, sorts within each group by time_col, and writes 5 binary
    files: xy coords, starts (u32), lengths (u32), time values (f32), id index (u32).
    Returns {"ok": True, "xy_file": ..., "starts_file": ..., "lengths_file": ...,
             "time_file": ..., "id_file": ..., "id_colors": [...], "n_tracks": int, "n_points": int}.

    xy_path: optional path to a float32 file with anchorXY from the browser (used when
             job.xy is not set, e.g. browser-side UMAP with needsProjection=False).
    """
    # Matplotlib-free tab20 palette (same 20 colours as matplotlib's tab20).
    _TAB20 = [
        (31, 119, 180),
        (174, 199, 232),
        (255, 127, 14),
        (255, 187, 120),
        (44, 160, 44),
        (152, 223, 138),
        (214, 39, 40),
        (255, 152, 150),
        (148, 103, 189),
        (197, 176, 213),
        (140, 86, 75),
        (196, 156, 148),
        (227, 119, 194),
        (247, 182, 210),
        (127, 127, 127),
        (199, 199, 199),
        (188, 189, 34),
        (219, 219, 141),
        (23, 190, 207),
        (158, 218, 229),
    ]

    job = _get(job_id)
    id_col, time_col, nd = int(id_col), int(time_col), int(nd)
    rows = job.kept_idx if job.kept_idx is not None else np.arange(job.frame.n_rows)
    n = len(rows)

    ids_raw = job.frame.column(id_col, rows)
    times_raw = job.frame.column(time_col, rows)
    _, time_kind = job.frame.column_kind(time_col)
    times_f64 = _to_float(np.asarray(times_raw), time_kind)

    # Lexsort: primary key = ids, secondary = times (stable sort within each id).
    ids_arr = np.asarray(ids_raw, dtype=object)
    unique_ids, inv = np.unique(ids_arr, return_inverse=True)
    order = np.lexsort((times_f64, inv.astype(np.int64)))

    ids_s = inv[order].astype(np.uint32)
    times_s = times_f64[order]
    # Normalised to 0-1 over all rows (the webview colours by time with it); NaN -> 0.
    finite = np.isfinite(times_s)
    if finite.any():
        t_lo, t_hi = float(times_s[finite].min()), float(times_s[finite].max())
        times_s = (times_s - t_lo) / (t_hi - t_lo) if t_hi > t_lo else np.zeros_like(times_s)
    times_s = np.where(np.isfinite(times_s), times_s, 0.0).astype(np.float32)
    unique_ids_int, starts_arr, lengths_arr = np.unique(ids_s, return_index=True, return_counts=True)
    n_tracks = int(len(unique_ids_int))
    n_points = int(n)

    # XY layout: prefer job.xy (kernel UMAP / coords mode).
    # Fall back to the caller-supplied xy_path (browser-side UMAP, needsProjection=False).
    if job.xy is not None:
        job_xy: np.ndarray = job.xy
    elif xy_path:
        raw = np.fromfile(xy_path, dtype="<f4")
        # Infer actual nd from the file size and number of rows; don't trust the
        # requested nd (e.g. setDims(3) may be called before the 3D UMAP completes).
        n_rows_total = len(rows)
        actual_nd = int(raw.size // n_rows_total) if n_rows_total > 0 and raw.size % n_rows_total == 0 else int(nd)
        job_xy = raw.reshape(n_rows_total, actual_nd)
    else:
        return _json({"ok": False, "error": "Layout not ready — run UMAP first"})
    xy_s = job_xy[order, :nd].astype(np.float32)
    xy_flat = xy_s.ravel()

    # Per-track colours cycling through tab20.
    id_colors: list[int] = []
    for i in range(n_tracks):
        r, g, b = _TAB20[i % len(_TAB20)]
        id_colors.extend([r, g, b, 255])

    suffix = uuid.uuid4().hex[:8]
    xy_file = f"tracks_xy_{suffix}.f32"
    starts_file = f"tracks_starts_{suffix}.u32"
    lengths_file = f"tracks_lengths_{suffix}.u32"
    time_file = f"tracks_time_{suffix}.f32"
    id_file = f"tracks_ids_{suffix}.u32"
    _write(job, xy_file, xy_flat)
    _write(job, starts_file, starts_arr.astype(np.uint32))
    _write(job, lengths_file, lengths_arr.astype(np.uint32))
    _write(job, time_file, times_s)
    _write(job, id_file, ids_s)

    return _json(
        {
            "ok": True,
            "xy_file": xy_file,
            "starts_file": starts_file,
            "lengths_file": lengths_file,
            "time_file": time_file,
            "id_file": id_file,
            "id_colors": id_colors,
            "n_tracks": n_tracks,
            "n_points": n_points,
        }
    )
