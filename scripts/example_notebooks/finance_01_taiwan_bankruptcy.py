"""Finance notebook: Taiwanese Bankruptcy Prediction (UCI #572)."""

from example_notebooks.common import HOW_TO_OPEN, code, md, notebook

PATH = "finance/01-taiwan-bankruptcy.ipynb"
ROW = (
    "Taiwanese company bankruptcy ([UCI #572](https://archive.ics.uci.edu/dataset/572/taiwanese+bankruptcy+prediction))",
    "6,819 × 95",
    "",
)

INTRO = """\
# Taiwanese Bankruptcy Prediction (6,819 × 95)

Each row is one Taiwanese company listed on the Taiwan Economic Journal database (1999–2009). The 95 columns are financial ratios covering liquidity, leverage, profitability, turnover, and cash-flow health. The target is whether the company eventually declared bankruptcy.

**Data source:** [UCI Machine Learning Repository #572](https://archive.ics.uci.edu/dataset/572/taiwanese+bankruptcy+prediction)
**Licence:** CC BY 4.0
**Download size:** ~5 MB (zip), ~3 MB CSV
**First-run time:** under 1 minute

**Outlier handling:** Several ratios contain values as large as 9.9 × 10⁹ mixed with the typical 0–1 or small-integer range. These are data artefacts (division by near-zero denominators). The code winsorizes each numeric feature at its 1st and 99th percentile before building the DataFrame, clipping the most extreme values while preserving the shape of the distribution for the other 99 % of rows.
"""

CELL_DOWNLOAD = """\
import io
import re
import zipfile
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

CACHE = Path.home() / ".cache" / "positron-atlas" / "datasets" / "taiwan-bankruptcy"
CACHE.mkdir(parents=True, exist_ok=True)

PARQUET = CACHE / "taiwan_bankruptcy.parquet"
ZIP_URL = "https://archive.ics.uci.edu/static/public/572/taiwanese+bankruptcy+prediction.zip"
ZIP_PATH = CACHE / "taiwanese_bankruptcy_prediction.zip"

if not ZIP_PATH.exists():
    print("Downloading Taiwan bankruptcy dataset (~5 MB) ...")
    tmp = ZIP_PATH.with_suffix(".zip.part")
    urllib.request.urlretrieve(ZIP_URL, tmp)
    tmp.rename(ZIP_PATH)
    print(f"Saved to {ZIP_PATH}")
else:
    print(f"Already downloaded: {ZIP_PATH}")
"""

CELL_BUILD = """\
def _to_snake(s: str) -> str:
    s = s.strip()
    s = re.sub(r"[^a-zA-Z0-9]+", "_", s)
    return re.sub(r"_+", "_", s).strip("_").lower()


if PARQUET.exists():
    print("Parquet already cached — loading")
else:
    # Find and read the CSV inside the zip
    with zipfile.ZipFile(ZIP_PATH) as zf:
        csv_name = next(n for n in zf.namelist() if n.lower().endswith(".csv"))
        with zf.open(csv_name) as f:
            raw = f.read()

    df = pd.read_csv(io.BytesIO(raw))

    # Strip leading/trailing whitespace and odd characters from column names
    df.columns = [_to_snake(c) for c in df.columns]
    print(f"Shape: {df.shape}, columns: {df.columns.tolist()[:4]} ... ({len(df.columns)} total)")

    # First column is the target ("Bankrupt?" → "bankrupt")
    target_col = df.columns[0]
    feature_cols = [c for c in df.columns if c != target_col]

    # Coerce features to float32
    for col in feature_cols:
        df[col] = pd.to_numeric(df[col], errors="coerce").astype("float32")

    # Winsorize at 1st / 99th percentile to remove data artefacts (e.g. 9.9e9)
    print("Winsorizing 95 features at 1 % / 99 % ...")
    for col in feature_cols:
        vals = df[col].values
        lo, hi = np.nanpercentile(vals, 1), np.nanpercentile(vals, 99)
        df[col] = vals.clip(lo, hi)

    STATUS = {0: "healthy", 1: "bankrupt"}
    statuses = [STATUS[int(v)] for v in df[target_col]]
    titles = [f"Company {i + 1} · {STATUS[int(v)]}" for i, v in enumerate(df[target_col])]

    taiwan = (
        pl.from_pandas(df)
        .drop(target_col)
        .with_columns(
            # bankrupt first → distinct color; healthy is the majority
            pl.Series("status", statuses, dtype=pl.Enum(["bankrupt", "healthy"])),
            pl.Series("title", titles),
        )
        .select(["title", "status"] + feature_cols)
    )
    taiwan.write_parquet(PARQUET)
    print(f"Saved {PARQUET} ({taiwan.shape})")

taiwan = pl.read_parquet(PARQUET)
taiwan.shape
"""

THINGS = """\
## Things to try

- **Color by `status`.** This is the default because it is the first low-cardinality categorical column. Bankrupt companies (pink) concentrate in the upper-left region of the main cluster — companies with high debt and low profitability group together there. The boundary is not sharp, but the tendency is clear.
- **Histogram filter on leverage.** Try `debt_ratio` or `liability_to_equity`. Bankrupt companies concentrate at higher values. Slide the right edge leftward to isolate low-leverage firms; watch the bankrupt fraction shrink.
- **Histogram filter on profitability.** Try `net_income_to_total_assets`. Low and negative values correspond to the upper-left region where bankrupt companies cluster.
- **Turn on cluster labels** to find structural groups within the main cloud; notice that the groups with the highest cluster-label numbers sit closest to the bankrupt concentration.
- **Hover a point** to see the full row in the hover card, including the company's status and all 95 ratios.
- **Apply PCA first** (20 components) for a faster UMAP on all 6,819 rows in the browser. With only 6,819 rows, the full 95-feature UMAP is already fast (under 5 s).
- **Add umap_x / umap_y** in the Export section, then run:

  ```python
  taiwan.group_by("status").agg(pl.col("umap_x", "umap_y").mean())
  ```
"""


def build() -> dict:
    return notebook(
        [
            md(INTRO),
            code(CELL_DOWNLOAD),
            code(CELL_BUILD),
            md(HOW_TO_OPEN.format(var="taiwan")),
            md(THINGS),
        ]
    )
