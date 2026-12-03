"""PRISM Drug Repurposing — two views: drugs × cell lines (primary) and cell lines × drugs."""

from example_notebooks.common import HOW_TO_OPEN, code, md, notebook

PATH = "pharma/08-prism-drug-repurposing.ipynb"

ROW = (
    "Broad PRISM cancer cell line drug screen ([DepMap/figshare 9393293](https://doi.org/10.6084/m9.figshare.9393293.v4))",
    "4,517 drugs × 565 cell lines",
    "",
)

INTRO = """\
# PRISM Drug Repurposing (4,517 drugs × 565 cell lines)

The [PRISM Repurposing dataset](https://doi.org/10.6084/m9.figshare.9393293.v4) from the
Broad Institute screens 4,518 compounds against ~578 cancer cell lines using a barcoded,
pooled assay.  Each measurement is a replicate-collapsed log-fold change (LFC) relative to
DMSO — a negative LFC means the compound killed or slowed that cell line.

**Two complementary maps:**
1. **Drug map (primary):** one row per compound, features = responses across 565 cell lines.
   Compounds with the same mechanism of action (MoA) tend to cluster together — the map
   becomes a pharmacological landscape of 4,517 drugs.
2. **Cell line map:** one row per cell line, features = responses to all 4,517 tested
   compounds.  Color by tissue type to see which cancers share sensitivity profiles.

**Data source:** PRISM Repurposing 19Q4 dataset (Corsello et al., *Nature Cancer* 2020).
Files from [figshare 9393293](https://doi.org/10.6084/m9.figshare.9393293.v4).
*Note: the brief referenced file IDs for a "secondary screen" that do not exist in the
published article; the primary screen replicate-collapsed data are used here as they provide
equivalent single-dose measurements for 4,518 compounds.*
- `primary-screen-replicate-collapsed-logfold-change.csv` (~40 MB) — LFC matrix
- `primary-screen-cell-line-info.csv` (~47 kB) — cell line metadata
- `primary-screen-replicate-collapsed-treatment-info.csv` (~1.2 MB) — drug names, MoA, targets

**Preprocessing:**
- Many compounds share the same drug name (different batches/doses); these are averaged to
  one row per drug name.
- Drugs with more than 20 % missing cell lines or fewer than 50 tested cell lines are dropped.
- Cell lines with more than 30 % missing drug values are dropped.
- Remaining gaps are imputed with the per-drug median LFC (conservative: assumes average
  sensitivity for untested cell line–drug pairs).
- For the cell line map, drug columns are z-scored so that highly toxic compounds do not
  dominate the layout.

**Terms of use:** CC BY 4.0.  Cite Corsello et al., *Nature Cancer* 2020,
doi:[10.1038/s43018-019-0018-6](https://doi.org/10.1038/s43018-019-0018-6).

**Download:** ~40 MB LFC matrix + small metadata files; first-run time roughly 1–2 minutes.
Cached as `prism_drugs.parquet` and `prism_lines.parquet` in
`~/.cache/positron-atlas/datasets/prism/`.
"""

THINGS = """\
- **Drug map — color by `moa`.**  The map reveals a pharmacological landscape.  At the
  top of the map a compact cluster of **bacterial cell wall synthesis inhibitors**
  (antibiotics) separates cleanly — their cell-line sensitivity profile is distinct from
  mammalian-targeted compounds.  HDAC inhibitors, PI3K inhibitors, and adrenergic receptor
  agents each occupy recognisable regions.  Most drugs lack MoA annotations (shown as grey).
- **Drug map — color by `phase`.**  Toggle the legend to show only Phase 4 (approved)
  drugs — they appear throughout the map rather than in one spot, confirming that approved
  drugs span many mechanisms.
- **Drug map — search** for *vorinostat*, *bortezomib*, or *everolimus* to find well-known
  cancer drugs and inspect their local neighbourhood for similar compounds.
- **Cell line map — color by `tissue`.**  Open `prism_lines` in Atlas.  Hematopoietic
  cell lines (blood cancers) often separate from solid-tumor lines.
- **Cell line map — histogram filter** on a drug column to isolate the most sensitive
  cell lines for that compound, then compare their tissue types.
- **Turn on cluster labels** in the drug map to automatically name the antibiotics
  cluster and other MoA groupings.
- **Add umap_x / umap_y** in the Export tab, then inspect which drug clusters have
  the most selective cancer-cell killing.
"""

CELL_CONFIG = """\
# ── Configuration ──────────────────────────────────────────────────────────────
# SAMPLE = True: use only the first 300 drugs and 150 cell lines (seconds).
# SAMPLE = False: full dataset, ~4,517 drugs × 565 cell lines (1–2 min first run).
SAMPLE = False

LFC_URL   = "https://ndownloader.figshare.com/files/20237709"   # ~40 MB
LINE_URL  = "https://ndownloader.figshare.com/files/20237718"   # ~47 kB
TREAT_URL = "https://ndownloader.figshare.com/files/20237715"   # ~1.2 MB

MISSING_DRUG_THRESH = 0.20   # drop drugs missing in > 20 % of cell lines
MISSING_LINE_THRESH = 0.30   # drop cell lines missing in > 30 % of drugs
MIN_CELLS_PER_DRUG  = 50     # minimum tested cell lines to keep a drug
SAMPLE_DRUGS = 300
SAMPLE_LINES = 150"""

CELL_IMPORTS = """\
import time
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

CACHE     = Path.home() / ".cache" / "positron-atlas" / "datasets" / "prism"
LFC_PATH  = CACHE / "primary-screen-replicate-collapsed-logfold-change.csv"
LINE_PATH = CACHE / "primary-screen-cell-line-info.csv"
TREAT_PATH = CACHE / "primary-screen-replicate-collapsed-treatment-info.csv"
DRUGS_PARQUET = CACHE / "prism_drugs.parquet"
LINES_PARQUET = CACHE / "prism_lines.parquet"
CACHE.mkdir(parents=True, exist_ok=True)


def _download(url: str, path: Path) -> Path:
    if path.exists():
        return path
    print(f"Downloading {url} ...")
    tmp = path.with_suffix(path.suffix + ".part")
    urllib.request.urlretrieve(url, tmp)
    tmp.rename(path)
    return path"""

CELL_PHASE1 = """\
# ── Phase 1: download files ────────────────────────────────────────────────────
_already = DRUGS_PARQUET.exists() and LINES_PARQUET.exists()
if _already:
    print("prism_drugs.parquet and prism_lines.parquet already cached — skipping download")
else:
    _t0 = time.perf_counter()
    _download(LFC_URL,   LFC_PATH)
    _download(LINE_URL,  LINE_PATH)
    _download(TREAT_URL, TREAT_PATH)
    print(f"Downloaded in {time.perf_counter() - _t0:.0f} s")"""

CELL_PHASE2 = """\
# ── Phase 2: load data, build drug map and cell line map ──────────────────────
if DRUGS_PARQUET.exists() and LINES_PARQUET.exists():
    print("Parquet files already cached — skipping Phase 2")
else:
    _t0 = time.perf_counter()
    print("Phase 2: loading LFC matrix (~40 MB, may take 10–20 s)...")

    # Load LFC matrix: rows = cell lines (DepMap IDs), columns = drug-dose IDs.
    _lfc = pd.read_csv(LFC_PATH, index_col=0)
    print(f"  Loaded LFC matrix: {_lfc.shape[0]} cell lines × {_lfc.shape[1]} conditions")

    # Load metadata.
    _line_meta  = pd.read_csv(LINE_PATH)
    _treat_meta = pd.read_csv(TREAT_PATH)

    if SAMPLE:
        _lfc = _lfc.iloc[:SAMPLE_LINES, :SAMPLE_DRUGS]
        _treat_meta = _treat_meta[_treat_meta["column_name"].isin(_lfc.columns)]
        _line_meta  = _line_meta[_line_meta["row_name"].isin(_lfc.index)]
        print(f"  SAMPLE mode: {_lfc.shape}")

    # Map column_name → drug name (average batches of same compound).
    _col_to_name = _treat_meta.set_index("column_name")["name"].to_dict()

    # Rename columns to drug names; average duplicate drug names.
    _lfc.columns = [_col_to_name.get(c, c) for c in _lfc.columns]
    _lfc = _lfc.T.groupby(level=0).mean().T   # average batches of same drug name
    print(f"  After collapsing to unique drug names: {_lfc.shape[1]} drugs")

    # Drop drugs with insufficient cell line coverage.
    _n_tested  = _lfc.notna().sum(axis=0)
    _miss_rate = _lfc.isna().mean(axis=0)
    _keep_drugs = _miss_rate.index[
        (_miss_rate <= MISSING_DRUG_THRESH) & (_n_tested >= MIN_CELLS_PER_DRUG)
    ]
    _lfc = _lfc[_keep_drugs]
    print(f"  After drug filter: {_lfc.shape[1]} drugs")

    # Drop cell lines with too many missing.
    _miss_line = _lfc.isna().mean(axis=1)
    _lfc = _lfc[_miss_line <= MISSING_LINE_THRESH]
    print(f"  After cell-line filter: {_lfc.shape[0]} cell lines")

    # Impute remaining NaN with per-drug median.
    _drug_medians = _lfc.median(axis=0)
    _lfc = _lfc.fillna(_drug_medians)

    # ── Build drug map ─────────────────────────────────────────────────────────
    # Rows = drugs, columns = cell line LFC values.
    _drug_mat = _lfc.T.astype("float32")     # (n_drugs, n_lines)

    # Build drug-name → MoA / target / phase lookup.
    _drug_info = (
        _treat_meta.groupby("name")[["moa", "target", "phase"]]
        .first()
        .reindex(_drug_mat.index)
    )

    _drug_names = _drug_mat.index.tolist()
    # Use None for missing MoA/phase so Atlas shows them as missing (grey) not as a category.
    _moa_vals   = [v if (v and str(v) not in ("nan", "NA")) else None for v in _drug_info["moa"].tolist()]
    _phase_vals = [v if (v and str(v) not in ("nan", "NA")) else None for v in _drug_info["phase"].tolist()]

    prism_drugs = pl.DataFrame(
        {col: _drug_mat[col].values for col in _drug_mat.columns},
        schema={col: pl.Float32 for col in _drug_mat.columns},
    ).with_columns(
        pl.Series("title", _drug_names),
        pl.Series("moa",   _moa_vals,   dtype=pl.Categorical),
        pl.Series("phase", _phase_vals, dtype=pl.Categorical),
    ).select(["title", "moa", "phase"] + list(_drug_mat.columns))

    prism_drugs.write_parquet(DRUGS_PARQUET)

    # ── Build cell line map ────────────────────────────────────────────────────
    # Rows = cell lines, columns = z-scored drug LFC.
    _means = _lfc.mean(axis=0)
    _stds  = _lfc.std(axis=0).replace(0, 1)
    _line_mat = ((_lfc - _means) / _stds).astype("float32")

    # Join tissue annotation.
    _line_meta_idx = _line_meta.set_index("row_name")
    _tissue_vals   = _line_meta_idx.reindex(_line_mat.index)["primary_tissue"].fillna("").tolist()
    _ccle_names    = _line_meta_idx.reindex(_line_mat.index)["ccle_name"].fillna("").tolist()

    prism_lines = pl.DataFrame(
        {col: _line_mat[col].values for col in _line_mat.columns},
        schema={col: pl.Float32 for col in _line_mat.columns},
    ).with_columns(
        pl.Series("title",  _ccle_names),
        pl.Series("tissue", _tissue_vals, dtype=pl.Categorical),
    ).select(["title", "tissue"] + list(_line_mat.columns))

    prism_lines.write_parquet(LINES_PARQUET)

    print(
        f"Saved prism_drugs.parquet ({DRUGS_PARQUET.stat().st_size / 1e6:.1f} MB, "
        f"{len(prism_drugs):,} drugs × {len(_drug_mat.columns)} cell lines) and "
        f"prism_lines.parquet ({LINES_PARQUET.stat().st_size / 1e6:.1f} MB, "
        f"{len(prism_lines):,} cell lines × {len(_line_mat.columns)} drugs) "
        f"in {time.perf_counter() - _t0:.0f} s"
    )"""

CELL_LOAD = """\
prism_drugs = pl.read_parquet(DRUGS_PARQUET)
prism_lines = pl.read_parquet(LINES_PARQUET)
print("Drug map:", prism_drugs.shape, "  Cell line map:", prism_lines.shape)
prism_drugs.shape"""


def build() -> dict:
    """Generate the PRISM drug repurposing notebook."""
    how_to_open_drugs = HOW_TO_OPEN.format(var="prism_drugs")
    how_to_open_lines = HOW_TO_OPEN.format(var="prism_lines")
    return notebook(
        [
            md(INTRO),
            code(CELL_CONFIG),
            code(CELL_IMPORTS),
            code(CELL_PHASE1),
            code(CELL_PHASE2),
            code(CELL_LOAD),
            md(
                "## Drug map (`prism_drugs`)\n\n"
                + how_to_open_drugs
                + "\n## Cell line map (`prism_lines`)\n\n"
                + how_to_open_lines
            ),
            md(f"## Things to try\n\n{THINGS}"),
        ]
    )
