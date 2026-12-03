"""CDISC SDTM/ADaM pilot study — Xanomeline Alzheimer trial (254 subjects).

One row per subject: baseline labs (ADLB), vitals (ADVS), AE summary (ADAE),
ADAS-Cog efficacy scores (ADAS), and demographics / disposition (ADSL).
"""

from example_notebooks.common import HOW_TO_OPEN, code, md, notebook

PATH = "pharma/04-cdisc-pilot-study.ipynb"
ROW = (
    "CDISC pilot (Xanomeline Alzheimer trial) ([cdisc-org/sdtm-adam-pilot-project](https://github.com/cdisc-org/sdtm-adam-pilot-project))",
    "254 × 25",
    "",
)

INTRO = """\
# CDISC pilot study: Xanomeline transdermal patch in Alzheimer's (254 × 25)

Each row is one de-identified subject from the **CDISC SDTM/ADaM Pilot Submission Package**
(study `cdiscpilot01`), a synthetic reference dataset created by CDISC for regulatory submission
testing.  The study is modeled on a real Phase III trial of **Xanomeline** (a selective M1/M4
muscarinic agonist) as a transdermal patch versus placebo in mild-to-moderate Alzheimer's disease.

| Column group | Columns |
|---|---|
| Demographics | age, sex, bmi (from ADSL) |
| Baseline vitals | sbp_mmhg, dbp_mmhg, hr_bpm, weight_kg (from ADVS) |
| Baseline labs | ALT, AST, ALP, bilirubin, creatinine, BUN, sodium, potassium, calcium, albumin, cholesterol, glucose, GGT (from ADLBC) |
| Efficacy | ADAS-Cog total at baseline and week 24, change from baseline; MMSE baseline; disease duration (from ADQSADAS / ADSL) |
| Safety | total AE count, serious-AE flag (from ADAE) |
| Disposition | arm, completed/discontinued, discontinuation reason (from ADSL) |

**Terms of use:** The CDISC pilot data are clinical test data, published by CDISC "for
informational purposes" in <https://github.com/cdisc-org/sdtm-adam-pilot-project>. Downloading or
using them means agreeing to the
[CDISC terms of use](https://github.com/cdisc-org/sdtm-adam-pilot-project/blob/master/README.md):
among other things, don't distribute the data for a fee or without attribution to CDISC, and don't
misrepresent their origin. This notebook downloads the files from CDISC's repository and reshapes
them in memory; it does not redistribute them. Do not treat the values as real patient data.

**Download:** ~6 × 1–3 MB XPT files from GitHub raw URLs; total < 15 MB, first run ~20 s.

**Note on dataset size:** With 254 subjects, the UMAP places each subject in a 25-dimensional
lab/vitals/efficacy space.  The three arms are broadly intermixed (subjects were matched at
baseline), but coloring reveals loose regional concentrations.
"""

THINGS = """\
## Things to try

- **Color by `arm`.** This is the default. With 254 subjects and 25 lab/vitals/efficacy
  dimensions, the three arms are broadly intermixed — CDISC pilot subjects were matched
  at baseline.  Look for loose concentrations rather than tight clusters.
- **Switch to 3D.** Change Dimensions to 3D in the left panel; the extra axis can expose
  subtle structure not visible in the 2D projection.
- **Color by `completed`.** Discontinued subjects are roughly half the cohort (144/254);
  they appear scattered throughout rather than forming a distinct zone.
- **Color by `serious_ae`.** Subjects with at least one serious adverse event are sparse
  in the map; toggle them in the legend to see which arm they come from.
- **Histogram filter on `adas_cog_bl`.** ADAS-Cog total at baseline ranges from low
  (less impaired) to high (more impaired); slide the range to highlight the more severely
  impaired subjects and check whether they overlap with a particular arm region.
- **Histogram filter on `ae_total`.** Subjects with many adverse events (Xanomeline
  arms show higher AE rates from the patch) stand out when you filter for ae_total > 10.
- **Color by `disc_reason`.** Filter to discontinued subjects only and color by
  discontinuation reason to compare AE-driven discontinuations with other reasons.
- **Hover a point.** The title shows subject ID, arm abbreviation, sex, and age
  (e.g., "01-701-1015 · PBO · F 63") — a quick at-a-glance subject summary.
"""

CELL_IMPORTS = """\
import time
import urllib.request
from pathlib import Path

import numpy as np
import pandas as pd
import polars as pl

CACHE = Path.home() / ".cache" / "positron-atlas" / "datasets" / "cdisc-pilot"
CDISC_PARQUET = CACHE / "cdisc_pilot.parquet"
CACHE.mkdir(parents=True, exist_ok=True)

_BASE = (
    "https://raw.githubusercontent.com/cdisc-org/sdtm-adam-pilot-project"
    "/master/updated-pilot-submission-package/900172/m5/datasets"
    "/cdiscpilot01/analysis/adam/datasets"
)


def _download(name: str) -> Path:
    path = CACHE / f"{name}.xpt"
    if not path.exists():
        url = f"{_BASE}/{name}.xpt"
        print(f"Downloading {url} ...")
        tmp = path.with_suffix(".xpt.part")
        urllib.request.urlretrieve(url, tmp)
        tmp.rename(path)
    return path


def _read_xpt(name: str) -> pd.DataFrame:
    path = _download(name)
    df = pd.read_sas(path, format="xport", encoding="latin-1")
    df.columns = df.columns.str.strip()
    # select_dtypes("string") works in pandas 2 and 3; avoids Pandas4Warning
    for col in df.select_dtypes(include=["object", "string"]).columns:
        df[col] = df[col].str.strip()
    return df\
"""

CELL_BUILD = """\
if CDISC_PARQUET.exists():
    print("cdisc_pilot.parquet already cached — loading")
else:
    t0 = time.perf_counter()

    # ── ADSL: subject-level demographics and disposition ──────────────────
    # DCREASCD contains "Completed" for completers and the reason for all others.
    # MMSETOT is the baseline MMSE score (0-30, higher=better); present for all 254.
    # DURDIS is disease duration in months at baseline.
    adsl = _read_xpt("adsl")

    ARM_LABELS = ["Placebo", "Xanomeline Low Dose", "Xanomeline High Dose"]
    DISC_REASONS = [
        "Completed", "Adverse Event", "Withdrew Consent", "Sponsor Decision",
        "Lack of Efficacy", "Death", "Physician Decision",
        "Protocol Violation", "I/E Not Met", "Lost to Follow-up",
    ]

    adsl["_completed"] = (adsl["DCREASCD"] == "Completed").map({True: "Completed", False: "Discontinued"})
    # _disc_reason = DCREASCD for all subjects (includes "Completed" for completers)

    ARM_SHORT = {
        "Placebo":              "PBO",
        "Xanomeline Low Dose":  "XAN-LD",
        "Xanomeline High Dose": "XAN-HD",
    }
    adsl["_title"] = (
        adsl["USUBJID"]
        + " · "
        + adsl["TRT01P"].map(ARM_SHORT).fillna(adsl["TRT01P"])
        + " · "
        + adsl["SEX"]
        + " "
        + adsl["AGE"].fillna(0).astype(int).astype(str)
    )

    # ── ADLBC: baseline chemistry panel ──────────────────────────────────
    # ADLBC (ADaM lab data continuous) has PARAMCD values: ALT, AST, ALP, BILI,
    # CREAT, BUN, SODIUM, K, CA, ALB, CHOL, GLUC, GGT, and others.
    # Codes starting with "_" are LOCF variants — exclude them.
    adlbc = _read_xpt("adlbc")
    adlbc_std = adlbc[~adlbc["PARAMCD"].str.startswith("_")]
    lab_bl = (
        adlbc_std[adlbc_std["ABLFL"] == "Y"]
        .pivot_table(index="USUBJID", columns="PARAMCD", values="AVAL", aggfunc="first")
        .reset_index()
    )
    LAB_MAP = {
        "ALT":    "alt_u_l",
        "AST":    "ast_u_l",
        "ALP":    "alp_u_l",
        "BILI":   "tbili_umol_l",
        "CREAT":  "creat_mg_dl",
        "BUN":    "bun_mg_dl",
        "SODIUM": "sodium_mmol_l",
        "K":      "potassium_mmol_l",
        "CA":     "calcium_mg_dl",
        "ALB":    "albumin_g_dl",
        "CHOL":   "cholesterol_mmol_l",
        "GLUC":   "glucose_mmol_l",
        "GGT":    "ggt_u_l",
    }
    lab_bl = lab_bl.rename(columns={k: v for k, v in LAB_MAP.items() if k in lab_bl.columns})
    lab_num_cols = [v for k, v in LAB_MAP.items() if v in lab_bl.columns]
    lab_bl = lab_bl[["USUBJID"] + lab_num_cols]

    # ── ADVS: baseline vital signs ────────────────────────────────────────
    # PARAMCDs: SYSBP, DIABP, PULSE, WEIGHT, HEIGHT, TEMP
    advs = _read_xpt("advs")
    vs_bl = (
        advs[advs["ABLFL"] == "Y"]
        .pivot_table(index="USUBJID", columns="PARAMCD", values="AVAL", aggfunc="first")
        .reset_index()
    )
    VS_MAP = {
        "SYSBP":  "sbp_mmhg",
        "DIABP":  "dbp_mmhg",
        "PULSE":  "hr_bpm",
        "WEIGHT": "weight_kg",
        "HEIGHT": "height_cm",
    }
    vs_bl = vs_bl.rename(columns={k: v for k, v in VS_MAP.items() if k in vs_bl.columns})
    vs_num_cols = [v for k, v in VS_MAP.items() if v in vs_bl.columns]
    vs_bl = vs_bl[["USUBJID"] + vs_num_cols]

    # ── ADAE: treatment-emergent AE summary per subject ───────────────────
    adae = _read_xpt("adae")
    # Use TRTEMFL=Y to count treatment-emergent AEs only
    te_ae = adae[adae.get("TRTEMFL", adae.get("TREMA", pd.Series([""] * len(adae)))) == "Y"] \
        if any(c in adae.columns for c in ["TRTEMFL", "TREMA"]) else adae
    ae_summary = (
        te_ae
        .groupby("USUBJID", as_index=False)
        .agg(
            ae_total=("AEDECOD", "count"),
            sae_any=("AESER", lambda x: "Y" in x.values),
        )
    )

    # ── ADQSADAS: ADAS-Cog total score (primary efficacy endpoint) ────────
    # ACTOT = total score (0–70; higher = worse cognitive impairment).
    # Baseline mean ≈ 24 for this population.
    adas = _read_xpt("adqsadas")
    actot = adas[adas["PARAMCD"] == "ACTOT"]
    adas_bl_df = (
        actot[actot["ABLFL"] == "Y"][["USUBJID", "AVAL"]]
        .rename(columns={"AVAL": "adas_cog_bl"})
    )
    adas_wk24_df = (
        actot[actot["AVISIT"] == "Week 24"][["USUBJID", "AVAL", "CHG"]]
        .rename(columns={"AVAL": "adas_cog_wk24", "CHG": "adas_cog_chg"})
        .groupby("USUBJID", as_index=False)
        .first()
    )
    print(f"ADAS-Cog: {len(adas_bl_df)} baseline, {len(adas_wk24_df)} week-24 records")

    # ── Join all datasets ─────────────────────────────────────────────────
    merged = (
        adsl
        .merge(lab_bl,       on="USUBJID", how="left")
        .merge(vs_bl,        on="USUBJID", how="left")
        .merge(ae_summary,   on="USUBJID", how="left")
        .merge(adas_bl_df,   on="USUBJID", how="left")
        .merge(adas_wk24_df, on="USUBJID", how="left")
    )
    merged["ae_total"] = merged["ae_total"].fillna(0).astype(int)
    merged["sae_any"]  = merged["sae_any"].fillna(False)

    # ── Build polars DataFrame ────────────────────────────────────────────
    # Numeric features (all Float32 in the final DataFrame)
    num_feat_cols = vs_num_cols + lab_num_cols + [
        "adas_cog_bl", "adas_cog_wk24", "adas_cog_chg",
        "MMSETOT", "DURDIS",   # MMSE total and disease duration (months) from ADSL
    ]
    num_feat_cols = [c for c in num_feat_cols if c in merged.columns]

    # Use .tolist() for string columns: pandas 3 returns a StringDtype-backed
    # series whose .values is not a plain numpy array and polars can't take it.
    data = {
        "subject_id":  merged["USUBJID"].tolist(),
        "title":       merged["_title"].tolist(),
        "arm":         merged["TRT01P"].tolist(),
        "completed":   merged["_completed"].tolist(),
        "sex":         merged["SEX"].tolist(),
        "disc_reason": merged["DCREASCD"].tolist(),
        "serious_ae":  merged["sae_any"].map({True: "Yes", False: "No"}).tolist(),
        "age":         merged["AGE"].to_numpy(dtype=np.float64, na_value=np.nan),
        "bmi":         merged["BMIBL"].to_numpy(dtype=np.float64, na_value=np.nan),
        "ae_total":    merged["ae_total"].to_numpy(dtype=np.int32),
    }
    for c in num_feat_cols:
        data[c] = pd.to_numeric(merged[c], errors="coerce").to_numpy(dtype=np.float64, na_value=np.nan)

    raw = pl.DataFrame(data).rename({"MMSETOT": "mmse_bl", "DURDIS": "disease_duration_mo"})
    num_to_float32 = [
        c for c in raw.columns
        if raw[c].dtype in (pl.Float64, pl.Float32)
    ]
    cdisc = raw.with_columns(
        pl.col("arm").cast(pl.Enum(ARM_LABELS)),
        pl.col("completed").cast(pl.Enum(["Completed", "Discontinued"])),
        pl.col("sex").cast(pl.Enum(["F", "M"])),
        pl.col("serious_ae").cast(pl.Enum(["No", "Yes"])),
        pl.col("disc_reason").cast(pl.Enum(DISC_REASONS)),
        *[pl.col(c).cast(pl.Float32) for c in num_to_float32],
    )

    # Impute NaN in numeric feature columns with per-column median.
    # 7 of 254 subjects are missing at least one baseline measurement; filling
    # with the column median keeps all subjects visible in the Atlas map.
    _float_cols = [c for c in cdisc.columns if cdisc[c].dtype == pl.Float32]
    cdisc = cdisc.with_columns(
        pl.col(c).fill_nan(cdisc[c].filter(cdisc[c].is_not_nan()).median())
        for c in _float_cols
    )

    cdisc.write_parquet(CDISC_PARQUET)
    elapsed = time.perf_counter() - t0
    n_feat = len([c for c in cdisc.columns if cdisc[c].dtype in (pl.Float32, pl.Float64, pl.Int32)])
    print(
        f"Saved cdisc_pilot.parquet  "
        f"({CDISC_PARQUET.stat().st_size / 1e3:.0f} kB, {len(cdisc)} rows × {n_feat} numeric features) "
        f"in {elapsed:.0f} s"
    )\
"""

CELL_LOAD = """\
cdisc = pl.read_parquet(CDISC_PARQUET)
cdisc.shape\
"""


def build() -> dict:
    return notebook(
        [
            md(INTRO),
            code(CELL_IMPORTS),
            code(CELL_BUILD),
            code(CELL_LOAD),
            md(HOW_TO_OPEN.format(var="cdisc")),
            md(THINGS),
        ]
    )
