"""NHANES 2017–2018 participant-level lab panels (CDC).

One row per adult participant (age ≥ 18): demographics joined with biochemistry,
CBC, HbA1c, lipid panel, body measures, and blood pressure.  Derived
glycemic_status (normal / prediabetes / diabetes) is the primary categorical.
"""

from example_notebooks.common import HOW_TO_OPEN, code, md, notebook

PATH = "pharma/06-nhanes-lab-panels.ipynb"
ROW = (
    "NHANES 2017–2018 adult lab panels ([CDC NHANES](https://www.cdc.gov/nchs/nhanes/))",
    "5,533 × 24",
    "",
)

INTRO = """\
# NHANES 2017–2018 adult lab panels (5,533 × 24)

Each row is one adult participant (age ≥ 18) from the
**National Health and Nutrition Examination Survey 2017–2018** (cycle J), restricted to
participants with a valid HbA1c measurement.  Missing values in numeric columns are imputed
with the per-column median before saving to parquet (ldl_mg_dl and triglycerides_mg_dl are
only collected from fasting participants and are absent for ~55 % of the cohort; imputation
keeps all 5,533 rows visible in the Atlas map).  Lab panels mirror the kind of screening data
collected at clinical trial enrollment: a comprehensive metabolic panel, complete blood count,
HbA1c, fasting lipids, body measurements, and blood pressure.

**Datasets joined** (all from the CDC public NHANES FTP):

| File | Description | Key columns |
|---|---|---|
| DEMO_J | Demographics | age, sex, race/ethnicity |
| BIOPRO_J | Biochemistry panel | ALT, AST, ALP, creatinine, BUN, sodium, potassium, calcium, glucose, albumin |
| CBC_J | Complete blood count | Hgb, Hct, WBC, RBC, platelets, MCV |
| GHB_J | Glycohemoglobin | HbA1c |
| TCHOL_J | Total cholesterol | total cholesterol |
| HDL_J | HDL cholesterol | HDL |
| TRIGLY_J | Triglycerides | triglycerides, LDL (Friedewald) |
| BMX_J | Body measures | BMI, waist circumference |
| BPX_J | Blood pressure | systolic, diastolic (mean of up to 3 readings) |
| DIQ_J | Diabetes questionnaire | self-reported diabetes diagnosis |

**Derived column:** `glycemic_status` is classified from HbA1c using ADA thresholds:
normal (< 5.7 %), prediabetes (5.7–6.4 %), diabetes (≥ 6.5 %); participants with a
self-reported diabetes diagnosis but missing HbA1c are classified as diabetes.
This is the first categorical column, so Atlas colors by it by default.

**Terms of use / licence:** NHANES data are produced by the U.S. Centers for Disease Control
and Prevention (CDC) and are in the public domain.  See
<https://www.cdc.gov/nchs/nhanes/about_nhanes.htm>.
Survey sampling weights are ignored here; this dataset should not be used for
population-representative statistics.

**Adults only:** Participants under 18 are excluded; some biochemistry tests have different
reference ranges for children.

**Download:** 10 × 0.5–2.5 MB XPT files from the CDC NHANES server; total < 20 MB, first run
< 60 s.
"""

THINGS = """\
## Things to try

- **Color by `glycemic_status`.** This is the default.  Diabetes (pink) concentrates
  clearly in the upper-left region of the map and forms a small tight cluster at the
  bottom; Normal (green) spreads through the right half; Prediabetes (teal) occupies
  the intermediate zone.  The gradient is driven by HbA1c, glucose, BMI, and
  triglycerides all varying together.
- **Color by `hba1c_pct`** (a continuous numeric column).  The HbA1c gradient runs
  left-to-right across the map, mirroring the glycemic_status coloring — high values
  land in the same region as Diabetes, low values in the Normal region.  This confirms
  that HbA1c is the primary axis of variation in this UMAP.
- **Histogram filter on `hba1c_pct`.** Slide the minimum to 6.5 to highlight only
  diabetic participants; they concentrate in the left portion of the map, matching
  the Diabetes zone.  Lower the minimum to 5.7 to also include prediabetes and see
  how the intermediate fringe extends toward the Normal region.
- **Histogram filter on `bmi`.** Filter to BMI > 30 (obese range): these participants
  map almost entirely onto the diabetic and prediabetic zones, confirming obesity as
  a strong predictor in this UMAP.
- **Color by `age_group`.** Older participants (60+) tend to appear more on the
  metabolic-risk (left) side of the map; 18–29-year-olds are more concentrated on
  the right (Normal) side.  The age gradient is subtle — younger adults are not
  immune to metabolic risk — but the directional trend is visible.
- **Color by `race_ethnicity`.** All groups appear throughout the map; there is no
  strong spatial segregation by race or ethnicity in this UMAP.  Use the histogram
  filter on `hba1c_pct` while coloring by `race_ethnicity` to compare the HbA1c
  range represented by each group.
- **Hover a point.** The title shows participant ID, sex, age, and glycemic status
  (e.g., "NHANES-96576 · Male · 56 y · Prediabetes") — a quick summary matching
  what a trial screening record might look like.
- **Export UMAP coordinates.** Use the Export tab to add `umap_x` / `umap_y` columns,
  then analyse the cluster structure in Python:

  ```python
  nhanes.group_by("glycemic_status").agg(
      pl.col("hba1c_pct", "bmi", "triglycerides_mg_dl").mean()
  )
  ```
"""

CELL_IMPORTS = """\
import time
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

CACHE = Path.home() / ".cache" / "positron-atlas" / "datasets" / "nhanes-2017"
NHANES_PARQUET = CACHE / "nhanes_labs.parquet"
CACHE.mkdir(parents=True, exist_ok=True)

_CDC_BASE = "https://wwwn.cdc.gov/Nchs/Data/Nhanes/Public/2017/DataFiles"


def _download(filename: str) -> Path:
    # Download a CDC NHANES XPT file; cache locally. Tries uppercase, then lowercase.
    path = CACHE / filename
    if not path.exists():
        # CDC serves files with uppercase extension; try uppercase then lowercase
        for name in [filename, filename.lower(), filename.upper()]:
            url = f"{_CDC_BASE}/{name}"
            try:
                print(f"Downloading {url} ...")
                tmp = path.with_suffix(".part")
                urllib.request.urlretrieve(url, tmp)
                tmp.rename(path)
                break
            except Exception:
                if tmp.exists():
                    tmp.unlink(missing_ok=True)
                continue
        else:
            raise FileNotFoundError(
                f"Could not download {filename} from {_CDC_BASE}. "
                "Check https://wwwn.cdc.gov/Nchs/Nhanes/search/ for the current URL."
            )
    return path


def _read(filename: str, cols: list[str] | None = None) -> pd.DataFrame:
    path = _download(filename)
    df = pd.read_sas(path, format="xport", encoding="latin-1")
    df.columns = df.columns.str.strip()
    if cols:
        present = [c for c in cols if c in df.columns]
        df = df[present].copy()
    return df

# For NHANES: demographics sex/race need to be derived from numeric codes before
# string operations, so no select_dtypes strip needed here.\
"""

CELL_BUILD = """\
if NHANES_PARQUET.exists():
    print("nhanes_labs.parquet already cached — loading")
else:
    t0 = time.perf_counter()

    # ── Demographics ──────────────────────────────────────────────────────
    demo = _read(
        "DEMO_J.XPT",
        ["SEQN", "RIDAGEYR", "RIAGENDR", "RIDRETH3", "DMDEDUC2"],
    )
    demo = demo[demo["RIDAGEYR"] >= 18].copy()   # adults only

    demo["sex"] = demo["RIAGENDR"].map({1.0: "Male", 2.0: "Female"})
    demo["race_ethnicity"] = demo["RIDRETH3"].map({
        1.0: "Mexican American",
        2.0: "Other Hispanic",
        3.0: "NH White",
        4.0: "NH Black",
        6.0: "NH Asian",
        7.0: "Other/Multiracial",
    })
    demo["age_group"] = pd.cut(
        demo["RIDAGEYR"],
        bins=[17, 29, 44, 59, 999],
        labels=["18–29", "30–44", "45–59", "60+"],
    ).astype(str)

    seqns = demo["SEQN"].values  # adult SEQN set for filtering

    # ── Biochemistry panel ────────────────────────────────────────────────
    biopro = _read(
        "BIOPRO_J.XPT",
        [
            "SEQN",
            "LBXSAL",    # albumin g/dL
            "LBXSATSI",  # ALT U/L
            "LBXSASSI",  # AST U/L
            "LBXSAPSI",  # ALP U/L
            "LBXSCR",    # creatinine mg/dL
            "LBXSBU",    # BUN mg/dL
            "LBXSCA",    # calcium mg/dL
            "LBXSGL",    # glucose mg/dL (non-fasting)
            "LBXSNA",    # sodium mmol/L
            "LBXSK",     # potassium mmol/L
        ],
    ).rename(columns={
        "LBXSAL":   "albumin_g_dl",
        "LBXSATSI": "alt_u_l",
        "LBXSASSI": "ast_u_l",
        "LBXSAPSI": "alp_u_l",
        "LBXSCR":   "creatinine_mg_dl",
        "LBXSBU":   "bun_mg_dl",
        "LBXSCA":   "calcium_mg_dl",
        "LBXSGL":   "glucose_mg_dl",
        "LBXSNA":   "sodium_mmol_l",
        "LBXSK":    "potassium_mmol_l",
    })

    # ── Complete blood count ──────────────────────────────────────────────
    cbc = _read(
        "CBC_J.XPT",
        ["SEQN", "LBXWBCSI", "LBXRBCSI", "LBXHGB", "LBXHCT", "LBXPLTSI", "LBXMCVSI"],
    ).rename(columns={
        "LBXWBCSI": "wbc_1e9_l",
        "LBXRBCSI": "rbc_1e12_l",
        "LBXHGB":   "hgb_g_dl",
        "LBXHCT":   "hct_pct",
        "LBXPLTSI": "platelets_1e9_l",
        "LBXMCVSI": "mcv_fl",
    })

    # ── Glycohemoglobin (HbA1c) ───────────────────────────────────────────
    ghb = _read("GHB_J.XPT", ["SEQN", "LBXGH"]).rename(columns={"LBXGH": "hba1c_pct"})

    # ── Lipid panel ───────────────────────────────────────────────────────
    tchol = _read("TCHOL_J.XPT", ["SEQN", "LBXTC"]).rename(columns={"LBXTC": "total_chol_mg_dl"})
    hdl   = _read("HDL_J.XPT",   ["SEQN", "LBDHDD"]).rename(columns={"LBDHDD": "hdl_mg_dl"})
    trigly = _read("TRIGLY_J.XPT", ["SEQN", "LBXTR", "LBDLDL"]).rename(columns={
        "LBXTR":  "triglycerides_mg_dl",
        "LBDLDL": "ldl_mg_dl",
    })

    # ── Body measures ─────────────────────────────────────────────────────
    bmx = _read("BMX_J.XPT", ["SEQN", "BMXBMI", "BMXWAIST"]).rename(columns={
        "BMXBMI":   "bmi",
        "BMXWAIST": "waist_cm",
    })

    # ── Blood pressure (average of up to 3 readings) ──────────────────────
    bpx_raw = _read("BPX_J.XPT", [
        "SEQN", "BPXSY1", "BPXSY2", "BPXSY3", "BPXDI1", "BPXDI2", "BPXDI3"
    ])
    sys_cols = [c for c in ["BPXSY1", "BPXSY2", "BPXSY3"] if c in bpx_raw.columns]
    dia_cols = [c for c in ["BPXDI1", "BPXDI2", "BPXDI3"] if c in bpx_raw.columns]
    bpx = bpx_raw[["SEQN"]].copy()
    bpx["sbp_mmhg"] = bpx_raw[sys_cols].mean(axis=1)
    bpx["dbp_mmhg"] = bpx_raw[dia_cols].mean(axis=1)

    # ── Diabetes questionnaire ────────────────────────────────────────────
    diq = _read("DIQ_J.XPT", ["SEQN", "DIQ010"]).rename(columns={"DIQ010": "diab_dx"})
    # 1=Yes, 2=No, 3=Borderline; 7/9=refused/don't know
    diq["diab_dx"] = diq["diab_dx"].where(diq["diab_dx"].isin([1.0, 2.0, 3.0]))

    # ── Join all on SEQN (inner join with adults from DEMO) ───────────────
    merged = (
        demo[["SEQN", "RIDAGEYR", "sex", "race_ethnicity", "age_group"]]
        .merge(ghb,    on="SEQN", how="inner")   # require HbA1c
        .merge(biopro, on="SEQN", how="left")
        .merge(cbc,    on="SEQN", how="left")
        .merge(tchol,  on="SEQN", how="left")
        .merge(hdl,    on="SEQN", how="left")
        .merge(trigly, on="SEQN", how="left")
        .merge(bmx,    on="SEQN", how="left")
        .merge(bpx,    on="SEQN", how="left")
        .merge(diq,    on="SEQN", how="left")
    )

    # ── Derive glycemic_status ────────────────────────────────────────────
    # ADA thresholds: normal < 5.7, prediabetes 5.7–6.4, diabetes >= 6.5
    def _glycemic_status(row: pd.Series) -> str:
        a1c   = row["hba1c_pct"]
        dx    = row.get("diab_dx", np.nan)
        if pd.notna(a1c):
            if a1c >= 6.5:
                return "Diabetes"
            if a1c >= 5.7:
                return "Prediabetes"
            return "Normal"
        # No A1c but self-reported diabetes
        if dx == 1.0:
            return "Diabetes"
        return "Normal"  # treat unknown as normal (conservative)

    merged["glycemic_status"] = merged.apply(_glycemic_status, axis=1)

    # ── Title column ──────────────────────────────────────────────────────
    merged["title"] = (
        "NHANES-" + merged["SEQN"].astype(int).astype(str)
        + " · " + merged["sex"].fillna("?")
        + " · " + merged["RIDAGEYR"].fillna(0).astype(int).astype(str) + " y"
        + " · " + merged["glycemic_status"]
    )

    # ── Numeric feature columns (Float32) ─────────────────────────────────
    NUMERIC_COLS = [
        "RIDAGEYR",
        "bmi", "waist_cm", "sbp_mmhg", "dbp_mmhg",
        "hba1c_pct",
        "glucose_mg_dl", "total_chol_mg_dl", "hdl_mg_dl", "ldl_mg_dl",
        "triglycerides_mg_dl",
        "albumin_g_dl", "alt_u_l", "ast_u_l", "alp_u_l",
        "creatinine_mg_dl", "bun_mg_dl", "calcium_mg_dl",
        "sodium_mmol_l", "potassium_mmol_l",
        "hgb_g_dl", "hct_pct", "wbc_1e9_l", "rbc_1e12_l",
        "platelets_1e9_l", "mcv_fl",
    ]
    NUMERIC_COLS = [c for c in NUMERIC_COLS if c in merged.columns]

    # ── Build polars DataFrame ────────────────────────────────────────────
    GLYCEMIC_LABELS = ["Normal", "Prediabetes", "Diabetes"]
    RACE_LABELS = [
        "Mexican American", "Other Hispanic", "NH White",
        "NH Black", "NH Asian", "Other/Multiracial",
    ]
    AGE_LABELS = ["18–29", "30–44", "45–59", "60+"]

    # Use .tolist() for string columns: pandas 3 returns ArrowStringArray from .values,
    # which polars cannot accept directly.  Rename RIDAGEYR → age in the dict key.
    data: dict = {
        "participant_id":   merged["SEQN"].astype(int).astype(str).tolist(),
        "title":            merged["title"].tolist(),
        "glycemic_status":  merged["glycemic_status"].tolist(),
        "sex":              merged["sex"].fillna("Unknown").tolist(),
        "race_ethnicity":   merged["race_ethnicity"].fillna("Other/Multiracial").tolist(),
        "age_group":        merged["age_group"].tolist(),
    }
    for c in NUMERIC_COLS:
        col_key = "age" if c == "RIDAGEYR" else c
        data[col_key] = pd.to_numeric(merged[c], errors="coerce").to_numpy(dtype=np.float64, na_value=np.nan)

    NUM_CAST = ["age" if c == "RIDAGEYR" else c for c in NUMERIC_COLS]

    nhanes = (
        pl.DataFrame(data)
        .with_columns(
            pl.col("glycemic_status").cast(pl.Enum(GLYCEMIC_LABELS)),
            pl.col("sex").cast(pl.Enum(["Male", "Female"])),
            pl.col("race_ethnicity").cast(pl.Enum(RACE_LABELS)),
            pl.col("age_group").cast(pl.Enum(AGE_LABELS)),
            *[pl.col(c).cast(pl.Float32) for c in NUM_CAST],
        )
    )

    # Impute NaN in numeric feature columns with per-column median.
    # ldl_mg_dl and triglycerides_mg_dl are missing for ~55 % of participants
    # (fasting samples only); median imputation retains all 5,533 rows in the Atlas map.
    _float_cols = [c for c in nhanes.columns if nhanes[c].dtype == pl.Float32]
    nhanes = nhanes.with_columns(
        pl.col(c).fill_nan(nhanes[c].filter(nhanes[c].is_not_nan()).median())
        for c in _float_cols
    )

    nhanes.write_parquet(NHANES_PARQUET)
    elapsed = time.perf_counter() - t0
    n_feat = len([c for c in nhanes.columns if nhanes[c].dtype in (pl.Float32, pl.Float64)])
    print(
        f"Saved nhanes_labs.parquet  "
        f"({NHANES_PARQUET.stat().st_size / 1e3:.0f} kB, {len(nhanes):,} rows × {n_feat} numeric features) "
        f"in {elapsed:.0f} s"
    )\
"""

CELL_LOAD = """\
nhanes = pl.read_parquet(NHANES_PARQUET)
nhanes.shape\
"""


def build() -> dict:
    return notebook(
        [
            md(INTRO),
            code(CELL_IMPORTS),
            code(CELL_BUILD),
            code(CELL_LOAD),
            md(HOW_TO_OPEN.format(var="nhanes")),
            md(THINGS),
        ]
    )
