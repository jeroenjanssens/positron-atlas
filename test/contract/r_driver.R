#!/usr/bin/env Rscript
# R contract driver for the kernel contract test suite.
#
# Speaks the same JSON-lines protocol as py_driver.py:
#   Request  (stdin):  {"fn": "<name>", "args": [...]}
#   Response (stdout): <kernel JSON result, with _job_dir added for create_job>
#
# Sources r/positron_atlas_kernel.R into a private environment.
# If the file does not exist, emits a skip signal and exits cleanly.

# Resolve the repo root relative to this script's location.
args_all <- commandArgs(trailingOnly = FALSE)
script_idx <- which(startsWith(args_all, "--file="))
if (length(script_idx) > 0) {
  SCRIPT_DIR <- dirname(normalizePath(sub("--file=", "", args_all[script_idx])))
} else {
  SCRIPT_DIR <- getwd()
}
ROOT <- normalizePath(file.path(SCRIPT_DIR, "..", ".."), mustWork = FALSE)

KERNEL_PATH <- file.path(ROOT, "r", "positron_atlas_kernel.R")

if (!file.exists(KERNEL_PATH)) {
  cat('{"ok":false,"error":"r/positron_atlas_kernel.R not found","skip":true}\n')
  flush(stdout())
  quit(status = 0)
}

# --- load jsonlite -----------------------------------------------------------
if (!requireNamespace("jsonlite", quietly = TRUE)) {
  cat('{"ok":false,"error":"jsonlite is not installed","skip":true}\n')
  flush(stdout())
  quit(status = 0)
}

library(jsonlite, warn.conflicts = FALSE)

# --- source the kernel into a private environment ----------------------------
kern_env <- new.env(parent = baseenv())
source(KERNEL_PATH, local = kern_env)

# --- load fixtures -----------------------------------------------------------
FIXTURES_DIR <- file.path(ROOT, "test", "contract", "fixtures")
ns_env <- new.env(parent = emptyenv())

for (csv_file in list.files(FIXTURES_DIR, pattern = "\\.csv$", full.names = TRUE)) {
  var_name <- paste0("fx_", sub("\\.csv$", "", basename(csv_file)))
  tryCatch({
    df <- read.csv(csv_file, stringsAsFactors = FALSE)
    if ("dt" %in% names(df)) {
      df$dt <- as.POSIXct(df$dt, tz = "UTC")
    }
    assign(var_name, df, envir = ns_env)
  }, error = function(e) {
    message("Warning: could not load fixture ", csv_file, ": ", conditionMessage(e))
  })
}

# Point the kernel at the fixture namespace (R kernel uses get() / globalenv()).
# The R helper is expected to call .atlas_ns() or accept an env argument.
# If it uses globalenv(), copy fixtures there.
for (vname in ls(ns_env)) {
  assign(vname, get(vname, envir = ns_env), envir = globalenv())
}

# --- job directory management ------------------------------------------------
session_tmpdir <- tempfile("atlas_contract_")
dir.create(session_tmpdir, recursive = TRUE, showWarnings = FALSE)
job_dirs <- list()

# --- request dispatch --------------------------------------------------------
dispatch <- function(fn, args) {
  if (fn == "capabilities") {
    fns <- sort(ls(kern_env))
    result <- list(
      ok = TRUE,
      language = "r",
      version = if (exists("VERSION", envir = kern_env)) get("VERSION", envir = kern_env) else "unknown",
      functions = fns
    )
    return(toJSON(result, auto_unbox = TRUE))
  }

  if (fn == "create_job") {
    name      <- if (length(args) >= 1) as.character(args[[1]]) else "unnamed"
    opts_json <- if (length(args) >= 2) as.character(args[[2]]) else "{}"
    job_dir   <- tempfile("job_", tmpdir = session_tmpdir)
    dir.create(job_dir, recursive = TRUE, showWarnings = FALSE)
    result_str <- tryCatch(
      kern_env$create_job(name, job_dir, opts_json),
      error = function(e) toJSON(list(ok = FALSE, error = conditionMessage(e)), auto_unbox = TRUE)
    )
    result <- fromJSON(result_str, simplifyVector = FALSE)
    if (isTRUE(result$ok)) {
      job_dirs[[result$jobId]] <<- job_dir
      result[["_job_dir"]] <- job_dir
    }
    return(toJSON(result, auto_unbox = TRUE))
  }

  if (fn == "status" && length(args) >= 1) {
    job_id <- as.character(args[[1]])
    result_str <- tryCatch(
      kern_env$status(job_id),
      error = function(e) toJSON(list(ok = FALSE, error = conditionMessage(e)), auto_unbox = TRUE)
    )
    result <- fromJSON(result_str, simplifyVector = FALSE)
    if (!is.null(job_dirs[[job_id]])) {
      result[["_job_dir"]] <- job_dirs[[job_id]]
    }
    return(toJSON(result, auto_unbox = TRUE))
  }

  if (!exists(fn, envir = kern_env, inherits = FALSE)) {
    return(toJSON(list(ok = FALSE, error = paste("Function not found:", fn), unsupported = TRUE),
                  auto_unbox = TRUE))
  }

  tryCatch(
    do.call(get(fn, envir = kern_env), args),
    error = function(e) toJSON(list(ok = FALSE, error = conditionMessage(e)), auto_unbox = TRUE)
  )
}

# --- main JSON-lines loop ----------------------------------------------------
con <- file("stdin", open = "r")
while (TRUE) {
  line <- tryCatch(readLines(con, n = 1, warn = FALSE), error = function(e) NULL)
  if (is.null(line) || length(line) == 0) break
  line <- trimws(line)
  if (nchar(line) == 0) next

  tryCatch({
    req  <- fromJSON(line, simplifyVector = FALSE)
    fn   <- req$fn
    args <- if (is.null(req$args)) list() else req$args
    response <- dispatch(fn, args)
    cat(response, "\n", sep = "")
    flush(stdout())
  }, error = function(e) {
    cat(toJSON(list(ok = FALSE, error = paste("Driver error:", conditionMessage(e))),
               auto_unbox = TRUE), "\n", sep = "")
    flush(stdout())
  })
}
close(con)
