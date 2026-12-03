"""TCGA BRCA RNA-seq — one row per tumor sample, columns = top variable gene expression values."""

from example_notebooks.common import HOW_TO_OPEN, code, md, notebook

PATH = "pharma/09-tcga-breast-cancer.ipynb"

ROW = (
    "TCGA breast cancer RNA-seq ([UCSC Xena](https://xenabrowser.net/datapages/?dataset=TCGA.BRCA.sampleMap%2FHiSeqV2))",
    "1,218 × 1,500",
    "",
)

INTRO = """\
# TCGA Breast Cancer RNA-seq (1,218 samples × 1,500 genes)

The [Cancer Genome Atlas (TCGA)](https://www.cancer.gov/tcga) BRCA cohort contains RNA-seq
expression profiles for over 1,000 breast tumor samples.  Each row in this map is one sample;
each feature column is the log2-normalized expression of one of the 1,500 most variably
expressed genes.

**What a row is:** a TCGA tumor (or matched normal) sample from the BRCA cohort.  Samples
are colored by **PAM50 molecular subtype** (Luminal A, Luminal B, HER2-enriched, Basal-like,
Normal-like) — the classification that stratifies breast cancer clinical trials and drives
treatment decisions such as HER2-targeted therapy (trastuzumab) for HER2+ and chemotherapy
for triple-negative (Basal) disease.

**Data source:** TCGA BRCA cohort via [UCSC Xena](https://xenabrowser.net/), hosted at
`tcga.xenahubs.net`:
- `TCGA.BRCA.sampleMap/HiSeqV2.gz` — IlluminaHiSeq gene expression (log2(x+1), ~64 MB)
- `TCGA.BRCA.sampleMap/BRCA_clinicalMatrix` — clinical annotations, ~1.7 MB

**Preprocessing:**
1. Load the full gene expression matrix (~20,500 genes × 1,218 samples) and transpose it
   to samples × genes.
2. Select the **1,500 most variable genes** by standard deviation across samples; this
   removes near-constant housekeeping genes that contribute noise to the UMAP.
3. Join with the clinical matrix on sample ID to obtain PAM50 subtype, ER/PR/HER2 status,
   vital status, and sample type (tumor vs normal).
4. No imputation is needed: the TCGA RNA-seq matrix has no missing values.
   No log-transform is applied because the data are already log2(x+1)-transformed.

**Terms of use:** TCGA open-access data are freely available without restriction for research
and commercial use; see the [TCGA data access policy](https://www.cancer.gov/about-nci/organization/ccg/research/structural-genomics/tcga/using-tcga/citing-tcga).
Cite the TCGA Network and UCSC Xena if you publish results.

**Download:** ~64 MB RNA-seq + ~1.7 MB clinical; first-run time roughly 1–3 minutes.
Cached as `tcga_brca.parquet` in `~/.cache/positron-atlas/datasets/tcga_brca/`.
"""

THINGS = """\
- **Color by `pam50_subtype`.**  This is the default.  The map shows excellent separation:
  the **Basal** (triple-negative) cluster sits completely apart from the Luminal subtypes
  in the upper left, confirming its very different transcriptional program.  **LumA** and
  **LumB** form a large overlapping mass, while **Normal-like** samples trail off in a
  separate elongated region at the bottom.
- **Color by `er_status`** to see that the Basal cluster is almost entirely ER-negative,
  while the Luminal region is ER-positive.  **HER2 status** highlights Her2-enriched samples
  scattered around the edges of the Luminal cloud.
- **Color by `sample_type`** to confirm that the Normal-like samples are largely
  normal-adjacent tissue rather than tumor — they cluster with the PAM50 Normal subtype.
- **Histogram filter on `ERBB2`** to find the high-HER2 samples and check whether they
  map to the HER2-enriched subtype.  Try `ESR1` (estrogen receptor) and `MKI67`
  (proliferation) for more biological contrasts.
- **Turn on cluster labels** to discover sub-structure within the Luminal cloud — higher
  grade (LumB) and lower grade (LumA) tend to occupy different regions.
- **Color by `vital_status`** to explore whether any subtypes show a survival signal in
  this cross-sectional cohort.
- **Add umap_x / umap_y** in the Export tab, then run:

  ```python
  tcga_brca.group_by("pam50_subtype").agg(pl.col("umap_x", "umap_y").mean()).sort("pam50_subtype")
  ```
"""

CELL_CONFIG = """\
# ── Configuration ──────────────────────────────────────────────────────────────
# SAMPLE = True: keep only 200 samples for a quick preview (seconds).
# SAMPLE = False: use all ~1,218 samples (default; ~1–3 min first run).
SAMPLE = False

RNASEQ_URL   = "https://tcga.xenahubs.net/download/TCGA.BRCA.sampleMap/HiSeqV2.gz"
CLINICAL_URL = "https://tcga.xenahubs.net/download/TCGA.BRCA.sampleMap/BRCA_clinicalMatrix"
N_TOP_GENES  = 1500    # most variable genes to keep
SAMPLE_N     = 200"""

CELL_IMPORTS = """\
import gzip
import io
import time
import urllib.request
from pathlib import Path

import numpy as np
import polars as pl

CACHE          = Path.home() / ".cache" / "positron-atlas" / "datasets" / "tcga_brca"
RNASEQ_PATH    = CACHE / "HiSeqV2.gz"
CLINICAL_PATH  = CACHE / "BRCA_clinicalMatrix"
BRCA_PATH      = CACHE / "tcga_brca.parquet"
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
# ── Phase 1: download RNA-seq and clinical files ───────────────────────────────
if BRCA_PATH.exists():
    print("tcga_brca.parquet already cached — skipping download")
else:
    _t0 = time.perf_counter()
    _download(RNASEQ_URL,   RNASEQ_PATH)
    _download(CLINICAL_URL, CLINICAL_PATH)
    print(f"Downloaded in {time.perf_counter() - _t0:.0f} s  "
          f"({RNASEQ_PATH.stat().st_size / 1e6:.0f} MB RNA-seq + "
          f"{CLINICAL_PATH.stat().st_size / 1e6:.1f} MB clinical)")"""

CELL_PHASE2 = """\
# ── Phase 2: parse, select top-variable genes, join clinical data ──────────────
if BRCA_PATH.exists():
    print("tcga_brca.parquet already cached — skipping Phase 2")
else:
    _t0 = time.perf_counter()
    print("Phase 2: loading RNA-seq matrix (genes × samples) ...")

    # Read the gzip TSV: rows = genes, columns = samples.
    # First row is a header with sample barcodes; first column is "sample" (gene names).
    with gzip.open(RNASEQ_PATH, "rt") as _fh:
        _header = _fh.readline().rstrip("\\n").split("\\t")   # ["sample", sample1, ...]
        _samples = _header[1:]                                 # sample barcodes

        _gene_names: list[str] = []
        _rows: list[list[float]] = []
        for _line in _fh:
            _parts = _line.rstrip("\\n").split("\\t")
            _gene_names.append(_parts[0])
            _rows.append([float(v) if v != "NA" else float("nan") for v in _parts[1:]])

    _mat = np.array(_rows, dtype=np.float32)   # (n_genes, n_samples)
    print(f"  Loaded {len(_gene_names):,} genes × {len(_samples):,} samples in {time.perf_counter() - _t0:.0f} s")

    # Select the N_TOP_GENES most variable genes (highest std across samples).
    _gene_std = _mat.std(axis=1)
    _top_idx  = np.argsort(_gene_std)[::-1][:N_TOP_GENES]
    _top_idx  = np.sort(_top_idx)   # keep genomic order for reproducibility
    _top_genes = [_gene_names[i] for i in _top_idx]
    _mat_top   = _mat[_top_idx, :].T.astype(np.float32)   # (n_samples, N_TOP_GENES)
    print(f"  Top {N_TOP_GENES} genes selected; matrix: {_mat_top.shape}")
    del _mat, _rows

    if SAMPLE:
        _idx_s    = np.random.default_rng(42).choice(len(_samples), SAMPLE_N, replace=False)
        _idx_s    = np.sort(_idx_s)
        _samples  = [_samples[i] for i in _idx_s]
        _mat_top  = _mat_top[_idx_s]
        print(f"  SAMPLE mode: {len(_samples)} samples")

    # Load clinical matrix (tab-separated, rows = samples, columns = clinical variables).
    _clin = pl.read_csv(
        CLINICAL_PATH,
        separator="\\t",
        infer_schema_length=0,   # read everything as str first
        null_values=["", "NA", "[Not Available]", "[Not Applicable]", "[Unknown]"],
    )

    # Rename columns to short snake_case equivalents.
    # Note: the clinical matrix also contains a bare "vital_status" column, so we
    # rename only the other columns and rely on the existing "vital_status" column.
    _rename_map = {
        "sampleID":                      "sample_id",
        "PAM50Call_RNAseq":              "pam50_subtype",
        "ER_Status_nature2012":          "er_status",
        "PR_Status_nature2012":          "pr_status",
        "HER2_Final_Status_nature2012":  "her2_status",
    }
    # Drop the _nature2012 vital_status to avoid a duplicate after renaming.
    if "Vital_Status_nature2012" in _clin.columns and "vital_status" in _clin.columns:
        _clin = _clin.drop("Vital_Status_nature2012")
    elif "Vital_Status_nature2012" in _clin.columns:
        _rename_map["Vital_Status_nature2012"] = "vital_status"
    _clin = _clin.rename({k: v for k, v in _rename_map.items() if k in _clin.columns})

    # Keep only the columns we want; drop duplicated sample rows.
    _keep_cols = ["sample_id", "pam50_subtype", "er_status", "pr_status",
                  "her2_status", "vital_status"]
    _clin = _clin.select([c for c in _keep_cols if c in _clin.columns]).unique("sample_id")

    # Determine sample type from barcode suffix (01 = primary tumor, 11 = normal).
    # TCGA barcodes: TCGA-XX-XXXX-XX  — last two digits of the third segment = sample type.
    _sample_type = [
        "Normal" if s.split("-")[3].startswith("1") else "Tumor"
        for s in _samples
    ]

    # Join RNA-seq samples with clinical data.
    _samples_df = pl.DataFrame({"sample_id": _samples, "sample_type": _sample_type})
    _joined = _samples_df.join(_clin, on="sample_id", how="left")

    PAM50_ORDER = ["LumA", "LumB", "Her2", "Basal", "Normal"]
    _pam50_raw  = _joined["pam50_subtype"].to_list() if "pam50_subtype" in _joined.columns else [""] * len(_samples)
    _er_raw     = _joined["er_status"].to_list()     if "er_status"     in _joined.columns else [""] * len(_samples)
    _pr_raw     = _joined["pr_status"].to_list()     if "pr_status"     in _joined.columns else [""] * len(_samples)
    _her2_raw   = _joined["her2_status"].to_list()   if "her2_status"   in _joined.columns else [""] * len(_samples)
    _vital_raw  = _joined["vital_status"].to_list()  if "vital_status"  in _joined.columns else [""] * len(_samples)
    _stype_raw  = _joined["sample_type"].to_list()

    # Build the final DataFrame.
    _gene_df = pl.DataFrame(
        {gene: _mat_top[:, i] for i, gene in enumerate(_top_genes)},
        schema={gene: pl.Float32 for gene in _top_genes},
    )
    tcga_brca = pl.DataFrame({
        "title":         _samples,
        "pam50_subtype": pl.Series(_pam50_raw, dtype=pl.Categorical),
        "er_status":     pl.Series(_er_raw,    dtype=pl.Categorical),
        "pr_status":     pl.Series(_pr_raw,    dtype=pl.Categorical),
        "her2_status":   pl.Series(_her2_raw,  dtype=pl.Categorical),
        "sample_type":   pl.Series(_stype_raw, dtype=pl.Categorical),
        "vital_status":  pl.Series(_vital_raw, dtype=pl.Categorical),
    }).hstack(_gene_df)

    tcga_brca.write_parquet(BRCA_PATH)
    print(
        f"Saved tcga_brca.parquet ({BRCA_PATH.stat().st_size / 1e6:.1f} MB, "
        f"{len(tcga_brca):,} samples × {len(_top_genes)} genes) "
        f"in {time.perf_counter() - _t0:.0f} s"
    )"""

CELL_LOAD = """\
tcga_brca = pl.read_parquet(BRCA_PATH)
tcga_brca.shape"""


def build() -> dict:
    """Generate the TCGA BRCA RNA-seq notebook."""
    return notebook(
        [
            md(INTRO),
            code(CELL_CONFIG),
            code(CELL_IMPORTS),
            code(CELL_PHASE1),
            code(CELL_PHASE2),
            code(CELL_LOAD),
            md(HOW_TO_OPEN.format(var="tcga_brca")),
            md(f"## Things to try\n\n{THINGS}"),
        ]
    )
