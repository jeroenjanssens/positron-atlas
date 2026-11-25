"""
Tests for W1-A polish/kernel items: B1, P9.

B1: hist_values_overlay used job.job_dir (AttributeError); fixed to job.path(fname).
P9: _JOBS capped at _JOBS_MAX; evicted jobs are freed; cleanup_all() clears everything.
"""

import json
import os
import time

import numpy as np
import pandas as pd
import pytest

import positron_atlas_kernel as pak


def J(s):
    return json.loads(s)


def wait(job_id, timeout=30):
    t0 = time.time()
    while time.time() - t0 < timeout:
        st = J(pak.status(job_id))
        if st["stage"] in ("done", "error", "cancelled"):
            return st
        time.sleep(0.01)
    raise TimeoutError(st)


@pytest.fixture
def ns(monkeypatch):
    space = {}
    monkeypatch.setattr(pak, "_user_ns", lambda: space)
    return space


@pytest.fixture(autouse=True)
def clean_jobs(monkeypatch):
    """Isolate _JOBS between tests: start with an empty dict and restore after."""
    import collections as _c
    original = pak._JOBS
    fresh: _c.OrderedDict = _c.OrderedDict()
    monkeypatch.setattr(pak, "_JOBS", fresh)
    yield fresh
    monkeypatch.setattr(pak, "_JOBS", original)


def make_df(n=200, d=6, seed=0):
    rng = np.random.default_rng(seed)
    x = rng.normal(0, 1, (n, d))
    df = pd.DataFrame({f"f{i}": x[:, i] for i in range(d)})
    df["val"] = np.arange(n, dtype=float)
    return df


def do_prepare(ns, tmp_path, df, name="df"):
    ns[name] = df
    r = J(pak.create_job(name, str(tmp_path)))
    assert r["ok"], r
    jid = r["jobId"]
    r2 = J(pak.prepare(jid, json.dumps({"features": list(range(df.shape[1] - 1)), "seed": 1})))
    assert r2["ok"], r2
    st = wait(jid)
    assert st["stage"] == "done", st
    return jid


# ---------------------------------------------------------------------------
# B1: hist_values_overlay
# ---------------------------------------------------------------------------

def test_hist_values_overlay_job_dir_bug_proof():
    """Prove the pre-fix code path: _Job has no 'job_dir' attribute (AttributeError)."""
    # This documents why the bug existed: _Job stores its path as 'dir', not 'job_dir'.
    import tempfile
    space = {}
    with tempfile.TemporaryDirectory() as tmp:
        monkeyns = {}

        class FakeAK:
            pass

        # Build a _Job without going through create_job (to avoid fixture complexity).
        job = pak._Job.__new__(pak._Job)
        job.id = "fakeid"
        job.dir = tmp
        assert not hasattr(job, "job_dir"), (
            "job.job_dir must not exist — this proves the pre-fix AttributeError"
        )


def test_hist_values_overlay_returns_ok(ns, tmp_path):
    """hist_values_overlay succeeds and writes a readable float32 file."""
    df = make_df()
    jid = do_prepare(ns, tmp_path, df)

    # Add an overlay.
    ns["ov"] = df.copy()
    r = J(pak.prepare_overlay(jid, "ov", "lay0"))
    assert r["ok"], r
    wait(jid)

    # 'val' column is index 6 (df has columns f0..f5 + val).
    val_col_idx = list(df.columns).index("val")
    result = J(pak.hist_values_overlay(jid, "lay0", val_col_idx))
    assert result["ok"], result.get("error")
    assert result["length"] == len(df)
    assert result["dtype"] == "f32"

    fpath = os.path.join(str(tmp_path), result["file"])
    assert os.path.exists(fpath), "float32 file not created"
    vals = np.fromfile(fpath, dtype="<f4")
    assert len(vals) == len(df)
    # Values should be [0, 1, 2, ..., 199] (the 'val' column).
    np.testing.assert_allclose(np.sort(vals), np.arange(len(df), dtype=np.float32), atol=1e-3)


def test_hist_values_overlay_unknown_layer(ns, tmp_path):
    """hist_values_overlay returns ok=False for an unknown layer id."""
    df = make_df()
    jid = do_prepare(ns, tmp_path, df)
    result = J(pak.hist_values_overlay(jid, "nonexistent", 0))
    assert not result["ok"]
    assert "error" in result


# ---------------------------------------------------------------------------
# P9: idle-time eviction, cleanup_all, unknown_job error code
# ---------------------------------------------------------------------------

def _make_jobs(ns, tmp_path, n, df=None):
    """Create n jobs and return their ids."""
    if df is None:
        df = make_df(50)
    ids = []
    for i in range(n):
        subdir = tmp_path / f"job{i}"
        subdir.mkdir()
        ns["df"] = df
        r = J(pak.create_job("df", str(subdir)))
        assert r["ok"], r
        ids.append(r["jobId"])
    return ids


def test_recently_used_job_not_evicted(ns, tmp_path):
    """A recently-touched job is never evicted, even with more than _JOBS_MAX jobs open.

    Failure on the OLD (hard-cap) implementation:
        assert 'recent_job_id' in pak._JOBS  → AssertionError (evicted)
    """
    cap = pak._JOBS_MAX
    # Create cap+2 jobs — all were accessed at ~the same time (recently).
    ids = _make_jobs(ns, tmp_path, cap + 2)
    # With the old hard-cap code, the first two would be unconditionally evicted.
    # With the new policy they are retained because they were accessed recently.
    for jid in ids:
        assert jid in pak._JOBS, (
            f"job {jid} was evicted even though it was accessed recently"
        )
    # We allow more than cap jobs when all are active.
    assert len(pak._JOBS) == cap + 2


def test_idle_job_beyond_cap_is_evicted(ns, tmp_path, monkeypatch):
    """An idle job (last_access more than _JOBS_IDLE_EVICT_S ago) beyond the cap is evicted.

    The clock is monkeypatched so we don't have to wait an hour.

    Failure without the idle-time guard (bare hard-cap code):
        The recently-used job would be evicted too — this test would still pass,
        but test_recently_used_job_not_evicted would fail, showing the regression.
    """
    cap = pak._JOBS_MAX
    # Create cap jobs, then back-date the first one to simulate it being idle for 2 h.
    ids = _make_jobs(ns, tmp_path, cap)
    old_job = pak._JOBS[ids[0]]
    old_job.last_access = time.monotonic() - pak._JOBS_IDLE_EVICT_S - 1

    # Grab a Python reference before the eviction to verify cleanup.
    old_job_ref = pak._JOBS.get(ids[0])

    # Adding one more job should trigger eviction of the idle job.
    extra_subdir = tmp_path / "extra"
    extra_subdir.mkdir()
    ns["df"] = make_df(50)
    r = J(pak.create_job("df", str(extra_subdir)))
    assert r["ok"], r
    new_id = r["jobId"]

    assert ids[0] not in pak._JOBS, "idle job beyond the cap should have been evicted"
    assert new_id in pak._JOBS, "newly created job should be present"

    # Verify the evicted job had its arrays freed.
    if old_job_ref is not None:
        assert old_job_ref.kept_idx is None, "evicted job's kept_idx should be None"
        assert old_job_ref.features is None, "evicted job's features should be None"


def test_missing_job_returns_unknown_job_code(ns, tmp_path):
    """Calling any kernel function on a non-existent job_id returns code='unknown_job'.

    Failure without the _UnknownJobError class: the error field would be a KeyError
    message but there would be no 'code' key in the response.
    """
    result = J(pak.status("no-such-job-id"))
    assert not result["ok"]
    assert result.get("code") == "unknown_job", (
        f"expected code='unknown_job', got: {result}"
    )
    # Also verify via cleanup (another guarded function).
    result2 = J(pak.cancel("no-such-job-id"))
    assert not result2["ok"]
    assert result2.get("code") == "unknown_job"


def test_cleanup_all_clears_all_jobs(ns, tmp_path):
    """cleanup_all() removes all jobs from _JOBS and returns the count."""
    n = 3
    ids = _make_jobs(ns, tmp_path, n)

    assert len(pak._JOBS) == n, f"expected {n} jobs, got {len(pak._JOBS)}"
    result = J(pak.cleanup_all())
    assert result["ok"]
    assert result["cleaned"] == n
    assert len(pak._JOBS) == 0, "_JOBS should be empty after cleanup_all"


def test_cleanup_all_signature():
    """cleanup_all takes no arguments and returns a JSON string."""
    # The @_guard wrapper preserves the __name__.
    assert pak.cleanup_all.__name__ == "cleanup_all"
    # Calling with no arguments must succeed and return valid JSON.
    result = J(pak.cleanup_all())
    assert result["ok"]
    # 'cleaned' must be a non-negative integer.
    assert isinstance(result["cleaned"], int)
    assert result["cleaned"] >= 0
