"""Finance notebook: Porto Seguro Safe Driver Prediction (OpenML #42742)."""

from example_notebooks.common import HOW_TO_OPEN, code, md, notebook

PATH = "finance/04-porto-seguro-insurance.ipynb"
ROW = (
    "Porto Seguro safe driver prediction ([OpenML #42742](https://www.openml.org/d/42742))",
    "595,212 × 37",
    "",
)

INTRO = """\
# Porto Seguro Safe Driver Prediction (595,212 × 37)

Each row is an insurance policy. The binary target is whether the policyholder filed a claim. Features are anonymized under four prefixes: `ps_ind_*` (individual characteristics), `ps_reg_*` (region), `ps_car_*` (vehicle), and `ps_calc_*` (calculated features). A value of –1 encodes a missing observation.

**Data source:** Porto Seguro Kaggle competition (2017), retrieved via [OpenML #42742](https://www.openml.org/d/42742).
**Licence:** OpenML lists this dataset as Public, but it comes from a Kaggle competition, whose [rules](https://www.kaggle.com/competitions/porto-seguro-safe-driver-prediction/rules) restrict use of the competition data (to the competition, non-commercial purposes and academic research). Check those rules before using it for anything beyond exploration.
**Download size:** ~14 MB parquet
**First-run time:** 1–2 minutes

**Features used (37):** The 20 `ps_calc_*` features are dropped. Per the [Kaggle discussion forum](https://www.kaggle.com/competitions/porto-seguro-safe-driver-prediction/discussion), the calculated features are uncorrelated with the target and add noise to the map. The remaining 37 features cover individual, region, and vehicle attributes.

**Missing values:** –1 is replaced with `null` and then imputed with the column median.

**Map interpretation:** With anonymized features and a highly imbalanced target (3.6 % claims), the UMAP layout reflects feature-space similarity between policies, not any named real-world attribute. Clusters likely correspond to vehicle types or underwriting segments rather than interpretable risk factors.
"""

CELL_DOWNLOAD = """\
import urllib.request
from pathlib import Path

import numpy as np
import polars as pl

CACHE = Path.home() / ".cache" / "positron-atlas" / "datasets" / "porto-seguro"
CACHE.mkdir(parents=True, exist_ok=True)

PARQUET_OUT = CACHE / "porto_seguro.parquet"
# OpenML parquet URL — verified via https://www.openml.org/api/v1/json/data/42742
PARQUET_URL = "https://openml.org/datasets/0004/42742/dataset_42742.pq"
RAW_PATH = CACHE / "porto_seguro_raw.parquet"

if not RAW_PATH.exists():
    print("Downloading Porto Seguro parquet (~50 MB) ...")
    tmp = RAW_PATH.with_suffix(".pq.part")
    urllib.request.urlretrieve(PARQUET_URL, tmp)
    tmp.rename(RAW_PATH)
    print(f"Saved to {RAW_PATH}")
else:
    print(f"Already downloaded: {RAW_PATH}")
"""

CELL_BUILD = """\
# ps_calc_* features are known noise from the Kaggle competition discussion.
# Dropping them gives a cleaner map and reduces dimensionality by 20 columns.
PS_CALC_COLS = [
    "ps_calc_01", "ps_calc_02", "ps_calc_03", "ps_calc_04",
    "ps_calc_05", "ps_calc_06", "ps_calc_07", "ps_calc_08",
    "ps_calc_09", "ps_calc_10", "ps_calc_11", "ps_calc_12",
    "ps_calc_13", "ps_calc_14",
    "ps_calc_15_bin", "ps_calc_16_bin", "ps_calc_17_bin",
    "ps_calc_18_bin", "ps_calc_19_bin", "ps_calc_20_bin",
]

if PARQUET_OUT.exists():
    print("Processed parquet already cached — loading")
else:
    print("Loading raw parquet ...")
    raw = pl.read_parquet(RAW_PATH)
    print(f"Raw shape: {raw.shape}")
    print(f"Column dtypes sample: { {c: str(raw[c].dtype) for c in raw.columns[:6]} }")

    # Drop calculated features
    drop_cols = [c for c in PS_CALC_COLS if c in raw.columns]
    df = raw.drop(drop_cols)
    print(f"After dropping {len(drop_cols)} ps_calc_* columns: {df.shape}")

    # Identify the target column (may be called 'target' or 'class')
    target_col = next(
        (c for c in df.columns if c.lower() in ("target", "class")),
        df.columns[-1],
    )
    print(f"Target column: {target_col!r}")

    feature_cols = [c for c in df.columns if c != target_col]

    # OpenML may store numeric features as Categorical (string codes).
    # Cast all feature columns to Float32 via String for Categorical types,
    # or directly for numeric types.
    cast_exprs = []
    for c in feature_cols:
        if df[c].dtype in (pl.Categorical, pl.Enum):
            cast_exprs.append(pl.col(c).cast(pl.String).cast(pl.Float32, strict=False).alias(c))
        else:
            cast_exprs.append(pl.col(c).cast(pl.Float32, strict=False).alias(c))
    df = df.with_columns(cast_exprs)

    # Replace -1 with null (-1 is the missing-value sentinel in this dataset)
    df = df.with_columns([
        pl.when(pl.col(c) == -1).then(None).otherwise(pl.col(c)).alias(c)
        for c in feature_cols
    ])

    # Impute null values with the column median (UMAP requires no nulls in features)
    impute_exprs = []
    for c in feature_cols:
        if df[c].null_count() > 0:
            med = df[c].drop_nulls().median()
            if med is not None:
                impute_exprs.append(pl.col(c).fill_null(med))
    if impute_exprs:
        df = df.with_columns(impute_exprs)
    null_total = sum(df[c].null_count() for c in feature_cols)
    print(f"Null counts after imputation: {null_total}")

    # Build target as Enum: "no claim" first (majority class -> default color)
    # target_col may be Categorical (OpenML encoding), so go via String
    targets = df[target_col].cast(pl.String).cast(pl.Int32, strict=False).fill_null(0).to_list()
    porto = df.with_columns(
        pl.Series(
            "claim",
            ["claim" if t == 1 else "no claim" for t in targets],
            dtype=pl.Enum(["no claim", "claim"]),
        ),
        pl.Series(
            "title",
            [f"Policy {i + 1} · {'claim' if t == 1 else 'no claim'}" for i, t in enumerate(targets)],
        ),
    ).drop(target_col).select(["title", "claim"] + feature_cols)

    porto.write_parquet(PARQUET_OUT)
    print(f"Saved {PARQUET_OUT} - {porto.shape}")

porto = pl.read_parquet(PARQUET_OUT)
print(f"Shape: {porto.shape}")
print(f"Claim rate: {(porto['claim'] == 'claim').mean():.1%}")
porto.shape
"""

THINGS = """\
## Things to try

- **Color by `claim`.** This is the default. The map shows clear cluster structure despite fully anonymized features — multiple distinct groups of policies are visible, likely corresponding to vehicle types or underwriting categories. The claim (pink) points are sparse (3.6 %) but visible, and some clusters have noticeably higher claim density.
- **Toggle off "no claim" in the legend** to reveal which clusters have the highest claim concentration. This is the clearest way to identify high-risk segments.
- **Histogram filter on `ps_car_13`.** This continuous vehicle feature was the strongest single predictor in the original Kaggle competition. Slide the range to see how claim rate varies across its values.
- **Histogram filter on `ps_ind_15`.** This integer-coded individual feature correlates strongly with the UMAP cluster structure.
- **Color by `ps_car_01_cat`.** Vehicle category is the strongest categorical predictor. This column is stored as a numeric float (integer levels 0–11), so it shows as a continuous gradient; different lobes of the map correspond to different vehicle category values.
- **Turn on cluster labels** to label the underwriting segments; segments in the outer blobs have different claim profiles than the central mass.
- **Map meaning:** The clusters represent genuine statistical structure — even though the features are anonymized, the groups correspond to real policy types (vehicle categories, age tiers, etc.) that were meaningful in the original underwriting data.
"""


def build() -> dict:
    return notebook(
        [
            md(INTRO),
            code(CELL_DOWNLOAD),
            code(CELL_BUILD),
            md(HOW_TO_OPEN.format(var="porto")),
            md(THINGS),
        ]
    )
