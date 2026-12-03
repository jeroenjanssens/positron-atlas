# Examples

Real high-dimensional datasets to explore with Positron Atlas, grouped by domain. Each notebook downloads its data once and caches it in `~/.cache/positron-atlas/datasets`.

## Basics

Classic machine-learning benchmarks: images, forest cover, particle physics.

| Notebook | Data | Rows × features | Needs |
|---|---|---|---|
| [01-mnist.ipynb](basics/01-mnist.ipynb) | Handwritten digits ([MNIST](https://yann.lecun.com/exdb/mnist/)) | 70,000 × 784 |  |
| [02-fashion-mnist.ipynb](basics/02-fashion-mnist.ipynb) | Clothing images ([Fashion-MNIST](https://github.com/zalandoresearch/fashion-mnist)) | 70,000 × 784 |  |
| [03-covertype.ipynb](basics/03-covertype.ipynb) | Forest cover types ([UCI Covertype](https://archive.ics.uci.edu/dataset/31/covertype)) | 581,012 × 10 |  |
| [04-higgs.ipynb](basics/04-higgs.ipynb) | Higgs boson search ([UCI HIGGS](https://archive.ics.uci.edu/dataset/280/higgs)) | 11,000,000 × 28 |  |

## Text

Text embedded with a small static embedding model.

| Notebook | Data | Rows × features | Needs |
|---|---|---|---|
| [01-wikipedia-titles.ipynb](text/01-wikipedia-titles.ipynb) | Wikipedia titles en+de+fr ([wikimedia/wikipedia](https://huggingface.co/datasets/wikimedia/wikipedia)) | 11.8 M × 64 | `wikipedia` |

## Pharma and life sciences

Clinical trials, patient-level clinical and lab data, drug sensitivity, gene expression, drug safety, chemical space and proteins.

| Notebook | Data | Rows × features | Needs |
|---|---|---|---|
| [01-clinical-trials.ipynb](pharma/01-clinical-trials.ipynb) | ClinicalTrials.gov studies ([ClinicalTrials.gov](https://clinicaltrials.gov/)) | ~612 k × 64 | `trials` |
| [02-chembl-chemical-space.ipynb](pharma/02-chembl-chemical-space.ipynb) | ChEMBL 37 chemical space ([ChEMBL](https://www.ebi.ac.uk/chembl/)) | 2.4 M × 64 | `chembl` |
| [03-uniprot-protein-embeddings.ipynb](pharma/03-uniprot-protein-embeddings.ipynb) | UniProt human proteome ProtT5 ([UniProt](https://www.uniprot.org/)) | ~20 k × 1024 | `uniprot` |
| [04-cdisc-pilot-study.ipynb](pharma/04-cdisc-pilot-study.ipynb) | CDISC pilot (Xanomeline Alzheimer trial) ([cdisc-org/sdtm-adam-pilot-project](https://github.com/cdisc-org/sdtm-adam-pilot-project)) | 254 × 25 |  |
| [05-eicu-icu-stays.ipynb](pharma/05-eicu-icu-stays.ipynb) | [eICU-CRD DEMO v2.0.1](https://physionet.org/content/eicu-crd-demo/2.0.1/) (PhysioNet, ODbL) | 2,520 × 65 |  |
| [06-nhanes-lab-panels.ipynb](pharma/06-nhanes-lab-panels.ipynb) | NHANES 2017–2018 adult lab panels ([CDC NHANES](https://www.cdc.gov/nchs/nhanes/)) | 5,533 × 24 |  |
| [07-gdsc-drug-sensitivity.ipynb](pharma/07-gdsc-drug-sensitivity.ipynb) | Cancer cell line drug sensitivity ([GDSC1](https://www.cancerrxgene.org/downloads/bulk_download)) | 891 × 324 |  |
| [08-prism-drug-repurposing.ipynb](pharma/08-prism-drug-repurposing.ipynb) | Broad PRISM cancer cell line drug screen ([DepMap/figshare 9393293](https://doi.org/10.6084/m9.figshare.9393293.v4)) | 4,517 drugs × 565 cell lines |  |
| [09-tcga-breast-cancer.ipynb](pharma/09-tcga-breast-cancer.ipynb) | TCGA breast cancer RNA-seq ([UCSC Xena](https://xenabrowser.net/datapages/?dataset=TCGA.BRCA.sampleMap%2FHiSeqV2)) | 1,218 × 1,500 |  |
| [10-faers-adverse-events.ipynb](pharma/10-faers-adverse-events.ipynb) | [FAERS Quarterly ASCII](https://fis.fda.gov/extensions/FPD-QDE-FAERS/FPD-QDE-FAERS.html) (FDA, public domain) | ~600 × 306 |  |
| [11-pharmaverse-adam.qmd](pharma/11-pharmaverse-adam.qmd) | CDISC pilot study in ADaM, from R ([pharmaverseadam](https://pharmaverse.github.io/pharmaverseadam/)): subjects and visits | 254 × 12 and 1,786 × 30 | R: pharmaverseadam, dplyr, tidyr |

## Banking, insurance and finance

Bankruptcy, bank financials, insurance, fraud and macroeconomics.

| Notebook | Data | Rows × features | Needs |
|---|---|---|---|
| [01-taiwan-bankruptcy.ipynb](finance/01-taiwan-bankruptcy.ipynb) | Taiwanese company bankruptcy ([UCI #572](https://archive.ics.uci.edu/dataset/572/taiwanese+bankruptcy+prediction)) | 6,819 × 95 |  |
| [02-polish-bankruptcy.ipynb](finance/02-polish-bankruptcy.ipynb) | Polish company bankruptcy ([UCI #365](https://archive.ics.uci.edu/dataset/365/polish+companies+bankruptcy+data)) | 43,405 × 64 |  |
| [03-fdic-bank-financials.ipynb](finance/03-fdic-bank-financials.ipynb) | FDIC-insured bank financials, latest quarter ([FDIC BankFind](https://banks.data.fdic.gov/)) | ~4,300 × 34 |  |
| [04-porto-seguro-insurance.ipynb](finance/04-porto-seguro-insurance.ipynb) | Porto Seguro safe driver prediction ([OpenML #42742](https://www.openml.org/d/42742)) | 595,212 × 37 |  |
| [05-credit-card-fraud.ipynb](finance/05-credit-card-fraud.ipynb) | Credit card fraud detection ([OpenML #1597](https://www.openml.org/d/1597)) | 284,807 × 30 |  |
| [06-fred-md-macro.ipynb](finance/06-fred-md-macro.ipynb) | FRED-MD monthly macro database ([St. Louis Fed](https://www.stlouisfed.org/research/economists/mccracken/fred-databases)) | ~815 × 126 |  |

## Integrations

UMAP inside Polars and ggplot2, and Atlas's Python API.

| Notebook | Data | Rows × features | Needs |
|---|---|---|---|
| [01-polars-umap.ipynb](integrations/01-polars-umap.ipynb) | UMAP in Polars via [polars-umap](https://polars-umap.jeroenjanssens.com) | 70,000 × 784 | `exact` |
| [02-python-api.ipynb](integrations/02-python-api.ipynb) | Drive an Atlas panel from a notebook cell with the Python API |  |  |
| [03-ggumap.qmd](integrations/03-ggumap.qmd) | UMAP inside ggplot2 via [ggumap](https://ggumap.jeroenjanssens.com) (R, Quarto) | 70,000 × 784 | R: ggumap |

## R examples

Two built-in R examples are available from **Atlas: Open example…** when an R session is active:

| Example | Data | Rows × features | Requires |
|---|---|---|---|
| Synthetic clusters | Generated from base R | 50,000 × 20 | jsonlite only |
| Forest Cover Type | [UCI Covertype](https://archive.ics.uci.edu/dataset/31/covertype) (~11 MB download) | 581,012 × 10 | jsonlite only |

The loaders live in `r/positron_atlas_examples.R` and are bundled with the extension.

## Setup (Python notebooks)

This folder is a [uv](https://docs.astral.sh/uv/) project with everything every notebook needs:

```sh
cd examples
uv sync      # creates examples/.venv with all notebooks' packages (also run by `just examples`)
```

`uv sync` installs every dependency group by default; the **Needs** column above names the group a notebook needs beyond numpy, polars and pandas. For a minimal environment, use `uv sync --no-default-groups`.

In Positron, open a notebook and select the `examples/.venv` interpreter (**Python 3.x (uv: positron-atlas-examples)**) from the interpreter picker in the top right.

## Usage

Run all cells, then open the DataFrame from the Data Explorer toolbar (**Open in Atlas**) or with **Atlas: Open DataFrame…** in the Command Palette.

The notebooks are generated by `scripts/make_examples.py` and the modules in `scripts/example_notebooks/` (except `integrations/`, which are written by hand). Edit those scripts, not the generated `.ipynb` files.
