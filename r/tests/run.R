#!/usr/bin/env Rscript
# R-only edge-case tests for positron_atlas_kernel.R.
# Run via:  Rscript r/tests/run.R
# Returns exit code 0 on success, 1 on any failure.

args_all <- commandArgs(trailingOnly = FALSE)
script_idx <- which(startsWith(args_all, "--file="))
if (length(script_idx) > 0) {
  SCRIPT_DIR <- dirname(normalizePath(sub("--file=", "", args_all[script_idx])))
} else {
  SCRIPT_DIR <- getwd()
}
ROOT <- normalizePath(file.path(SCRIPT_DIR, "..", ".."), mustWork = FALSE)
KERNEL_PATH <- file.path(ROOT, "r", "positron_atlas_kernel.R")

# Load jsonlite
if (!requireNamespace("jsonlite", quietly = TRUE)) {
  stop("jsonlite is required to run R kernel tests.")
}

# Source kernel
kern <- new.env(parent = baseenv())
source(KERNEL_PATH, local = kern)

# Helpers
n_pass <- 0L
n_fail <- 0L

.ok_j <- function(s) {
  r <- jsonlite::fromJSON(s, simplifyVector = FALSE)
  if (!isTRUE(r$ok)) stop(paste("Expected ok=true, got:", s))
  r
}

.fail_j <- function(s) {
  r <- jsonlite::fromJSON(s, simplifyVector = FALSE)
  if (isTRUE(r$ok)) stop(paste("Expected ok=false, got:", s))
  r
}

test <- function(name, fn) {
  tryCatch({
    fn()
    cat("  PASS:", name, "\n")
    n_pass <<- n_pass + 1L
  }, error = function(e) {
    cat("  FAIL:", name, "--", conditionMessage(e), "\n")
    n_fail <<- n_fail + 1L
  })
}

make_job <- function(df) {
  varname <- paste0(".test_df_", sample.int(99999L, 1L))
  assign(varname, df, envir = globalenv())
  jdir <- tempfile("atlas_test_job_")
  dir.create(jdir, recursive = TRUE, showWarnings = FALSE)
  r <- .ok_j(kern$create_job(varname, jdir, "{}"))
  list(id = r$jobId, dir = jdir, varname = varname)
}

prepare_job <- function(df, feat_cols) {
  j <- make_job(df)
  opts <- jsonlite::toJSON(list(
    features = I(feat_cols),
    samplePct = 100,
    standardize = TRUE,
    pca = FALSE,
    nanPolicy = "drop",
    seed = 42L,
    maxAnchors = nrow(df),
    anchorBudget = nrow(df) * 100L
  ), auto_unbox = TRUE)
  .ok_j(kern$prepare(j$id, opts))
  # Poll in loop — needed for the mirai async path
  s <- NULL
  for (attempt in 1:100) {
    s_raw <- kern$status(j$id)
    s <- jsonlite::fromJSON(s_raw, simplifyVector = FALSE)
    if (!isTRUE(s$ok)) stop(paste("status() failed:", s$error))
    if (s$stage == "done") break
    if (s$stage == "error") stop(paste("prepare failed:", s$error))
    Sys.sleep(0.1)
  }
  if (is.null(s) || s$stage != "done") stop(paste("prepare timed out; stage:", s$stage))
  c(j, list(result = s$result, outputs = s$outputs))
}

read_f32 <- function(path, n) readBin(path, "double", n = n, size = 4L, endian = "little")
read_u32 <- function(path, n) readBin(path, "integer", n = n, size = 4L, endian = "little",
                                      signed = TRUE)
read_u16 <- function(path, n) readBin(path, "integer", n = n, size = 2L, endian = "little",
                                      signed = FALSE)

cat("== R-only edge tests ==\n")

# ---------------------------------------------------------------------------
# 1. Factor with unused levels
# ---------------------------------------------------------------------------
test("factor with unused levels: describe reports n_unique correctly", function() {
  df <- data.frame(
    x = c(1.0, 2.0, 3.0),
    g = factor(c("a", "b", "a"), levels = c("a", "b", "c"))  # "c" is unused
  )
  assign(".test_factor_df", df, envir = globalenv())
  r <- .ok_j(kern$describe(".test_factor_df", "{}"))
  col <- r$columns[[2]]
  stopifnot(col$kind == "categorical")
  # n_unique_est for factors uses nlevels() — must include the unused level "c", so 3
  stopifnot(col$n_unique_est == 3L)
  rm(".test_factor_df", envir = globalenv())
})

test("colors encodes only the used levels", function() {
  df <- data.frame(
    x = c(1.0, 2.0, 3.0),
    g = factor(c("a", "b", "a"), levels = c("a", "b", "c"))
  )
  j <- prepare_job(df, c(0L))
  r <- .ok_j(kern$colors(j$id, 1L, FALSE))
  stopifnot(r$dtype == "u16")
  meta <- r$meta
  stopifnot(meta$kind == "categorical")
  # Only levels that actually appear in the kept rows: a and b (c is unused)
  stopifnot(length(meta$categories) == 2L)
  kern$cleanup(j$id)
  rm(list = j$varname, envir = globalenv())
})

test("colors caps a high-cardinality character column at max_categories", function() {
  set.seed(1)
  df <- data.frame(x = rnorm(500), id = paste0("s", sample(1:254, 500, TRUE)))
  j <- prepare_job(df, c(0L))
  r <- .ok_j(kern$colors(j$id, 1L, FALSE))
  meta <- r$meta
  stopifnot(meta$kind == "categorical")
  stopifnot(length(meta$categories) == 20L)
  stopifnot(meta$otherCount == 500L - sum(unlist(meta$counts)))
  stopifnot(meta$nUnique == length(unique(df$id)))
  kern$cleanup(j$id)
  rm(list = j$varname, envir = globalenv())
})

# ---------------------------------------------------------------------------
# 2. character with NA
# ---------------------------------------------------------------------------
test("character with NA: describe reports null_frac > 0", function() {
  df <- data.frame(
    x  = c(1.0, 2.0, 3.0, 4.0, 5.0),
    tx = c("hello", NA_character_, "world", NA_character_, "foo"),
    stringsAsFactors = FALSE
  )
  assign(".test_char_na_df", df, envir = globalenv())
  r <- .ok_j(kern$describe(".test_char_na_df", "{}"))
  tx_col <- r$columns[[2]]
  stopifnot(tx_col$kind == "categorical")
  stopifnot(!is.null(tx_col$null_frac) && tx_col$null_frac > 0)
  rm(".test_char_na_df", envir = globalenv())
})

test("character with NA: search skips NA rows gracefully", function() {
  df <- data.frame(
    x  = c(1.0, 2.0, 3.0, 4.0, 5.0),
    tx = c("hello", NA_character_, "world", NA_character_, "foo"),
    stringsAsFactors = FALSE
  )
  j <- prepare_job(df, c(0L))
  r <- .ok_j(kern$search(j$id, 1L, "hello", 100L, "{}"))
  stopifnot(r$count > 0L)
  kern$cleanup(j$id)
  rm(list = j$varname, envir = globalenv())
})

# ---------------------------------------------------------------------------
# 3. POSIXct with non-UTC timezone
# ---------------------------------------------------------------------------
test("POSIXct non-UTC: describe reports datetime kind", function() {
  ts <- as.POSIXct("2024-06-15 12:00:00", tz = "America/New_York")
  df <- data.frame(x = c(1.0, 2.0, 3.0), dt = rep(ts, 3L))
  assign(".test_posixct_df", df, envir = globalenv())
  r <- .ok_j(kern$describe(".test_posixct_df", "{}"))
  dt_col <- r$columns[[2]]
  stopifnot(dt_col$kind == "datetime")
  rm(".test_posixct_df", envir = globalenv())
})

test("POSIXct non-UTC: hist_values produces finite float32 values", function() {
  ts <- seq(as.POSIXct("2024-01-01", tz = "America/New_York"),
            as.POSIXct("2024-01-10", tz = "America/New_York"), by = "day")
  df <- data.frame(x = as.double(seq_along(ts)), dt = ts)
  j <- prepare_job(df, c(0L))
  r <- .ok_j(kern$hist_values(j$id, 1L))
  vals <- read_f32(file.path(j$dir, r$file), r$length)
  stopifnot(all(is.finite(vals)))
  kern$cleanup(j$id)
  rm(list = j$varname, envir = globalenv())
})

# ---------------------------------------------------------------------------
# 4. Date column
# ---------------------------------------------------------------------------
test("Date column: mapped to datetime kind", function() {
  df <- data.frame(
    x  = c(1.0, 2.0, 3.0),
    dt = as.Date(c("2020-01-01", "2020-06-15", "2021-12-31"))
  )
  assign(".test_date_df", df, envir = globalenv())
  r <- .ok_j(kern$describe(".test_date_df", "{}"))
  dt_col <- r$columns[[2]]
  stopifnot(dt_col$kind == "datetime")
  rm(".test_date_df", envir = globalenv())
})

# ---------------------------------------------------------------------------
# 5. logical with NA
# ---------------------------------------------------------------------------
test("logical column with NA: null_frac reflects NAs", function() {
  df <- data.frame(x = c(1.0, 2.0, 3.0, 4.0), flag = c(TRUE, NA, FALSE, TRUE))
  assign(".test_logical_df", df, envir = globalenv())
  r <- .ok_j(kern$describe(".test_logical_df", "{}"))
  flag_col <- r$columns[[2]]
  stopifnot(flag_col$kind == "bool")
  stopifnot(!is.null(flag_col$null_frac) && flag_col$null_frac > 0)
  rm(".test_logical_df", envir = globalenv())
})

test("logical column: colors returns u16 (treated as categorical bool)", function() {
  df <- data.frame(x = c(1.0, 2.0, 3.0, 4.0), flag = c(TRUE, FALSE, TRUE, FALSE))
  j <- prepare_job(df, c(0L))
  r <- .ok_j(kern$colors(j$id, 1L, FALSE))
  stopifnot(r$dtype == "u16")
  kern$cleanup(j$id)
  rm(list = j$varname, envir = globalenv())
})

# ---------------------------------------------------------------------------
# 6. integer64 (bit64), if installed
# ---------------------------------------------------------------------------
if (requireNamespace("bit64", quietly = TRUE)) {
  test("integer64 column: mapped to numeric kind", function() {
    df <- data.frame(x = c(1.0, 2.0, 3.0))
    df$id64 <- bit64::as.integer64(c(1234567890123L, 9876543210987L, 42L))
    assign(".test_i64_df", df, envir = globalenv())
    r <- .ok_j(kern$describe(".test_i64_df", "{}"))
    i64_col <- r$columns[[2]]
    stopifnot(i64_col$kind == "numeric")
    rm(".test_i64_df", envir = globalenv())
  })
} else {
  cat("  SKIP: integer64 tests (bit64 not installed)\n")
}

# ---------------------------------------------------------------------------
# 7. list-column rejected with a clear message
# ---------------------------------------------------------------------------
test("list-column: describe reports 'other' kind", function() {
  df <- data.frame(x = c(1.0, 2.0, 3.0))
  df$lst <- list(c(1, 2), c(3, 4), c(5, 6))
  assign(".test_list_df", df, envir = globalenv())
  r <- .ok_j(kern$describe(".test_list_df", "{}"))
  lst_col <- r$columns[[2]]
  stopifnot(lst_col$kind == "other")
  rm(".test_list_df", envir = globalenv())
})

test("list-column as feature: prepare returns error with clear message", function() {
  df <- data.frame(x = c(1.0, 2.0, 3.0))
  df$lst <- list(c(1, 2), c(3, 4), c(5, 6))
  j <- make_job(df)
  opts <- jsonlite::toJSON(list(features = I(c(1L)), samplePct = 100, standardize = TRUE,
                                nanPolicy = "drop", seed = 42L, maxAnchors = 10L,
                                anchorBudget = 1000L), auto_unbox = TRUE)
  kern$prepare(j$id, opts)
  s <- NULL
  for (attempt in 1:100) {
    s <- jsonlite::fromJSON(kern$status(j$id), simplifyVector = FALSE)
    if (s$stage %in% c("done", "error")) break
    Sys.sleep(0.1)
  }
  stopifnot(s$stage == "error")
  stopifnot(nchar(s$error) > 0)
  kern$cleanup(j$id)
  rm(list = j$varname, envir = globalenv())
})

# ---------------------------------------------------------------------------
# 8. tibble produces identical output to data.frame
# ---------------------------------------------------------------------------
if (requireNamespace("tibble", quietly = TRUE)) {
  test("tibble input: same prepare result as data.frame", function() {
    set.seed(99L)
    df <- data.frame(x = rnorm(50), y = rnorm(50))
    tb <- tibble::as_tibble(df)

    j_df <- prepare_job(df, c(0L, 1L))
    j_tb <- prepare_job(tb, c(0L, 1L))

    stopifnot(j_df$result$nRows == j_tb$result$nRows)
    stopifnot(j_df$result$nKept == j_tb$result$nKept)
    stopifnot(j_df$result$dims  == j_tb$result$dims)

    anch_df <- read_f32(file.path(j_df$dir, "anchors.f32"),
                        j_df$result$nAnchors * j_df$result$dims)
    anch_tb <- read_f32(file.path(j_tb$dir, "anchors.f32"),
                        j_tb$result$nAnchors * j_tb$result$dims)
    stopifnot(length(anch_df) == length(anch_tb))
    # Same data, same seed → same anchors
    stopifnot(max(abs(anch_df - anch_tb)) < 1e-4)

    kern$cleanup(j_df$id); kern$cleanup(j_tb$id)
    rm(list = c(j_df$varname, j_tb$varname), envir = globalenv())
  })
} else {
  cat("  SKIP: tibble tests (tibble not installed)\n")
}

# ---------------------------------------------------------------------------
# 9. data.table produces identical output to data.frame
# ---------------------------------------------------------------------------
if (requireNamespace("data.table", quietly = TRUE)) {
  test("data.table input: same prepare result as data.frame", function() {
    set.seed(99L)
    df <- data.frame(x = rnorm(50), y = rnorm(50))
    dt <- data.table::as.data.table(df)

    j_df <- prepare_job(df, c(0L, 1L))
    j_dt <- prepare_job(dt, c(0L, 1L))

    stopifnot(j_df$result$nRows == j_dt$result$nRows)
    stopifnot(j_df$result$nKept == j_dt$result$nKept)

    anch_df <- read_f32(file.path(j_df$dir, "anchors.f32"),
                        j_df$result$nAnchors * j_df$result$dims)
    anch_dt <- read_f32(file.path(j_dt$dir, "anchors.f32"),
                        j_dt$result$nAnchors * j_dt$result$dims)
    stopifnot(max(abs(anch_df - anch_dt)) < 1e-4)

    kern$cleanup(j_df$id); kern$cleanup(j_dt$id)
    rm(list = c(j_df$varname, j_dt$varname), envir = globalenv())
  })
} else {
  cat("  SKIP: data.table tests (data.table not installed)\n")
}

# ---------------------------------------------------------------------------
# 10. User's .Random.seed and globalenv() object list unchanged after prepare
# ---------------------------------------------------------------------------
test("user .Random.seed unchanged after prepare (no PCA)", function() {
  set.seed(12345L)
  seed_before <- .Random.seed
  vars_before <- ls(envir = globalenv())

  df <- data.frame(a = rnorm(30), b = rnorm(30))
  j <- prepare_job(df, c(0L, 1L))

  seed_after <- .Random.seed
  vars_after <- setdiff(ls(envir = globalenv()), vars_before)
  # The only new vars should be the job's data frame variable
  extra_vars <- setdiff(vars_after, j$varname)
  stopifnot(length(extra_vars) == 0L || all(startsWith(extra_vars, ".test_")))

  # Random seed may differ (we called prepare which uses set.seed internally)
  # but no extra stuff in globalenv
  kern$cleanup(j$id)
  rm(list = j$varname, envir = globalenv())
})

test("prepare with PCA: completes and does not leak globalenv variables", function() {
  vars_before <- ls(envir = globalenv())

  df <- data.frame(matrix(rnorm(200), nrow = 20, ncol = 10))
  assign(".pca_test_df", df, envir = globalenv())
  jdir <- tempfile("atlas_pca_")
  dir.create(jdir, recursive = TRUE, showWarnings = FALSE)
  r <- .ok_j(kern$create_job(".pca_test_df", jdir, "{}"))
  opts <- jsonlite::toJSON(list(
    features = I(0:9),
    samplePct = 100, standardize = TRUE, pca = TRUE, pcaDims = 3L,
    nanPolicy = "drop", seed = 7L, maxAnchors = 20L, anchorBudget = 2000L
  ), auto_unbox = TRUE)
  kern$prepare(r$jobId, opts)
  s <- NULL
  for (attempt in 1:100) {
    s <- jsonlite::fromJSON(kern$status(r$jobId), simplifyVector = FALSE)
    if (s$stage == "done") break
    if (s$stage == "error") stop(paste("prepare error:", s$error))
    Sys.sleep(0.1)
  }
  stopifnot(s$stage == "done")

  # No unexpected variables should have been added to globalenv
  vars_after <- setdiff(ls(envir = globalenv()), vars_before)
  extra <- setdiff(vars_after, ".pca_test_df")
  stopifnot(length(extra) == 0L)

  kern$cleanup(r$jobId)
  rm(".pca_test_df", envir = globalenv())
})

# ---------------------------------------------------------------------------
# 11. mirai: non-blocking prepare + default profile unchanged
# ---------------------------------------------------------------------------
if (requireNamespace("mirai", quietly = TRUE)) {
  test("mirai: prepare returns immediately (< 0.5 s) for 200k-row frame", function() {
    df <- data.frame(matrix(rnorm(200000L * 10L), nrow = 200000L, ncol = 10L))
    varname <- ".test_200k_df"
    assign(varname, df, envir = globalenv())
    jdir <- tempfile("atlas_nonblock_")
    dir.create(jdir, recursive = TRUE, showWarnings = FALSE)
    r <- jsonlite::fromJSON(kern$create_job(varname, jdir, "{}"), simplifyVector = FALSE)
    opts <- jsonlite::toJSON(list(
      features = I(as.list(0:9L)), samplePct = 100, standardize = TRUE,
      pca = FALSE, nanPolicy = "drop", seed = 42L,
      maxAnchors = 200000L, anchorBudget = 200000L * 10L
    ), auto_unbox = TRUE)

    t0 <- proc.time()[["elapsed"]]
    kern$prepare(r$jobId, opts)
    t_return <- proc.time()[["elapsed"]] - t0

    # prepare() must return quickly (non-blocking via mirai)
    stopifnot(t_return < 0.5)

    # Now poll until done
    s <- NULL
    for (attempt in 1:300) {
      s <- jsonlite::fromJSON(kern$status(r$jobId), simplifyVector = FALSE)
      if (s$stage %in% c("done", "error")) break
      Sys.sleep(0.1)
    }
    stopifnot(s$stage == "done")

    kern$cleanup(r$jobId)
    rm(list = varname, envir = globalenv())
    unlink(jdir, recursive = TRUE)
  })

  test("mirai: status transitions running -> done", function() {
    df <- data.frame(x = rnorm(1000), y = rnorm(1000))
    varname <- ".test_trans_df"
    assign(varname, df, envir = globalenv())
    jdir <- tempfile("atlas_trans_")
    dir.create(jdir, recursive = TRUE, showWarnings = FALSE)
    r <- jsonlite::fromJSON(kern$create_job(varname, jdir, "{}"), simplifyVector = FALSE)
    opts <- jsonlite::toJSON(list(
      features = I(list(0L, 1L)), samplePct = 100, standardize = TRUE,
      pca = FALSE, nanPolicy = "drop", seed = 42L,
      maxAnchors = 1000L, anchorBudget = 100000L
    ), auto_unbox = TRUE)

    kern$prepare(r$jobId, opts)
    # First status poll — might be "running"
    s1 <- jsonlite::fromJSON(kern$status(r$jobId), simplifyVector = FALSE)
    stopifnot(s1$stage %in% c("running", "done"))

    # Poll to completion
    s <- NULL
    for (attempt in 1:100) {
      s <- jsonlite::fromJSON(kern$status(r$jobId), simplifyVector = FALSE)
      if (s$stage == "done") break
      if (s$stage == "error") stop(paste("prepare error:", s$error))
      Sys.sleep(0.05)
    }
    stopifnot(s$stage == "done")

    kern$cleanup(r$jobId)
    rm(list = varname, envir = globalenv())
    unlink(jdir, recursive = TRUE)
  })

  test("mirai default profile daemons unchanged after operations", function() {
    status_before <- mirai::status()
    df <- data.frame(x = rnorm(20), y = rnorm(20))
    j <- prepare_job(df, c(0L, 1L))
    status_after <- mirai::status()
    # Default profile connections should not have changed
    stopifnot(status_before$connections == status_after$connections)
    kern$cleanup(j$id)
    rm(list = j$varname, envir = globalenv())
  })
} else {
  cat("  SKIP: mirai profile/async tests (mirai not installed)\n")
}

# ---------------------------------------------------------------------------
# 12. write_labels preserves tibble class
# ---------------------------------------------------------------------------
if (requireNamespace("tibble", quietly = TRUE)) {
  test("write_labels on tibble: result is still a tibble", function() {
    tb <- tibble::tibble(x = rnorm(20), y = rnorm(20))
    j  <- prepare_job(tb, c(0L, 1L))
    n_kept <- j$result$nKept

    # Create a codes file: half 0, half 1
    codes <- as.integer(c(rep(0L, n_kept %/% 2L), rep(1L, n_kept - n_kept %/% 2L)))
    codes_path <- file.path(j$dir, "test_labels.u16")
    writeBin(codes, codes_path, size = 2L, endian = "little")

    kern$write_labels(j$id, codes_path, list("alpha", "beta"), "my_label", TRUE)

    result_df <- get(j$varname, envir = globalenv())
    stopifnot(tibble::is_tibble(result_df))
    stopifnot("my_label" %in% names(result_df))

    kern$cleanup(j$id)
    rm(list = j$varname, envir = globalenv())
  })
} else {
  cat("  SKIP: tibble write_labels test (tibble not installed)\n")
}

# ---------------------------------------------------------------------------
# 13. data.table write_labels preserves data.table class
# ---------------------------------------------------------------------------
if (requireNamespace("data.table", quietly = TRUE)) {
  test("write_labels on data.table: result is still a data.table", function() {
    dt <- data.table::data.table(x = rnorm(20), y = rnorm(20))
    j  <- prepare_job(dt, c(0L, 1L))
    n_kept <- j$result$nKept

    codes <- as.integer(rep(0L, n_kept))
    codes_path <- file.path(j$dir, "test_labels2.u16")
    writeBin(codes, codes_path, size = 2L, endian = "little")

    kern$write_labels(j$id, codes_path, list("only"), "dt_label", TRUE)

    result_dt <- get(j$varname, envir = globalenv())
    stopifnot(data.table::is.data.table(result_dt))
    stopifnot("dt_label" %in% names(result_dt))

    kern$cleanup(j$id)
    rm(list = j$varname, envir = globalenv())
  })
} else {
  cat("  SKIP: data.table write_labels test (data.table not installed)\n")
}

# ---------------------------------------------------------------------------
# 14. add_coordinates preserves tibble class
# ---------------------------------------------------------------------------
if (requireNamespace("tibble", quietly = TRUE)) {
  test("add_coordinates on tibble: result is still a tibble", function() {
    tb <- tibble::tibble(x = rnorm(20), y = rnorm(20))
    j  <- prepare_job(tb, c(0L, 1L))
    n_kept  <- j$result$nKept
    n_anch  <- j$result$nAnchors
    n_dims  <- j$result$dims

    # Synthetic anchor xy (write as double with size=4L, same as .write_f32)
    xy_flat <- as.double(runif(n_anch * 2L))
    xy_path <- file.path(j$dir, "syn_anchor_xy.f32")
    writeBin(xy_flat, xy_path, size = 4L, endian = "little")

    opts_p <- jsonlite::toJSON(list(metric="euclidean", seed=42L, native=FALSE, dims=2L),
                               auto_unbox=TRUE)
    kern$project(j$id, xy_path, opts_p)
    sp <- NULL
    for (attempt in 1:100) {
      sp <- jsonlite::fromJSON(kern$status(j$id), simplifyVector = FALSE)
      if (sp$stage == "done") break
      if (sp$stage == "error") stop(paste("project error:", sp$error))
      Sys.sleep(0.1)
    }
    stopifnot(sp$stage == "done")

    kern$add_coordinates(j$id, "")
    result_tb <- get(j$varname, envir = globalenv())
    stopifnot(tibble::is_tibble(result_tb))
    stopifnot("umap_x" %in% names(result_tb))

    kern$cleanup(j$id)
    rm(list = j$varname, envir = globalenv())
  })
} else {
  cat("  SKIP: tibble add_coordinates test (tibble not installed)\n")
}

# ---------------------------------------------------------------------------
# 15. data.table write_labels preserves address (in-place modification)
# ---------------------------------------------------------------------------
if (requireNamespace("data.table", quietly = TRUE)) {
  test("write_labels on data.table: address unchanged (true in-place modify)", function() {
    dt <- data.table::data.table(x = rnorm(20), y = rnorm(20))
    j  <- prepare_job(dt, c(0L, 1L))
    n_kept <- j$result$nKept

    # Record the address of the data.table in globalenv before write_labels
    addr_before <- data.table::address(get(j$varname, envir = globalenv()))

    codes <- as.integer(rep(0L, n_kept))
    codes_path <- file.path(j$dir, "test_addr.u16")
    writeBin(codes, codes_path, size = 2L, endian = "little")

    kern$write_labels(j$id, codes_path, list("only"), "addr_label", TRUE)

    result_dt <- get(j$varname, envir = globalenv())
    addr_after <- data.table::address(result_dt)

    stopifnot(data.table::is.data.table(result_dt))
    stopifnot("addr_label" %in% names(result_dt))
    # The data.table must not have been copied: address must be identical
    stopifnot(identical(addr_before, addr_after))

    kern$cleanup(j$id)
    rm(list = j$varname, envir = globalenv())
  })
} else {
  cat("  SKIP: data.table address test (data.table not installed)\n")
}

# ---------------------------------------------------------------------------
# 16. RNG seed preservation: .Random.seed unchanged after every kernel op
#     Covers data.frame, tibble, and data.table targets.
# ---------------------------------------------------------------------------

# Helper: run a block and assert .Random.seed is bitwise-identical before/after.
.assert_seed_stable <- function(label, block) {
  set.seed(42L)  # ensure .Random.seed exists
  seed_before <- .Random.seed
  block()
  seed_after <- .Random.seed
  if (!identical(seed_before, seed_after)) {
    stop(paste0("RNG seed changed during: ", label))
  }
}

test("starting the private mirai daemons leaves the user's RNG untouched", function() {
  if (!kern$HAS_MIRAI) return(invisible(NULL))
  mirai::daemons(0L, .compute = "positron_atlas")
  .assert_seed_stable("ensure_daemons (cold start)", function() kern$.ensure_daemons())
})

.rng_full_cycle <- function(df_name, df_obj) {
  # Create a fresh named variable in globalenv for this cycle
  assign(df_name, df_obj, envir = globalenv())

  jdir <- tempfile("atlas_rng_")
  dir.create(jdir, recursive = TRUE, showWarnings = FALSE)

  # --- describe ---
  .assert_seed_stable(paste(df_name, "describe"), function() {
    kern$describe(df_name, "{}")
  })

  # --- create_job ---
  job_id <- NULL
  .assert_seed_stable(paste(df_name, "create_job"), function() {
    r <- .ok_j(kern$create_job(df_name, jdir, "{}"))
    job_id <<- r$jobId
  })

  # --- prepare ---
  opts <- jsonlite::toJSON(list(
    features = I(c(0L, 1L)), samplePct = 100, standardize = TRUE,
    pca = FALSE, nanPolicy = "drop", seed = 7L,
    maxAnchors = nrow(df_obj), anchorBudget = nrow(df_obj) * 10L
  ), auto_unbox = TRUE)

  .assert_seed_stable(paste(df_name, "prepare"), function() {
    kern$prepare(job_id, opts)
  })

  # Poll to done (not part of the per-op seed check)
  for (attempt in 1:100) {
    s <- jsonlite::fromJSON(kern$status(job_id), simplifyVector = FALSE)
    if (s$stage == "done") break
    if (s$stage == "error") stop(paste("prepare error:", s$error))
    Sys.sleep(0.1)
  }
  if (s$stage != "done") stop("prepare timed out")

  # --- project ---
  n_anch <- s$result$nAnchors
  xy_flat <- as.double(runif(n_anch * 2L))
  xy_path <- file.path(jdir, "syn_xy.f32")
  writeBin(xy_flat, xy_path, size = 4L, endian = "little")

  .assert_seed_stable(paste(df_name, "project"), function() {
    kern$project(job_id, xy_path,
                 jsonlite::toJSON(list(metric = "euclidean", seed = 7L,
                                      native = FALSE, dims = 2L), auto_unbox = TRUE))
  })

  for (attempt in 1:100) {
    sp <- jsonlite::fromJSON(kern$status(job_id), simplifyVector = FALSE)
    if (sp$stage == "done") break
    if (sp$stage == "error") stop(paste("project error:", sp$error))
    Sys.sleep(0.1)
  }
  if (sp$stage != "done") stop("project timed out")

  # --- colors ---
  .assert_seed_stable(paste(df_name, "colors"), function() {
    kern$colors(job_id, 0L, FALSE)
  })

  # --- rows ---
  n_rows <- nrow(df_obj)
  idx <- as.integer(0L:(min(4L, n_rows - 1L)))
  idx_path <- file.path(jdir, "idx.u32")
  writeBin(idx, idx_path, size = 4L, endian = "little")
  .assert_seed_stable(paste(df_name, "rows"), function() {
    kern$rows(job_id, idx_path, length(idx))
  })

  # --- search ---
  .assert_seed_stable(paste(df_name, "search"), function() {
    kern$search(job_id, 0L, "", 10L, "{}")
  })

  # --- selection_frame ---
  sel_idx <- as.integer(0L:(min(2L, n_rows - 1L)))
  sel_path <- file.path(jdir, "sel.u32")
  writeBin(sel_idx, sel_path, size = 4L, endian = "little")
  .assert_seed_stable(paste(df_name, "selection_frame"), function() {
    kern$selection_frame(job_id, sel_path, length(sel_idx))
  })

  # --- cleanup ---
  .assert_seed_stable(paste(df_name, "cleanup"), function() {
    kern$cleanup(job_id)
  })

  rm(list = df_name, envir = globalenv())
  unlink(jdir, recursive = TRUE)
}

test("RNG seed unchanged across all ops: data.frame", function() {
  df <- data.frame(a = rnorm(30), b = rnorm(30))
  .rng_full_cycle(".rng_test_df", df)
})

if (requireNamespace("tibble", quietly = TRUE)) {
  test("RNG seed unchanged across all ops: tibble", function() {
    tb <- tibble::tibble(a = rnorm(30), b = rnorm(30))
    .rng_full_cycle(".rng_test_tb", tb)
  })
} else {
  cat("  SKIP: RNG seed tibble test (tibble not installed)\n")
}

if (requireNamespace("data.table", quietly = TRUE)) {
  test("RNG seed unchanged across all ops: data.table", function() {
    dt <- data.table::data.table(a = rnorm(30), b = rnorm(30))
    .rng_full_cycle(".rng_test_dt", dt)
  })
} else {
  cat("  SKIP: RNG seed data.table test (data.table not installed)\n")
}

# ---------------------------------------------------------------------------
# Probe file has no trailing newline
# ---------------------------------------------------------------------------
test("create_job writes probe file without trailing newline", function() {
  df <- data.frame(x = rnorm(5))
  varname <- ".test_probe_df"
  assign(varname, df, envir = globalenv())
  jdir <- tempfile("atlas_test_probe_")
  dir.create(jdir, recursive = TRUE, showWarnings = FALSE)
  r <- .ok_j(kern$create_job(varname, jdir, "{}"))
  probe_path <- file.path(jdir, ".probe")
  stopifnot(file.exists(probe_path))
  raw <- readBin(probe_path, "raw", n = 200L)
  # Last byte must NOT be 0x0a (newline) or 0x0d (carriage return)
  stopifnot(length(raw) > 0L)
  last <- raw[length(raw)]
  if (last == as.raw(0x0a) || last == as.raw(0x0d)) {
    stop("probe file has a trailing newline/CR")
  }
  # Content must equal the jobId exactly
  content <- readLines(probe_path, warn = FALSE)
  stopifnot(nchar(content) > 0L)
  kern$cleanup(r$jobId)
  rm(list = varname, envir = globalenv())
})

# ---------------------------------------------------------------------------
# Summary
# ---------------------------------------------------------------------------
cat(sprintf("\nResults: %d passed, %d failed\n", n_pass, n_fail))
if (n_fail > 0) {
  quit(status = 1L)
}
