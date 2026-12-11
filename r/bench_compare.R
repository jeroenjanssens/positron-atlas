#!/usr/bin/env Rscript
# Benchmark compare_selection in R kernel: before vs. after vectorisation.
# Measures the per-column-loop ("before") and the new matrix/"after" approach
# on two synthetic frames mirroring the MNIST 70k×785 and 1M×50 cases.
#
# Usage: Rscript r/bench_compare.R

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

# ---------------------------------------------------------------------------
# Timing helpers
# ---------------------------------------------------------------------------

bench_fn <- function(label, fn, trials = 3L) {
  times <- numeric(trials)
  for (i in seq_len(trials)) {
    times[i] <- system.time(fn())["elapsed"]
  }
  med_ms <- round(median(times) * 1000, 1)
  min_ms <- round(min(times) * 1000, 1)
  max_ms <- round(max(times) * 1000, 1)
  cat(sprintf("  %-40s : %6.1f ms  (min %5.1f, max %5.1f)\n",
              label, med_ms, min_ms, max_ms))
  invisible(list(label = label, median_ms = med_ms, min_ms = min_ms, max_ms = max_ms))
}

# ---------------------------------------------------------------------------
# Original (before) approach: per-column loop
# ---------------------------------------------------------------------------

compare_original <- function(df, kept_idx, baseline_mask, mask) {
  n_kept    <- length(kept_idx)
  col_names <- names(df)
  n_cols    <- ncol(df)
  results   <- list()
  for (j in seq_len(n_cols)) {
    col     <- tryCatch(as.double(df[[j]][kept_idx + 1L]), warning = function(w) NULL)
    if (is.null(col)) next
    col_all <- col[baseline_mask]
    col_sel <- col[mask]
    col_fin <- col_all[is.finite(col_all)]
    if (length(col_fin) < 2L) next
    sd_k    <- stats::sd(col_fin)
    if (is.na(sd_k) || sd_k < 1e-12) next
    ma_k    <- mean(col_fin)
    ms_k    <- mean(col_sel[is.finite(col_sel)])
    results[[length(results) + 1L]] <- list(
      column = col_names[j], effect = (ms_k - ma_k) / sd_k
    )
  }
  results
}

# ---------------------------------------------------------------------------
# New (after) approach: vectorised matrix + colMeans
# ---------------------------------------------------------------------------

compare_new <- function(df, kept_idx, baseline_mask, mask) {
  n_kept    <- length(kept_idx)
  col_names <- names(df)
  n_cols    <- ncol(df)
  results   <- list()

  # Classify columns
  col_kinds <- vapply(seq_len(n_cols),
    function(j) {
      v <- df[[j]]
      if (is.numeric(v) || is.logical(v)) "numeric"
      else if (inherits(v, "POSIXct") || inherits(v, "Date")) "datetime"
      else "categorical"
    }, character(1L))
  num_idx <- which(col_kinds %in% c("numeric", "datetime"))

  if (length(num_idx) > 0L) {
    num_mat <- vapply(
      num_idx,
      function(j) suppressWarnings(as.double(df[[j]][kept_idx + 1L])),
      numeric(n_kept)
    )
    # Compute finite mask once; mark Inf/NaN as NA in-place (num_mat refcount=1
    # because sel_mat has not yet been extracted).  Reusing fin_mask for the
    # count step avoids a second full scan of the matrix.
    fin_mask <- is.finite(num_mat)
    num_mat[!fin_mask] <- NA_real_                 # in-place: no copy
    # Extract sel_mat AFTER NA-marking (inherits NAs; no second !is.finite pass).
    sel_mat <- num_mat[mask, , drop = FALSE]
    baseline_fin <- if (all(baseline_mask)) num_mat
                    else num_mat[baseline_mask, , drop = FALSE]
    fin_bl <- if (all(baseline_mask)) fin_mask
              else fin_mask[baseline_mask, , drop = FALSE]

    # Fully vectorized stats — no per-column function calls.
    # Fast path when all baseline values are finite (most common case).
    # Sample variance via sum-of-squares (ddof=1, identical to stats::sd):
    #   var = (sum(x^2) - n * mean^2) / (n - 1)
    if (all(fin_bl)) {
      n_fin_v    <- rep.int(nrow(baseline_fin), ncol(baseline_fin))
      mean_all_v <- colMeans(baseline_fin)
      mean_sel_v <- colMeans(sel_mat)
      sumsq_v    <- colSums(baseline_fin * baseline_fin)
    } else {
      n_fin_v    <- colSums(fin_bl)
      mean_all_v <- colMeans(baseline_fin, na.rm = TRUE)
      mean_sel_v <- colMeans(sel_mat,      na.rm = TRUE)
      sumsq_v    <- colSums(baseline_fin * baseline_fin, na.rm = TRUE)
    }
    var_v      <- (sumsq_v - n_fin_v * mean_all_v^2) / pmax(n_fin_v - 1L, 1L)
    sd_all_v   <- sqrt(pmax(var_v, 0))
    sd_all_v[n_fin_v < 2L] <- NA_real_

    for (k in seq_along(num_idx)) {
      sd_k <- sd_all_v[k]
      if (is.na(sd_k) || sd_k < 1e-12) next
      ms_k <- mean_sel_v[k]
      ma_k <- mean_all_v[k]
      results[[length(results) + 1L]] <- list(
        column = col_names[num_idx[k]],
        effect = (ms_k - ma_k) / sd_k
      )
    }
  }
  results
}

# ---------------------------------------------------------------------------
# Shared scenario runner
# ---------------------------------------------------------------------------

run_scenario <- function(n_rows, n_cols, label_prefix, trials = 3L) {
  cat(sprintf("\n%s × %s synthetic data:\n", format(n_rows, big.mark = ","), n_cols))

  set.seed(42L)
  df <- as.data.frame(matrix(rnorm(n_rows * n_cols), nrow = n_rows, ncol = n_cols))

  # kept_idx: use all rows (0-based)
  kept_idx    <- 0L:(n_rows - 1L)
  n_kept      <- n_rows

  # baseline: all kept rows; selection: first half
  baseline_mask <- rep(TRUE, n_kept)
  mask          <- c(rep(TRUE, n_kept %/% 2L), rep(FALSE, n_kept - n_kept %/% 2L))

  r1 <- bench_fn(paste0(label_prefix, " before (per-column loop)"),
                 function() compare_original(df, kept_idx, baseline_mask, mask), trials)
  r2 <- bench_fn(paste0(label_prefix, " after  (matrix + colMeans)"),
                 function() compare_new(df, kept_idx, baseline_mask, mask), trials)

  speedup <- if (r2$median_ms > 0) round(r1$median_ms / r2$median_ms, 1) else NA
  cat(sprintf("  Speedup: %.1f×\n", speedup))
  invisible(list(before = r1, after = r2, speedup = speedup))
}

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

cat("=== compare_selection R benchmark ===\n")
cat("Trials: 3 (median)\n")

# MNIST-equivalent: 70k rows × 785 numeric columns
run_scenario(70000L, 785L, "70k×785")

# 1M×50 synthetic
run_scenario(1000000L, 50L, "1M×50 ")
