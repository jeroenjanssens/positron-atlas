"""Native Rust core loader for the Positron Atlas kernel.

Loads the compiled Rust extension module by path; falls back to numpy when
the native core is unavailable or the wrong version.
"""

from __future__ import annotations

_NATIVE: Any = None
_NATIVE_INFO: dict[str, Any] = {}
_NATIVE_LOCK = threading.Lock()


# What the helper calls in the Rust core; a core without all of them is not used.
_NATIVE_FUNCTIONS = ("Index", "column_moments", "scale_columns", "place_from_neighbors", "n_cpus", "MAX_OUT_DIMS")
_NATIVE_INDEX_METHODS = ("neighbors_u32", "place")


def _native_target() -> str:
    """This machine as a VS Code platform name (darwin-arm64, linux-x64, win32-x64, ...)."""
    import platform

    machine = platform.machine().lower()
    arch = {"x86_64": "x64", "amd64": "x64", "arm64": "arm64", "aarch64": "arm64"}.get(machine, machine)
    plat = "win32" if sys.platform.startswith("win") else sys.platform
    return f"{plat}-{arch}"


def _native_core() -> Any:
    """The Rust core bundled with the extension (native/<platform>/_positron_atlas_core.*), or None.

    It is loaded by path, like this helper: nothing is installed and nothing enters the user's
    namespace. When it is missing, does not load, or has another version, the numpy code is used
    and ``_NATIVE_INFO["reason"]`` says why. Set POSITRON_ATLAS_NO_NATIVE=1 to turn it off.
    """
    with _NATIVE_LOCK:  # one load attempt, even when job threads ask at the same time
        if _NATIVE is None and not _NATIVE_INFO:
            _load_native()
        return _NATIVE


def _load_native() -> None:
    global _NATIVE
    info: dict[str, Any] = {"available": False}
    try:
        import importlib.machinery
        import importlib.util

        if os.environ.get("POSITRON_ATLAS_NO_NATIVE"):
            raise RuntimeError("turned off with POSITRON_ATLAS_NO_NATIVE")
        if sys.implementation.name != "cpython" or sys.version_info < (3, 10):
            raise RuntimeError(f"needs CPython 3.10 or newer, not {sys.implementation.name} {sys.version.split()[0]}")
        target = _native_target()
        base = os.path.join(os.path.dirname(os.path.abspath(__file__)), os.pardir, "native", target)
        files = sorted(
            f
            for f in (os.listdir(base) if os.path.isdir(base) else [])
            if f.startswith("_positron_atlas_core.")
            and any(f.endswith(sfx) for sfx in importlib.machinery.EXTENSION_SUFFIXES)
        )
        if not files:
            raise RuntimeError(f"no native core for {target}")
        path = os.path.normpath(os.path.join(base, files[0]))
        name = "_positron_atlas_core"
        mod = sys.modules.get(name)
        if mod is None or os.path.normpath(getattr(mod, "__file__", "") or "") != path:
            loader = importlib.machinery.ExtensionFileLoader(name, path)
            spec = importlib.util.spec_from_file_location(name, path, loader=loader)
            mod = importlib.util.module_from_spec(spec)
            loader.exec_module(mod)
            sys.modules[name] = mod
        if getattr(mod, "VERSION", None) != VERSION:
            raise RuntimeError(f"native core version {getattr(mod, 'VERSION', None)}, helper {VERSION}")
        # A core built from older sources can carry the same version number: check that it
        # has everything this helper calls, so an outdated build falls back to numpy as a
        # whole instead of failing (silently) in one code path.
        missing = [n for n in _NATIVE_FUNCTIONS if not hasattr(mod, n)]
        missing += [f"Index.{n}" for n in _NATIVE_INDEX_METHODS if not hasattr(getattr(mod, "Index", None), n)]
        if missing:
            raise RuntimeError(
                f"native core is outdated (missing {', '.join(missing)}); rebuild it with npm run build:native"
            )
        _NATIVE = mod
        info.update(available=True, version=mod.VERSION, path=path, target=target)
    except Exception as e:  # noqa: BLE001 - any failure means: use numpy
        info["reason"] = f"{type(e).__name__}: {e}"
    _NATIVE_INFO.update(info)


def _native_status() -> dict[str, Any]:
    _native_core()
    return {k: v for k, v in _NATIVE_INFO.items() if k in ("available", "version", "target", "reason")}
