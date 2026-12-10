"""Lasso selection and comparison.

``compare_selection`` shows how selected rows differ from the whole;
``selection_frame`` creates a new DataFrame from the selected rows.
"""

from __future__ import annotations

# selections (lasso): comparison with all rows, new DataFrame
# --------------------------------------------------------------------------------------


def _read_mask(job: _Job, mask_path: str) -> np.ndarray:
    """Boolean mask over the prepared rows from a file of packed bits (little bit order)."""
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")
    n = len(job.kept_idx)
    packed = np.fromfile(mask_path, dtype=np.uint8)
    if len(packed) != (n + 7) // 8:
        raise ValueError(f"The selection has {len(packed) * 8} bits for {n} prepared rows.")
    return np.unpackbits(packed, bitorder="little")[:n].astype(bool)


def _subsample(idx: np.ndarray, limit: int, seed: int = 0) -> np.ndarray:
    if len(idx) <= limit:
        return idx
    rng = np.random.default_rng(seed)
    return np.sort(rng.choice(idx, size=limit, replace=False))


@_guard
def compare_selection(
    job_id: str,
    mask_path: str,
    baseline_path: str = "",
    max_rows: int = 50_000,
    top: int = 8,
) -> str:
    """How the selected rows differ from a baseline (or all prepared rows).

    Numeric and boolean columns: computed in one vectorized pass using
    ``frame.block()`` (skips constant / zero-variance columns automatically).
    Datetime columns: per-column (need timestamp conversion). Categorical columns:
    per-column share comparison.

    Large selections are subsampled (``max_rows`` rows each for the selection and
    for the baseline).

    When ``baseline_path`` is non-empty it names a packed-bits mask file that
    defines the comparison population; otherwise the full prepared-row set is
    used (original behaviour).
    """
    job = _get(job_id)
    _require_unchanged(job)
    mask = _read_mask(job, mask_path)
    n_sel = int(mask.sum())
    if n_sel == 0:
        raise ValueError("Nothing is selected.")
    frame = job.frame
    kept = job.kept_idx
    # Determine baseline indices.
    if baseline_path:
        baseline_mask = _read_mask(job, baseline_path)
        baseline_indices = np.flatnonzero(baseline_mask)
        if len(baseline_indices) == 0:
            raise ValueError("The baseline selection is empty.")
        rows_all = kept[_subsample(baseline_indices, max_rows, 1)]
    else:
        rows_all = kept[_subsample(np.arange(len(kept)), max_rows, 1)]
    rows_sel = kept[_subsample(np.flatnonzero(mask), max_rows, 2)]

    numeric: list[dict[str, Any]] = []
    categorical: list[dict[str, Any]] = []
    names = frame.column_names()

    # Classify columns once: numeric/bool go through the vectorized block path;
    # datetime needs _to_float for timestamp conversion; categorical is per-column.
    nb_js: list[int] = []
    dt_js: list[tuple[int, str]] = []  # (j, dtype)
    cat_js: list[int] = []
    for j, _name in enumerate(names):
        dtype, kind = frame.column_kind(j)
        if kind in ("numeric", "bool"):
            nb_js.append(j)
        elif kind == "datetime":
            dt_js.append((j, dtype))
        elif kind == "categorical":
            cat_js.append(j)

    # --- Numeric / bool: frame-native aggregation ----------------------------
    # Polars: one query plan per sample set (multithreaded SIMD per column).
    # Pandas: .mean() / .std() on a pre-sliced DataFrame (vectorized C loop).
    # Both reduce Python loop dispatch from O(M) to O(1) for the aggregation.
    # Constant / zero-variance columns are discarded by the sd > 0 check.
    # Fallback: per-column numpy path (narwhals / numpy frames).
    if nb_js:
        handled = False
        nb_names = [names[j] for j in nb_js]
        if frame.kind == "polars":
            try:
                import polars as pl

                df_all = frame.obj.select(nb_names)[rows_all]
                df_sel = frame.obj.select(nb_names)[rows_sel]
                # Replace NaN with null so polars treats them as missing.
                # pl.all().fill_nan(None) is O(1) plan construction (no per-column Python loop).
                df_all_c = df_all.with_columns(pl.all().fill_nan(None))
                df_sel_c = df_sel.with_columns(pl.all().fill_nan(None))
                # Three aggregation frames; pl.all() avoids building M-element expression lists.
                cnt_df = df_all_c.select(pl.all().count()).row(0)        # (cnt_col0, …)
                mean_all_df = df_all_c.select(pl.all().mean()).row(0)    # (mean_col0, …)
                std_all_df = df_all_c.select(pl.all().std(ddof=0)).row(0)
                mean_sel_df = df_sel_c.select(pl.all().mean()).row(0)
                for k, _j in enumerate(nb_js):
                    if (cnt_df[k] or 0) < 2:
                        continue
                    sd = std_all_df[k]
                    if sd is None or not np.isfinite(sd) or sd <= 0:
                        continue
                    ms = mean_sel_df[k]
                    if ms is None or not np.isfinite(ms):
                        continue
                    ma = float(mean_all_df[k])
                    ms = float(ms)
                    numeric.append(
                        {
                            "column": nb_names[k],
                            "isDatetime": False,
                            "meanSelected": ms,
                            "meanAll": ma,
                            "effect": (ms - ma) / float(sd),
                        }
                    )
                handled = True
            except Exception:  # noqa: BLE001
                pass
        elif frame.kind == "pandas":
            try:
                df_sub_all = frame.obj.iloc[rows_all][nb_names]
                df_sub_sel = frame.obj.iloc[rows_sel][nb_names]
                mean_all_s = df_sub_all.mean(skipna=True)
                std_all_s = df_sub_all.std(skipna=True, ddof=0)
                mean_sel_s = df_sub_sel.mean(skipna=True)
                nfin_s = df_sub_all.notna().sum()
                for k, _j in enumerate(nb_js):
                    if nfin_s.iloc[k] < 2:
                        continue
                    sd = float(std_all_s.iloc[k])
                    if not np.isfinite(sd) or sd <= 0:
                        continue
                    ms = float(mean_sel_s.iloc[k])
                    if not np.isfinite(ms):
                        continue
                    ma = float(mean_all_s.iloc[k])
                    numeric.append(
                        {
                            "column": nb_names[k],
                            "isDatetime": False,
                            "meanSelected": ms,
                            "meanAll": ma,
                            "effect": (ms - ma) / sd,
                        }
                    )
                handled = True
            except Exception:  # noqa: BLE001
                pass
        if not handled:
            # Fallback: per-column approach (narwhals / numpy frames, or on error above).
            for j in nb_js:
                name = names[j]
                _, kind = frame.column_kind(j)
                try:
                    a = _to_float(frame.column(j, rows_all), kind)
                    b = _to_float(frame.column(j, rows_sel), kind)
                    a = a[np.isfinite(a)]
                    b = b[np.isfinite(b)]
                    if a.size < 2 or b.size == 0:
                        continue
                    sd = float(a.std())
                    if not np.isfinite(sd) or sd <= 0:
                        continue
                    ma, ms = float(a.mean()), float(b.mean())
                    numeric.append(
                        {
                            "column": name,
                            "isDatetime": False,
                            "meanSelected": ms,
                            "meanAll": ma,
                            "effect": (ms - ma) / sd,
                        }
                    )
                except Exception:  # noqa: BLE001
                    continue

    # --- Datetime: per-column (need _to_float for timestamp conversion) -------
    for j, dtype in dt_js:
        name = names[j]
        try:
            a = _to_float(frame.column(j, rows_all), "datetime")
            b = _to_float(frame.column(j, rows_sel), "datetime")
            a = a[np.isfinite(a)]
            b = b[np.isfinite(b)]
            if a.size < 2 or b.size == 0:
                continue
            sd = float(a.std())
            if not np.isfinite(sd) or sd <= 0:
                continue
            ma, ms = float(a.mean()), float(b.mean())
            numeric.append(
                {
                    "column": name,
                    # Dates are shown as dates; durations (timedelta) as numbers.
                    "isDatetime": not any(t in dtype.lower() for t in ("timedelta", "duration")),
                    "meanSelected": ms,
                    "meanAll": ma,
                    "effect": (ms - ma) / sd,
                }
            )
        except Exception:  # noqa: BLE001
            continue

    # --- Categorical: per-column share comparison (unchanged) -----------------
    for j in cat_js:
        name = names[j]
        try:
            a = np.array([("" if _is_null(v) else str(v)) for v in frame.column(j, rows_all)], dtype=object)
            b = np.array([("" if _is_null(v) else str(v)) for v in frame.column(j, rows_sel)], dtype=object)
            ua, ca = np.unique(a, return_counts=True)
            if len(ua) > 1000 or len(ua) < 2:
                continue  # identifiers and constants say little
            share_all = dict(zip(ua.tolist(), (ca / len(a)).tolist(), strict=False))
            ub, cb = np.unique(b, return_counts=True)
            for v, c in zip(ub.tolist(), cb.tolist(), strict=False):
                p_sel = c / len(b)
                p_all = share_all.get(v, 0.0)
                # Over-represented: at least 5 % of the selection, 2 points and 25 % above overall.
                if p_sel >= 0.05 and p_sel - p_all >= 0.02 and p_sel >= 1.25 * p_all:
                    categorical.append(
                        {
                            "column": name,
                            "value": v,
                            "shareSelected": p_sel,
                            "shareAll": p_all,
                            "effect": p_sel - p_all,
                        }
                    )
        except Exception:  # noqa: BLE001 - skip columns that cannot be summarized
            continue

    numeric.sort(key=lambda r: -abs(r["effect"]))
    categorical.sort(key=lambda r: -r["effect"])
    n_baseline = int(len(baseline_indices)) if baseline_path else int(len(kept))
    return _json(
        {
            "ok": True,
            "selected": n_sel,
            "total": n_baseline,
            "sampled": bool(n_sel > max_rows or n_baseline > max_rows),
            "numeric": numeric[:top],
            "categorical": categorical[:top],
        }
    )


def _unique_name(base: str, ns: dict) -> str:
    import keyword

    if not base.isidentifier() or keyword.iskeyword(base):
        base = "atlas_selection"
    name = base
    k = 2
    while name in ns:
        name = f"{base}_{k}"
        k += 1
    return name


@_guard
def selection_frame(job_id: str, mask_path: str, base_name: str = "") -> str:
    """Assign the selected rows (in their original order) to a new variable; never overwrites."""
    job = _get(job_id)
    _require_unchanged(job)
    mask = _read_mask(job, mask_path)
    rows = np.sort(job.kept_idx[mask])
    if len(rows) == 0:
        raise ValueError("Nothing is selected.")
    ns = _user_ns()
    name = _unique_name(base_name or (f"{job.name}_selection" if job.name.isidentifier() else "atlas_selection"), ns)
    obj = job.frame.obj
    if job.frame.kind == "numpy":
        ns[name] = obj[rows].copy()
    elif job.frame.kind == "pandas":
        ns[name] = obj.iloc[rows].copy()
    elif job.frame.kind == "polars":
        ns[name] = obj[rows]
    else:
        # narwhals generic: slice native object
        native = job.frame.obj.to_native()
        native_mod = type(native).__module__.split(".")[0]
        try:
            if native_mod == "pyarrow":
                import pyarrow as pa

                ns[name] = native.take(rows.tolist())
            elif native_mod == "polars":
                import polars as pl

                ns[name] = native[rows]
            elif native_mod == "pandas":
                ns[name] = native.iloc[rows].copy()
            else:
                # Generic: convert to list indexing
                ns[name] = native[rows.tolist()]
        except Exception:  # noqa: BLE001
            ns[name] = obj[rows.tolist()].to_native()
    return _json({"ok": True, "variable": name, "rows": int(len(rows))})
