"""Overlay projection: place a second DataFrame on the existing map.

Also contains _write_xy_chunks, exact-UMAP helpers (exact_umap,
estimate_projection, anchor_umap), and all overlay query functions
(describe_overlay, search_overlay, hist_values_overlay,
overlay_selection_frame).
"""

from __future__ import annotations

# --------------------------------------------------------------------------------------
# B3: overlay projection — another DataFrame on the map
# --------------------------------------------------------------------------------------


class _OverlayState:
    """Feature-transformed rows of an overlay DataFrame, ready for placement."""

    def __init__(self, name: str, features: np.ndarray, kept_idx: np.ndarray, n_original: int):
        self.name = name
        self.features = features  # float32, shape (n_kept, dims)
        self.kept_idx = kept_idx  # original row positions that survived NaN-drop
        self.n_original = n_original  # row count before NaN-drop
        self.xy: np.ndarray | None = None  # set after project_overlay


def _overlay_apply_transforms(
    job: _Job,
    ov_frame: "_Frame",
    name_to_col: dict[str, int],
) -> tuple[np.ndarray, np.ndarray, int]:
    """Read and transform the overlay frame using the base job's stored parameters.

    Returns (features float32, kept_idx int64, n_original).
    Raises ValueError with a human-readable message when columns are missing.
    """
    if job.feature_names is None:
        raise RuntimeError("Run prepare on the base DataFrame before adding an overlay.")

    # --- match columns by name -------------------------------------------------------
    missing = [fn for fn in job.feature_names if fn not in name_to_col]
    if missing:
        n_shown = min(5, len(missing))
        shown = ", ".join(repr(m) for m in missing[:n_shown])
        suffix = f" (and {len(missing) - n_shown} more)" if len(missing) > n_shown else ""
        raise ValueError(
            f"Overlay DataFrame '{ov_frame}' is missing feature column(s) used by the base map: "
            f"{shown}{suffix}. The overlay must have all {len(job.feature_names)} feature columns."
        )
    ov_cols = [name_to_col[fn] for fn in job.feature_names]
    d = len(ov_cols)
    n = ov_frame.n_rows

    # --- read (chunked, drop NaN rows) ------------------------------------------------
    chunk = max(1, _CHUNK_VALUES // d)
    raw = np.empty((n, d), dtype=np.float32)
    keep = np.ones(n, dtype=bool)
    all_rows = np.arange(n, dtype=np.int64)
    w = 0
    for start in range(0, n, chunk):
        stop = min(n, start + chunk)
        blk = ov_frame.block(ov_cols, all_rows[start:stop])
        bad = ~np.isfinite(blk)
        if bad.any():
            ok = ~bad.any(axis=1)
            keep[start:stop] = ok
            blk = blk[ok]
        raw[w : w + len(blk)] = blk
        w += len(blk)
    kept_idx = all_rows[keep]
    k_rows = w
    if k_rows == 0:
        raise ValueError(f"All {n} rows of the overlay DataFrame contain missing values in the feature columns.")
    x = raw[:k_rows]

    # --- apply standardization -------------------------------------------------------
    if job.scale_mean is not None and job.scale_inv is not None:
        x = x - job.scale_mean
        x *= job.scale_inv

    # --- apply PCA -------------------------------------------------------------------
    if job.pca_comps is not None and job.pca_mean is not None:
        ct = np.ascontiguousarray(job.pca_comps.T)
        feats = (x - job.pca_mean) @ ct
        x = feats.astype(np.float32)
    else:
        x = np.ascontiguousarray(x, dtype=np.float32)

    return x, kept_idx, n


@_guard
def prepare_overlay(job_id: str, overlay_name: str, layer_id: str) -> str:
    """Apply the base job's stored transforms to an overlay DataFrame.

    ``overlay_name`` is the Python variable name in the kernel namespace.
    ``layer_id`` is the unique string the host assigned to this overlay layer.
    The result is stored in ``job.overlays[layer_id]`` and status is polled via wait_for_job.
    Heavy work runs in the job thread (cancels previous project/overlay tasks).
    """
    job = _get(job_id)
    if job.feature_names is None:
        return _json({"ok": False, "error": "Run prepare on the base DataFrame before adding an overlay."})
    try:
        ov_obj = _resolve(overlay_name)
        ov_frame = _make_frame(ov_obj)
    except Exception as e:  # noqa: BLE001
        return _json({"ok": False, "error": f"Cannot load overlay variable '{overlay_name}': {type(e).__name__}: {e}"})

    name_to_col = {n: i for i, n in enumerate(ov_frame.column_names())}

    # Validate columns eagerly (before the thread) so the error surfaces immediately.
    missing = [fn for fn in job.feature_names if fn not in name_to_col]
    if missing:
        n_shown = min(5, len(missing))
        shown = ", ".join(repr(m) for m in missing[:n_shown])
        suffix = f" (and {len(missing) - n_shown} more)" if len(missing) > n_shown else ""
        return _json(
            {
                "ok": False,
                "error": (
                    f"Overlay DataFrame '{overlay_name}' is missing feature column(s) used by the base map: "
                    f"{shown}{suffix}. The overlay must have all {len(job.feature_names)} feature columns."
                ),
            }
        )

    def _run() -> dict[str, Any]:
        job.set("overlay-prepare", 0.1, f"Loading overlay '{overlay_name}'")
        features, kept_idx, n_original = _overlay_apply_transforms(job, ov_frame, name_to_col)
        job.set("overlay-prepare", 0.9, f"Stored {len(features):,} overlay rows")
        job.overlays[layer_id] = _OverlayState(overlay_name, features, kept_idx, n_original)
        return {
            "layerId": layer_id,
            "nRows": n_original,
            "nKept": int(len(features)),
            "dims": int(features.shape[1]),
        }

    job.run(f"overlay-prepare-{layer_id}", _run)
    return _json({"ok": True, "jobId": job.id})


def _write_overlay_xy_chunks(job: _Job, layer_id: str, xy: np.ndarray, chunk_rows: int = 1_000_000) -> int:
    """Write overlay xy chunks and add them to job.outputs with the layerId tag."""
    ndim = int(xy.shape[1]) if xy.ndim == 2 else 2
    n_files = 0
    safe_id = layer_id.replace("/", "_").replace("\\", "_")
    for start in range(0, len(xy), chunk_rows):
        stop = min(len(xy), start + chunk_rows)
        fname = f"overlay_{safe_id}_xy_{n_files:04d}.f32"
        _write(job, fname, xy[start:stop])
        job.add_output(
            kind="overlayXy", file=fname, dtype="f32", shape=[stop - start, ndim], offset=start, layerId=layer_id
        )
        n_files += 1
    return n_files


def _project_overlay_impl(job: _Job, layer_id: str, anchor_xy: np.ndarray, opts: dict[str, Any]) -> dict[str, Any]:
    """Place overlay rows via the base anchor index."""
    ov = job.overlays.get(layer_id)
    if ov is None:
        raise RuntimeError(f"No overlay prepared for layer '{layer_id}'. Call prepare_overlay first.")
    if job.anchors is None or job.anchor_pos is None:
        raise RuntimeError("Base job anchors not available. Run prepare and project on the base DataFrame first.")

    x = ov.features
    n = len(x)
    k = int(opts.get("k", 10))
    metric = str(opts.get("metric", "euclidean"))
    cosine = metric == "cosine"
    seed = int(opts.get("seed", 0))
    core = _native_core() if opts.get("native", True) else None

    # Detect output dimensions from anchor_xy.
    n_anchors = len(job.anchor_pos)
    ndim = int(anchor_xy.size // max(n_anchors, 1)) if n_anchors > 0 else 2
    if ndim not in (2, 3):
        ndim = 2
    anchor_xy_2d = np.ascontiguousarray(anchor_xy, dtype=np.float32).reshape(-1, ndim)
    anchors = job.anchors

    job.set("overlay-project", 0.0, f"Placing {n:,} overlay rows")
    t0 = time.time()

    if core is not None:
        if not (x.dtype == np.float32 and x.flags.c_contiguous):
            x = np.ascontiguousarray(x, dtype=np.float32)
        index = core.Index(anchors, seed=seed, cosine=cosine)
        xy_all = np.empty((n, ndim), dtype=np.float32)
        all_pos = np.arange(n, dtype=np.int64)
        core_ok = index.place(x, all_pos, anchor_xy_2d, xy_all, k)
        if not core_ok:
            raise _Cancelled()
    else:
        if cosine:
            anc_norm = anchors / np.maximum(np.linalg.norm(anchors, axis=1, keepdims=True), 1e-12)
        else:
            anc_norm = anchors
        index = AnchorIndex(anc_norm, seed=seed)
        q = np.ascontiguousarray(x, dtype=np.float32)
        if cosine:
            q = q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-12)
        BLOCK = 65_536
        xy_all = np.empty((n, ndim), dtype=np.float32)
        for s in range(0, n, BLOCK):
            e = min(n, s + BLOCK)
            ii, dd = index.query(q[s:e], k)
            xy_all[s:e] = place_from_neighbors(ii, dd, anchor_xy_2d)
            job.set("overlay-project", e / n, f"Placed {e:,}/{n:,} overlay rows")

    job.set("overlay-project", 0.95, "Writing overlay coordinates")
    ov.xy = xy_all
    n_files = _write_overlay_xy_chunks(job, layer_id, xy_all)
    return {
        "layerId": layer_id,
        "nRows": n,
        "files": n_files,
        "seconds": time.time() - t0,
    }


@_guard
def project_overlay(job_id: str, layer_id: str, anchor_xy_path: str, opts_json: str = "{}") -> str:
    """Place the prepared overlay rows via the base anchor index.

    ``anchor_xy_path`` is the path to the base anchor XY file (the same file passed to project).
    Heavy work runs in the job thread.
    """
    job = _get(job_id)
    if layer_id not in job.overlays:
        return _json({"ok": False, "error": f"No overlay prepared for layer '{layer_id}'. Call prepare_overlay first."})
    opts = json.loads(opts_json)
    anchor_xy = np.fromfile(anchor_xy_path, dtype="<f4")
    job.run(f"overlay-project-{layer_id}", lambda: _project_overlay_impl(job, layer_id, anchor_xy, opts))
    return _json({"ok": True, "jobId": job.id})


@_guard
def remove_overlay(job_id: str, layer_id: str) -> str:
    """Remove an overlay layer from the job, freeing its cached features and XY data."""
    job = _get(job_id)
    removed = layer_id in job.overlays
    if removed:
        del job.overlays[layer_id]
    return _json({"ok": True, "removed": removed})


@_guard
def overlay_rows(job_id: str, layer_id: str, indices: list[int], columns: list[int] | None = None) -> str:
    """Fetch row values from an overlay DataFrame for the given overlay-position indices.

    ``indices`` are positions in the overlay's projected XY array.
    Maps them through ``kept_idx`` to original row positions, then fetches column
    values from the overlay variable (re-resolved on each call, same as the base ``rows``).

    Returns a mapping from overlay-position index (string key) to list of (name, value) pairs,
    in the same format as ``rows``.
    """
    job = _get(job_id)
    overlay = job.overlays.get(layer_id)
    if overlay is None:
        return _json({"ok": False, "error": f"Overlay layer '{layer_id}' not found."})
    try:
        ov_obj = _resolve(overlay.name)
        ov_frame = _make_frame(ov_obj)
    except Exception as e:  # noqa: BLE001
        return _json({"ok": False, "error": f"Cannot load overlay variable '{overlay.name}': {type(e).__name__}: {e}"})

    names = ov_frame.column_names()
    col_indices = [int(c) for c in columns] if columns else list(range(len(names)))
    col_set = set(col_indices)
    result: dict[str, list[tuple[str, str]]] = {}
    for i in indices:
        idx = int(i)
        if 0 <= idx < len(overlay.kept_idx):
            orig = int(overlay.kept_idx[idx])
            all_vals = ov_frame.row(orig)
            result[str(idx)] = [(k, v) for j, (k, v) in enumerate(all_vals) if j in col_set][:200]
    return _json({"ok": True, "values": result})


def _write_xy_chunks(job: _Job, xy: np.ndarray, chunk_rows: int = 1_000_000) -> int:
    ndim = int(xy.shape[1]) if xy.ndim == 2 else 2  # T2: carry actual dims to shape metadata
    n_files = 0
    for start in range(0, len(xy), chunk_rows):
        stop = min(len(xy), start + chunk_rows)
        fname = f"xy_{n_files:04d}.f32"
        _write(job, fname, xy[start:stop])
        job.add_output(kind="xy", file=fname, dtype="f32", shape=[stop - start, ndim], offset=start)
        n_files += 1
    return n_files


def _exact_impl(job: _Job, params: dict[str, Any]) -> dict[str, Any]:
    """Full UMAP on all prepared rows with umap-learn or polars-umap (optional dependencies)."""
    if job.features is None:
        raise RuntimeError("Run prepare first.")
    if params.get("engine") == "polars-umap":
        return _exact_polars_umap(job, params)
    try:
        import umap  # type: ignore
    except ImportError as e:
        raise RuntimeError("umap-learn is not installed in this Python environment.") from e
    job.set("umap-learn", 0.05, f"Running umap-learn on {len(job.features):,} rows (no progress available)")
    t0 = time.time()
    reducer = umap.UMAP(
        n_components=int(params.get("dims", 2)),  # T2: 2D or 3D output
        n_neighbors=int(params.get("nNeighbors", 15)),
        min_dist=float(params.get("minDist", 0.1)),
        spread=float(params.get("spread", 1.0)),
        metric=str(params.get("metric", "euclidean")),
        n_epochs=int(params.get("nEpochs", 200)),
        repulsion_strength=float(params.get("repulsionStrength", 1.0)),
        negative_sample_rate=int(params.get("negativeSampleRate", 5)),
        learning_rate=float(params.get("learningRate", 1.0)),
        random_state=int(params["seed"]) if params.get("seed") is not None else None,
    )
    xy = np.ascontiguousarray(reducer.fit_transform(np.asarray(job.features)), dtype=np.float32)
    job.set("writing", 0.95, "Writing coordinates")
    job.xy = xy
    files = _write_xy_chunks(job, xy)
    return {"nRows": int(len(xy)), "files": files, "seconds": time.time() - t0, "engine": "umap-learn"}


def _polars_umap_args(params: dict[str, Any]) -> dict[str, Any]:
    """Atlas's UMAP parameters as polars_umap.umap keyword arguments (umap-learn's names)."""
    return {
        "n_components": int(params.get("dims", 2)),  # T2: 2D or 3D output
        "n_neighbors": int(params.get("nNeighbors", 15)),
        "min_dist": float(params.get("minDist", 0.1)),
        "spread": float(params.get("spread", 1.0)),
        "metric": str(params.get("metric", "euclidean")),
        "n_epochs": int(params.get("nEpochs", 200)),
        "learning_rate": float(params.get("learningRate", 1.0)),
        "negative_sample_rate": int(params.get("negativeSampleRate", 5)),
        "repulsion_strength": float(params.get("repulsionStrength", 1.0)),
        "random_state": int(params["seed"]) if params.get("seed") is not None else None,
    }


def _exact_polars_umap(job: _Job, params: dict[str, Any]) -> dict[str, Any]:
    """Full UMAP on all prepared rows with polars-umap (Rust, embedding-atlas's implementation)."""
    try:
        import polars as pl
        import polars_umap as pu  # type: ignore
    except ImportError as e:
        raise RuntimeError("polars-umap is not installed in this Python environment.") from e
    n = len(job.features)
    job.set("polars-umap", 0.05, f"Running polars-umap on {n:,} rows (no progress available)")
    t0 = time.time()
    # One Array(Float32, d) column holding the prepared (possibly PCA'd) features.
    vectors = pl.Series("features", np.ascontiguousarray(job.features, dtype=np.float32))
    ndim = int(params.get("dims", 2))  # T2: 2D or 3D
    out = pl.DataFrame([vectors]).select(xy=pu.umap("features", **_polars_umap_args(params)))
    xy = np.ascontiguousarray(out["xy"].to_numpy(), dtype=np.float32).reshape(n, ndim)
    job.set("writing", 0.95, "Writing coordinates")
    job.xy = xy
    files = _write_xy_chunks(job, xy)
    return {"nRows": int(n), "files": files, "seconds": time.time() - t0, "engine": "polars-umap"}


@_guard
def exact_umap(job_id: str, params_json: str = "{}") -> str:
    job = _get(job_id)
    params = json.loads(params_json)
    job.run("exact", lambda: _exact_impl(job, params))
    return _json({"ok": True, "jobId": job.id})


@_guard
def estimate_projection(job_id: str, native: bool = True) -> str:
    """Rough cost estimate (flops) for projecting; the extension turns it into seconds.

    When neighbours are cached (from the prepare stage), cost is just the weighted-mean
    computation: approximately 4·k flops per row instead of the full index search.
    New formula when cached: flops = (n − a) × 4 × k (k=10 by default).
    """
    job = _get(job_id)
    if job.features is None or job.anchor_pos is None:
        raise RuntimeError("Run prepare first.")
    n, d = job.features.shape
    a = len(job.anchor_pos)
    backend = "rust" if native and _native_core() is not None else "numpy"
    # Check if neighbours are cached with any key (the key is validated in project).
    if job.nbr_caches:
        k = next(iter(job.nbr_caches.keys()))[1]  # cached k
        # Cost: just the weighted mean, ~4k ops per non-anchor row
        flops = float((n - a) * 4 * k)
        return _json({"ok": True, "flops": flops, "rows": int(n - a), "backend": backend, "cached": True})
    # If the neighbours background thread is still running, estimate as if it will finish
    # (it will be ready by the time the user clicks "Place all rows").
    if not job.nbr_done.is_set():
        k = 10  # default k (the thread uses opts.k from prepare, typically 10)
        flops = float((n - a) * 4 * k)
        return _json({"ok": True, "flops": flops, "rows": int(n - a), "backend": backend, "cached": True})
    cells = 1 if a <= 4096 else min(1024, max(16, round(math.sqrt(a))))
    per_query = (cells + 4 * a / cells) * d if a > 4096 else a * d
    return _json(
        {"ok": True, "flops": float(2 * (n - a) * per_query), "rows": int(n - a), "backend": backend, "cached": False}
    )


@_guard
def overlay_selection_frame(job_id: str, layer_id: str, mask_path: str) -> str:
    """Create a new variable from the selected rows of an overlay layer.

    mask_path: packed-bits file over overlay position indices (nKept rows).
    Returns {ok, variable, rows} like selection_frame.
    """
    job = _get(job_id)
    overlay = job.overlays.get(layer_id)
    if overlay is None:
        return _json({"ok": False, "error": f"Overlay layer '{layer_id}' not found."})
    n = len(overlay.kept_idx)
    packed = np.fromfile(mask_path, dtype=np.uint8)
    if len(packed) != (n + 7) // 8:
        return _json({"ok": False, "error": f"Mask has {len(packed) * 8} bits for {n} overlay rows."})
    mask = np.unpackbits(packed, bitorder="little")[:n].astype(bool)
    orig_indices = np.sort(overlay.kept_idx[mask])
    if len(orig_indices) == 0:
        return _json({"ok": False, "error": "Nothing is selected in this overlay."})
    try:
        ov_obj = _resolve(overlay.name)
        ov_frame = _make_frame(ov_obj)
    except Exception as e:  # noqa: BLE001
        return _json({"ok": False, "error": f"Cannot load overlay variable '{overlay.name}': {e}"})
    ns = _user_ns()
    base = overlay.name if overlay.name.isidentifier() else "atlas_selection"
    name = _unique_name(f"{base}_selection", ns)
    if ov_frame.kind == "pandas":
        ns[name] = ov_obj.iloc[orig_indices].copy()
    elif ov_frame.kind == "polars":
        ns[name] = ov_obj[orig_indices]
    else:
        try:
            native = ov_frame.obj.to_native()
            ns[name] = native[orig_indices.tolist()]
        except Exception:  # noqa: BLE001
            ns[name] = ov_frame.obj[orig_indices.tolist()].to_native()
    return _json({"ok": True, "variable": name, "rows": int(len(orig_indices))})


def describe_overlay(job_id: str, layer_id: str) -> str:
    """Return column descriptions for an overlay layer's source variable.

    Used by the webview to populate search/filter column pickers for overlay layers.
    Returns {ok, columns} where columns matches the ColumnInfo protocol shape.
    """
    job = _get(job_id)
    overlay = job.overlays.get(layer_id)
    if overlay is None:
        return _json({"ok": False, "error": f"Overlay layer '{layer_id}' not found."})
    try:
        ov_obj = _resolve(overlay.name)
        frame = _make_frame(ov_obj)
    except Exception as e:  # noqa: BLE001
        return _json({"ok": False, "error": str(e)})
    cols = []
    for j, cname in enumerate(frame.column_names()):
        dtype, kind = frame.column_kind(j)
        cols.append({"index": j, "name": cname, "dtype": dtype, "kind": kind, "null_frac": None, "n_unique_est": None})
    return _json({"ok": True, "columns": cols})


def search_overlay(job_id: str, layer_id: str, column: int, query: str, limit: int = 100_000) -> str:
    """Search a text column of an overlay layer for a substring.

    Returns overlay position indices (u32) of matching rows, written to a temp file.
    """
    if not query:
        return _json({"ok": True, "file": None, "count": 0})
    job = _get(job_id)
    overlay = job.overlays.get(layer_id)
    if overlay is None:
        return _json({"ok": False, "error": f"Overlay layer '{layer_id}' not found."})
    try:
        ov_obj = _resolve(overlay.name)
        frame = _make_frame(ov_obj)
    except Exception as e:  # noqa: BLE001
        return _json({"ok": False, "error": str(e)})
    try:
        col = int(column)
        q = str(query)
        q_low = q.lower()
        if frame.kind == "pandas":
            col_name = frame.column_names()[col]
            series = frame.obj[col_name].iloc[overlay.kept_idx]
            mask_arr = series.str.contains(q, case=False, regex=False, na=False)
            mask_bool = np.asarray(mask_arr, dtype=bool)
        elif frame.kind == "polars":
            import re as _re

            col_name = frame.column_names()[col]
            series = frame.obj[col_name].gather(overlay.kept_idx)
            try:
                mask_bool = series.str.contains(f"(?i){_re.escape(q)}").to_numpy(dtype=bool)
            except Exception:  # noqa: BLE001
                vals = np.array(series.to_list(), dtype=object)
                mask_bool = np.array([isinstance(v, str) and q_low in v.lower() for v in vals], dtype=bool)
        else:
            vals = np.array(
                [frame.column(col, np.array([i], dtype=np.intp))[0] for i in overlay.kept_idx], dtype=object
            )
            mask_bool = np.array([isinstance(v, str) and q_low in v.lower() for v in vals], dtype=bool)
        pos_indices = np.where(mask_bool)[0].astype(np.uint32)
        if len(pos_indices) > limit:
            pos_indices = pos_indices[:limit]
        fname = f"search_overlay_{layer_id}_{int(time.time() * 1000)}.u32"
        fpath = os.path.join(job.dir, fname)
        pos_indices.astype("<u4").tofile(fpath)
        return _json({"ok": True, "file": fname, "count": int(len(pos_indices))})
    except Exception as e:  # noqa: BLE001
        return _json({"ok": False, "error": str(e)})


@_guard
def hist_values_overlay(job_id: str, layer_id: str, column: int) -> str:
    """Return float32 values for a numeric column of an overlay layer.

    Used for the histogram filter on overlay layers.
    """
    job = _get(job_id)
    overlay = job.overlays.get(layer_id)
    if overlay is None:
        return _json({"ok": False, "error": f"Overlay layer '{layer_id}' not found."})
    try:
        ov_obj = _resolve(overlay.name)
        frame = _make_frame(ov_obj)
    except Exception as e:  # noqa: BLE001
        return _json({"ok": False, "error": str(e)})
    col = int(column)
    vals_raw = frame.column(col, overlay.kept_idx)
    dtype, kind = frame.column_kind(col)
    fv = _to_float(vals_raw, kind).astype(np.float32)
    fname = f"hist_ov_{layer_id}_{col}_{int(time.time() * 1000)}.f32"
    fpath = job.path(fname)
    fv.astype("<f4").tofile(fpath)
    return _json({"ok": True, "file": fname, "dtype": "f32", "length": len(fv)})
