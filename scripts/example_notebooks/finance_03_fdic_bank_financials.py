"""FDIC-insured bank financials: one row per institution, latest available quarter."""

PATH = "finance/03-fdic-bank-financials.ipynb"
ROW = (
    "FDIC-insured bank financials, latest quarter ([FDIC BankFind](https://banks.data.fdic.gov/))",
    "~4,300 × 34",
    "",
)

from example_notebooks.common import HOW_TO_OPEN, code, md, notebook

INTRO = """\
# FDIC bank financials (~4,300 institutions × 34 features)

One row per FDIC-insured institution for the most recently available quarterly \
Call Report period.  Ratio columns describe each bank's profitability, capital \
adequacy, asset quality, and funding mix.  Raw dollar amounts are log-transformed \
to remove the dominant size effect.  About 78 rows (~1.8 %) with null values in \
rate columns are excluded from the UMAP by the default "Drop rows" policy.

**Data source:** [FDIC BankFind Suite API](https://banks.data.fdic.gov/docs/) — \
`/banks/financials` (quarterly Call Report data) and `/banks/institutions` (charter \
metadata).  Both endpoints are free and in the public domain; see the \
[FDIC copyright notice](https://www.fdic.gov/policies/privacy/termsofuse.html).

**Terms of use:** FDIC data are in the public domain.  No registration required.

**Download:** <1 MB; completes in a few seconds.  Results are cached in \
`~/.cache/positron-atlas/datasets/fdic/`.

**Key columns**
- `name` — institution name (hover title)
- `url` — FDIC BankFind page for the institution (hover link)
- `specialization` — FDIC specialization group: *Commercial Lending*, \
*Mortgage Lending*, *Agricultural*, *Credit Card*, etc.  This is the \
recommended color column.
- `log_total_assets` — log₁₀ of total assets (thousands USD); separates \
community banks from regionals and megabanks on the map
- Profitability: `roa`, `roe`, `net_interest_margin`, `efficiency_ratio`
- Capital: `tier1_leverage_pct`, `tier1_rwa_pct`, `total_capital_rwa_pct`
- Asset quality: `noncurrent_loans_pct`, `net_chargeoff_pct`, \
`loan_loss_coverage`
- Funding: `loan_deposit_ratio`, `core_deposit_pct`, `nonint_deposit_pct`
"""

CELL_IMPORTS = """\
import json
import math
import time
import urllib.error
import urllib.request
from pathlib import Path

import numpy as np
import polars as pl

CACHE = Path.home() / ".cache" / "positron-atlas" / "datasets" / "fdic"
CACHE.mkdir(parents=True, exist_ok=True)

FINANCIALS_CACHE = CACHE / "financials.json"
INSTITUTIONS_CACHE = CACHE / "institutions.json"
PARQUET_PATH = CACHE / "fdic.parquet"

API_BASE = "https://api.fdic.gov/banks"

# Fields to request from the financials endpoint.
# All ratio/rate fields are reported as percentages by FDIC (0-100 scale).
FIN_FIELDS = ",".join([
    "CERT", "REPDTE", "ASSET", "LNLSNET", "SC", "EQ", "DEP",
    "COREDEP", "DEPNIDOM", "DEPUNINS",
    # Profitability
    "ROA", "ROE", "ROAPTX", "NIMY", "EEFFR", "NOIJY",
    "INTINCY", "NONIIAY", "NONIXAY", "ERNASTR",
    # Capital adequacy
    "IDT1CER", "IDT1RWAJR", "RBCRWAJ", "EQV",
    # Loans and deposits
    "LNLSDEPR", "LNATRESR",
    # Asset quality: overall
    "NPERFV", "NTLNLSR", "LNRESNCR", "ELNANTR", "NCLNLSR",
    # Asset quality: net charge-off rates by loan type
    "NTCOMRER", "NTREMULR", "NTRERESR", "NTALLOTHR",
    # Asset quality: noncurrent rates by real-estate type
    "NCRECONR", "NCREMULR", "NCRERESR", "NCRER",
    # Other
    "CBLRIND",
])

# Fields to request from the institutions endpoint.
INST_FIELDS = "CERT,NAME,CITY,STALP,BKCLASS,REGAGNT,SPECGRPN,ACTIVE"


def _get_json(url: str) -> dict:
    # Fetch a JSON URL with retries.
    req = urllib.request.Request(url, headers={"Accept": "application/json"})
    for attempt in range(5):
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                return json.loads(resp.read())
        except (urllib.error.URLError, OSError) as exc:
            wait = 2 ** attempt
            print(f"  Retry {attempt + 1}/5 after {wait}s ({exc})")
            time.sleep(wait)
    raise RuntimeError("API unavailable after 5 retries")


def _paginate(endpoint: str, fields: str, filters: str = "", limit: int = 5000) -> list[dict]:
    # Download all pages from an FDIC API endpoint; return list of data dicts.
    rows: list[dict] = []
    offset = 0
    while True:
        url = (
            f"{API_BASE}/{endpoint}"
            f"?fields={fields}"
            f"&limit={limit}"
            f"&offset={offset}"
            + (f"&filters={filters}" if filters else "")
        )
        data = _get_json(url)
        batch = [item["data"] for item in data.get("data", [])]
        rows.extend(batch)
        total = data["meta"]["total"]
        offset += limit
        if offset >= total:
            break
        print(f"  {endpoint}: {len(rows):,}/{total:,} records")
    return rows"""

CELL_LATEST_REPDTE = """\
# ── Find the latest available reporting quarter ───────────────────────────────
if PARQUET_PATH.exists():
    print("fdic.parquet already cached — skipping download")
    _latest_repdte = None
else:
    _probe = _get_json(
        f"{API_BASE}/financials"
        "?limit=1&sort_by=REPDTE&sort_order=DESC&fields=CERT,REPDTE"
    )
    _latest_repdte = _probe["data"][0]["data"]["REPDTE"]
    _total = _get_json(
        f"{API_BASE}/financials?filters=REPDTE%3A{_latest_repdte}&limit=1&fields=CERT"
    )["meta"]["total"]
    print(f"Latest reporting period: {_latest_repdte}  ({_total:,} institutions)")"""

CELL_DOWNLOAD = """\
# ── Download financials and institution metadata ───────────────────────────────
if PARQUET_PATH.exists():
    print("fdic.parquet already cached — loading")
else:
    _t0 = time.perf_counter()

    # 1. Financials (all institutions for the latest quarter)
    if FINANCIALS_CACHE.exists():
        print("Financials already cached")
        _fin_rows = json.loads(FINANCIALS_CACHE.read_text())
    else:
        print(f"Downloading financials for {_latest_repdte} ...")
        _fin_rows = _paginate(
            "financials",
            FIN_FIELDS,
            filters=f"REPDTE%3A{_latest_repdte}",
        )
        FINANCIALS_CACHE.write_text(json.dumps(_fin_rows))
        print(f"  Downloaded {len(_fin_rows):,} institution records in {time.perf_counter() - _t0:.0f}s")

    # 2. Institution metadata (name, charter, regulator, specialization)
    if INSTITUTIONS_CACHE.exists():
        print("Institutions already cached")
        _inst_rows = json.loads(INSTITUTIONS_CACHE.read_text())
    else:
        print("Downloading institution metadata ...")
        _inst_rows = _paginate("institutions", INST_FIELDS, filters="ACTIVE%3A1")
        INSTITUTIONS_CACHE.write_text(json.dumps(_inst_rows))
        print(f"  Downloaded {len(_inst_rows):,} institution records")

    print(f"Download complete in {time.perf_counter() - _t0:.0f}s")"""

CELL_BUILD = """\
# ── Build the polars DataFrame ────────────────────────────────────────────────
if PARQUET_PATH.exists():
    fdic = pl.read_parquet(PARQUET_PATH)
else:
    # Build institution lookup: CERT → metadata
    _inst_lu = {r["CERT"]: r for r in _inst_rows}

    # Readable charter class labels
    _bkclass_map = {
        "N":  "National bank (OCC)",
        "NM": "State bank (Fed member)",
        "NC": "State bank (non-member)",
        "OI": "Federal savings institution",
        "SB": "Savings bank, state",
        "SI": "Savings institution",
        "SL": "Savings institution, state",
        "SA": "Savings association",
        "SM": "State member bank",
    }

    # Specialization group ordering (most common first)
    _spec_order = [
        "Commercial Lending Specialization",
        "Mortgage Lending Specialization",
        "Agricultural Specialization",
        "Consumer Lending Specialization",
        "Credit Card Specialization",
        "International Specialization",
        "Other Specialized < $1 Billion",
        "Other Specialized > $1 Billion",
        "All Other Under $1 Billion",
        "All Other Over $1 Billion",
    ]

    _records: list[dict] = []
    for _r in _fin_rows:
        _cert = _r["CERT"]
        _inst = _inst_lu.get(_cert, {})
        _asset = _r.get("ASSET") or 0
        _dep   = _r.get("DEP") or 0
        _lnls  = _r.get("LNLSNET") or 0
        _spec  = _inst.get("SPECGRPN") or "Other Specialized < $1 Billion"
        _spec_clean = _spec.strip()

        _records.append({
            # Identifiers / text
            "cert":          _cert,
            "name":          (_inst.get("NAME") or f"CERT {_cert}").title(),
            "url":           f"https://banks.data.fdic.gov/bankfind-suite/bankfind/details/{_cert}",
            # Categoricals  — specialization first (Atlas colors by first low-cardinality cat)
            "specialization": _spec_clean if _spec_clean in _spec_order else "Other Specialized < $1 Billion",
            "charter_class": _bkclass_map.get(_inst.get("BKCLASS", ""), _inst.get("BKCLASS", "Unknown")),
            "regulator":     _inst.get("REGAGNT") or "Unknown",
            "state":         _inst.get("STALP") or "Unknown",
            "community_bank_leverage_ratio": "Yes" if _r.get("CBLRIND") == 1 else "No",
            # Size (log-transformed; ASSET is in thousands of USD)
            "log_total_assets": math.log10(_asset) if _asset > 0 else None,
            # Profitability
            "roa":                      _r.get("ROA"),
            "roe":                      _r.get("ROE"),
            "roa_pretax":               _r.get("ROAPTX"),
            "net_interest_margin":      _r.get("NIMY"),
            "efficiency_ratio":         _r.get("EEFFR"),
            "noninterest_income_assets": _r.get("NOIJY"),
            "interest_income_rate":     _r.get("INTINCY"),
            "noninterest_income_rate":  _r.get("NONIIAY"),
            "noninterest_expense_rate": _r.get("NONIXAY"),
            "earning_assets_pct":       _r.get("ERNASTR"),
            # Capital adequacy
            "tier1_leverage_pct":       _r.get("IDT1CER"),
            "tier1_rwa_pct":            _r.get("IDT1RWAJR"),
            "total_capital_rwa_pct":    _r.get("RBCRWAJ"),
            "equity_to_assets":         _r.get("EQV"),
            # Loans and deposits
            "loan_deposit_ratio":       _r.get("LNLSDEPR"),
            "re_loans_pct":             _r.get("LNATRESR"),
            "securities_to_assets":     (_r.get("SC") / _asset * 100) if _asset > 0 and _r.get("SC") is not None else None,
            # Deposit mix (computed)
            "nonint_deposit_pct":       (_r.get("DEPNIDOM") / _dep * 100) if _dep > 0 and _r.get("DEPNIDOM") is not None else None,
            "core_deposit_pct":         (_r.get("COREDEP") / _dep * 100) if _dep > 0 and _r.get("COREDEP") is not None else None,
            "uninsured_deposit_pct":    (_r.get("DEPUNINS") / _asset * 100) if _asset > 0 and _r.get("DEPUNINS") is not None else None,
            # Asset quality: overall
            "noncurrent_loans_pct":     _r.get("NPERFV"),
            "net_chargeoff_pct":        _r.get("NTLNLSR"),
            "loan_loss_coverage":       _r.get("LNRESNCR"),
            "noncurrent_to_equity":     _r.get("ELNANTR"),
            "noncurrent_all_pct":       _r.get("NCLNLSR"),
            # Asset quality: net charge-off rates by loan type
            "ci_chargeoff_rate":        _r.get("NTCOMRER"),
            "multifam_chargeoff_rate":  _r.get("NTREMULR"),
            "res_re_chargeoff_rate":    _r.get("NTRERESR"),
            "other_chargeoff_rate":     _r.get("NTALLOTHR"),
            # Asset quality: noncurrent rates by real-estate type
            "noncurrent_comm_re_pct":   _r.get("NCRECONR"),
            "noncurrent_multifam_pct":  _r.get("NCREMULR"),
            "noncurrent_res_re_pct":    _r.get("NCRERESR"),
            "noncurrent_all_re_pct":    _r.get("NCRER"),
        })

    _df = pl.DataFrame(_records)

    # Cast numeric columns to Float32; fill nulls in rate columns with 0
    # (null typically means no exposure in that loan category, not missing data).
    _rate_cols = [c for c in _df.columns if c not in (
        "cert", "name", "url", "specialization", "charter_class",
        "regulator", "state", "community_bank_leverage_ratio", "log_total_assets",
    )]
    _df = _df.with_columns([
        pl.col(c).cast(pl.Float32) for c in _rate_cols
    ]).with_columns([
        # Rate / charge-off fields: null means 0 exposure
        pl.col(c).fill_null(0.0)
        for c in [
            "ci_chargeoff_rate", "multifam_chargeoff_rate", "res_re_chargeoff_rate",
            "other_chargeoff_rate", "noncurrent_comm_re_pct", "noncurrent_multifam_pct",
            "noncurrent_res_re_pct", "noncurrent_all_re_pct", "noncurrent_to_equity",
        ]
    ])

    # Drop columns that are still >50 % null after fill
    _null_fracs = {c: _df[c].null_count() / len(_df) for c in _df.columns}
    _drop = [c for c, f in _null_fracs.items() if f > 0.5 and c not in (
        "cert", "name", "url", "specialization", "charter_class",
        "regulator", "state", "community_bank_leverage_ratio",
    )]
    if _drop:
        print(f"Dropping {len(_drop)} columns with >50% null: {_drop}")
        _df = _df.drop(_drop)

    # Cast categoricals; cast cert to String so it is not used as a UMAP feature
    _spec_cats = [s for s in _spec_order if s in _df["specialization"].unique().to_list()]
    _df = _df.with_columns([
        pl.col("cert").cast(pl.String),
        pl.col("specialization").cast(pl.Enum(_spec_cats)),
        pl.col("charter_class").cast(pl.Categorical),
        pl.col("regulator").cast(pl.Categorical),
        pl.col("state").cast(pl.Categorical),
        pl.col("community_bank_leverage_ratio").cast(pl.Enum(["Yes", "No"])),
    ])

    fdic = _df
    fdic.write_parquet(PARQUET_PATH)
    _size_kb = PARQUET_PATH.stat().st_size // 1024
    print(f"Saved fdic.parquet ({_size_kb:,} KB, {len(fdic):,} rows × {fdic.width} columns)")

fdic = pl.read_parquet(PARQUET_PATH)
fdic.shape"""

CELL_DESCRIBE = """\
# Quick look at the data
print(fdic.dtypes)
print()
print(fdic["specialization"].value_counts().sort("count", descending=True))"""

THINGS = """\
## Things to try

- **Color by `specialization`.** This is the default; it is the first \
low-cardinality categorical column.  Commercial-lending, mortgage, and \
agricultural banks separate into loosely distinct regions driven by their \
different loan mix and revenue structures.
- **Color by `log_total_assets`.** The map shows a size gradient: the largest \
banks (bright yellow) form a small group in the upper part of the map, while \
the main cloud of thousands of community banks (dark purple) fills the rest.  \
Hovering a yellow point typically reveals a large regional or national bank.
- **Histogram filter on `efficiency_ratio`.**  Banks above 90 % are barely \
profitable; set the slider maximum to 70 % to focus on the efficient core.
- **Histogram filter on `net_interest_margin`.**  Slide the range to compare \
high-NIM community lenders with the spread-compressed large banks.
- **Color by `noncurrent_loans_pct`** and use the histogram to isolate \
stressed banks (above 3 %).  High-stress banks form a loose concentration in \
the lower portion of the map, away from the commercial-lending core.
- **Search for a bank name** — for example, *Wells Fargo*, *JPMorgan*, or \
*Citibank* — to highlight where the megabanks sit relative to the main cloud.  \
Search is case-insensitive.
- **Hover a bank** and click the link to open its FDIC BankFind page with \
full financial history and enforcement actions.
- **Color by `regulator`** to compare OCC-supervised national banks with \
state-chartered banks supervised by the Fed or FDIC.
"""


def build() -> dict:
    """Generate the FDIC bank financials notebook."""
    return notebook(
        [
            md(INTRO),
            code(CELL_IMPORTS),
            code(CELL_LATEST_REPDTE),
            code(CELL_DOWNLOAD),
            code(CELL_BUILD),
            code(CELL_DESCRIBE),
            md(HOW_TO_OPEN.format(var="fdic")),
            md(THINGS),
        ]
    )
