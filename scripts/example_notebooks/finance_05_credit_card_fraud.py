"""Finance notebook: Credit Card Fraud Detection (OpenML #1597)."""

from example_notebooks.common import HOW_TO_OPEN, code, md, notebook

PATH = "finance/05-credit-card-fraud.ipynb"
ROW = (
    "Credit card fraud detection ([OpenML #1597](https://www.openml.org/d/1597))",
    "284,807 × 30",
    "",
)

INTRO = """\
# Credit Card Fraud Detection (284,807 × 30)

Each row is a credit card transaction by European cardholders over two days in September 2013. Features V1–V28 are PCA components (the original features are withheld for confidentiality), plus `Amount` (in euros) and `Time` (seconds elapsed since the first transaction). Only 492 of 284,807 transactions are fraudulent (0.17 %).

**Data source:** ULB Machine Learning Group and Worldline, via [OpenML #1597](https://www.openml.org/d/1597)
**Licence:** [Database Contents License (DbCL) v1.0](https://opendatacommons.org/licenses/dbcl/1-0/) — verified against the original dataset's Kaggle page. OpenML lists the dataset as Public.
**Download size:** ~70 MB parquet
**First-run time:** under 1 minute

**Feature engineering:**
- `Amount` is log₁₊-transformed (`log_amount = log1p(Amount)`) to reduce the heavy right tail (most transactions are small; a few are very large).
- `Time` (absolute seconds) is converted to `hour_of_day` (0–23) to capture intra-day patterns without the unbounded scale.
- V1–V28 are kept as-is (already PCA-standardized).

**Rare-class note:** With only 492 fraud cases out of 284,807, fraud points appear as sparse individual dots in the map. The `fraud` Enum has "legit" first (the majority class), so Atlas assigns "legit" the default color and "fraud" a distinct accent color. To find fraud points, use the legend to toggle off "legit" or use a histogram filter on a V-component that separates the classes well (V14 and V17 are historically strong predictors).
"""

CELL_DOWNLOAD = """\
import urllib.request
from pathlib import Path

import numpy as np
import polars as pl

CACHE = Path.home() / ".cache" / "positron-atlas" / "datasets" / "credit-card-fraud"
CACHE.mkdir(parents=True, exist_ok=True)

PARQUET_OUT = CACHE / "credit_card_fraud.parquet"
# OpenML parquet URL — verified via https://www.openml.org/api/v1/json/data/1597
PARQUET_URL = "https://openml.org/datasets/0000/1597/dataset_1597.pq"
RAW_PATH = CACHE / "credit_card_fraud_raw.parquet"

if not RAW_PATH.exists():
    print("Downloading Credit Card Fraud parquet (~20 MB) ...")
    tmp = RAW_PATH.with_suffix(".pq.part")
    urllib.request.urlretrieve(PARQUET_URL, tmp)
    tmp.rename(RAW_PATH)
    print(f"Saved to {RAW_PATH}")
else:
    print(f"Already downloaded: {RAW_PATH}")
"""

CELL_BUILD = """\
if PARQUET_OUT.exists():
    print("Processed parquet already cached — loading")
else:
    raw = pl.read_parquet(RAW_PATH)
    print(f"Raw shape: {raw.shape}")
    print(f"Columns: {raw.columns}")

    # Identify the class/target column (OpenML typically calls it 'Class' or 'class')
    class_col = next(c for c in raw.columns if c.lower() == "class")
    print(f"Class column: {class_col!r}")

    # Identify Time, Amount, and V1..V28
    time_col = next(c for c in raw.columns if c.lower() == "time")
    amount_col = next(c for c in raw.columns if c.lower() == "amount")
    v_cols = [c for c in raw.columns if c.startswith("V") or c.startswith("v")]

    print(f"Time: {time_col!r}, Amount: {amount_col!r}, V-cols: {len(v_cols)}")

    # Class column may be Categorical in the OpenML parquet; go via String to be safe
    classes = raw[class_col].cast(pl.String).cast(pl.Int32, strict=False).fill_null(0).to_list()
    n_fraud = sum(classes)
    print(f"Fraud transactions: {n_fraud} / {len(classes)} ({n_fraud / len(classes):.3%})")

    fraud = pl.Series("fraud", ["fraud" if c == 1 else "legit" for c in classes],
                      dtype=pl.Enum(["legit", "fraud"]))  # legit first -> default color

    # Feature engineering
    amounts = raw[amount_col].cast(pl.String).cast(pl.Float64, strict=False).fill_null(0.0)
    log_amount = pl.Series("log_amount", np.log1p(amounts.to_numpy()).astype(np.float32))

    times = raw[time_col].cast(pl.String).cast(pl.Float64, strict=False).fill_null(0.0)
    hour_of_day = pl.Series("hour_of_day",
                             ((times.to_numpy() % 86400) // 3600).astype(np.float32))

    titles = pl.Series("title", [
        f"Tx {i + 1} · {'fraud' if c == 1 else 'legit'}" for i, c in enumerate(classes)
    ])

    # Build final DataFrame: title, fraud (Enum), V1..V28, log_amount, hour_of_day
    # V-cols may be Categorical in the OpenML parquet; cast via String if needed
    def _to_f32(col_name, dtype):
        if dtype in (pl.Categorical, pl.Enum):
            return pl.col(col_name).cast(pl.String).cast(pl.Float32, strict=False)
        return pl.col(col_name).cast(pl.Float32)

    fraud_df = (
        raw
        .select(v_cols)
        .with_columns([_to_f32(c, raw[c].dtype) for c in v_cols])
        .with_columns(
            fraud,
            log_amount,
            hour_of_day,
            titles,
        )
        .select(["title", "fraud"] + v_cols + ["log_amount", "hour_of_day"])
    )

    fraud_df.write_parquet(PARQUET_OUT)
    print(f"Saved {PARQUET_OUT} — {fraud_df.shape}")

creditcard = pl.read_parquet(PARQUET_OUT)
print(f"Shape: {creditcard.shape}")
print(f"Fraud rate: {(creditcard['fraud'] == 'fraud').mean():.3%}")
creditcard.shape
"""

THINGS = """\
## Things to try

- **Color by `fraud`.** This is the default. Fraud points (teal) are individually visible as sparse dots in the sea of legit (pink) transactions. At 20,000 sampled rows (~34 fraud transactions at 0.17 %), they appear as individual teal points scattered across and near the periphery of the main cluster. They are NOT drowned — the teal color is distinct — but they are few and may require zooming to find.
- **Toggle off "legit" in the legend** to reveal only the fraud points against the dark background. This makes their spatial distribution immediately apparent.
- **Histogram filter on `V14`.** V14 is historically the strongest fraud predictor in this dataset (the most negative values are predominantly fraud). Slide the left edge right to focus on the extreme-negative-V14 region where fraud concentrates.
- **Histogram filter on `V17`.** Similarly strong predictor. Combining a V14 and V17 filter together isolates most fraud transactions in a small region of the map.
- **Histogram filter on `log_amount`.** Fraud transactions tend to cluster at certain amount ranges. Very high-value transactions are rare in both classes.
- **Color by `hour_of_day`.** Transactions show structure by hour in the PCA embedding space — a pattern independent of fraud status. This suggests time-of-day is captured in the V-features.
- **Turn on Apply PCA first** (10 components) for a faster UMAP on the full 284,807 rows. The V1–V28 features are already PCA components, but a second PCA reduces the 30-dimensional space further.
"""


def build() -> dict:
    return notebook(
        [
            md(INTRO),
            code(CELL_DOWNLOAD),
            code(CELL_BUILD),
            md(HOW_TO_OPEN.format(var="creditcard")),
            md(THINGS),
        ]
    )
