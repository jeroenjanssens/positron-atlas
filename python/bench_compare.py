"""Benchmark compare_selection on MNIST 70 k × 785 and a 1 M × 50 synthetic frame.

    uv run --project python python python/bench_compare.py [--quick]

Outputs one JSON object per row of results, then a summary table.
"""

from __future__ import annotations

import argparse
import json
import os
import statistics
import tempfile
import time

import numpy as np

import positron_atlas_kernel as pak

# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------


def _wait(jid: str) -> dict:
    while True:
        st = json.loads(pak.status(jid))
        if st["stage"] in ("done", "error", "cancelled"):
            if st["stage"] != "done":
                raise RuntimeError(st)
            return st
        time.sleep(0.05)


def _prepare(df, features: list[int] | None = None, pca: bool = False, pca_dims: int = 50):
    """Create a job for *df*, prepare it, and return (job_id, tmp_dir, result)."""
    tmp = tempfile.mkdtemp(prefix="bench_compare_")
    ns: dict = {"__bench_df": df}
    pak._user_ns = lambda: ns  # type: ignore[attr-defined]
    jid_raw = pak.create_job("__bench_df", tmp)
    jid = json.loads(jid_raw)["jobId"]
    n_cols = df.shape[1] if hasattr(df, "shape") else len(df.columns)
    feats = features if features is not None else list(range(n_cols))
    opts = json.dumps({"features": feats, "pca": pca, "pcaDims": pca_dims, "maxAnchors": 1000})
    pak.prepare(jid, opts)
    result = _wait(jid)["result"]
    return jid, tmp, result


def _mask_first_half(n_kept: int, job_dir: str, name: str = "sel_half.u8") -> str:
    n_sel = n_kept // 2
    n_bytes = (n_kept + 7) // 8
    buf = np.zeros(n_bytes, dtype=np.uint8)
    for i in range(n_sel):
        buf[i // 8] |= 1 << (i % 8)
    path = os.path.join(job_dir, name)
    buf.tofile(path)
    return path


def _bench(jid: str, mask_path: str, label: str, trials: int = 3) -> dict:
    times: list[float] = []
    for _ in range(trials):
        t0 = time.perf_counter()
        raw = pak.compare_selection(jid, mask_path)
        t1 = time.perf_counter()
        r = json.loads(raw)
        assert r.get("ok"), f"compare_selection failed: {r}"
        times.append(t1 - t0)
    med = statistics.median(times)
    return {
        "label": label,
        "median_ms": round(med * 1000, 1),
        "min_ms": round(min(times) * 1000, 1),
        "max_ms": round(max(times) * 1000, 1),
        "selected": r["selected"],
        "total": r["total"],
        "numeric_cols": len(r["numeric"]),
        "cat_cols": len(r["categorical"]),
    }


# ---------------------------------------------------------------------------
# dataset loaders
# ---------------------------------------------------------------------------


def _load_mnist_polars():
    import sys

    sys.path.insert(0, os.path.dirname(__file__))
    from positron_atlas_examples import load_mnist  # type: ignore[import-untyped]

    return load_mnist()


def _make_synthetic_1m(d: int = 50, kind: str = "polars"):
    rng = np.random.default_rng(0)
    n = 1_000_000
    centers = rng.normal(0, 5, (10, d)).astype(np.float32)
    x = centers[rng.integers(0, 10, n)] + rng.normal(0, 1, (n, d)).astype(np.float32)
    if kind == "polars":
        import polars as pl

        return pl.from_numpy(x, schema=[f"f{i}" for i in range(d)])
    import pandas as pd

    return pd.DataFrame(x, columns=[f"f{i}" for i in range(d)], copy=False)


# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--quick", action="store_true", help="Small synthetic only")
    ap.add_argument("--trials", type=int, default=3)
    args = ap.parse_args()

    rows: list[dict] = []

    # --- MNIST 70 k × 785 (polars) ---
    if not args.quick:
        print("Loading MNIST …")
        df_mnist = _load_mnist_polars()
        # Only numeric columns (px0..px783 + ink) for features; label and split are categorical.
        import polars as pl  # type: ignore[import-not-found]

        num_idx = [i for i, dt in enumerate(df_mnist.dtypes) if dt.is_numeric()]
        print(f"  MNIST: {df_mnist.shape[0]:,} rows × {df_mnist.shape[1]} cols, {len(num_idx)} numeric features")
        print("  Preparing MNIST job …")
        jid, tmp, result = _prepare(df_mnist, features=num_idx, pca=False)
        n_kept = result["nKept"]
        mask_path = _mask_first_half(n_kept, tmp)
        print(f"  Benchmarking compare_selection on MNIST (nKept={n_kept:,}, trials={args.trials}) …")
        rows.append(_bench(jid, mask_path, f"MNIST 70k×{len(num_idx)} (polars)", args.trials))
        pak.cleanup(jid)

        # MNIST with pandas
        import pandas as pd  # type: ignore[import-not-found]

        df_mnist_pd = df_mnist.select(pl.col(c) for c in df_mnist.columns).to_pandas()  # type: ignore[call-overload]
        print("  Preparing MNIST pandas job …")
        jid2, tmp2, result2 = _prepare(df_mnist_pd, features=num_idx, pca=False)
        n_kept2 = result2["nKept"]
        mask_path2 = _mask_first_half(n_kept2, tmp2)
        print(f"  Benchmarking compare_selection on MNIST pandas (nKept={n_kept2:,}) …")
        rows.append(_bench(jid2, mask_path2, f"MNIST 70k×{len(num_idx)} (pandas)", args.trials))
        pak.cleanup(jid2)

    # --- 1 M × 50 synthetic (polars) ---
    print("Building 1M × 50 synthetic (polars) …")
    df_1m = _make_synthetic_1m(50, "polars")
    jid3, tmp3, result3 = _prepare(df_1m, pca=False)
    n_kept3 = result3["nKept"]
    mask_path3 = _mask_first_half(n_kept3, tmp3)
    print(f"  Benchmarking 1M×50 polars (nKept={n_kept3:,}, trials={args.trials}) …")
    rows.append(_bench(jid3, mask_path3, "1M×50 (polars)", args.trials))
    pak.cleanup(jid3)

    # --- 1 M × 50 synthetic (pandas) ---
    print("Building 1M × 50 synthetic (pandas) …")
    df_1m_pd = _make_synthetic_1m(50, "pandas")
    jid4, tmp4, result4 = _prepare(df_1m_pd, pca=False)
    n_kept4 = result4["nKept"]
    mask_path4 = _mask_first_half(n_kept4, tmp4)
    print(f"  Benchmarking 1M×50 pandas (nKept={n_kept4:,}, trials={args.trials}) …")
    rows.append(_bench(jid4, mask_path4, "1M×50 (pandas)", args.trials))
    pak.cleanup(jid4)

    # --- print results ---
    print("\n=== compare_selection benchmark ===")
    print(f"{'Label':<35} {'median ms':>10} {'min ms':>8} {'max ms':>8}")
    print("-" * 65)
    for r in rows:
        print(f"{r['label']:<35} {r['median_ms']:>10} {r['min_ms']:>8} {r['max_ms']:>8}")
    print()

    # Emit JSON for docs/benchmarks.md
    for r in rows:
        print(json.dumps(r))


if __name__ == "__main__":
    main()
