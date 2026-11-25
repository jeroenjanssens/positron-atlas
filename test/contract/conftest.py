"""pytest configuration for the kernel contract test suite.

Provides:
- --atlas-driver  CLI option (python | r; default: python)
- driver          session-scoped fixture: a running Driver subprocess
- Skip-all logic  when the R driver's prerequisites are missing

Runner choice justification
---------------------------
pytest is used instead of vitest because:
1. The default vitest config (vite.config.mts) includes test/**/*.test.ts; excluding
   contract tests from that glob requires editing vite.config.mts, which is owned by
   another stream.  pytest runs in a separate process and never conflicts with vitest.
2. The Python driver is a Python subprocess; pytest gives native access to numpy for
   reading binary output files and asserting invariants.
3. R contract tests run via the same pytest harness with --atlas-driver=r, with clean
   skips when Rscript or the R helper is absent.
"""

from __future__ import annotations

import json
import pathlib
import shutil
import subprocess
import sys
import time
from typing import Iterator

import pytest

ROOT = pathlib.Path(__file__).resolve().parents[2]


# ---------------------------------------------------------------------------
# CLI option
# ---------------------------------------------------------------------------


def pytest_addoption(parser: pytest.Parser) -> None:
    parser.addoption(
        "--atlas-driver",
        default="python",
        choices=["python", "r"],
        help="Which kernel driver to use: python or r (default: python)",
    )


# ---------------------------------------------------------------------------
# Skip-all when R prerequisites are missing
# ---------------------------------------------------------------------------


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    driver_name = config.getoption("--atlas-driver")
    if driver_name != "r":
        return

    reason = _r_skip_reason()
    if reason is None:
        return  # R prerequisites satisfied

    skip_mark = pytest.mark.skip(reason=reason)
    for item in items:
        item.add_marker(skip_mark)


def _r_skip_reason() -> str | None:
    """Return a human-readable reason if the R driver cannot run, else None."""
    if shutil.which("Rscript") is None:
        return "Rscript not found on PATH"
    if not (ROOT / "test" / "contract" / "r_driver.R").exists():
        return "test/contract/r_driver.R not found"
    if not (ROOT / "r" / "positron_atlas_kernel.R").exists():
        return "r/positron_atlas_kernel.R not found — R helper not yet implemented (R2 stream)"
    return None


# ---------------------------------------------------------------------------
# Driver class
# ---------------------------------------------------------------------------


class Driver:
    """Wraps a running driver subprocess with a call() / wait_job() interface."""

    def __init__(self, proc: subprocess.Popen) -> None:
        self._proc = proc
        self._job_dirs: dict[str, str] = {}

    def call(self, fn: str, *args: object) -> dict:
        """Send one request; return parsed JSON response."""
        req = json.dumps({"fn": fn, "args": list(args)})
        self._proc.stdin.write(req + "\n")  # type: ignore[union-attr]
        self._proc.stdin.flush()  # type: ignore[union-attr]
        line = self._proc.stdout.readline()  # type: ignore[union-attr]
        if not line:
            stderr = self._proc.stderr.read() if self._proc.stderr else ""
            raise RuntimeError(f"Driver process died unexpectedly. stderr:\n{stderr}")
        result = json.loads(line)
        # Remember job directories for convenience.
        if fn == "create_job" and result.get("ok") and "_job_dir" in result:
            self._job_dirs[result["jobId"]] = result["_job_dir"]
        return result

    def wait_job(self, job_id: str, timeout: float = 90.0) -> dict:
        """Poll status until stage is done/error/cancelled; raise TimeoutError otherwise."""
        deadline = time.monotonic() + timeout
        delay = 0.05
        while time.monotonic() < deadline:
            s = self.call("status", job_id)
            if s.get("stage") in ("done", "error", "cancelled"):
                return s
            time.sleep(delay)
            delay = min(0.2, delay * 1.5)
        raise TimeoutError(f"Job {job_id} did not finish within {timeout}s")

    def job_dir(self, job_id: str) -> str | None:
        """Return the job directory path for a job created via this driver."""
        return self._job_dirs.get(job_id)

    def teardown(self) -> None:
        try:
            self._proc.stdin.close()  # type: ignore[union-attr]
        except Exception:
            pass
        try:
            self._proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self._proc.kill()


# ---------------------------------------------------------------------------
# Session-scoped driver fixture
# ---------------------------------------------------------------------------


@pytest.fixture(scope="session")
def driver(request: pytest.FixtureRequest) -> Iterator[Driver]:
    driver_name = request.config.getoption("--atlas-driver")

    if driver_name == "r":
        cmd = ["Rscript", str(ROOT / "test" / "contract" / "r_driver.R")]
    else:
        # Use uv so the driver has access to the dev dependencies (pandas, etc.).
        cmd = [
            "uv",
            "run",
            "--project",
            str(ROOT / "python"),
            "python",
            str(ROOT / "test" / "contract" / "py_driver.py"),
        ]

    proc = subprocess.Popen(
        cmd,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        bufsize=1,
        cwd=str(ROOT),
    )

    d = Driver(proc)
    yield d
    d.teardown()
