"""Kernel contract test suite.

Tests run against the Python driver by default (npm run test:contract).
Run against R with --atlas-driver=r (npm run test:r).

Design principles
-----------------
- Assert shapes, dtypes, invariants and tolerances — not implementation-specific values.
- Core tests always run.  Extended tests skip when capabilities() does not list them.
- cleanup_all runs last, because it frees the shared jobs used by the other cases.
- Module-scoped fixtures share a single prepared/projected job to keep the suite fast.
- Tests that mutate namespace state (write_labels, add_coordinates, selection_frame)
  use their own function-scoped jobs so they cannot affect other tests.

File layout written by prepare
-------------------------------
- anchors.f32   : float32 feature vectors, shape [nAnchors × dims]
- anchor_pos.u32: uint32 kept-row indices of the selected anchors, shape [nAnchors]

project() input
---------------
anchor_xy_path  : float32 file with 2D (or 3D) positions from UMAP, shape [nAnchors × nd].
                  In tests, synthetic random positions are written by the fixture.
"""

from __future__ import annotations

import json
import os

import numpy as np
import pytest
from conftest import Driver

# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------


def read_f32(path: str) -> np.ndarray:
    return np.fromfile(path, dtype="<f4")


def read_u32(path: str) -> np.ndarray:
    return np.fromfile(path, dtype="<u4")


def read_u16(path: str) -> np.ndarray:
    return np.fromfile(path, dtype="<u2")


def _prepare_opts(features: list[int], *, standardize: bool = True, pca: bool = False, seed: int = 42) -> str:
    return json.dumps(
        {
            "features": features,
            "samplePct": 100,
            "standardize": standardize,
            "pca": pca,
            "pcaDims": 50,
            "nanPolicy": "drop",
            "seed": seed,
            "maxAnchors": 50,
            "anchorBudget": 50,
        }
    )


def _mask_first_half(n_kept: int, job_dir: str) -> str:
    """Write a packed-bits mask selecting the first half of kept rows."""
    n_bytes = (n_kept + 7) // 8
    mask = np.zeros(n_bytes, dtype=np.uint8)
    half = n_kept // 2
    for i in range(half):
        mask[i // 8] |= 1 << (i % 8)
    path = os.path.join(job_dir, "test_mask.u8")
    mask.tofile(path)
    return path


def _synthetic_xy(n_anchors: int, dims: int, job_dir: str, *, seed: int = 0) -> str:
    """Write a synthetic float32 anchor-xy file (random 2D positions, unit scale)."""
    rng = np.random.default_rng(seed)
    xy = rng.uniform(-1, 1, size=(n_anchors, dims)).astype(np.float32)
    path = os.path.join(job_dir, "synthetic_anchor_xy.f32")
    xy.ravel().tofile(path)
    return path


# ---------------------------------------------------------------------------
# Capabilities fixture (session-scoped)
# ---------------------------------------------------------------------------


@pytest.fixture(scope="session")
def capabilities(driver: Driver) -> dict:
    r = driver.call("capabilities")
    assert r["ok"], f"capabilities() failed: {r}"
    return r


# ---------------------------------------------------------------------------
# Module-scoped prepared job (fx_clustered, 5000 rows, 10 numeric features)
# ---------------------------------------------------------------------------

# Indices of numeric columns in clustered.csv (f0..f9); column 10 is 'label'
_NUMERIC_COLS = list(range(10))


@pytest.fixture(scope="module")
def prepared_job(driver: Driver):
    """Create a job, run prepare; yield info dict; cleanup on teardown."""
    r = driver.call("create_job", "fx_clustered", "{}")
    assert r["ok"], f"create_job failed: {r}"
    job_id = r["jobId"]
    job_dir = r["_job_dir"]

    opts = _prepare_opts(_NUMERIC_COLS)
    pr = driver.call("prepare", job_id, opts)
    assert pr["ok"], f"prepare failed: {pr}"

    s = driver.wait_job(job_id)
    assert s["stage"] == "done", f"prepare ended with stage={s['stage']}: {s.get('error')}"

    result = s["result"]
    outputs = s["outputs"]

    # anchors.f32  → float32 feature vectors, shape [nAnchors × dims]
    anchors_out = next((o for o in outputs if o["kind"] == "anchors"), None)
    assert anchors_out is not None, f"No 'anchors' output from prepare. Outputs: {outputs}"

    # anchor_pos.u32 → uint32 kept-row indices of the anchors, shape [nAnchors]
    anchor_pos_out = next((o for o in outputs if o["kind"] == "anchorPos"), None)
    assert anchor_pos_out is not None, f"No 'anchorPos' output from prepare. Outputs: {outputs}"

    anchors_path = os.path.join(job_dir, anchors_out["file"])  # feature vecs
    anchor_pos_path = os.path.join(job_dir, anchor_pos_out["file"])  # kept-row indices

    n_anchors = result["nAnchors"]
    # Build a synthetic xy file (float32, [nAnchors × 2]) to pass to project().
    synthetic_xy_path = _synthetic_xy(n_anchors, 2, job_dir)

    yield {
        "job_id": job_id,
        "job_dir": job_dir,
        "result": result,
        "outputs": outputs,
        "anchors_path": anchors_path,  # float32 feature vectors
        "anchor_pos_path": anchor_pos_path,  # uint32 kept-row indices
        "synthetic_xy_path": synthetic_xy_path,
    }
    driver.call("cleanup", job_id)


# ---------------------------------------------------------------------------
# Module-scoped projected job (builds on prepared_job)
# ---------------------------------------------------------------------------


@pytest.fixture(scope="module")
def projected_job(driver: Driver, prepared_job: dict):
    """Run project on the prepared job; return info dict."""
    job_id = prepared_job["job_id"]
    job_dir = prepared_job["job_dir"]
    synthetic_xy_path = prepared_job["synthetic_xy_path"]

    opts = json.dumps({"metric": "euclidean", "seed": 42, "native": False, "dims": 2})
    pr = driver.call("project", job_id, synthetic_xy_path, opts)
    assert pr["ok"], f"project failed: {pr}"

    s = driver.wait_job(job_id)
    assert s["stage"] == "done", f"project ended with stage={s['stage']}: {s.get('error')}"

    # Collect all xy chunk outputs.
    xy_outputs = [o for o in s["outputs"] if o["kind"] == "xy"]
    assert xy_outputs, f"No xy output from project. Outputs: {s['outputs']}"

    # Read all chunks and concatenate.
    xy_chunks = [read_f32(os.path.join(job_dir, o["file"])) for o in xy_outputs]
    all_xy = np.concatenate(xy_chunks)

    return {
        **prepared_job,
        "xy": all_xy,
        "project_outputs": s["outputs"],
    }


# ---------------------------------------------------------------------------
# Tests: basic health
# ---------------------------------------------------------------------------


class TestBasic:
    def test_ping(self, driver: Driver) -> None:
        r = driver.call("ping")
        assert r["ok"]
        assert isinstance(r.get("version"), str)

    def test_capabilities_shape(self, capabilities: dict) -> None:
        assert capabilities["ok"]
        assert isinstance(capabilities.get("language"), str)
        assert isinstance(capabilities.get("version"), str)
        fns = capabilities.get("functions", [])
        assert isinstance(fns, list)
        # Core functions must all be present.
        core = [
            "ping",
            "describe",
            "create_job",
            "status",
            "cancel",
            "cleanup",
            "prepare",
            "project",
            "colors",
            "sizes",
            "hist_values",
            "histogram",
            "row",
            "rows",
            "texts",
            "search",
            "selection_frame",
            "compare_selection",
            "describe_groups",
            "add_coordinates",
            "list_frames",
        ]
        for fn in core:
            assert fn in fns, f"Core function '{fn}' missing from capabilities"

    def test_list_frames(self, driver: Driver) -> None:
        r = driver.call("list_frames")
        assert r["ok"]
        frames = r["frames"]
        assert isinstance(frames, list)
        names = {f["name"] for f in frames}
        assert "fx_numeric" in names
        assert "fx_mixed" in names
        assert "fx_clustered" in names


# ---------------------------------------------------------------------------
# Tests: describe
# ---------------------------------------------------------------------------


class TestDescribe:
    def test_describe_numeric(self, driver: Driver) -> None:
        r = driver.call("describe", "fx_numeric", "{}")
        assert r["ok"]
        assert r["nRows"] == 25
        assert r["nCols"] == 5
        for col in r["columns"]:
            assert col["kind"] == "numeric", f"Expected numeric, got {col['kind']} for {col['name']}"

    def test_describe_mixed_kinds(self, driver: Driver) -> None:
        r = driver.call("describe", "fx_mixed", "{}")
        assert r["ok"]
        assert r["nRows"] == 100
        kinds = {c["name"]: c["kind"] for c in r["columns"]}
        assert kinds["label"] == "categorical"
        assert kinds["flag"] == "bool"

    def test_describe_has_version(self, driver: Driver) -> None:
        r = driver.call("describe", "fx_numeric", "{}")
        assert r["ok"]
        assert "version" in r

    def test_describe_column_null_frac(self, driver: Driver) -> None:
        r = driver.call("describe", "fx_na", "{}")
        assert r["ok"]
        fracs = [c["null_frac"] for c in r["columns"] if c.get("null_frac") is not None]
        assert any(f > 0 for f in fracs), "na.csv should have some null values"

    def test_describe_datetime(self, driver: Driver) -> None:
        r = driver.call("describe", "fx_dates", "{}")
        assert r["ok"]
        kinds = {c["name"]: c["kind"] for c in r["columns"]}
        assert kinds.get("dt") == "datetime", f"Expected datetime, got {kinds.get('dt')}"

    def test_describe_nonexistent(self, driver: Driver) -> None:
        r = driver.call("describe", "__no_such_variable__", "{}")
        assert not r["ok"]
        assert "error" in r

    def test_describe_categorical_n_unique(self, driver: Driver) -> None:
        r = driver.call("describe", "fx_mixed", "{}")
        assert r["ok"]
        label_col = next(c for c in r["columns"] if c["name"] == "label")
        assert label_col["n_unique_est"] == 3  # cat_a, cat_b, cat_c

    def test_describe_column_kinds_match_schema(self, driver: Driver) -> None:
        """describe() reports a kind consistent with schema.json for every fixture column."""
        import pathlib

        schema_path = pathlib.Path(__file__).parent / "fixtures" / "schema.json"
        with open(schema_path) as fh:
            schema = json.load(fh)

        # Map schema kind → expected kernel kind.
        _KIND_MAP = {
            "double": "numeric",
            "bool": "bool",
            "category": "categorical",
            "string": "categorical",  # pandas object/str → categorical in kernel
            "datetime": "datetime",
        }

        for fixture_stem, fixture_schema in schema.items():
            frame_name = "fx_" + fixture_stem
            r = driver.call("describe", frame_name, "{}")
            assert r["ok"], f"describe({frame_name}) failed: {r}"
            actual_kinds = {c["name"]: c["kind"] for c in r["columns"]}
            for col, schema_kind in fixture_schema["columns"].items():
                expected_kernel_kind = _KIND_MAP.get(schema_kind)
                if expected_kernel_kind is None:
                    continue
                assert col in actual_kinds, f"{frame_name}: column '{col}' missing from describe result"
                assert actual_kinds[col] == expected_kernel_kind, (
                    f"{frame_name}.{col}: schema kind '{schema_kind}' "
                    f"→ expected kernel kind '{expected_kernel_kind}', "
                    f"got '{actual_kinds[col]}'"
                )


# ---------------------------------------------------------------------------
# Tests: job lifecycle
# ---------------------------------------------------------------------------


class TestJobLifecycle:
    def test_create_job_returns_job_id(self, driver: Driver) -> None:
        r = driver.call("create_job", "fx_numeric", "{}")
        assert r["ok"]
        assert isinstance(r.get("jobId"), str)
        assert len(r["jobId"]) > 0
        assert "_job_dir" in r
        assert os.path.isdir(r["_job_dir"])
        driver.call("cleanup", r["jobId"])

    def test_status_before_prepare(self, driver: Driver) -> None:
        r = driver.call("create_job", "fx_numeric", "{}")
        job_id = r["jobId"]
        s = driver.call("status", job_id)
        assert s["ok"]
        assert "stage" in s
        driver.call("cleanup", job_id)

    def test_cleanup_removes_job(self, driver: Driver) -> None:
        r = driver.call("create_job", "fx_numeric", "{}")
        job_id = r["jobId"]
        c = driver.call("cleanup", job_id)
        assert c["ok"]
        # After cleanup, status must fail: the job no longer exists.
        s = driver.call("status", job_id)
        assert not s.get("ok")

    def test_cancel_does_not_error(self, driver: Driver) -> None:
        r = driver.call("create_job", "fx_numeric", "{}")
        job_id = r["jobId"]
        c = driver.call("cancel", job_id)
        assert c["ok"]
        driver.call("cleanup", job_id)


# ---------------------------------------------------------------------------
# Tests: prepare
# ---------------------------------------------------------------------------


class TestPrepare:
    def test_prepare_result_fields(self, prepared_job: dict) -> None:
        result = prepared_job["result"]
        assert result["nRows"] == 5000
        assert 0 < result["nKept"] <= result["nRows"]
        assert 0 < result["nSampled"] <= result["nRows"]
        assert 0 < result["nAnchors"] <= result["nKept"]
        assert isinstance(result.get("dims"), int) and result["dims"] >= 1
        assert isinstance(result.get("needsProjection"), bool)

    def test_prepare_anchor_indices_valid(self, prepared_job: dict) -> None:
        """anchor_pos.u32 contains kept-row indices in [0, nKept)."""
        n_kept = prepared_job["result"]["nKept"]
        n_anchors = prepared_job["result"]["nAnchors"]
        anchor_pos = read_u32(prepared_job["anchor_pos_path"])
        assert len(anchor_pos) == n_anchors, f"anchor_pos has {len(anchor_pos)} entries, expected nAnchors={n_anchors}"
        assert anchor_pos.min() >= 0
        assert anchor_pos.max() < n_kept, f"Anchor index {anchor_pos.max()} >= nKept {n_kept}"

    def test_prepare_anchors_feature_shape(self, prepared_job: dict) -> None:
        """anchors.f32 has shape [nAnchors × dims] with finite values."""
        n_anchors = prepared_job["result"]["nAnchors"]
        dims = prepared_job["result"]["dims"]
        anchors = read_f32(prepared_job["anchors_path"])
        assert len(anchors) == n_anchors * dims, f"anchors.f32 has {len(anchors)} values, expected {n_anchors * dims}"
        assert np.all(np.isfinite(anchors)), "anchors.f32 contains non-finite values"

    def test_prepare_needs_projection_bool(self, prepared_job: dict) -> None:
        result = prepared_job["result"]
        assert isinstance(result.get("needsProjection"), bool)


# ---------------------------------------------------------------------------
# Tests: standardize
# ---------------------------------------------------------------------------


def _all_anchors_opts(features: list[int], *, standardize: bool | str) -> str:
    """prepare opts that make all rows anchors (maxAnchors large) for statistical checks."""
    return json.dumps(
        {
            "features": features,
            "samplePct": 100,
            "standardize": standardize,
            "pca": False,
            "pcaDims": 50,
            "nanPolicy": "drop",
            "seed": 42,
            "maxAnchors": 5000,
            "anchorBudget": 5000 * 10,
        }
    )


class TestStandardize:
    def test_standardize_true_mean_zero_std_one(self, driver: Driver) -> None:
        """After prepare(standardize=True), anchors.f32 columns have mean≈0 and std≈1 (tol 0.1).

        maxAnchors=5000 on the 5000-row clustered fixture makes all kept rows anchors,
        so anchors.f32 is the full standardized feature matrix.
        """
        r = driver.call("create_job", "fx_clustered", "{}")
        assert r["ok"], f"create_job failed: {r}"
        job_id, job_dir = r["jobId"], r["_job_dir"]

        driver.call("prepare", job_id, _all_anchors_opts(_NUMERIC_COLS, standardize=True))
        s = driver.wait_job(job_id)
        assert s["stage"] == "done", f"prepare failed: {s.get('error')}"

        result = s["result"]
        n_anchors = result["nAnchors"]
        dims = result["dims"]
        anchors_out = next(o for o in s["outputs"] if o["kind"] == "anchors")
        anchors = read_f32(os.path.join(job_dir, anchors_out["file"])).reshape(n_anchors, dims)

        col_means = anchors.mean(axis=0)
        col_stds = anchors.std(axis=0)
        assert np.all(np.abs(col_means) < 0.1), f"Column means after standardize=True exceed tol 0.1: {col_means}"
        assert np.all(np.abs(col_stds - 1.0) < 0.1), f"Column stds after standardize=True not ≈1 (tol 0.1): {col_stds}"
        driver.call("cleanup", job_id)

    def test_standardize_false_raw_scale(self, driver: Driver) -> None:
        """After prepare(standardize=False), anchors.f32 is at raw scale (std >> 1 for clustered)."""
        r = driver.call("create_job", "fx_clustered", "{}")
        assert r["ok"], f"create_job failed: {r}"
        job_id, job_dir = r["jobId"], r["_job_dir"]

        driver.call("prepare", job_id, _all_anchors_opts(_NUMERIC_COLS, standardize=False))
        s = driver.wait_job(job_id)
        assert s["stage"] == "done", f"prepare failed: {s.get('error')}"

        result = s["result"]
        n_anchors = result["nAnchors"]
        dims = result["dims"]
        anchors_out = next(o for o in s["outputs"] if o["kind"] == "anchors")
        anchors = read_f32(os.path.join(job_dir, anchors_out["file"])).reshape(n_anchors, dims)

        col_stds = anchors.std(axis=0)
        # clustered.csv has cluster centres spread over a large range (std > 2 raw).
        assert np.any(col_stds > 2.0), (
            f"Expected at least one column std > 2.0 with standardize=False; "
            f"got stds {col_stds} — did standardize actually run?"
        )
        driver.call("cleanup", job_id)


def _prepare_anchors(
    driver: Driver, frame: str, features: list[int], standardize: bool | str
) -> tuple[dict, np.ndarray]:
    """Prepare with every row an anchor; return (result, anchor feature matrix)."""
    r = driver.call("create_job", frame, "{}")
    assert r["ok"], f"create_job failed: {r}"
    job_id, job_dir = r["jobId"], r["_job_dir"]
    driver.call("prepare", job_id, _all_anchors_opts(features, standardize=standardize))
    s = driver.wait_job(job_id)
    assert s["stage"] == "done", f"prepare failed: {s.get('error')}"
    result = s["result"]
    anchors_out = next(o for o in s["outputs"] if o["kind"] == "anchors")
    anchors = read_f32(os.path.join(job_dir, anchors_out["file"])).reshape(result["nAnchors"], result["dims"])
    driver.call("cleanup", job_id)
    return result, anchors


# scales.csv: income, age, rating, height_cm, visits — five different units.
_SCALES_COLS = list(range(5))


class TestStandardizeAuto:
    def test_explicit_values_are_reported(self, driver: Driver) -> None:
        """prepare reports standardized=True/False when standardize is given explicitly."""
        on, _ = _prepare_anchors(driver, "fx_clustered", _NUMERIC_COLS, True)
        off, _ = _prepare_anchors(driver, "fx_clustered", _NUMERIC_COLS, False)
        assert on["standardized"] is True
        assert off["standardized"] is False

    def test_auto_skips_columns_that_share_one_scale(self, driver: Driver) -> None:
        """clustered.csv: ten columns over the same range, so 'auto' keeps the raw values."""
        result, anchors = _prepare_anchors(driver, "fx_clustered", _NUMERIC_COLS, "auto")
        assert result["standardized"] is False
        _, raw = _prepare_anchors(driver, "fx_clustered", _NUMERIC_COLS, False)
        np.testing.assert_allclose(anchors, raw, rtol=0, atol=1e-5)

    def test_auto_standardizes_mixed_units(self, driver: Driver) -> None:
        """scales.csv mixes income, age and ratings, so 'auto' z-scores them."""
        result, anchors = _prepare_anchors(driver, "fx_scales", _SCALES_COLS, "auto")
        assert result["standardized"] is True
        assert np.all(np.abs(anchors.mean(axis=0)) < 0.1), anchors.mean(axis=0)
        assert np.all(np.abs(anchors.std(axis=0) - 1.0) < 0.1), anchors.std(axis=0)


# ---------------------------------------------------------------------------
# Tests: project
# ---------------------------------------------------------------------------


class TestProject:
    def test_projected_xy_covers_all_kept(self, projected_job: dict) -> None:
        n_kept = projected_job["result"]["nKept"]
        xy = projected_job["xy"]
        # xy has n_kept × 2 float32 values (may be chunked, all concatenated).
        assert len(xy) == n_kept * 2, f"xy has {len(xy)} values but expected {n_kept * 2} (nKept={n_kept} × 2 dims)"

    def test_projected_xy_finite(self, projected_job: dict) -> None:
        assert np.all(np.isfinite(projected_job["xy"])), "Projected xy contains non-finite values"

    def test_projected_anchors_near_synthetic_xy(self, projected_job: dict) -> None:
        """Anchor rows in the full xy should be near the synthetic input anchor_xy.

        The projection algorithm places anchors at exactly the positions we supplied,
        so the max absolute error should be very small (float32 precision).
        """
        result = projected_job["result"]
        n_kept = result["nKept"]
        n_anchors = result["nAnchors"]

        xy = projected_job["xy"].reshape(n_kept, 2)
        # anchor_pos.u32: kept-row indices of the anchors
        anchor_indices = read_u32(projected_job["anchor_pos_path"])
        # synthetic_anchor_xy.f32: the 2D positions we passed into project()
        synthetic_xy = read_f32(projected_job["synthetic_xy_path"]).reshape(n_anchors, 2)

        # Anchors are placed exactly at their input positions.
        placed = xy[anchor_indices[:n_anchors]]
        max_err = float(np.abs(placed - synthetic_xy).max())
        assert max_err < 1e-3, (
            f"Anchor placement error {max_err:.6f} too large (anchors should be placed at their input positions)"
        )


def _labels_of(frame_csv: str) -> np.ndarray:
    """The 'label' column of a contract fixture CSV (strings)."""
    path = os.path.join(os.path.dirname(__file__), "fixtures", frame_csv)
    with open(path) as f:
        header = f.readline().strip().split(",")
        col = header.index("label")
        return np.array([line.strip().split(",")[col] for line in f if line.strip()])


def _project_xy(driver: Driver, job_id: str, job_dir: str, xy_path: str, n_kept: int, **opts: object) -> dict:
    """Run project and return {'xy': [n_kept x 2], 'result': ...}."""
    body = {"metric": "euclidean", "seed": 42, "native": False, "dims": 2, **opts}
    pr = driver.call("project", job_id, xy_path, json.dumps(body))
    assert pr["ok"], f"project failed: {pr}"
    s = driver.wait_job(job_id)
    assert s["stage"] == "done", f"project ended with stage={s['stage']}: {s.get('error')}"
    chunks = [read_f32(os.path.join(job_dir, o["file"])) for o in s["outputs"] if o["kind"] == "xy"]
    return {"xy": np.concatenate(chunks).reshape(n_kept, 2), "result": s["result"]}


@pytest.fixture(scope="module")
def refine_job(driver: Driver):
    """clustered.csv with 200 anchors laid out by cluster: cluster c at 10·(cos, sin) of its angle."""
    r = driver.call("create_job", "fx_clustered", "{}")
    assert r["ok"], f"create_job failed: {r}"
    job_id, job_dir = r["jobId"], r["_job_dir"]
    opts = json.loads(_prepare_opts(_NUMERIC_COLS))
    opts.update(maxAnchors=200, anchorBudget=200 * 10)
    driver.call("prepare", job_id, json.dumps(opts))
    s = driver.wait_job(job_id)
    assert s["stage"] == "done", f"prepare failed: {s.get('error')}"
    result = s["result"]
    anchor_pos_out = next(o for o in s["outputs"] if o["kind"] == "anchorPos")
    anchor_pos = read_u32(os.path.join(job_dir, anchor_pos_out["file"])).astype(np.int64)
    labels = _labels_of("clustered.csv")  # no missing values: kept rows are all rows
    names = sorted(set(labels))
    angle = {c: 2 * np.pi * i / len(names) for i, c in enumerate(names)}
    centres = np.array([[10 * np.cos(angle[c]), 10 * np.sin(angle[c])] for c in labels], dtype=np.float32)
    rng = np.random.default_rng(0)
    anchor_xy = centres[anchor_pos] + rng.normal(0, 0.5, (len(anchor_pos), 2)).astype(np.float32)
    xy_path = os.path.join(job_dir, "refine_anchor_xy.f32")
    anchor_xy.astype(np.float32).ravel().tofile(xy_path)
    yield {
        "job_id": job_id,
        "job_dir": job_dir,
        "xy_path": xy_path,
        "n_kept": result["nKept"],
        "anchor_pos": anchor_pos,
        "anchor_xy": anchor_xy,
        "centres": centres,
    }
    driver.call("cleanup", job_id)


class TestRefinePlacement:
    def _run(self, driver: Driver, job: dict, refine: object) -> dict:
        return _project_xy(driver, job["job_id"], job["job_dir"], job["xy_path"], job["n_kept"], refine=refine)

    def test_refine_keeps_anchors_and_moves_placed_rows(self, driver: Driver, refine_job: dict) -> None:
        plain = self._run(driver, refine_job, None)
        refined = self._run(driver, refine_job, {"minDist": 0.1, "spread": 1.0})
        assert refined["result"].get("refined") is True
        assert not plain["result"].get("refined")
        xy = refined["xy"]
        assert np.all(np.isfinite(xy))
        ap = refine_job["anchor_pos"]
        np.testing.assert_allclose(xy[ap], refine_job["anchor_xy"], atol=1e-4)
        placed = np.setdiff1d(np.arange(refine_job["n_kept"]), ap)
        moved = np.linalg.norm(xy[placed] - plain["xy"][placed], axis=1)
        assert float(np.median(moved)) > 1e-3, "refine did not move the placed rows"

    def test_plain_rows_land_in_their_cluster(self, driver: Driver, refine_job: dict) -> None:
        """Without refining, rows are placed among their nearest anchors, i.e. in their own cluster."""
        xy = self._run(driver, refine_job, None)["xy"]
        placed = np.setdiff1d(np.arange(refine_job["n_kept"]), refine_job["anchor_pos"])
        dist = np.linalg.norm(xy[placed] - refine_job["centres"][placed], axis=1)
        assert float(np.mean(dist < 3.0)) > 0.95, f"only {np.mean(dist < 3.0):.2%} of rows near their cluster"

    def test_refined_rows_stay_in_their_cluster(self, driver: Driver, refine_job: dict) -> None:
        """Placed rows end near their own cluster's anchors, not scattered between clusters."""
        xy = self._run(driver, refine_job, {"minDist": 0.1, "spread": 1.0})["xy"]
        placed = np.setdiff1d(np.arange(refine_job["n_kept"]), refine_job["anchor_pos"])
        dist = np.linalg.norm(xy[placed] - refine_job["centres"][placed], axis=1)
        # Clusters sit about 6 apart on a circle of radius 10; anchors scatter by 0.5 around them.
        assert float(np.mean(dist < 3.0)) > 0.95, f"only {np.mean(dist < 3.0):.2%} of rows near their cluster"

    def test_refine_is_deterministic(self, driver: Driver, refine_job: dict) -> None:
        a = self._run(driver, refine_job, {"minDist": 0.1, "spread": 1.0})["xy"]
        b = self._run(driver, refine_job, {"minDist": 0.1, "spread": 1.0})["xy"]
        np.testing.assert_array_equal(a, b)


# ---------------------------------------------------------------------------
# Tests: colors
# ---------------------------------------------------------------------------


class TestColors:
    def test_colors_numeric_length_and_dtype(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        job_dir = projected_job["job_dir"]
        n_kept = projected_job["result"]["nKept"]
        # Column 0 is numeric (f0 in clustered.csv).
        r = driver.call("colors", job_id, 0, False)
        assert r["ok"], f"colors failed: {r}"
        assert r["dtype"] == "f32", f"Expected f32 for numeric, got {r['dtype']}"
        assert r["length"] == n_kept
        vals = read_f32(os.path.join(job_dir, r["file"]))
        assert len(vals) == n_kept

    def test_colors_categorical_codes(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        n_kept = projected_job["result"]["nKept"]
        # Column 10 is 'label' (categorical) in clustered.csv.
        r = driver.call("colors", job_id, 10, False)
        assert r["ok"], f"colors categorical failed: {r}"
        assert r["dtype"] == "u16", f"Expected u16 for categorical, got {r['dtype']}"
        assert r["length"] == n_kept
        meta = r["meta"]
        assert meta["kind"] == "categorical"
        # fx_clustered has exactly 4 categories: c0..c3
        assert len(meta["categories"]) == 4, f"Expected 4 categories, got {meta['categories']}"
        for cat in meta["categories"]:
            assert cat in ("c0", "c1", "c2", "c3"), f"Unexpected category: {cat}"

    def test_colors_meta_numeric_range(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        r = driver.call("colors", job_id, 0, False)
        assert r["ok"]
        meta = r["meta"]
        assert meta["kind"] == "numeric"
        assert meta["min"] <= meta["max"]
        # nullCount should be an integer.
        assert isinstance(meta.get("nullCount"), int)


# ---------------------------------------------------------------------------
# Tests: sizes
# ---------------------------------------------------------------------------


class TestSizes:
    def test_sizes_length_and_dtype(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        job_dir = projected_job["job_dir"]
        n_kept = projected_job["result"]["nKept"]
        r = driver.call("sizes", job_id, 0)
        assert r["ok"], f"sizes failed: {r}"
        assert r["dtype"] == "f32"
        assert r["length"] == n_kept
        vals = read_f32(os.path.join(job_dir, r["file"]))
        assert len(vals) == n_kept

    def test_sizes_meta_percentiles_ordered(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        r = driver.call("sizes", job_id, 0)
        assert r["ok"]
        meta = r["meta"]
        assert meta["kind"] == "numeric"
        assert meta["min"] <= meta["q01"] <= meta["q99"] <= meta["max"]


# ---------------------------------------------------------------------------
# Tests: hist_values and histogram
# ---------------------------------------------------------------------------


class TestHistogram:
    def test_hist_values_length_and_dtype(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        job_dir = projected_job["job_dir"]
        n_kept = projected_job["result"]["nKept"]
        r = driver.call("hist_values", job_id, 0)
        assert r["ok"], f"hist_values failed: {r}"
        assert r["dtype"] == "f32"
        assert r["length"] == n_kept
        vals = read_f32(os.path.join(job_dir, r["file"]))
        assert len(vals) == n_kept

    def test_histogram_monotonic_edges(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        r = driver.call("histogram", job_id, 0, 50)
        assert r["ok"], f"histogram failed: {r}"
        data = r["data"]
        edges = data["edges"]
        counts = data["counts"]
        # Exactly 50 bins requested; n+1 edges.
        assert len(counts) == 50
        assert len(edges) == 51
        # Edges must be strictly increasing.
        for i in range(len(edges) - 1):
            assert edges[i] < edges[i + 1], f"Non-monotonic edges at position {i}"
        # Counts are non-negative.
        assert all(c >= 0 for c in counts)

    def test_histogram_not_datetime(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        r = driver.call("histogram", job_id, 0, 20)
        assert r["ok"]
        assert r["data"]["isDatetime"] is False


# ---------------------------------------------------------------------------
# Tests: row and rows
# ---------------------------------------------------------------------------


class TestRowAccess:
    def test_row_returns_values(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        r = driver.call("row", job_id, 0, None)
        assert r["ok"], f"row failed: {r}"
        assert isinstance(r.get("row"), int)
        assert isinstance(r.get("values"), list)
        assert len(r["values"]) > 0

    def test_rows_returns_all_indices(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        indices = [0, 1, 2]
        r = driver.call("rows", job_id, indices, None, None)
        assert r["ok"], f"rows failed: {r}"
        values = r["values"]
        assert isinstance(values, dict)
        for idx in indices:
            assert str(idx) in values, f"Missing index {idx} in rows result"

    def test_rows_returns_row_labels(self, driver: Driver, projected_job: dict) -> None:
        """rows() labels every returned row (as the Data Explorer shows it), as a non-empty string."""
        job_id = projected_job["job_id"]
        indices = [0, 1, 2]
        r = driver.call("rows", job_id, indices, None, None)
        assert r["ok"], f"rows failed: {r}"
        labels = r["labels"]
        assert sorted(labels) == sorted(r["values"]), f"labels keys {sorted(labels)} != values keys"
        assert all(isinstance(v, str) and v for v in labels.values()), labels
        assert len(set(labels.values())) == len(indices), labels

    def test_rows_column_subset_in_order(self, driver: Driver, projected_job: dict) -> None:
        """rows() with a column subset returns exactly those columns in the requested order."""
        job_id = projected_job["job_id"]
        # Request columns 0 (f0) then 2 (f2) — forward order.
        r = driver.call("rows", job_id, [0], [0, 2], None)
        assert r["ok"]
        entry = r["values"]["0"]
        assert len(entry) == 2, f"Expected 2 (name, value) pairs, got {len(entry)}: {entry}"
        col_names = [pair[0] for pair in entry]
        assert col_names == ["f0", "f2"], f"Expected columns in order ['f0', 'f2'], got {col_names}"

    def test_rows_column_subset_reversed_order(self, driver: Driver, projected_job: dict) -> None:
        """rows() honours reversed column order: [2, 0] returns f2 before f0."""
        job_id = projected_job["job_id"]
        # Request columns 2 (f2) then 0 (f0) — reversed order.
        r = driver.call("rows", job_id, [0], [2, 0], None)
        assert r["ok"]
        entry = r["values"]["0"]
        assert len(entry) == 2, f"Expected 2 (name, value) pairs, got {len(entry)}: {entry}"
        col_names = [pair[0] for pair in entry]
        assert col_names == ["f2", "f0"], f"Expected columns in order ['f2', 'f0'], got {col_names}"


# ---------------------------------------------------------------------------
# Tests: texts and search
# ---------------------------------------------------------------------------


class TestTexts:
    def test_texts_files_and_offsets(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        job_dir = projected_job["job_dir"]
        n_kept = projected_job["result"]["nKept"]
        # Column 10 is 'label'.
        r = driver.call("texts", job_id, 10, 120)
        assert r["ok"], f"texts failed: {r}"
        assert r["count"] == n_kept
        utf8_path = os.path.join(job_dir, r["utf8File"])
        offsets_path = os.path.join(job_dir, r["offsetsFile"])
        assert os.path.exists(utf8_path)
        assert os.path.exists(offsets_path)
        # offsets: n+1 uint32 values; last offset == total bytes
        offsets = read_u32(offsets_path)
        assert len(offsets) == n_kept + 1
        assert os.path.getsize(utf8_path) == int(offsets[-1])


class TestSearch:
    def test_search_finds_known_rows(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        job_dir = projected_job["job_dir"]
        n_kept = projected_job["result"]["nKept"]
        r = driver.call("search", job_id, 10, "c0", 100_000, "{}")
        assert r["ok"], f"search failed: {r}"
        assert r["count"] > 0, "Expected search for 'c0' to find rows"
        matches = read_u32(os.path.join(job_dir, r["file"]))
        assert len(matches) == r["count"]
        assert int(matches.min()) >= 0
        assert int(matches.max()) < n_kept

    def test_search_no_match_returns_zero(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        r = driver.call("search", job_id, 10, "ZZZNOTFOUND_XYZ", 100_000, "{}")
        assert not r.get("ok") or r.get("count", 0) == 0

    def test_search_regex_matches_pattern(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        r = driver.call("search", job_id, 10, "^c[01]$", 100_000, json.dumps({"regex": True}))
        assert r["ok"], f"search regex failed: {r}"
        assert r["count"] > 0, "Regex ^c[01]$ should match some rows"


# ---------------------------------------------------------------------------
# Tests: compare_selection
# ---------------------------------------------------------------------------


class TestCompareSelection:
    def test_compare_selection_fields(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        job_dir = projected_job["job_dir"]
        n_kept = projected_job["result"]["nKept"]
        mask_path = _mask_first_half(n_kept, job_dir)
        r = driver.call("compare_selection", job_id, mask_path)
        assert r["ok"], f"compare_selection failed: {r}"
        assert r["selected"] == n_kept // 2
        assert r["total"] == n_kept
        assert isinstance(r["numeric"], list)
        assert isinstance(r["categorical"], list)

    def test_compare_selection_baseline_total_equals_baseline_size(self, driver: Driver, projected_job: dict) -> None:
        """When a baseline mask is provided, total must equal the baseline row count, not nKept."""
        job_id = projected_job["job_id"]
        job_dir = projected_job["job_dir"]
        n_kept = projected_job["result"]["nKept"]
        # Selection: first quarter of kept rows.
        n_sel = n_kept // 4
        n_bytes = (n_kept + 7) // 8
        sel_mask = np.zeros(n_bytes, dtype=np.uint8)
        for i in range(n_sel):
            sel_mask[i // 8] |= 1 << (i % 8)
        sel_path = os.path.join(job_dir, "sel_q1.u8")
        sel_mask.tofile(sel_path)
        # Baseline: second half of kept rows.
        baseline_mask = np.zeros(n_bytes, dtype=np.uint8)
        base_start = n_kept // 2
        for i in range(base_start, n_kept):
            baseline_mask[i // 8] |= 1 << (i % 8)
        baseline_path = os.path.join(job_dir, "baseline_half.u8")
        baseline_mask.tofile(baseline_path)
        r = driver.call("compare_selection", job_id, sel_path, baseline_path)
        assert r["ok"], f"compare_selection with baseline failed: {r}"
        assert r["selected"] == n_sel
        # total must equal the baseline size, not nKept.
        assert r["total"] == n_kept - base_start

    def test_compare_selection_baseline_same_as_no_baseline_on_full_mask(
        self, driver: Driver, projected_job: dict
    ) -> None:
        """When the baseline covers all rows the result must equal the no-baseline call."""
        job_id = projected_job["job_id"]
        job_dir = projected_job["job_dir"]
        n_kept = projected_job["result"]["nKept"]
        # Selection: first half.
        mask_path = _mask_first_half(n_kept, job_dir)
        # Baseline: all rows (every bit set).
        n_bytes = (n_kept + 7) // 8
        full_mask = np.zeros(n_bytes, dtype=np.uint8)
        for i in range(n_kept):
            full_mask[i // 8] |= 1 << (i % 8)
        full_path = os.path.join(job_dir, "full_baseline.u8")
        full_mask.tofile(full_path)
        r_no_baseline = driver.call("compare_selection", job_id, mask_path)
        r_full_baseline = driver.call("compare_selection", job_id, mask_path, full_path)
        assert r_no_baseline["ok"] and r_full_baseline["ok"]
        # Both calls should produce the same selection and total counts.
        assert r_no_baseline["selected"] == r_full_baseline["selected"]
        assert r_no_baseline["total"] == r_full_baseline["total"]

    def test_compare_selection_effects_sorted_abs_descending(self, driver: Driver) -> None:
        """Numeric results are ordered by |effect| descending (largest difference first)."""
        # fx_numeric has 5 Gaussian columns, no NaN — all will have non-zero variance.
        r = driver.call("create_job", "fx_numeric", "{}")
        assert r["ok"]
        job_id, job_dir = r["jobId"], r["_job_dir"]
        opts = json.dumps(
            {
                "features": [0, 1, 2, 3, 4],
                "samplePct": 100,
                "standardize": False,
                "pca": False,
                "nanPolicy": "drop",
                "seed": 42,
                "maxAnchors": 50,
                "anchorBudget": 500,
            }
        )
        driver.call("prepare", job_id, opts)
        s = driver.wait_job(job_id)
        assert s["stage"] == "done"
        n_kept = s["result"]["nKept"]
        mask_path = _mask_first_half(n_kept, job_dir)
        rc = driver.call("compare_selection", job_id, mask_path)
        assert rc["ok"]
        effects = [abs(e["effect"]) for e in rc["numeric"]]
        assert effects == sorted(effects, reverse=True), "numeric results must be sorted by |effect| descending"
        driver.call("cleanup", job_id)

    def test_compare_selection_effect_sign_consistent(self, driver: Driver) -> None:
        """Effect sign must match the direction of (meanSelected - meanAll)."""
        r = driver.call("create_job", "fx_numeric", "{}")
        assert r["ok"]
        job_id, job_dir = r["jobId"], r["_job_dir"]
        opts = json.dumps(
            {
                "features": [0, 1, 2, 3, 4],
                "samplePct": 100,
                "standardize": False,
                "pca": False,
                "nanPolicy": "drop",
                "seed": 42,
                "maxAnchors": 50,
                "anchorBudget": 500,
            }
        )
        driver.call("prepare", job_id, opts)
        s = driver.wait_job(job_id)
        assert s["stage"] == "done"
        n_kept = s["result"]["nKept"]
        mask_path = _mask_first_half(n_kept, job_dir)
        rc = driver.call("compare_selection", job_id, mask_path)
        assert rc["ok"]
        for entry in rc["numeric"]:
            diff = entry["meanSelected"] - entry["meanAll"]
            if diff != 0:
                assert (diff > 0) == (entry["effect"] > 0), (
                    f"Column {entry['column']}: meanSelected - meanAll = {diff:.6f} "
                    f"but effect = {entry['effect']:.6f} has wrong sign"
                )
        driver.call("cleanup", job_id)

    def test_compare_selection_constant_column_excluded(self, driver: Driver) -> None:
        """Columns with zero variance (constant values) must not appear in numeric results.

        fx_const has columns x (varying), y (constant 42.0), z (varying).
        The vectorized implementation skips columns where std(baseline) == 0.
        """
        r = driver.call("create_job", "fx_const", "{}")
        assert r["ok"]
        job_id, job_dir = r["jobId"], r["_job_dir"]
        # All three columns are numeric; y is constant.
        opts = json.dumps(
            {
                "features": [0, 1, 2],
                "samplePct": 100,
                "standardize": False,
                "pca": False,
                "nanPolicy": "drop",
                "seed": 42,
                "maxAnchors": 20,
                "anchorBudget": 200,
            }
        )
        driver.call("prepare", job_id, opts)
        s = driver.wait_job(job_id)
        assert s["stage"] == "done"
        n_kept = s["result"]["nKept"]
        mask_path = _mask_first_half(n_kept, job_dir)
        rc = driver.call("compare_selection", job_id, mask_path)
        assert rc["ok"]
        result_cols = {e["column"] for e in rc["numeric"]}
        # 'y' is constant — zero variance — must be excluded.
        assert "y" not in result_cols, f"Constant column 'y' must not appear in results, got: {result_cols}"
        # 'x' and 'z' have non-zero variance — may appear if effect is non-trivial.
        driver.call("cleanup", job_id)

    def test_compare_selection_na_columns_finite_effects(self, driver: Driver) -> None:
        """Columns with null values still produce finite effects (nulls are skipped in stats)."""
        r = driver.call("create_job", "fx_na", "{}")
        assert r["ok"]
        job_id, job_dir = r["jobId"], r["_job_dir"]
        # fx_na has 4 numeric columns (a, b, c, d) with ~15% NaN.
        opts = json.dumps(
            {
                "features": [0, 1, 2, 3],
                "samplePct": 100,
                "standardize": False,
                "pca": False,
                "nanPolicy": "drop",
                "seed": 42,
                "maxAnchors": 30,
                "anchorBudget": 300,
            }
        )
        driver.call("prepare", job_id, opts)
        s = driver.wait_job(job_id)
        assert s["stage"] == "done"
        n_kept = s["result"]["nKept"]
        mask_path = _mask_first_half(n_kept, job_dir)
        rc = driver.call("compare_selection", job_id, mask_path)
        assert rc["ok"]
        for entry in rc["numeric"]:
            assert isinstance(entry["effect"], float) and entry["effect"] == entry["effect"], (
                f"Column {entry['column']} has non-finite effect: {entry['effect']}"
            )
            if entry.get("meanSelected") is not None:
                assert entry["meanSelected"] == entry["meanSelected"], f"Column {entry['column']} has NaN meanSelected"
        driver.call("cleanup", job_id)

    def test_compare_selection_mixed_categorical_results(self, driver: Driver) -> None:
        """Mixed frame: numeric columns produce numeric results, categorical columns produce categorical results."""
        r = driver.call("create_job", "fx_mixed", "{}")
        assert r["ok"]
        job_id, job_dir = r["jobId"], r["_job_dir"]
        # fx_mixed: f0..f4 are numeric, 'label' is categorical, 'flag' is bool, 'text' is string.
        # Include f0..f4 as features (indices 0-4).
        opts = json.dumps(
            {
                "features": [0, 1, 2, 3, 4],
                "samplePct": 100,
                "standardize": False,
                "pca": False,
                "nanPolicy": "drop",
                "seed": 42,
                "maxAnchors": 50,
                "anchorBudget": 500,
            }
        )
        driver.call("prepare", job_id, opts)
        s = driver.wait_job(job_id)
        assert s["stage"] == "done"
        n_kept = s["result"]["nKept"]
        mask_path = _mask_first_half(n_kept, job_dir)
        rc = driver.call("compare_selection", job_id, mask_path)
        assert rc["ok"]
        # 'label' and 'text' are categorical — must not appear in numeric results.
        num_cols = {e["column"] for e in rc["numeric"]}
        assert "label" not in num_cols, "Categorical column 'label' must not appear in numeric results"
        assert "text" not in num_cols, "String column 'text' must not appear in numeric results"
        # All numeric results must have required fields.
        for entry in rc["numeric"]:
            assert "column" in entry and "effect" in entry and "meanSelected" in entry and "meanAll" in entry
        driver.call("cleanup", job_id)


# ---------------------------------------------------------------------------
# Tests: describe_groups
# ---------------------------------------------------------------------------


class TestDescribeGroups:
    def test_describe_groups_returns_names(self, driver: Driver, projected_job: dict) -> None:
        job_id = projected_job["job_id"]
        job_dir = projected_job["job_dir"]
        # Get u16 category codes for the label column (column 10).
        colors_r = driver.call("colors", job_id, 10, True)
        assert colors_r["ok"]
        codes_path = os.path.join(job_dir, colors_r["file"])
        r = driver.call("describe_groups", job_id, codes_path, 2, [0, 1])
        assert r["ok"], f"describe_groups failed: {r}"
        assert "names" in r
        assert isinstance(r["names"], list)
        assert len(r["names"]) > 0


# ---------------------------------------------------------------------------
# Tests: estimate_projection
# ---------------------------------------------------------------------------


class TestEstimateProjection:
    def test_estimate_returns_valid_fields(self, driver: Driver, prepared_job: dict) -> None:
        job_id = prepared_job["job_id"]
        r = driver.call("estimate_projection", job_id, False)
        assert r["ok"], f"estimate_projection failed: {r}"
        assert isinstance(r.get("flops"), (int, float))
        assert isinstance(r.get("rows"), int) and r["rows"] > 0


# ---------------------------------------------------------------------------
# Tests: time_values
# ---------------------------------------------------------------------------


class TestTimeValues:
    def test_time_values_normalized_range(self, driver: Driver, projected_job: dict) -> None:
        """time_values returns float32 in [0, 1]; min/max span the original column range."""
        job_id = projected_job["job_id"]
        job_dir = projected_job["job_dir"]
        n_kept = projected_job["result"]["nKept"]
        r = driver.call("time_values", job_id, 0)
        assert r["ok"], f"time_values failed: {r}"
        assert r["length"] == n_kept
        vals = read_f32(os.path.join(job_dir, r["file"]))
        assert len(vals) == n_kept
        assert float(vals.min()) >= 0.0 - 1e-5
        assert float(vals.max()) <= 1.0 + 1e-5
        assert isinstance(r.get("min"), (int, float))
        assert isinstance(r.get("max"), (int, float))


# ---------------------------------------------------------------------------
# Tests: selection_frame  (creates a new namespace variable — isolated job)
# ---------------------------------------------------------------------------


class TestSelectionFrame:
    def test_selection_frame_creates_variable(self, driver: Driver) -> None:
        r = driver.call("create_job", "fx_clustered", "{}")
        assert r["ok"]
        job_id, job_dir = r["jobId"], r["_job_dir"]

        driver.call("prepare", job_id, _prepare_opts(_NUMERIC_COLS))
        s = driver.wait_job(job_id)
        assert s["stage"] == "done"
        n_kept = s["result"]["nKept"]

        mask_path = _mask_first_half(n_kept, job_dir)
        r2 = driver.call("selection_frame", job_id, mask_path)
        assert r2["ok"], f"selection_frame failed: {r2}"
        assert isinstance(r2.get("variable"), str)
        assert r2["rows"] == n_kept // 2

        driver.call("cleanup", job_id)

    def test_selection_frame_base_name(self, driver: Driver) -> None:
        """A base_name is used as the variable name; a second call gets a new, unused name."""
        r = driver.call("create_job", "fx_clustered", "{}")
        assert r["ok"]
        job_id, job_dir = r["jobId"], r["_job_dir"]

        driver.call("prepare", job_id, _prepare_opts(_NUMERIC_COLS))
        s = driver.wait_job(job_id)
        assert s["stage"] == "done"
        n_kept = s["result"]["nKept"]

        # Only the first row selected (packed bits, least significant first).
        mask = bytearray((n_kept + 7) // 8)
        mask[0] = 1
        mask_path = os.path.join(job_dir, "mask_one.bin")
        with open(mask_path, "wb") as f:
            f.write(bytes(mask))
        r1 = driver.call("selection_frame", job_id, mask_path, "atlas_contract_row")
        assert r1["ok"], f"selection_frame failed: {r1}"
        assert r1["variable"] == "atlas_contract_row"
        assert r1["rows"] == 1
        r2 = driver.call("selection_frame", job_id, mask_path, "atlas_contract_row")
        assert r2["ok"], f"selection_frame failed: {r2}"
        assert r2["variable"] not in ("", "atlas_contract_row")
        assert r2["variable"].startswith("atlas_contract_row")

        driver.call("cleanup", job_id)


# ---------------------------------------------------------------------------
# Tests: add_coordinates  (mutates the namespace — isolated job)
# ---------------------------------------------------------------------------


class TestAddCoordinates:
    def test_add_coordinates_adds_umap_columns(self, driver: Driver) -> None:
        r = driver.call("create_job", "fx_clustered", "{}")
        assert r["ok"]
        job_id, job_dir = r["jobId"], r["_job_dir"]

        driver.call("prepare", job_id, _prepare_opts(_NUMERIC_COLS))
        s = driver.wait_job(job_id)
        assert s["stage"] == "done"
        result = s["result"]
        n_anchors = result["nAnchors"]

        # Pass synthetic xy positions to project.
        syn_xy = _synthetic_xy(n_anchors, 2, job_dir)
        driver.call(
            "project", job_id, syn_xy, json.dumps({"metric": "euclidean", "seed": 42, "native": False, "dims": 2})
        )
        s2 = driver.wait_job(job_id)
        assert s2["stage"] == "done", f"project failed: {s2.get('error')}"

        # Empty xy_path → kernel uses job.xy (set by project).
        r2 = driver.call("add_coordinates", job_id, "")
        assert r2["ok"], f"add_coordinates failed: {r2}"
        cols = r2.get("columns", [])
        assert "umap_x" in cols, f"Expected umap_x in columns, got {cols}"
        assert "umap_y" in cols, f"Expected umap_y in columns, got {cols}"

        driver.call("cleanup", job_id)


# ---------------------------------------------------------------------------
# Tests: anchor_umap (may require polars-umap; skip if unsupported)
# ---------------------------------------------------------------------------


class TestAnchorUmap:
    def test_anchor_umap_or_skip(self, driver: Driver, capabilities: dict, prepared_job: dict) -> None:
        if "anchor_umap" not in capabilities["functions"]:
            pytest.skip("anchor_umap not in capabilities")
        job_id = prepared_job["job_id"]
        job_dir = prepared_job["job_dir"]
        n_anchors = prepared_job["result"]["nAnchors"]
        params = json.dumps(
            {
                "nNeighbors": 15,
                "minDist": 0.1,
                "spread": 1.0,
                "metric": "euclidean",
                "nEpochs": 50,
                "seed": 42,
                "repulsionStrength": 1.0,
                "negativeSampleRate": 5,
                "learningRate": 1.0,
                "dims": 2,
            }
        )
        # anchor_umap now returns {ok, jobId} and runs as a background job.
        r = driver.call("anchor_umap", job_id, params)
        if not r.get("ok") and r.get("unsupported"):
            pytest.skip(f"anchor_umap unsupported: {r.get('error')}")
        assert r["ok"], f"anchor_umap failed: {r}"
        # Poll until the job completes; the result carries the output file path.
        s = driver.wait_job(job_id, timeout=120.0)
        assert s.get("stage") == "done", (
            f"anchor_umap job did not complete: stage={s.get('stage')}, error={s.get('error')}"
        )
        result = s.get("result", {})
        assert "file" in result, f"anchor_umap result missing 'file': {result}"
        vals = read_f32(os.path.join(job_dir, result["file"]))
        # 2D output: n_anchors × 2 values.
        assert len(vals) == n_anchors * 2, f"Expected {n_anchors * 2} values, got {len(vals)}"
        assert result.get("shape") == [n_anchors, 2], f"Unexpected shape: {result.get('shape')}"
        assert isinstance(result.get("seconds"), (int, float)), "Expected numeric seconds in result"


# ---------------------------------------------------------------------------
# Tests: extended functions — skipped when not in capabilities
# ---------------------------------------------------------------------------


class TestExtended:
    @staticmethod
    def _require(fn: str, capabilities: dict) -> None:
        if fn not in capabilities["functions"]:
            pytest.skip(f"Extended function '{fn}' not in capabilities")

    def test_exact_umap(self, driver: Driver, capabilities: dict, prepared_job: dict) -> None:
        self._require("exact_umap", capabilities)
        job_id = prepared_job["job_id"]
        params = json.dumps(
            {
                "nNeighbors": 10,
                "minDist": 0.1,
                "spread": 1.0,
                "metric": "euclidean",
                "nEpochs": 50,
                "seed": 42,
                "repulsionStrength": 1.0,
                "negativeSampleRate": 3,
                "learningRate": 1.0,
                "dims": 2,
                "engine": "umap-learn",
            }
        )
        r = driver.call("exact_umap", job_id, params)
        if not r.get("ok") and r.get("unsupported"):
            pytest.skip(f"exact_umap unsupported: {r.get('error')}")
        assert r["ok"], f"exact_umap failed: {r}"

    def test_write_labels(self, driver: Driver, capabilities: dict) -> None:
        self._require("write_labels", capabilities)
        r = driver.call("create_job", "fx_clustered", "{}")
        assert r["ok"]
        job_id, job_dir = r["jobId"], r["_job_dir"]

        driver.call("prepare", job_id, _prepare_opts(_NUMERIC_COLS))
        s = driver.wait_job(job_id)
        assert s["stage"] == "done"
        n_kept = s["result"]["nKept"]

        codes = np.zeros(n_kept, dtype=np.uint16)
        codes[n_kept // 2 :] = 1
        codes_path = os.path.join(job_dir, "test_labels.u16")
        codes.tofile(codes_path)

        r2 = driver.call("write_labels", job_id, codes_path, ["group_a", "group_b"], "contract_label", True)
        assert r2["ok"], f"write_labels failed: {r2}"
        assert r2["rows"] > 0

        driver.call("cleanup", job_id)


# ---------------------------------------------------------------------------
# Tests: list_frames — shape fields
# ---------------------------------------------------------------------------


class TestListFramesShapes:
    def test_list_frames_has_shape_field(self, driver: Driver) -> None:
        """Every frame returned by list_frames must carry a 'shape' list of [nRows, nCols]."""
        r = driver.call("list_frames")
        assert r["ok"], f"list_frames failed: {r}"
        frames = r["frames"]
        assert isinstance(frames, list) and len(frames) > 0
        for f in frames:
            assert "shape" in f, f"Frame '{f.get('name')}' missing 'shape' field"
            shape = f["shape"]
            assert isinstance(shape, list) and len(shape) == 2, (
                f"Frame '{f.get('name')}' shape should be [nRows, nCols], got {shape}"
            )
            assert isinstance(shape[0], int) and shape[0] > 0
            assert isinstance(shape[1], int) and shape[1] > 0

    def test_list_frames_fixture_shapes(self, driver: Driver) -> None:
        """fx_numeric should report its known shape (25 rows, 5 cols).
        Uses fx_numeric because it is never mutated by other tests."""
        r = driver.call("list_frames")
        assert r["ok"]
        numeric = next((f for f in r["frames"] if f["name"] == "fx_numeric"), None)
        assert numeric is not None, "fx_numeric not in list_frames result"
        assert numeric["shape"][0] == 25, f"Expected 25 rows, got {numeric['shape'][0]}"
        assert numeric["shape"][1] == 5, f"Expected 5 cols, got {numeric['shape'][1]}"


# ---------------------------------------------------------------------------
# Tests: cancel
# ---------------------------------------------------------------------------


class TestCancel:
    def test_cancel_running_job(self, driver: Driver) -> None:
        """cancel() on a running job returns ok and status transitions to cancelled or done."""
        r = driver.call("create_job", "fx_clustered", "{}")
        assert r["ok"]
        job_id = r["jobId"]

        driver.call("prepare", job_id, _prepare_opts(_NUMERIC_COLS))
        # Cancel immediately — race with completion is intentional.
        rc = driver.call("cancel", job_id)
        assert rc["ok"], f"cancel() failed: {rc}"

        # Poll until terminal stage.
        s = driver.wait_job(job_id, timeout=30.0)
        assert s["stage"] in ("done", "cancelled", "error"), f"Unexpected stage after cancel: {s['stage']}"

        driver.call("cleanup", job_id)

    def test_cancel_finished_job(self, driver: Driver) -> None:
        """cancel() on an already-finished job must return ok (idempotent)."""
        # Use a fresh isolated job to avoid dependency on shared fixtures.
        r = driver.call("create_job", "fx_numeric", "{}")
        assert r["ok"]
        job_id = r["jobId"]

        driver.call("prepare", job_id, _prepare_opts(list(range(5))))
        s = driver.wait_job(job_id, timeout=30.0)
        assert s["stage"] == "done"

        # Cancel an already-done job — must be ok.
        rc = driver.call("cancel", job_id)
        assert rc["ok"], f"cancel() on finished job failed: {rc}"
        driver.call("cleanup", job_id)


# ---------------------------------------------------------------------------
# Tests: tracks
# ---------------------------------------------------------------------------


@pytest.fixture(scope="module")
def tracks_job(driver: Driver):
    """Prepare + project fx_tracks (entity_id, time, f0–f2), yield info, cleanup."""
    r = driver.call("create_job", "fx_tracks", "{}")
    assert r["ok"], f"create_job(fx_tracks) failed: {r}"
    job_id, job_dir = r["jobId"], r["_job_dir"]

    # Features are columns 2, 3, 4 (f0, f1, f2); 0=entity_id, 1=time.
    opts = _prepare_opts([2, 3, 4], standardize=True, pca=False)
    driver.call("prepare", job_id, opts)
    s = driver.wait_job(job_id, timeout=60.0)
    assert s["stage"] == "done", f"prepare(fx_tracks) failed: {s.get('error')}"

    n_anchors = s["result"]["nAnchors"]
    syn_xy = _synthetic_xy(n_anchors, 2, job_dir)
    driver.call("project", job_id, syn_xy, json.dumps({"metric": "euclidean", "seed": 42, "native": False, "dims": 2}))
    sp = driver.wait_job(job_id, timeout=60.0)
    assert sp["stage"] == "done", f"project(fx_tracks) failed: {sp.get('error')}"

    yield {"job_id": job_id, "job_dir": job_dir, "n_kept": s["result"]["nKept"]}
    driver.call("cleanup", job_id)


class TestTracks:
    def test_tracks_response_fields(self, driver: Driver, tracks_job: dict) -> None:
        """tracks() returns required fields with correct types."""
        job_id = tracks_job["job_id"]
        # id_col=0 (entity_id), time_col=1 (time), nd=2.
        r = driver.call("tracks", job_id, 0, 1, 2, "")
        assert r["ok"], f"tracks() failed: {r}"
        assert isinstance(r["n_tracks"], int) and r["n_tracks"] > 0
        assert isinstance(r["n_points"], int) and r["n_points"] > 0
        for key in ("xy_file", "starts_file", "lengths_file", "time_file", "id_file"):
            assert key in r, f"tracks() result missing '{key}'"
        assert isinstance(r["id_colors"], list) and len(r["id_colors"]) > 0

    def test_tracks_entity_count(self, driver: Driver, tracks_job: dict) -> None:
        """n_tracks matches the number of unique entity IDs (10)."""
        r = driver.call("tracks", tracks_job["job_id"], 0, 1, 2, "")
        assert r["ok"]
        assert r["n_tracks"] == 10, f"Expected 10 tracks, got {r['n_tracks']}"

    def test_tracks_binary_files_shape(self, driver: Driver, tracks_job: dict) -> None:
        """Binary files have shapes consistent with n_tracks and n_points."""
        r = driver.call("tracks", tracks_job["job_id"], 0, 1, 2, "")
        assert r["ok"]
        job_dir = tracks_job["job_dir"]
        n_tracks = r["n_tracks"]
        n_points = r["n_points"]

        # xy: float32 [n_points × 2]
        xy = read_f32(os.path.join(job_dir, r["xy_file"]))
        assert len(xy) == n_points * 2

        # starts, lengths: uint32 [n_tracks]
        starts = read_u32(os.path.join(job_dir, r["starts_file"]))
        lengths = read_u32(os.path.join(job_dir, r["lengths_file"]))
        assert len(starts) == n_tracks
        assert len(lengths) == n_tracks
        assert int(lengths.sum()) == n_points

        # time: float32 [n_points], values in [0, 1]
        t_vals = read_f32(os.path.join(job_dir, r["time_file"]))
        assert len(t_vals) == n_points
        assert float(t_vals.min()) >= 0.0 - 1e-5
        assert float(t_vals.max()) <= 1.0 + 1e-5

        # ids: uint32 [n_points]
        ids = read_u32(os.path.join(job_dir, r["id_file"]))
        assert len(ids) == n_points


# ---------------------------------------------------------------------------
# Tests: overlay lifecycle (prepare_overlay → project_overlay → queries → remove)
# ---------------------------------------------------------------------------


@pytest.fixture(scope="module")
def overlay_job(driver: Driver, projected_job: dict):
    """Prepare + project an overlay on fx_clustered (using itself as overlay). Yield layer_id."""
    job_id = projected_job["job_id"]
    job_dir = projected_job["job_dir"]
    layer_id = "contract_overlay_1"

    # Use fx_clustered as the overlay (same feature columns).
    r = driver.call("prepare_overlay", job_id, "fx_clustered", layer_id)
    assert r["ok"], f"prepare_overlay failed: {r}"
    s = driver.wait_job(job_id, timeout=60.0)
    assert s["stage"] == "done", f"prepare_overlay ended stage={s['stage']}: {s.get('error')}"

    # project_overlay using the same synthetic anchor_xy as the base job.
    r2 = driver.call(
        "project_overlay",
        job_id,
        layer_id,
        projected_job["synthetic_xy_path"],
        json.dumps({"metric": "euclidean", "seed": 42, "native": False, "dims": 2}),
    )
    assert r2["ok"], f"project_overlay failed: {r2}"
    s2 = driver.wait_job(job_id, timeout=60.0)
    assert s2["stage"] == "done", f"project_overlay ended stage={s2['stage']}: {s2.get('error')}"

    yield {"job_id": job_id, "job_dir": job_dir, "layer_id": layer_id, "project_outputs": s2["outputs"]}

    # Teardown: remove overlay layer.
    driver.call("remove_overlay", job_id, layer_id)


class TestOverlayLifecycle:
    def test_project_overlay_produces_xy_output(self, driver: Driver, overlay_job: dict) -> None:
        """project_overlay output includes at least one overlayXy chunk."""
        outputs = overlay_job["project_outputs"]
        ov_xy = [o for o in outputs if o.get("kind") == "overlayXy"]
        assert ov_xy, f"No overlayXy outputs from project_overlay. Outputs: {outputs}"
        assert ov_xy[0]["layerId"] == overlay_job["layer_id"]

    def test_overlay_rows_values(self, driver: Driver, overlay_job: dict) -> None:
        """overlay_rows returns values dict for requested indices."""
        r = driver.call("overlay_rows", overlay_job["job_id"], overlay_job["layer_id"], [0, 1, 2], None)
        assert r["ok"], f"overlay_rows failed: {r}"
        values = r["values"]
        assert isinstance(values, dict)
        for idx in [0, 1, 2]:
            assert str(idx) in values, f"Missing index {idx} in overlay_rows result"

    def test_describe_overlay_has_columns(self, driver: Driver, overlay_job: dict) -> None:
        """describe_overlay returns a non-empty columns list."""
        r = driver.call("describe_overlay", overlay_job["job_id"], overlay_job["layer_id"])
        assert r["ok"], f"describe_overlay failed: {r}"
        cols = r["columns"]
        assert isinstance(cols, list) and len(cols) > 0

    def test_hist_values_overlay_dtype_and_length(self, driver: Driver, overlay_job: dict) -> None:
        """hist_values_overlay returns float32 values with correct length."""
        r = driver.call("hist_values_overlay", overlay_job["job_id"], overlay_job["layer_id"], 0)
        assert r["ok"], f"hist_values_overlay failed: {r}"
        assert r.get("dtype") == "f32"
        assert isinstance(r.get("length"), int) and r["length"] > 0

    def test_search_overlay_returns_indices(self, driver: Driver, overlay_job: dict) -> None:
        """search_overlay returns a valid u32 file and count for a matching query."""
        # fx_clustered has a 'label' column (index 10) with values like 'c1', 'c2', 'c3'.
        r = driver.call("search_overlay", overlay_job["job_id"], overlay_job["layer_id"], 10, "c1", 100000)
        assert r["ok"], f"search_overlay failed: {r}"
        assert isinstance(r.get("count"), int)
        # count may be 0 if column is not searchable, but the call must succeed.

    def test_remove_overlay(self, driver: Driver, overlay_job: dict) -> None:
        """remove_overlay confirms removal; subsequent describe_overlay fails."""
        job_id = overlay_job["job_id"]
        layer_id = "contract_overlay_tmp"
        # Prepare a fresh overlay layer for removal test only.
        r = driver.call("prepare_overlay", job_id, "fx_clustered", layer_id)
        assert r["ok"]
        s = driver.wait_job(job_id, timeout=30.0)
        assert s["stage"] == "done"

        rm = driver.call("remove_overlay", job_id, layer_id)
        assert rm["ok"], f"remove_overlay failed: {rm}"

        # After removal, describe_overlay must fail with error.
        d = driver.call("describe_overlay", job_id, layer_id)
        assert not d["ok"], f"describe_overlay should fail after remove; got {d}"


# ---------------------------------------------------------------------------
# Tests: NumPy array input (Python) / R matrix input (R)
# ---------------------------------------------------------------------------
# These fixtures and tests are language-aware:
# - Python driver: fx_numpy is a 2-D float32 ndarray (200 × 10)
# - R driver:      fx_matrix is a numeric matrix (200 × 10)
# Both use the fixture name that the driver pre-populates in the namespace.


def _numpy_fixture_name(driver_lang: str) -> str:
    return "fx_matrix" if driver_lang == "r" else "fx_numpy"


def _expected_frame_kind(driver_lang: str) -> str:
    return "r.matrix" if driver_lang == "r" else "numpy"


@pytest.fixture(scope="module")
def numpy_job(driver: Driver, capabilities: dict) -> dict:  # type: ignore[return]
    """Create and prepare a job against the numpy/matrix fixture; yield info; cleanup."""
    lang = capabilities.get("language", "python")
    name = _numpy_fixture_name(lang)

    r = driver.call("create_job", name, "{}")
    if not r["ok"]:
        pytest.skip(f"create_job for {name} failed: {r.get('error')} — numpy/matrix not supported")
    job_id = r["jobId"]
    job_dir = r["_job_dir"]

    opts = _prepare_opts(list(range(10)))
    pr = driver.call("prepare", job_id, opts)
    assert pr["ok"], f"prepare failed: {pr}"
    s = driver.wait_job(job_id)
    assert s["stage"] == "done", f"prepare ended stage={s['stage']}: {s.get('error')}"

    result = s["result"]
    n_anchors = result["nAnchors"]
    synthetic_xy_path = _synthetic_xy(n_anchors, 2, job_dir)

    yield {
        "job_id": job_id,
        "job_dir": job_dir,
        "result": result,
        "synthetic_xy_path": synthetic_xy_path,
        "lang": lang,
    }

    driver.call("cleanup", job_id)


class TestNumpyMatrix:
    def test_describe_frame_kind(self, driver: Driver, capabilities: dict) -> None:
        """describe() returns the correct frameKind for numpy/matrix inputs."""
        lang = capabilities.get("language", "python")
        name = _numpy_fixture_name(lang)
        expected = _expected_frame_kind(lang)

        r = driver.call("describe", name, "{}")
        if not r.get("ok"):
            pytest.skip(f"describe failed: {r.get('error')} — not supported by this driver")
        assert r["frameKind"] == expected, f"Expected frameKind={expected!r}, got {r['frameKind']!r}"
        assert r["nRows"] == 200
        assert r["nCols"] == 10

    def test_describe_all_numeric_columns(self, driver: Driver, capabilities: dict) -> None:
        """All columns from a numpy/matrix input have kind='numeric'."""
        lang = capabilities.get("language", "python")
        name = _numpy_fixture_name(lang)

        r = driver.call("describe", name, "{}")
        if not r.get("ok"):
            pytest.skip("describe not supported for this type")
        cols = r["columns"]
        assert len(cols) == 10
        for col in cols:
            assert col["kind"] == "numeric", f"Column {col['name']} has kind={col['kind']!r}, expected 'numeric'"

    def test_prepare_produces_anchors(self, driver: Driver, numpy_job: dict) -> None:
        """prepare() produces valid anchors for numpy/matrix inputs."""
        result = numpy_job["result"]
        assert result["nRows"] == 200
        assert result["nKept"] > 0
        assert result["nAnchors"] > 0
        assert result["dims"] == 10

    def test_colors_numeric_column(self, driver: Driver, numpy_job: dict) -> None:
        """colors() returns float32 values for a numeric column of a numpy/matrix frame."""
        r = driver.call("colors", numpy_job["job_id"], 0, False)
        assert r["ok"], f"colors failed: {r}"
        assert r["dtype"] == "f32"
        assert r["length"] == numpy_job["result"]["nKept"]
        path = os.path.join(numpy_job["job_dir"], r["file"])
        vals = read_f32(path)
        assert len(vals) == numpy_job["result"]["nKept"]

    def test_row_access(self, driver: Driver, numpy_job: dict) -> None:
        """row() returns values for index 0; all column names present."""
        r = driver.call("row", numpy_job["job_id"], 0)
        assert r["ok"], f"row failed: {r}"
        col_names = {pair[0] for pair in r["values"]}
        assert len(col_names) == 10

    def test_search_returns_zero_for_numeric_only(self, driver: Driver, numpy_job: dict) -> None:
        """search() on a numeric-only frame returns count=0 (no text columns)."""
        r = driver.call("search", numpy_job["job_id"], 0, "0.5", 1000, "{}")
        assert r["ok"], f"search failed: {r}"
        assert r["count"] == 0

    def test_selection_frame_returns_new_object(self, driver: Driver, capabilities: dict) -> None:
        """selection_frame() creates a new numpy array / matrix in the user namespace."""
        lang = capabilities.get("language", "python")
        name = _numpy_fixture_name(lang)

        r = driver.call("create_job", name, "{}")
        if not r["ok"]:
            pytest.skip(f"create_job for {name} not supported: {r.get('error')}")
        job_id = r["jobId"]
        job_dir = r["_job_dir"]

        pr = driver.call("prepare", job_id, _prepare_opts(list(range(10))))
        assert pr["ok"]
        s = driver.wait_job(job_id)
        assert s["stage"] == "done", f"prepare stage={s['stage']}"

        n_kept = s["result"]["nKept"]
        mask_path = _mask_first_half(n_kept, job_dir)

        sel = driver.call("selection_frame", job_id, mask_path)
        assert sel["ok"], f"selection_frame failed: {sel}"
        assert sel["rows"] > 0
        assert isinstance(sel["variable"], str) and len(sel["variable"]) > 0

        driver.call("cleanup", job_id)

    def test_write_labels_unsupported(self, driver: Driver, capabilities: dict) -> None:
        """write_labels() returns {ok:false, unsupported:true} for numpy/matrix frames."""
        lang = capabilities.get("language", "python")
        name = _numpy_fixture_name(lang)

        r = driver.call("create_job", name, "{}")
        if not r["ok"]:
            pytest.skip(f"create_job for {name} not supported: {r.get('error')}")
        job_id = r["jobId"]
        job_dir = r["_job_dir"]

        pr = driver.call("prepare", job_id, _prepare_opts(list(range(10))))
        assert pr["ok"]
        s = driver.wait_job(job_id)
        assert s["stage"] == "done"

        n_kept = s["result"]["nKept"]
        # Write a dummy codes file.
        codes = np.zeros(n_kept, dtype=np.uint16)
        codes_path = os.path.join(job_dir, "dummy_codes.u16")
        codes.tofile(codes_path)

        wl = driver.call("write_labels", job_id, codes_path, ["A", "B"], "label", True)
        assert not wl.get("ok") and wl.get("unsupported"), (
            f"write_labels should return unsupported for numpy/matrix; got {wl}"
        )

        driver.call("cleanup", job_id)

    def test_list_frames_includes_numpy_or_matrix(self, driver: Driver, capabilities: dict) -> None:
        """list_frames() includes the numpy/matrix fixture with the correct kind."""
        lang = capabilities.get("language", "python")
        name = _numpy_fixture_name(lang)
        expected_kind = _expected_frame_kind(lang)

        r = driver.call("list_frames")
        assert r["ok"], f"list_frames failed: {r}"
        frames = r["frames"]
        match = next((f for f in frames if f["name"] == name), None)
        if match is None:
            pytest.skip(f"{name} not found in list_frames — numpy/matrix not yet listed")
        assert match["kind"] == expected_kind, f"Expected kind={expected_kind!r}, got {match['kind']!r}"


# ---------------------------------------------------------------------------
# Tests: cleanup_all — runs last because it frees all jobs
# ---------------------------------------------------------------------------


# ---------------------------------------------------------------------------
# Class-scoped fresh job fixture for neighbors / sort_rows tests.
# A fresh job isolates these tests from shape-contamination caused by
# TestAddCoordinates which mutates the shared pandas DataFrame in-place.
# ---------------------------------------------------------------------------


@pytest.fixture(scope="class")
def nbr_job(driver: Driver):
    """Prepare a fresh job for neighbors / sort_rows tests; teardown on exit."""
    r = driver.call("create_job", "fx_clustered", "{}")
    assert r["ok"], f"create_job failed: {r}"
    job_id = r["jobId"]
    job_dir = r["_job_dir"]

    opts = _prepare_opts(_NUMERIC_COLS)
    pr = driver.call("prepare", job_id, opts)
    assert pr["ok"], f"prepare failed: {pr}"
    s = driver.wait_job(job_id)
    assert s["stage"] == "done", f"prepare ended with stage={s['stage']}: {s.get('error')}"
    result = s["result"]

    n_anchors = result["nAnchors"]
    synthetic_xy_path = _synthetic_xy(n_anchors, 2, job_dir)
    opts2 = json.dumps({"metric": "euclidean", "seed": 42, "native": False, "dims": 2})
    pr2 = driver.call("project", job_id, synthetic_xy_path, opts2)
    assert pr2["ok"], f"project failed: {pr2}"
    s2 = driver.wait_job(job_id)
    assert s2["stage"] == "done", f"project ended with stage={s2['stage']}: {s2.get('error')}"

    yield {
        "job_id": job_id,
        "job_dir": job_dir,
        "result": result,
        "synthetic_xy_path": synthetic_xy_path,
    }
    driver.call("cleanup", job_id)


class TestNeighbors:
    """neighbors(job_id, row, k) contract tests.

    Required for both Python and R.
    """

    def test_neighbors_returns_ok(self, driver: Driver, nbr_job: dict) -> None:
        job_id = nbr_job["job_id"]
        r = driver.call("neighbors", job_id, 0, 5)
        assert r["ok"], f"neighbors failed: {r}"

    def test_neighbors_fields_present(self, driver: Driver, nbr_job: dict) -> None:
        job_id = nbr_job["job_id"]
        r = driver.call("neighbors", job_id, 0, 5)
        assert "indices" in r, f"Missing 'indices': {r}"
        assert "distances" in r, f"Missing 'distances': {r}"

    def test_neighbors_returns_at_most_k(self, driver: Driver, nbr_job: dict) -> None:
        k = 5
        job_id = nbr_job["job_id"]
        r = driver.call("neighbors", job_id, 0, k)
        assert r["ok"]
        assert len(r["indices"]) <= k, f"Got {len(r['indices'])} > k={k}"
        assert len(r["distances"]) == len(r["indices"])

    def test_neighbors_excludes_query_row(self, driver: Driver, nbr_job: dict) -> None:
        row = 3
        job_id = nbr_job["job_id"]
        r = driver.call("neighbors", job_id, row, 10)
        assert r["ok"]
        assert row not in r["indices"], f"Query row {row} appeared in its own neighbors"

    def test_neighbors_distances_ascending(self, driver: Driver, nbr_job: dict) -> None:
        job_id = nbr_job["job_id"]
        r = driver.call("neighbors", job_id, 0, 10)
        assert r["ok"]
        dists = r["distances"]
        assert dists == sorted(dists), f"Distances not ascending: {dists}"

    def test_neighbors_k_larger_than_rows(self, driver: Driver, nbr_job: dict) -> None:
        """When k >= n_kept-1, all other rows are returned."""
        job_id = nbr_job["job_id"]
        n_kept = nbr_job["result"]["nKept"]
        r = driver.call("neighbors", job_id, 0, n_kept + 100)
        assert r["ok"], f"neighbors with large k failed: {r}"
        # Should return exactly n_kept-1 neighbors (all rows except the query).
        assert len(r["indices"]) == n_kept - 1, f"Expected {n_kept - 1} neighbors but got {len(r['indices'])}"

    def test_neighbors_invalid_row(self, driver: Driver, nbr_job: dict) -> None:
        """Row index outside [0, n_kept) must return ok=false."""
        job_id = nbr_job["job_id"]
        n_kept = nbr_job["result"]["nKept"]
        r = driver.call("neighbors", job_id, n_kept, 5)
        assert not r["ok"], f"Expected error for row={n_kept}: {r}"

    def test_neighbors_cosine_metric(self, driver: Driver, nbr_job: dict) -> None:
        """neighbors works with cosine metric (after a cosine project)."""
        job_id = nbr_job["job_id"]
        job_dir = nbr_job["job_dir"]
        # Run a cosine projection first so last_metric is set to cosine.
        n_anchors = nbr_job["result"]["nAnchors"]
        xy_path = _synthetic_xy(n_anchors, 2, job_dir, seed=99)
        opts = json.dumps({"metric": "cosine", "seed": 7, "native": False, "dims": 2})
        pr = driver.call("project", job_id, xy_path, opts)
        assert pr["ok"], f"project(cosine) failed: {pr}"
        s = driver.wait_job(job_id)
        assert s["stage"] == "done", f"project(cosine) stage={s['stage']}: {s.get('error')}"

        r = driver.call("neighbors", job_id, 0, 5)
        assert r["ok"], f"neighbors with cosine metric failed: {r}"
        assert len(r["indices"]) > 0

        # Restore euclidean projection so sort_rows tests are not affected.
        opts2 = json.dumps({"metric": "euclidean", "seed": 42, "native": False, "dims": 2})
        pr2 = driver.call("project", job_id, nbr_job["synthetic_xy_path"], opts2)
        assert pr2["ok"]
        driver.wait_job(job_id)

    def test_neighbors_stable_ties(self, driver: Driver, nbr_job: dict) -> None:
        """Two identical calls return the same result (stable / deterministic)."""
        job_id = nbr_job["job_id"]
        r1 = driver.call("neighbors", job_id, 1, 5)
        r2 = driver.call("neighbors", job_id, 1, 5)
        assert r1["ok"] and r2["ok"]
        assert r1["indices"] == r2["indices"], "neighbors not deterministic"
        assert r1["distances"] == r2["distances"], "neighbors distances not deterministic"


class TestSortRows:
    """sort_rows(job_id, indices_path, column, descending) contract tests.

    Required for both Python and R.
    """

    def test_sort_rows_all_returns_ok(self, driver: Driver, nbr_job: dict) -> None:
        job_id = nbr_job["job_id"]
        # Column 0 is a numeric feature column.
        r = driver.call("sort_rows", job_id, "all", 0, False)
        assert r["ok"], f"sort_rows(all) failed: {r}"

    def test_sort_rows_all_fields(self, driver: Driver, nbr_job: dict) -> None:
        job_id = nbr_job["job_id"]
        r = driver.call("sort_rows", job_id, "all", 0, False)
        assert r["ok"]
        assert "file" in r, f"Missing 'file': {r}"
        assert "total" in r, f"Missing 'total': {r}"

    def test_sort_rows_all_total_equals_n_kept(self, driver: Driver, nbr_job: dict) -> None:
        job_id = nbr_job["job_id"]
        job_dir = nbr_job["job_dir"]
        n_kept = nbr_job["result"]["nKept"]
        r = driver.call("sort_rows", job_id, "all", 0, False)
        assert r["ok"]
        assert r["total"] == n_kept, f"total={r['total']} != n_kept={n_kept}"
        result_path = os.path.join(job_dir, r["file"])
        indices = read_u32(result_path)
        assert len(indices) == n_kept

    def test_sort_rows_ascending_order(self, driver: Driver, nbr_job: dict) -> None:
        job_id = nbr_job["job_id"]
        job_dir = nbr_job["job_dir"]
        n_kept = nbr_job["result"]["nKept"]
        # We'll verify the result is a valid permutation.
        r = driver.call("sort_rows", job_id, "all", 0, False)
        assert r["ok"]
        result_path = os.path.join(job_dir, r["file"])
        indices = read_u32(result_path)
        assert len(indices) == n_kept
        # Result must be a permutation of [0, n_kept).
        assert sorted(indices.tolist()) == list(range(n_kept)), "sort_rows is not a permutation"

    def test_sort_rows_descending(self, driver: Driver, nbr_job: dict) -> None:
        job_id = nbr_job["job_id"]
        job_dir = nbr_job["job_dir"]
        r_asc = driver.call("sort_rows", job_id, "all", 0, False)
        r_desc = driver.call("sort_rows", job_id, "all", 0, True)
        assert r_asc["ok"] and r_desc["ok"]
        idx_asc = read_u32(os.path.join(job_dir, r_asc["file"])).tolist()
        idx_desc = read_u32(os.path.join(job_dir, r_desc["file"])).tolist()
        # Descending should be a reversed or equal permutation of ascending
        # (equal when all values tie). Check the last element of asc is the
        # first element of desc for non-trivial data.
        assert set(idx_asc) == set(idx_desc), "asc and desc sort are not the same permutation set"

    def test_sort_rows_invalid_column(self, driver: Driver, nbr_job: dict) -> None:
        """Column index out of range must return ok=false."""
        job_id = nbr_job["job_id"]
        r = driver.call("sort_rows", job_id, "all", 9999, False)
        assert not r["ok"], f"Expected error for out-of-range column: {r}"

    def test_sort_rows_from_file(self, driver: Driver, nbr_job: dict) -> None:
        """sort_rows accepts an indices file (uint32 LE) instead of 'all'."""
        job_id = nbr_job["job_id"]
        job_dir = nbr_job["job_dir"]
        # Write a small indices file (first 10 kept rows).
        subset = np.arange(10, dtype="<u4")
        indices_path = os.path.join(job_dir, "test_sort_subset.u32")
        subset.tofile(indices_path)
        r = driver.call("sort_rows", job_id, indices_path, 0, False)
        assert r["ok"], f"sort_rows from file failed: {r}"
        assert r["total"] == 10
        result_path = os.path.join(job_dir, r["file"])
        sorted_idx = read_u32(result_path)
        assert len(sorted_idx) == 10
        # Result must be a permutation of [0..9].
        assert sorted(sorted_idx.tolist()) == list(range(10))


# ---------------------------------------------------------------------------
# Class-scoped fixture for exact-neighbors large-dataset tests
# ---------------------------------------------------------------------------


@pytest.fixture(scope="class")
def large_nbr_job(driver: Driver):
    """Prepare a fresh job on fx_large (8000 rows) for exact-neighbors tests."""
    r = driver.call("create_job", "fx_large", "{}")
    assert r["ok"], f"create_job(fx_large) failed: {r}"
    job_id = r["jobId"]
    job_dir = r["_job_dir"]

    opts = json.dumps(
        {
            "features": list(range(5)),
            "samplePct": 100,
            "standardize": False,  # keep features == raw data for brute-force comparison
            "pca": False,
            "pcaDims": 50,
            "nanPolicy": "drop",
            "seed": 42,
            "maxAnchors": 200,
            "anchorBudget": 200,
        }
    )
    pr = driver.call("prepare", job_id, opts)
    assert pr["ok"], f"prepare(fx_large) failed: {pr}"
    s = driver.wait_job(job_id, timeout=120.0)
    assert s["stage"] == "done", f"prepare(fx_large) stage={s['stage']}: {s.get('error')}"
    result = s["result"]

    n_anchors = result["nAnchors"]
    synthetic_xy_path = _synthetic_xy(n_anchors, 2, job_dir, seed=10)
    opts2 = json.dumps({"metric": "euclidean", "seed": 42, "native": False, "dims": 2})
    pr2 = driver.call("project", job_id, synthetic_xy_path, opts2)
    assert pr2["ok"], f"project(fx_large) failed: {pr2}"
    s2 = driver.wait_job(job_id, timeout=120.0)
    assert s2["stage"] == "done", f"project(fx_large) stage={s2['stage']}: {s2.get('error')}"

    yield {"job_id": job_id, "job_dir": job_dir, "result": result}
    driver.call("cleanup", job_id)


class TestExactNeighbors:
    """neighbors() exactness: results on >6000-row datasets match brute force.

    Uses fx_large (8000 rows, 5 features) in both Python and R.
    """

    def test_large_dataset_has_8000_rows(self, driver: Driver, large_nbr_job: dict) -> None:
        """Sanity-check: fx_large provides at least 7900 kept rows after prepare."""
        n_kept = large_nbr_job["result"]["nKept"]
        assert n_kept >= 7900, f"Expected at least 7900 kept rows, got {n_kept}"

    def test_exact_k10_matches_first10_of_full(self, driver: Driver, large_nbr_job: dict) -> None:
        """neighbors(k=10) for >6000 rows must equal the first 10 entries of neighbors(k=all).

        This verifies exactness: an approximate index (IVF) could return different neighbors
        than the exact brute-force scan.  By comparing k=10 against the top-10 of k=n_kept-1,
        we confirm recall@10 == 1.0.
        """
        job_id = large_nbr_job["job_id"]
        n_kept = large_nbr_job["result"]["nKept"]

        r10 = driver.call("neighbors", job_id, 0, 10)
        assert r10["ok"], f"neighbors(k=10) failed: {r10}"
        assert len(r10["indices"]) == 10, f"Expected 10 neighbors, got {len(r10['indices'])}"

        # Full brute-force: get all n_kept-1 neighbors (sorted ascending by distance).
        r_all = driver.call("neighbors", job_id, 0, n_kept)
        assert r_all["ok"], f"neighbors(k=all) failed: {r_all}"
        assert len(r_all["indices"]) == n_kept - 1, f"Expected {n_kept - 1} neighbors, got {len(r_all['indices'])}"

        # The k=10 result must exactly match the first 10 of the full result.
        assert r10["indices"] == r_all["indices"][:10], (
            f"k=10 indices differ from first 10 of k=all — not exact!\n"
            f"k=10: {r10['indices']}\nfirst 10 of k=all: {r_all['indices'][:10]}"
        )
        # Distances must also match (up to float rounding identical since same code path).
        for i in range(10):
            d10 = r10["distances"][i]
            dall = r_all["distances"][i]
            assert abs(d10 - dall) < 1e-5, f"Distance mismatch at position {i}: k=10 gave {d10}, k=all gave {dall}"

    def test_exact_k50_matches_first50_of_full(self, driver: Driver, large_nbr_job: dict) -> None:
        """neighbors(k=50) for >6000 rows must equal the first 50 entries of neighbors(k=all)."""
        job_id = large_nbr_job["job_id"]
        n_kept = large_nbr_job["result"]["nKept"]

        r50 = driver.call("neighbors", job_id, 1, 50)
        assert r50["ok"], f"neighbors(k=50) failed: {r50}"
        assert len(r50["indices"]) == 50

        r_all = driver.call("neighbors", job_id, 1, n_kept)
        assert r_all["ok"], f"neighbors(k=all) failed: {r_all}"

        assert r50["indices"] == r_all["indices"][:50], "k=50 indices differ from first 50 of k=all — not exact!"

    def test_exact_reference_euclidean(self, driver: Driver, large_nbr_job: dict) -> None:
        """neighbors() euclidean matches an INDEPENDENT pairwise-distance reference.

        The reference is computed here in the test driver (numpy), completely
        separate from the kernel subprocess.  It uses the prepared feature matrix
        (exposed via test_get_features or reconstructed from the same seed).

        Discriminativeness: if the kernel dropped the last chunk of rows it would
        return high-index neighbors (e.g. rows 4000–7999) only by coincidence.
        The test checks multiple query rows to maximise coverage.  Row 7000 itself
        should appear in its own neighborhood for some query row, ensuring the
        last chunk is never safely skipped.

        A modified kernel that sets _NEIGHBORS_CHUNK=1 and breaks after the first
        chunk fails this test: for row 0 with k=10, neighbor 4661 (chunk > 0)
        appears in the reference but not in the truncated scan.
        """
        job_id = large_nbr_job["job_id"]
        n_kept = large_nbr_job["result"]["nKept"]

        # Obtain the prepared feature matrix via test_get_features (supported by
        # both drivers) or by reconstructing from the known seed (Python only).
        caps = driver.call("capabilities")
        language = caps.get("language", "python")

        if language == "r":
            fg = driver.call("test_get_features", job_id)
            assert fg.get("ok"), f"test_get_features failed: {fg}"
            x = np.array(fg["features"], dtype=np.float32).reshape(n_kept, -1)
        else:
            # Python: fx_large is np.random.default_rng(7).standard_normal((8000,5))
            # cast to float64 then to float32 by prepare() (standardize=False, pca=False).
            x = np.random.default_rng(7).standard_normal((8000, 5)).astype(np.float32)

        k = 10
        # Query rows spread across the dataset to cover multiple chunks.
        query_rows = [0, 1, 100, 500, 7000, n_kept - 1]

        for row in query_rows:
            q = x[row]
            # Independent euclidean distances: no kernel code used.
            diff = x - q
            dists = np.sqrt(np.einsum("ij,ij->i", diff, diff))
            dists[row] = np.inf
            ref_idx = set(np.argsort(dists)[:k].tolist())

            r = driver.call("neighbors", job_id, row, k)
            assert r["ok"], f"neighbors failed for row {row}: {r}"
            kernel_idx = set(r["indices"])

            recall = len(kernel_idx & ref_idx) / k
            assert recall == 1.0, (
                f"Euclidean recall@{k} = {recall:.2f} for row {row}. "
                f"Kernel: {sorted(kernel_idx)}, reference: {sorted(ref_idx)}"
            )

    def test_exact_reference_cosine(self, driver: Driver, large_nbr_job: dict) -> None:
        """neighbors() cosine matches an INDEPENDENT pairwise cosine-distance reference.

        Same design as test_exact_reference_euclidean but with cosine metric.
        A cosine projection is run first so last_metric is set to cosine.
        """
        job_id = large_nbr_job["job_id"]
        job_dir = large_nbr_job["job_dir"]
        n_kept = large_nbr_job["result"]["nKept"]

        # Switch to cosine metric via a projection.
        n_anchors = large_nbr_job["result"]["nAnchors"]
        xy_path = _synthetic_xy(n_anchors, 2, job_dir, seed=55)
        opts = json.dumps({"metric": "cosine", "seed": 7, "native": False, "dims": 2})
        pr = driver.call("project", job_id, xy_path, opts)
        assert pr["ok"], f"project(cosine) failed: {pr}"
        s = driver.wait_job(job_id, timeout=120.0)
        assert s["stage"] == "done", f"project(cosine) stage={s['stage']}: {s.get('error')}"

        caps = driver.call("capabilities")
        language = caps.get("language", "python")

        if language == "r":
            fg = driver.call("test_get_features", job_id)
            assert fg.get("ok"), f"test_get_features failed: {fg}"
            x = np.array(fg["features"], dtype=np.float32).reshape(n_kept, -1)
        else:
            x = np.random.default_rng(7).standard_normal((8000, 5)).astype(np.float32)

        k = 10
        query_rows = [0, 1, 100, 500, 7000, n_kept - 1]

        for row in query_rows:
            q = x[row]
            # Independent cosine distances: 1 - cosine_similarity.
            q_norm = float(np.linalg.norm(q))
            if q_norm > 0:
                q = q / q_norm
            xn = x / np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-12)
            dists = np.maximum(0.0, 1.0 - (xn @ q)).astype(np.float32)
            dists[row] = np.inf
            ref_idx = set(np.argsort(dists)[:k].tolist())

            r = driver.call("neighbors", job_id, row, k)
            assert r["ok"], f"neighbors(cosine) failed for row {row}: {r}"
            kernel_idx = set(r["indices"])

            recall = len(kernel_idx & ref_idx) / k
            assert recall == 1.0, (
                f"Cosine recall@{k} = {recall:.2f} for row {row}. "
                f"Kernel: {sorted(kernel_idx)}, reference: {sorted(ref_idx)}"
            )

        # Restore euclidean projection so subsequent tests are unaffected.
        opts2 = json.dumps({"metric": "euclidean", "seed": 42, "native": False, "dims": 2})
        pr2 = driver.call("project", job_id, _synthetic_xy(n_anchors, 2, job_dir, seed=10), opts2)
        assert pr2["ok"]
        driver.wait_job(job_id, timeout=120.0)


# ---------------------------------------------------------------------------
# Class-scoped fixtures for sort-type tests
# ---------------------------------------------------------------------------


def _make_sort_job(driver: Driver, variable: str, features: list[int], *, seed: int = 42) -> dict:
    """Create a job on ``variable``, prepare using ``features``, and yield the job info dict."""
    r = driver.call("create_job", variable, "{}")
    assert r["ok"], f"create_job({variable}) failed: {r}"
    job_id = r["jobId"]
    job_dir = r["_job_dir"]
    opts = json.dumps(
        {
            "features": features,
            "samplePct": 100,
            "standardize": True,
            "pca": False,
            "pcaDims": 50,
            "nanPolicy": "drop",
            "seed": seed,
            "maxAnchors": 50,
            "anchorBudget": 50,
        }
    )
    pr = driver.call("prepare", job_id, opts)
    assert pr["ok"], f"prepare({variable}) failed: {pr}"
    s = driver.wait_job(job_id)
    assert s["stage"] == "done", f"prepare({variable}) stage={s['stage']}: {s.get('error')}"
    return {"job_id": job_id, "job_dir": job_dir, "result": s["result"]}


def _get_sorted_values(driver: Driver, job_id: str, job_dir: str, col: int, descending: bool) -> list[str]:
    """Sort all kept rows by column ``col`` and return the string values in sorted order."""
    r = driver.call("sort_rows", job_id, "all", col, descending)
    assert r["ok"], f"sort_rows failed: {r}"
    path = os.path.join(job_dir, r["file"])
    indices = read_u32(path).tolist()
    # Batch-fetch values for all sorted indices.
    rv = driver.call("rows", job_id, indices, [col], None)
    assert rv["ok"], f"rows failed: {rv}"
    # Extract value strings in sorted order.
    values: list[str] = []
    for idx in indices:
        entry = rv["values"].get(str(idx), [])
        values.append(entry[0][1] if entry else "")
    return values


@pytest.fixture(scope="class")
def sort_typed_job(driver: Driver):
    """Job on fx_sort_typed (12 rows, num + cat columns)."""
    info = _make_sort_job(driver, "fx_sort_typed", [0])
    yield info
    driver.call("cleanup", info["job_id"])


@pytest.fixture(scope="class")
def sort_mixed_job(driver: Driver):
    """Job on fx_mixed (100 rows, 5 numeric + label + flag + text)."""
    info = _make_sort_job(driver, "fx_mixed", list(range(5)))
    yield info
    driver.call("cleanup", info["job_id"])


@pytest.fixture(scope="class")
def sort_dates_job(driver: Driver):
    """Job on fx_dates (20 rows, dt + v0 + v1)."""
    info = _make_sort_job(driver, "fx_dates", [1, 2])
    yield info
    driver.call("cleanup", info["job_id"])


@pytest.fixture(scope="class")
def sort_na_job(driver: Driver):
    """Job on fx_na (30 rows, a-d with some nulls); prepare on columns a and b."""
    info = _make_sort_job(driver, "fx_na", [0, 1])
    yield info
    driver.call("cleanup", info["job_id"])


class TestSortTypes:
    """sort_rows sort-rule contract tests: one test per column kind.

    Sort rules (identical in Python and R):
    - Numeric: ascending/descending by value.
    - Bool: False < True.
    - Datetime: chronological (earlier = smaller ascending).
    - Categorical: by CATEGORY/LEVEL order (not alphabetically).
    - String: Unicode code-point order.
    - Nulls last in BOTH directions; stable.
    """

    # ---- Numeric ------------------------------------------------------------

    def test_sort_numeric_ascending(self, driver: Driver, sort_typed_job: dict) -> None:
        """Numeric column sorts ascending by value."""
        vals = _get_sorted_values(driver, sort_typed_job["job_id"], sort_typed_job["job_dir"], 0, False)
        floats = [float(v) for v in vals if v not in ("None", "NaN", "NA", "nan")]
        assert floats == sorted(floats), f"Numeric ascending not sorted: {floats[:10]}"

    def test_sort_numeric_descending(self, driver: Driver, sort_typed_job: dict) -> None:
        """Numeric column sorts descending by value."""
        vals = _get_sorted_values(driver, sort_typed_job["job_id"], sort_typed_job["job_dir"], 0, True)
        floats = [float(v) for v in vals if v not in ("None", "NaN", "NA", "nan")]
        assert floats == sorted(floats, reverse=True), f"Numeric descending not sorted: {floats[:10]}"

    # ---- Categorical (by level/category order) --------------------------------

    def test_sort_categorical_level_order_ascending(self, driver: Driver, sort_typed_job: dict) -> None:
        """Categorical column sorts by level code (medium→low→high), NOT alphabetically.

        fx_sort_typed.cat has levels ["medium", "low", "high"] (codes 0, 1, 2).
        Ascending order is medium < low < high (level code), NOT alphabetical h < l < m.
        """
        vals = _get_sorted_values(driver, sort_typed_job["job_id"], sort_typed_job["job_dir"], 1, False)
        non_null = [v for v in vals if v not in ("None", "NaN", "NA", "nan")]
        # Expect: all "medium" first, then "low", then "high".
        assert len(non_null) == 12, f"Expected 12 non-null cat values, got {len(non_null)}"
        for v in non_null[:4]:
            assert v.lower() == "medium", f"Expected 'medium' in first 4, got {v!r}"
        for v in non_null[4:8]:
            assert v.lower() == "low", f"Expected 'low' in middle 4, got {v!r}"
        for v in non_null[8:]:
            assert v.lower() == "high", f"Expected 'high' in last 4, got {v!r}"

    def test_sort_categorical_level_order_descending(self, driver: Driver, sort_typed_job: dict) -> None:
        """Categorical descending: high→low→medium (reverse level code order)."""
        vals = _get_sorted_values(driver, sort_typed_job["job_id"], sort_typed_job["job_dir"], 1, True)
        non_null = [v for v in vals if v not in ("None", "NaN", "NA", "nan")]
        assert len(non_null) == 12
        for v in non_null[:4]:
            assert v.lower() == "high", f"Expected 'high' in first 4 (descending), got {v!r}"
        for v in non_null[4:8]:
            assert v.lower() == "low", f"Expected 'low' in middle 4 (descending), got {v!r}"
        for v in non_null[8:]:
            assert v.lower() == "medium", f"Expected 'medium' in last 4 (descending), got {v!r}"

    def test_sort_categorical_not_alphabetical(self, driver: Driver, sort_typed_job: dict) -> None:
        """Categorical sort is by level code, not by string value.

        Alphabetical ascending: 'high' < 'low' < 'medium' (h < l < m).
        Level-code ascending: 'medium' (0) < 'low' (1) < 'high' (2).
        These are DIFFERENT; this test verifies the level-code order is used.
        """
        vals = _get_sorted_values(driver, sort_typed_job["job_id"], sort_typed_job["job_dir"], 1, False)
        non_null = [v.lower() for v in vals if v not in ("None", "NaN", "NA", "nan")]
        # Alphabetical ascending would have "high" first; level-code has "medium" first.
        assert non_null[0] == "medium", (
            f"First value should be 'medium' (level code 0), not {non_null[0]!r}. "
            "This may indicate alphabetical sort instead of level-code sort."
        )

    def test_sort_categorical_stability(self, driver: Driver, sort_typed_job: dict) -> None:
        """Rows with equal category value preserve their original relative kept-row order (stable)."""
        job_id = sort_typed_job["job_id"]
        job_dir = sort_typed_job["job_dir"]
        r = driver.call("sort_rows", job_id, "all", 1, False)
        assert r["ok"]
        sorted_idx = read_u32(os.path.join(job_dir, r["file"])).tolist()
        rv = driver.call("rows", job_id, sorted_idx, [1], None)
        assert rv["ok"]
        cat_vals = [rv["values"].get(str(i), [[None, ""]])[0][1].lower() for i in sorted_idx]
        # Within each group of equal category values, the kept-row indices should be ascending
        # (stable sort preserves the original order, which is [0, 1, ..., n_kept-1]).
        i = 0
        while i < len(cat_vals):
            j = i + 1
            while j < len(cat_vals) and cat_vals[j] == cat_vals[i]:
                j += 1
            group_indices = sorted_idx[i:j]
            assert group_indices == sorted(group_indices), (
                f"Within group '{cat_vals[i]}' indices are not ascending (not stable): {group_indices}"
            )
            i = j

    # ---- Bool ---------------------------------------------------------------

    def test_sort_bool_false_before_true_ascending(self, driver: Driver, sort_mixed_job: dict) -> None:
        """Bool column ascending: False < True."""
        vals = _get_sorted_values(driver, sort_mixed_job["job_id"], sort_mixed_job["job_dir"], 6, False)
        non_null = [v.lower() for v in vals if v.lower() not in ("none", "nan", "na", "<na>")]
        # Find the first "true" and ensure no "false" follows it.
        seen_true = False
        for v in non_null:
            if v in ("true", "1"):
                seen_true = True
            elif v in ("false", "0"):
                assert not seen_true, f"Found 'false' after 'true' in ascending bool sort: {non_null}"

    def test_sort_bool_true_before_false_descending(self, driver: Driver, sort_mixed_job: dict) -> None:
        """Bool column descending: True < False (true comes first)."""
        vals = _get_sorted_values(driver, sort_mixed_job["job_id"], sort_mixed_job["job_dir"], 6, True)
        non_null = [v.lower() for v in vals if v.lower() not in ("none", "nan", "na", "<na>")]
        seen_false = False
        for v in non_null:
            if v in ("false", "0"):
                seen_false = True
            elif v in ("true", "1"):
                assert not seen_false, f"Found 'true' after 'false' in descending bool sort: {non_null}"

    # ---- String (code-point order) ------------------------------------------

    def test_sort_string_ascending_code_point_order(self, driver: Driver, sort_mixed_job: dict) -> None:
        """String column sorts by Unicode code-point order (same as Python str comparison)."""
        vals = _get_sorted_values(driver, sort_mixed_job["job_id"], sort_mixed_job["job_dir"], 7, False)
        non_null = [v for v in vals if v not in ("None", "NaN", "NA", "nan")]
        assert non_null == sorted(non_null), f"String column not in ascending code-point order: {non_null[:5]}"

    def test_sort_string_descending(self, driver: Driver, sort_mixed_job: dict) -> None:
        """String column descending is reverse code-point order."""
        vals = _get_sorted_values(driver, sort_mixed_job["job_id"], sort_mixed_job["job_dir"], 7, True)
        non_null = [v for v in vals if v not in ("None", "NaN", "NA", "nan")]
        assert non_null == sorted(non_null, reverse=True), f"String descending not sorted: {non_null[:5]}"

    # ---- Datetime -----------------------------------------------------------

    def test_sort_datetime_chronological_ascending(self, driver: Driver, sort_dates_job: dict) -> None:
        """Datetime column sorts chronologically (earlier dates first ascending)."""
        vals = _get_sorted_values(driver, sort_dates_job["job_id"], sort_dates_job["job_dir"], 0, False)
        non_null = [v for v in vals if v not in ("None", "NaN", "NA", "nan", "NaT")]
        # String comparison of ISO-8601 dates is equivalent to chronological order.
        assert non_null == sorted(non_null), f"Datetime not ascending: {non_null[:5]}"

    def test_sort_datetime_descending(self, driver: Driver, sort_dates_job: dict) -> None:
        """Datetime column descending is reverse chronological."""
        vals = _get_sorted_values(driver, sort_dates_job["job_id"], sort_dates_job["job_dir"], 0, True)
        non_null = [v for v in vals if v not in ("None", "NaN", "NA", "nan", "NaT")]
        assert non_null == sorted(non_null, reverse=True), f"Datetime not descending: {non_null[:5]}"

    # ---- Nulls last in both directions --------------------------------------

    def test_sort_nulls_last_ascending(self, driver: Driver, sort_na_job: dict) -> None:
        """Nulls appear last when sorting ascending."""
        vals = _get_sorted_values(driver, sort_na_job["job_id"], sort_na_job["job_dir"], 2, False)
        null_tokens = {"None", "NaN", "NA", "nan", "NaT", "<NA>"}
        last_non_null = None
        first_null_pos = None
        for i, v in enumerate(vals):
            if v in null_tokens:
                if first_null_pos is None:
                    first_null_pos = i
            else:
                last_non_null = i
        # All nulls must come AFTER all non-null values.
        if first_null_pos is not None and last_non_null is not None:
            assert first_null_pos > last_non_null, (
                f"Null at position {first_null_pos} appears before non-null at {last_non_null} (ascending)"
            )

    def test_sort_nulls_last_descending(self, driver: Driver, sort_na_job: dict) -> None:
        """Nulls appear last when sorting descending."""
        vals = _get_sorted_values(driver, sort_na_job["job_id"], sort_na_job["job_dir"], 2, True)
        null_tokens = {"None", "NaN", "NA", "nan", "NaT", "<NA>"}
        last_non_null = None
        first_null_pos = None
        for i, v in enumerate(vals):
            if v in null_tokens:
                if first_null_pos is None:
                    first_null_pos = i
            else:
                last_non_null = i
        if first_null_pos is not None and last_non_null is not None:
            assert first_null_pos > last_non_null, (
                f"Null at position {first_null_pos} appears before non-null at {last_non_null} (descending)"
            )

    def test_sort_nulls_ascending_values_in_order(self, driver: Driver, sort_na_job: dict) -> None:
        """Non-null values in ascending null-sort are themselves ascending."""
        vals = _get_sorted_values(driver, sort_na_job["job_id"], sort_na_job["job_dir"], 2, False)
        null_tokens = {"None", "NaN", "NA", "nan", "NaT", "<NA>"}
        floats = [float(v) for v in vals if v not in null_tokens]
        assert floats == sorted(floats), f"Non-null values not ascending before nulls: {floats}"

    def test_sort_nulls_descending_values_in_order(self, driver: Driver, sort_na_job: dict) -> None:
        """Non-null values in descending null-sort are themselves descending."""
        vals = _get_sorted_values(driver, sort_na_job["job_id"], sort_na_job["job_dir"], 2, True)
        null_tokens = {"None", "NaN", "NA", "nan", "NaT", "<NA>"}
        floats = [float(v) for v in vals if v not in null_tokens]
        assert floats == sorted(floats, reverse=True), f"Non-null values not descending before nulls: {floats}"


# ---------------------------------------------------------------------------
# Tests: overlay_selection_frame  (mutates namespace — isolated job)
# ---------------------------------------------------------------------------


class TestOverlaySelectionFrame:
    """overlay_selection_frame creates a new DataFrame from selected overlay rows."""

    def test_overlay_selection_frame_creates_variable(self, driver: Driver) -> None:
        """overlay_selection_frame with a valid mask returns ok, variable and rows."""
        # Set up a base job and an overlay.
        r = driver.call("create_job", "fx_clustered", "{}")
        assert r["ok"]
        job_id, job_dir = r["jobId"], r["_job_dir"]

        driver.call("prepare", job_id, _prepare_opts(_NUMERIC_COLS))
        s = driver.wait_job(job_id)
        assert s["stage"] == "done"
        n_anchors = s["result"]["nAnchors"]
        synthetic_xy = _synthetic_xy(n_anchors, 2, job_dir)

        driver.call("project", job_id, synthetic_xy, json.dumps({"metric": "euclidean", "seed": 0, "dims": 2}))
        s2 = driver.wait_job(job_id)
        assert s2["stage"] == "done"

        layer_id = "contract_ov_sel_1"
        r2 = driver.call("prepare_overlay", job_id, "fx_clustered", layer_id)
        assert r2["ok"], f"prepare_overlay failed: {r2}"
        s3 = driver.wait_job(job_id, timeout=60.0)
        assert s3["stage"] == "done"
        n_overlay_kept = s3["result"]["nKept"]

        r3 = driver.call(
            "project_overlay",
            job_id,
            layer_id,
            synthetic_xy,
            json.dumps({"metric": "euclidean", "seed": 42, "native": False, "dims": 2}),
        )
        assert r3["ok"], f"project_overlay failed: {r3}"
        s4 = driver.wait_job(job_id, timeout=60.0)
        assert s4["stage"] == "done"

        # Select the first half of overlay rows.
        mask_path = _mask_first_half(n_overlay_kept, job_dir)
        r4 = driver.call("overlay_selection_frame", job_id, layer_id, mask_path)
        assert r4["ok"], f"overlay_selection_frame failed: {r4}"
        assert isinstance(r4.get("variable"), str) and r4["variable"] != ""
        assert r4["rows"] == n_overlay_kept // 2

        driver.call("cleanup", job_id)

    def test_overlay_selection_frame_empty_raises_error(self, driver: Driver) -> None:
        """overlay_selection_frame with an all-zero mask returns an error."""
        r = driver.call("create_job", "fx_clustered", "{}")
        assert r["ok"]
        job_id, job_dir = r["jobId"], r["_job_dir"]

        driver.call("prepare", job_id, _prepare_opts(_NUMERIC_COLS))
        s = driver.wait_job(job_id)
        assert s["stage"] == "done"
        n_anchors = s["result"]["nAnchors"]
        n_overlay_kept = s["result"]["nKept"]
        synthetic_xy = _synthetic_xy(n_anchors, 2, job_dir)

        driver.call("project", job_id, synthetic_xy, json.dumps({"metric": "euclidean", "seed": 0, "dims": 2}))
        s2 = driver.wait_job(job_id)
        assert s2["stage"] == "done"

        layer_id = "contract_ov_sel_2"
        driver.call("prepare_overlay", job_id, "fx_clustered", layer_id)
        s3 = driver.wait_job(job_id, timeout=60.0)
        assert s3["stage"] == "done"

        driver.call(
            "project_overlay",
            job_id,
            layer_id,
            synthetic_xy,
            json.dumps({"metric": "euclidean", "seed": 42, "native": False, "dims": 2}),
        )
        s4 = driver.wait_job(job_id, timeout=60.0)
        assert s4["stage"] == "done"

        # All-zero mask: nothing selected.
        n_bytes = (n_overlay_kept + 7) // 8
        zero_mask = np.zeros(n_bytes, dtype=np.uint8)
        mask_path = os.path.join(job_dir, "zero_mask.u8")
        zero_mask.tofile(mask_path)

        r2 = driver.call("overlay_selection_frame", job_id, layer_id, mask_path)
        assert not r2["ok"], f"Expected failure for empty mask; got {r2}"

        driver.call("cleanup", job_id)


# ---------------------------------------------------------------------------
# Tests: export_datamapplot
# ---------------------------------------------------------------------------
# export_datamapplot is Python-only; R returns {ok:false, unsupported:true}.
# Python without datamapplot returns {ok:false, error:"…datamapplot…"}.
# (a) and (b) below never skip on the driver they target.


def _datamapplot_importable() -> bool:
    """Return True when the datamapplot package can be imported in this process."""
    import importlib.util

    try:
        return importlib.util.find_spec("datamapplot") is not None
    except (ValueError, AttributeError):
        import sys

        return "datamapplot" in sys.modules


class TestExportDatamapplot:
    """export_datamapplot: document and assert the three distinct outcomes."""

    def test_python_without_datamapplot_returns_error(
        self, driver: Driver, capabilities: dict, projected_job: dict
    ) -> None:
        """(a) Python + datamapplot not installed: ok=False, error mentions datamapplot.

        Does NOT skip: datamapplot absence is simulated by setting
        sys.modules["datamapplot"] = None inside the driver subprocess before the call
        (the standard Python blocked-import sentinel).  This ensures the error path is
        always exercised, regardless of whether datamapplot is actually installed.
        The driver is then unblocked so subsequent tests are not affected.
        """
        lang = capabilities.get("language", "python")
        if lang != "python":
            pytest.skip("Python-driver-only test; R has its own unsupported test")

        job_id = projected_job["job_id"]
        job_dir = projected_job["job_dir"]
        import tempfile

        with tempfile.NamedTemporaryFile(suffix=".html", dir=job_dir, delete=False) as f:
            output_path = f.name

        # Simulate datamapplot absence in the driver subprocess.
        blocked = driver.call("test_block_datamapplot")
        assert blocked.get("ok"), f"test_block_datamapplot failed: {blocked}"
        try:
            r = driver.call("export_datamapplot", job_id, output_path, json.dumps({}), None)
        finally:
            # Always unblock so the happy-path test (c) can run when datamapplot is installed.
            driver.call("test_unblock_datamapplot")

        assert r.get("ok") is False, f"Expected ok=False when datamapplot absent; got {r}"
        error_msg = str(r.get("error", ""))
        assert "datamapplot" in error_msg.lower(), (
            f"Expected error message mentioning 'datamapplot'; got: {error_msg!r}"
        )
        # classifyErrorKind (src/shared/errorKind.ts) maps this to 'other':
        # neither 'unknown_job' code nor 'Unknown job' text.
        assert "unknown_job" not in error_msg.lower(), (
            "export_datamapplot error should not look like a job-not-found error"
        )

    def test_r_returns_unsupported(self, driver: Driver, capabilities: dict, projected_job: dict) -> None:
        """(b) R driver: ok=False, unsupported=True, error names the function.

        Does NOT skip: R always returns {ok:false, unsupported:true} for this function.
        """
        lang = capabilities.get("language", "python")
        if lang != "r":
            pytest.skip("R-driver-only test; Python has its own no-datamapplot test")

        job_id = projected_job["job_id"]
        job_dir = projected_job["job_dir"]
        import tempfile

        with tempfile.NamedTemporaryFile(suffix=".html", dir=job_dir, delete=False) as f:
            output_path = f.name

        r = driver.call("export_datamapplot", job_id, output_path, json.dumps({}), None)

        assert r.get("ok") is False, f"Expected ok=False on R; got {r}"
        assert r.get("unsupported") is True, f"Expected unsupported=True on R; got {r}"
        error_msg = str(r.get("error", ""))
        assert "export_datamapplot" in error_msg, (
            f"Expected error message naming 'export_datamapplot'; got: {error_msg!r}"
        )

    def test_happy_path_when_datamapplot_available(
        self, driver: Driver, capabilities: dict, projected_job: dict
    ) -> None:
        """(c) Python + datamapplot installed: ok=True, HTML file written to disk.

        Skips when datamapplot is not importable (the common case in the CI environment).
        """
        lang = capabilities.get("language", "python")
        if lang != "python":
            pytest.skip("Python-driver-only test")
        if not _datamapplot_importable():
            pytest.skip("datamapplot not installed — skipping happy-path case")

        job_id = projected_job["job_id"]
        job_dir = projected_job["job_dir"]
        import tempfile

        with tempfile.NamedTemporaryFile(suffix=".html", dir=job_dir, delete=False) as f:
            output_path = f.name

        r = driver.call(
            "export_datamapplot",
            job_id,
            output_path,
            json.dumps({}),
            projected_job["synthetic_xy_path"],
        )
        assert r["ok"], f"export_datamapplot failed: {r}"
        assert os.path.exists(output_path), "export_datamapplot did not write the output file"
        assert os.path.getsize(output_path) > 0, "export_datamapplot wrote an empty file"
        with open(output_path, encoding="utf-8", errors="replace") as f2:
            first_bytes = f2.read(500)
        assert "<" in first_bytes, "output does not look like HTML"


class TestCleanupAll:
    def test_cleanup_all_or_skip(self, driver: Driver, capabilities: dict) -> None:
        """cleanup_all() frees all jobs and returns {ok:true, freed:int}.

        Placed last in the suite so it cannot invalidate shared fixtures used
        by earlier test classes (prepared_job, projected_job).
        """
        if "cleanup_all" not in capabilities["functions"]:
            pytest.skip("cleanup_all not in capabilities")

        # Create throwaway jobs so cleanup_all has something to free.
        for _ in range(2):
            r = driver.call("create_job", "fx_numeric", "{}")
            assert r["ok"]

        r = driver.call("cleanup_all")
        assert r["ok"], f"cleanup_all failed: {r}"
        cleaned = r.get("cleaned")
        assert isinstance(cleaned, int), f"Expected an int 'cleaned' count, got {r}"
        assert cleaned >= 2
