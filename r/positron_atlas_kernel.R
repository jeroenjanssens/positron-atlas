# Kernel-side helper for the Positron Atlas extension — R implementation.
#
# Loaded via:
#   local({
#     priv <- new.env(parent = baseenv())
#     sys.source("/path/to/positron_atlas_kernel.R", envir = priv)
#     options(.positron_atlas_env = priv)
#     invisible(NULL)
#   })
#
# All public functions return JSON strings and return quickly.
# Heavy work runs in mirai daemons (private compute profile "positron_atlas")
# or synchronously when mirai is not installed.
#
# Every package call must be fully qualified (e.g. jsonlite::toJSON) because
# the helper lives in an env with parent = baseenv().
#
# Version line must match the regex: ^ATLAS_VERSION\s*<-\s*"([^"]+)"
ATLAS_VERSION <- "0.1.0"

# Self-reference — captured at load time so capabilities() can enumerate functions.
.KERNEL_ENV <- environment()

# ---------------------------------------------------------------------------
# RNG-free uid generation
# ---------------------------------------------------------------------------
# All file-name suffixes are generated from a session counter + elapsed time,
# never from the user's RNG stream.

.uid_counter <- 0L

.uid8 <- function() {
  # 8 hex chars (32 bits); no RNG; uses per-session counter + sub-ms wall-clock.
  .uid_counter <<- .uid_counter + 1L
  t_ms <- as.integer(proc.time()[["elapsed"]] * 1000.0) %% 65536L
  cnt  <- .uid_counter %% 65536L
  sprintf("%04x%04x", t_ms, cnt)
}

.uid12 <- function() {
  # 12 hex chars; extends .uid8 with PID for job IDs.
  .uid_counter <<- .uid_counter + 1L
  t_ms <- as.integer(proc.time()[["elapsed"]] * 1000.0) %% 16777216L  # 6 hex
  cnt  <- .uid_counter %% 65536L  # 4 hex
  pid  <- Sys.getpid() %% 256L    # 2 hex
  sprintf("%06x%04x%02x", t_ms, cnt, pid)
}

# ---------------------------------------------------------------------------
# Save/restore user's RNG state
# ---------------------------------------------------------------------------
# Used to protect describe()'s probe sample and synchronous prepare/umap calls
# from modifying the user's .Random.seed in globalenv.

.with_saved_seed <- function(fn) {
  had_seed <- exists(".Random.seed", envir = globalenv(), inherits = FALSE)
  if (had_seed) old_seed <- get(".Random.seed", envir = globalenv(), inherits = FALSE)
  on.exit({
    if (had_seed) {
      assign(".Random.seed", old_seed, envir = globalenv())
    } else {
      tryCatch(rm(".Random.seed", envir = globalenv()), error = function(e) NULL)
    }
  }, add = TRUE)
  fn()
}

# ---------------------------------------------------------------------------
# Optional dependencies
# ---------------------------------------------------------------------------

HAS_MIRAI  <- requireNamespace("mirai",      quietly = TRUE)
HAS_UWOT   <- requireNamespace("uwot",       quietly = TRUE)
HAS_DT     <- requireNamespace("data.table", quietly = TRUE)
HAS_TIBBLE <- requireNamespace("tibble",     quietly = TRUE)
HAS_BIT64  <- requireNamespace("bit64",      quietly = TRUE)

# ---------------------------------------------------------------------------
# Job store
# ---------------------------------------------------------------------------

.jobs <- list()

# ---------------------------------------------------------------------------
# JSON helpers
# ---------------------------------------------------------------------------

.to_json <- function(x) {
  jsonlite::toJSON(x, auto_unbox = TRUE, na = "null", digits = NA, null = "null")
}

.ok <- function(...) {
  args <- c(list(ok = TRUE), list(...))
  .to_json(args)
}

.err <- function(msg, ...) {
  args <- c(list(ok = FALSE, error = msg), list(...))
  .to_json(args)
}

.guard <- function(fn) {
  function(...) {
    tryCatch(fn(...), error = function(e) {
      msg <- conditionMessage(e)
      code_field <- if (inherits(e, "atlas_unknown_job")) list(code = "unknown_job") else list()
      .to_json(c(list(ok = FALSE, error = msg), code_field))
    })
  }
}

# ---------------------------------------------------------------------------
# Frame access — data.frame, tibble, data.table all behave as data.frame
# ---------------------------------------------------------------------------

.resolve_obj <- function(name) {
  # Resolve name or simple expression from globalenv; return raw object.
  obj <- tryCatch(
    get(name, envir = globalenv(), inherits = FALSE),
    error = function(e) NULL
  )
  if (is.null(obj)) {
    obj <- tryCatch(
      eval(parse(text = name), envir = globalenv()),
      error = function(e) stop(paste0("Variable '", name, "' not found in globalenv."))
    )
  }
  obj
}

.obj_frame_kind <- function(obj) {
  # Return the frameKind string for obj (data.frame, matrix, etc.).
  if (is.matrix(obj) && is.numeric(obj)) return("r.matrix")
  if (is.data.frame(obj)) {
    if (HAS_DT && data.table::is.data.table(obj)) return("r.data.table")
    if (inherits(obj, "tbl_df")) return("r.tibble")
    return("r.data.frame")
  }
  NULL  # unrecognised
}

.get_frame <- function(name) {
  # Returns a data.frame (converting matrices along the way).
  # Does NOT check for frame kind — use .obj_frame_kind() on the raw object for that.
  obj <- .resolve_obj(name)
  if (is.matrix(obj) && is.numeric(obj)) {
    # Convert numeric matrix to data.frame with original column names (or V1, V2, ...).
    df <- as.data.frame(obj, stringsAsFactors = FALSE)
    return(df)
  }
  if (!is.data.frame(obj)) {
    stop(paste0(
      "'", name, "' is not a data.frame or numeric matrix (class: ",
      paste(class(obj), collapse = "/"), ")."
    ))
  }
  obj
}

# Column kind detection (matches kernel-contract.md mapping)
.col_kind <- function(col) {
  # integer64 (bit64)
  if (HAS_BIT64 && inherits(col, "integer64")) return(list(dtype = "integer64", kind = "numeric"))
  cls <- class(col)[1]
  if (cls %in% c("numeric", "integer", "double")) return(list(dtype = cls, kind = "numeric"))
  if (cls == "logical") return(list(dtype = "logical", kind = "bool"))
  if (cls %in% c("Date", "POSIXct", "POSIXlt", "difftime")) return(list(dtype = cls, kind = "datetime"))
  if (cls %in% c("character", "factor")) return(list(dtype = cls, kind = "categorical"))
  # list column
  if (typeof(col) == "list") return(list(dtype = "list", kind = "other"))
  return(list(dtype = cls, kind = "other"))
}

# Format a single value for display
.fmt <- function(v, limit = 120L) {
  if (is.null(v)) return("NULL")
  if (length(v) == 0) return("")
  if (is.na(v[1])) return("NA")
  if (is.numeric(v[1]) && is.finite(v[1])) {
    s <- formatC(v[1], format = "g", digits = 6)
  } else {
    s <- as.character(v[1])
  }
  if (nchar(s, type = "chars") > limit) paste0(substr(s, 1, limit - 1), "…") else s
}

# Convert column to numeric (float64), returning NA as NaN
.col_to_double <- function(col, kind) {
  if (kind == "datetime") {
    if (inherits(col, "POSIXct")) {
      tz <- attr(col, "tzone")
      if (is.null(tz) || tz == "") {
        # local time — convert to UTC seconds
        vals <- as.double(col)
      } else {
        vals <- as.double(col)
      }
      return(vals)
    }
    if (inherits(col, "Date")) return(as.double(as.POSIXct(col, tz = "UTC")))
    if (inherits(col, "difftime")) return(as.double(col, units = "secs"))
    return(as.double(col))
  }
  if (HAS_BIT64 && inherits(col, "integer64")) return(as.double(col))
  suppressWarnings(as.double(col))
}

# ---------------------------------------------------------------------------
# ping / capabilities / list_frames
# ---------------------------------------------------------------------------

ping <- .guard(function() {
  .ok(version = ATLAS_VERSION)
})

capabilities <- .guard(function() {
  all_names <- ls(envir = .KERNEL_ENV, all.names = FALSE)
  # Keep only names that are functions, don't start with . or %, and are not constants
  is_ok <- !startsWith(all_names, ".") & !startsWith(all_names, "%") &
    !all_names %in% c("ATLAS_VERSION", "HAS_MIRAI", "HAS_UWOT", "HAS_DT",
                      "HAS_TIBBLE", "HAS_BIT64", "KERNEL_PATH") &
    sapply(all_names, function(nm) is.function(get(nm, envir = .KERNEL_ENV, inherits = FALSE)))
  fns <- sort(all_names[is_ok])
  .ok(language = "r", version = ATLAS_VERSION, functions = I(fns))
})

list_frames <- .guard(function() {
  ns <- globalenv()
  all_names <- ls(envir = ns, all.names = FALSE)
  frames <- vector("list", length(all_names))
  k <- 0L
  for (nm in all_names) {
    obj <- tryCatch(get(nm, envir = ns, inherits = FALSE), error = function(e) NULL)
    fk <- if (!is.null(obj)) .obj_frame_kind(obj) else NULL
    if (!is.null(fk)) {
      k <- k + 1L
      frames[[k]] <- list(
        name  = nm,
        kind  = fk,
        shape = I(c(nrow(obj), ncol(obj))),
        lazy  = FALSE
      )
    }
  }
  .ok(frames = if (k == 0L) list() else frames[seq_len(k)])
})

# ---------------------------------------------------------------------------
# describe
# ---------------------------------------------------------------------------

describe <- .guard(function(name, opts_json = "{}") {
  opts <- jsonlite::fromJSON(opts_json, simplifyVector = FALSE)
  raw_obj <- .resolve_obj(name)
  frame_kind <- .obj_frame_kind(raw_obj)
  if (is.null(frame_kind)) {
    stop(paste0("'", name, "' is not a data.frame or numeric matrix (class: ",
                paste(class(raw_obj), collapse = "/"), ")."))
  }
  df <- .get_frame(name)
  n_rows <- nrow(df)
  n_cols <- ncol(df)
  col_names <- names(df)

  # Probe a sample for statistics (wrapped so user's RNG stream is not consumed)
  probe_size <- min(n_rows, 10000L)
  probe_idx <- if (n_rows > probe_size) {
    .with_saved_seed(function() sort(sample.int(n_rows, probe_size)))
  } else {
    seq_len(n_rows)
  }

  cols <- vector("list", n_cols)
  for (j in seq_len(n_cols)) {
    col <- df[[j]]
    info <- .col_kind(col)
    dtype <- info$dtype
    kind  <- info$kind
    entry <- list(index = j - 1L, name = col_names[j], dtype = dtype, kind = kind,
                  null_frac = NULL, n_unique_est = NULL)

    sample_col <- col[probe_idx]
    null_frac <- NULL
    n_unique_est <- NULL

    tryCatch({
      if (kind %in% c("numeric", "bool", "datetime")) {
        vals <- .col_to_double(sample_col, kind)
        na_count <- sum(is.na(vals) | !is.finite(vals))
        null_frac <- if (probe_size > 0) na_count / probe_size else 0.0
        finite_vals <- vals[is.finite(vals)]
        n_unique_est <- length(unique(finite_vals))
      } else if (kind == "categorical") {
        na_count <- sum(is.na(sample_col))
        null_frac <- if (probe_size > 0) na_count / probe_size else 0.0
        non_na <- sample_col[!is.na(sample_col)]
        # Use nlevels() for factors (counts all levels, including unused ones);
        # fall back to unique() count for non-factor categorical columns.
        n_unique_est <- if (is.factor(col)) nlevels(col) else length(unique(as.character(non_na)))
      } else {
        null_frac <- 0.0
        n_unique_est <- 0L
      }
    }, error = function(e) {
      null_frac <<- NULL
      n_unique_est <<- NULL
    })

    entry$null_frac <- null_frac
    entry$n_unique_est <- n_unique_est
    cols[[j]] <- entry
  }

  deps <- list(
    jsonlite = TRUE,
    uwot = HAS_UWOT,
    mirai = HAS_MIRAI
  )
  native <- list(available = FALSE, reason = "No native Rust core for R")

  # frame_kind was determined from the raw object above (before matrix conversion).

  .ok(
    version = ATLAS_VERSION,
    frameKind = frame_kind,
    nRows = n_rows,
    nCols = n_cols,
    columns = cols,
    deps = deps,
    native = native
  )
})

# ---------------------------------------------------------------------------
# Job management
# ---------------------------------------------------------------------------

.new_job_id <- function() {
  paste0("r-job-", .uid12())
}

.get_job <- function(job_id) {
  job <- .jobs[[job_id]]
  if (is.null(job)) {
    cond <- structure(
      class = c("atlas_unknown_job", "error", "condition"),
      list(message = paste0("Unknown job ", job_id, "; the kernel may have restarted."))
    )
    stop(cond)
  }
  job
}

create_job <- .guard(function(name, job_dir, opts_json = "{}") {
  raw_obj <- .resolve_obj(name)
  frame_kind <- .obj_frame_kind(raw_obj)
  if (is.null(frame_kind)) {
    stop(paste0("'", name, "' is not a data.frame or numeric matrix (class: ",
                paste(class(raw_obj), collapse = "/"), ")."))
  }
  df <- .get_frame(name)
  job_id <- .new_job_id()
  .jobs[[job_id]] <<- list(
    id         = job_id,
    name       = name,
    df         = df,
    frame_kind = frame_kind,
    job_dir    = job_dir,
    task     = "idle",
    stage    = "idle",
    progress = 0.0,
    message  = "",
    error    = NULL,
    result   = list(),
    outputs  = list(),
    started  = proc.time()[["elapsed"]],
    # prepared state
    kept_idx    = NULL,
    features    = NULL,
    anchor_pos  = NULL,
    anchors     = NULL,
    xy          = NULL,
    # transform params
    feature_cols  = NULL,
    scale_mean    = NULL,
    scale_inv     = NULL,
    pca_mean      = NULL,
    pca_comps     = NULL,
    # overlay layers: named list of overlay state
    overlays      = list(),
    # mirai async handle (NULL when synchronous)
    mirai_handle  = NULL,
    # Metric of the last completed project call; used by neighbors().
    last_metric   = "euclidean",
    # Cache for all-rows kNN index keyed by metric; invalidated by prepare.
    nbr_all_caches = list()
  )
  # Write probe file (no trailing newline so the host's readFile().trim() check is robust)
  cat(job_id, file = file.path(job_dir, ".probe"), sep = "")
  .ok(jobId = job_id)
})

status <- .guard(function(job_id) {
  job <- .get_job(job_id)
  # If there's a pending mirai, check it
  job <- .poll_mirai(job_id, job)
  .job_status_json(job)
})

.job_status_json <- function(job) {
  elapsed <- proc.time()[["elapsed"]] - job$started
  .to_json(list(
    ok       = TRUE,
    jobId    = job$id,
    task     = job$task,
    stage    = job$stage,
    progress = job$progress,
    message  = job$message,
    error    = job$error,
    result   = if (length(job$result) == 0) list() else job$result,
    outputs  = if (length(job$outputs) == 0) list() else job$outputs,
    elapsed  = elapsed,
    stale    = FALSE
  ))
}

cancel <- .guard(function(job_id) {
  job <- .get_job(job_id)
  if (!is.null(job$mirai_handle) && HAS_MIRAI) {
    tryCatch(mirai::stop_mirai(job$mirai_handle), error = function(e) NULL)
    job$mirai_handle <- NULL
    job$stage <- "cancelled"
    .jobs[[job_id]] <<- job
  } else if (job$stage %in% c("running", "starting")) {
    job$stage <- "cancelled"
    .jobs[[job_id]] <<- job
  }
  .ok()
})

cleanup <- .guard(function(job_id) {
  job <- tryCatch(.get_job(job_id), error = function(e) NULL)
  if (!is.null(job) && !is.null(job$mirai_handle) && HAS_MIRAI) {
    tryCatch(mirai::stop_mirai(job$mirai_handle), error = function(e) NULL)
  }
  .jobs[[job_id]] <<- NULL
  .ok()
})

cleanup_all <- .guard(function() {
  n <- length(.jobs)
  .jobs <<- list()
  .ok(cleaned = n)
})

# ---------------------------------------------------------------------------
# Randomized PCA (Halko et al.) — base R only
# ---------------------------------------------------------------------------

.randomized_pca <- function(x, k, seed = 0L, n_iter = 4L, oversample = 10L) {
  # x: n x d numeric matrix, already float
  x <- matrix(as.double(x), nrow = nrow(x))
  n <- nrow(x); d <- ncol(x)
  k <- as.integer(min(k, d, n))
  mean_x <- colMeans(x)
  xc <- sweep(x, 2, mean_x, "-")
  l <- min(d, n, k + oversample)
  set.seed(seed)
  rng_mat <- matrix(stats::rnorm(d * l), nrow = d, ncol = l)
  q <- xc %*% rng_mat
  q <- qr.Q(qr(q))
  for (i in seq_len(n_iter)) {
    z <- qr.Q(qr(t(xc) %*% q))
    q <- qr.Q(qr(xc %*% z))
  }
  b <- t(q) %*% xc
  sv <- svd(b, nu = 0, nv = k)
  s  <- sv$d[seq_len(k)]
  vt <- t(sv$v[, seq_len(k), drop = FALSE])
  total_var <- sum(xc^2) / max(n - 1L, 1L)
  ev  <- s^2 / max(n - 1L, 1L)
  evr <- if (total_var > 0) ev / total_var else rep(0.0, k)
  # Deterministic sign: largest-magnitude loading positive
  for (i in seq_len(k)) {
    if (vt[i, which.max(abs(vt[i, ]))] < 0) vt[i, ] <- -vt[i, ]
  }
  list(
    mean  = as.single(mean_x),
    comps = matrix(as.single(vt), nrow = k),
    evr   = as.double(evr)
  )
}

# ---------------------------------------------------------------------------
# write_f32 / write_u32 / write_u16 / write_utf8
# ---------------------------------------------------------------------------

.write_f32 <- function(vals, path) {
  vals <- as.double(vals)
  vals[is.na(vals)] <- NaN
  tmp <- paste0(path, ".tmp")
  writeBin(vals, tmp, size = 4L, endian = "little")
  file.rename(tmp, path)
  invisible(path)
}

.write_u32 <- function(vals, path) {
  # R integers are signed 32-bit; large uint32 values are stored as double
  tmp <- paste0(path, ".tmp")
  writeBin(as.integer(vals), tmp, size = 4L, endian = "little")
  file.rename(tmp, path)
  invisible(path)
}

.write_u16 <- function(vals, path) {
  tmp <- paste0(path, ".tmp")
  writeBin(as.integer(vals), tmp, size = 2L, endian = "little")
  file.rename(tmp, path)
  invisible(path)
}

# ---------------------------------------------------------------------------
# Neighbor search: blocked tcrossprod brute-force k-NN
# Given query rows (non-anchors) and anchor rows, find k nearest anchors.
# Returns list(indices = integer matrix [n_query x k], dists_sq = double matrix [n_query x k])
# ---------------------------------------------------------------------------

.knn_brute <- function(query, anchors, k, metric = "euclidean", chunk = 50000L) {
  nq <- nrow(query)
  na <- nrow(anchors)
  k  <- min(k, na)

  idx  <- matrix(0L,  nrow = nq, ncol = k)
  dsq  <- matrix(0.0, nrow = nq, ncol = k)

  if (metric == "cosine") {
    qn <- sqrt(rowSums(query^2));   qn[qn == 0] <- 1.0; query   <- query   / qn
    an <- sqrt(rowSums(anchors^2)); an[an == 0] <- 1.0; anchors <- anchors / an
  }

  anorm2    <- rowSums(anchors^2)
  t_anchors <- t(anchors)  # precompute transpose once: [d × n_anchors]

  for (qs in seq(1L, nq, chunk)) {
    qe    <- min(nq, qs + chunk - 1L)
    blk_n <- qe - qs + 1L
    qblk  <- query[qs:qe, , drop = FALSE]
    qn2   <- rowSums(qblk^2)
    # ||q - a||^2 = ||q||^2 - 2 q.a^T + ||a||^2; we build its negation directly:
    #   nd2 = 2 q.a^T - ||q||^2 - ||a||^2 = -d2, so the max of nd2 is the min of d2.
    # Broadcasting avoids creating two [blk_n × na] temporaries:
    #   nd2 - qn2    subtracts qn2[i] per-row (R column-major cycling, length == nrow)
    #   sweep(...)   subtracts anorm2[j] per-col
    nd2  <- 2.0 * (qblk %*% t_anchors)      # +2 * cross; [blk_n × na]
    nd2  <- nd2 - qn2                       # subtract ||q||^2 per-row (recycles)
    nd2  <- sweep(nd2, 2L, anorm2, `-`)     # subtract ||a||^2 per-col

    # Vectorized top-k: k passes of max.col(nd2) with masking.
    # Negating once (nd2) avoids allocating -d2 for each of the k passes.
    rows_i <- seq_len(blk_n)
    for (ki in seq_len(k)) {
      mi <- max.col(nd2, ties.method = "first")          # 1-based anchor per row
      idx[qs + rows_i - 1L, ki] <- mi - 1L              # store 0-based
      dsq[qs + rows_i - 1L, ki] <- -nd2[cbind(rows_i, mi)]  # reconstruct d2
      nd2[cbind(rows_i, mi)] <- -Inf                     # mask selected
    }
  }
  list(indices = idx, dists_sq = dsq)
}

# ---------------------------------------------------------------------------
# prepare
# ---------------------------------------------------------------------------

# Columns share one scale when at least half of the non-constant columns span at least
# half of the overall value range, and none spans less than 1/1000 of it (pixels,
# expression matrices, embeddings). Z-scoring those divides near-constant columns by a
# tiny standard deviation, and that noise then dominates the distances.
.columns_share_scale <- function(lo, hi) {
  lo <- as.double(lo)
  hi <- as.double(hi)
  spans <- hi - lo
  live <- is.finite(spans) & spans > 0
  if (sum(live) < 2L) return(FALSE)
  envelope <- max(hi[live]) - min(lo[live])
  rel <- spans[live] / envelope
  mean(rel >= 0.5) >= 0.5 && min(rel) >= 1e-3
}

.do_prepare <- function(df, opts, job_dir) {
  cols        <- as.integer(opts$features)
  if (length(cols) == 0) stop("No feature columns selected.")
  d           <- length(cols)
  seed        <- as.integer(opts$seed %||% 42L)
  nan_policy  <- opts$nanPolicy %||% "drop"
  # TRUE, FALSE or "auto" (standardize unless the columns already share one scale).
  standardize_opt <- opts$standardize %||% TRUE
  do_pca      <- isTRUE(opts$pca %||% FALSE)
  pca_dims    <- as.integer(opts$pcaDims %||% 50L)
  max_anchors <- as.integer(opts$maxAnchors %||% 100000L)
  budget      <- as.integer(opts$anchorBudget %||% 10000000L)
  sample_pct  <- as.double(opts$samplePct %||% 100.0)

  col_names <- names(df)[cols + 1L]  # 0-based to 1-based

  n_rows <- nrow(df)
  if (n_rows == 0) stop("The data frame has no rows.")

  # --- sample rows ---
  set.seed(seed)
  if (sample_pct >= 100.0) {
    sample_idx <- seq_len(n_rows)
  } else {
    m <- max(1L, as.integer(round(n_rows * sample_pct / 100.0)))
    sample_idx <- sort(sample.int(n_rows, m))
  }
  m <- length(sample_idx)

  # --- read feature matrix (float) ---
  col_kind_cache <- lapply(cols + 1L, function(j) .col_kind(df[[j]]))
  for (ck in col_kind_cache) {
    if (ck$kind == "other") stop(paste0("Column of type '", ck$dtype, "' cannot be used as a numeric feature."))
  }

  # Build float matrix
  x <- matrix(0.0, nrow = m, ncol = d)
  for (ki in seq_len(d)) {
    j   <- cols[ki] + 1L
    col <- df[[j]][sample_idx]
    ck  <- col_kind_cache[[ki]]
    x[, ki] <- .col_to_double(col, ck$kind)
  }
  x <- matrix(as.single(x), nrow=nrow(x), ncol=ncol(x))  # float32

  # --- NaN policy ---
  finite_mask <- is.finite(x)
  row_ok <- apply(finite_mask, 1L, all)

  if (nan_policy == "impute") {
    # Impute column medians
    for (ki in seq_len(d)) {
      col_vals <- x[, ki]
      bad <- !is.finite(col_vals)
      if (any(bad)) {
        med <- stats::median(col_vals[!bad])
        if (!is.finite(med)) med <- 0.0
        x[bad, ki] <- as.single(med)
      }
    }
    row_ok <- rep(TRUE, m)
  }

  kept_local <- which(row_ok)   # positions within the sample
  k_rows <- length(kept_local)
  if (k_rows == 0) stop("All sampled rows contain missing values. Try the 'impute' NaN policy.")

  x <- x[kept_local, , drop = FALSE]
  kept_idx <- as.integer(sample_idx[kept_local]) - 1L  # 0-based original row index

  standardize <- if (identical(standardize_opt, "auto")) {
    !.columns_share_scale(apply(x, 2L, min), apply(x, 2L, max))
  } else {
    isTRUE(standardize_opt)
  }

  # --- standardize ---
  scale_mean <- NULL
  scale_inv  <- NULL
  if (standardize) {
    col_mean <- colMeans(x, na.rm = FALSE)
    col_var  <- colMeans(sweep(x, 2, col_mean)^2)
    col_std  <- sqrt(pmax(col_var, 0.0))
    col_std[col_std < 1e-12] <- 1.0
    scale_mean <- as.single(col_mean)
    scale_inv  <- as.single(1.0 / col_std)
    x <- sweep(sweep(x, 2, col_mean, "-"), 2, scale_inv, "*")
    x <- matrix(as.single(x), nrow=nrow(x), ncol=ncol(x))
  }

  # --- PCA ---
  evr   <- NULL
  pca_mean  <- NULL
  pca_comps <- NULL
  if (do_pca && pca_dims < d && k_rows >= 2L) {
    pca_dims_use <- min(pca_dims, d, k_rows - 1L)
    # Save and restore RNG state
    old_seed <- if (exists(".Random.seed", envir = globalenv(), inherits = FALSE))
      get(".Random.seed", envir = globalenv(), inherits = FALSE) else NULL
    pca_res <- tryCatch(
      .randomized_pca(x, pca_dims_use, seed = seed),
      error = function(e) NULL
    )
    # Restore RNG state
    if (!is.null(old_seed)) {
      assign(".Random.seed", old_seed, envir = globalenv())
    } else {
      tryCatch(rm(".Random.seed", envir = globalenv()), error = function(e) NULL)
    }
    if (!is.null(pca_res)) {
      pca_mean  <- pca_res$mean
      pca_comps <- pca_res$comps
      x <- sweep(matrix(as.double(x), nrow = nrow(x)), 2, as.double(pca_mean), "-") %*%
           t(matrix(as.double(pca_comps), nrow = nrow(pca_comps)))
      x <- matrix(as.single(x), nrow=nrow(x), ncol=ncol(x))
      evr <- pca_res$evr
    }
  }
  dims <- ncol(x)

  # --- anchors ---
  n_anchors <- max(1L, min(max_anchors, as.integer(budget / max(dims, 1L)), k_rows))
  set.seed(seed + 1L)
  if (n_anchors >= k_rows) {
    anchor_pos <- seq_len(k_rows) - 1L  # 0-based within kept
  } else {
    anchor_pos <- sort(sample.int(k_rows, n_anchors)) - 1L  # 0-based
  }
  anchors <- x[anchor_pos + 1L, , drop = FALSE]

  # --- write files ---
  anchors_path     <- file.path(job_dir, "anchors.f32")
  anchor_pos_path  <- file.path(job_dir, "anchor_pos.u32")
  .write_f32(as.vector(t(anchors)), anchors_path)
  .write_u32(anchor_pos, anchor_pos_path)

  needs_projection <- n_anchors < k_rows

  list(
    kept_idx    = kept_idx,
    features    = x,
    anchor_pos  = anchor_pos,
    anchors     = anchors,
    scale_mean  = scale_mean,
    scale_inv   = scale_inv,
    pca_mean    = pca_mean,
    pca_comps   = pca_comps,
    feature_cols = cols,
    result_fields = list(
      nRows           = n_rows,
      nSampled        = m,
      nKept           = k_rows,
      nDropped        = m - k_rows,
      dims            = dims,
      inputDims       = d,
      nAnchors        = n_anchors,
      needsProjection = needs_projection,
      explainedVariance = if (is.null(evr)) NULL else as.list(evr),
      featuresBytes   = as.integer(k_rows * dims * 4L),
      standardized    = standardize
    ),
    outputs = list(
      list(kind = "anchors",   file = "anchors.f32",    dtype = "f32", shape = I(c(n_anchors, dims))),
      list(kind = "anchorPos", file = "anchor_pos.u32", dtype = "u32", shape = I(c(n_anchors)))
    )
  )
}

# Null-coalescing operator
`%||%` <- function(x, y) if (is.null(x)) y else x

prepare <- .guard(function(job_id, opts_json = "{}") {
  job  <- .get_job(job_id)
  opts <- jsonlite::fromJSON(opts_json, simplifyVector = FALSE)
  job$task    <- "prepare"
  job$stage   <- "running"
  job$started <- proc.time()[["elapsed"]]
  job$result  <- list()
  job$outputs <- list()
  .jobs[[job_id]] <<- job

  if (HAS_MIRAI) {
    .ensure_daemons()
    # Capture what the daemon needs; pass .do_prepare as a closure so the daemon
    # has access to all kernel helpers via lexical scoping.
    m <- tryCatch(
      mirai::mirai(
        {
          tryCatch(.fn(.df, .opts, .jdir),
                   error = function(e) list(error = conditionMessage(e)))
        },
        .fn   = .do_prepare,
        .df   = job$df,
        .opts = opts,
        .jdir = job$job_dir,
        .compute = "positron_atlas"
      ),
      error = function(e) NULL
    )
    if (!is.null(m)) {
      job$mirai_handle <- m
      .jobs[[job_id]] <<- job
      return(.ok(jobId = job_id))
    }
    # mirai dispatch failed — fall through to synchronous
  }

  # Synchronous fallback (no mirai or dispatch failed).
  # Wrap in .with_saved_seed so the user's .Random.seed is not affected.
  res <- .with_saved_seed(function() {
    tryCatch(
      .do_prepare(job$df, opts, job$job_dir),
      error = function(e) list(error = conditionMessage(e))
    )
  })
  job <- .jobs[[job_id]]
  if (!is.null(res$error)) {
    job$stage <- "error"
    job$error <- res$error
  } else {
    job$stage        <- "done"
    job$progress     <- 1.0
    job$error        <- NULL
    job$kept_idx     <- res$kept_idx
    job$features     <- res$features
    job$anchor_pos   <- res$anchor_pos
    job$anchors      <- res$anchors
    job$scale_mean   <- res$scale_mean
    job$scale_inv    <- res$scale_inv
    job$pca_mean     <- res$pca_mean
    job$pca_comps    <- res$pca_comps
    job$feature_cols    <- res$feature_cols
    job$result          <- res$result_fields
    job$outputs         <- res$outputs
    job$nbr_all_caches  <- list()  # invalidate all-rows kNN index on each prepare
  }
  .jobs[[job_id]] <<- job
  .ok(jobId = job_id)
})

.kernel_path <- function() {
  # Find this file's path
  tryCatch({
    args_all <- commandArgs(trailingOnly = FALSE)
    idx <- which(startsWith(args_all, "--file="))
    if (length(idx) > 0) {
      return(normalizePath(sub("--file=", "", args_all[idx[1]])))
    }
  }, error = function(e) NULL)
  NULL
}

# Store kernel path as a module-level var when sourced
KERNEL_PATH <- tryCatch({
  args_all <- commandArgs(trailingOnly = FALSE)
  idx <- which(startsWith(args_all, "--file="))
  if (length(idx) > 0) normalizePath(sub("--file=", "", args_all[idx[1]])) else NULL
}, error = function(e) NULL)

# ---------------------------------------------------------------------------
# project: place non-anchor rows from neighbors
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# Refined placement: a few epochs of UMAP's SGD per placed row with the anchors fixed
# (umap-learn's transform). Same algorithm as the Python helper's refine_placement.
# ---------------------------------------------------------------------------

# a and b of UMAP's curve 1 / (1 + a d^2b), fitted like umap-learn's find_ab_params.
.find_ab_params <- function(spread = 1, min_dist = 0.1) {
  spread <- as.double(spread)
  if (!is.finite(spread) || spread <= 0) spread <- 1
  min_dist <- min(max(as.double(min_dist), 0), spread)
  x <- seq(0, spread * 3, length.out = 300L)[-1L]
  target <- ifelse(x < min_dist, 1, exp(-(x - min_dist) / spread))
  lx <- log(x)
  a <- 1
  b <- 1
  for (it in seq_len(200L)) {
    xb <- exp(2 * b * lx)
    f <- 1 / (1 + a * xb)
    jac <- cbind(-xb * f * f, -2 * a * xb * lx * f * f)
    step <- solve(crossprod(jac) + diag(1e-9, 2L), crossprod(jac, f - target))
    a <- max(a - step[1L], 1e-3)
    b <- max(b - step[2L], 1e-3)
    if (max(abs(step)) < 1e-10) break
  }
  c(a = a, b = b)
}

# xy: [m x nd] initial positions; idx1b: [m x k] 1-based anchor indices; dsq: [m x k]
# squared distances (ascending per row); anchor_xy: [n_anchors x nd]. Returns new xy.
.refine_placement <- function(xy, idx1b, dsq, anchor_xy, a, b, seed = 0L,
                              n_epochs = 30L, learning_rate = 0.25, block = 16384L) {
  n <- nrow(xy)
  na <- nrow(anchor_xy)
  nd <- ncol(xy)
  if (n == 0L || na < 2L || n_epochs <= 0L) return(xy)
  k <- ncol(idx1b)
  n_neg <- 5L
  slots <- k * n_neg
  .with_saved_seed(function() {
    set.seed(seed)
    for (s0 in seq(1L, n, by = block)) {
      rows <- s0:min(n, s0 + block - 1L)
      m <- length(rows)
      d <- sqrt(pmax(dsq[rows, , drop = FALSE], 0))
      gap <- d - d[, 1L]
      sigma <- pmax(rowMeans(gap), 1e-6)
      w <- exp(-gap / sigma)  # membership weight, 1 for the nearest anchor
      pos <- xy[rows, , drop = FALSE]
      nbr <- as.vector(idx1b[rows, , drop = FALSE])
      tgt <- lapply(seq_len(nd), function(j) matrix(anchor_xy[nbr, j], m, k))
      slot_no <- matrix(seq_len(slots), m, slots, byrow = TRUE)
      for (e in 0:(n_epochs - 1L)) {
        alpha <- learning_rate * (1 - e / n_epochs)
        sampled <- matrix(stats::runif(m * k), m, k) < w
        # Attraction towards the sampled neighbor anchors.
        diff <- lapply(seq_len(nd), function(j) pos[, j] - tgt[[j]])
        d2 <- Reduce(`+`, lapply(diff, function(v) v * v))
        coef <- ifelse(d2 > 0, -2 * a * b * d2^(b - 1) / (a * d2^b + 1), 0)
        for (j in seq_len(nd)) {
          g <- pmin(pmax(coef * diff[[j]], -4), 4)
          g[!sampled] <- 0
          pos[, j] <- pos[, j] + alpha * rowSums(g)
        }
        # Repulsion from random anchors: n_neg per sampled edge.
        neg <- sample.int(na, m * slots, replace = TRUE)
        diff <- lapply(seq_len(nd), function(j) pos[, j] - matrix(anchor_xy[neg, j], m, slots))
        d2 <- Reduce(`+`, lapply(diff, function(v) v * v))
        coef <- 2 * b / ((0.001 + d2) * (a * d2^b + 1))
        live <- (slot_no <= rowSums(sampled) * n_neg) & (d2 > 0)
        for (j in seq_len(nd)) {
          g <- pmin(pmax(coef * diff[[j]], -4), 4)
          g[!live] <- 0
          pos[, j] <- pos[, j] + alpha * rowSums(g)
        }
      }
      xy[rows, ] <- pos
    }
    xy
  })
}

.do_project <- function(job, anchor_xy_path, opts) {
  metric  <- opts$metric  %||% "euclidean"
  dims_nd <- as.integer(opts$dims %||% 2L)
  seed    <- as.integer(opts$seed %||% 42L)
  k_nbr   <- 10L
  refine  <- opts$refine
  refine_ab <- if (is.list(refine)) {
    .find_ab_params(refine$spread %||% 1, refine$minDist %||% 0.1)
  } else if (isTRUE(refine)) {
    .find_ab_params()
  } else {
    NULL
  }

  features   <- job$features
  anchor_pos <- job$anchor_pos
  k_rows     <- nrow(features)
  n_anchors  <- length(anchor_pos)

  # Read anchor xy
  anchor_xy_flat <- readBin(anchor_xy_path, "double", n = n_anchors * dims_nd,
                             size = 4L, endian = "little")
  anchor_xy <- matrix(anchor_xy_flat, nrow = n_anchors, ncol = dims_nd, byrow = TRUE)

  # Build output xy
  xy <- matrix(0.0, nrow = k_rows, ncol = dims_nd)

  # Place anchors at exact positions
  for (i in seq_along(anchor_pos)) {
    xy[anchor_pos[i] + 1L, ] <- anchor_xy[i, ]
  }

  needs_projection <- n_anchors < k_rows
  if (!needs_projection) {
    # All rows are anchors — no projection needed
    xy_flat <- as.vector(t(xy))
    uid <- .uid8()
    fname <- paste0("xy_", uid, ".f32")
    .write_f32(xy_flat, file.path(job$job_dir, fname))
    return(list(xy = xy, file = fname, uid = uid,
                outputs = list(list(kind="xy", file=fname, dtype="f32",
                                    shape=I(c(k_rows, dims_nd))))))
  }

  # Identify non-anchor positions
  is_anchor   <- logical(k_rows)
  is_anchor[anchor_pos + 1L] <- TRUE
  non_anchor_pos <- which(!is_anchor) - 1L  # 0-based

  q_feats <- features[non_anchor_pos + 1L, , drop = FALSE]
  a_feats <- job$anchors

  # Find k nearest anchors for each non-anchor row
  nbr <- .knn_brute(q_feats, a_feats, k = k_nbr, metric = metric)

  # Vectorized inverse-distance-weighted placement.
  # nbr$indices: [n_q × k_act] 0-based anchor indices (k_act = min(k_nbr, n_anchors))
  # nbr$dists_sq: [n_q × k_act] squared distances
  nq_p  <- nrow(nbr$indices)
  k_act <- ncol(nbr$indices)                           # actual k (may be < k_nbr)
  idx1b <- nbr$indices + 1L                            # 1-based, matrix [n_q × k_act]
  dsq_m <- nbr$dists_sq                                # [n_q × k_act]

  # Per-row epsilon: max(dsq_row) * 1e-6, clamped to 1e-20
  row_max_dsq <- if (k_act == 1L) as.vector(dsq_m) else apply(dsq_m, 1L, max)
  eps_v       <- pmax(row_max_dsq * 1e-6, 1e-20)
  all_zero    <- row_max_dsq < 1e-12

  # R recycles eps_v (length = n_q) column-by-column into the [n_q × k_act] matrix,
  # which corresponds to adding per-row (since length(eps_v) == nrow(dsq_m)).
  w_raw <- 1.0 / (dsq_m + eps_v)
  if (any(all_zero)) w_raw[all_zero, ] <- 1.0 / k_act  # uniform for zero-distance rows
  w <- w_raw / rowSums(w_raw)                          # normalize [n_q × k_act]

  # Scatter-assign the placed coordinates
  ri_1b <- non_anchor_pos + 1L
  for (di in seq_len(dims_nd)) {
    # Flatten idx1b (column-major) → extract anchor coords → reshape to [n_q × k_act]
    anch_d <- matrix(anchor_xy[as.vector(idx1b), di], nq_p, k_act)
    xy[ri_1b, di] <- rowSums(w * anch_d)
  }
  if (!is.null(refine_ab)) {
    xy[ri_1b, ] <- .refine_placement(xy[ri_1b, , drop = FALSE], idx1b, dsq_m, anchor_xy,
                                     refine_ab[["a"]], refine_ab[["b"]], seed = seed)
  }

  xy_flat <- as.vector(t(xy))
  uid <- .uid8()
  fname <- paste0("xy_", uid, ".f32")
  .write_f32(xy_flat, file.path(job$job_dir, fname))
  list(xy = xy, file = fname, uid = uid,
       result = list(refined = !is.null(refine_ab)),
       outputs = list(list(kind="xy", file=fname, dtype="f32",
                           shape=I(c(k_rows, dims_nd)))))
}

project <- .guard(function(job_id, anchor_xy_path, opts_json = "{}") {
  job  <- .get_job(job_id)
  job  <- .poll_mirai(job_id, job)  # finalize prepare if just done
  if (is.null(job$features)) stop("prepare() must complete before project().")
  opts <- jsonlite::fromJSON(opts_json, simplifyVector = FALSE)

  job$task           <- "project"
  job$stage          <- "running"
  job$started        <- proc.time()[["elapsed"]]
  job$result         <- list()
  job$outputs        <- list()
  # Store metric for neighbors(); invalidate the all-rows kNN index cache.
  job$last_metric    <- opts$metric %||% "euclidean"
  job$nbr_all_caches <- list()
  .jobs[[job_id]] <<- job

  if (HAS_MIRAI) {
    .ensure_daemons()
    m <- tryCatch(
      mirai::mirai(
        {
          tryCatch(.fn(.job_snap, .xypath, .opts),
                   error = function(e) list(error = conditionMessage(e)))
        },
        .fn       = .do_project,
        .job_snap = job,
        .xypath   = anchor_xy_path,
        .opts     = opts,
        .compute  = "positron_atlas"
      ),
      error = function(e) NULL
    )
    if (!is.null(m)) {
      job$mirai_handle <- m
      .jobs[[job_id]] <<- job
      return(.ok(jobId = job_id))
    }
  }

  # Synchronous fallback
  res <- tryCatch(
    .do_project(job, anchor_xy_path, opts),
    error = function(e) list(error = conditionMessage(e))
  )
  job <- .jobs[[job_id]]
  if (!is.null(res$error)) {
    job$stage <- "error"
    job$error <- res$error
  } else {
    job$stage    <- "done"
    job$progress <- 1.0
    job$error    <- NULL
    job$xy       <- res$xy
    job$result   <- res$result %||% list()
    job$outputs  <- res$outputs %||% list()
  }
  .jobs[[job_id]] <<- job
  .ok(jobId = job_id)
})

# ---------------------------------------------------------------------------
# mirai async helpers
# ---------------------------------------------------------------------------

# Start one daemon on the private "positron_atlas" compute profile (lazy).
.ensure_daemons <- function() {
  if (!HAS_MIRAI) return(invisible(NULL))
  s <- tryCatch(mirai::status(.compute = "positron_atlas"), error = function(e) NULL)
  if (is.null(s) || isTRUE(s$connections == 0L)) {
    # Starting daemons draws from R's RNG; keep the user's stream untouched.
    .with_saved_seed(function() mirai::daemons(1L, .compute = "positron_atlas"))
  }
  invisible(NULL)
}

# Poll a pending mirai handle on a job; update job state when done.
# Returns the (possibly updated) job list.
.poll_mirai <- function(job_id, job) {
  if (is.null(job$mirai_handle)) return(job)
  if (!HAS_MIRAI) return(job)
  if (mirai::unresolved(job$mirai_handle)) return(job)

  # Result is ready — extract it.
  res <- tryCatch(job$mirai_handle[], error = function(e)
    list(error = paste("mirai error:", conditionMessage(e))))

  job$mirai_handle <- NULL

  is_error <- inherits(res, "mirai_error") ||
              inherits(res, "errorValue")  ||
              (!is.null(res$error) && is.character(res$error))

  if (is_error) {
    msg <- tryCatch(conditionMessage(res), error = function(e) {
      if (!is.null(res$error)) res$error else "daemon error"
    })
    job$stage <- "error"
    job$error <- msg
  } else {
    job$stage    <- "done"
    job$progress <- 1.0
    job$error    <- NULL
    # Copy large arrays and metadata from daemon result back to job.
    for (field in c("kept_idx", "features", "anchor_pos", "anchors",
                    "scale_mean", "scale_inv", "pca_mean", "pca_comps",
                    "feature_cols", "feature_names", "xy")) {
      if (!is.null(res[[field]])) job[[field]] <- res[[field]]
    }
    if (!is.null(res$result_fields)) job$result  <- res$result_fields
    if (!is.null(res$result))        job$result  <- res$result
    if (!is.null(res$outputs))       job$outputs <- res$outputs
  }

  .jobs[[job_id]] <<- job
  job
}

# ---------------------------------------------------------------------------
# estimate_projection
# ---------------------------------------------------------------------------

estimate_projection <- .guard(function(job_id, native = FALSE) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$features)) stop("prepare() has not completed yet.")
  k_rows <- nrow(job$features)
  dims   <- ncol(job$features)
  n_anch <- length(job$anchor_pos)
  n_proj <- k_rows - n_anch
  flops  <- as.double(n_proj) * as.double(n_anch) * as.double(dims) * 2.0
  .ok(flops = flops, rows = n_proj, backend = "r-base")
})

# ---------------------------------------------------------------------------
# colors
# ---------------------------------------------------------------------------

.col_values_kept <- function(df, col_idx, kept_idx) {
  # col_idx is 0-based; kept_idx is 0-based original row index
  col <- df[[col_idx + 1L]]
  col[kept_idx + 1L]
}

colors <- .guard(function(job_id, col, force_categorical = FALSE, max_categories = 20L) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  col      <- as.integer(col)
  max_cats <- as.integer(max_categories %||% 20L)
  df       <- job$df
  vals     <- .col_values_kept(df, col, job$kept_idx)
  n_kept   <- length(vals)
  ck       <- .col_kind(df[[col + 1L]])
  kind     <- ck$kind
  dtype    <- ck$dtype

  uid <- .uid8()

  is_cat <- (kind %in% c("categorical", "bool")) || isTRUE(force_categorical)
  if (kind == "bool" && !isTRUE(force_categorical)) is_cat <- TRUE

  if (is_cat) {
    # Encode as uint16 category codes
    if (inherits(vals, "factor") && !isTRUE(force_categorical)) {
      all_levs <- levels(vals)
      na_mask  <- is.na(vals)
      # Drop factor levels that have zero occurrences in the kept rows
      used_mask <- tabulate(as.integer(vals[!na_mask]), nbins = length(all_levs)) > 0L
      levs      <- all_levs[used_mask]
      # Remap codes to new (compacted) level indices
      remap      <- integer(length(all_levs))
      remap[used_mask] <- seq_along(levs) - 1L
      remap[!used_mask] <- length(levs)  # out-of-range → null slot
      raw_codes <- as.integer(vals) - 1L   # 0-based original indices; NA → -1
      codes     <- ifelse(na_mask, length(levs), remap[raw_codes + 1L])
    } else {
      char_vals <- as.character(vals)
      na_mask   <- is.na(vals)
      non_na    <- char_vals[!na_mask]
      all_levs  <- unique(non_na)
      # Sort for determinism
      levs <- sort(all_levs)
      # Cap
      other_count <- 0L
      if (length(levs) > max_cats) {
        # Keep most frequent
        tbl <- sort(table(non_na), decreasing = TRUE)
        levs <- names(tbl)[seq_len(max_cats)]
        other_count <- as.integer(sum(!non_na %in% levs))
      } else {
        other_count <- 0L
      }
      # 0-based codes; NA and values outside the kept levels ("other") → length(levs).
      # (match() rather than lev_map[[value]]: `[[` errors on a name that isn't there.)
      codes <- match(char_vals, levs) - 1L
      codes[is.na(codes) | na_mask] <- length(levs)
      n_unique <- length(all_levs)
    }
    null_count  <- as.integer(sum(na_mask))
    fname       <- paste0("color_", names(df)[col + 1L], "_", uid, ".u16")
    .write_u16(codes, file.path(job$job_dir, fname))

    if (!inherits(df[[col + 1L]], "factor") || isTRUE(force_categorical)) {
      levs_chars <- as.character(levs)
      counts_tbl <- table(factor(as.character(vals)[!na_mask], levels = levs_chars))
      counts_vec <- as.integer(counts_tbl)
    } else {
      levs_chars <- as.character(levs)
      sub_vals   <- vals[!na_mask]
      counts_tbl <- table(factor(as.character(sub_vals), levels = levs_chars))
      counts_vec <- as.integer(counts_tbl)
      other_count <- 0L
    }

    meta <- list(
      kind        = "categorical",
      dtype       = dtype,
      categories  = I(as.character(levs)),
      counts      = I(counts_vec),
      otherCount  = other_count,
      nullCount   = null_count,
      nUnique     = if (exists("n_unique", inherits = FALSE)) n_unique else length(levs)
    )
    return(.ok(file = fname, dtype = "u16", meta = meta, length = n_kept))
  }

  # Numeric
  dvals     <- .col_to_double(vals, kind)
  is_dt     <- (kind == "datetime")
  null_count <- as.integer(sum(!is.finite(dvals)))
  fname      <- paste0("color_", names(df)[col + 1L], "_", uid, ".f32")
  .write_f32(dvals, file.path(job$job_dir, fname))

  fin <- dvals[is.finite(dvals)]
  meta <- list(
    kind      = "numeric",
    dtype     = dtype,
    isDatetime = is_dt,
    min       = if (length(fin) > 0) min(fin) else NULL,
    q02       = if (length(fin) > 0) as.double(stats::quantile(fin, 0.02)) else NULL,
    median    = if (length(fin) > 0) as.double(stats::median(fin)) else NULL,
    q98       = if (length(fin) > 0) as.double(stats::quantile(fin, 0.98)) else NULL,
    max       = if (length(fin) > 0) max(fin) else NULL,
    nullCount = null_count
  )
  .ok(file = fname, dtype = "f32", meta = meta, length = n_kept)
})

# ---------------------------------------------------------------------------
# sizes
# ---------------------------------------------------------------------------

sizes <- .guard(function(job_id, col) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  col  <- as.integer(col)
  df   <- job$df
  vals <- .col_values_kept(df, col, job$kept_idx)
  dvals <- suppressWarnings(as.double(vals))
  n_kept <- length(dvals)
  fin   <- dvals[is.finite(dvals)]
  null_count <- as.integer(sum(!is.finite(dvals)))

  uid   <- .uid8()
  fname <- paste0("sizes_", names(df)[col + 1L], "_", uid, ".f32")
  .write_f32(dvals, file.path(job$job_dir, fname))

  meta <- list(
    kind      = "numeric",
    min       = if (length(fin) > 0) min(fin) else NULL,
    q01       = if (length(fin) > 0) as.double(stats::quantile(fin, 0.01)) else NULL,
    q99       = if (length(fin) > 0) as.double(stats::quantile(fin, 0.99)) else NULL,
    max       = if (length(fin) > 0) max(fin) else NULL,
    nullCount = null_count
  )
  .ok(file = fname, dtype = "f32", meta = meta, length = n_kept)
})

# ---------------------------------------------------------------------------
# hist_values
# ---------------------------------------------------------------------------

hist_values <- .guard(function(job_id, col) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  col  <- as.integer(col)
  df   <- job$df
  vals <- .col_values_kept(df, col, job$kept_idx)
  ck   <- .col_kind(df[[col + 1L]])
  dvals <- .col_to_double(vals, ck$kind)
  n_kept <- length(dvals)

  uid   <- .uid8()
  fname <- paste0("histvals_", names(df)[col + 1L], "_", uid, ".f32")
  .write_f32(dvals, file.path(job$job_dir, fname))
  .ok(file = fname, dtype = "f32", length = n_kept)
})

# ---------------------------------------------------------------------------
# histogram
# ---------------------------------------------------------------------------

histogram <- .guard(function(job_id, col, n_bins = 50L) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  col    <- as.integer(col)
  n_bins <- max(2L, as.integer(n_bins))
  df     <- job$df
  vals   <- .col_values_kept(df, col, job$kept_idx)
  ck     <- .col_kind(df[[col + 1L]])
  dvals  <- .col_to_double(vals, ck$kind)
  fin    <- dvals[is.finite(dvals)]
  is_dt  <- (ck$kind == "datetime")

  if (length(fin) == 0) {
    return(.ok(data = list(edges = I(c(0.0, 1.0)), counts = I(c(0L)), isDatetime = is_dt)))
  }

  # Use explicit uniform breaks so we always get exactly n_bins bins,
  # matching the Python kernel which uses np.linspace(lo, hi, n_bins + 1).
  lo    <- min(fin)
  hi    <- max(fin)
  if (lo == hi) {
    # Degenerate: all identical values → one bin
    breaks_vec <- c(lo - 0.5, lo + 0.5)
  } else {
    breaks_vec <- seq(lo, hi, length.out = n_bins + 1L)
  }
  h <- graphics::hist(fin, breaks = breaks_vec, plot = FALSE, right = TRUE, include.lowest = TRUE)
  .ok(data = list(
    edges     = I(as.double(h$breaks)),
    counts    = I(as.integer(h$counts)),
    isDatetime = is_dt
  ))
})

# ---------------------------------------------------------------------------
# row / rows
# ---------------------------------------------------------------------------

.format_row_values <- function(df, row_1based, col_subset = NULL) {
  col_names <- names(df)
  n_cols    <- ncol(df)
  if (!is.null(col_subset)) {
    # col_subset is 0-based
    indices <- as.integer(col_subset) + 1L
    col_names <- col_names[indices]
    get_val <- function(j) df[[indices[j]]][row_1based]
    n <- length(indices)
  } else {
    get_val <- function(j) df[[j]][row_1based]
    n <- n_cols
  }
  pairs <- vector("list", n)
  for (j in seq_len(n)) {
    pairs[[j]] <- list(col_names[j], .fmt(get_val(j)))
  }
  pairs
}

row <- .guard(function(job_id, i, image_cols = NULL) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  i       <- as.integer(i)
  orig_i  <- as.integer(job$kept_idx[i + 1L])  # 0-based original
  row_1b  <- orig_i + 1L

  pairs <- .format_row_values(job$df, row_1b, NULL)
  # Limit to 200 pairs
  if (length(pairs) > 200L) pairs <- pairs[seq_len(200L)]

  .ok(row = orig_i, values = pairs, image = NULL)
})

rows <- .guard(function(job_id, indices, columns = NULL, image_columns = NULL) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  indices <- as.integer(indices)
  col_subset <- if (!is.null(columns) && length(columns) > 0) as.integer(columns) else NULL

  # Row labels as the Data Explorer shows them: row names if the frame has its own, else the
  # 1-based row number.
  rn <- if (is.data.frame(job$df) && .row_names_info(job$df) > 0L) rownames(job$df) else NULL

  values_map <- list()
  labels_map <- list()
  for (i in seq_along(indices)) {
    idx    <- indices[i]
    orig_i <- as.integer(job$kept_idx[idx + 1L])
    row_1b <- orig_i + 1L
    pairs  <- .format_row_values(job$df, row_1b, col_subset)
    key    <- as.character(idx)
    values_map[[key]] <- pairs
    labels_map[[key]] <- if (is.null(rn)) as.character(row_1b) else rn[[row_1b]]
  }
  # "Points are images": the raw values of the pixel columns, per row.
  if (!is.null(image_columns) && length(image_columns) > 0) {
    img_cols <- as.integer(image_columns) + 1L
    orig_1b  <- as.integer(job$kept_idx[indices + 1L]) + 1L
    block    <- vapply(img_cols, function(j) suppressWarnings(as.numeric(job$df[[j]][orig_1b])), numeric(length(orig_1b)))
    block    <- matrix(block, nrow = length(orig_1b))
    images_map <- list()
    for (i in seq_along(indices)) images_map[[as.character(indices[i])]] <- I(round(block[i, ], 4))
    return(.ok(values = values_map, labels = labels_map, images = images_map))
  }
  .ok(values = values_map, labels = labels_map)
})

# ---------------------------------------------------------------------------
# texts / search
# ---------------------------------------------------------------------------

texts <- .guard(function(job_id, column, max_chars = 120L) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  column    <- as.integer(column)
  max_chars <- as.integer(max_chars)
  df        <- job$df
  vals      <- .col_values_kept(df, column, job$kept_idx)
  n_kept    <- length(vals)
  col_name  <- names(df)[column + 1L]

  strs <- as.character(vals)
  strs[is.na(strs)] <- ""
  # Truncate to max_chars characters
  too_long <- nchar(strs, type = "chars") > max_chars
  strs[too_long] <- substr(strs[too_long], 1L, max_chars - 1L)

  # Build UTF-8 raw bytes and offsets
  byte_lens <- nchar(strs, type = "bytes")
  total_bytes <- sum(byte_lens)
  if (total_bytes > 64 * 1024 * 1024) {
    return(.err(paste0("Column '", col_name, "' exceeds the 64 MB text budget.")))
  }

  # Write UTF-8 file (concatenated strings, no null terminators)
  uid       <- .uid8()
  utf8_file <- paste0("texts_", col_name, "_", uid, ".utf8")
  offs_file <- paste0("texts_", col_name, "_", uid, ".u32")
  utf8_path <- file.path(job$job_dir, utf8_file)
  offs_path <- file.path(job$job_dir, offs_file)

  # Write UTF-8 blob: concatenate all strings, convert to raw bytes, write at once
  all_text <- paste(enc2utf8(strs), collapse = "")
  all_raw  <- charToRaw(all_text)
  tmp_utf8 <- paste0(utf8_path, ".tmp")
  writeBin(all_raw, tmp_utf8)
  file.rename(tmp_utf8, utf8_path)

  # Write offsets (n_kept + 1 uint32 values: cumulative byte positions, starting at 0)
  offsets <- c(0L, cumsum(byte_lens))
  .write_u32(offsets, offs_path)

  .ok(utf8File = utf8_file, offsetsFile = offs_file, count = n_kept,
      bytes = as.integer(total_bytes))
})

search <- .guard(function(job_id, column, query, limit, opts_json = "{}") {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  # Matrices are all-numeric: no text columns to search.
  if (identical(job$frame_kind, "r.matrix")) {
    return(.ok(file = NULL, count = 0L))
  }

  column <- as.integer(column)
  limit  <- as.integer(limit)
  opts   <- jsonlite::fromJSON(opts_json, simplifyVector = FALSE)
  use_regex <- isTRUE(opts$regex)

  df    <- job$df
  vals  <- .col_values_kept(df, column, job$kept_idx)
  strs  <- as.character(vals)
  strs[is.na(strs)] <- ""
  n_kept <- length(strs)

  if (use_regex) {
    matches <- tryCatch(
      which(grepl(query, strs, perl = TRUE)) - 1L,
      error = function(e) integer(0)
    )
  } else {
    matches <- which(grepl(query, strs, fixed = TRUE)) - 1L
  }

  if (length(matches) == 0) {
    return(.ok(file = NULL, count = 0L))
  }

  matches <- as.integer(utils::head(matches, limit))
  uid    <- .uid8()
  fname  <- paste0("search_", uid, ".u32")
  .write_u32(matches, file.path(job$job_dir, fname))
  .ok(file = fname, count = length(matches))
})

# ---------------------------------------------------------------------------
# neighbors
# ---------------------------------------------------------------------------

# Brute-force k-NN against all rows; excludes the query row.
# Returns list(indices = integer(k), distances = double(k)) sorted ascending.
.nbr_brute_all <- function(x, row, k, metric, chunk = 65536L) {
  n  <- nrow(x)
  n_excl <- n - 1L   # exclude query row
  k  <- min(k, n_excl)
  if (k == 0L) return(list(indices = integer(0), distances = double(0)))

  q <- x[row + 1L, , drop = FALSE]   # row is 0-based

  if (metric == "cosine") {
    qn <- sqrt(sum(q^2)); if (qn == 0) qn <- 1.0; q <- q / qn
    xn <- sqrt(rowSums(x^2)); xn[xn == 0] <- 1.0
    xc <- x / xn
  } else {
    xc <- x
  }

  all_d <- numeric(n)
  for (cs in seq(1L, n, chunk)) {
    ce   <- min(n, cs + chunk - 1L)
    blk  <- xc[cs:ce, , drop = FALSE]
    if (metric == "cosine") {
      all_d[cs:ce] <- pmax(0.0, 1.0 - as.numeric(q %*% t(blk)))
    } else {
      diff <- sweep(blk, 2L, as.numeric(q), `-`)
      all_d[cs:ce] <- sqrt(rowSums(diff^2))
    }
  }

  # Exclude the query row (0-based index → 1-based position)
  all_d[row + 1L] <- Inf

  # Partial sort: find k smallest
  ord <- order(all_d, method = "radix")[seq_len(k)]
  list(indices = ord - 1L, distances = all_d[ord])  # return 0-based indices
}

neighbors <- .guard(function(job_id, row, k) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$features)) stop("Run prepare first.")

  n_kept <- nrow(job$features)
  row    <- as.integer(row)
  if (row < 0L || row >= n_kept) {
    stop(paste0("Row ", row, " is outside the kept set [0, ", n_kept, ")."))
  }

  k_req    <- as.integer(k)
  k_actual <- max(0L, min(k_req, n_kept - 1L))
  if (k_actual == 0L) {
    return(.ok(indices = I(integer(0)), distances = I(double(0)), backend = "r-base"))
  }

  metric <- job$last_metric %||% "euclidean"
  res    <- .nbr_brute_all(job$features, row, k_actual, metric)
  .ok(indices = I(as.integer(res$indices)), distances = I(as.double(res$distances)),
      backend = "r-base")
})

# ---------------------------------------------------------------------------
# sort_rows
# ---------------------------------------------------------------------------

sort_rows <- .guard(function(job_id, indices_path, column, descending = FALSE) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("Run prepare first.")

  n_kept <- length(job$kept_idx)
  col    <- as.integer(column)
  if (col < 0L || col >= ncol(job$df)) {
    stop(paste0("Column ", col, " is out of range [0, ", ncol(job$df), ")."))
  }

  # Read kept-row index list (0-based uint32 LE file) or use all rows.
  if (identical(indices_path, "all")) {
    indices <- seq(0L, n_kept - 1L)
  } else {
    file_size <- file.info(indices_path)$size
    if (is.na(file_size) || file_size == 0L) {
      uid   <- substr(paste0(sample(c(letters, 0:9), 6, replace = TRUE), collapse = ""), 1L, 6L)
      fname <- paste0("sorted_", uid, ".u32")
      .write_u32(integer(0), file.path(job$job_dir, fname))
      return(.ok(file = fname, total = 0L))
    }
    n_vals  <- file_size %/% 4L
    indices <- readBin(indices_path, "integer", n = n_vals, size = 4L, signed = FALSE,
                       endian = "little")
  }

  if (length(indices) == 0L) {
    uid   <- substr(paste0(sample(c(letters, 0:9), 6, replace = TRUE), collapse = ""), 1L, 6L)
    fname <- paste0("sorted_", uid, ".u32")
    .write_u32(integer(0), file.path(job$job_dir, fname))
    return(.ok(file = fname, total = 0L))
  }

  if (max(indices) >= n_kept) {
    stop(paste0("Some indices are out of range [0, ", n_kept, "). Max given: ", max(indices), "."))
  }

  # Map kept-row indices to original row indices (both 0-based).
  orig_rows <- job$kept_idx[indices + 1L]   # kept_idx is 0-based stored 1-indexed in R
  col_vec   <- job$df[[col + 1L]][orig_rows + 1L]

  # Identify nulls (NA in R); also treat NaN as null for numeric columns.
  is_null <- is.na(col_vec)
  non_null_pos <- which(!is_null)
  null_pos     <- which(is_null)

  if (length(non_null_pos) == 0L) {
    uid   <- substr(paste0(sample(c(letters, 0:9), 6, replace = TRUE), collapse = ""), 1L, 6L)
    fname <- paste0("sorted_", uid, ".u32")
    .write_u32(as.integer(indices), file.path(job$job_dir, fname))
    return(.ok(file = fname, total = length(indices)))
  }

  non_null_vals <- col_vec[non_null_pos]
  non_null_idx  <- indices[non_null_pos]
  null_idx      <- indices[null_pos]

  # --- Categorical (factor): sort by level order (level code = category index). ---
  # as.integer(factor) gives 1-based level code, which respects the declared
  # category order (matches Python's CategoricalDtype codes + 1).
  if (is.factor(non_null_vals)) {
    ord <- order(as.integer(non_null_vals), decreasing = isTRUE(descending))
    sorted_idx <- c(non_null_idx[ord], null_idx)
    uid   <- substr(paste0(sample(c(letters, 0:9), 6, replace = TRUE), collapse = ""), 1L, 6L)
    fname <- paste0("sorted_", uid, ".u32")
    .write_u32(as.integer(sorted_idx), file.path(job$job_dir, fname))
    return(.ok(file = fname, total = length(sorted_idx)))
  }

  # --- Numeric (double / integer / logical / POSIXct datetime): sort by value. ---
  # Logical: FALSE = 0, TRUE = 1 (False < True).
  # POSIXct: numeric seconds since epoch.
  # NaN treated as null (last in both directions).
  if (is.numeric(non_null_vals) || is.logical(non_null_vals) ||
      inherits(non_null_vals, "POSIXct") || inherits(non_null_vals, "POSIXt") ||
      inherits(non_null_vals, "Date")) {
    num_vals <- as.numeric(non_null_vals)
    nan_mask <- is.nan(num_vals)
    real_idx  <- non_null_idx[!nan_mask]
    nan_idx2  <- non_null_idx[nan_mask]
    real_vals <- num_vals[!nan_mask]
    ord        <- order(real_vals, decreasing = isTRUE(descending), na.last = NA)
    sorted_idx <- c(real_idx[ord], nan_idx2, null_idx)
    uid   <- substr(paste0(sample(c(letters, 0:9), 6, replace = TRUE), collapse = ""), 1L, 6L)
    fname <- paste0("sorted_", uid, ".u32")
    .write_u32(as.integer(sorted_idx), file.path(job$job_dir, fname))
    return(.ok(file = fname, total = length(sorted_idx)))
  }

  # --- String / other: code-point order (locale-independent for ASCII). ---
  # Using method = "radix" gives byte-order comparison, equivalent to
  # Unicode code-point order for ASCII strings (matches Python's np.argsort).
  str_vals   <- as.character(non_null_vals)
  ord        <- order(str_vals, decreasing = isTRUE(descending), method = "radix")
  sorted_idx <- c(non_null_idx[ord], null_idx)
  uid   <- substr(paste0(sample(c(letters, 0:9), 6, replace = TRUE), collapse = ""), 1L, 6L)
  fname <- paste0("sorted_", uid, ".u32")
  .write_u32(as.integer(sorted_idx), file.path(job$job_dir, fname))
  .ok(file = fname, total = length(sorted_idx))
})

# ---------------------------------------------------------------------------
# selection_frame
# ---------------------------------------------------------------------------

selection_frame <- .guard(function(job_id, mask_path, base_name = NULL) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  n_kept <- length(job$kept_idx)
  # Read packed-bits mask (LSB first)
  n_bytes <- (n_kept + 7L) %/% 8L
  raw_bytes <- readBin(mask_path, "integer", n = n_bytes, size = 1L, signed = FALSE,
                       endian = "little")
  # Unpack bits
  mask <- logical(n_kept)
  for (byte_i in seq_along(raw_bytes)) {
    byte_val <- raw_bytes[byte_i]
    for (bit_i in 0:7) {
      pos <- (byte_i - 1L) * 8L + bit_i + 1L
      if (pos > n_kept) break
      mask[pos] <- bitwAnd(byte_val, bitwShiftL(1L, bit_i)) != 0L
    }
  }

  selected_kept <- which(mask)
  orig_rows     <- job$kept_idx[selected_kept] + 1L  # 1-based
  sub_df        <- job$df[orig_rows, , drop = FALSE]
  rownames(sub_df) <- NULL

  # Create a unique variable name in globalenv
  # A given base_name is used as is (as in the Python kernel), else <name>_sel.
  if (!is.null(base_name) && nchar(base_name) > 0) {
    prefix <- base_name
    sep <- "_"
    counter <- 2L
  } else {
    prefix <- paste0(job$name, "_sel")
    sep <- ""
    counter <- 1L
  }
  varname <- prefix
  while (exists(varname, envir = globalenv(), inherits = FALSE)) {
    varname <- paste0(prefix, sep, counter)
    counter <- counter + 1L
  }

  # For matrices, return a new matrix instead of a data.frame.
  result_obj <- if (identical(job$frame_kind, "r.matrix")) {
    as.matrix(sub_df)
  } else {
    sub_df
  }
  assign(varname, result_obj, envir = globalenv())

  .ok(variable = varname, rows = nrow(sub_df))
})

# ---------------------------------------------------------------------------
# compare_selection
# ---------------------------------------------------------------------------

compare_selection <- .guard(function(job_id, mask_path, baseline_path = "", ...) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  n_kept <- length(job$kept_idx)

  # Helper: read a packed-bits file into a logical vector of length n.
  .read_packed_mask <- function(path, n) {
    n_bytes <- (n + 7L) %/% 8L
    raw_bytes <- readBin(path, "integer", n = n_bytes, size = 1L, signed = FALSE, endian = "little")
    bits <- logical(n)
    for (byte_i in seq_along(raw_bytes)) {
      byte_val <- raw_bytes[byte_i]
      for (bit_i in 0:7) {
        pos <- (byte_i - 1L) * 8L + bit_i + 1L
        if (pos > n) break
        bits[pos] <- bitwAnd(byte_val, bitwShiftL(1L, bit_i)) != 0L
      }
    }
    bits
  }

  mask <- .read_packed_mask(mask_path, n_kept)

  # Baseline: use the baseline mask's rows as the comparison population when provided.
  use_baseline <- nchar(baseline_path) > 0L
  if (use_baseline) {
    baseline_mask <- .read_packed_mask(baseline_path, n_kept)
    if (sum(baseline_mask) == 0L) stop("The baseline selection is empty.")
  } else {
    baseline_mask <- rep(TRUE, n_kept)
  }

  df        <- job$df
  kept_idx  <- job$kept_idx
  col_names <- names(df)
  n_cols    <- ncol(df)
  n_sel     <- sum(mask)

  num_results  <- list()
  cat_results  <- list()
  max_top      <- 10L

  # Classify columns once: numeric/bool/datetime go through the vectorized
  # matrix path; categorical stays per-column.
  col_kinds <- vapply(seq_len(n_cols),
    function(j) .col_kind(df[[j]])$kind, character(1L))
  num_idx <- which(col_kinds %in% c("numeric", "bool", "datetime"))
  cat_idx <- which(col_kinds == "categorical")

  # --- Numeric / bool / datetime: build matrix once, vectorized stats --------
  # vapply extracts all columns in one loop pass: result is n_kept × M matrix.
  # suppressWarnings handles booleans (TRUE/FALSE -> 1/0) and datetime (epoch s).
  if (length(num_idx) > 0L) {
    num_mat <- vapply(
      num_idx,
      function(j) suppressWarnings(as.double(df[[j]][kept_idx + 1L])),
      numeric(n_kept)
    )  # n_kept × length(num_idx) matrix

    # Compute finite mask once; mark Inf/NaN as NA in-place (num_mat refcount=1
    # because sel_mat has not yet been extracted).  Reusing fin_mask for the
    # count step avoids a second full scan of the ~440 MB matrix.
    fin_mask <- is.finite(num_mat)
    num_mat[!fin_mask] <- NA_real_                   # in-place: no copy
    # Extract sel_mat AFTER NA-marking so it inherits the NAs and needs no
    # second !is.finite pass.
    sel_mat <- num_mat[mask, , drop = FALSE]
    # baseline_fin: full matrix for all-rows baseline, or a row-subset otherwise.
    baseline_fin <- if (all(baseline_mask)) num_mat
                    else num_mat[baseline_mask, , drop = FALSE]
    fin_bl <- if (all(baseline_mask)) fin_mask
              else fin_mask[baseline_mask, , drop = FALSE]

    # Fully vectorized stats — no per-column function calls.
    # Fast path: when every baseline value is finite skip na.rm overhead in
    # colMeans / colSums (the most common case for real data).
    # Sample variance via sum-of-squares (ddof=1, identical to stats::sd):
    #   var = (sum(x^2) - n * mean^2) / (n - 1)
    # The fast path needs every value finite, not only the baseline rows: with an
    # explicit baseline (compare A with B) the selection can hold rows outside it.
    if (all(fin_mask)) {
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
    var_v    <- (sumsq_v - n_fin_v * mean_all_v^2) / pmax(n_fin_v - 1L, 1L)
    sd_all_v <- sqrt(pmax(var_v, 0))
    sd_all_v[n_fin_v < 2L] <- NA_real_   # guard: fewer than 2 finite values

    for (k in seq_along(num_idx)) {
      sd_k <- sd_all_v[k]
      if (is.na(sd_k) || sd_k < 1e-12) next
      ms_k <- mean_sel_v[k]
      ma_k <- mean_all_v[k]
      eff  <- (ms_k - ma_k) / sd_k
      num_results[[length(num_results) + 1L]] <- list(
        column       = col_names[num_idx[k]],
        isDatetime   = (col_kinds[num_idx[k]] == "datetime"),
        meanSelected = if (is.finite(ms_k)) ms_k else NULL,
        meanAll      = ma_k,
        effect       = eff
      )
    }
  }

  # --- Categorical: per-column share comparison (unchanged) ------------------
  for (j in cat_idx) {
    col        <- df[[j]][kept_idx + 1L]
    all_c      <- as.character(col)
    baseline_c <- all_c[baseline_mask]
    sel_c      <- all_c[mask]
    non_na_all <- baseline_c[!is.na(baseline_c)]
    non_na_sel <- sel_c[!is.na(sel_c)]
    levs       <- unique(non_na_all)
    for (lv in levs) {
      share_all <- sum(non_na_all == lv) / max(1L, length(non_na_all))
      share_sel <- sum(non_na_sel == lv) / max(1L, length(non_na_sel))
      eff <- share_sel - share_all
      cat_results[[length(cat_results) + 1L]] <- list(
        column = col_names[j], value = lv,
        shareSelected = share_sel, shareAll = share_all, effect = eff
      )
    }
  }

  # Sort by abs(effect), keep top-N
  .sort_top <- function(lst, n) {
    if (length(lst) == 0) return(list())
    effs <- sapply(lst, function(x) abs(x$effect))
    ord  <- order(effs, decreasing = TRUE)[seq_len(min(n, length(lst)))]
    lst[ord]
  }

  n_baseline_total <- if (use_baseline) sum(baseline_mask) else n_kept
  .ok(
    selected    = n_sel,
    total       = n_baseline_total,
    sampled     = FALSE,
    numeric     = .sort_top(num_results, max_top),
    categorical = .sort_top(cat_results, max_top * 5L)
  )
})

# ---------------------------------------------------------------------------
# describe_groups
# ---------------------------------------------------------------------------

describe_groups <- .guard(function(job_id, codes_path, k, columns) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  n_kept <- length(job$kept_idx)
  codes  <- readBin(codes_path, "integer", n = n_kept, size = 2L, signed = FALSE,
                    endian = "little")
  k      <- as.integer(k)
  cols   <- as.integer(columns)
  df     <- job$df
  col_names <- names(df)
  kept_idx  <- job$kept_idx

  n_groups <- max(codes) + 1L
  group_names <- character(n_groups)

  for (g in seq_len(n_groups)) {
    grp_mask <- (codes == (g - 1L))
    grp_rows <- kept_idx[grp_mask] + 1L
    all_rows <- kept_idx + 1L
    top_terms <- character(0)
    for (ci in cols) {
      col <- df[[ci + 1L]][all_rows]
      ck  <- .col_kind(col)
      if (ck$kind %in% c("numeric", "bool", "datetime")) {
        grp_col <- suppressWarnings(as.double(col[grp_mask]))
        all_col <- suppressWarnings(as.double(col))
        fin_grp <- grp_col[is.finite(grp_col)]
        fin_all <- all_col[is.finite(all_col)]
        if (length(fin_all) < 2) next
        sd_all <- stats::sd(fin_all)
        if (is.na(sd_all) || sd_all < 1e-12) next
        eff <- (mean(fin_grp) - mean(fin_all)) / sd_all
        if (abs(eff) > 0.3) {
          dir <- if (eff > 0) "high" else "low"
          top_terms <- c(top_terms, paste0(col_names[ci + 1L], "=", dir))
        }
      } else if (ck$kind == "categorical") {
        grp_c <- as.character(col[grp_mask])
        all_c <- as.character(col)
        if (length(grp_c) == 0) next
        # Most common value in group
        tbl <- sort(table(grp_c[!is.na(grp_c)]), decreasing = TRUE)
        if (length(tbl) == 0) next
        top_val   <- names(tbl)[1]
        share_grp <- tbl[1] / max(1L, length(grp_c))
        share_all <- sum(all_c == top_val, na.rm = TRUE) / max(1L, length(all_c))
        if (share_grp > share_all * 1.5) {
          top_terms <- c(top_terms, paste0(col_names[ci + 1L], "=", top_val))
        }
      }
    }
    top_terms <- utils::head(top_terms, k)
    group_names[g] <- if (length(top_terms) > 0) paste(top_terms, collapse = ", ") else paste0("Group ", g - 1L)
  }

  .ok(names = I(group_names))
})

# ---------------------------------------------------------------------------
# add_coordinates
# ---------------------------------------------------------------------------

add_coordinates <- .guard(function(job_id, xy_path = "", x_name = NULL, y_name = NULL, z_name = NULL) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  if (!is.null(job$mirai_handle) && job$task == "project") {
    # Wait for project to finish
    deadline <- proc.time()[["elapsed"]] + 10.0
    while (is.null(job$xy) && proc.time()[["elapsed"]] < deadline) {
      Sys.sleep(0.1)
      job <- .poll_mirai(job_id, job)
    }
  }

  xy_data <- NULL
  if (nchar(xy_path %||% "") > 0) {
    xy_flat <- readBin(xy_path, "double", n = length(job$kept_idx) * 3L, size = 4L, endian = "little")
    nd <- length(xy_flat) / length(job$kept_idx)
    xy_data <- matrix(xy_flat, ncol = nd, byrow = TRUE)
  } else if (!is.null(job$xy)) {
    xy_data <- job$xy
  } else {
    stop("No xy coordinates available. Run project() first or supply an xy_path.")
  }

  nd <- ncol(xy_data)
  xn <- if (!is.null(x_name) && nchar(x_name) > 0) x_name else "umap_x"
  yn <- if (!is.null(y_name) && nchar(y_name) > 0) y_name else "umap_y"
  zn <- if (nd >= 3L) (if (!is.null(z_name) && nchar(z_name) > 0) z_name else "umap_z") else NULL

  # Matrices cannot hold named columns: return a new matrix with coords appended.
  if (identical(job$frame_kind, "r.matrix")) {
    n_rows  <- nrow(job$df)
    x_col   <- rep(NA_real_, n_rows)
    y_col   <- rep(NA_real_, n_rows)
    kept_1b <- job$kept_idx + 1L
    x_col[kept_1b] <- as.double(xy_data[, 1])
    y_col[kept_1b] <- as.double(xy_data[, 2])
    new_mat <- cbind(as.matrix(job$df), x_col, y_col)
    if (!is.null(zn)) {
      z_col <- rep(NA_real_, n_rows)
      z_col[kept_1b] <- as.double(xy_data[, 3])
      new_mat <- cbind(new_mat, z_col)
    }
    col_names <- c(xn, yn, if (!is.null(zn)) zn)
    colnames(new_mat)[(ncol(new_mat) - length(col_names) + 1L):ncol(new_mat)] <- col_names
    target <- if (nchar(job$name) > 0) paste0(job$name, "_with_coords") else "atlas_with_coords"
    assign(target, new_mat, envir = globalenv())
    .jobs[[job_id]] <<- job
    return(.ok(variable = target, columns = I(col_names),
               note = paste0(
                 "R matrices cannot hold named columns. ",
                 "The coordinates were appended as the last ", length(col_names),
                 " columns of a new matrix '", target, "'."
               )))
  }

  df     <- job$df
  n_rows <- nrow(df)
  x_col  <- rep(NA_real_, n_rows)
  y_col  <- rep(NA_real_, n_rows)
  if (!is.null(zn)) z_col <- rep(NA_real_, n_rows)

  kept_idx_1b <- job$kept_idx + 1L
  x_col[kept_idx_1b] <- as.double(xy_data[, 1])
  y_col[kept_idx_1b] <- as.double(xy_data[, 2])

  if (is.data.frame(df)) {
    df[[xn]] <- x_col
    df[[yn]] <- y_col
    if (!is.null(zn)) df[[zn]] <- z_col
  }

  varname <- job$name
  assign(varname, df, envir = globalenv())
  job$df <- df
  .jobs[[job_id]] <<- job

  added_cols <- c(xn, yn)
  if (!is.null(zn)) added_cols <- c(added_cols, zn)
  .ok(variable = varname, columns = I(added_cols))
})

# ---------------------------------------------------------------------------
# time_values
# ---------------------------------------------------------------------------

time_values <- .guard(function(job_id, col) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  col  <- as.integer(col)
  df   <- job$df
  vals <- .col_values_kept(df, col, job$kept_idx)
  ck   <- .col_kind(df[[col + 1L]])
  dvals <- .col_to_double(vals, ck$kind)
  n_kept <- length(dvals)
  fin   <- dvals[is.finite(dvals)]

  if (length(fin) == 0) {
    normed <- rep(0.0, n_kept)
    return(.ok(file = NULL, min = 0.0, max = 1.0, length = n_kept))
  }

  v_min <- min(fin)
  v_max <- max(fin)
  rng   <- v_max - v_min
  normed <- if (rng < 1e-12) rep(0.0, n_kept) else (dvals - v_min) / rng
  normed[!is.finite(normed)] <- 0.0

  uid   <- .uid8()
  fname <- paste0("time_values_", uid, ".f32")
  .write_f32(normed, file.path(job$job_dir, fname))
  .ok(file = fname, min = v_min, max = v_max, length = n_kept)
})

# ---------------------------------------------------------------------------
# write_labels
# ---------------------------------------------------------------------------

write_labels <- .guard(function(job_id, codes_path, names_vec, column, keep_others = TRUE) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")

  # Matrices cannot hold string columns.
  if (identical(job$frame_kind, "r.matrix")) {
    return(.to_json(list(
      ok = FALSE,
      error = paste0(
        "write_labels is not available for R matrices: matrices cannot hold ",
        "named string columns. Use selection_frame to create a subset, ",
        "or convert to a data.frame first: df <- as.data.frame(mat)."
      ),
      unsupported = TRUE
    )))
  }

  n_kept <- length(job$kept_idx)
  codes  <- readBin(codes_path, "integer", n = n_kept, size = 2L, signed = FALSE,
                    endian = "little")
  names_vec <- as.character(names_vec)
  df        <- job$df

  # Build label vector for all original rows
  n_rows <- nrow(df)
  labels <- rep(NA_character_, n_rows)
  kept_idx_1b <- job$kept_idx + 1L

  for (i in seq_len(n_kept)) {
    code <- codes[i]
    if (code < length(names_vec)) {
      labels[kept_idx_1b[i]] <- names_vec[code + 1L]
    }
  }

  # Build the full labels vector.
  col <- column
  if (isTRUE(keep_others) && col %in% names(df)) {
    existing <- as.character(df[[col]])
    # Where we have new labels, use them; otherwise keep existing.
    has_new <- !is.na(labels[kept_idx_1b])
    out_labels <- existing
    out_labels[kept_idx_1b[has_new]] <- labels[kept_idx_1b][has_new]
    labels_full <- rep(NA_character_, n_rows)
    labels_full[kept_idx_1b] <- out_labels[kept_idx_1b]
    non_kept <- setdiff(seq_len(n_rows), kept_idx_1b)
    if (length(non_kept) > 0) labels_full[non_kept] <- existing[non_kept]
  } else {
    labels_full <- labels
  }

  if (HAS_DT && data.table::is.data.table(df)) {
    # Modify the original data.table in globalenv in-place (preserves address).
    # df[[col]] <- ... would trigger copy-on-modify; data.table::set() avoids that.
    dt_ref <- get(job$name, envir = globalenv(), inherits = FALSE)
    data.table::set(dt_ref, j = col, value = labels_full)
    job$df <- dt_ref
  } else {
    # For data.frame / tibble: copy-then-assign preserves class.
    df[[col]] <- labels_full
    assign(job$name, df, envir = globalenv())
    job$df <- df
  }
  .jobs[[job_id]] <<- job

  n_labeled <- sum(!is.na(labels))
  .ok(variable = job$name, column = col, rows = n_labeled)
})

# ---------------------------------------------------------------------------
# exact_umap / anchor_umap
# ---------------------------------------------------------------------------

exact_umap <- .guard(function(job_id, params_json = "{}") {
  if (!HAS_UWOT) {
    return(.to_json(list(ok = FALSE,
      error = "Install the 'uwot' package for exact UMAP.",
      unsupported = TRUE)))
  }
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$features)) stop("prepare() has not completed yet.")

  # Set running state so waitForJob polling works correctly.
  job$task    <- "exact"
  job$stage   <- "running"
  job$started <- proc.time()[["elapsed"]]
  job$result  <- list()
  job$outputs <- list()
  .jobs[[job_id]] <<- job

  params  <- jsonlite::fromJSON(params_json, simplifyVector = FALSE)
  n_nbrs  <- as.integer(params$nNeighbors  %||% 15L)
  min_d   <- as.double(params$minDist      %||% 0.1)
  spread  <- as.double(params$spread       %||% 1.0)
  metric  <- params$metric                 %||% "euclidean"
  n_epoch <- as.integer(params$nEpochs     %||% 200L)
  seed    <- as.integer(params$seed        %||% 42L)
  dims_nd <- as.integer(params$dims        %||% 2L)

  x <- matrix(as.double(job$features), nrow = nrow(job$features))
  n <- nrow(x)

  t0 <- proc.time()[["elapsed"]]
  result <- .with_saved_seed(function() {
    set.seed(seed)
    uwot::umap(x, n_neighbors = n_nbrs, min_dist = min_d, spread = spread,
               metric = metric, n_epochs = n_epoch, n_components = dims_nd,
               ret_model = FALSE, verbose = FALSE)
  })
  secs <- proc.time()[["elapsed"]] - t0

  uid    <- .uid8()
  fname  <- paste0("xy_", uid, ".f32")
  .write_f32(as.vector(t(result)), file.path(job$job_dir, fname))

  job$xy      <- result
  job$stage   <- "done"
  job$progress <- 1.0
  job$result  <- list(nRows = n, seconds = secs, backend = "uwot")
  job$outputs <- list(list(kind = "xy", file = fname, dtype = "f32",
                           shape = I(c(n, dims_nd)), offset = 0L))
  .jobs[[job_id]] <<- job

  .ok(jobId = job_id)
})

anchor_umap <- .guard(function(job_id, params_json = "{}") {
  if (!HAS_UWOT) {
    return(.to_json(list(ok = FALSE,
      error = "Install the 'uwot' package for anchor UMAP.",
      unsupported = TRUE)))
  }
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$anchors)) stop("prepare() has not completed yet.")

  # Set running state so waitForJob polling works correctly.
  # R runs anchor_umap synchronously; stage is set to "done" before returning.
  job$task    <- "anchor-umap"
  job$stage   <- "running"
  job$started <- proc.time()[["elapsed"]]
  job$result  <- list()
  job$outputs <- list()
  .jobs[[job_id]] <<- job

  params  <- jsonlite::fromJSON(params_json, simplifyVector = FALSE)
  n_nbrs  <- as.integer(params$nNeighbors  %||% 15L)
  min_d   <- as.double(params$minDist      %||% 0.1)
  spread  <- as.double(params$spread       %||% 1.0)
  metric  <- params$metric                 %||% "euclidean"
  n_epoch <- as.integer(params$nEpochs     %||% 200L)
  seed    <- as.integer(params$seed        %||% 42L)
  dims_nd <- as.integer(params$dims        %||% 2L)

  x <- matrix(as.double(job$anchors), nrow = nrow(job$anchors))
  n_anchors <- nrow(x)

  t0 <- proc.time()[["elapsed"]]
  result <- .with_saved_seed(function() {
    set.seed(seed)
    uwot::umap(x, n_neighbors = min(n_nbrs, n_anchors - 1L), min_dist = min_d,
               spread = spread, metric = metric, n_epochs = n_epoch,
               n_components = dims_nd, ret_model = FALSE, verbose = FALSE)
  })
  secs <- proc.time()[["elapsed"]] - t0

  fname <- paste0("anchor_xy_", .uid8(), ".f32")
  .write_f32(as.vector(t(result)), file.path(job$job_dir, fname))

  job$stage    <- "done"
  job$progress <- 1.0
  job$result   <- list(file = fname, dtype = "f32",
                       length = n_anchors * dims_nd,
                       shape = I(c(n_anchors, dims_nd)),
                       seconds = secs)
  .jobs[[job_id]] <<- job

  .ok(jobId = job_id)
})

# ---------------------------------------------------------------------------
# tracks
# ---------------------------------------------------------------------------

tracks <- .guard(function(job_id, id_col, time_col, nd = 2L, xy_path = "") {
  job      <- .get_job(job_id)
  job      <- .poll_mirai(job_id, job)
  if (is.null(job$kept_idx)) stop("prepare() has not completed yet.")
  id_col   <- as.integer(id_col)
  time_col <- as.integer(time_col)
  nd       <- as.integer(nd)
  df       <- job$df
  kept_idx_1b <- job$kept_idx + 1L
  n <- length(kept_idx_1b)

  ids_raw   <- df[[id_col + 1L]][kept_idx_1b]
  times_raw <- df[[time_col + 1L]][kept_idx_1b]
  time_kind <- .col_kind(df[[time_col + 1L]])$kind
  times_f   <- as.double(.col_to_double(times_raw, time_kind))

  # Map ids to 0-based integer codes
  uid_ids   <- sort(unique(ids_raw[!is.na(ids_raw)]))
  id_codes  <- match(ids_raw, uid_ids) - 1L
  id_codes[is.na(id_codes)] <- 0L

  # Lexsort: primary = id_codes, secondary = times_f (NA last)
  times_sort <- times_f; times_sort[is.na(times_sort)] <- Inf
  order_idx  <- order(id_codes, times_sort)
  ids_s      <- as.integer(id_codes[order_idx])
  times_s    <- times_f[order_idx]

  # Normalize times to [0, 1]
  finite_t <- times_s[is.finite(times_s)]
  if (length(finite_t) >= 2L) {
    t_lo <- min(finite_t); t_hi <- max(finite_t)
    if (t_hi > t_lo) times_norm <- (times_s - t_lo) / (t_hi - t_lo) else times_norm <- rep(0.0, n)
  } else {
    times_norm <- rep(0.0, n)
  }
  times_norm[!is.finite(times_norm)] <- 0.0
  times_norm <- as.double(pmin(pmax(times_norm, 0.0), 1.0))

  # Compute starts and lengths for each track
  rle_res  <- rle(ids_s)
  lengths_arr <- as.integer(rle_res$lengths)
  starts_arr  <- as.integer(c(0L, cumsum(lengths_arr)[-length(lengths_arr)]))
  n_tracks    <- length(lengths_arr)

  # XY layout
  job_xy <- NULL
  if (!is.null(job$xy)) {
    job_xy <- job$xy
  } else if (nchar(xy_path %||% "") > 0) {
    raw <- readBin(xy_path, "double", n = n * 3L, size = 4L, endian = "little")
    actual_nd <- if (n > 0 && length(raw) %% n == 0) length(raw) %/% n else nd
    job_xy <- matrix(raw, nrow = n, ncol = actual_nd, byrow = TRUE)
  }
  if (is.null(job_xy)) stop("Layout not ready — run project() first or supply xy_path.")
  nd_actual <- min(nd, ncol(job_xy))
  xy_s <- job_xy[order_idx, seq_len(nd_actual), drop = FALSE]

  # Tab20 palette (same 20 colours as Python reference)
  tab20 <- list(
    c(31,119,180), c(174,199,232), c(255,127,14), c(255,187,120),
    c(44,160,44),  c(152,223,138), c(214,39,40),  c(255,152,150),
    c(148,103,189),c(197,176,213), c(140,86,75),  c(196,156,148),
    c(227,119,194),c(247,182,210), c(127,127,127),c(199,199,199),
    c(188,189,34), c(219,219,141), c(23,190,207), c(158,218,229)
  )
  id_colors <- integer(0)
  for (i in seq_len(n_tracks)) {
    rgb <- tab20[[(i - 1L) %% 20L + 1L]]
    id_colors <- c(id_colors, rgb[1], rgb[2], rgb[3], 255L)
  }

  suffix <- .uid8()
  xy_file      <- paste0("tracks_xy_",      suffix, ".f32")
  starts_file  <- paste0("tracks_starts_",  suffix, ".u32")
  lengths_file <- paste0("tracks_lengths_", suffix, ".u32")
  time_file    <- paste0("tracks_time_",    suffix, ".f32")
  id_file      <- paste0("tracks_ids_",     suffix, ".u32")

  .write_f32(as.vector(t(xy_s)),             file.path(job$job_dir, xy_file))
  .write_u32(starts_arr,                     file.path(job$job_dir, starts_file))
  .write_u32(lengths_arr,                    file.path(job$job_dir, lengths_file))
  .write_f32(times_norm,                     file.path(job$job_dir, time_file))
  .write_u32(as.integer(ids_s),              file.path(job$job_dir, id_file))

  .ok(xy_file = xy_file, starts_file = starts_file, lengths_file = lengths_file,
      time_file = time_file, id_file = id_file,
      id_colors = I(id_colors), n_tracks = n_tracks, n_points = n)
})

# ---------------------------------------------------------------------------
# Overlay layer state
# ---------------------------------------------------------------------------

# Each overlay is a named element in job$overlays:
# list(name=varname, features=matrix, kept_idx=integer, n_original=int)

.overlay_apply_transforms <- function(job, ov_df) {
  # Match feature columns by name
  if (is.null(job$feature_cols)) stop("Job has no feature column info (run prepare first).")
  col_names <- names(job$df)[job$feature_cols + 1L]
  ov_names  <- names(ov_df)

  # Check for missing columns
  missing_cols <- setdiff(col_names, ov_names)
  if (length(missing_cols) > 0) {
    shown <- paste(utils::head(missing_cols, 5), collapse = ", ")
    stop(sprintf("Overlay is missing feature column(s): %s%s. The overlay must have all %d feature columns.",
                 shown,
                 if (length(missing_cols) > 5) sprintf(" (and %d more)", length(missing_cols) - 5L) else "",
                 length(col_names)))
  }

  ov_cols <- match(col_names, ov_names) - 1L  # 0-based
  d <- length(ov_cols)
  n <- nrow(ov_df)

  # Read and drop NA rows
  x <- matrix(NA_real_, nrow = n, ncol = d)
  for (j in seq_len(d)) {
    cv    <- ov_df[[ov_cols[j] + 1L]]
    kind  <- .col_kind(cv)$kind
    x[, j] <- .col_to_double(cv, kind)
  }
  keep <- stats::complete.cases(x)
  kept_idx <- which(keep) - 1L  # 0-based
  x <- x[keep, , drop = FALSE]
  if (nrow(x) == 0L) stop("All overlay rows contain missing values in the feature columns.")

  # Apply standardization
  if (!is.null(job$scale_mean) && !is.null(job$scale_inv)) {
    x <- sweep(x, 2L, as.double(job$scale_mean), "-")
    x <- sweep(x, 2L, as.double(job$scale_inv),  "*")
  }

  # Apply PCA
  if (!is.null(job$pca_comps) && !is.null(job$pca_mean)) {
    x <- sweep(matrix(as.double(x), nrow = nrow(x)), 2L, as.double(job$pca_mean), "-") %*%
         t(matrix(as.double(job$pca_comps), nrow = nrow(job$pca_comps)))
  }

  list(features = matrix(as.single(x), nrow = nrow(x)), kept_idx = kept_idx, n_original = n)
}

# ---------------------------------------------------------------------------
# prepare_overlay
# ---------------------------------------------------------------------------

prepare_overlay <- .guard(function(job_id, overlay_name, layer_id) {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  if (is.null(job$features)) stop("Run prepare() on the base DataFrame before adding an overlay.")

  ov_df <- tryCatch(.get_frame(overlay_name),
                    error = function(e) stop(sprintf("Cannot load overlay variable '%s': %s",
                                                     overlay_name, conditionMessage(e))))

  # Validate columns eagerly before async dispatch
  col_names <- names(job$df)[job$feature_cols + 1L]
  missing_cols <- setdiff(col_names, names(ov_df))
  if (length(missing_cols) > 0) {
    shown <- paste(utils::head(missing_cols, 5), collapse = ", ")
    return(.err(sprintf("Overlay '%s' is missing feature column(s): %s%s.",
                        overlay_name, shown,
                        if (length(missing_cols) > 5) sprintf(" (and %d more)", length(missing_cols) - 5L) else "")))
  }

  # Overlay transforms are fast (just matrix ops), run synchronously
  res <- tryCatch(
    .overlay_apply_transforms(job, ov_df),
    error = function(e) list(error = conditionMessage(e))
  )
  if (!is.null(res$error)) return(.err(res$error))

  if (is.null(job$overlays)) job$overlays <- list()
  job$overlays[[layer_id]] <- list(
    name       = overlay_name,
    features   = res$features,
    kept_idx   = res$kept_idx,
    n_original = res$n_original,
    xy         = NULL
  )
  # Update job state so wait_job/status() sees stage="done" immediately.
  job$task    <- paste0("prepare_overlay-", layer_id)
  job$stage   <- "done"
  job$error   <- NULL
  job$result  <- list(layerId = layer_id, nRows = res$n_original,
                      nKept = nrow(res$features), dims = ncol(res$features))
  job$outputs <- list()
  .jobs[[job_id]] <<- job

  .ok(jobId = job_id)
})

# ---------------------------------------------------------------------------
# project_overlay
# ---------------------------------------------------------------------------

project_overlay <- .guard(function(job_id, layer_id, anchor_xy_path, opts_json = "{}") {
  job <- .get_job(job_id)
  job <- .poll_mirai(job_id, job)
  ov  <- job$overlays[[layer_id]]
  if (is.null(ov)) stop(sprintf("No overlay prepared for layer '%s'. Call prepare_overlay first.", layer_id))
  if (is.null(job$anchor_pos)) stop("Base job anchors not available. Run prepare() on the base DataFrame first.")

  opts    <- jsonlite::fromJSON(opts_json, simplifyVector = FALSE)
  metric  <- opts$metric  %||% "euclidean"
  dims_nd <- as.integer(opts$dims %||% 2L)
  k_nbr   <- 10L

  n_anchors <- length(job$anchor_pos)
  anchor_xy_flat <- readBin(anchor_xy_path, "double", n = n_anchors * dims_nd,
                             size = 4L, endian = "little")
  anchor_xy <- matrix(anchor_xy_flat, nrow = n_anchors, ncol = dims_nd, byrow = TRUE)

  x <- matrix(as.double(ov$features), nrow = nrow(ov$features))
  n <- nrow(x)

  nbr <- .knn_brute(x, matrix(as.double(job$anchors), nrow = nrow(job$anchors)),
                    k = k_nbr, metric = metric)

  nq_p  <- nrow(nbr$indices)
  k_act <- ncol(nbr$indices)
  idx1b <- nbr$indices + 1L
  dsq_m <- nbr$dists_sq
  row_max_dsq <- if (k_act == 1L) as.vector(dsq_m) else apply(dsq_m, 1L, max)
  eps_v       <- pmax(row_max_dsq * 1e-6, 1e-20)
  all_zero    <- row_max_dsq < 1e-12
  w_raw <- 1.0 / (dsq_m + eps_v)
  if (any(all_zero)) w_raw[all_zero, ] <- 1.0 / k_act
  w <- w_raw / rowSums(w_raw)

  xy_placed <- matrix(0.0, n, dims_nd)
  for (di in seq_len(dims_nd)) {
    anch_d <- matrix(anchor_xy[as.vector(idx1b), di], nq_p, k_act)
    xy_placed[, di] <- rowSums(w * anch_d)
  }

  safe_id  <- gsub("[/\\\\]", "_", layer_id)
  uid      <- .uid8()
  fname    <- paste0("overlay_", safe_id, "_xy_", uid, ".f32")
  .write_f32(as.vector(t(xy_placed)), file.path(job$job_dir, fname))

  ov$xy <- xy_placed
  job$overlays[[layer_id]] <- ov
  # Update job state so wait_job/status() sees stage="done" with overlayXy output.
  job$task    <- paste0("project_overlay-", layer_id)
  job$stage   <- "done"
  job$error   <- NULL
  job$result  <- list(nRows = n, dims = dims_nd, layerId = layer_id)
  job$outputs <- list(list(kind = "overlayXy", file = fname, dtype = "f32",
                           shape = I(c(n, dims_nd)), offset = 0L, layerId = layer_id))
  .jobs[[job_id]] <<- job

  .ok(jobId = job_id)
})

# ---------------------------------------------------------------------------
# remove_overlay
# ---------------------------------------------------------------------------

remove_overlay <- .guard(function(job_id, layer_id) {
  job     <- .get_job(job_id)
  removed <- !is.null(job$overlays[[layer_id]])
  if (removed) job$overlays[[layer_id]] <- NULL
  .jobs[[job_id]] <<- job
  .ok(removed = removed)
})

# ---------------------------------------------------------------------------
# overlay_rows
# ---------------------------------------------------------------------------

overlay_rows <- .guard(function(job_id, layer_id, indices, columns = NULL) {
  job <- .get_job(job_id)
  ov  <- job$overlays[[layer_id]]
  if (is.null(ov)) return(.err(sprintf("Overlay layer '%s' not found.", layer_id)))

  ov_df   <- tryCatch(.get_frame(ov$name),
                      error = function(e) stop(sprintf("Cannot load overlay variable '%s': %s",
                                                       ov$name, conditionMessage(e))))
  col_names <- names(ov_df)
  n_cols    <- length(col_names)
  col_set   <- if (!is.null(columns)) as.integer(columns) else seq_len(n_cols) - 1L

  result <- list()
  for (i_raw in indices) {
    i   <- as.integer(i_raw)
    key <- as.character(i)
    if (i >= 0L && i < length(ov$kept_idx)) {
      orig <- ov$kept_idx[i + 1L] + 1L  # 1-based original row
      pairs <- list()
      for (ci in col_set) {
        if (ci >= 0L && ci < n_cols) {
          nm  <- col_names[ci + 1L]
          val <- .fmt(ov_df[[ci + 1L]][orig])
          pairs <- c(pairs, list(I(c(nm, val))))
        }
      }
      pairs <- utils::head(pairs, 200L)
      result[[key]] <- pairs
    }
  }
  .ok(values = result)
})

# ---------------------------------------------------------------------------
# overlay_selection_frame
# ---------------------------------------------------------------------------

overlay_selection_frame <- .guard(function(job_id, layer_id, mask_path, base_name = NULL) {
  job <- .get_job(job_id)
  ov  <- job$overlays[[layer_id]]
  if (is.null(ov)) return(.err(sprintf("Overlay layer '%s' not found.", layer_id)))

  n       <- length(ov$kept_idx)
  packed  <- readBin(mask_path, "raw", n = ceiling(n / 8))
  if (length(packed) < ceiling(n / 8)) {
    return(.err(sprintf("Mask has too few bytes (%d) for %d overlay rows.", length(packed), n)))
  }
  mask <- logical(n)
  for (byte_i in seq_len(length(packed))) {
    byte_val <- as.integer(packed[byte_i])
    for (bit_i in 0:7) {
      pos <- (byte_i - 1L) * 8L + bit_i + 1L
      if (pos > n) break
      mask[pos] <- bitwAnd(byte_val, bitwShiftL(1L, bit_i)) != 0L
    }
  }

  orig_indices <- sort(ov$kept_idx[mask] + 1L)  # 1-based for R indexing
  if (length(orig_indices) == 0L) return(.err("Nothing is selected in this overlay."))

  ov_df  <- tryCatch(.get_frame(ov$name),
                     error = function(e) stop(sprintf("Cannot load overlay '%s': %s",
                                                      ov$name, conditionMessage(e))))
  ns     <- globalenv()
  base   <- if (!is.null(base_name) && nchar(base_name) > 0) base_name else
              if (grepl("^[A-Za-z.][A-Za-z0-9._]*$", ov$name)) ov$name else "atlas_overlay"
  varname <- paste0(base, "_selection")
  i <- 2L
  while (exists(varname, envir = ns, inherits = FALSE)) {
    varname <- paste0(base, "_selection_", i)
    i <- i + 1L
  }

  assign(varname, ov_df[orig_indices, , drop = FALSE], envir = ns)
  .ok(variable = varname, rows = length(orig_indices))
})

# ---------------------------------------------------------------------------
# describe_overlay
# ---------------------------------------------------------------------------

describe_overlay <- .guard(function(job_id, layer_id) {
  job <- .get_job(job_id)
  ov  <- job$overlays[[layer_id]]
  if (is.null(ov)) return(.err(sprintf("Overlay layer '%s' not found.", layer_id)))

  ov_df <- tryCatch(.get_frame(ov$name),
                    error = function(e) stop(sprintf("Cannot load overlay '%s': %s",
                                                     ov$name, conditionMessage(e))))
  cols <- vector("list", ncol(ov_df))
  for (j in seq_along(cols)) {
    ck <- .col_kind(ov_df[[j]])
    cols[[j]] <- list(index = j - 1L, name = names(ov_df)[j],
                      dtype = ck$dtype, kind = ck$kind,
                      null_frac = NULL, n_unique_est = NULL)
  }
  .ok(columns = cols)
})

# ---------------------------------------------------------------------------
# search_overlay
# ---------------------------------------------------------------------------

search_overlay <- .guard(function(job_id, layer_id, column, query, limit = 100000L) {
  if (!nchar(query %||% "")) return(.ok(file = NULL, count = 0L))

  job <- .get_job(job_id)
  ov  <- job$overlays[[layer_id]]
  if (is.null(ov)) return(.err(sprintf("Overlay layer '%s' not found.", layer_id)))

  ov_df   <- tryCatch(.get_frame(ov$name),
                      error = function(e) stop(sprintf("Cannot load overlay '%s': %s",
                                                       ov$name, conditionMessage(e))))
  col     <- as.integer(column) + 1L  # 1-based
  if (col < 1L || col > ncol(ov_df)) return(.err(sprintf("Column index %d out of range.", col - 1L)))

  kept_rows <- ov$kept_idx + 1L  # 1-based original row indices
  vals <- as.character(ov_df[[col]][kept_rows])
  q_low <- tolower(query)
  mask  <- !is.na(vals) & grepl(q_low, tolower(vals), fixed = TRUE)
  pos   <- which(mask) - 1L  # 0-based overlay position
  if (length(pos) > limit) pos <- pos[seq_len(limit)]

  fname <- paste0("search_overlay_", gsub("[/\\\\]", "_", layer_id), "_",
                  format(as.integer(proc.time()[["elapsed"]] * 1000), scientific = FALSE), ".u32")
  .write_u32(as.integer(pos), file.path(job$job_dir, fname))
  .ok(file = fname, count = length(pos))
})

# ---------------------------------------------------------------------------
# hist_values_overlay
# ---------------------------------------------------------------------------

hist_values_overlay <- .guard(function(job_id, layer_id, column) {
  job <- .get_job(job_id)
  ov  <- job$overlays[[layer_id]]
  if (is.null(ov)) return(.err(sprintf("Overlay layer '%s' not found.", layer_id)))

  ov_df   <- tryCatch(.get_frame(ov$name),
                      error = function(e) stop(sprintf("Cannot load overlay '%s': %s",
                                                       ov$name, conditionMessage(e))))
  col     <- as.integer(column) + 1L  # 1-based
  if (col < 1L || col > ncol(ov_df)) return(.err(sprintf("Column index %d out of range.", col - 1L)))

  cv      <- ov_df[[col]][ov$kept_idx + 1L]
  kind    <- .col_kind(cv)$kind
  fv      <- as.double(.col_to_double(cv, kind))

  fname   <- paste0("hist_ov_", gsub("[/\\\\]", "_", layer_id), "_", col - 1L, "_",
                    format(as.integer(proc.time()[["elapsed"]] * 1000), scientific = FALSE), ".f32")
  fpath   <- file.path(job$job_dir, fname)
  .write_f32(fv, fpath)
  .ok(file = fname, dtype = "f32", length = length(fv))
})

# ---------------------------------------------------------------------------
# Permanently unsupported (Python-only or out of scope)
# ---------------------------------------------------------------------------

.unsupported <- function(fn_name) {
  .guard(function(...) {
    .to_json(list(ok = FALSE,
      error = paste0("'", fn_name, "' is not supported in the R helper (R 0.1.0)."),
      unsupported = TRUE))
  })
}

export_datamapplot <- .unsupported("export_datamapplot")
