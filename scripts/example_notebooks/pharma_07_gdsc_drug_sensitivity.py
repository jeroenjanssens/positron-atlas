"""GDSC drug sensitivity — one row per cancer cell line, columns = z-scored LN_IC50 per drug."""

from example_notebooks.common import HOW_TO_OPEN, code, md, notebook

PATH = "pharma/07-gdsc-drug-sensitivity.ipynb"

ROW = (
    "Cancer cell line drug sensitivity ([GDSC1](https://www.cancerrxgene.org/downloads/bulk_download))",
    "891 × 324",
    "",
)

INTRO = """\
# GDSC Drug Sensitivity (891 cell lines × 324 drugs)

The [Genomics of Drug Sensitivity in Cancer (GDSC)](https://www.cancerrxgene.org/) project,
maintained by the Wellcome Sanger Institute, measures how sensitive cancer cell lines are to
hundreds of anti-cancer drugs.  Each row in this map is one cell line; each feature column is
the z-scored LN(IC50) for one drug — lower values mean the cell line is more sensitive.

**What a row is:** a cancer cell line from the GDSC1 panel, characterised across 324 drugs.

**Data source:** `GDSC1_fitted_dose_response_24Jul22.csv` from the
[GDSC bulk download page](https://www.cancerrxgene.org/downloads/bulk_download)
(Sanger FTP, ~52 MB).  The TCGA cancer-type annotation (`TCGA_DESC`) is embedded in that file,
so no separate cell-line metadata download is needed.

**Preprocessing:**
1. Pivot the long-format table to cell line × drug (LN_IC50 values).
2. Drop drugs tested in fewer than 80 % of cell lines (too many missing values).
3. Drop cell lines with more than 30 % missing values after the drug filter.
4. Impute remaining gaps with the **per-drug median** LN_IC50 — a conservative choice that
   avoids artificially extreme values and is equivalent to saying "this cell line responds
   about as expected for this drug".
5. Standardise each drug column to zero mean and unit variance (z-score) so that potent drugs
   with high absolute IC50 values do not dominate the UMAP geometry.

**Terms of use:** GDSC data are freely available for academic and non-commercial research.
Commercial use may require a separate agreement with the Wellcome Sanger Institute; see the
[GDSC terms of use](https://www.cancerrxgene.org/downloads/bulk_download).

**Download:** ~52 MB on first run; cached as `gdsc.parquet` afterwards.  First-run time:
roughly 1–2 minutes (download + pivot + standardise).
"""

THINGS = """\
- **Color by `cancer_type`.**  This is the default.  The map shows broad cancer-lineage
  clustering: haematological cancers (ALL, LAML, DLBC) occupy one region while solid-tumor
  lines scatter across the rest.  Lung small-cell (SCLC) lines cluster tightly,
  reflecting their shared drug-sensitivity profile.
- **Hover a point** to see the cell line name and cancer type.
- **Enable *Apply PCA first*** (20–50 components) in the **Data** section and click
  **Apply**.  This often sharpens cancer-type clusters by removing noise from the
  324 drug columns.
- **Search** for *MCF7*, *K-562*, or *A549* to find landmark cell lines and inspect
  their sensitivity neighbours.
- **Histogram filter on a drug column** (e.g. *Gefitinib*, *Olaparib*, or *Nutlin-3a*)
  to isolate the most sensitive cell lines and see which cancer types they belong to.
- **Turn on cluster labels** to discover drug-sensitivity clusters that cross cancer-type
  boundaries.
- **Color by `Nutlin-3a (-)`** (a p53-activating MDM2 inhibitor) to see how p53 wild-type
  cell lines scatter relative to p53-mutant lines.
- **Add umap_x / umap_y** in the Export tab, then run:

  ```python
  gdsc.group_by("cancer_type").agg(pl.col("umap_x", "umap_y").mean()).sort("cancer_type")
  ```
"""

CELL_CONFIG = """\
# ── Configuration ──────────────────────────────────────────────────────────────
# SAMPLE = True: load a 200-cell-line subset for a quick preview (seconds).
# SAMPLE = False: use all ~970 cell lines (the default; takes ~1–2 min first run).
SAMPLE = False

GDSC1_URL = (
    "https://ftp.sanger.ac.uk/pub/project/cancerrxgene/releases/current_release/"
    "GDSC1_fitted_dose_response_24Jul22.csv"
)
MISSING_DRUG_THRESH  = 0.20   # drop drugs with > 20 % missing cell lines
MISSING_LINE_THRESH  = 0.30   # drop cell lines with > 30 % missing drugs (after drug filter)
SAMPLE_N = 200"""

CELL_IMPORTS = """\
import time
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

CACHE = Path.home() / ".cache" / "positron-atlas" / "datasets" / "gdsc"
RAW_PATH   = CACHE / "GDSC1_fitted_dose_response_24Jul22.csv"
GDSC_PATH  = CACHE / "gdsc.parquet"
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
# ── Phase 1: download the GDSC1 dose-response CSV ─────────────────────────────
if GDSC_PATH.exists():
    print("gdsc.parquet already cached — skipping download")
else:
    _t0 = time.perf_counter()
    _download(GDSC1_URL, RAW_PATH)
    print(f"Downloaded in {time.perf_counter() - _t0:.0f} s  ({RAW_PATH.stat().st_size / 1e6:.0f} MB)")"""

CELL_PHASE2 = """\
# ── Phase 2: pivot, filter, impute, standardise ────────────────────────────────
if GDSC_PATH.exists():
    print("gdsc.parquet already cached — skipping Phase 2")
else:
    _t0 = time.perf_counter()
    print("Phase 2: loading and pivoting dose-response data...")

    # Load only the columns we need.
    _raw = pd.read_csv(
        RAW_PATH,
        usecols=["CELL_LINE_NAME", "TCGA_DESC", "DRUG_NAME", "PATHWAY_NAME", "LN_IC50"],
        dtype={"LN_IC50": "float32"},
    )
    if SAMPLE:
        _lines = _raw["CELL_LINE_NAME"].unique()[:SAMPLE_N]
        _raw = _raw[_raw["CELL_LINE_NAME"].isin(_lines)]
        print(f"  SAMPLE mode: {len(_lines)} cell lines")

    print(f"  Loaded {len(_raw):,} rows in {time.perf_counter() - _t0:.0f} s")

    # Keep one median LN_IC50 per cell-line × drug (guards against rare duplicates).
    _raw = _raw.groupby(["CELL_LINE_NAME", "TCGA_DESC", "DRUG_NAME"], as_index=False)["LN_IC50"].median()

    # Pivot to cell line × drug matrix.
    _pivot = _raw.pivot_table(
        index=["CELL_LINE_NAME", "TCGA_DESC"],
        columns="DRUG_NAME",
        values="LN_IC50",
    )
    print(f"  Pivoted: {_pivot.shape[0]} cell lines × {_pivot.shape[1]} drugs")

    # Drop drugs with too many missing cell lines.
    _miss_drug = _pivot.isna().mean(axis=0)
    _pivot = _pivot.loc[:, _miss_drug <= MISSING_DRUG_THRESH]
    print(f"  After drug filter (>{MISSING_DRUG_THRESH:.0%} missing): {_pivot.shape[1]} drugs remain")

    # Drop cell lines with too many missing drugs.
    _miss_line = _pivot.isna().mean(axis=1)
    _pivot = _pivot.loc[_miss_line <= MISSING_LINE_THRESH]
    print(f"  After cell-line filter (>{MISSING_LINE_THRESH:.0%} missing): {_pivot.shape[0]} cell lines remain")

    # Impute remaining NaN with per-drug median.
    _drug_medians = _pivot.median(axis=0)
    _pivot = _pivot.fillna(_drug_medians)

    # Z-score per drug (standardise columns).
    _means = _pivot.mean(axis=0)
    _stds  = _pivot.std(axis=0).replace(0, 1)   # avoid /0 for constant columns
    _mat   = ((_pivot - _means) / _stds).astype("float32")

    # Retrieve the most common TCGA_DESC per cell line.
    _meta = (
        _raw[["CELL_LINE_NAME", "TCGA_DESC"]]
        .drop_duplicates("CELL_LINE_NAME")
        .set_index("CELL_LINE_NAME")
    )
    _meta = _meta.reindex(_pivot.index.get_level_values("CELL_LINE_NAME"))

    # Build final polars DataFrame.
    _cancer_types = sorted(_meta["TCGA_DESC"].dropna().unique())
    _n = len(_pivot)
    _cell_names = _pivot.index.get_level_values("CELL_LINE_NAME").tolist()
    _tcga_vals  = _meta["TCGA_DESC"].fillna("UNCLASSIFIED").tolist()

    gdsc = pl.DataFrame(
        {col: _mat[col].values for col in _mat.columns},
        schema={col: pl.Float32 for col in _mat.columns},
    ).with_columns(
        pl.Series("title",       _cell_names),
        pl.Series("cancer_type", _tcga_vals,  dtype=pl.Categorical),
    ).select(["title", "cancer_type"] + list(_mat.columns))

    gdsc.write_parquet(GDSC_PATH)
    print(
        f"Saved gdsc.parquet ({GDSC_PATH.stat().st_size / 1e6:.1f} MB, "
        f"{len(gdsc):,} cell lines × {len(_mat.columns)} drugs) "
        f"in {time.perf_counter() - _t0:.0f} s"
    )"""

CELL_LOAD = """\
gdsc = pl.read_parquet(GDSC_PATH)
gdsc.shape"""


def build() -> dict:
    """Generate the GDSC drug sensitivity notebook."""
    return notebook(
        [
            md(INTRO),
            code(CELL_CONFIG),
            code(CELL_IMPORTS),
            code(CELL_PHASE1),
            code(CELL_PHASE2),
            code(CELL_LOAD),
            md(HOW_TO_OPEN.format(var="gdsc")),
            md(f"## Things to try\n\n{THINGS}"),
        ]
    )
