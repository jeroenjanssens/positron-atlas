"""Concatenate python/positron_atlas/*.py into python/positron_atlas_kernel.py.

Usage:
    uv run --project python python scripts/build_kernel.py

The module sources live in python/positron_atlas/.  This script reads them in
dependency order and writes a single self-contained file that the extension
bootstraps by path into ``sys.modules["_positron_atlas"]``.

The order matters only because a few module-level names (globals, classes) must
be defined before the Python interpreter encounters references to them in later
function bodies.  Since every cross-module reference is inside a function body
(never at class-definition time), runtime order is irrelevant and there are no
real circular-dependency problems.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC_DIR = ROOT / "python" / "positron_atlas"
OUT = ROOT / "python" / "positron_atlas_kernel.py"

# Concatenation order: util first (constants/helpers), api last (bootstrap call).
MODULE_ORDER = [
    "util",
    "native",
    "frames",
    "jobs",
    "prepare",
    "place",
    "overlays",
    "columns",
    "export",
    "labels",
    "search",
    "tracks",
    "api",
]

# Lines to drop from individual module files before concatenating.
_DROP_PREFIXES = (
    "from __future__ import annotations",
)


def _strip_module(text: str) -> str:
    """Remove the module docstring and ``from __future__`` line; keep everything else."""
    lines = text.splitlines(keepends=True)
    out: list[str] = []
    in_docstring = False
    docstring_done = False
    i = 0

    # Skip the leading triple-quoted module docstring (first non-blank token).
    while i < len(lines):
        stripped = lines[i].strip()
        if not docstring_done:
            if stripped.startswith('"""') or stripped.startswith("'''"):
                quote = stripped[:3]
                if stripped.count(quote) >= 2 and len(stripped) > 3 and stripped.endswith(quote):
                    # Single-line docstring
                    i += 1
                    docstring_done = True
                    continue
                in_docstring = True
                i += 1
                # Look for closing quotes
                while i < len(lines):
                    if quote in lines[i]:
                        i += 1
                        break
                    i += 1
                docstring_done = True
                continue
            elif stripped == "":
                i += 1
                continue
            else:
                docstring_done = True
        # Drop the from __future__ line
        if any(lines[i].lstrip().startswith(p) for p in _DROP_PREFIXES):
            i += 1
            continue
        out.append(lines[i])
        i += 1
    return "".join(out)


GENERATED_HEADER = '''\
# GENERATED FILE — do not edit.
# Source: python/positron_atlas/*.py
# To regenerate:  npm run build:kernel
#            or:  uv run --project python python scripts/build_kernel.py
"""Kernel-side helper for the Positron Atlas extension.

Loaded by the extension into ``sys.modules["_positron_atlas"]`` (never into the
user\'s namespace). All public functions return JSON strings and return quickly;
heavy work runs in background threads ("jobs") that write raw little-endian
binary files into a job directory that the extension\'s webview reads.

Only numpy is required (plus pandas or polars, whichever the DataFrame is).
"""

from __future__ import annotations

'''

BANNER_TEMPLATE = "\n# ==================== {name}.py ====================\n"


def build(check: bool = False) -> bool:
    """Concatenate the modules; return True if the output changed (or ``check`` found a diff)."""
    parts = [GENERATED_HEADER]
    for name in MODULE_ORDER:
        path = SRC_DIR / f"{name}.py"
        if not path.exists():
            sys.exit(f"error: source module not found: {path}")
        raw = path.read_text(encoding="utf-8")
        stripped = _strip_module(raw)
        parts.append(BANNER_TEMPLATE.format(name=name))
        parts.append(stripped)

    result = "".join(parts)
    if not result.endswith("\n"):
        result += "\n"

    if check:
        existing = OUT.read_text(encoding="utf-8") if OUT.exists() else ""
        if existing != result:
            print("FAIL: python/positron_atlas_kernel.py is out of date.", file=sys.stderr)
            print("Run: npm run build:kernel", file=sys.stderr)
            return False
        return True

    OUT.write_text(result, encoding="utf-8")
    return True


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true",
                        help="Exit non-zero if the output file is out of date.")
    args = parser.parse_args()
    ok = build(check=args.check)
    sys.exit(0 if ok else 1)
