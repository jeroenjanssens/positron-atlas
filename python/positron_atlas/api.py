"""Python API for programmatic Atlas control (C3).

Transport: Positron comms (target_name='positron.atlas').
Usage::

    import positron_atlas as atlas
    m = atlas.open(df)
    m.color_by('cluster')
    m.save_png('/tmp/x.png')
"""

from __future__ import annotations

# ---------------------------------------------------------------------------
# C3 — Python API for programmatic Atlas control
#
# Transport: Positron comms (target_name='positron.atlas').
# - Kernel → host: comm.send({name, cmdId, args, ...})
# - Host → kernel: on_msg receives {type: 'selectionChanged', ...}
# - save_png / save_html: host writes <api_dir>/<cmdId>.json; Python polls.
#
# Usage:
#   import positron_atlas as atlas
#   m = atlas.open(df)          # opens a comm, returns immediately
#   m.color_by('cluster')       # fire-and-forget via comm.send
#   m.save_png('/tmp/x.png')    # blocks via filesystem polling (up to 60s)
#   m.selected_rows             # updated via on_msg (between cells)
# ---------------------------------------------------------------------------

import base64
import pathlib
import tempfile

# Active handles keyed by comm_id.
_HANDLES: dict[str, "_AtlasHandle"] = {}


class SaveRequest:
    """A pending ``save_png`` / ``save_html``: check ``done`` and ``error`` in a later cell."""

    def __init__(self, path: pathlib.Path, status: pathlib.Path) -> None:
        self.path = path
        self._status = status
        self._result: dict | None = None

    def _read(self) -> dict | None:
        if self._result is None and self._status.exists():
            try:
                self._result = json.loads(self._status.read_text())
            except (json.JSONDecodeError, OSError):
                return None
        return self._result

    @property
    def done(self) -> bool:
        """True once the host has written the file (or failed)."""
        return self._read() is not None

    @property
    def error(self) -> str | None:
        """The error message if the save failed, else None."""
        r = self._read()
        return None if r is None or r.get("ok") else (r.get("error") or "save failed")

    def __repr__(self) -> str:
        state = "pending" if not self.done else ("failed: " + self.error if self.error else "saved")
        return f"<SaveRequest {self.path} {state}>"


class _AtlasHandle:
    """Python-facing handle for one Atlas panel (C3).

    Commands are sent immediately as comm messages.  Blocking commands
    (save_png, save_html) poll a status file written by the host in
    ``api_dir/<cmdId>.json``.  Selection updates arrive via comm on_msg
    when the kernel is idle.
    """

    def __init__(self, comm: Any, variable: str, api_dir: pathlib.Path) -> None:
        self._comm = comm
        self._variable = variable
        self._api_dir = api_dir
        self._api_dir.mkdir(parents=True, exist_ok=True)
        self._dims: int = 2
        self._selection_mask: bytes | None = None
        self._n_kept: int = 0
        self._job_id: str | None = None
        self._callbacks: list = []
        self._closed = False
        self._lock = threading.Lock()
        # Register on_msg handler.
        comm.on_msg(self._on_msg)

    # ------------------------------------------------------------------
    # Private helpers
    # ------------------------------------------------------------------

    def _require_open(self) -> None:
        if self._closed:
            raise RuntimeError("This Atlas panel has been closed.")

    def _send(self, name: str, args: dict | None = None) -> str:
        """Enqueue a command via comm.send. Returns the cmdId."""
        self._require_open()
        cmd_id = uuid.uuid4().hex[:12]
        # _sentAt (ms since the epoch) lets the webview measure the comm latency.
        payload: dict[str, Any] = {
            "name": name,
            "cmdId": cmd_id,
            "args": {**(args or {}), "_sentAt": time.time() * 1000},
        }
        self._comm.send(payload)
        return cmd_id

    def _send_save(self, name: str, path: str) -> "SaveRequest":
        """Send a save command; the host writes the file once the map has settled.

        This never blocks: preparing the map, placing rows and loading colours run in this
        kernel, so waiting here (for example in the cell that called ``atlas.open``) would
        deadlock. The host writes ``<api_dir>/<cmdId>.json`` with the result.
        """
        cmd_id = self._send(name, {"path": str(path)})
        return SaveRequest(pathlib.Path(path), self._api_dir / f"{cmd_id}.json")

    def _on_msg(self, msg: Any) -> None:
        """Handle messages from the host (comm → kernel direction)."""
        data = msg.get("content", {}).get("data", {}) if isinstance(msg, dict) else {}
        msg_type = data.get("type") if isinstance(data, dict) else None

        try:
            if msg_type == "selectionChanged":
                mask_b64 = data.get("mask_b64", "")
                n_kept = int(data.get("nKept", 0))
                mask: bytes | None = base64.b64decode(mask_b64) if mask_b64 else None
                self._job_id = data.get("jobId") or self._job_id
                self._update_selection(mask, n_kept)
            elif msg_type == "closed":
                self._closed = True
        finally:
            # The host sends these with performRpc, which waits for a reply. Sent from inside
            # this handler, the message is the reply (ipykernel sets its parent header).
            if msg_type is not None and not self._closed:
                try:
                    self._comm.send({"type": "ack"})
                except Exception:  # noqa: BLE001
                    pass

    def _update_selection(self, mask: bytes | None, n_kept: int) -> None:
        with self._lock:
            self._selection_mask = mask
            self._n_kept = n_kept
        rows = self._mask_to_rows(mask) if mask else np.array([], dtype=np.intp)
        for cb in list(self._callbacks):
            try:
                cb(rows)
            except Exception:  # noqa: BLE001 - a user callback must not break the comm
                import traceback

                traceback.print_exc()

    def _mask_to_rows(self, mask: bytes) -> "np.ndarray":
        """Row positions in the original frame of the selected rows.

        The mask has one bit per prepared row (LSB first), after sampling and dropped rows;
        the job's ``kept_idx`` maps prepared rows back to the frame.
        """
        bits = np.unpackbits(np.frombuffer(mask, dtype=np.uint8), bitorder="little")[: self._n_kept]
        prepared = np.flatnonzero(bits)
        job = _JOBS.get(self._job_id) if self._job_id else None
        kept = getattr(job, "kept_idx", None)
        if kept is not None and len(kept) == self._n_kept:
            return np.sort(np.asarray(kept)[prepared]).astype(np.intp)
        return prepared.astype(np.intp)

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    @property
    def dims(self) -> int:
        """Number of dimensions shown in the map (2 or 3).

        Returns the current display mode.  Set to 2 for a flat map or 3 for a
        rotatable 3-D view.
        """
        return self._dims

    @dims.setter
    def dims(self, value: int) -> None:
        """Switch the map between 2-D and 3-D mode.

        :param value: 2 or 3.  Any other value raises ``ValueError``.
        """
        if value not in (2, 3):
            raise ValueError("dims must be 2 or 3")
        self._dims = value
        self._send("setDims", {"dims": value})

    @property
    def selection(self) -> Any:
        """Current selection as a filtered DataFrame, or None."""
        rows = self.selected_rows
        if len(rows) == 0:
            return None
        ns = _user_ns()
        df = ns.get(self._variable)
        if df is None:
            return None
        return df.iloc[rows] if hasattr(df, "iloc") else df[rows]

    @property
    def selected_rows(self) -> "np.ndarray":
        """Row positions of the selected rows in the original DataFrame."""
        with self._lock:
            mask = self._selection_mask
        if mask is None:
            return np.array([], dtype=np.intp)
        return self._mask_to_rows(mask)

    def color_by(self, column: "str | int") -> None:
        """Color the map by a column, by name or index. Unknown columns are reported by the host."""
        self._require_open()
        if isinstance(column, int):
            self._send("colorBy", {"column": column})
        else:
            self._send("colorBy", {"columnName": str(column)})

    def label_by(self, column: "str | int") -> None:
        """Label the map by a column, by name or index. Unknown columns are reported by the host."""
        self._require_open()
        if isinstance(column, int):
            self._send("labelBy", {"column": column})
        else:
            self._send("labelBy", {"columnName": str(column)})

    def annotate(self, row: int, text: str = "") -> None:
        """Add a text annotation to a row.

        When the row's DataFrame has image columns, the annotation panel also
        shows the row's image.  Pass an empty string to clear an existing
        annotation.
        """
        self._send("annotate", {"row": int(row), "text": str(text)})

    def on_select(self, callback: Any) -> None:
        """Register a callback fired when selection changes (runs when kernel is idle)."""
        self._callbacks.append(callback)

    def save_png(self, path: str) -> "SaveRequest":
        """Save the map as a PNG once it has finished loading. Returns at once.

        The returned request's ``done`` and ``error`` tell you (in a later cell) whether
        the file was written.
        """
        return self._send_save("savePng", path)

    def save_html(self, path: str) -> "SaveRequest":
        """Export the map as a self-contained HTML file once it has finished loading."""
        return self._send_save("saveHtml", path)

    def close(self) -> None:
        """Close the Atlas panel."""
        if not self._closed:
            try:
                self._send("close", {})
            except Exception:  # noqa: BLE001
                pass
            self._closed = True
            _HANDLES.pop(getattr(self._comm, "comm_id", None), None)

    def __repr__(self) -> str:
        return f"<AtlasHandle variable={self._variable!r} dims={self._dims}>"


def _ensure_atlas_module(handle: "_AtlasHandle | None" = None) -> None:
    """Register ``positron_atlas`` in ``sys.modules`` (once)."""
    import types

    name = "positron_atlas"
    m = sys.modules.get(name)
    if m is None:
        m = types.ModuleType(name)
        m.__doc__ = (
            "Positron Atlas Python API (C3).\n\n"
            "    import positron_atlas as atlas\n"
            "    m = atlas.open(df)\n"
            "    m.color_by('cluster')\n"
        )
        m.handles = _HANDLES  # live reference

        def _open(df: Any) -> "_AtlasHandle":
            return _atlas_open(df)

        m.open = _open
        sys.modules[name] = m
    # Update the live 'last' handle.
    if handle is not None:
        m.last = handle  # type: ignore[attr-defined]


def _atlas_open(df: Any) -> "_AtlasHandle":
    """Open an Atlas panel for ``df`` via Positron comms.

    Creates a comm (target_name='positron.atlas'), opens it, and returns
    the handle immediately.  The host's registerClientHandler callback
    will open the panel asynchronously.

    Raises if comms are unavailable (not running in a Positron/Jupyter kernel).
    """
    from comm import create_comm  # ipykernel comm package

    # Find the variable name in the user namespace.
    ns = _user_ns()
    variable = None
    for k, v in ns.items():
        if v is df and not k.startswith("_"):
            variable = k
            break
    if variable is None:
        variable = f"_atlas_df_{uuid.uuid4().hex[:8]}"
        ns[variable] = df

    # Create a temporary directory for status files (host writes here).
    api_dir = pathlib.Path(tempfile.mkdtemp(prefix="positron_atlas_"))

    comm = create_comm(
        target_name="positron.atlas",
        data={
            "variable": variable,
            "apiDir": str(api_dir),
        },
    )
    # Note: create_comm() with primary=True (default) already calls comm.open(data=...)
    # internally in BaseComm.__init__; do NOT call comm.open() again.

    handle = _AtlasHandle(comm, variable, api_dir)
    _HANDLES[comm.comm_id] = handle
    _ensure_atlas_module(handle)
    return handle


# Register positron_atlas in sys.modules when the helper loads.
# This runs at module load time so ``import positron_atlas`` works immediately.
_ensure_atlas_module()
