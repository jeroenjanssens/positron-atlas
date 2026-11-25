#!/usr/bin/env Rscript
# Benchmark R kernel: prepare + project for synthetic data.
# Usage: Rscript r/bench.R

args_all <- commandArgs(trailingOnly = FALSE)
script_idx <- which(startsWith(args_all, "--file="))
if (length(script_idx) > 0) {
  SCRIPT_DIR <- dirname(normalizePath(sub("--file=", "", args_all[script_idx])))
} else {
  SCRIPT_DIR <- getwd()
}
ROOT <- normalizePath(file.path(SCRIPT_DIR, ".."), mustWork = FALSE)
KERNEL_PATH <- file.path(ROOT, "r", "positron_atlas_kernel.R")

if (!requireNamespace("jsonlite", quietly = TRUE)) stop("jsonlite required")
kern <- new.env(parent = baseenv())
source(KERNEL_PATH, local = kern)

bench_one <- function(n_rows, n_cols, do_pca, pca_dims = 20L,
                      n_anchors = min(n_rows, 100000L)) {
  set.seed(1L)
  df <- as.data.frame(matrix(rnorm(n_rows * n_cols), nrow = n_rows, ncol = n_cols))
  varname <- ".bench_df"
  assign(varname, df, envir = globalenv())
  jdir <- tempfile("bench_job_")
  dir.create(jdir, recursive = TRUE, showWarnings = FALSE)

  r <- jsonlite::fromJSON(kern$create_job(varname, jdir, "{}"), simplifyVector = FALSE)
  feat_cols <- as.list(0:(n_cols - 1L))
  opts <- jsonlite::toJSON(list(
    features     = I(feat_cols),
    samplePct    = 100,
    standardize  = TRUE,
    pca          = do_pca,
    pcaDims      = pca_dims,
    nanPolicy    = "drop",
    seed         = 42L,
    maxAnchors   = n_anchors,
    anchorBudget = n_anchors * n_cols
  ), auto_unbox = TRUE)

  t0 <- proc.time()[["elapsed"]]
  kern$prepare(r$jobId, opts)
  t_prep <- proc.time()[["elapsed"]] - t0

  s <- jsonlite::fromJSON(kern$status(r$jobId), simplifyVector = FALSE)
  if (s$stage != "done") {
    cat("PREPARE ERROR:", s$error, "\n")
    return(NULL)
  }

  n_anch <- s$result$nAnchors
  xy_flat <- as.double(runif(n_anch * 2L))
  xy_path <- file.path(jdir, "bench_anchor_xy.f32")
  writeBin(xy_flat, xy_path, size = 4L, endian = "little")

  opts_p <- jsonlite::toJSON(
    list(metric = "euclidean", seed = 42L, native = FALSE, dims = 2L),
    auto_unbox = TRUE
  )
  t1 <- proc.time()[["elapsed"]]
  kern$project(r$jobId, xy_path, opts_p)
  t_proj <- proc.time()[["elapsed"]] - t1

  sp <- jsonlite::fromJSON(kern$status(r$jobId), simplifyVector = FALSE)
  if (sp$stage != "done") {
    cat("PROJECT ERROR:", sp$error, "\n")
    return(NULL)
  }

  kern$cleanup(r$jobId)
  rm(list = varname, envir = globalenv())
  unlink(jdir, recursive = TRUE)

  list(
    n_rows    = n_rows, n_cols = n_cols, do_pca = do_pca, pca_dims = pca_dims,
    n_kept    = s$result$nKept, dims = s$result$dims,
    n_anchors = s$result$nAnchors,
    t_prepare = t_prep, t_project = t_proj
  )
}

configs <- list(
  list(100000, 50, FALSE),
  list(100000, 50, TRUE,  20L),
  list(1000000, 50, FALSE),
  list(1000000, 50, TRUE,  20L)
)

cat("Benchmarking R kernel pipeline...\n")
results <- list()
for (cfg in configs) {
  n_rows <- cfg[[1]]; n_cols <- cfg[[2]]; do_pca <- cfg[[3]]
  pca_dims <- if (length(cfg) >= 4L) cfg[[4]] else 20L
  cat(sprintf("  %d x %d PCA=%s ...", n_rows, n_cols, do_pca))
  flush(stdout())
  res <- bench_one(n_rows, n_cols, do_pca, pca_dims)
  if (!is.null(res)) {
    cat(sprintf(" prepare=%.1f s  project=%.1f s\n", res$t_prepare, res$t_project))
    results <- c(results, list(res))
  }
  gc()
}

# Print machine info
cat("\nR version:", paste(R.version$major, R.version$minor, sep="."), "\n")
cat("Platform:", R.version$platform, "\n")
cat("Rows:\n")
for (r in results) {
  cat(sprintf("  %7d x %3d | PCA=%-5s | kept=%7d | dims=%2d | anchors=%6d | prep=%.2f s | proj=%.2f s\n",
              r$n_rows, r$n_cols, r$do_pca, r$n_kept, r$dims,
              r$n_anchors, r$t_prepare, r$t_project))
}
