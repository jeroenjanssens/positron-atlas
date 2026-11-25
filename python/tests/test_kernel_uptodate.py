"""Assert that python/positron_atlas_kernel.py is up to date with its source modules.

Run ``npm run build:kernel`` (or ``uv run --project python python scripts/build_kernel.py``)
when this test fails.
"""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def test_kernel_uptodate():
    """The committed kernel file must equal a fresh build from python/positron_atlas/*.py."""
    result = subprocess.run(
        [
            sys.executable,
            str(ROOT / "scripts" / "build_kernel.py"),
            "--check",
        ],
        capture_output=True,
        text=True,
    )
    assert result.returncode == 0, (
        "python/positron_atlas_kernel.py is out of date with the source modules.\n"
        "Run:  npm run build:kernel\n"
        "or:   uv run --project python python scripts/build_kernel.py\n"
        f"stderr: {result.stderr}"
    )
