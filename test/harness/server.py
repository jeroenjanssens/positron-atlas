"""Browser harness for Positron Atlas: the real kernel helper behind a tiny HTTP server.

    uv run --project python python test/harness/server.py SCENARIO.json [--port 8765]

Runs the scenario's ``setup`` code (the same JSON as test/e2e) to create a DataFrame, loads
python/positron_atlas_kernel.py, and serves:

    GET  /                      test/harness/index.html (the webview page plus host.js)
    GET  /dist/<path>           the built webview (dist/webview)
    GET  /harness/<path>        files in test/harness
    GET  /job/<file>            files the kernel helper wrote into the job directory
    POST /call                  {"fn": name, "args": [...]} -> the helper's JSON result
    POST /write?name=<file>     write the request body into the job directory; returns its path
    POST /rm?name=<file>        remove a file from the job directory
    POST /exec                  {"code": ...} run code in the scenario's namespace (tests only); a stub
                                `datamapplot` module records create_interactive_plot calls in
                                `_dmp_calls`. Returns {"ok", "error"}.

It stands in for Positron (positron.runtime.evaluateCode) so the webview can be tested and
screenshotted in a plain browser. See test/harness/host.js for the extension-host side.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import mimetypes
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

ROOT = Path(__file__).resolve().parents[2]
HARNESS = ROOT / "test" / "harness"
DIST = ROOT / "dist" / "webview"
VIEWER_DIST = ROOT / "dist" / "viewer"
MEDIA = ROOT / "media"


def load_helper(namespace: dict):
    spec = importlib.util.spec_from_file_location("_positron_atlas", ROOT / "python" / "positron_atlas_kernel.py")
    module = importlib.util.module_from_spec(spec)
    sys.modules["_positron_atlas"] = module
    spec.loader.exec_module(module)
    # The helper looks variables up in the user's namespace: point it at the scenario's.
    module._user_ns = lambda: namespace
    return module


def install_datamapplot_stub(namespace: dict) -> None:
    """A stand-in for datamapplot that records calls (checks snippets without installing it)."""
    import types

    import numpy as np

    calls: list = []
    namespace["_dmp_calls"] = calls

    def create_interactive_plot(coords, *label_layers, **kwargs):
        coords = np.asarray(coords)
        if coords.ndim != 2 or coords.shape[1] != 2 or not np.isfinite(coords).all():
            raise ValueError(f"bad coordinates: shape {coords.shape}")
        for labels in label_layers:
            labels = np.asarray(labels)
            if labels.shape != (coords.shape[0],) or any(not isinstance(v, str) for v in labels):
                raise ValueError("labels must be one string per point")
        call_record = {
            "n": int(coords.shape[0]),
            "layers": [sorted(set(map(str, la))) for la in label_layers],
            "kwargs": sorted(kwargs),
            "label_color_map": kwargs.get("label_color_map"),
        }
        calls.append(call_record)

        def _save(path):
            import os
            os.makedirs(os.path.dirname(os.path.abspath(path)), exist_ok=True)
            with open(path, "w", encoding="utf-8") as fh:
                fh.write(f"<!-- datamapplot stub: n={call_record['n']} -->\n<html><body>stub</body></html>\n")

        return types.SimpleNamespace(save=_save)

    module = types.ModuleType("datamapplot")
    module.create_interactive_plot = create_interactive_plot
    sys.modules["datamapplot"] = module


def safe_join(base: Path, rel: str) -> Path | None:
    p = (base / unquote(rel)).resolve()
    return p if p == base.resolve() or base.resolve() in p.parents else None


def start_r_driver(scenario_path: str) -> subprocess.Popen:
    """Start the R harness driver subprocess and wait for it to signal READY."""
    r_driver = Path(__file__).resolve().parent / "r_driver.R"
    proc = subprocess.Popen(  # noqa: S603 - test harness only
        ["Rscript", str(r_driver), scenario_path],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        bufsize=1,
    )
    # Collect stderr in a background thread so it doesn't block.
    r_stderr: list[str] = []

    def _drain_stderr():
        for line in proc.stderr:
            r_stderr.append(line)

    threading.Thread(target=_drain_stderr, daemon=True).start()

    # Wait for READY signal (or error/EOF).
    import time
    deadline = time.monotonic() + 180
    while time.monotonic() < deadline:
        line = proc.stdout.readline()
        if not line:
            raise RuntimeError(f"R driver exited early:\n{''.join(r_stderr)}")
        line = line.strip()
        if line == "READY":
            return proc
        # The R driver may emit early error JSON before READY.
        if line.startswith("{"):
            try:
                msg = json.loads(line)
                if msg.get("ok") is False:
                    raise RuntimeError(f"R driver error: {msg.get('error', line)}")
            except json.JSONDecodeError:
                pass
    raise RuntimeError(f"R driver did not signal READY within 180s:\n{''.join(r_stderr)}")


def call_r_proc(proc: subprocess.Popen, fn: str, args: list, lock: threading.Lock) -> dict:
    """Send one JSON-lines request to the R subprocess and return the parsed response."""
    req_line = json.dumps({"fn": fn, "args": args}) + "\n"
    with lock:
        proc.stdin.write(req_line)
        proc.stdin.flush()
        resp_line = proc.stdout.readline()
    if not resp_line:
        raise RuntimeError("R driver closed stdout unexpectedly")
    return json.loads(resp_line)


def main() -> None:
    # SIGTERM from the parent runner should run the finally block (cleanup) and exit cleanly.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    ap = argparse.ArgumentParser()
    ap.add_argument("scenario")
    ap.add_argument("--port", type=int, default=8765)
    args = ap.parse_args()

    scenario = json.loads(Path(args.scenario).read_text())
    lang = scenario.get("lang", "python")

    r_proc: subprocess.Popen | None = None
    namespace: dict | None = None
    helper = None

    if lang == "r":
        r_proc = start_r_driver(str(Path(args.scenario).resolve()))
    else:
        # Build the setup code: setupFile runs first, then setup (if present) appends.
        # setupFile is resolved relative to test/harness/.
        # Both fields are optional; at least one must be present for Python scenarios.
        setup_parts: list[str] = []
        if "setupFile" in scenario:
            fixture_path = HARNESS / scenario["setupFile"]
            setup_parts.append(fixture_path.read_text(encoding="utf-8"))
        if scenario.get("setup"):
            setup_parts.append(scenario["setup"])
        setup_code = "\n".join(setup_parts)
        namespace = {"__name__": "__main__"}
        exec(compile(setup_code, args.scenario, "exec"), namespace)  # noqa: S102 - test scenario
        helper = load_helper(namespace)
        install_datamapplot_stub(namespace)

    job_root = Path(tempfile.mkdtemp(prefix="atlas-harness-"))
    # One kernel call at a time, like evaluateCode on a single kernel.
    call_lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, fmt, *a):  # quiet
            pass

        def send(self, code: int, body: bytes, ctype: str = "application/json") -> None:
            self.send_response(code)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def send_file(self, path: Path | None) -> None:
            if path is None or not path.is_file():
                self.send(404, b"not found", "text/plain")
                return
            ctype = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
            self.send(200, path.read_bytes(), ctype)

        def do_GET(self) -> None:  # noqa: N802
            url = urlparse(self.path)
            p = url.path
            if p in ("/", "/index.html"):
                self.send_file(HARNESS / "index.html")
            elif p.startswith("/viewer-dist/"):
                self.send_file(safe_join(VIEWER_DIST, p[len("/viewer-dist/") :]))
            elif p.startswith("/dist/"):
                self.send_file(safe_join(DIST, p[len("/dist/") :]))
            elif p.startswith("/harness/"):
                self.send_file(safe_join(HARNESS, p[len("/harness/") :]))
            elif p.startswith("/job/"):
                self.send_file(safe_join(job_root, p[len("/job/") :]))
            elif p.startswith("/media/"):
                # Serve bundled fonts and other media assets
                self.send_file(safe_join(MEDIA, p[len("/media/") :]))
            elif p.startswith("/images/"):
                # Serve local image files for scenario testing
                self.send_file(safe_join(HARNESS, "fixtures" + p[len("/images"):]))
            elif p == "/info":
                info = {"variable": scenario["variable"], "jobRoot": str(job_root), "settings": scenario.get("settings", {})}
                self.send(200, json.dumps(info).encode())
            else:
                self.send(404, b"not found", "text/plain")

        def do_POST(self) -> None:  # noqa: N802
            url = urlparse(self.path)
            body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
            query = parse_qs(url.query)
            try:
                if url.path == "/call":
                    req = json.loads(body)
                    if r_proc is not None:
                        result = call_r_proc(r_proc, req["fn"], req.get("args", []), call_lock)
                        self.send(200, json.dumps(result).encode())
                    else:
                        fn = getattr(helper, req["fn"])
                        with call_lock:
                            result = fn(*req.get("args", []))
                        self.send(200, result.encode() if isinstance(result, str) else json.dumps(result).encode())
                elif url.path == "/exec":
                    if r_proc is not None:
                        # /exec is Python-only; return ok for R sessions so the harness host
                        # does not error when running shared scenario preamble code.
                        self.send(200, json.dumps({"ok": True}).encode())
                    else:
                        code = json.loads(body)["code"]
                        try:
                            with call_lock:
                                exec(compile(code, "<harness>", "exec"), namespace)  # noqa: S102 - test harness
                            self.send(200, json.dumps({"ok": True}).encode())
                        except Exception as e:  # noqa: BLE001
                            self.send(200, json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}"}).encode())
                elif url.path == "/write":
                    target = safe_join(job_root, query["name"][0])
                    if target is None:
                        raise ValueError("bad name")
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(body)
                    self.send(200, json.dumps({"path": str(target)}).encode())
                elif url.path == "/rm":
                    target = safe_join(job_root, query["name"][0])
                    if target is not None and target.is_file():
                        target.unlink()
                    self.send(200, b"{}")
                elif url.path == "/write-abs":
                    # Write to an absolute path; restricted to job_root or the system temp dir.
                    abs_path = Path(query["path"][0]).resolve()
                    _job_root_r = job_root.resolve()
                    _tmp_root = Path(tempfile.gettempdir()).resolve()
                    _parents = abs_path.parents
                    if _job_root_r not in _parents and _tmp_root not in _parents:
                        raise ValueError(f"write-abs: path outside allowed roots (job_root or tmp): {abs_path}")
                    abs_path.parent.mkdir(parents=True, exist_ok=True)
                    abs_path.write_bytes(body)
                    self.send(200, json.dumps({"ok": True, "path": str(abs_path)}).encode())
                else:
                    self.send(404, b"not found", "text/plain")
            except Exception as e:  # noqa: BLE001
                self.send(500, json.dumps({"ok": False, "error": f"{type(e).__name__}: {e}", "traceback": traceback.format_exc()}).encode())

    server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
    print(f"listening on http://127.0.0.1:{server.server_address[1]}/ (job root {job_root})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        shutil.rmtree(job_root, ignore_errors=True)
        if r_proc is not None:
            try:
                r_proc.stdin.close()
            except Exception:  # noqa: BLE001
                pass
            r_proc.terminate()
            r_proc.wait(timeout=5)


if __name__ == "__main__":
    os.environ.setdefault("PYTHONHASHSEED", "0")
    main()
