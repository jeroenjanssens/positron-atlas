"""FRED-MD monthly macroeconomic database: one row per month, ~125 series."""

PATH = "finance/06-fred-md-macro.ipynb"
ROW = (
    "FRED-MD monthly macro database ([St. Louis Fed](https://www.stlouisfed.org/research/economists/mccracken/fred-databases))",
    "~815 × 126",
    "",
)

from example_notebooks.common import HOW_TO_OPEN, code, md, notebook

INTRO = """\
# FRED-MD monthly macroeconomic database (~815 months × 126 features)

Each row is one calendar month (January 1959 to present), described by \
~126 US macroeconomic time series from the \
[FRED-MD database](https://www.stlouisfed.org/research/economists/mccracken/fred-databases) \
(McCracken and Ng, 2016).  Series cover output, employment, housing, \
consumption, money and credit, interest rates, prices, and equity markets.

Each series is transformed to stationarity according to its FRED-MD \
transformation code (level, first difference, log, log-first-difference, etc.) \
and then standardized (z-scored).  Series that begin after January 1959 (e.g. \
VIX starts in 1990) or that have a leading NaN from first-differencing are \
imputed as 0 in the standardized space (= the cross-series mean), so all 800+ \
months are retained.  UMAP maps the resulting matrix; months from similar \
economic regimes land near each other.

**Data source:** FRED-MD, St. Louis Federal Reserve Bank.  The database is \
downloaded from the official page at \
<https://www.stlouisfed.org/research/economists/mccracken/fred-databases>.  \
The latest monthly vintage is used.

**Terms of use / licence:** FRED-MD is made available by the Federal Reserve \
Bank of St. Louis for research purposes.  It incorporates data sourced from \
various federal statistical agencies, some of which may carry copyright.  \
Commercial redistribution may require additional permissions; always consult \
the current \
[FRED-MD terms](https://www.stlouisfed.org/research/economists/mccracken/fred-databases).  \
The transformation methodology and documentation are described in: McCracken, \
Michael W., and Serena Ng (2016), "FRED-MD: A Monthly Database for \
Macroeconomic Research," *Journal of Business & Economic Statistics*, 34(4).

**Download:** one CSV file, ~1 MB.  Results are cached in \
`~/.cache/positron-atlas/datasets/fred-md/`.

**Key columns**
- `date` — calendar month
- `recession` — NBER recession indicator (peak to trough, inclusive), \
hard-coded from \
[NBER Business Cycle Dating Committee](https://www.nber.org/research/business-cycle-dating)
- `era` — broad macro regime (Great Inflation, Great Moderation, etc.)
- `decade` — 1960s, 1970s, …
- `track_id` — constant `"economy"` (see *Things to try* for the Tracks feature)
- `f_*` — 128 standardized transformed series (feature columns)

A second DataFrame `fredmd_t` has one row per series (~126 rows × ~815 \
monthly values as features), colored by FRED-MD category group.
"""

CELL_IMPORTS = """\
import re
import time
import urllib.request
from pathlib import Path

import numpy as np
import polars as pl

CACHE = Path.home() / ".cache" / "positron-atlas" / "datasets" / "fred-md"
CACHE.mkdir(parents=True, exist_ok=True)

RAW_CSV = CACHE / "fred-md.csv"
PARQUET = CACHE / "fred-md.parquet"
PARQUET_T = CACHE / "fred-md-transposed.parquet"

# FRED-MD is served from the St. Louis Fed research page.
# We discover the latest vintage URL dynamically.
_FREDMD_PAGE = (
    "https://www.stlouisfed.org/research/economists/mccracken/fred-databases"
)


def _find_latest_csv_url() -> str:
    # Scrape the FRED-MD page for the latest monthly CSV URL.
    req = urllib.request.Request(
        _FREDMD_PAGE,
        headers={"User-Agent": "python/urllib positron-atlas"},
    )
    with urllib.request.urlopen(req, timeout=30) as resp:
        html = resp.read().decode("utf-8", errors="replace")
    # Links look like: href="/-/media/.../fred-md/monthly/2026-11-md.csv"
    # Use a simple string search to avoid quoting issues with re patterns.
    marker = "fred-md/monthly/"
    pos = html.find(marker)
    if pos < 0:
        raise RuntimeError("Could not find FRED-MD CSV link on the page.")
    start = html.rfind('href="', 0, pos) + 6  # skip past href="
    end = html.find('"', start)
    path = html[start:end]
    if not path.endswith(".csv"):
        raise RuntimeError(f"Unexpected FRED-MD path: {path!r}")
    return "https://www.stlouisfed.org" + path


def _download(url: str, path: Path) -> Path:
    # Download url to path atomically; skip if path already exists.
    if path.exists():
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".part")
    req = urllib.request.Request(
        url, headers={"User-Agent": "python/urllib positron-atlas"}
    )
    print(f"Downloading {url} ...")
    urllib.request.urlretrieve(url, tmp)
    tmp.rename(path)
    return path"""

CELL_DOWNLOAD = """\
# ── Download the latest FRED-MD vintage ───────────────────────────────────────
if PARQUET.exists():
    print("fred-md.parquet already cached — skipping download")
elif RAW_CSV.exists():
    print(f"CSV already cached ({RAW_CSV.stat().st_size // 1024} KB)")
else:
    _t0 = time.perf_counter()
    _csv_url = _find_latest_csv_url()
    print(f"Latest FRED-MD vintage: {_csv_url.split('/')[-1]}")
    _download(_csv_url, RAW_CSV)
    print(f"Downloaded in {time.perf_counter() - _t0:.1f}s ({RAW_CSV.stat().st_size // 1024} KB)")"""

CELL_TRANSFORM = """\
# ── Apply FRED-MD transformation codes ────────────────────────────────────────
# The first row of the CSV is the series header; the second row is transformation
# codes (tcode 1–7); data rows follow starting from row 3.
#
# Transformation codes (McCracken & Ng 2016, Table 1):
#   1 = level (no change)
#   2 = first difference  Δx_t = x_t − x_{t−1}
#   3 = second difference  Δ²x_t
#   4 = log(x_t)
#   5 = log first difference  Δln(x_t)
#   6 = log second difference  Δ²ln(x_t)
#   7 = exact percent change  (x_t − x_{t−1}) / |x_{t−1}|

if PARQUET.exists() and PARQUET_T.exists():
    print("Parquet files already cached — loading")
else:
    _t0 = time.perf_counter()
    _raw_text = RAW_CSV.read_bytes().decode("utf-8", errors="replace")
    _lines = _raw_text.splitlines()

    # Row 0: "sasdate,RPI,W875RX1,..."
    _header = _lines[0].split(",")          # ['sasdate', 'RPI', 'W875RX1', ...]
    # Row 1: "Transform:,5,5,5,..."
    _tcode_row = _lines[1].split(",")       # ['Transform:', '5', '5', ...]
    _tcodes = [int(t) if t.strip().lstrip("-").isdigit() else 1
               for t in _tcode_row[1:]]     # skip 'Transform:' label

    _series_names = _header[1:]             # skip 'sasdate'

    # Data rows (row 2 onwards)
    _data_lines = _lines[2:]

    _dates: list[str] = []
    _raw_matrix: list[list[float | None]] = []
    for _line in _data_lines:
        if not _line.strip():
            continue
        _parts = _line.split(",")
        _dates.append(_parts[0])
        _vals: list[float | None] = []
        for _v in _parts[1:len(_series_names) + 1]:
            _v = _v.strip()
            try:
                _vals.append(float(_v))
            except ValueError:
                _vals.append(None)
        _raw_matrix.append(_vals)

    n_rows = len(_raw_matrix)
    n_cols = len(_series_names)
    print(f"Loaded {n_rows} months × {n_cols} series")

    # Build float64 array; None → NaN
    _arr = np.full((n_rows, n_cols), np.nan, dtype=np.float64)
    for _i, _row in enumerate(_raw_matrix):
        for _j, _v in enumerate(_row):
            if _v is not None:
                _arr[_i, _j] = _v

    def _apply_tcode(col: np.ndarray, tc: int) -> np.ndarray:
        out = np.full_like(col, np.nan, dtype=np.float64)
        if tc == 1:
            out[:] = col
        elif tc == 2:
            out[1:] = np.diff(col)
        elif tc == 3:
            out[2:] = np.diff(col, n=2)
        elif tc == 4:
            with np.errstate(invalid="ignore"):
                out[:] = np.where(col > 0, np.log(col), np.nan)
        elif tc == 5:
            _lc = np.where(col > 0, np.log(col), np.nan)
            out[1:] = np.diff(_lc)
        elif tc == 6:
            _lc = np.where(col > 0, np.log(col), np.nan)
            out[2:] = np.diff(_lc, n=2)
        elif tc == 7:
            with np.errstate(divide="ignore", invalid="ignore"):
                out[1:] = np.where(
                    np.abs(col[:-1]) > 1e-12,
                    (col[1:] - col[:-1]) / np.abs(col[:-1]),
                    np.nan,
                )
        else:
            out[:] = col
        return out

    _trans = np.empty_like(_arr)
    for _j, _tc in enumerate(_tcodes):
        _trans[:, _j] = _apply_tcode(_arr[:, _j], _tc)

    # Standardize (z-score) each series; skip columns that are all NaN.
    _means = np.nanmean(_trans, axis=0)
    _stds  = np.nanstd(_trans, axis=0)
    _stds  = np.where(_stds < 1e-12, 1.0, _stds)
    _std_trans = (_trans - _means) / _stds

    # Impute remaining NaN with 0 (= the cross-series mean in z-score space).
    # Many series were added after 1959 (e.g. VIX starts 1990), and first-
    # differenced series always have one leading NaN.  Without imputation,
    # Atlas's default "Drop rows" policy would discard the pre-1983 period
    # entirely (~50% of months).  Replacing with 0 means "no departure from
    # the historical average" — a neutral, information-preserving choice.
    _std_trans = np.nan_to_num(_std_trans, nan=0.0)

    # Rename series with safe column names (replace & and spaces)
    _safe_names = [n.replace("&", "and").replace(" ", "_") for n in _series_names]
    _feature_cols = [f"f_{n}" for n in _safe_names]

    print(f"Transformed and standardized in {time.perf_counter() - _t0:.1f}s")"""

CELL_BUILD = """\
# ── Build main DataFrame: one row per month ────────────────────────────────────
# NBER US recession peak/trough dates (peak = first month of recession,
# trough = last month of recession, inclusive).
# Source: NBER Business Cycle Dating Committee,
#   https://www.nber.org/research/business-cycle-dating  (accessed 2026-12)
_RECESSIONS = [
    # (peak_year, peak_month, trough_year, trough_month)
    (1960, 4,  1961, 2),
    (1969, 12, 1970, 11),
    (1973, 11, 1975, 3),
    (1980, 1,  1980, 7),
    (1981, 7,  1982, 11),
    (1990, 7,  1991, 3),
    (2001, 3,  2001, 11),
    (2007, 12, 2009, 6),
    (2020, 2,  2020, 4),
]

# Broad macro eras
_ERAS = [
    # (start_year, start_month, end_year, end_month, name)
    (1959,  1, 1972, 12, "Bretton Woods (1959–72)"),
    (1973,  1, 1979, 12, "Great Inflation (1973–79)"),
    (1980,  1, 1982, 12, "Volcker Disinflation (1980–82)"),
    (1983,  1, 2006, 12, "Great Moderation (1983–2006)"),
    (2007,  1, 2009, 12, "Global Financial Crisis (2007–09)"),
    (2010,  1, 2019, 12, "Post-Crisis Recovery (2010–19)"),
    (2020,  1, 2021, 12, "COVID-19 (2020–21)"),
    (2022,  1, 9999, 12, "Post-COVID (2022–)"),
]
_ERA_LABELS = [e[4] for e in _ERAS]

def _in_recession(year: int, month: int) -> bool:
    for py, pm, ty, tm in _RECESSIONS:
        p_abs = py * 12 + pm
        t_abs = ty * 12 + tm
        d_abs = year * 12 + month
        if p_abs <= d_abs <= t_abs:
            return True
    return False

def _era(year: int, month: int) -> str:
    for sy, sm, ey, em, label in _ERAS:
        s_abs = sy * 12 + sm
        e_abs = ey * 12 + em
        d_abs = year * 12 + month
        if s_abs <= d_abs <= e_abs:
            return label
    return "Post-COVID (2022–)"

if PARQUET.exists():
    print("fred-md.parquet already cached — loading")
else:
    # Parse dates: format "1/1/1959" → (year, month)
    _parsed_dates = []
    for _d in _dates:
        _parts = _d.strip().split("/")
        _m, _dy, _y = int(_parts[0]), int(_parts[1]), int(_parts[2])
        _parsed_dates.append((_y, _m))

    _recession_col = ["Yes" if _in_recession(y, m) else "No" for y, m in _parsed_dates]
    _era_col       = [_era(y, m) for y, m in _parsed_dates]
    _decade_col    = [f"{(y // 10) * 10}s" for y, m in _parsed_dates]

    # Feature DataFrame (cast to Float32; NaN was already imputed as 0 above)
    _feat_df = pl.from_numpy(
        _std_trans.astype(np.float32),
        schema=_feature_cols,
        orient="row",
    )

    # Drop feature columns with >70 % null (series added/removed over time)
    _null_fracs = {c: _feat_df[c].null_count() / len(_feat_df) for c in _feat_df.columns}
    _drop_feat = [c for c, f in _null_fracs.items() if f > 0.70]
    if _drop_feat:
        print(f"Dropping {len(_drop_feat)} sparse series (>70% null): {_drop_feat[:5]} ...")
        _feat_df = _feat_df.drop(_drop_feat)

    _used_cols = _feat_df.columns

    _meta_df = pl.DataFrame({
        "date":       pl.Series(_dates).str.strptime(pl.Date, format="%m/%d/%Y"),
        "recession":  pl.Series(_recession_col, dtype=pl.Enum(["No", "Yes"])),
        "era":        pl.Series(_era_col, dtype=pl.Enum(_ERA_LABELS)),
        "decade":     pl.Series(_decade_col, dtype=pl.Categorical),
        "track_id":   pl.Series(["economy"] * len(_dates), dtype=pl.Categorical),
    })

    fredmd = _meta_df.hstack(_feat_df)
    fredmd.write_parquet(PARQUET)
    print(f"Saved fred-md.parquet ({PARQUET.stat().st_size // 1024} KB, {len(fredmd):,} rows × {fredmd.width} cols)")

fredmd = pl.read_parquet(PARQUET)
fredmd.shape"""

CELL_TRANSPOSED = """\
# ── Build transposed DataFrame: one row per series ────────────────────────────
# Rows: each of the ~125 FRED-MD series.
# Features: the ~800 standardized monthly values (already in fredmd above).
# Color column: FRED-MD category group.
#
# Groups follow McCracken & Ng (2016) Table A1 ordering.
_SERIES_GROUPS = {
    # Group 1: Output and income
    "RPI": "Output and income", "W875RX1": "Output and income",
    "DPCERA3M086SBEA": "Output and income", "CMRMTSPLx": "Output and income",
    "RETAILx": "Output and income", "INDPRO": "Output and income",
    "IPFPNSS": "Output and income", "IPFINAL": "Output and income",
    "IPCONGD": "Output and income", "IPDCONGD": "Output and income",
    "IPNCONGD": "Output and income", "IPBUSEQ": "Output and income",
    "IPMAT": "Output and income", "IPDMAT": "Output and income",
    "IPNMAT": "Output and income", "IPMANSICS": "Output and income",
    "IPB51222S": "Output and income", "IPFUELS": "Output and income",
    "CUMFNS": "Output and income",
    # Group 2: Labor market
    "HWI": "Labor market", "HWIURATIO": "Labor market",
    "CLF16OV": "Labor market", "CE16OV": "Labor market",
    "UNRATE": "Labor market", "UEMPMEAN": "Labor market",
    "UEMPLT5": "Labor market", "UEMP5TO14": "Labor market",
    "UEMP15OV": "Labor market", "UEMP15T26": "Labor market",
    "UEMP27OV": "Labor market", "CLAIMSx": "Labor market",
    "PAYEMS": "Labor market", "USGOOD": "Labor market",
    "CES1021000001": "Labor market", "USCONS": "Labor market",
    "MANEMP": "Labor market", "DMANEMP": "Labor market",
    "NDMANEMP": "Labor market", "SRVPRD": "Labor market",
    "USTPU": "Labor market", "USWTRADE": "Labor market",
    "USTRADE": "Labor market", "USFIRE": "Labor market",
    "USGOVT": "Labor market", "CES0600000007": "Labor market",
    "AWOTMAN": "Labor market", "AWHMAN": "Labor market",
    # Group 3: Housing
    "HOUST": "Housing", "HOUSTNE": "Housing", "HOUSTMW": "Housing",
    "HOUSTS": "Housing", "HOUSTW": "Housing",
    "PERMIT": "Housing", "PERMITNE": "Housing", "PERMITMW": "Housing",
    "PERMITS": "Housing", "PERMITW": "Housing",
    # Group 4: Consumption, orders, inventories
    "ACOGNO": "Consumption / orders", "AMDMNOx": "Consumption / orders",
    "ANDENOx": "Consumption / orders", "AMDMUOx": "Consumption / orders",
    "BUSINVx": "Consumption / orders", "ISRATIOx": "Consumption / orders",
    # Group 5: Money and credit
    "M1SL": "Money and credit", "M2SL": "Money and credit",
    "M2REAL": "Money and credit", "BOGMBASE": "Money and credit",
    "TOTRESNS": "Money and credit", "NONBORRES": "Money and credit",
    "BUSLOANS": "Money and credit", "REALLN": "Money and credit",
    "NONREVSL": "Money and credit", "CONSPI": "Money and credit",
    "DTCOLNVHFNM": "Money and credit", "DTCTHFNM": "Money and credit",
    "INVEST": "Money and credit",
    # Group 6: Interest rates and exchange rates
    "FEDFUNDS": "Interest and exchange rates",
    "CP3Mx": "Interest and exchange rates",
    "TB3MS": "Interest and exchange rates", "TB6MS": "Interest and exchange rates",
    "GS1": "Interest and exchange rates", "GS5": "Interest and exchange rates",
    "GS10": "Interest and exchange rates",
    "AAA": "Interest and exchange rates", "BAA": "Interest and exchange rates",
    "COMPAPFFx": "Interest and exchange rates",
    "TB3SMFFM": "Interest and exchange rates", "TB6SMFFM": "Interest and exchange rates",
    "T1YFFM": "Interest and exchange rates", "T5YFFM": "Interest and exchange rates",
    "T10YFFM": "Interest and exchange rates",
    "AAAFFM": "Interest and exchange rates", "BAAFFM": "Interest and exchange rates",
    "TWEXAFEGSMTHx": "Interest and exchange rates",
    "EXSZUSx": "Interest and exchange rates", "EXJPUSx": "Interest and exchange rates",
    "EXUSUKx": "Interest and exchange rates", "EXCAUSx": "Interest and exchange rates",
    # Group 7: Prices
    "WPSFD49207": "Prices", "WPSFD49502": "Prices",
    "WPSID61": "Prices", "WPSID62": "Prices",
    "OILPRICEx": "Prices", "PPICMM": "Prices",
    "CPIAUCSL": "Prices", "CPIAPPSL": "Prices",
    "CPITRNSL": "Prices", "CPIMEDSL": "Prices",
    "CUSR0000SAC": "Prices", "CUSR0000SAD": "Prices",
    "CUSR0000SAS": "Prices", "CPIULFSL": "Prices",
    "CUSR0000SA0L2": "Prices", "CUSR0000SA0L5": "Prices",
    "PCEPI": "Prices",
    "DDURRG3M086SBEA": "Prices", "DNDGRG3M086SBEA": "Prices",
    "DSERRG3M086SBEA": "Prices",
    "CES0600000008": "Prices", "CES2000000008": "Prices",
    "CES3000000008": "Prices",
    # Group 8: Stock market / sentiment
    # Note: "S&P 500" etc. are sanitized to "SandP_500" in column names;
    # the lookup below reverses that (replace "_" with " " then "and" with "&").
    "S&P 500": "Stock market", "S&P div yield": "Stock market",
    "S&P PE ratio": "Stock market", "VIXCLSx": "Stock market",
    "UMCSENTx": "Stock market",
}
_GROUP_ORDER = [
    "Output and income", "Labor market", "Housing",
    "Consumption / orders", "Money and credit",
    "Interest and exchange rates", "Prices", "Stock market",
    "Other",  # catch-all for series not in the above groups
]

if PARQUET_T.exists():
    print("fred-md-transposed.parquet already cached — loading")
else:
    # Feature columns in fredmd are named "f_{safe_series_name}"
    _feat_cols_in = [c for c in fredmd.columns if c.startswith("f_")]
    # Map f_col_name → original series name
    _col_to_series = {c: c[2:].replace("_", " ").replace("and", "&") for c in _feat_cols_in}
    # Also try the underscore version for the _SERIES_GROUPS lookup
    _col_to_series_safe = {c: c[2:] for c in _feat_cols_in}

    _t_records = []
    for _fcol in _feat_cols_in:
        _safe_name = _col_to_series_safe[_fcol]  # e.g., "CPIAUCSL" or "S&P_500"
        _orig_name = _SERIES_GROUPS.get(_safe_name) or _SERIES_GROUPS.get(
            _safe_name.replace("_", " ").replace("and", "&"), "Other"
        )
        # Monthly values (the column of fredmd transposed as a row)
        _vals = fredmd[_fcol].to_list()
        _t_records.append({
            "series": _safe_name,
            "group":  _orig_name,
            **{f"m{_i:04d}": float(_v) if _v is not None else None for _i, _v in enumerate(_vals)},
        })

    _t_df = pl.DataFrame(_t_records)
    # Drop month columns that are all null
    _m_cols = [c for c in _t_df.columns if c.startswith("m")]
    _keep_m = [c for c in _m_cols if _t_df[c].null_count() < len(_t_df)]
    _t_df = _t_df.select(["series", "group"] + _keep_m)
    _t_df = _t_df.with_columns([
        pl.col("group").cast(pl.Enum(_GROUP_ORDER)),
    ])
    fredmd_t = _t_df
    fredmd_t.write_parquet(PARQUET_T)
    print(f"Saved fred-md-transposed.parquet ({PARQUET_T.stat().st_size // 1024} KB, {len(fredmd_t)} rows)")

fredmd_t = pl.read_parquet(PARQUET_T)
print("Main DataFrame:", fredmd.shape)
print("Transposed DataFrame:", fredmd_t.shape)"""

THINGS = """\
## Things to try

- **Color by `era`.**  Eight macroeconomic eras are all visible.  \
The Great Moderation (1983–2006) is the largest central cluster.  \
The COVID-19 months (2020–21) form a small but very distinct isolated \
cluster at the edge of the map.  The Bretton Woods (1959–72) and \
Great Inflation (1973–79) eras sit in a separate region from the Great \
Moderation, confirming that the post-1983 low-volatility regime is \
genuinely different in macro-space.  Post-COVID (2022–) months land \
between the Great Moderation and the GFC cluster, reflecting the \
post-pandemic tightening cycle.
- **Color by `recession`.**  Recession months (teal) are scattered \
throughout the map rather than tightly isolated — recessions occur across \
many different macro environments — but GFC months concentrate near the \
bottom of the map, away from the typical Great Moderation cloud.  \
The 1980–82 Volcker-era recessions appear in a region distinct from \
modern recessions.
- **Color by `decade`.**  Decades track the era structure closely but \
blur at the transitions: the early 1980s sit between the inflation cluster \
and the Great Moderation; the 2000s straddle the Great Moderation and \
GFC regions.
- **Tracks feature — draw the economic trajectory.**  \
In the **Tracks** section of the Atlas panel, set:
  - **Connect rows by** → `track_id` (every month shares the value \
`"economy"`)
  - **Order by** → `date`

  This draws a continuous line through all 800+ months in chronological \
order, tracing the US economy's path through macro-space.  The trajectory \
wanders through the Great Moderation, dips into the GFC cluster, recovers, \
then shoots out to the COVID outlier and returns.
- **Second DataFrame `fredmd_t` (one row per series).**  Open `fredmd_t` \
in Atlas and color by `group`.  Series in the same FRED-MD category \
(output, labor market, housing, prices, etc.) cluster together; long-run \
co-movement drives the layout.
- **Hover a month** to read the exact date, recession status, era, and \
the values of the dominant series in that month.
- **Histogram filter on `date`.**  Restrict to 2007–2012 to zoom in on \
the Global Financial Crisis: recession months cluster at the bottom of the \
filtered map.
"""


def build() -> dict:
    """Generate the FRED-MD macro notebook."""
    return notebook(
        [
            md(INTRO),
            code(CELL_IMPORTS),
            code(CELL_DOWNLOAD),
            code(CELL_TRANSFORM),
            code(CELL_BUILD),
            code(CELL_TRANSPOSED),
            md(HOW_TO_OPEN.format(var="fredmd")),
            md(THINGS),
        ]
    )
