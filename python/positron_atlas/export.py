"""Export: DataMapPlot interactive HTML export."""

from __future__ import annotations


@_guard
def export_datamapplot(job_id: str, output_path: str, opts_json: str = "{}", xy_path: str | None = None) -> str:
    """Export the map as an interactive DataMapPlot HTML file.

    Calls ``datamapplot.create_interactive_plot()`` with the placed coordinates
    and optional label/hover-text layers, then saves the result to output_path.

    opts_json keys:
      labelColumn   : int | null  – column index for map labels (or null)
      titleColumn   : int | null  – column index for hover text (or null)
      title         : str         – map title (or omitted)

    xy_path: optional path to a little-endian float32 file of shape (nKept, 2).
      Used when the browser ran UMAP locally (job.xy is None in the kernel).
    """
    import importlib.util

    # find_spec raises ValueError when the module is in sys.modules but has __spec__ = None
    # (e.g. a manually installed stub, or sys.modules["datamapplot"] = None used in tests
    # to simulate absence).  The fallback uses .get() so that a None entry — the standard
    # blocked-import sentinel — correctly yields _dmp_available = False.
    try:
        _dmp_available = importlib.util.find_spec("datamapplot") is not None
    except (ValueError, AttributeError):
        _dmp_available = sys.modules.get("datamapplot") is not None

    if not _dmp_available:
        raise RuntimeError("datamapplot is not installed in this Python environment.")
    import datamapplot

    opts = json.loads(opts_json)
    job = _get(job_id)
    if job.kept_idx is None:
        raise RuntimeError("Run prepare first.")

    # Get coordinates: prefer the caller-supplied file (browser UMAP), then in-memory job.xy.
    if xy_path:
        xy = np.fromfile(xy_path, dtype="<f4").reshape(-1, 2)
    elif job.xy is not None:
        xy = job.xy  # (nKept, 2) float32
    else:
        raise RuntimeError("No coordinates available; run UMAP first.")

    label_col = opts.get("labelColumn")
    title_col = opts.get("titleColumn")
    title = opts.get("title") or None
    label_color_map = opts.get("labelColorMap")  # {category: hex} or None

    frame = job.frame
    kwargs: dict[str, Any] = {}
    if title:
        kwargs["title"] = str(title)

    label_layers: list[Any] = []
    if label_col is not None:
        raw = frame.column(int(label_col), job.kept_idx)
        labels = np.array([str(v) if not _is_null(v) else "Unlabelled" for v in raw], dtype=object)
        label_layers.append(labels)
        kwargs["noise_label"] = "Unlabelled"
        # Pass the Atlas categorical colour palette so DataMapPlot uses matching colours.
        if label_color_map and isinstance(label_color_map, dict):
            kwargs["label_color_map"] = {str(k): str(v) for k, v in label_color_map.items()}

    if title_col is not None:
        raw = frame.column(int(title_col), job.kept_idx)
        hover_texts = np.array([str(v) if not _is_null(v) else "" for v in raw], dtype=object)
        kwargs["hover_text"] = hover_texts

    plot = datamapplot.create_interactive_plot(xy, *label_layers, **kwargs)
    # Ensure the output directory exists.
    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    plot.save(output_path)
    return _json({"ok": True, "path": output_path})
