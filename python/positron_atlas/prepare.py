"""Prepare pipeline: sample -> read -> NaN policy -> standardize -> PCA -> anchors.

Also handles the coordinates mode (precomputed x/y/z columns).
"""

from __future__ import annotations

# --------------------------------------------------------------------------------------
# prepare: sample -> read -> NaN policy -> standardize -> (PCA) -> anchors
# --------------------------------------------------------------------------------------


def sample_rows(n: int, pct: float, seed: int) -> np.ndarray:
    """Sorted original row positions of a uniform random ``pct`` % sample."""
    pct = float(min(max(pct, 0.0), 100.0))
    if pct >= 100.0 or n == 0:
        return np.arange(n, dtype=np.int64)
    m = max(1, int(round(n * pct / 100.0)))
    rng = np.random.default_rng(seed)
    return np.sort(rng.choice(n, size=m, replace=False)).astype(np.int64)


# Columns share one scale when at least this share of the non-constant columns spans at
# least half of the overall value range, and none spans less than _SHARED_MIN_REL of it.
_SHARED_WIDE_SHARE = 0.5
_SHARED_MIN_REL = 1e-3


def columns_share_scale(lo: np.ndarray, hi: np.ndarray) -> bool:
    """Whether feature columns with these minima and maxima already share one scale.

    True for pixels, expression matrices and embeddings: z-scoring those divides
    near-constant columns (an image border pixel inked in a handful of rows) by a tiny
    standard deviation, and that noise then dominates the distances. False for tables
    that mix units, which do need standardizing.
    """
    lo = np.asarray(lo, dtype=np.float64)
    hi = np.asarray(hi, dtype=np.float64)
    spans = hi - lo
    live = np.isfinite(spans) & (spans > 0)
    if int(live.sum()) < 2:
        return False
    envelope = float(hi[live].max() - lo[live].min())
    rel = spans[live] / envelope
    return bool((rel >= 0.5).mean() >= _SHARED_WIDE_SHARE and rel.min() >= _SHARED_MIN_REL)


def randomized_pca(x: np.ndarray, k: int, seed: int = 0, n_iter: int = 4, oversample: int = 10):
    """Randomized PCA (Halko et al.) on a centered float matrix.

    Returns (mean, components (k x d), explained_variance_ratio (k,)).
    """
    x = np.asarray(x, dtype=np.float64)
    mean = x.mean(axis=0)
    xc = x - mean
    n, d = xc.shape
    k = int(min(k, d, n))
    rng = np.random.default_rng(seed)
    ell = min(d, n, k + oversample)
    q = xc @ rng.standard_normal((d, ell))
    q, _ = np.linalg.qr(q)
    for _ in range(n_iter):
        z, _ = np.linalg.qr(xc.T @ q)
        q, _ = np.linalg.qr(xc @ z)
    b = q.T @ xc
    _, s, vt = np.linalg.svd(b, full_matrices=False)
    total_var = (xc**2).sum() / max(n - 1, 1)
    ev = (s[:k] ** 2) / max(n - 1, 1)
    evr = ev / total_var if total_var > 0 else np.zeros_like(ev)
    comps = vt[:k]
    # Deterministic sign: largest-magnitude loading positive.
    signs = np.sign(comps[np.arange(k), np.abs(comps).argmax(axis=1)])
    signs[signs == 0] = 1
    comps = comps * signs[:, None]
    return mean.astype(np.float32), comps.astype(np.float32), evr


def _alloc(job: _Job, fname: str, shape: tuple[int, ...], dtype=np.float32) -> np.ndarray:
    nbytes = int(np.prod(shape)) * np.dtype(dtype).itemsize
    if nbytes > (1 << 30):  # > 1 GiB: memmap into the job dir
        return np.lib.format.open_memmap(job.path(fname), mode="w+", dtype=dtype, shape=shape)
    return np.empty(shape, dtype=dtype)


def _write(job: _Job, fname: str, arr: np.ndarray) -> str:
    path = job.path(fname)
    tmp = path + ".tmp"
    np.ascontiguousarray(arr).astype(arr.dtype.newbyteorder("<"), copy=False).tofile(tmp)
    os.replace(tmp, path)
    return path


def _prepare_impl(job: _Job, opts: dict[str, Any]) -> dict[str, Any]:
    # Cancel any background neighbours thread from the previous prepare and clear the cache.
    # This event stays set until we start a new nbr_thread below.
    job.nbr_cancel_event.set()
    # Wait briefly for a running thread to notice the cancel; it will set nbr_done when done.
    if job.nbr_thread is not None and job.nbr_thread.is_alive():
        job.nbr_thread.join(timeout=0.5)
    # Fresh cancel event and cache state for this prepare.
    job.nbr_cancel_event = threading.Event()
    job.nbr_caches.clear()
    job.nbr_all_caches.clear()  # invalidate the all-rows neighbor index cache
    job.nbr_done.clear()  # will be set after neighbours stage (or when skipped)
    job.nbr_error = None

    frame = job.frame
    n = frame.n_rows
    cols: list[int] = [int(c) for c in opts.get("features", [])]
    if not cols:
        raise ValueError("No feature columns selected.")
    d = len(cols)
    seed = int(opts.get("seed", 42))
    nan_policy = opts.get("nanPolicy", "drop")
    # True, False or "auto" (standardize unless the columns already share one scale).
    standardize_opt = opts.get("standardize", True)
    pca = bool(opts.get("pca", False))
    pca_dims = int(opts.get("pcaDims", 50))
    max_anchors = int(opts.get("maxAnchors", 100_000))
    budget = int(opts.get("anchorBudget", 10_000_000))
    sample_pct = float(opts.get("samplePct", 100.0))
    nbr_cache_mb = int(opts.get("neighborCacheMB", 1024))

    job.set("sampling", 0.0, "Sampling rows")
    sample_idx = sample_rows(n, sample_pct, seed)
    m = len(sample_idx)
    if m == 0:
        raise ValueError("The DataFrame has no rows.")

    # --- read (chunked), apply NaN policy ---------------------------------------------
    chunk = max(1, _CHUNK_VALUES // d)
    raw = _alloc(job, "raw.npy", (m, d))
    keep = np.ones(m, dtype=bool)
    full = sample_pct >= 100.0
    impute = nan_policy == "impute"
    medians = None
    if impute:
        probe = sample_idx[np.sort(np.random.default_rng(seed).choice(m, size=min(m, 50_000), replace=False))]
        medians = np.nanmedian(frame.block(cols, probe), axis=0)
        medians = np.where(np.isfinite(medians), medians, 0.0).astype(np.float32)
    col_lo = np.full(d, np.inf, dtype=np.float64)
    col_hi = np.full(d, -np.inf, dtype=np.float64)
    w = 0
    for start in range(0, m, chunk):
        stop = min(m, start + chunk)
        rows = slice(int(sample_idx[start]), int(sample_idx[stop - 1]) + 1) if full else sample_idx[start:stop]
        blk = frame.block(cols, rows)
        bad = ~np.isfinite(blk)
        if bad.any():
            if impute:
                blk[bad] = np.broadcast_to(medians, blk.shape)[bad]
            else:
                ok = ~bad.any(axis=1)
                keep[start:stop] = ok
                blk = blk[ok]
        raw[w : w + len(blk)] = blk
        if len(blk) and standardize_opt == "auto":  # column ranges, to resolve "auto"
            np.minimum(col_lo, blk.min(axis=0), out=col_lo)
            np.maximum(col_hi, blk.max(axis=0), out=col_hi)
        w += len(blk)
        job.set("reading", 0.35 * stop / m, f"Reading rows {stop:,}/{m:,}")
    kept_idx = sample_idx[keep]
    k_rows = w
    if k_rows == 0:
        raise ValueError("All sampled rows contain missing values. Try the 'impute' NaN policy.")
    x = raw[:k_rows]
    if standardize_opt == "auto":
        standardize = not columns_share_scale(col_lo, col_hi)
    else:
        standardize = bool(standardize_opt)

    # --- standardize (streaming exact mean/std) ---------------------------------------
    mean32: np.ndarray | None = None
    inv32: np.ndarray | None = None
    core = _native_core() if opts.get("native", True) else None
    if standardize and core is not None and x.dtype == np.float32 and x.flags.c_contiguous and x.flags.writeable:
        # The Rust core: the same sums and formula, multithreaded, with the GIL released.
        # In blocks of rows, so progress shows and cancelling stops between blocks.
        block = max(1, (1 << 26) // d)
        s1 = np.zeros(d, dtype=np.float64)
        s2 = np.zeros(d, dtype=np.float64)
        for start in range(0, k_rows, block):
            b1, b2 = core.column_moments(x[start : start + block])
            s1 += b1
            s2 += b2
            job.set("standardizing", 0.35 + 0.1 * min(1, (start + block) / k_rows), "Standardizing")
        mean = s1 / k_rows
        std = np.sqrt(np.maximum(s2 / k_rows - mean * mean, 0.0))
        std[std < 1e-12] = 1.0
        mean32, inv32 = mean.astype(np.float32), (1.0 / std).astype(np.float32)
        for start in range(0, k_rows, block):
            core.scale_columns(x[start : start + block], mean32, inv32)
            job.set("standardizing", 0.45 + 0.1 * min(1, (start + block) / k_rows))
    elif standardize:
        s1 = np.zeros(d, dtype=np.float64)
        s2 = np.zeros(d, dtype=np.float64)
        for start in range(0, k_rows, chunk):
            blk = x[start : start + chunk].astype(np.float64)
            s1 += blk.sum(axis=0)
            s2 += (blk * blk).sum(axis=0)
            job.set("standardizing", 0.35 + 0.1 * min(1, (start + chunk) / k_rows))
        mean = s1 / k_rows
        std = np.sqrt(np.maximum(s2 / k_rows - mean * mean, 0.0))
        std[std < 1e-12] = 1.0
        mean32, inv32 = mean.astype(np.float32), (1.0 / std).astype(np.float32)
        for start in range(0, k_rows, chunk):
            blk = x[start : start + chunk]
            blk -= mean32
            blk *= inv32
            job.set("standardizing", 0.45 + 0.1 * min(1, (start + chunk) / k_rows))

    # --- PCA (optional) -----------------------------------------------------------------
    evr: list[float] | None = None
    pmean: np.ndarray | None = None
    comps: np.ndarray | None = None
    if pca and pca_dims < d:
        job.set("pca", 0.55, "Fitting PCA")
        rng = np.random.default_rng(seed)
        fit_idx = np.sort(rng.choice(k_rows, size=min(k_rows, 100_000), replace=False))
        pmean, comps, evr_arr = randomized_pca(x[fit_idx], pca_dims, seed=seed)
        evr = [float(v) for v in evr_arr]
        feats = _alloc(job, "features.npy", (k_rows, comps.shape[0]))
        ct = np.ascontiguousarray(comps.T)
        pchunk = max(1, _CHUNK_VALUES // d)
        for start in range(0, k_rows, pchunk):
            stop = min(k_rows, start + pchunk)
            feats[start:stop] = (x[start:stop] - pmean) @ ct
            job.set("pca", 0.6 + 0.3 * stop / k_rows, f"Projecting onto {comps.shape[0]} components")
        x = feats
    dims = int(x.shape[1])

    # Store transform parameters so prepare_overlay can apply the same pipeline.
    job.feature_names = [frame.column_names()[c] for c in cols]
    job.scale_mean = mean32
    job.scale_inv = inv32
    job.pca_mean = pmean
    job.pca_comps = comps

    # --- anchors -------------------------------------------------------------------------
    job.set("anchors", 0.92, "Selecting anchors")
    n_live = int(max(1, min(max_anchors, budget // max(dims, 1), k_rows)))
    if n_live >= k_rows:
        anchor_pos = np.arange(k_rows, dtype=np.int64)
    else:
        rng = np.random.default_rng(seed + 1)
        anchor_pos = np.sort(rng.choice(k_rows, size=n_live, replace=False)).astype(np.int64)
    anchors = np.ascontiguousarray(x[anchor_pos], dtype=np.float32)
    _write(job, "anchors.f32", anchors)
    _write(job, "anchor_pos.u32", anchor_pos.astype(np.uint32))

    job.set("finishing", 0.99)  # raises if this task was superseded
    job.kept_idx = kept_idx
    job.features = x
    job.anchor_pos = anchor_pos
    job.anchors = anchors  # Reuse in project, no need to re-read x[anchor_pos]
    job.xy = None
    needs_projection = bool(n_live < k_rows)
    job.add_output(kind="anchors", file="anchors.f32", dtype="f32", shape=[n_live, dims])
    job.add_output(kind="anchorPos", file="anchor_pos.u32", dtype="u32", shape=[n_live])

    # Store the budget so project can cache cosine neighbours on-the-fly.
    job.nbr_cache_mb = nbr_cache_mb

    # Start the neighbours search in its own background thread so prepare finishes
    # 'done' immediately and the host/browser can proceed with UMAP while the Python side
    # pre-computes the nearest-anchor indices for every non-anchor row.
    # The thread is cancelled ONLY by the next prepare, cleanup, or explicit cancel —
    # NOT by project/exact/colors tasks.
    # Note: prepare always starts with euclidean (UMAP metric is chosen by the user later).
    # Cosine neighbours are computed on-the-fly by project on the first cosine placement.
    if needs_projection:
        k_nbr = int(opts.get("k", 10))
        metric_nbr = "euclidean"
        n_non_anchors = k_rows - n_live
        cache_bytes = n_non_anchors * k_nbr * 8  # u32 (4) + f32 (4) per slot
        if cache_bytes <= nbr_cache_mb * 1024 * 1024:
            # Snapshot the objects the thread needs; nbr_cancel belongs to this prepare.
            nbr_cancel = job.nbr_cancel_event
            use_native = bool(opts.get("native", True))

            def _nbr_target(j=job, xa=x, ap=anchor_pos, an=anchors, k=k_nbr, m=metric_nbr, c=nbr_cancel, n=use_native):
                _prepare_neighbours(j, xa, ap, an, k, m, c, n)

            t = threading.Thread(target=_nbr_target, name=f"positron-atlas-{job.id}-neighbours", daemon=True)
            job.nbr_thread = t
            t.start()
        else:
            job.nbr_done.set()  # skip neighbours stage; set done so project doesn't wait
    else:
        job.nbr_done.set()  # no projection needed; set done immediately

    job.prepare_gen += 1
    return {
        "nRows": n,
        "nSampled": int(m),
        "nKept": int(k_rows),
        "nDropped": int(m - k_rows),
        "dims": dims,
        "inputDims": d,
        "nAnchors": n_live,
        "needsProjection": needs_projection,
        "explainedVariance": evr,
        "featuresBytes": int(x.nbytes),
        "standardized": standardize,
    }


def _prepare_neighbours(
    job: _Job,
    x: np.ndarray,
    anchor_pos: np.ndarray,
    anchors: np.ndarray,
    k: int,
    metric: str,
    nbr_cancel: threading.Event,
    use_native: bool,
) -> None:
    """Compute and cache nearest-anchor neighbours for all non-anchor rows.

    Runs in its own background thread started at the end of prepare. ``nbr_cancel`` is a
    threading.Event that belongs to this prepare generation; it is set when the next prepare
    starts, cleanup is called, or the user explicitly cancels. It is NOT set by project/exact.

    Metric: prepare always computes euclidean (the UMAP metric is chosen later by the user).
    If project subsequently asks for cosine and there is no cosine cache, it falls back to full
    placement without storing the result (future improvement).
    """
    n = len(x)
    is_anchor = np.zeros(n, dtype=bool)
    is_anchor[anchor_pos] = True
    non_anchor_pos = np.flatnonzero(~is_anchor)
    if len(non_anchor_pos) == 0:
        job.nbr_done.set()
        return

    core = _native_core() if use_native else None
    cosine = metric == "cosine"

    try:
        if nbr_cancel.is_set():
            return  # cancelled before we even started

        if core is not None:
            anc = np.ascontiguousarray(anchors, dtype=np.float32)
            # Use cores-1 threads so the browser's UMAP thread pool is not starved.
            n_cpus = getattr(core, "n_cpus", lambda: 1)()
            num_threads = max(1, n_cpus - 1)
            index = core.Index(anc, seed=0, cosine=cosine)
            q = np.ascontiguousarray(x[non_anchor_pos], dtype=np.float32)
            if cosine:
                norms = np.linalg.norm(q, axis=1, keepdims=True)
                q = q / np.maximum(norms, 1e-12)
            # Pass nbr_cancel.is_set as the cancel callback; checked between 65k-row blocks.
            nbr_idx, nbr_sqd = index.neighbors_u32(q, k, num_threads, nbr_cancel.is_set)
        else:
            # numpy path: process in blocks so we can honour the cancel event.
            anc = np.ascontiguousarray(anchors, dtype=np.float32)
            if cosine:
                anc = anc / np.maximum(np.linalg.norm(anc, axis=1, keepdims=True), 1e-12)
            index = AnchorIndex(anc, seed=0)
            q = np.ascontiguousarray(x[non_anchor_pos], dtype=np.float32)
            if cosine:
                q = q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-12)
            BLOCK = 65_536
            idx_parts: list[np.ndarray] = []
            sqd_parts: list[np.ndarray] = []
            for s in range(0, len(q), BLOCK):
                if nbr_cancel.is_set():
                    return  # cancelled between blocks
                e = min(len(q), s + BLOCK)
                ii, dd = index.query(q[s:e], k)
                idx_parts.append(ii)
                sqd_parts.append(dd)
            nbr_idx_i64 = np.concatenate(idx_parts, axis=0)
            nbr_sqd_arr = np.concatenate(sqd_parts, axis=0)
            # Convert to u32 (sentinel: int64 -1 → u32::MAX)
            nbr_idx = np.where(nbr_idx_i64 >= 0, nbr_idx_i64.astype(np.uint32), np.iinfo(np.uint32).max)
            nbr_sqd = nbr_sqd_arr.astype(np.float32)

        # Store cache only if this prepare generation was not superseded.
        if not nbr_cancel.is_set():
            job.nbr_caches[(metric, k)] = (nbr_idx, nbr_sqd, non_anchor_pos)
    except Exception as e:  # noqa: BLE001 — includes "cancelled" from Rust
        # Cancelled, or a real error: either way there is no cache, and project searches
        # itself. Keep the error so it can be reported and tested instead of disappearing.
        if not nbr_cancel.is_set():
            job.nbr_error = f"{type(e).__name__}: {e}"
    finally:
        job.nbr_done.set()


def _coords_col_to_float32(frame: _Frame, col: int, rows: np.ndarray) -> np.ndarray:
    """Read a single column (numeric or datetime) as a float32 array for the given rows.

    Datetime columns are converted to float64 nanoseconds (like _to_float) then cast to float32.
    Missing values become NaN.
    """
    vals = frame.column(col, rows)
    _, kind = frame.column_kind(col)
    fv = _to_float(vals, kind)
    return fv.astype(np.float32)


def _coords_prepare_impl(job: _Job, opts: dict) -> dict:
    """Prepare using precomputed coordinate columns (no UMAP).

    Reads the x, y and optionally z columns as the layout, samples/NaN-filters as usual,
    writes xy chunks and dummy anchor files, and stores other numeric columns as features
    for compare/describe_groups.  Missing-value policy for coordinates is always 'drop'
    (imputing coordinate positions is meaningless).
    """
    # Cancel and reset background neighbours state (same as normal prepare).
    job.nbr_cancel_event.set()
    if job.nbr_thread is not None and job.nbr_thread.is_alive():
        job.nbr_thread.join(timeout=0.5)
    job.nbr_cancel_event = threading.Event()
    job.nbr_caches.clear()
    job.nbr_done.set()  # no neighbours needed in coords mode
    job.nbr_error = None

    frame = job.frame
    n = frame.n_rows
    cc = opts["coordsColumns"]  # {x: int, y: int, z?: int}
    x_col = int(cc["x"])
    y_col = int(cc["y"])
    z_col = int(cc["z"]) if cc.get("z") is not None else None
    ndim = 3 if z_col is not None else 2
    seed = int(opts.get("seed", 42))
    sample_pct = float(opts.get("samplePct", 100.0))
    nan_policy = opts.get("nanPolicy", "drop")  # 'impute' is treated as 'drop' for coords

    coord_cols = [x_col, y_col] + ([z_col] if z_col is not None else [])

    # 1. Sample rows ----------------------------------------------------------------
    job.set("sampling", 0.0, "Sampling rows")
    sample_idx = sample_rows(n, sample_pct, seed)
    m = len(sample_idx)
    if m == 0:
        raise ValueError("The DataFrame has no rows.")

    # 2. Read coordinate columns and drop rows with missing coords -------------------
    job.set("reading", 0.1, "Reading coordinate columns")
    xy_raw = np.empty((m, ndim), dtype=np.float32)
    for k_dim, col in enumerate(coord_cols):
        xy_raw[:, k_dim] = _coords_col_to_float32(frame, col, sample_idx)

    keep = np.all(np.isfinite(xy_raw), axis=1)
    if nan_policy != "drop" and not keep.all():
        # Warn but still drop: imputing coordinates makes no geometric sense.
        # (The host will see nDropped > 0, same as normal mode.)
        pass
    kept_idx = sample_idx[keep]
    xy = np.ascontiguousarray(xy_raw[keep], dtype=np.float32)
    k_rows = len(kept_idx)
    if k_rows == 0:
        raise ValueError("All sampled rows have missing values in the coordinate columns.")

    # 3. Determine other numeric/bool columns for compare/describe_groups -----------
    job.set("features", 0.4, "Reading feature columns")
    coord_set = set(coord_cols)
    all_cols = list(range(frame.n_cols))
    feature_cols = [j for j in all_cols if j not in coord_set and frame.column_kind(j)[1] in ("numeric", "bool")]
    if feature_cols:
        # Read features in a chunk-compatible way (reuse block())
        chunk = max(1, _CHUNK_VALUES // max(len(feature_cols), 1))
        feat_raw = _alloc(job, "coords_features.npy", (k_rows, len(feature_cols)))
        w = 0
        full = sample_pct >= 100.0
        for start in range(0, m, chunk):
            stop = min(m, start + chunk)
            rows_sel = slice(int(sample_idx[start]), int(sample_idx[stop - 1]) + 1) if full else sample_idx[start:stop]
            blk = frame.block(feature_cols, rows_sel)
            # Apply keep mask for this chunk
            chunk_keep = keep[start:stop]
            blk_kept = blk[chunk_keep]
            # Impute missing feature values (median); coordinates were already dropped
            if nan_policy == "impute":
                for fi in range(blk_kept.shape[1]):
                    col_data = blk_kept[:, fi]
                    nan_mask = ~np.isfinite(col_data)
                    if nan_mask.any():
                        med = float(np.nanmedian(col_data))
                        col_data[nan_mask] = med if np.isfinite(med) else 0.0
            else:
                # Drop mode: replace any remaining NaN in features with 0 so compare
                # doesn't crash (coordinates were already filtered, features are best-effort)
                nan_mask = ~np.isfinite(blk_kept)
                if nan_mask.any():
                    blk_kept[nan_mask] = 0.0
            feat_raw[w : w + len(blk_kept)] = blk_kept
            w += len(blk_kept)
            job.set("features", 0.4 + 0.3 * stop / m, f"Reading features {stop:,}/{m:,}")
        features = feat_raw[:k_rows]
    else:
        features = np.empty((k_rows, 0), dtype=np.float32)

    # 4. Write xy chunks -----------------------------------------------------------
    job.set("writing", 0.75, "Writing coordinate layout")
    _write_xy_chunks(job, xy)

    # 5. Write anchor/anchorPos stubs (all rows are "anchors" in coords mode) ------
    # We write the xy coordinates as the "anchor features" so that atlas.anchors is
    # a valid Float32Array (shape [nKept, ndim]).  The UMAP worker is never started
    # in coords mode, so this data is never used for embedding.
    anchor_pos = np.arange(k_rows, dtype=np.uint32)
    _write(job, "anchors.f32", xy)  # [nKept, ndim]
    _write(job, "anchor_pos.u32", anchor_pos)

    # 6. Store job state -----------------------------------------------------------
    job.set("finishing", 0.99)
    job.kept_idx = kept_idx
    job.features = features
    job.anchor_pos = anchor_pos
    job.anchors = xy  # same as the layout; unused for UMAP in coords mode
    job.xy = xy

    job.add_output(kind="anchors", file="anchors.f32", dtype="f32", shape=[k_rows, ndim])
    job.add_output(kind="anchorPos", file="anchor_pos.u32", dtype="u32", shape=[k_rows])
    job.prepare_gen += 1

    return {
        "nRows": n,
        "nSampled": int(m),
        "nKept": int(k_rows),
        "nDropped": int(m - k_rows),
        "dims": ndim,
        "inputDims": ndim,
        "nAnchors": int(k_rows),
        "needsProjection": False,
        "explainedVariance": None,
        "featuresBytes": int(features.nbytes),
        "coordsMode": True,
    }


@_guard
def prepare(job_id: str, opts_json: str) -> str:
    job = _get(job_id)
    opts = json.loads(opts_json)
    # Invalidate the neighbor cache now, not when the background thread gets to it: a project()
    # call arriving in between must not place rows with the previous data's neighbors.
    job.nbr_cancel_event.set()
    job.nbr_caches.clear()
    job.nbr_all_caches.clear()
    cc = opts.get("coordsColumns")
    if cc and isinstance(cc, dict) and "x" in cc and "y" in cc:
        job.run("prepare", lambda: _coords_prepare_impl(job, opts))
    else:
        job.run("prepare", lambda: _prepare_impl(job, opts))
    return _json({"ok": True, "jobId": job.id})
