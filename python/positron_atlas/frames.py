"""DataFrame wrappers and frame-level functions.

Provides uniform access to pandas, polars, narwhals (pyarrow, Modin, cuDF,
DuckDB) and Arrow PyCapsule DataFrames. Also contains ``describe``,
``list_frames`` and ``ping``.
"""

from __future__ import annotations


def _user_ns() -> dict:
    try:
        from IPython import get_ipython  # type: ignore

        ip = get_ipython()
        if ip is not None:
            return ip.user_ns
    except Exception:
        pass
    import __main__

    return __main__.__dict__


def _resolve(name: str, ns: dict | None = None) -> Any:
    ns = _user_ns() if ns is None else ns
    if name in ns:
        return ns[name]
    # Allow simple expressions such as ``obj.df`` or ``data["train"]``.
    return eval(name, ns)  # noqa: S307 - runs in the user's own kernel


def _module_name(obj: Any) -> str:
    return type(obj).__module__.split(".")[0]


def _is_pandas(obj: Any) -> bool:
    return _module_name(obj) == "pandas" and type(obj).__name__ == "DataFrame"


def _is_polars(obj: Any) -> bool:
    return _module_name(obj) == "polars" and type(obj).__name__ == "DataFrame"


def _is_polars_lazy(obj: Any) -> bool:
    return _module_name(obj) == "polars" and type(obj).__name__ == "LazyFrame"


def _is_numpy_2d(obj: Any) -> bool:
    """True when ``obj`` is a 2-D numeric/bool numpy ndarray (not structured)."""
    if not (type(obj).__module__.split(".")[0] == "numpy" and type(obj).__name__ == "ndarray"):
        return False
    if obj.ndim != 2:
        return False
    if obj.dtype.names is not None:
        return False  # structured array
    return np.issubdtype(obj.dtype, np.number) or obj.dtype.kind == "b"


def _try_narwhals() -> Any:
    """Return the narwhals module if importable in this Python session, else None."""
    try:
        import importlib

        return importlib.import_module("narwhals")
    except ImportError:
        return None


class _Frame:
    """Uniform access to pandas and polars DataFrames, by column position.

    Use ``_make_frame()`` for other DataFrame types (pyarrow, Modin, cuDF,
    lazy frames). The pandas and polars paths here are unchanged in behaviour
    and speed; ``_NarwhalsFrame`` is used for everything else.
    """

    def __init__(self, obj: Any):
        if _is_polars_lazy(obj):
            raise TypeError("This is a polars LazyFrame. Call .collect() first and open the result.")
        if _is_pandas(obj):
            self.kind = "pandas"
        elif _is_polars(obj):
            self.kind = "polars"
        else:
            raise TypeError(
                f"Unsupported type {type(obj).__module__}.{type(obj).__name__}; expected a pandas or polars DataFrame."
            )
        self.obj = obj
        # Set by _make_frame when a lazy frame was collected before wrapping.
        self.was_lazy: bool = False
        self.collected_rows: int | None = None

    @property
    def n_rows(self) -> int:
        return int(self.obj.shape[0])

    @property
    def n_cols(self) -> int:
        return int(self.obj.shape[1])

    def column_names(self) -> list[str]:
        return [str(c) for c in self.obj.columns]

    def column_kind(self, j: int) -> tuple[str, str]:
        """Return (dtype string, kind) where kind in numeric/bool/datetime/categorical/other."""
        if self.kind == "pandas":
            import pandas as pd

            s = self.obj.iloc[:, j]
            dt = s.dtype
            name = str(dt)
            if pd.api.types.is_bool_dtype(dt):
                return name, "bool"
            if pd.api.types.is_numeric_dtype(dt):
                return name, "numeric"
            if pd.api.types.is_datetime64_any_dtype(dt) or pd.api.types.is_timedelta64_dtype(dt):
                return name, "datetime"
            if isinstance(dt, pd.CategoricalDtype) or pd.api.types.is_string_dtype(dt) or dt == object:  # noqa: E721
                return name, "categorical"
            return name, "other"
        else:
            import polars as pl

            dt = self.obj.dtypes[j]
            name = str(dt)
            if dt == pl.Boolean:
                return name, "bool"
            if dt.is_numeric():
                return name, "numeric"
            if dt.is_temporal():
                return name, "datetime"
            if (
                dt in (pl.String, pl.Categorical)
                or isinstance(dt, pl.Enum)
                or name.startswith(("Categorical", "Enum", "String"))
            ):
                return name, "categorical"
            return name, "other"

    def column(self, j: int, rows: np.ndarray | None = None) -> np.ndarray:
        """Column j (optionally at row positions) as a numpy array (object for strings)."""
        if self.kind == "pandas":
            s = self.obj.iloc[:, j]
            if rows is not None:
                s = s.iloc[rows]
            return s.to_numpy()
        s = self.obj.to_series(j)
        if rows is not None:
            s = s.gather(rows)
        return s.to_numpy()

    def block(self, cols: list[int], rows: np.ndarray | slice) -> np.ndarray:
        """Numeric block (len(rows) x len(cols)) as C-contiguous float32 with NaN for missing."""
        if self.kind == "pandas":
            df = self.obj.iloc[rows, cols]
            # Booleans/nullable dtypes: go column-wise to handle pd.NA safely.
            out = np.empty((df.shape[0], len(cols)), dtype=np.float32)
            for k in range(len(cols)):
                s = df.iloc[:, k]
                try:
                    out[:, k] = s.to_numpy(dtype=np.float32, na_value=np.nan)
                except (TypeError, ValueError):
                    out[:, k] = s.astype("float64").to_numpy(dtype=np.float32, na_value=np.nan)
            return out
        import polars as pl

        df = self.obj
        if isinstance(rows, slice):
            df = df.slice(rows.start or 0, (rows.stop or self.n_rows) - (rows.start or 0))
        else:
            df = df[rows]
        names = [df.columns[c] for c in cols]
        sub = df.select([pl.col(n).cast(pl.Float32) for n in names])
        try:
            # Row-major straight from polars: ~25% faster than converting a column-major result.
            arr = sub.to_numpy(order="c")
        except TypeError:  # polars without the order argument
            arr = sub.to_numpy()
        return np.ascontiguousarray(arr, dtype=np.float32)

    def declared_categories(self, j: int) -> list[str] | None:
        """Categories in declared order for pandas Categorical / polars Enum columns."""
        try:
            if self.kind == "pandas":
                import pandas as pd

                dt = self.obj.iloc[:, j].dtype
                if isinstance(dt, pd.CategoricalDtype):
                    return [str(c) for c in dt.categories]
                return None
            import polars as pl

            dt = self.obj.dtypes[j]
            if isinstance(dt, pl.Enum):
                return [str(c) for c in dt.categories.to_list()]
        except Exception:  # noqa: BLE001
            return None
        return None

    def row(self, i: int) -> list[tuple[str, str]]:
        names = self.column_names()
        if self.kind == "pandas":
            values = self.obj.iloc[int(i)].tolist()
        else:
            values = list(self.obj.row(int(i)))
        return list(zip(names, [_fmt(v) for v in values], strict=False))

    def rows_batch(self, row_indices: np.ndarray) -> list[list[tuple[str, str]]]:
        """Return (name, formatted_value) pairs for multiple rows at once.

        For pandas, one ``iloc`` call fetches all rows; for polars, the native
        ``row()`` is called per index (already fast).
        """
        names = self.column_names()
        if self.kind == "pandas":
            df_slice = self.obj.iloc[row_indices]
            arr = df_slice.to_numpy(dtype=object, na_value=None)
            return [list(zip(names, [_fmt(v) for v in arr[k]], strict=False)) for k in range(len(row_indices))]
        # polars path
        return [list(zip(names, [_fmt(v) for v in self.obj.row(int(i))], strict=False)) for i in row_indices]


class _NarwhalsFrame(_Frame):
    """Frame backed by a narwhals DataFrame (pyarrow, Modin, cuDF, or collected lazy).

    The narwhals path is for correctness, not raw speed; the pandas and polars
    fast paths in ``_Frame`` are unchanged. Write-back (add_coordinates,
    write_labels) adds columns to the native object and returns it; for types
    that cannot be mutated (lazy sources turned into pyarrow Tables) the new
    frame is stored back in the user namespace.
    """

    def __init__(
        self, nw_df: Any, native_obj: Any, *, was_lazy: bool = False, collected_rows: int | None = None
    ) -> None:
        # nw_df is a narwhals.DataFrame (always eager).
        # native_obj is the original pre-narwhals object (kept for type-aware write-back).
        # Do NOT call super().__init__: it would run the pandas/polars type check.
        self.kind = "narwhals"
        self.obj = nw_df  # narwhals.DataFrame
        self._native = native_obj
        self.was_lazy = was_lazy
        self.collected_rows = collected_rows

    @property
    def n_rows(self) -> int:
        return int(self.obj.shape[0])

    @property
    def n_cols(self) -> int:
        return int(self.obj.shape[1])

    def column_names(self) -> list[str]:
        return list(self.obj.columns)

    def column_kind(self, j: int) -> tuple[str, str]:
        name = self.obj.columns[j]
        dt = self.obj.schema[name]
        s = str(dt)
        if dt.is_boolean():
            return s, "bool"
        if dt.is_numeric():
            return s, "numeric"
        if dt.is_temporal():
            return s, "datetime"
        import narwhals as nw

        if isinstance(dt, (nw.String, nw.Categorical, nw.Enum)):
            return s, "categorical"
        return s, "other"

    def column(self, j: int, rows: np.ndarray | None = None) -> np.ndarray:
        name = self.obj.columns[j]
        series = self.obj.get_column(name)
        if rows is not None:
            series = series[rows]  # numpy integer-array indexing (narwhals >= 2.29 supports it)
        try:
            return series.to_numpy()
        except Exception:  # noqa: BLE001
            return np.asarray(series.to_list(), dtype=object)

    def block(self, cols: list[int], rows: np.ndarray | slice) -> np.ndarray:
        import narwhals as nw

        col_names = [self.obj.columns[c] for c in cols]
        if isinstance(rows, slice):
            start = rows.start or 0
            stop = rows.stop if rows.stop is not None else self.n_rows
            sub = self.obj[start:stop]
        else:
            sub = self.obj[rows]  # numpy integer-array indexing
        n = sub.shape[0]
        out = np.empty((n, len(col_names)), dtype=np.float32)
        for k, cname in enumerate(col_names):
            try:
                out[:, k] = sub.get_column(cname).cast(nw.Float32).to_numpy()
            except Exception:  # noqa: BLE001
                vals = sub.get_column(cname).to_list()
                out[:, k] = [float("nan") if v is None else float(v) for v in vals]
        return np.ascontiguousarray(out)

    def declared_categories(self, j: int) -> list[str] | None:
        try:
            import narwhals as nw

            name = self.obj.columns[j]
            dt = self.obj.schema[name]
            if isinstance(dt, nw.Enum):
                return [str(c) for c in dt.categories]
        except Exception:  # noqa: BLE001
            pass
        return None

    def row(self, i: int) -> list[tuple[str, str]]:
        names = self.column_names()
        values = self.obj.row(int(i))
        return list(zip(names, [_fmt(v) for v in values], strict=False))

    def rows_batch(self, row_indices: np.ndarray) -> list[list[tuple[str, str]]]:
        """Return (name, formatted_value) pairs for multiple rows using narwhals row()."""
        names = self.column_names()
        return [list(zip(names, [_fmt(v) for v in self.obj.row(int(i))], strict=False)) for i in row_indices]

    def add_column_writeback(self, col_name: str, values: np.ndarray) -> Any:
        """Add a column to the underlying native object and update ``self.obj`` / ``self._native``.

        ``values`` is a numpy array (float32 for coordinates, object for labels).
        Returns the new native object. Raises ``TypeError`` for unsupported native types.
        """
        native = self.obj.to_native()
        native_mod = type(native).__module__.split(".")[0]
        try:
            if native_mod == "pyarrow":
                import pyarrow as pa

                native = native.append_column(col_name, pa.array(values.tolist()))
            elif native_mod == "pandas":
                native = native.copy()
                native[col_name] = values
            elif native_mod == "polars":
                import polars as pl

                native = native.with_columns(pl.Series(col_name, values.tolist()))
            else:
                raise TypeError(
                    f"Cannot add columns to native type '{native_mod}'. "
                    "Convert the DataFrame to pandas or polars first."
                )
        except TypeError:
            raise
        except Exception as exc:
            raise TypeError(f"Write-back failed for native type '{native_mod}': {exc}") from exc
        import narwhals as nw

        self.obj = nw.from_native(native)
        self._native = native
        return native


class _NumpyFrame(_Frame):
    """Frame backed by a 2-D numeric numpy ndarray.

    Columns are named ``x0 … x{d-1}``.  All columns have ``kind="numeric"``.
    Write-back (add_coordinates, write_labels) is not available because numpy
    arrays cannot hold named columns; selection_frame returns a new array.
    """

    def __init__(self, arr: Any) -> None:
        # Do NOT call super().__init__: it runs the pandas/polars type check.
        self.kind = "numpy"
        self.obj = np.asarray(arr, dtype=np.float32)  # copy to float32
        self.was_lazy = False
        self.collected_rows: int | None = None
        self._col_names: list[str] = [f"x{i}" for i in range(self.obj.shape[1])]

    @property
    def n_rows(self) -> int:
        return int(self.obj.shape[0])

    @property
    def n_cols(self) -> int:
        return int(self.obj.shape[1])

    def column_names(self) -> list[str]:
        return self._col_names

    def column_kind(self, j: int) -> tuple[str, str]:
        return "float32", "numeric"

    def column(self, j: int, rows: np.ndarray | None = None) -> np.ndarray:
        col = self.obj[:, j]
        if rows is not None:
            col = col[rows]
        return col

    def block(self, cols: list[int], rows: np.ndarray | slice) -> np.ndarray:
        sub = self.obj[rows][:, cols] if isinstance(rows, slice) else self.obj[np.ix_(rows, cols)]
        return np.ascontiguousarray(sub, dtype=np.float32)

    def declared_categories(self, j: int) -> list[str] | None:
        return None

    def row(self, i: int) -> list[tuple[str, str]]:
        vals = self.obj[int(i)]
        return list(zip(self._col_names, [_fmt(float(v)) for v in vals], strict=False))

    def rows_batch(self, row_indices: np.ndarray) -> list[list[tuple[str, str]]]:
        return [
            list(zip(self._col_names, [_fmt(float(v)) for v in self.obj[int(i)]], strict=False)) for i in row_indices
        ]


def _make_frame(obj: Any, max_lazy_rows: int = 10_000_000) -> _Frame:
    """Create the right ``_Frame`` subtype for ``obj``.

    - pandas DataFrame / polars DataFrame → ``_Frame`` (native fast paths).
    - polars LazyFrame → collected with ``max_lazy_rows`` → ``_Frame`` (polars).
    - Any type narwhals can wrap → ``_NarwhalsFrame`` (pyarrow, Modin, cuDF,
      DuckDB relation, Ibis table; lazy narwhals frames are collected first).
    - Arrow PyCapsule (``__arrow_c_stream__``) without narwhals → converted via
      polars or pyarrow, then returned as a ``_Frame`` (polars or pandas kind).
    """
    # 0. NumPy 2-D numeric array → _NumpyFrame.
    if type(obj).__module__.split(".")[0] == "numpy" and type(obj).__name__ == "ndarray":
        if obj.dtype.names is not None:
            raise TypeError(
                "Structured numpy arrays are not supported. "
                "Convert to a pandas DataFrame first: pd.DataFrame.from_records(arr)."
            )
        if obj.ndim == 1:
            raise TypeError(
                "1-D numpy arrays are not supported. "
                "Reshape to 2-D first: arr.reshape(-1, 1) for a single column, "
                "or use a pandas DataFrame."
            )
        if obj.ndim > 2:
            raise TypeError(
                f"numpy arrays with more than 2 dimensions ({obj.ndim}-D) are not supported. Reshape to 2-D first."
            )
        if not (np.issubdtype(obj.dtype, np.number) or obj.dtype.kind == "b"):
            raise TypeError(
                f"numpy dtype '{obj.dtype}' is not numeric. "
                "Only numeric and boolean dtypes are supported. "
                "Convert to a pandas DataFrame for mixed-type data."
            )
        return _NumpyFrame(obj)

    # 1. Eager pandas / polars → existing fast paths.
    if _is_pandas(obj) or _is_polars(obj):
        return _Frame(obj)

    # 2. polars LazyFrame → collect with row limit (special-cased before narwhals
    #    so the limit always applies even without narwhals installed).
    if _is_polars_lazy(obj):
        import polars as pl

        collected = obj.limit(int(max_lazy_rows)).collect()
        frame = _Frame(collected)
        frame.was_lazy = True
        frame.collected_rows = len(collected)
        return frame

    # 3. Try narwhals for all other types (pyarrow, Modin, cuDF, DuckDB, Ibis …).
    nw = _try_narwhals()
    if nw is not None:
        try:
            native_obj = obj
            nw_frame = nw.from_native(obj)
            was_lazy = False
            collected_rows = None
            if isinstance(nw_frame, nw.LazyFrame):
                nw_frame = nw_frame.head(int(max_lazy_rows)).collect()
                was_lazy = True
                collected_rows = int(nw_frame.shape[0])
            return _NarwhalsFrame(nw_frame, native_obj, was_lazy=was_lazy, collected_rows=collected_rows)
        except Exception:  # noqa: BLE001
            pass

    # 4. Arrow PyCapsule without narwhals: __arrow_c_stream__ interface.
    if hasattr(obj, "__arrow_c_stream__"):
        # Try polars (RecordBatchReader gives a table → polars DataFrame).
        try:
            import polars as pl
            import pyarrow as pa

            table = pa.RecordBatchReader.from_stream(obj).read_all()
            return _Frame(pl.from_arrow(table))
        except Exception:  # noqa: BLE001
            pass
        try:
            import pyarrow as pa

            table = pa.RecordBatchReader.from_stream(obj).read_all()
            return _Frame(table.to_pandas())
        except Exception:  # noqa: BLE001
            pass

    raise TypeError(
        f"Unsupported type {type(obj).__module__}.{type(obj).__name__}. "
        "Expected a pandas or polars DataFrame, a pyarrow Table, or any type "
        "supported by narwhals (Modin, cuDF, DuckDB relation, etc.). "
        "Lazy frames (polars LazyFrame, DuckDB relation) are collected automatically "
        "up to positronAtlas.maxLazyRows rows."
    )


# --------------------------------------------------------------------------------------
# describe
# --------------------------------------------------------------------------------------


def describe(name: str, opts_json: str = "{}") -> str:
    opts = json.loads(opts_json)
    max_lazy_rows = int(opts.get("maxLazyRows", 10_000_000))
    try:
        frame = _make_frame(_resolve(name), max_lazy_rows=max_lazy_rows)
    except Exception as e:  # noqa: BLE001
        return _json({"ok": False, "error": str(e)})
    n = frame.n_rows
    rng = np.random.default_rng(0)
    probe = np.sort(rng.choice(n, size=min(n, 10_000), replace=False)) if n > 0 else np.arange(0)
    cols = []
    for j, cname in enumerate(frame.column_names()):
        dtype, kind = frame.column_kind(j)
        info: dict[str, Any] = {"index": j, "name": cname, "dtype": dtype, "kind": kind}
        try:
            vals = frame.column(j, probe)
            if kind in ("numeric", "bool", "datetime"):
                fv = _to_float(vals, kind)
                info["null_frac"] = float(np.mean(~np.isfinite(fv))) if fv.size else 0.0
                finite = fv[np.isfinite(fv)]
                info["n_unique_est"] = int(len(np.unique(finite))) if finite.size else 0
            else:
                obj = np.asarray(vals, dtype=object)
                nulls = np.array([_is_null(v) for v in obj], dtype=bool)
                info["null_frac"] = float(nulls.mean()) if obj.size else 0.0
                info["n_unique_est"] = int(len(set(map(str, obj[~nulls])))) if obj.size else 0
        except Exception:  # noqa: BLE001
            info["null_frac"] = None
            info["n_unique_est"] = None
        cols.append(info)
    result: dict[str, Any] = {
        "ok": True,
        "version": VERSION,
        "frameKind": frame.kind,
        "nRows": n,
        "nCols": frame.n_cols,
        "columns": cols,
        "deps": _optional_deps(),
        "native": _native_status(),
    }
    if getattr(frame, "was_lazy", False):
        result["wasLazy"] = True
        result["collectedRows"] = frame.collected_rows
    return _json(result)


def _probe_generic(v: Any) -> dict[str, Any] | None:
    """Return frame metadata for a non-pandas, non-polars object, or None if unrecognised."""
    # NumPy 2-D numeric array: show as numpy frame.
    if _is_numpy_2d(v):
        return {"kind": "numpy", "shape": [int(v.shape[0]), int(v.shape[1])], "lazy": False}
    # Polars LazyFrame: list as lazy, shape unknown without collecting.
    if _is_polars_lazy(v):
        return {"kind": "polars-lazy", "shape": None, "lazy": True}
    # Try narwhals (pyarrow, Modin, cuDF, DuckDB, Ibis, …).
    nw = _try_narwhals()
    if nw is not None:
        try:
            nw_frame = nw.from_native(v)
            if isinstance(nw_frame, nw.LazyFrame):
                schema = nw_frame.collect_schema()
                return {"kind": "narwhals-lazy", "shape": [None, len(schema)], "lazy": True}
            shape = [int(nw_frame.shape[0]), int(nw_frame.shape[1])]
            return {"kind": "narwhals", "shape": shape, "lazy": False}
        except Exception:  # noqa: BLE001
            pass
    # Arrow PyCapsule without narwhals.
    if hasattr(v, "__arrow_c_stream__"):
        return {"kind": "capsule", "shape": None, "lazy": False}
    return None


@_guard
def list_frames() -> str:
    """List DataFrame-like variables in the user namespace."""
    out = []
    for k, v in list(_user_ns().items()):
        if k.startswith("_"):
            continue
        try:
            if _is_pandas(v):
                out.append({"name": k, "kind": "pandas", "shape": [int(v.shape[0]), int(v.shape[1])], "lazy": False})
            elif _is_polars(v):
                out.append({"name": k, "kind": "polars", "shape": [int(v.shape[0]), int(v.shape[1])], "lazy": False})
            elif _is_numpy_2d(v):
                out.append({"name": k, "kind": "numpy", "shape": [int(v.shape[0]), int(v.shape[1])], "lazy": False})
            else:
                meta = _probe_generic(v)
                if meta is not None:
                    out.append({"name": k, **meta})
        except Exception:  # noqa: BLE001
            continue
    return _json({"ok": True, "frames": out})


def ping() -> str:
    return _json({"ok": True, "version": VERSION})
