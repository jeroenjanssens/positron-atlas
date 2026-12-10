"""Golden equality tests for compare_selection (O6 R1b).

Each test runs the original per-column reference implementation and the new
vectorized kernel implementation on the same data and asserts that the
numeric effects, meanAll, and meanSelected agree to 1e-9 relative tolerance
(and that categorical shares are bit-identical).

Constant columns (sd == 0) are EXCLUDED by both implementations —
they do not appear with effect=0.  This is documented in docs/kernel-contract.md.
"""

from __future__ import annotations

import json
import time
from typing import Any

import numpy as np
import pandas as pd
import polars as pl
import pytest

import positron_atlas_kernel as pak

# ---------------------------------------------------------------------------
# Helpers shared with test_kernel.py
# ---------------------------------------------------------------------------


def J(s: str) -> Any:
    return json.loads(s)


def wait(job_id: str, timeout: float = 60.0) -> dict:
    t0 = time.time()
    while time.time() - t0 < timeout:
        st = J(pak.status(job_id))
        if st["stage"] in ("done", "error", "cancelled"):
            return st
        time.sleep(0.01)
    raise TimeoutError(st)


@pytest.fixture
def ns(monkeypatch):
    space: dict = {}
    monkeypatch.setattr(pak, "_user_ns", lambda: space)
    return space


def _write_mask(path, mask: np.ndarray) -> str:
    """Write a boolean mask as packed bits (little-endian), return path string."""
    n = len(mask)
    n_bytes = (n + 7) // 8
    buf = np.zeros(n_bytes, dtype=np.uint8)
    for i, v in enumerate(mask):
        if v:
            buf[i // 8] |= 1 << (i % 8)
    buf.tofile(path)
    return str(path)


def _make_job(
    ns, df, tmp_path, *, feature_cols: list[int] | None = None, samplePct: int = 100
) -> tuple[str, np.ndarray]:
    """Create and prepare a job; return (job_id, kept_idx).

    ``feature_cols`` must exclude constant columns and categorical columns
    (prepare() rejects them).  Defaults to all columns when None.
    """
    ns["_gold_df"] = df
    jid = J(pak.create_job("_gold_df", str(tmp_path)))["jobId"]
    if feature_cols is None:
        n_cols = df.shape[1] if hasattr(df, "shape") else len(df.columns)
        feature_cols = list(range(n_cols))
    opts = {"features": feature_cols, "samplePct": samplePct, "seed": 0}
    assert J(pak.prepare(jid, json.dumps(opts)))["ok"]
    st = wait(jid)
    assert st["stage"] == "done", st
    return jid, pak._JOBS[jid].kept_idx


# ---------------------------------------------------------------------------
# Reference implementation: original per-column loop, ddof=0
# ---------------------------------------------------------------------------


def _compare_selection_reference(
    df_pd: pd.DataFrame,
    rows_all: np.ndarray,
    rows_sel: np.ndarray,
) -> dict:
    """
    Original per-column compare_selection (Python, ddof=0).

    Copied from main-branch search.py logic.  Constant columns (sd == 0) are
    EXCLUDED; they do not appear with effect=0.
    """
    numeric: list[dict] = []
    categorical: list[dict] = []

    for col_name in df_pd.columns:
        series = df_pd[col_name]
        dtype = series.dtype
        try:
            if pd.api.types.is_bool_dtype(dtype):
                a = series.iloc[rows_all].to_numpy(dtype=float, na_value=np.nan)
                b = series.iloc[rows_sel].to_numpy(dtype=float, na_value=np.nan)
            elif pd.api.types.is_numeric_dtype(dtype):
                a = series.iloc[rows_all].to_numpy(dtype=float, na_value=np.nan)
                b = series.iloc[rows_sel].to_numpy(dtype=float, na_value=np.nan)
            elif pd.api.types.is_categorical_dtype(dtype) or pd.api.types.is_object_dtype(dtype):
                a_raw = series.iloc[rows_all].fillna("").astype(str).to_numpy()
                b_raw = series.iloc[rows_sel].fillna("").astype(str).to_numpy()
                ua, ca = np.unique(a_raw, return_counts=True)
                if len(ua) > 1000 or len(ua) < 2:
                    continue
                share_all = dict(zip(ua.tolist(), (ca / len(a_raw)).tolist(), strict=False))
                ub, cb = np.unique(b_raw, return_counts=True)
                for v, c in zip(ub.tolist(), cb.tolist(), strict=False):
                    p_sel = c / len(b_raw)
                    p_all = share_all.get(v, 0.0)
                    if p_sel >= 0.05 and p_sel - p_all >= 0.02 and p_sel >= 1.25 * p_all:
                        categorical.append({
                            "column": col_name, "value": v,
                            "shareSelected": p_sel, "shareAll": p_all,
                            "effect": p_sel - p_all,
                        })
                continue
            else:
                continue

            a_fin = a[np.isfinite(a)]
            b_fin = b[np.isfinite(b)]
            if a_fin.size < 2 or b_fin.size == 0:
                continue
            sd = float(a_fin.std())  # ddof=0 — same as new polars/pandas path
            if not np.isfinite(sd) or sd <= 0:
                # Constant column: EXCLUDED (not returned with effect=0)
                continue
            mean_all = float(a_fin.mean())
            mean_sel = float(b_fin.mean())
            numeric.append({
                "column": col_name,
                "isDatetime": False,
                "meanAll": mean_all,
                "meanSelected": mean_sel,
                "effect": (mean_sel - mean_all) / sd,
            })
        except Exception:
            continue

    return {"numeric": numeric, "categorical": categorical}


# ---------------------------------------------------------------------------
# Assertion helper
# ---------------------------------------------------------------------------


def _assert_equal(ref: dict, new: dict, *, rtol: float = 1e-9) -> None:
    """Assert that every column in the NEW output matches the reference.

    The kernel may truncate results to top-N; ref may have more entries.
    For each column the kernel returns, its effect/meanAll/meanSelected must
    match the reference to relative tolerance ``rtol``.
    """
    ref_lookup = {r["column"]: r for r in ref.get("numeric", [])}
    new_num = new.get("numeric", [])

    for nr in new_num:
        col = nr["column"]
        rr = ref_lookup.get(col)
        assert rr is not None, f"Column '{col}' in new output but absent from reference"
        for field in ("effect", "meanAll", "meanSelected"):
            rv, nv = rr.get(field), nr.get(field)
            if rv is None and nv is None:
                continue
            assert rv is not None and nv is not None, (
                f"{col}.{field}: NULL mismatch ref={rv} new={nv}"
            )
            denom = max(abs(rv), 1e-15)
            rel = abs(rv - nv) / denom
            assert rel < rtol, (
                f"{col}.{field}: ref={rv:.10g} new={nv:.10g} rel_err={rel:.2e} > {rtol:.2e}"
            )

    # Categorical: for each entry in the new output, match the reference.
    ref_cat_lk = {(r["column"], r["value"]): r for r in ref.get("categorical", [])}
    for nc in new.get("categorical", []):
        key = (nc["column"], nc["value"])
        rc = ref_cat_lk.get(key)
        assert rc is not None, f"Categorical {key} in new but not in reference"
        assert abs(rc["shareSelected"] - nc["shareSelected"]) < 1e-12
        assert abs(rc["shareAll"] - nc["shareAll"]) < 1e-12


# ---------------------------------------------------------------------------
# Test datasets
# ---------------------------------------------------------------------------

RNG = np.random.default_rng(42)
N = 500


def _make_base_df() -> pd.DataFrame:
    """50 numeric cols, 1 constant col, 1 categorical col."""
    data = {f"n{i}": RNG.normal(i, 1.0, N) for i in range(50)}
    data["const"] = np.full(N, 7.0)      # constant column — must be excluded
    data["cat"] = [f"g{i % 4}" for i in range(N)]
    return pd.DataFrame(data)


def _make_null_df() -> pd.DataFrame:
    """10 numeric cols with ~20 % NaN values."""
    data = {}
    for i in range(10):
        col = RNG.normal(0, 1.0, N).astype(object)
        col[RNG.integers(0, N, N // 5)] = None
        data[f"n{i}"] = col
    return pd.DataFrame(data).astype({f"n{i}": float for i in range(10)})


# ---------------------------------------------------------------------------
# Tests
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("frame_kind", ["pandas", "polars"])
def test_compare_golden_normal(ns, frame_kind, tmp_path):
    """Normal data (no nulls, no constant cols): pandas and polars match reference."""
    df_pd = _make_base_df()
    df = df_pd if frame_kind == "pandas" else pl.from_pandas(df_pd)
    # _make_base_df has 50 numeric (n0–n49) + const + cat; use only n0–n49 as features
    jid, kept = _make_job(ns, df, tmp_path, feature_cols=list(range(50)))

    # Mask: first half of kept rows
    mask = np.zeros(len(kept), dtype=bool)
    mask[: len(kept) // 2] = True
    mask_path = _write_mask(tmp_path / "mask.bin", mask)

    new = J(pak.compare_selection(jid, mask_path))
    assert new["ok"], new

    rows_all = kept
    rows_sel = kept[np.flatnonzero(mask)]
    ref = _compare_selection_reference(df_pd, rows_all, rows_sel)

    _assert_equal(ref, new)

    # Constant column must be absent from both outputs
    all_cols_new = {r["column"] for r in new["numeric"]}
    assert "const" not in all_cols_new, "constant column leaked into new results"


@pytest.mark.parametrize("frame_kind", ["pandas", "polars"])
def test_compare_golden_nulls(ns, frame_kind, tmp_path):
    """Data with ~20 % NaN values: null-handling identical between old and new."""
    df_pd = _make_null_df()
    df = df_pd if frame_kind == "pandas" else pl.from_pandas(df_pd)
    # _make_null_df has 10 numeric cols n0–n9; all usable as features
    jid, kept = _make_job(ns, df, tmp_path, feature_cols=list(range(10)))

    mask = np.zeros(len(kept), dtype=bool)
    mask[: len(kept) // 2] = True
    mask_path = _write_mask(tmp_path / "mask.bin", mask)

    new = J(pak.compare_selection(jid, mask_path))
    assert new["ok"], new

    rows_all = kept
    rows_sel = kept[np.flatnonzero(mask)]
    ref = _compare_selection_reference(df_pd, rows_all, rows_sel)

    _assert_equal(ref, new)


def test_compare_golden_constant_excluded(ns, tmp_path):
    """Constant columns are excluded (not returned with effect=0) in both old and new."""
    # Frame with 2 varying cols and 3 constant cols
    df_pd = pd.DataFrame({
        "vary1": RNG.normal(0, 1.0, N),
        "vary2": RNG.normal(5, 2.0, N),
        "cA": np.ones(N),
        "cB": np.zeros(N),
        "cC": np.full(N, -3.14),
    })
    # Only vary1/vary2 (cols 0,1) as features; constant cols cause prepare() to fail
    jid, kept = _make_job(ns, df_pd, tmp_path, feature_cols=[0, 1])

    mask = np.zeros(len(kept), dtype=bool)
    mask[: len(kept) // 2] = True
    mask_path = _write_mask(tmp_path / "mask.bin", mask)

    new = J(pak.compare_selection(jid, mask_path))
    assert new["ok"], new

    rows_all = kept
    rows_sel = kept[np.flatnonzero(mask)]
    ref = _compare_selection_reference(df_pd, rows_all, rows_sel)

    _assert_equal(ref, new)

    new_cols = {r["column"] for r in new["numeric"]}
    assert new_cols <= {"vary1", "vary2"}, f"Constant cols leaked: {new_cols}"
    assert len(new["numeric"]) == 2


def test_compare_golden_baseline_mask(ns, tmp_path):
    """Custom baseline mask (not all rows): vectorized path matches reference."""
    df_pd = _make_base_df()
    jid, kept = _make_job(ns, df_pd, tmp_path, feature_cols=list(range(50)))

    n_kept = len(kept)
    # Baseline: second half of kept rows; selection: first quarter
    base_mask = np.zeros(n_kept, dtype=bool)
    base_mask[n_kept // 2 :] = True
    sel_mask = np.zeros(n_kept, dtype=bool)
    sel_mask[: n_kept // 4] = True

    sel_path = _write_mask(tmp_path / "sel.bin", sel_mask)
    base_path = _write_mask(tmp_path / "base.bin", base_mask)

    new = J(pak.compare_selection(jid, sel_path, base_path))
    assert new["ok"], new

    rows_all = kept[np.flatnonzero(base_mask)]
    rows_sel = kept[np.flatnonzero(sel_mask)]
    ref = _compare_selection_reference(df_pd, rows_all, rows_sel)

    _assert_equal(ref, new)
