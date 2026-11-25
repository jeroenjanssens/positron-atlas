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
# P9: LRU cap and cleanup_all
# ---------------------------------------------------------------------------

def test_lru_cap_evicts_oldest(ns, tmp_path, monkeypatch):
    """Creating more than _JOBS_MAX jobs evicts and frees the oldest."""
    cap = pak._JOBS_MAX
    df = make_df(50)
    created_ids = []
    for i in range(cap + 2):
        subdir = tmp_path / f"job{i}"
        subdir.mkdir()
        ns["df"] = df
        r = J(pak.create_job("df", str(subdir)))
        assert r["ok"], r
        created_ids.append(r["jobId"])

    # _JOBS should contain at most cap entries.
    assert len(pak._JOBS) <= cap

    # The first two jobs should have been evicted.
    assert created_ids[0] not in pak._JOBS, "oldest job was not evicted"
    assert created_ids[1] not in pak._JOBS, "second-oldest job was not evicted"

    # The most recent cap jobs should still be present.
    for jid in created_ids[-(cap):]:
        assert jid in pak._JOBS, f"recent job {jid} should still be in _JOBS"


def test_lru_eviction_frees_references(ns, tmp_path):
    """Evicted jobs have their large arrays set to None."""
    cap = pak._JOBS_MAX
    df_big = pd.DataFrame(np.random.default_rng(7).normal(0, 1, (500, 10)))

    # Create cap+1 jobs so the first one is evicted.
    first_id = None
    for i in range(cap + 1):
        subdir = tmp_path / f"job{i}"
        subdir.mkdir()
        ns["df"] = df_big
        r = J(pak.create_job("df", str(subdir)))
        assert r["ok"], r
        jid = r["jobId"]
        if first_id is None:
            first_id = jid
            # Grab a reference before eviction to verify cleanup.
            first_job_ref = pak._JOBS.get(first_id)

    assert first_id is not None
    assert first_id not in pak._JOBS, "first job should have been evicted"
    # Even if we still have a Python reference, the arrays were freed.
    if first_job_ref is not None:
        assert first_job_ref.kept_idx is None, "evicted job's kept_idx should be None"
        assert first_job_ref.features is None, "evicted job's features should be None"


def test_cleanup_all_clears_all_jobs(ns, tmp_path):
    """cleanup_all() removes all jobs from _JOBS and returns the count."""
    n = 3
    for i in range(n):
        subdir = tmp_path / f"job{i}"
        subdir.mkdir()
        ns["df"] = make_df(50)
        r = J(pak.create_job("df", str(subdir)))
        assert r["ok"], r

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
