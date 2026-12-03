"""eICU Collaborative Research Database DEMO v2.0.1 — ICU unit stays."""

from example_notebooks.common import HOW_TO_OPEN, code, md, notebook

PATH = "pharma/05-eicu-icu-stays.ipynb"
ROW = (
    "[eICU-CRD DEMO v2.0.1](https://physionet.org/content/eicu-crd-demo/2.0.1/) (PhysioNet, ODbL)",
    "2,520 × 65",
    "",
)

_INTRO = """\
# eICU Collaborative Research Database DEMO — ICU stays (2,520 rows × 65 features)

The [eICU Collaborative Research Database DEMO v2.0.1](https://physionet.org/content/eicu-crd-demo/2.0.1/)
is a freely available, de-identified multi-centre critical-care dataset covering approximately
2,520 ICU unit stays from 2014–2015.  Each row in this notebook is one ICU unit stay, described
by:

- **Demographics and admission** — age, sex, ethnicity, unit type, admission diagnosis group,
  discharge status, and length of stay (from the `patient` table).
- **APACHE IVa physiology variables** — the worst-case physiology measurements used to compute
  the APACHE score (heart rate, mean blood pressure, temperature, GCS components, etc.)
  from the `apacheApsVar` table.  Sentinel value −1 (not measured) is replaced with null.
- **APACHE predictions and outcome** — predicted hospital mortality probability and actual
  hospital outcome from `apachePatientResult`.
- **First-24-hour labs** — median value for the 40 most common lab tests ordered in the
  first 24 hours of the stay (from the `lab` table).

This kind of data drives real-world evidence studies, risk-stratification models, and
trial-site feasibility assessments.

**Terms of use / licence:** Open Data Commons Open Database License v1.0 (ODbL).
Open access — no credentialed PhysioNet account required.  When using this dataset, cite:
Pollard T, Johnson A, Raffa J, Mark R (2018). *eICU Collaborative Research Database Demo*
(version 2.0.1). PhysioNet. <https://doi.org/10.13026/4mxk-na84>

**Download:** ~11 MB across four gzipped CSV files; first-run parsing and parquet caching
takes roughly 30 seconds.
"""

_CELL_CONFIG = """\
# ── Configuration ──────────────────────────────────────────────────────────────
N_LABS = 40        # keep the N most-common labs from the first 24 h
FIRST_24H = 1440   # minutes in one day (lab window)
MIN_NONULL = 0.10  # drop feature columns that are more than 90 % null after merging
"""

_CELL_IMPORTS = """\
import re
import urllib.request
from pathlib import Path

import polars as pl

CACHE = Path.home() / ".cache" / "positron-atlas" / "datasets" / "eicu"
PARQUET = CACHE / "eicu_stays.parquet"
CACHE.mkdir(parents=True, exist_ok=True)

BASE_URL = "https://physionet.org/files/eicu-crd-demo/2.0.1/"
CSV_FILES = [
    "patient.csv.gz",
    "apacheApsVar.csv.gz",
    "apachePatientResult.csv.gz",
    "lab.csv.gz",
]


def _dl(fname: str) -> Path:
    dest = CACHE / fname
    if not dest.exists():
        url = BASE_URL + fname
        print(f"Downloading {url} ...")
        tmp = dest.with_suffix(dest.suffix + ".part")
        urllib.request.urlretrieve(url, tmp)
        tmp.rename(dest)
    return dest


for _f in CSV_FILES:
    _dl(_f)
print("All files cached.")
"""

_CELL_PARSE = """\
# ── Load and clean the core tables ────────────────────────────────────────────
# In apacheApsVar, sentinel value -1 means "not measured" — replace with null.

APACHE_PHYSIO = [
    "heartrate", "meanbp", "temperature", "respiratoryrate",
    "sodium", "wbc", "hematocrit", "creatinine", "albumin",
    "pao2", "pco2", "ph", "bun", "glucose", "bilirubin",
    "fio2", "urine",
    "eyes", "motor", "verbal",   # GCS components
]

patient = (
    pl.read_csv(CACHE / "patient.csv.gz", infer_schema_length=0)
    .select([
        "patientunitstayid", "gender", "age", "ethnicity", "unittype",
        "apacheadmissiondx", "admissionheight", "admissionweight",
        "unitdischargestatus", "hospitaldischargestatus", "unitdischargeoffset",
    ])
    .with_columns([
        pl.col("patientunitstayid").cast(pl.Int32),
        pl.col("age").str.replace("> 89", "90").cast(pl.Float32, strict=False).alias("age_yr"),
        pl.col("admissionheight").cast(pl.Float32, strict=False).alias("height_cm"),
        pl.col("admissionweight").cast(pl.Float32, strict=False).alias("weight_kg"),
        pl.col("unitdischargeoffset").cast(pl.Float32, strict=False)
            .truediv(1440.0)
            .alias("icu_los_days"),
    ])
    .rename({
        "gender": "sex",
        "unittype": "unit_type",
        "apacheadmissiondx": "apache_admit_dx",
        "unitdischargestatus": "discharge_status",
        "hospitaldischargestatus": "hospital_discharge_status",
    })
    .drop(["age", "admissionheight", "admissionweight", "unitdischargeoffset"])
)

apache_aps = (
    pl.read_csv(CACHE / "apacheApsVar.csv.gz", infer_schema_length=0)
    .select(["patientunitstayid"] + APACHE_PHYSIO)
    .with_columns(
        [pl.col("patientunitstayid").cast(pl.Int32)]
        + [
            pl.when(pl.col(c).cast(pl.Float32, strict=False) < 0)
            .then(None)
            .otherwise(pl.col(c).cast(pl.Float32, strict=False))
            .alias(c)
            for c in APACHE_PHYSIO
        ]
    )
    # one row per stay (take first if duplicated)
    .unique("patientunitstayid", keep="first")
)

apache_result = (
    pl.read_csv(CACHE / "apachePatientResult.csv.gz", infer_schema_length=0)
    .select([
        "patientunitstayid", "apachescore", "apacheversion",
        "actualhospitalmortality",
    ])
    .with_columns([
        pl.col("patientunitstayid").cast(pl.Int32),
        # Sentinel -1 means "not computed" — replace with null.
        pl.when(pl.col("apachescore").cast(pl.Float32, strict=False) < 0)
            .then(None)
            .otherwise(pl.col("apachescore").cast(pl.Float32, strict=False))
            .alias("apachescore"),
    ])
    .rename({
        "apacheversion": "apache_version",
        "actualhospitalmortality": "actual_hospital_mortality",
    })
    .unique("patientunitstayid", keep="first")
)
# Note: predicted_hospital_mortality is omitted intentionally.  It is a strong
# proxy for discharge_status (the default colour column) and would make UMAP
# primarily recover a mortality-prediction axis rather than clinical phenotypes.

print(
    f"patient: {patient.shape}, apache_aps: {apache_aps.shape}, "
    f"apache_result: {apache_result.shape}"
)
"""

_CELL_LABS = """\
# ── Lab pivot: first-24h median value for the top-N most common labs ──────────

# Human-readable column names for the most frequent eICU lab tests.
LAB_RENAME = {
    "glucose": "glucose_mg_dl",
    "BUN": "bun_mg_dl",
    "creatinine": "creatinine_mg_dl",
    "sodium": "sodium_meq_l",
    "potassium": "potassium_meq_l",
    "chloride": "chloride_meq_l",
    "bicarbonate": "bicarbonate_meq_l",
    "Hgb": "hemoglobin_g_dl",
    "Hct": "hematocrit_pct",
    "WBC x 1000": "wbc_k_ul",
    "platelets x 1000": "platelets_k_ul",
    "PT - INR": "inr",
    "PTT": "ptt_sec",
    "ALT (SGPT)": "alt_u_l",
    "AST (SGOT)": "ast_u_l",
    "alkaline phos.": "alkaline_phosphatase_u_l",
    "total bilirubin": "total_bilirubin_mg_dl",
    "albumin": "albumin_g_dl",
    "total protein": "total_protein_g_dl",
    "calcium": "calcium_mg_dl",
    "phosphate": "phosphate_mg_dl",
    "magnesium": "magnesium_mg_dl",
    "pH": "ph_art",
    "pCO2": "pco2_mmhg",
    "pO2": "po2_mmhg",
    "FiO2": "fio2_pct",
    "lactate": "lactate_mmol_l",
    "troponin - I": "troponin_i_ng_ml",
    "troponin - T": "troponin_t_ng_ml",
    "BNP": "bnp_pg_ml",
    "lipase": "lipase_u_l",
    "CRP": "crp_mg_l",
    "procalcitonin": "procalcitonin_ng_ml",
    "-neutrophils": "neutrophils_pct",
    "-lymphocytes": "lymphocytes_pct",
    "-monocytes": "monocytes_pct",
    "RBC": "rbc_m_ul",
    "MPV": "mpv_fl",
}


def _lab_col(name: str) -> str:
    if name in LAB_RENAME:
        return LAB_RENAME[name]
    return re.sub(r"[^a-z0-9]+", "_", name.lower()).strip("_")


lab_raw = pl.read_csv(
    CACHE / "lab.csv.gz",
    infer_schema_length=0,
    columns=["patientunitstayid", "labresultoffset", "labname", "labresult"],
).with_columns([
    pl.col("patientunitstayid").cast(pl.Int32),
    pl.col("labresultoffset").cast(pl.Int32, strict=False),
    pl.col("labresult").cast(pl.Float32, strict=False),
])

lab_24h = lab_raw.filter(
    (pl.col("labresultoffset") >= 0) & (pl.col("labresultoffset") <= FIRST_24H)
)

top_labs = (
    lab_24h.group_by("labname")
    .agg(pl.len().alias("n"))
    .sort("n", descending=True)
    .head(N_LABS)["labname"]
    .to_list()
)
print(f"Top {N_LABS} labs: {top_labs}")

lab_wide = (
    lab_24h.filter(pl.col("labname").is_in(top_labs))
    .group_by(["patientunitstayid", "labname"])
    .agg(pl.col("labresult").median())
    .pivot(on="labname", index="patientunitstayid", values="labresult")
)
lab_wide = lab_wide.rename(
    {c: _lab_col(c) for c in lab_wide.columns if c != "patientunitstayid"}
)
print(f"lab_wide: {lab_wide.shape}")
"""

_CELL_MERGE = """\
# ── Map APACHE admission diagnosis to a coarse group ──────────────────────────

def _dx_group(dx: str | None) -> str:
    if not dx:
        return "Unknown"
    t = dx.lower()
    if any(w in t for w in ["sepsis", "infection", "pneumonia", "cellulitis", "fever", "bacteremia"]):
        return "Sepsis/Infection"
    if any(w in t for w in ["cardiac arrest", "myocardial", "coronary", "heart failure", "arrhythmia", "rhythm"]):
        return "Cardiac"
    if any(w in t for w in ["respiratory failure", "respiratory arrest", "copd", "asthma", "pulmonary"]):
        return "Respiratory"
    if any(w in t for w in ["stroke", "intracranial", "seizure", "brain", "neuro", "coma", "encephalopathy"]):
        return "Neurological"
    if any(w in t for w in ["overdose", "poisoning", "toxic", "drug abuse", "alcohol"]):
        return "Overdose/Toxicology"
    if any(w in t for w in ["trauma", "injury", "fracture"]):
        return "Trauma"
    if any(w in t for w in ["renal failure", "renal", "kidney"]):
        return "Renal"
    if any(w in t for w in ["gastrointestinal", "hepatic", "liver", "gi bleed", "pancreatitis"]):
        return "GI/Hepatic"
    if any(w in t for w in ["post-op", "postop", "post op", "surgical", "post-surgical"]):
        return "Post-operative"
    return "Other"


# ── Build title column ─────────────────────────────────────────────────────────

def _title(stay_id: int, unit: str | None, dx: str | None) -> str:
    unit_part = unit or "ICU"
    dx_part = (dx[:60] + "…") if dx and len(dx) > 60 else (dx or "unspecified")
    return f"Stay {stay_id} · {unit_part} · {dx_part}"


# ── Merge all tables ───────────────────────────────────────────────────────────

stays = (
    patient
    .join(apache_aps, on="patientunitstayid", how="left")
    .join(apache_result, on="patientunitstayid", how="left")
    .join(lab_wide, on="patientunitstayid", how="left")
)

# Add derived columns
dx_groups = [_dx_group(v) for v in stays["apache_admit_dx"].to_list()]
titles = [
    _title(sid, ut, dx)
    for sid, ut, dx in zip(
        stays["patientunitstayid"].to_list(),
        stays["unit_type"].to_list(),
        stays["apache_admit_dx"].to_list(),
    )
]

stays = stays.with_columns([
    pl.Series("title", titles, dtype=pl.String),
    pl.Series("admit_dx_group", dx_groups).cast(pl.Categorical),
])

# Cast low-cardinality string columns to categorical/enum.
# Replace empty strings with null before casting to Enum.
DISCHARGE_VALS = ["Alive", "Expired"]
stays = stays.with_columns([
    pl.col("discharge_status")
    .replace("", None)
    .cast(pl.Enum(DISCHARGE_VALS), strict=False),
    pl.col("hospital_discharge_status")
    .replace("", None)
    .cast(pl.Enum(DISCHARGE_VALS), strict=False),
    pl.col("actual_hospital_mortality")
    .str.to_titlecase()
    .replace("", None)
    .cast(pl.Enum(DISCHARGE_VALS), strict=False),
    pl.col("unit_type").cast(pl.Categorical),
    pl.col("sex").cast(pl.Categorical),
    pl.col("ethnicity").cast(pl.Categorical),
    pl.col("apache_version").cast(pl.Categorical),
])

# Drop columns that are more than (1 - MIN_NONULL) null.
n = len(stays)
null_fracs = {c: stays[c].null_count() / n for c in stays.columns}
keep = [c for c, frac in null_fracs.items() if frac < (1 - MIN_NONULL)]
stays = stays.select(keep)

# Reorder: title first, then discharge_status (default color), then other categoricals.
_categoricals = [
    "discharge_status", "unit_type", "admit_dx_group",
    "hospital_discharge_status", "actual_hospital_mortality",
    "sex", "ethnicity", "apache_version",
]
_meta = ["title"] + [c for c in _categoricals if c in stays.columns]
_numeric = [
    c for c in stays.columns
    if c not in _meta and c != "patientunitstayid"
]
stays = stays.select(_meta + _numeric)

# Impute missing numeric values with column medians.
# Clinical data has many legitimate nulls (lab not ordered, measurement not taken).
# We fill with the column median so UMAP can use all rows without dropping patients.
# The categorical discharge_status column is unaffected.
_num_cols = [
    c for c in _numeric
    if stays[c].null_count() > 0
]
medians = {c: stays[c].drop_nulls().median() for c in _num_cols}
stays = stays.with_columns([
    pl.col(c).fill_null(float(medians[c]) if medians[c] is not None else 0.0)
    for c in _num_cols
])
_remaining = sum(stays[c].null_count() for c in stays.columns)
print(f"Imputed {len(_num_cols)} columns; remaining nulls: {_remaining}")

stays.write_parquet(PARQUET)
print(f"Saved {PARQUET.name}: {stays.shape}")
stays.shape
"""

_CELL_LOAD = """\
import polars as pl
from pathlib import Path

PARQUET = Path.home() / ".cache" / "positron-atlas" / "datasets" / "eicu" / "eicu_stays.parquet"
eicu = pl.read_parquet(PARQUET)
eicu.shape
"""

_THINGS = """\
## Things to try

- **Color by `discharge_status`.** This is the default.  Expired patients (pink) are
  scattered throughout the map; they are not confined to one region, reflecting that
  high-severity physiology is distributed across different clinical presentations.
- **Color by `apachescore` (numeric).** The gradient reveals a severity gradient in the map;
  high-APACHE stays (yellow) concentrate in certain regions that overlap with areas where
  Expired patients are more common.
- **Color by `unit_type`.** Med-Surg ICU points dominate the map (they are the most common
  unit); CCU-CTICU and Neuro ICU cases show mild regional preferences, visible once you
  focus the view on those colors.
- **Color by `admit_dx_group`.** Cardiac, Sepsis/Infection, and Neurological cases show mild
  regional tendencies; the overlap is substantial because many physiology patterns span
  diagnosis categories.
- **Filter on `icu_los_days`.** Short stays (< 1 day) are often post-operative step-downs;
  drag the slider to 0–1 to focus on them and see how they distribute across unit types.
- **Filter on `age_yr`.** Drag the slider to > 70 to focus on older patients and check
  which diagnosis groups and unit types dominate at advanced age.
- **Hover a point.** The title shows the stay ID, unit type, and admission diagnosis.
  The card includes APACHE score and key lab values.
"""


def build() -> dict:
    return notebook(
        [
            md(_INTRO),
            code(_CELL_CONFIG),
            code(_CELL_IMPORTS),
            code(_CELL_PARSE),
            code(_CELL_LABS),
            code(_CELL_MERGE),
            code(_CELL_LOAD),
            md(HOW_TO_OPEN.format(var="eicu")),
            md(_THINGS),
        ]
    )
