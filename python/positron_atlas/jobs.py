"""Background job management for the Positron Atlas kernel.

Defines the ``_Job`` class (one per open panel) and all job-lifecycle
functions: create_job, status, cancel, cleanup, cleanup_all.
"""
from __future__ import annotations

# --------------------------------------------------------------------------------------
# Jobs
# --------------------------------------------------------------------------------------


class _Cancelled(Exception):
    pass


class _Job:
    def __init__(self, name: str, frame: _Frame, job_dir: str):
        self.id = uuid.uuid4().hex[:12]
        self.name = name
        self.frame = frame
        self.shape_at_start = (frame.n_rows, frame.n_cols)
        self.dir = job_dir
        os.makedirs(job_dir, exist_ok=True)
        self.lock = threading.Lock()
        self.cancel_event = threading.Event()
        self.thread: threading.Thread | None = None
        self.generation = 0
        self.task = "idle"
        self.stage = "idle"
        self.progress = 0.0
        self.message = ""
        self.error: str | None = None
        self.result: dict[str, Any] = {}
        self.outputs: list[dict[str, Any]] = []
        self.started = time.time()
        self.last_access: float = time.monotonic()  # updated by _get(); used by eviction logic
        # Prepared state
        self.kept_idx: np.ndarray | None = None  # original row positions of kept rows
        self.features: np.ndarray | None = None  # kept x dims (float32)
        self.anchor_pos: np.ndarray | None = None  # positions into kept rows
        self.anchors: np.ndarray | None = None  # feature vectors of anchors (float32)
        self.xy: np.ndarray | None = None  # kept x 2 (after projection)
        # Neighbour caches (P1): keyed by (metric, k); each value is (nbr_idx u32, nbr_sqd f32, non_anchor_pos).
        # Euclidean is pre-computed by the background thread after prepare.
        # Cosine is computed on-the-fly on the first cosine project and stored here.
        self.nbr_caches: dict[tuple, tuple[np.ndarray, np.ndarray, np.ndarray]] = {}
        # Budget (MB) from prepare opts; used in project to cache cosine neighbours on-the-fly.
        self.nbr_cache_mb: int = 1024
        # P2: prepare_gen increments each time prepare succeeds, so project can detect staleness
        self.prepare_gen: int = 0
        # P2: separate background thread for the neighbours search.
        # Cancelled ONLY by the next prepare, cleanup, or explicit cancel — not by project/exact.
        self.nbr_cancel_event: threading.Event = threading.Event()  # starts set (nothing running)
        self.nbr_thread: threading.Thread | None = None
        # Set when the neighbours stage is complete (or skipped), so project can wait.
        self.nbr_done: threading.Event = threading.Event()
        self.nbr_done.set()  # starts set (no pending neighbours)
        self.nbr_error: str | None = None
        # B3: transform parameters stored after prepare so prepare_overlay can apply the same.
        self.feature_names: list[str] | None = None
        self.scale_mean: np.ndarray | None = None   # float32 means per feature column
        self.scale_inv: np.ndarray | None = None    # float32 1/std per feature column
        self.pca_mean: np.ndarray | None = None     # float32 PCA centering mean (None if no PCA)
        self.pca_comps: np.ndarray | None = None    # float32 k×d PCA component matrix (None if no PCA)
        self.overlays: dict[str, '_OverlayState'] = {}

    def _mine(self) -> bool:
        """True unless called from a superseded (orphaned) task thread."""
        gen = getattr(threading.current_thread(), "atlas_generation", None)
        return gen is None or gen == self.generation

    def set(self, stage: str | None = None, progress: float | None = None, message: str | None = None) -> None:
        # Each task thread checks its *own* cancel event: run() replaces self.cancel_event.
        ev = getattr(threading.current_thread(), "atlas_cancel", self.cancel_event)
        if ev.is_set() or not self._mine():
            raise _Cancelled()
        with self.lock:
            if stage is not None:
                self.stage = stage
            if progress is not None:
                self.progress = float(progress)
            if message is not None:
                self.message = message

    def path(self, fname: str) -> str:
        return os.path.join(self.dir, fname)

    def run(self, task: str, fn) -> None:
        if self.thread is not None and self.thread.is_alive():
            self.cancel_event.set()
            # Don't block the kernel on work that cannot be interrupted (e.g. umap-learn's
            # fit): after a short wait the old thread is orphaned and its results ignored.
            self.thread.join(timeout=2.0)
        self.cancel_event = threading.Event()
        self.generation += 1
        gen = self.generation
        ev = self.cancel_event
        with self.lock:
            self.task = task
            self.stage = "starting"
            self.progress = 0.0
            self.message = ""
            self.error = None
            self.result = {}
            self.outputs = []
            self.started = time.time()

        def target() -> None:
            me = threading.current_thread()
            me.atlas_cancel = ev  # type: ignore[attr-defined]
            me.atlas_generation = gen  # type: ignore[attr-defined]
            try:
                res = fn()
                outcome = ("done", res or {}, None)
            except _Cancelled:
                outcome = ("cancelled", {}, None)
            except Exception as e:  # noqa: BLE001
                outcome = ("error", {"traceback": traceback.format_exc()}, f"{type(e).__name__}: {e}")
            with self.lock:
                if gen != self.generation:
                    return  # superseded by a newer task
                self.stage, self.result, self.error = outcome
                if self.stage == "done":
                    self.progress = 1.0

        self.thread = threading.Thread(target=target, name=f"positron-atlas-{self.id}-{task}", daemon=True)
        self.thread.start()

    def add_output(self, **kw: Any) -> None:
        if not self._mine():
            raise _Cancelled()
        with self.lock:
            self.outputs.append(kw)

    def status(self) -> dict[str, Any]:
        with self.lock:
            return {
                "ok": True,
                "jobId": self.id,
                "task": self.task,
                "stage": self.stage,
                "progress": self.progress,
                "message": self.message,
                "error": self.error,
                "result": self.result,
                "outputs": list(self.outputs),
                "elapsed": time.time() - self.started,
                "stale": (self.frame.n_rows, self.frame.n_cols) != self.shape_at_start,
            }


def create_job(name: str, job_dir: str, opts_json: str = "{}") -> str:
    opts = json.loads(opts_json)
    max_lazy_rows = int(opts.get("maxLazyRows", 10_000_000))
    try:
        frame = _make_frame(_resolve(name), max_lazy_rows=max_lazy_rows)
    except Exception as e:  # noqa: BLE001
        return _json({"ok": False, "error": str(e)})
    job = _Job(name, frame, job_dir)
    _register_job(job)
    # Lets the extension verify that it sees the files the kernel writes.
    with open(job.path(".probe"), "w") as f:
        f.write(job.id)
    extra: dict[str, Any] = {}
    if getattr(frame, "was_lazy", False):
        extra["wasLazy"] = True
        extra["collectedRows"] = frame.collected_rows
    return _json({"ok": True, "jobId": job.id, **extra})


def _get(job_id: str) -> _Job:
    job = _JOBS.get(job_id)
    if job is None:
        raise _UnknownJobError(f"Unknown job {job_id}; the kernel may have restarted.")
    job.last_access = time.monotonic()
    return job


def _require_unchanged(job: "_Job") -> None:
    """Refuse to use prepared row positions when the DataFrame's shape changed since prepare."""
    if (job.frame.n_rows, job.frame.n_cols) != job.shape_at_start:
        raise RuntimeError("The DataFrame changed since Atlas loaded it. Click Reload to use the current data.")


class _UnknownJobError(LookupError):
    """Raised by ``_get()`` when a job id is not in ``_JOBS``.

    Carries ``code = "unknown_job"`` so the host can distinguish a missing
    job (panel reloaded, kernel restarted) from a generic kernel error.
    """
    code = "unknown_job"


def _guard(fn):
    def wrapper(*args, **kwargs):
        try:
            return fn(*args, **kwargs)
        except Exception as e:  # noqa: BLE001
            extra = {"code": e.code} if hasattr(e, "code") else {}
            return _json({"ok": False, "error": f"{type(e).__name__}: {e}", **extra})

    wrapper.__name__ = fn.__name__
    wrapper.__doc__ = fn.__doc__
    return wrapper


@_guard
def status(job_id: str) -> str:
    return _json(_get(job_id).status())


@_guard
def cancel(job_id: str) -> str:
    job = _get(job_id)
    job.cancel_event.set()
    job.nbr_cancel_event.set()  # explicit cancel also stops the neighbours background thread
    return _json({"ok": True})


def _free_job(job: "_Job") -> None:
    """Cancel background threads and release large arrays for a job."""
    job.cancel_event.set()
    job.nbr_cancel_event.set()
    job.features = None
    job.kept_idx = None
    job.anchors = None
    job.nbr_caches.clear()


def _register_job(job: "_Job") -> None:
    """Add *job* to ``_JOBS``.

    When more than ``_JOBS_MAX`` jobs exist, the oldest entries that have been
    idle for at least ``_JOBS_IDLE_EVICT_S`` seconds are freed.  Jobs touched
    recently are never evicted, so an open panel always keeps its job even if
    more than eight panels are open.
    """
    _JOBS[job.id] = job
    if len(_JOBS) <= _JOBS_MAX:
        return
    # Evict in age order, but only idle jobs beyond the cap.
    now = time.monotonic()
    to_evict = []
    for jid, jb in _JOBS.items():
        if jid == job.id:
            continue  # never evict the job we just added
        if now - jb.last_access >= _JOBS_IDLE_EVICT_S:
            to_evict.append(jid)
        if len(_JOBS) - len(to_evict) <= _JOBS_MAX:
            break
    for jid in to_evict:
        evicted = _JOBS.pop(jid, None)
        if evicted is not None:
            _free_job(evicted)


@_guard
def cleanup(job_id: str) -> str:
    job = _JOBS.pop(job_id, None)
    if job is not None:
        _free_job(job)
    return _json({"ok": True})


@_guard
def cleanup_all() -> str:
    """Cancel and free all jobs.

    Called by the host when the helper first loads so that memory from previous
    kernel sessions is released.  Safe to call at any time.

    Returns ``{"ok": true, "cleaned": <number of jobs freed>}``.
    """
    ids = list(_JOBS.keys())
    for jid in ids:
        job = _JOBS.pop(jid, None)
        if job is not None:
            _free_job(job)
    return _json({"ok": True, "cleaned": len(ids)})

