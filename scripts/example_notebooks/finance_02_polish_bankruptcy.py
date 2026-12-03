"""Finance notebook: Polish Companies Bankruptcy (UCI #365)."""

from example_notebooks.common import HOW_TO_OPEN, code, md, notebook

PATH = "finance/02-polish-bankruptcy.ipynb"
ROW = (
    "Polish company bankruptcy ([UCI #365](https://archive.ics.uci.edu/dataset/365/polish+companies+bankruptcy+data))",
    "43,405 × 64",
    "",
)

INTRO = """\
# Polish Companies Bankruptcy (43,405 × 64)

Each row is a Polish company's annual financial statement. The five source ARFF files cover different years of a five-year forecast period: the Nth-year file contains financial ratios measured in year N and a binary label indicating whether the company went bankrupt by the end of the period (6 − N years later). Stacking all five files gives 43,405 rows with a `horizon` column showing how far ahead the bankruptcy label looks.

| File | Data from | Label horizon |
|---|---|---|
| 1year | year 1 of period | bankrupt within 5 years |
| 2year | year 2 | bankrupt within 4 years |
| 3year | year 3 | bankrupt within 3 years |
| 4year | year 4 | bankrupt within 2 years |
| 5year | year 5 | bankrupt within 1 year |

The 64 features are financial ratios (profitability, leverage, liquidity, turnover, cash-flow) named X1–X64 on the [UCI dataset page](https://archive.ics.uci.edu/dataset/365/polish+companies+bankruptcy+data).

**Data source:** [UCI Machine Learning Repository #365](https://archive.ics.uci.edu/dataset/365/polish+companies+bankruptcy+data)
**Licence:** CC BY 4.0
**Download size:** ~8.5 MB (zip)
**First-run time:** under 1 minute

**Missing values:** `?` entries in the ARFF files are parsed as `null`. The code imputes each feature column with its per-file median before stacking, so the final DataFrame has no nulls in the feature columns.

**Outlier handling:** Financial ratios can reach extreme values (division by near-zero). Features are winsorized at 1st / 99th percentile after imputation.
"""

CELL_DOWNLOAD = """\
import io
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
import polars as pl

CACHE = Path.home() / ".cache" / "positron-atlas" / "datasets" / "polish-bankruptcy"
CACHE.mkdir(parents=True, exist_ok=True)

PARQUET = CACHE / "polish_bankruptcy.parquet"
ZIP_URL = "https://archive.ics.uci.edu/static/public/365/polish+companies+bankruptcy+data.zip"
ZIP_PATH = CACHE / "polish_companies_bankruptcy.zip"

if not ZIP_PATH.exists():
    print("Downloading Polish bankruptcy dataset (~1 MB) ...")
    tmp = ZIP_PATH.with_suffix(".zip.part")
    urllib.request.urlretrieve(ZIP_URL, tmp)
    tmp.rename(ZIP_PATH)
    print(f"Saved to {ZIP_PATH}")
else:
    print(f"Already downloaded: {ZIP_PATH}")
"""

CELL_CONSTANTS = """\
# Readable names for the 64 financial-ratio attributes (X1 ... X64 on the UCI page)
FEATURE_NAMES = [
    "net_profit_to_total_assets",                   # X1
    "total_liabilities_to_total_assets",            # X2
    "working_capital_to_total_assets",              # X3
    "current_assets_to_short_term_liabilities",     # X4
    "cash_no_credit_interval",                      # X5
    "retained_earnings_to_total_assets",            # X6
    "ebit_to_total_assets",                         # X7
    "book_value_equity_to_liabilities",             # X8
    "sales_to_total_assets",                        # X9
    "equity_to_total_assets",                       # X10
    "gross_profit_plus_ext_to_assets",              # X11
    "gross_profit_to_short_term_liabilities",       # X12
    "gross_profit_plus_dep_to_sales",               # X13
    "gross_profit_plus_interest_to_assets",         # X14
    "liabilities_days_to_gross_profit_dep",         # X15
    "gross_profit_plus_dep_to_liabilities",         # X16
    "total_assets_to_liabilities",                  # X17
    "gross_profit_to_assets",                       # X18
    "gross_profit_to_sales",                        # X19
    "inventory_days",                               # X20
    "sales_growth",                                 # X21
    "operating_profit_to_assets",                   # X22
    "net_profit_to_sales",                          # X23
    "gross_profit_3yr_to_assets",                   # X24
    "retained_earnings_excl_capital_to_assets",     # X25
    "net_profit_plus_dep_to_liabilities",           # X26
    "operating_profit_to_financial_expenses",       # X27
    "working_capital_to_fixed_assets",              # X28
    "log_total_assets",                             # X29
    "liabilities_minus_cash_to_sales",              # X30
    "gross_profit_plus_interest_to_sales",          # X31
    "current_liabilities_days_to_cogs",             # X32
    "operating_expenses_to_short_term_liabilities", # X33
    "operating_expenses_to_liabilities",            # X34
    "profit_on_sales_to_assets",                    # X35
    "total_sales_to_assets",                        # X36
    "current_assets_excl_inv_to_long_term_liabilities",  # X37
    "constant_capital_to_assets",                   # X38
    "profit_on_sales_to_sales",                     # X39
    "quick_ratio",                                  # X40
    "liabilities_days_to_operating_profit",         # X41
    "operating_profit_to_sales",                    # X42
    "operating_cycle_days",                         # X43
    "receivables_days",                             # X44
    "net_profit_to_inventory",                      # X45
    "current_ratio_excl_inventory",                 # X46
    "inventory_days_cogs",                          # X47
    "ebitda_to_assets",                             # X48
    "ebitda_to_sales",                              # X49
    "current_assets_to_liabilities",                # X50
    "short_term_liabilities_to_assets",             # X51
    "short_term_liabilities_days_cogs",             # X52
    "equity_to_fixed_assets",                       # X53
    "constant_capital_to_fixed_assets",             # X54
    "working_capital_abs",                          # X55
    "gross_margin",                                 # X56
    "working_capital_days",                         # X57
    "total_costs_to_sales",                         # X58
    "long_term_liabilities_to_equity",              # X59
    "sales_to_inventory",                           # X60
    "sales_to_receivables",                         # X61
    "short_term_liabilities_days_sales",            # X62
    "sales_to_short_term_liabilities",              # X63
    "sales_to_fixed_assets",                        # X64
]

HORIZON_MAP = {
    "1year": "bankrupt within 5 years",
    "2year": "bankrupt within 4 years",
    "3year": "bankrupt within 3 years",
    "4year": "bankrupt within 2 years",
    "5year": "bankrupt within 1 year",
}
HORIZON_LEVELS = [
    "bankrupt within 1 year",
    "bankrupt within 2 years",
    "bankrupt within 3 years",
    "bankrupt within 4 years",
    "bankrupt within 5 years",
]
"""

# Note: parse_arff uses a single-quoted docstring to avoid prematurely closing this string literal
CELL_ARFF_PARSER = """\
def parse_arff(text: str):
    'Parse an ARFF file; return (attr_names, data_rows) where each row is a list of strings.'
    attributes = []
    data_rows = []
    in_data = False
    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("%"):
            continue
        upper = line.upper()
        if upper.startswith("@ATTRIBUTE"):
            parts = line.split(None, 2)
            attributes.append(parts[1] if len(parts) > 1 else f"col_{len(attributes)}")
        elif upper.startswith("@DATA"):
            in_data = True
        elif in_data:
            data_rows.append(line.split(","))
    return attributes, data_rows
"""

CELL_BUILD = """\
if PARQUET.exists():
    print("Parquet already cached — loading")
else:
    frames = []
    with zipfile.ZipFile(ZIP_PATH) as zf:
        arff_names = sorted(n for n in zf.namelist() if n.lower().endswith(".arff"))
        print(f"Found ARFF files: {arff_names}")
        for arff_name in arff_names:
            # Derive horizon key from filename: "1year.arff" -> "1year"
            stem = arff_name.split("/")[-1].replace(".arff", "").lower()
            horizon_label = HORIZON_MAP.get(stem, stem)

            with zf.open(arff_name) as f:
                text = f.read().decode("utf-8", errors="replace")

            attr_names, rows = parse_arff(text)
            print(f"  {stem}: {len(attr_names)} attributes, {len(rows)} rows")

            # Identify feature columns (everything except 'class') and the class column
            attr_lower = [a.lower() for a in attr_names]
            class_idx = next((i for i, a in enumerate(attr_lower) if a == "class"), len(attr_names) - 1)
            feat_indices = [i for i in range(len(attr_names)) if i != class_idx and attr_lower[i] not in ("year",)]

            # We expect exactly 64 feature columns; rename by position
            if len(feat_indices) != len(FEATURE_NAMES):
                print(f"  Warning: expected {len(FEATURE_NAMES)} features, got {len(feat_indices)}")
            feat_names = FEATURE_NAMES[: len(feat_indices)]

            # Parse values: '?' -> NaN; convert to float32 columns
            feat_arrays: list[np.ndarray] = []
            for fi in feat_indices:
                vals = []
                for row in rows:
                    v = row[fi].strip() if fi < len(row) else "?"
                    vals.append(float("nan") if v in ("?", "") else float(v))
                feat_arrays.append(np.array(vals, dtype=np.float32))

            class_vals = []
            for row in rows:
                v = row[class_idx].strip() if class_idx < len(row) else "0"
                class_vals.append(int(float(v)) if v not in ("?", "") else 0)

            # Impute each feature column with its median before winsorizing
            for i, arr in enumerate(feat_arrays):
                median = np.nanmedian(arr)
                arr[np.isnan(arr)] = median
                lo, hi = np.nanpercentile(arr, 1), np.nanpercentile(arr, 99)
                feat_arrays[i] = arr.clip(lo, hi)

            n = len(rows)
            STATUS = {0: "healthy", 1: "bankrupt"}
            df_data = {name: feat_arrays[i] for i, name in enumerate(feat_names)}
            df_data["status"] = pl.Series([STATUS[c] for c in class_vals], dtype=pl.Categorical)
            df_data["horizon"] = pl.Series([horizon_label] * n, dtype=pl.Categorical)
            df_data["title"] = pl.Series([
                f"Company {i + 1} · {STATUS[c]}" for i, c in enumerate(class_vals)
            ])
            frames.append(pl.DataFrame(df_data))

    # Stack all five frames; cast categoricals to Enum with fixed levels
    combined = pl.concat(frames, how="diagonal_relaxed")
    combined = combined.with_columns(
        pl.col("status").cast(pl.Enum(["bankrupt", "healthy"])),
        pl.col("horizon").cast(pl.Enum(HORIZON_LEVELS)),
    )
    # Move title, status, horizon to front
    feat_cols = FEATURE_NAMES
    combined = combined.select(["title", "status", "horizon"] + feat_cols)
    combined.write_parquet(PARQUET)
    print(f"Saved {PARQUET} - {combined.shape}")

polish = pl.read_parquet(PARQUET)
polish.shape
"""

THINGS = """\
## Things to try

- **Color by `status`.** This is the default. Bankrupt (blue) and healthy (pink) companies form a largely mixed cloud — there is no sharp boundary. The 64 financial ratios do not cleanly separate the two groups at the aggregate level.
- **Color by `horizon`.** Switch to see the five forecast windows. The five horizons ("bankrupt within 1 year" through "5 years") are mixed throughout the map with no strong spatial separation, suggesting companies' financial profiles look similar regardless of how far ahead you are predicting.
- **Histogram filter on `ebit_to_total_assets`.** This is the Altman Z-score's profitability term. Negative values strongly predict bankruptcy. Slide the right slider left to isolate distressed firms.
- **Histogram filter on `total_liabilities_to_total_assets`.** Values above 1.0 (more liabilities than assets) are a strong distress signal.
- **Toggle "bankrupt within 1 year" in the legend** after coloring by horizon. This subset has the highest bankruptcy rate and the most financial-distress signal.
- **Turn on cluster labels** to find groups of similarly structured firms; the structural groups cut across the bankrupt/healthy boundary.
- **Add umap_x / umap_y** and compare mean positions across horizons:

  ```python
  polish.group_by("horizon", "status").agg(pl.col("umap_x", "umap_y").mean()).sort("horizon")
  ```
"""


def build() -> dict:
    return notebook(
        [
            md(INTRO),
            code(CELL_DOWNLOAD),
            code(CELL_CONSTANTS),
            code(CELL_ARFF_PARSER),
            code(CELL_BUILD),
            md(HOW_TO_OPEN.format(var="polish")),
            md(THINGS),
        ]
    )
