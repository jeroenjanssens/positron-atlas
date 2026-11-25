"""Utilities, constants and shared helpers for the Positron Atlas kernel.

Edit this file (and the other python/positron_atlas/*.py modules), then run:
    npm run build:kernel
to regenerate python/positron_atlas_kernel.py.
"""

from __future__ import annotations

from __future__ import annotations

import collections
import json
import math
import os
import sys
import threading
import time
import traceback
import uuid
from typing import Any

import numpy as np

VERSION = "0.1.0"

_JOBS: collections.OrderedDict[str, "_Job"] = collections.OrderedDict()
_JOBS_MAX = 8  # soft cap: eviction only applies to idle jobs beyond this count
_JOBS_IDLE_EVICT_S = 3600  # a job idle for more than this many seconds is eligible for eviction
_CHUNK_VALUES = 1 << 23  # ~32 MB of float32 per chunk
_MAX_CATEGORIES = 20

# Geometric placement chunk sizes: first chunks are smaller so points appear sooner.
_PLACE_CHUNKS = [100_000, 200_000, 400_000, 1_000_000]


def _fmt(v: Any, limit: int = 120) -> str:
    if isinstance(v, float):
        if math.isnan(v):
            return "NaN"
        s = f"{v:.6g}"
    else:
        s = str(v)
    return s if len(s) <= limit else s[: limit - 1] + "…"


def _json(obj: Any) -> str:
    return json.dumps(_sanitize(obj), allow_nan=False)


def _sanitize(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {str(k): _sanitize(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_sanitize(v) for v in obj]
    if isinstance(obj, (np.floating, float)):
        f = float(obj)
        return f if math.isfinite(f) else None
    if isinstance(obj, np.integer):
        return int(obj)
    if isinstance(obj, np.bool_):
        return bool(obj)
    return obj


def _optional_deps() -> dict[str, bool]:
    import importlib.util

    def _has(m: str) -> bool:
        # find_spec raises ValueError when the module is already in sys.modules
        # but its __spec__ is None (e.g. a manually installed test stub).
        try:
            return importlib.util.find_spec(m) is not None
        except (ValueError, AttributeError):
            return m in sys.modules

    return {m: _has(m) for m in ("pynndescent", "faiss", "sklearn", "umap", "polars_umap", "datamapplot")}


def _is_null(v: Any) -> bool:
    if v is None:
        return True
    try:
        return bool(v != v)  # NaN, pd.NA raises
    except Exception:  # noqa: BLE001
        return True


def _to_float(vals: np.ndarray, kind: str) -> np.ndarray:
    if kind == "datetime":
        arr = np.asarray(vals)
        if arr.dtype.kind in "mM":
            out = (
                arr.astype("datetime64[ns]" if arr.dtype.kind == "M" else "timedelta64[ns]")
                .astype("int64")
                .astype(np.float64)
            )
            out[np.isnat(arr)] = np.nan
            return out
        # Python datetimes (object, e.g. timezone-aware pandas): nanoseconds, like datetime64[ns].
        out = np.array([np.nan if _is_null(v) else v.timestamp() * 1e9 for v in arr], dtype=np.float64)
        return out
    try:
        return np.asarray(vals, dtype=np.float64)
    except (TypeError, ValueError):
        return np.array([np.nan if _is_null(v) else float(v) for v in vals], dtype=np.float64)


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
