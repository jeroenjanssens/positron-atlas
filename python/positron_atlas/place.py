"""Projection (placement) pipeline: place kept rows from their nearest anchors.

Contains the AnchorIndex, kNN helpers, and the project function.
"""

from __future__ import annotations

# --------------------------------------------------------------------------------------
# project: place all kept rows from their nearest anchors
# --------------------------------------------------------------------------------------


def kmeans(x: np.ndarray, k: int, n_iter: int = 8, seed: int = 0) -> tuple[np.ndarray, np.ndarray]:
    """Small Lloyd's k-means. Returns (centroids, labels)."""
    rng = np.random.default_rng(seed)
    n = len(x)
    k = int(max(1, min(k, n)))
    cent = x[rng.choice(n, size=k, replace=False)].astype(np.float32)
    labels = np.zeros(n, dtype=np.int64)
    for _ in range(n_iter):
        labels = _nearest_centroids(x, cent, 1)[:, 0]
        counts = np.bincount(labels, minlength=k)
        sums = np.zeros_like(cent, dtype=np.float64)
        np.add.at(sums, labels, x)
        empty = counts == 0
        cent = (sums / np.maximum(counts, 1)[:, None]).astype(np.float32)
        if empty.any():
            cent[empty] = x[rng.choice(n, size=int(empty.sum()), replace=False)]
    labels = _nearest_centroids(x, cent, 1)[:, 0]
    return cent, labels


def _sqdist(a: np.ndarray, b: np.ndarray, b_sq: np.ndarray | None = None) -> np.ndarray:
    a_sq = np.einsum("ij,ij->i", a, a)
    if b_sq is None:
        b_sq = np.einsum("ij,ij->i", b, b)
    d = a_sq[:, None] - 2.0 * (a @ b.T) + b_sq[None, :]
    np.maximum(d, 0.0, out=d)
    return d


def _nearest_centroids(x: np.ndarray, cent: np.ndarray, nprobe: int) -> np.ndarray:
    out = np.empty((len(x), nprobe), dtype=np.int64)
    step = max(1, (1 << 24) // max(len(cent), 1))
    c_sq = np.einsum("ij,ij->i", cent, cent)
    for s in range(0, len(x), step):
        d = _sqdist(np.asarray(x[s : s + step], dtype=np.float32), cent, c_sq)
        if nprobe >= d.shape[1]:
            out[s : s + step] = np.argsort(d, axis=1)[:, :nprobe]
        else:
            p = np.argpartition(d, nprobe - 1, axis=1)[:, :nprobe]
            out[s : s + step] = p
    return out


class AnchorIndex:
    """IVF-style approximate kNN index over anchors (numpy only).

    Anchors are grouped with k-means into ~sqrt(n) cells; a query searches its
    ``nprobe`` nearest cells exhaustively. For small anchor sets it is exact.
    """

    def __init__(self, anchors: np.ndarray, seed: int = 0, nprobe: int = 4):
        self.anchors = np.ascontiguousarray(anchors, dtype=np.float32)
        n = len(self.anchors)
        self.exact = n <= 4096
        if self.exact:
            self.cells = [np.arange(n)]
            self.cent = None
            self.nprobe = 1
        else:
            k = int(min(1024, max(16, round(math.sqrt(n)))))
            fit = self.anchors
            if n > 50_000:
                fit = self.anchors[np.random.default_rng(seed).choice(n, size=50_000, replace=False)]
            cent, _ = kmeans(fit, k, seed=seed)
            labels = _nearest_centroids(self.anchors, cent, 1)[:, 0]
            self.cent = cent
            self.cells = [np.flatnonzero(labels == c) for c in range(len(cent))]
            self.nprobe = int(min(nprobe, len(cent)))
        self.a_sq = np.einsum("ij,ij->i", self.anchors, self.anchors)

    def query(self, q: np.ndarray, k: int) -> tuple[np.ndarray, np.ndarray]:
        """Return (indices (n x k), squared distances (n x k)), sorted ascending."""
        q = np.ascontiguousarray(q, dtype=np.float32)
        nq = len(q)
        k = int(min(k, len(self.anchors)))
        if self.exact:
            d = _sqdist(q, self.anchors, self.a_sq)
            return _topk(d, np.broadcast_to(np.arange(len(self.anchors)), d.shape), k)
        probes = _nearest_centroids(q, self.cent, self.nprobe)  # nq x nprobe
        cand_i = np.full((nq, self.nprobe * k), -1, dtype=np.int64)
        cand_d = np.full((nq, self.nprobe * k), np.inf, dtype=np.float32)
        q_sq = np.einsum("ij,ij->i", q, q)
        for slot in range(self.nprobe):
            order = np.argsort(probes[:, slot], kind="stable")
            cells_sorted = probes[order, slot]
            bounds = np.searchsorted(cells_sorted, np.arange(len(self.cells) + 1))
            for c in range(len(self.cells)):
                lo, hi = bounds[c], bounds[c + 1]
                if lo == hi:
                    continue
                members = self.cells[c]
                if len(members) == 0:
                    continue
                qi = order[lo:hi]
                a = self.anchors[members]
                d = q_sq[qi, None] - 2.0 * (q[qi] @ a.T) + self.a_sq[members][None, :]
                np.maximum(d, 0.0, out=d)
                kk = min(k, len(members))
                if kk < len(members):
                    p = np.argpartition(d, kk - 1, axis=1)[:, :kk]
                else:
                    p = np.broadcast_to(np.arange(len(members)), d.shape)
                cand_i[qi, slot * k : slot * k + kk] = members[p]
                cand_d[qi, slot * k : slot * k + kk] = np.take_along_axis(d, p, axis=1)
        return _topk(cand_d, cand_i, k)


def _topk(d: np.ndarray, idx: np.ndarray, k: int) -> tuple[np.ndarray, np.ndarray]:
    if k < d.shape[1]:
        p = np.argpartition(d, k - 1, axis=1)[:, :k]
    else:
        p = np.broadcast_to(np.arange(d.shape[1]), d.shape)
    dk = np.take_along_axis(d, p, axis=1)
    ik = np.take_along_axis(np.asarray(idx), p, axis=1)
    o = np.argsort(dk, axis=1)
    return np.take_along_axis(ik, o, axis=1), np.take_along_axis(dk, o, axis=1)


def _neighbor_weights(nbr_idx: np.ndarray, nbr_sqd: np.ndarray) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """UMAP-style membership weights exp(-(d - rho)/sigma), 1 for the nearest anchor.

    Accepts int64 indices (sentinel -1) or uint32 indices (sentinel 0xFFFFFFFF).
    Returns (weights float32, valid mask, int64 indices safe to gather with).
    """
    d = np.sqrt(np.maximum(nbr_sqd, 0.0)).astype(np.float32)
    if nbr_idx.dtype == np.uint32:
        valid = nbr_idx != np.iinfo(np.uint32).max
        idx_for_gather = np.where(valid, nbr_idx.astype(np.int64), 0)
    else:
        valid = nbr_idx >= 0
        idx_for_gather = np.where(valid, nbr_idx, 0)
    d = np.where(valid, d, np.inf)
    rho = d[:, :1]
    gap = np.where(valid, d - rho, 0.0)
    sigma = np.maximum(gap.sum(axis=1, keepdims=True) / np.maximum(valid.sum(axis=1, keepdims=True), 1), 1e-6)
    w = np.where(valid, np.exp(-gap / sigma), 0.0).astype(np.float32)
    return w, valid, idx_for_gather


def place_from_neighbors(nbr_idx: np.ndarray, nbr_sqd: np.ndarray, anchor_xy: np.ndarray) -> np.ndarray:
    """UMAP-style membership weights exp(-(d - rho)/sigma) → weighted mean of anchor positions.

    Accepts int64 indices (sentinel -1) or uint32 indices (sentinel 0xFFFFFFFF).
    """
    w, _, idx_for_gather = _neighbor_weights(nbr_idx, nbr_sqd)
    w_sum = np.maximum(w.sum(axis=1, keepdims=True), 1e-12)
    xy = anchor_xy[idx_for_gather]  # n x k x 2
    return (xy * w[:, :, None]).sum(axis=1) / w_sum


# --------------------------------------------------------------------------------------
# Refined placement: a few epochs of UMAP's SGD per placed row, with the anchors fixed
# (umap-learn's transform). The weighted mean puts a row whose nearest anchors lie in two
# clusters in the gap between them; the refinement pulls it into one of them.
# --------------------------------------------------------------------------------------

REFINE_EPOCHS = 30  # umap-learn's transform uses 30 epochs for data over 10,000 rows
REFINE_LEARNING_RATE = 0.25  # umap-learn's transform: learning_rate / 4
_REFINE_NEGATIVES = 5  # negative samples per sampled edge
_REFINE_BLOCK = 16_384  # rows refined at once (bounds the rows x k x negatives buffers)


def find_ab_params(spread: float = 1.0, min_dist: float = 0.1) -> tuple[float, float]:
    """The a and b of UMAP's curve 1 / (1 + a d^2b) for min_dist and spread.

    umap-learn fits them with scipy's curve_fit; this is the same least-squares fit with
    Gauss-Newton steps (numpy only). For min_dist=0.1, spread=1: a≈1.577, b≈0.895.
    """
    spread = float(spread) if spread > 0 else 1.0
    min_dist = float(min(max(min_dist, 0.0), spread))
    x = np.linspace(0.0, spread * 3.0, 300)[1:]
    target = np.where(x < min_dist, 1.0, np.exp(-(x - min_dist) / spread))
    log_x = np.log(x)
    a, b = 1.0, 1.0
    for _ in range(200):
        xb = np.exp(2.0 * b * log_x)
        f = 1.0 / (1.0 + a * xb)
        jac = np.stack([-xb * f * f, -2.0 * a * xb * log_x * f * f], axis=1)
        step = np.linalg.solve(jac.T @ jac + 1e-9 * np.eye(2), jac.T @ (f - target))
        a, b = max(a - step[0], 1e-3), max(b - step[1], 1e-3)
        if np.abs(step).max() < 1e-10:
            break
    return float(a), float(b)


def refine_placement(
    xy: np.ndarray,
    nbr_idx: np.ndarray,
    nbr_sqd: np.ndarray,
    anchor_xy: np.ndarray,
    a: float,
    b: float,
    seed: int = 0,
    n_epochs: int = REFINE_EPOCHS,
    learning_rate: float = REFINE_LEARNING_RATE,
    progress: Any = None,
) -> np.ndarray:
    """Refine placed rows with UMAP's SGD while the anchors stay fixed.

    ``xy`` holds the initial positions (the weighted means) of the rows whose nearest
    anchors are ``nbr_idx`` / ``nbr_sqd`` (as for :func:`place_from_neighbors`). Each
    epoch samples every edge with probability equal to its membership weight, pulls
    the row towards the sampled anchors and pushes it away from random anchors, with
    the learning rate decaying linearly to 0. Rows only interact with anchors, so
    blocks are independent; ``progress(done_rows)`` is called after each block.
    """
    anchor_xy = np.ascontiguousarray(anchor_xy, dtype=np.float32)
    out = np.array(xy, dtype=np.float32, copy=True)
    n, n_anchors = len(out), len(anchor_xy)
    if n == 0 or n_anchors < 2 or n_epochs <= 0:
        return out
    a32, b32 = np.float32(a), np.float32(b)
    for start in range(0, n, _REFINE_BLOCK):
        stop = min(n, start + _REFINE_BLOCK)
        w, _, idx = _neighbor_weights(nbr_idx[start:stop], nbr_sqd[start:stop])
        rng = np.random.default_rng([int(seed) & 0xFFFFFFFF, start])
        pos = out[start:stop]
        targets = anchor_xy[idx]  # m x k x dim
        m, k = w.shape
        slots = np.arange(k * _REFINE_NEGATIVES)
        for epoch in range(n_epochs):
            alpha = np.float32(learning_rate * (1.0 - epoch / n_epochs))
            sampled = rng.random((m, k), dtype=np.float32) < w
            # Attraction towards the sampled neighbor anchors.
            diff = pos[:, None, :] - targets
            d2 = np.einsum("ijk,ijk->ij", diff, diff)
            with np.errstate(divide="ignore", invalid="ignore", over="ignore"):
                coef = np.where(d2 > 0, -2.0 * a32 * b32 * d2 ** (b32 - 1) / (a32 * d2**b32 + 1.0), 0.0)
            grad = np.clip(coef[:, :, None] * diff, -4.0, 4.0)
            pos += alpha * np.where(sampled[:, :, None], grad, 0.0).sum(axis=1)
            # Repulsion from random anchors: _REFINE_NEGATIVES per sampled edge.
            neg = anchor_xy[rng.integers(0, n_anchors, (m, len(slots)))]
            diff = pos[:, None, :] - neg
            d2 = np.einsum("ijk,ijk->ij", diff, diff)
            with np.errstate(over="ignore"):
                coef = 2.0 * b32 / ((0.001 + d2) * (a32 * d2**b32 + 1.0))
            live = (slots[None, :] < sampled.sum(axis=1, keepdims=True) * _REFINE_NEGATIVES) & (d2 > 0)
            grad = np.clip(coef[:, :, None] * diff, -4.0, 4.0)
            pos += alpha * np.where(live[:, :, None], grad, 0.0).sum(axis=1)
        if progress is not None:
            progress(stop)
    return out


def _refine_options(opts: dict[str, Any]) -> tuple[float, float] | None:
    """(a, b) when the project options ask for refined placement, else None."""
    refine = opts.get("refine")
    if not refine:
        return None
    if isinstance(refine, dict):
        return find_ab_params(float(refine.get("spread", 1.0)), float(refine.get("minDist", 0.1)))
    return find_ab_params()


def _chunk_sizes(n: int) -> list[int]:
    """Geometric chunk sizes for placement: 1e5, 2e5, 4e5, then 1e6 rows."""
    sizes = []
    remaining = n
    for chunk in _PLACE_CHUNKS:
        if remaining <= 0:
            break
        sizes.append(min(chunk, remaining))
        remaining -= chunk
    while remaining > 0:
        c = min(1_000_000, remaining)
        sizes.append(c)
        remaining -= c
    return sizes


def _compute_cosine_nbr(
    job: _Job,
    x: np.ndarray,
    non_anchor_pos: np.ndarray,
    anchors: np.ndarray,
    k: int,
    core: Any,
    seed: int,
) -> tuple[np.ndarray, np.ndarray]:
    """Compute cosine nearest-anchor neighbours for non-anchor rows in-line (called from project).

    Similar to _prepare_neighbours but runs in the project task thread so it can call
    job.set() for progress and honour the project cancel event.

    Returns (nbr_idx u32, nbr_sqd f32) with shape (len(non_anchor_pos), k).
    """
    n_total = len(non_anchor_pos)
    cancel_ev = getattr(threading.current_thread(), "atlas_cancel", threading.Event())
    if core is not None:
        anc = np.ascontiguousarray(anchors, dtype=np.float32)
        n_cpus = getattr(core, "n_cpus", lambda: 1)()
        num_threads = max(1, n_cpus - 1)
        index = core.Index(anc, seed=seed, cosine=True)
        q = np.ascontiguousarray(x[non_anchor_pos], dtype=np.float32)
        q = q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-12)
        nbr_idx, nbr_sqd = index.neighbors_u32(q, k, num_threads, cancel_ev.is_set)
    else:
        anc = np.ascontiguousarray(anchors, dtype=np.float32)
        anc = anc / np.maximum(np.linalg.norm(anc, axis=1, keepdims=True), 1e-12)
        index_obj = AnchorIndex(anc, seed=seed)
        q = np.ascontiguousarray(x[non_anchor_pos], dtype=np.float32)
        q = q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-12)
        BLOCK = 65_536
        idx_parts: list[np.ndarray] = []
        sqd_parts: list[np.ndarray] = []
        for s in range(0, n_total, BLOCK):
            if cancel_ev.is_set():
                raise _Cancelled()
            e = min(n_total, s + BLOCK)
            job.set("neighbours", s / n_total, f"Computing cosine neighbours {s:,}/{n_total:,}")
            ii, dd = index_obj.query(q[s:e], k)
            idx_parts.append(ii)
            sqd_parts.append(dd)
        nbr_idx_i64 = np.concatenate(idx_parts, axis=0)
        nbr_sqd_arr = np.concatenate(sqd_parts, axis=0)
        nbr_idx = np.where(nbr_idx_i64 >= 0, nbr_idx_i64.astype(np.uint32), np.iinfo(np.uint32).max)
        nbr_sqd = nbr_sqd_arr.astype(np.float32)
    return nbr_idx, nbr_sqd


def _project_impl(job: _Job, anchor_xy: np.ndarray, opts: dict[str, Any]) -> dict[str, Any]:
    if job.features is None or job.anchor_pos is None:
        raise RuntimeError("Run prepare first.")
    x = job.features
    n = len(x)
    k = int(opts.get("k", 10))
    metric = str(opts.get("metric", "euclidean"))
    # Store metric for neighbors() to use; invalidate the all-rows index cache.
    job.last_metric = metric
    job.nbr_all_caches.pop(metric, None)  # the new projection may change the feature space
    cosine = metric == "cosine"
    seed = int(opts.get("seed", 0))
    ndim = int(opts.get("dims", 2))  # T2: 2D or 3D output
    refine_ab = _refine_options(opts)
    # Reuse anchors from prepare; fall back to recomputing if not stored.
    anchors = job.anchors if job.anchors is not None else np.ascontiguousarray(x[job.anchor_pos], dtype=np.float32)
    core = _native_core() if opts.get("native", True) else None

    # Wait for the background neighbours thread if it is still running.
    # We wait in 1-second ticks so that the project task's own cancel event is honoured
    # (job.set raises _Cancelled when the task is cancelled or superseded).
    # The neighbours thread is cancelled only by the next prepare/cleanup/explicit-cancel,
    # not by this project call — so waiting here is safe.
    cache_key = (metric, k)
    waited_for_nbr = False
    if not job.nbr_done.is_set():
        waited_for_nbr = True
        job.set("neighbours", 0.0, "Waiting for neighbour cache…")
        while not job.nbr_done.wait(timeout=1.0):
            # Raises _Cancelled if this project task was cancelled or a newer task started.
            job.set("neighbours", 0.5, "Waiting for neighbour cache…")

    # Check if neighbours are cached with a matching key.
    if cache_key in job.nbr_caches:
        return _project_from_cache(
            job, anchor_xy, k, cosine, core, waited_for_nbr, job.nbr_caches[cache_key], refine_ab, seed
        )

    # Cache miss for cosine: compute neighbours on-the-fly and cache them.
    if cosine and job.anchor_pos is not None and job.features is not None:
        x_all = job.features
        n_all = len(x_all)
        is_anc = np.zeros(n_all, dtype=bool)
        is_anc[job.anchor_pos] = True
        non_anchor_pos = np.flatnonzero(~is_anc)
        if len(non_anchor_pos) > 0:
            cache_bytes = len(non_anchor_pos) * k * 8  # u32 (4) + f32 (4) per slot
            budget_bytes = job.nbr_cache_mb * 1024 * 1024
            if cache_bytes <= budget_bytes:
                # Evict the euclidean cache if adding cosine would exceed the budget.
                current_bytes = sum(c[0].nbytes + c[1].nbytes for c in job.nbr_caches.values())
                if current_bytes + cache_bytes > budget_bytes:
                    job.nbr_caches.clear()
                try:
                    job.set("neighbours", 0.0, f"Computing cosine neighbours for {len(non_anchor_pos):,} rows")
                    nbr_idx, nbr_sqd = _compute_cosine_nbr(job, x_all, non_anchor_pos, anchors, k, core, seed)
                    job.nbr_caches[cache_key] = (nbr_idx, nbr_sqd, non_anchor_pos)
                    return _project_from_cache(
                        job, anchor_xy, k, cosine, core, waited_for_nbr, job.nbr_caches[cache_key], refine_ab, seed
                    )
                except _Cancelled:
                    raise
                except Exception as e:  # noqa: BLE001
                    with job.lock:
                        job.message = f"cosine neighbours not cached (error: {type(e).__name__}: {e})"
                    # Fall through to full placement.
            else:
                mb_needed = (cache_bytes + 1024 * 1024 - 1) // (1024 * 1024)
                with job.lock:
                    job.message = (
                        f"cosine neighbours not cached: needs {mb_needed} MB, neighborCacheMB={job.nbr_cache_mb}"
                    )
                # Fall through to full placement.

    # T2: Rust core now handles both 2D and 3D output via out_dims parameter.
    if core is not None:
        return _project_native(job, core, anchors, anchor_xy, k, cosine, seed, refine_ab)
    if cosine:  # numpy path
        anchors = anchors / np.maximum(np.linalg.norm(anchors, axis=1, keepdims=True), 1e-12)
    job.set("indexing", 0.0, f"Indexing {len(anchors):,} anchors")
    index = AnchorIndex(anchors, seed=seed)
    is_anchor = np.zeros(n, dtype=bool)
    is_anchor[job.anchor_pos] = True
    anchor_xy = np.ascontiguousarray(anchor_xy, dtype=np.float32).reshape(-1, ndim)
    xy_all = np.empty((n, ndim), dtype=np.float32)
    xy_all[job.anchor_pos] = anchor_xy
    q_step = max(1, (1 << 22) // max(x.shape[1], 1) * 4)
    offset = 0
    n_files = 0
    t0 = time.time()
    for chunk_size in _chunk_sizes(n):
        fstart = offset
        fstop = offset + chunk_size
        for s in range(fstart, fstop, q_step):
            e = min(fstop, s + q_step)
            sel = np.flatnonzero(~is_anchor[s:e]) + s
            if len(sel):
                q = np.asarray(x[sel], dtype=np.float32)
                if cosine:
                    q = q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-12)
                ii, dd = index.query(q, k)
                placed = place_from_neighbors(ii, dd, anchor_xy)
                if refine_ab is not None:
                    placed = refine_placement(placed, ii, dd, anchor_xy, *refine_ab, seed=seed + s)
                xy_all[sel] = placed
            done = e / n
            el = time.time() - t0
            eta = el / done * (1 - done) if done > 0 else 0
            job.set("projecting", done, f"Placed {e:,}/{n:,} rows (≈{eta:.0f}s left)")
        fname = f"xy_{n_files:04d}.f32"
        _write(job, fname, xy_all[fstart:fstop])
        job.add_output(kind="xy", file=fname, dtype="f32", shape=[fstop - fstart, ndim], offset=fstart)
        n_files += 1
        offset += chunk_size
    job.set("finishing", 1.0)  # raises if this task was superseded
    job.xy = xy_all
    return {
        "nRows": n,
        "files": n_files,
        "seconds": time.time() - t0,
        "backend": "numpy",
        "cached": False,
        "refined": refine_ab is not None,
    }


def _project_from_cache(
    job: _Job,
    anchor_xy: np.ndarray,
    k: int,
    cosine: bool,
    core: Any,
    waited: bool = False,
    cache: tuple[np.ndarray, np.ndarray, np.ndarray] | None = None,
    refine_ab: tuple[float, float] | None = None,
    seed: int = 0,
) -> dict[str, Any]:
    """Fast re-placement using cached nearest-anchor indices."""
    x = job.features
    n = len(x)
    # T2: detect output dims from anchor_xy length / nAnchors; default to 2.
    ndim = (
        int(anchor_xy.size // max(len(job.anchor_pos), 1)) if job.anchor_pos is not None and len(anchor_xy) > 0 else 2
    )
    if ndim not in (2, 3):
        ndim = 2
    anchor_xy = np.ascontiguousarray(anchor_xy, dtype=np.float32).reshape(-1, ndim)
    xy_all = np.empty((n, ndim), dtype=np.float32)
    xy_all[job.anchor_pos] = anchor_xy
    t0 = time.time()
    nbr_idx, nbr_sqd, non_anchor_pos = cache  # (u32, f32, i64) from nbr_caches

    job.set("projecting", 0.0, f"Placing {len(non_anchor_pos):,} rows from cache")
    if core is not None:
        # Use the Rust place_from_neighbors for parallel weighted-mean computation.
        ni = np.ascontiguousarray(nbr_idx, dtype=np.uint32)
        ns = np.ascontiguousarray(nbr_sqd, dtype=np.float32)
        placed = core.place_from_neighbors(ni, ns, anchor_xy)
        xy_all[non_anchor_pos] = placed
    else:
        placed = place_from_neighbors(nbr_idx, nbr_sqd, anchor_xy)
        xy_all[non_anchor_pos] = placed
    if refine_ab is not None:
        total = len(non_anchor_pos)

        def refine_progress(done: int) -> None:
            # Raises _Cancelled when the job is cancelled or superseded.
            job.set("projecting", 0.1 + 0.8 * done / max(total, 1), f"Refining placement {done:,}/{total:,} rows")

        xy_all[non_anchor_pos] = refine_placement(
            placed, nbr_idx, nbr_sqd, anchor_xy, *refine_ab, seed=seed, progress=refine_progress
        )
    job.set("projecting", 0.9, f"Writing {n:,} rows")

    n_files = 0
    offset = 0
    for chunk_size in _chunk_sizes(n):
        fstart = offset
        fstop = offset + chunk_size
        fname = f"xy_{n_files:04d}.f32"
        _write(job, fname, xy_all[fstart:fstop])
        job.add_output(kind="xy", file=fname, dtype="f32", shape=[fstop - fstart, ndim], offset=fstart)
        n_files += 1
        offset += chunk_size

    job.set("finishing", 1.0)
    job.xy = xy_all
    return {
        "nRows": n,
        "files": n_files,
        "seconds": time.time() - t0,
        "backend": "rust" if core else "numpy",
        "cached": True,
        "waitedForNeighbours": waited,
        "refined": refine_ab is not None,
    }


def _project_native(
    job: _Job,
    core: Any,
    anchors: np.ndarray,
    anchor_xy: np.ndarray,
    k: int,
    cosine: bool,
    seed: int,
    refine_ab: tuple[float, float] | None = None,
) -> dict[str, Any]:
    """Place rows with the Rust core: the same algorithm, multithreaded, with the GIL released."""
    x = job.features
    n = len(x)
    if not (x.dtype == np.float32 and x.flags.c_contiguous):
        x = np.ascontiguousarray(x, dtype=np.float32)
    job.set("indexing", 0.0, f"Indexing {len(anchors):,} anchors")
    index = core.Index(anchors, seed=seed, cosine=cosine)
    # T2: detect output dims from anchor_xy (2 or 3); Rust core now supports both.
    ndim = (
        int(anchor_xy.size // max(len(job.anchor_pos), 1)) if job.anchor_pos is not None and len(anchor_xy) > 0 else 2
    )
    if ndim not in (2, 3):
        ndim = 2
    anchor_xy = np.ascontiguousarray(anchor_xy, dtype=np.float32).reshape(-1, ndim)
    xy_all = np.empty((n, ndim), dtype=np.float32)
    xy_all[job.anchor_pos] = anchor_xy
    is_anchor = np.zeros(n, dtype=bool)
    is_anchor[job.anchor_pos] = True
    t0 = time.time()
    n_files = 0
    offset = 0
    for chunk_size in _chunk_sizes(n):
        fstart = offset
        fstop = offset + chunk_size
        rows = (np.flatnonzero(~is_anchor[fstart:fstop]) + fstart).astype(np.int64)

        def progress(done: int, fstart: int = fstart, fstop: int = fstop, total: int = len(rows)) -> None:
            e = fstart + (fstop - fstart) * done / max(total, 1)
            el = time.time() - t0
            eta = el / (e / n) * (1 - e / n) if e > 0 else 0
            # Raises _Cancelled when the job is cancelled or superseded; the core stops there.
            job.set("projecting", e / n, f"Placed {int(e):,}/{n:,} rows (≈{eta:.0f}s left)")

        if len(rows) and refine_ab is not None:
            # Refining needs each row's neighbors: search them, place, then refine.
            cancel_ev = getattr(threading.current_thread(), "atlas_cancel", threading.Event())
            q = np.ascontiguousarray(x[rows], dtype=np.float32)
            if cosine:
                q = q / np.maximum(np.linalg.norm(q, axis=1, keepdims=True), 1e-12)
            threads = max(1, getattr(core, "n_cpus", lambda: 1)() - 1)
            ii, dd = index.neighbors_u32(q, k, threads, cancel_ev.is_set)
            if cancel_ev.is_set():
                raise _Cancelled()
            placed = core.place_from_neighbors(ii, dd, anchor_xy)
            xy_all[rows] = refine_placement(
                placed, ii, dd, anchor_xy, *refine_ab, seed=seed + fstart, progress=lambda done, p=progress: p(done)
            )
        elif len(rows):
            core_ok = index.place(x, rows, anchor_xy, xy_all, k, progress=progress, block_rows=65_536)
            if not core_ok:
                raise _Cancelled()
        fname = f"xy_{n_files:04d}.f32"
        _write(job, fname, xy_all[fstart:fstop])
        job.add_output(kind="xy", file=fname, dtype="f32", shape=[fstop - fstart, ndim], offset=fstart)
        n_files += 1
        offset += chunk_size
    job.set("finishing", 1.0)
    job.xy = xy_all
    return {
        "nRows": n,
        "files": n_files,
        "seconds": time.time() - t0,
        "backend": "rust",
        "cached": False,
        "refined": refine_ab is not None,
    }


@_guard
def project(job_id: str, anchor_xy_path: str, opts_json: str = "{}") -> str:
    job = _get(job_id)
    opts = json.loads(opts_json)
    anchor_xy = np.fromfile(anchor_xy_path, dtype="<f4")
    job.run("project", lambda: _project_impl(job, anchor_xy, opts))
    return _json({"ok": True, "jobId": job.id})
