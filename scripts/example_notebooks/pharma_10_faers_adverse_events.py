"""FDA Adverse Event Reporting System (FAERS) quarterly ASCII extracts — one row per drug."""

from example_notebooks.common import HOW_TO_OPEN, code, md, notebook

PATH = "pharma/10-faers-adverse-events.ipynb"
ROW = (
    "[FAERS Quarterly ASCII](https://fis.fda.gov/extensions/FPD-QDE-FAERS/FPD-QDE-FAERS.html) (FDA, public domain)",
    "~600 × 306",
    "",
)

_INTRO = """\
# FDA Adverse Event Reporting System (FAERS) — drugs by adverse-event profile (~600 × 306)

The [FDA Adverse Event Reporting System (FAERS)](https://fis.fda.gov/extensions/FPD-QDE-FAERS/FPD-QDE-FAERS.html)
is a spontaneous-reporting database of post-market safety signals.  Manufacturers, healthcare
providers, and patients submit reports of suspected drug adverse events.

Each **row** in this notebook is one **active-ingredient drug** (normalized `prod_ai` from the
DRUG table, primary suspect only).  Features are:

- **~300 MedDRA preferred-term columns** — for each top adverse event, the square-root of the
  proportion of that drug's reports mentioning it.  Taking the square root is a simple
  variance-stabilizing transform: it reduces the skew from common terms while preserving signal.
- **Outcome shares** — % of reports with death, hospitalization, or other serious outcomes.
- **Report demographics** — median patient age, % female, total report count.

Drugs with fewer than `MIN_REPORTS` reports are dropped; the resulting ~600 drugs
(exact count depends on `QUARTERS`, `SAMPLE`, and `MIN_REPORTS`) cluster by adverse-event
profile, not by chemical structure.  At the default settings (`SAMPLE=True`, two quarters,
`MIN_REPORTS=40`) this produces around 600 rows; set `SAMPLE=False` and raise `MIN_REPORTS`
to 200 for a full run over ~1,000 qualifying drugs.

A `drug_class` column is included for coloring and is derived from a **keyword/name-stem
heuristic**: it checks the drug's top FAERS indication for therapeutic-area keywords, then
falls back to pharmacological name-stem patterns (e.g., `-mab` → Biologics - antibody,
`-statin` → Cardiovascular).  Because FAERS indications are self-reported and noisy, this
classification is approximate and best used for exploration rather than definitive labeling.

**Data caveats (important):**
- These are *spontaneous* reports, not incidence rates.  A high report count reflects reporting
  intensity, not necessarily causal risk.
- Reports may be duplicates; the FDA deduplicates some but not all.
- Indication is self-reported and inconsistently coded.

**Terms of use / licence:** Public domain (US Government work).
Data source: FDA FAERS Quarterly ASCII Extracts.
<https://fis.fda.gov/extensions/FPD-QDE-FAERS/FPD-QDE-FAERS.html>

**Download:** approximately 70–80 MB per quarter (compressed); first-run parsing and
parquet caching takes 2–10 minutes depending on `SAMPLE` and number of `QUARTERS`.
"""

_CELL_CONFIG = """\
# ── Configuration ──────────────────────────────────────────────────────────────
# Which quarterly extracts to load.  Each is ~70–80 MB compressed.
QUARTERS = ["2024q3", "2024q4"]

# SAMPLE = True: keep one-in-five reports (20 %) for a faster first run (~2 min).
# SAMPLE = False: use all reports (~10 min for two quarters).
SAMPLE = True

MIN_REPORTS = 40    # minimum reports per drug to include; at SAMPLE=True (20 %) this
                    # corresponds to ~200 real reports; set to 200 when SAMPLE=False
N_TOP_PTS = 300     # number of MedDRA preferred terms to use as features
"""

_CELL_IMPORTS = """\
import urllib.request
import zipfile
from pathlib import Path

import numpy as np
import polars as pl

CACHE = Path.home() / ".cache" / "positron-atlas" / "datasets" / "faers"
PARQUET = CACHE / "faers_drugs.parquet"
CACHE.mkdir(parents=True, exist_ok=True)


def _quarter_suffix(q: str) -> str:
    return q[2:4] + "Q" + q[-1].upper()


def _download_quarter(q: str) -> Path:
    dest = CACHE / f"faers_ascii_{q}.zip"
    if not dest.exists():
        url = f"https://fis.fda.gov/content/Exports/faers_ascii_{q}.zip"
        print(f"Downloading {url} ...")
        tmp = dest.with_suffix(".zip.part")
        urllib.request.urlretrieve(url, tmp)
        tmp.rename(dest)
        print(f"  Saved {dest.stat().st_size / 1e6:.0f} MB")
    return dest


def _extract_table(zip_path: Path, table: str, q: str) -> Path:
    suffix = _quarter_suffix(q)
    dest = CACHE / f"{table}{suffix}.txt"
    if not dest.exists():
        with zipfile.ZipFile(zip_path) as zf:
            inner = None
            for name in zf.namelist():
                if name.upper() == f"ASCII/{table}{suffix}.TXT":
                    inner = name
                    break
            if inner is None:
                available = [n for n in zf.namelist() if n.endswith(".txt") or n.endswith(".TXT")]
                raise FileNotFoundError(
                    f"{table}{suffix}.txt not found in {zip_path.name}; "
                    f"available: {available}"
                )
            print(f"  Extracting {inner} from {zip_path.name} ...")
            with zf.open(inner) as src, open(dest, "wb") as dst:
                dst.write(src.read())
    return dest


# Download and extract required tables for each quarter.
_zip_paths = {}
for _q in QUARTERS:
    _zip_paths[_q] = _download_quarter(_q)

_txt_paths = {table: [] for table in ["DRUG", "REAC", "INDI", "OUTC", "DEMO"]}
for _q in QUARTERS:
    for _table in _txt_paths:
        _txt_paths[_table].append(_extract_table(_zip_paths[_q], _table, _q))

print("All tables extracted.")
"""

_CELL_PARSE = """\
# ── Load all tables and optionally sample to 20 % of reports ──────────────────
# Sampling strategy: keep primaryids where int(primaryid) % 5 == 0 (deterministic).

import time
_t0 = time.perf_counter()


def _read(paths: list, cols: list[str]) -> pl.DataFrame:
    frames = []
    for p in paths:
        df = pl.read_csv(
            p,
            separator="$",
            quote_char=None,
            columns=cols,
            infer_schema_length=0,
            ignore_errors=True,
        )
        frames.append(df)
    return pl.concat(frames, how="diagonal_relaxed")


# ── DRUG — primary suspects only ──────────────────────────────────────────────
drug_raw = _read(
    _txt_paths["DRUG"],
    ["primaryid", "role_cod", "prod_ai"],
).filter(pl.col("role_cod") == "PS")


def _norm_ai(ai: str) -> str:
    if not ai:
        return "UNKNOWN"
    # Combination drugs are separated by a backslash in prod_ai.
    parts = sorted(p.strip() for p in ai.upper().split("\\\\") if p.strip())
    return " + ".join(parts) if parts else "UNKNOWN"


drug_raw = drug_raw.with_columns([
    pl.col("prod_ai").map_elements(_norm_ai, return_dtype=pl.String).alias("drug"),
    pl.col("primaryid").cast(pl.Int64, strict=False),
]).drop_nulls(subset=["primaryid", "drug"])

if SAMPLE:
    drug_raw = drug_raw.filter(pl.col("primaryid").hash(seed=42) % 5 == 0)
    print(f"Sampled to {len(drug_raw):,} drug-report rows (~20 %)")

# Map primaryid -> drug name (keep first PS drug per report if duplicated).
pid_to_drug = (
    drug_raw
    .group_by("primaryid")
    .agg(pl.col("drug").first())
)
_pids = pid_to_drug.select("primaryid")
print(f"Unique reports: {len(_pids):,}, unique PS drugs: {drug_raw['drug'].n_unique():,}")

# ── Load other tables, filtered to sampled primaryids ─────────────────────────
reac = (
    _read(_txt_paths["REAC"], ["primaryid", "pt"])
    .with_columns(pl.col("primaryid").cast(pl.Int64, strict=False))
    .join(_pids, on="primaryid", how="semi")
)
indi = (
    _read(_txt_paths["INDI"], ["primaryid", "indi_drug_seq", "indi_pt"])
    .with_columns(pl.col("primaryid").cast(pl.Int64, strict=False))
    .join(_pids, on="primaryid", how="semi")
)
outc = (
    _read(_txt_paths["OUTC"], ["primaryid", "outc_cod"])
    .with_columns(pl.col("primaryid").cast(pl.Int64, strict=False))
    .join(_pids, on="primaryid", how="semi")
)
demo = (
    _read(_txt_paths["DEMO"], ["primaryid", "age", "age_cod", "sex"])
    .with_columns(pl.col("primaryid").cast(pl.Int64, strict=False))
    .join(_pids, on="primaryid", how="semi")
)

print(
    f"Loaded in {time.perf_counter() - _t0:.0f} s — "
    f"reac: {len(reac):,}, indi: {len(indi):,}, "
    f"outc: {len(outc):,}, demo: {len(demo):,}"
)
"""

_CELL_FEATURES = """\
# ── Build drug-level feature matrix ──────────────────────────────────────────
import re
import time
_t1 = time.perf_counter()

# Join reactions to drugs.
reac_drug = reac.join(pid_to_drug, on="primaryid", how="inner")

# Total reports per drug (count unique primaryids per drug).
drug_counts = (
    reac_drug.select(["primaryid", "drug"])
    .unique()
    .group_by("drug")
    .agg(pl.len().alias("report_count"))
)

# Keep drugs with enough reports.
qualifying = drug_counts.filter(pl.col("report_count") >= MIN_REPORTS)["drug"].to_list()
print(f"Qualifying drugs (>= {MIN_REPORTS} reports): {len(qualifying):,}")

reac_drug = reac_drug.filter(pl.col("drug").is_in(qualifying))

# Top MedDRA PTs by total occurrence.
top_pts = (
    reac_drug.group_by("pt")
    .agg(pl.len().alias("n"))
    .sort("n", descending=True)
    .head(N_TOP_PTS)["pt"]
    .to_list()
)

# Count (drug, pt) co-occurrences — unique per report to avoid double-counting.
pt_counts = (
    reac_drug.filter(pl.col("pt").is_in(top_pts))
    .select(["primaryid", "drug", "pt"])
    .unique()
    .group_by(["drug", "pt"])
    .agg(pl.len().alias("n_reports"))
)

# Pivot to drug x PT matrix.
pt_wide = (
    pt_counts
    .pivot(on="pt", index="drug", values="n_reports", aggregate_function="first")
    .fill_null(0)
    .join(drug_counts, on="drug", how="left")
)

# Compute sqrt(proportion) for each PT: sqrt(count / total_reports_for_drug).
pt_cols = [c for c in pt_wide.columns if c not in ("drug", "report_count")]
pt_wide = pt_wide.with_columns([
    (pl.col(c).cast(pl.Float32) / pl.col("report_count").cast(pl.Float32)).sqrt().alias(c)
    for c in pt_cols
])

# Rename PT columns to snake_case with pt_ prefix.
def _pt_col(pt: str) -> str:
    return "pt_" + re.sub(r"[^a-z0-9]+", "_", pt.lower()).strip("_")

pt_wide = pt_wide.rename({c: _pt_col(c) for c in pt_cols})
print(f"Feature matrix: {pt_wide.shape}, built in {time.perf_counter() - _t1:.0f} s")
"""

_CELL_META = """\
# ── Drug-level metadata: demographics and outcomes ────────────────────────────

pid_drug = pid_to_drug.filter(pl.col("drug").is_in(qualifying))

# ── Demographics ──────────────────────────────────────────────────────────────
demo_aged = demo.with_columns(
    pl.when(pl.col("age_cod") == "YR")
    .then(pl.col("age").cast(pl.Float32, strict=False))
    .when(pl.col("age_cod") == "MON")
    .then(pl.col("age").cast(pl.Float32, strict=False) / 12.0)
    .when(pl.col("age_cod") == "DEC")
    .then(pl.col("age").cast(pl.Float32, strict=False) * 10.0)
    .otherwise(None)
    .alias("age_yr")
)

demo_agg = (
    demo_aged
    .join(pid_drug, on="primaryid", how="inner")
    .group_by("drug")
    .agg([
        pl.col("age_yr")
        .filter(pl.col("age_yr").is_between(0, 120))
        .median()
        .cast(pl.Float32)
        .alias("median_age_yr"),
        (pl.col("sex") == "F").mean().cast(pl.Float32).alias("pct_female"),
    ])
)

# ── Outcome shares ─────────────────────────────────────────────────────────────
# For each report-drug pair, flag whether the report had a given outcome.
# Average across reports to get proportion.
outc_drug = (
    outc
    .join(pid_drug, on="primaryid", how="inner")
    .select(["primaryid", "drug", "outc_cod"])
    .unique()
)


def _outc_share(code: str, alias: str) -> pl.DataFrame:
    return (
        outc_drug
        .select(["primaryid", "drug"])
        .unique()
        .join(
            outc_drug.filter(pl.col("outc_cod") == code)
            .select(["primaryid"])
            .with_columns(pl.lit(True).alias("has_code"))
            .unique(),
            on="primaryid",
            how="left",
        )
        .with_columns(pl.col("has_code").fill_null(False).cast(pl.Float32))
        .group_by("drug")
        .agg(pl.col("has_code").mean().cast(pl.Float32).alias(alias))
    )


outc_de = _outc_share("DE", "pct_death")
outc_ho = _outc_share("HO", "pct_hospitalized")
outc_lt = _outc_share("LT", "pct_life_threatening")

# ── Top indication per drug ────────────────────────────────────────────────────
_UNKNOWN_INDI = {"product used for unknown indication", "unknown", ""}
top_indi = (
    indi
    .join(pid_drug, on="primaryid", how="inner")
    .filter(~pl.col("indi_pt").str.to_lowercase().is_in(_UNKNOWN_INDI))
    .drop_nulls(subset=["indi_pt"])
    .group_by(["drug", "indi_pt"])
    .agg(pl.len().alias("n"))
    .sort("n", descending=True)
    .unique("drug", keep="first")
    .select(["drug", "indi_pt"])
    .rename({"indi_pt": "top_indication"})
)

meta = (
    drug_counts.filter(pl.col("drug").is_in(qualifying))
    .join(demo_agg, on="drug", how="left")
    .join(outc_de, on="drug", how="left")
    .join(outc_ho, on="drug", how="left")
    .join(outc_lt, on="drug", how="left")
    .join(top_indi, on="drug", how="left")
)
print(f"meta: {meta.shape}")
"""

_CELL_CLASS = """\
# ── Drug class from name stems and indication keywords (heuristic) ────────────
# This is a two-pass heuristic: reliable name-stem patterns fire first (they are
# almost unambiguous regardless of indication), then indication keywords, then
# remaining stem fallbacks.  FAERS indications are noisy — the same drug can
# appear under many indications depending on the reporter — so name stems take
# priority for well-established pharmacological classes.

import re as _re

def _classify(drug: str, indication: str | None) -> str:
    t = (indication or "").lower()

    # Normalise the first ingredient for name-stem matching:
    # strip common salt/counter-ion suffixes and FDA biosimilar qualifiers.
    _SALT_RE = _re.compile(
        r"\\s+(sodium|calcium|mesylate|tosylate|hydrochloride|succinate|fumarate|"
        r"phosphate|sulfate|tartrate|maleate|acetate|citrate|nitrate|chloride|"
        r"magnesium|propanediol|dihydrate|trihydrate|monohydrate|hcl)$"
    )
    n = _SALT_RE.sub("", drug.lower().split("+")[0].strip().rstrip("- ")).strip()
    n = _re.sub(r"-[a-z]{4}$", "", n)   # strip FDA biosimilar suffix (-ekko, -jjmr …)

    # ── Priority name-stem checks (checked before indication) ─────────────────
    if n.endswith("mab"):
        return "Biologics - antibody"
    if n.endswith("cept"):
        return "Biologics - fusion protein"
    if n.endswith(("floxacin", "mycin", "micin", "cillin", "cycline")):
        return "Anti-infective"
    if n.endswith("vir"):
        return "Anti-infective"
    if n.endswith("prazole"):
        return "GI"
    if n.endswith("statin"):
        return "Cardiovascular"
    if n.endswith(("azepam", "azolam", "olam")):
        return "Psychiatry/CNS"
    # Opioid / strong analgesic name heuristic.
    _OPIOIDS = {"morphine", "oxycodone", "hydrocodone", "hydromorphone",
                "fentanyl", "codeine", "tramadol", "buprenorphine", "methadone"}
    if any(op in n for op in _OPIOIDS):
        return "Pain"

    # ── Indication-keyword checks ─────────────────────────────────────────────
    if any(w in t for w in [
        "cancer", "carcinoma", "lymphoma", "leukemia", "leukaemia",
        "neoplasm", "tumour", "tumor", "myeloma", "sarcoma", "melanoma",
        "malignant", "oncology",
    ]):
        return "Oncology"
    if any(w in t for w in [
        "hypertension", "heart failure", "atrial fibril", "coronary",
        "angina", "dyslipid", "cholesterol", "hyperlipid", "myocardial",
        "arrhythmia", "thrombosis", "anticoagul",
    ]):
        return "Cardiovascular"
    if any(w in t for w in ["diabetes", "hyperglycaemia", "insulin", "obesity"]):
        return "Metabolic"
    if any(w in t for w in [
        "rheumatoid", "psoriasis", "crohn", "colitis", "inflammatory bowel",
        "lupus", "ankylosing", "autoimmune", "spondyl",
    ]):
        return "Immunology/Inflammation"
    if any(w in t for w in [
        "depression", "schizophrenia", "bipolar", "anxiety", "psychosis",
        "attention deficit", "adhd",
    ]):
        return "Psychiatry/CNS"
    if any(w in t for w in [
        "epilepsy", "seizure", "multiple sclerosis", "parkinson", "alzheimer",
        "neuropathy", "migraine",
    ]):
        return "Neurology"
    # Anti-infective is checked before Respiratory so "pulmonary tuberculosis"
    # and "pulmonary mucormycosis" are caught here rather than below.
    if any(w in t for w in [
        "hiv", "hepatitis", "infection", "bacterial", "viral",
        "antibiotic", "antimicrobial", "tuberculosis", "mycobacter",
        "fungal", "mycosis",
    ]):
        return "Anti-infective"
    if any(w in t for w in ["asthma", "pulmonary", "copd", "respiratory"]):
        return "Respiratory"
    if any(w in t for w in ["pain", "analgesic", "arthriti", "fibromyalgia"]):
        return "Pain"

    # ── Remaining name-stem fallbacks ─────────────────────────────────────────
    if n.endswith(("tinib", "ciclib", "rafenib", "nib")):
        return "Oncology"
    if n.endswith(("pril", "sartan", "olol")):
        return "Cardiovascular"
    return "Other"


_indications = meta["top_indication"].to_list() if "top_indication" in meta.columns else [None] * len(meta)
drug_classes = [_classify(d, i) for d, i in zip(meta["drug"].to_list(), _indications)]
meta = meta.with_columns(pl.Series("drug_class", drug_classes).cast(pl.Categorical))
meta["drug_class"].value_counts(sort=True)
"""

_CELL_BUILD = """\
# ── Assemble final DataFrame and cache ────────────────────────────────────────

faers = (
    meta
    .join(pt_wide.drop("report_count"), on="drug", how="left")
    .rename({"drug": "title"})
)

# Column order: title, drug_class (default color), metadata, then PT features.
_pt_feature_cols = [c for c in faers.columns if c.startswith("pt_")]
_meta_cols = [
    "title", "drug_class", "top_indication",
    "report_count", "median_age_yr", "pct_female",
    "pct_death", "pct_hospitalized", "pct_life_threatening",
]
_meta_cols = [c for c in _meta_cols if c in faers.columns]
faers = faers.select(_meta_cols + _pt_feature_cols)

# Impute missing values in numeric meta columns so Atlas's default "Drop rows"
# policy does not silently discard ~18 drugs with no demographic data.
# median_age_yr / pct_female are null when no reports had a parseable age/sex;
# outcome shares are null when a drug appears in no outcome-linked reports.
_IMPUTE = {
    "median_age_yr": faers["median_age_yr"].drop_nulls().median(),
    "pct_female":    faers["pct_female"].drop_nulls().median(),
    "pct_death":     0.0,
    "pct_hospitalized":    0.0,
    "pct_life_threatening": 0.0,
}
faers = faers.with_columns([
    pl.col(c).fill_null(float(v))
    for c, v in _IMPUTE.items()
    if c in faers.columns and faers[c].null_count() > 0
])
_remaining_nulls = sum(faers[c].null_count() for c in faers.columns if c != "top_indication")
print(f"Remaining nulls (excluding top_indication): {_remaining_nulls}")

faers.write_parquet(PARQUET)
print(f"Saved {PARQUET.name}: {faers.shape}")
faers.shape
"""

_CELL_LOAD = """\
import polars as pl
from pathlib import Path

PARQUET = Path.home() / ".cache" / "positron-atlas" / "datasets" / "faers" / "faers_drugs.parquet"
faers = pl.read_parquet(PARQUET)
faers.shape
"""

_CAVEATS = """\
> **FAERS caveats:** These are spontaneous reports, not incidence rates.
> A high proportion for an adverse event reflects reporting intensity and patterns,
> not necessarily causality or true patient risk.  Duplicate reports are possible.
> Use this data for hypothesis generation, not regulatory conclusions.
"""

_THINGS = """\
## Things to try

- **Color by `drug_class`.** This is the default.  Oncology and Biologics — antibody
  drugs tend to form loose regional groupings, driven by their distinct adverse-event
  profiles (immune-related effects, infusion reactions).  Cardiovascular and metabolic
  drugs occupy different areas.
- **Search for a drug by name.** Type an active ingredient (e.g. "PEMBROLIZUMAB" or
  "ADALIMUMAB") into the search box to highlight and locate it on the map.
- **Hover a point.** The title is the active ingredient; the card shows report count,
  median patient age, % female, and % with serious outcomes.
- **Filter on `pct_death`.** Drag the histogram to > 0.1 to focus on drugs with the
  highest fatal-outcome proportion and see how they distribute across drug classes.
- **Filter on `report_count`.** Slide to > 500 to highlight the most-reported drugs.
  Well-known agents with large safety databases stand out as larger, prominent points.
- **Color by `pct_hospitalized` (numeric).** The gradient overlays hospitalization rates
  on the map layout; regions with high hospitalization tend to differ from those with
  high death rates.
- **Turn on cluster labels.** Auto-labeling names the dense islands by their most common
  drug-class term, making the map self-annotating.
"""


def build() -> dict:
    return notebook(
        [
            md(_INTRO),
            code(_CELL_CONFIG),
            code(_CELL_IMPORTS),
            code(_CELL_PARSE),
            code(_CELL_FEATURES),
            code(_CELL_META),
            code(_CELL_CLASS),
            code(_CELL_BUILD),
            code(_CELL_LOAD),
            md(HOW_TO_OPEN.format(var="faers")),
            md(_CAVEATS),
            md(_THINGS),
        ]
    )
