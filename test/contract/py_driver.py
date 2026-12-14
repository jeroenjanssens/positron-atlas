"""Python contract driver for the kernel contract test suite.

Speaks JSON lines over stdin/stdout so pytest can drive it as a subprocess.

Request  (one line to stdin):  {"fn": "<name>", "args": [...]}
Response (one line to stdout): <kernel JSON result, with _job_dir added for create_job>

Special handling
----------------
create_job(name, opts_json="{}"):
    The driver auto-creates a temporary job directory and calls the kernel's
    create_job(name, tmpdir, opts_json).  The result includes "_job_dir" so the
    test can read output files directly from the filesystem.

capabilities():
    Synthesized from the module's public function list (a real
    capabilities() to the helper; this synthesis keeps contract tests green until
    then).

The driver pre-populates the kernel namespace with fixtures from
test/contract/fixtures/*.csv under the names fx_<stem>.  Column types are
applied according to test/contract/fixtures/schema.json so that both drivers
present consistent dtype semantics.
"""

from __future__ import annotations

import importlib.util
import inspect
import json
import pathlib
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[2]


# ---------------------------------------------------------------------------
# Load the kernel module the same way the extension does: by path, isolated.
# ---------------------------------------------------------------------------


def _load_kernel():
    path = ROOT / "python" / "positron_atlas_kernel.py"
    spec = importlib.util.spec_from_file_location("_positron_atlas", str(path))
    mod = importlib.util.module_from_spec(spec)
    sys.modules["_positron_atlas"] = mod
    spec.loader.exec_module(mod)
    return mod


pak = _load_kernel()

# ---------------------------------------------------------------------------
# User namespace: pre-populated with fixtures as pandas DataFrames.
# ---------------------------------------------------------------------------

_NS: dict = {}
pak._user_ns = lambda: _NS  # type: ignore[attr-defined]

FIXTURES = ROOT / "test" / "contract" / "fixtures"


def _apply_schema(df: pd.DataFrame, col_kinds: dict) -> pd.DataFrame:  # noqa: F821
    """Apply column dtypes from schema.json to a DataFrame."""
    import pandas as pd

    for col, kind in col_kinds.items():
        if col not in df.columns:
            continue
        if kind == "double":
            df[col] = pd.to_numeric(df[col], errors="coerce")
        elif kind == "bool":
            # CSV has lowercase true/false strings → Python bool.
            df[col] = df[col].map(
                lambda v: True if str(v).lower() == "true" else (False if str(v).lower() == "false" else None)
            )
            df[col] = df[col].astype("boolean")  # pandas nullable boolean
        elif kind == "category":
            df[col] = df[col].astype("category")
        elif kind == "string":
            df[col] = df[col].astype(str)
        elif kind == "datetime":
            df[col] = pd.to_datetime(df[col], utc=True)
        # "integer" is not used by current fixtures but would be:
        # df[col] = pd.to_numeric(df[col], errors="coerce").astype("Int64")
    return df


def _load_fixtures() -> None:
    import pandas as pd

    schema_path = FIXTURES / "schema.json"
    schema: dict = {}
    if schema_path.exists():
        with open(schema_path) as fh:
            schema = json.load(fh)

    for csv_path in sorted(FIXTURES.glob("*.csv")):
        stem = csv_path.stem
        name = "fx_" + stem
        try:
            df = pd.read_csv(str(csv_path))
            col_kinds = schema.get(stem, {}).get("columns", {})
            if col_kinds:
                df = _apply_schema(df, col_kinds)
            _NS[name] = df
        except Exception as e:  # noqa: BLE001
            print(json.dumps({"ok": False, "error": f"fixture load failed: {csv_path.name}: {e}"}), flush=True)


_load_fixtures()


def _setup_extra_fixtures() -> None:
    """Set up extra fixtures that are not CSV files (numpy arrays, etc.)."""
    import numpy as np
    import pandas as pd

    rng = np.random.default_rng(42)
    # 2-D numeric ndarray: 200 rows × 10 numeric columns.
    _NS["fx_numpy"] = rng.normal(0, 1, (200, 10)).astype(np.float32)

    # Large pre-standardized numeric dataset for exact-neighbors tests (>6000-row threshold).
    rng_large = np.random.default_rng(7)
    _NS["fx_large"] = pd.DataFrame(
        rng_large.standard_normal((8000, 5)).astype(np.float64),
        columns=[f"x{i}" for i in range(5)],
    )

    # Typed dataset for sort_rows contract tests.
    # Categorical column ``cat`` uses a deliberately non-alphabetical level order
    # ["medium", "low", "high"] so that sorting by level code != sorting alphabetically.
    n = 12
    cat_values = ["medium"] * 4 + ["low"] * 4 + ["high"] * 4
    # Shuffle so ascending sort is visibly reordering.
    rng_sort = np.random.default_rng(99)
    idx = rng_sort.permutation(n)
    cat_values = [cat_values[i] for i in idx]
    num_values = rng_sort.standard_normal(n)
    _NS["fx_sort_typed"] = pd.DataFrame(
        {
            "num": num_values,
            "cat": pd.Categorical(cat_values, categories=["medium", "low", "high"], ordered=False),
        }
    )


_setup_extra_fixtures()

# ---------------------------------------------------------------------------
# Job directory management
# ---------------------------------------------------------------------------

_SESSION_TMPDIR = tempfile.mkdtemp(prefix="atlas_contract_")
_JOB_DIRS: dict[str, str] = {}  # job_id -> absolute path


# ---------------------------------------------------------------------------
# Request dispatch
# ---------------------------------------------------------------------------


def _handle(fn: str, args: list) -> str:
    # --- synthetic capabilities() -------------------------------------------
    if fn == "capabilities":
        # Exclude internal utility functions that return numpy arrays rather
        # than JSON strings and are not meant to be called from the host.
        _INTERNALS = frozenset({"randomized_pca", "sample_rows", "kmeans", "place_from_neighbors"})
        functions = sorted(
            name
            for name, obj in inspect.getmembers(pak, inspect.isfunction)
            if not name.startswith("_") and name not in _INTERNALS
        )
        return json.dumps(
            {
                "ok": True,
                "language": "python",
                "version": pak.VERSION,
                "functions": functions,
            }
        )

    # --- create_job: auto-create job directory ------------------------------
    if fn == "create_job":
        name = str(args[0]) if args else "unnamed"
        opts_json = str(args[1]) if len(args) > 1 else "{}"
        job_dir = tempfile.mkdtemp(dir=_SESSION_TMPDIR, prefix="job_")
        result_str = pak.create_job(name, job_dir, opts_json)
        result = json.loads(result_str)
        if result.get("ok"):
            job_id = result["jobId"]
            _JOB_DIRS[job_id] = job_dir
            result["_job_dir"] = job_dir
        return json.dumps(result)

    # --- status: enrich with _job_dir for convenience -----------------------
    if fn == "status" and args:
        result_str = pak.status(str(args[0]))
        result = json.loads(result_str)
        job_id = str(args[0])
        if job_id in _JOB_DIRS:
            result["_job_dir"] = _JOB_DIRS[job_id]
        return json.dumps(result)

    # --- test_get_features: expose prepared feature matrix for contract tests --
    # Used by TestExactNeighbors to compute an independent distance reference.
    if fn == "test_get_features" and args:
        job_id = str(args[0])
        job = pak._JOBS.get(job_id)
        if job is None:
            return json.dumps({"ok": False, "error": f"Unknown job {job_id}"})
        if job.features is None:
            return json.dumps({"ok": False, "error": "features not ready (run prepare first)"})
        rows, cols = job.features.shape
        return json.dumps(
            {
                "ok": True,
                "features": job.features.astype(float).ravel().tolist(),
                "nRows": rows,
                "nCols": cols,
            }
        )

    # --- test helpers for datamapplot absence simulation ---------------------
    # Setting sys.modules["datamapplot"] = None is the standard Python sentinel
    # for "this module does not exist".  import_util.find_spec() raises ValueError
    # for a None entry; the fallback in export.py checks sys.modules.get() which
    # returns None → _dmp_available = False → error path runs every time.
    if fn == "test_block_datamapplot":
        sys.modules["datamapplot"] = None  # type: ignore[assignment]
        return json.dumps({"ok": True})
    if fn == "test_unblock_datamapplot":
        sys.modules.pop("datamapplot", None)
        return json.dumps({"ok": True})

    # --- general dispatch ----------------------------------------------------
    func = getattr(pak, fn, None)
    if func is None:
        return json.dumps({"ok": False, "error": f"Function not found: {fn}", "unsupported": True})

    try:
        return func(*args)  # kernel functions return JSON strings
    except Exception as e:  # noqa: BLE001
        import traceback

        return json.dumps({"ok": False, "error": str(e), "traceback": traceback.format_exc()})


def main() -> None:
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
            fn = req.get("fn", "")
            args = req.get("args", [])
            response = _handle(fn, args)
            print(response, flush=True)
        except Exception as e:  # noqa: BLE001
            print(json.dumps({"ok": False, "error": f"Driver error: {e}"}), flush=True)


if __name__ == "__main__":
    main()
