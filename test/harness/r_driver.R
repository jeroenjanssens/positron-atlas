#!/usr/bin/env Rscript
# Browser harness R driver for Positron Atlas.
#
# Usage (from test/harness/server.py --lang r):
#   Rscript test/harness/r_driver.R SCENARIO.json
#
# Reads the scenario JSON, runs the R setup code into globalenv(), sources
# the kernel helper into a private env, then speaks JSON-lines over stdin/stdout.
#
# Protocol (same as test/contract/r_driver.R):
#   Request  (stdin):  {"fn": "<name>", "args": [...]}
#   Response (stdout): <kernel JSON result>
#
# create_job requests get the job_dir injected as the second argument (from server.py).
# status responses also get _job_dir added so the server can serve job files.

args_all <- commandArgs(trailingOnly = FALSE)
script_idx <- which(startsWith(args_all, "--file="))
if (length(script_idx) > 0) {
  SCRIPT_DIR <- dirname(normalizePath(sub("--file=", "", args_all[script_idx])))
} else {
  SCRIPT_DIR <- getwd()
}
ROOT <- normalizePath(file.path(SCRIPT_DIR, "..", ".."), mustWork = FALSE)

# --- command line args (trailingOnly = TRUE) ---
trail <- commandArgs(trailingOnly = TRUE)
if (length(trail) < 1) {
  cat('{"ok":false,"error":"usage: Rscript r_driver.R SCENARIO.json"}\n')
  flush(stdout())
  quit(status = 1)
}

SCENARIO_PATH <- trail[1]

# --- load jsonlite ---
if (!requireNamespace("jsonlite", quietly = TRUE)) {
  cat('{"ok":false,"error":"jsonlite is not installed; run install.packages(\'jsonlite\')"}\n')
  flush(stdout())
  quit(status = 1)
}
library(jsonlite, warn.conflicts = FALSE)

# --- read scenario ---
scenario <- tryCatch(
  fromJSON(readLines(SCENARIO_PATH, warn = FALSE), simplifyVector = FALSE),
  error = function(e) {
    cat(toJSON(list(ok = FALSE, error = paste("Could not read scenario:", conditionMessage(e))),
               auto_unbox = TRUE), "\n", sep = "")
    flush(stdout())
    quit(status = 1)
  }
)

# --- run setup code ---
if (!is.null(scenario$setup) && nchar(scenario$setup) > 0) {
  tryCatch(
    eval(parse(text = scenario$setup), envir = globalenv()),
    error = function(e) {
      cat(toJSON(list(ok = FALSE, error = paste("Setup failed:", conditionMessage(e))),
                 auto_unbox = TRUE), "\n", sep = "")
      flush(stdout())
      quit(status = 1)
    }
  )
}

# --- load kernel ---
KERNEL_PATH <- file.path(ROOT, "r", "positron_atlas_kernel.R")
if (!file.exists(KERNEL_PATH)) {
  cat('{"ok":false,"error":"r/positron_atlas_kernel.R not found"}\n')
  flush(stdout())
  quit(status = 1)
}

kern_env <- new.env(parent = baseenv())
tryCatch(
  source(KERNEL_PATH, local = kern_env),
  error = function(e) {
    cat(toJSON(list(ok = FALSE, error = paste("Kernel load failed:", conditionMessage(e))),
               auto_unbox = TRUE), "\n", sep = "")
    flush(stdout())
    quit(status = 1)
  }
)

# --- job directory management ---
session_tmpdir <- tempfile("atlas_harness_")
dir.create(session_tmpdir, recursive = TRUE, showWarnings = FALSE)
job_dirs <- list()

# --- request dispatch ---
dispatch <- function(fn, args) {
  if (fn == "capabilities") {
    all_names <- ls(envir = kern_env, all.names = FALSE)
    is_ok <- !startsWith(all_names, ".") & !startsWith(all_names, "%") &
      !all_names %in% c("ATLAS_VERSION", "HAS_MIRAI", "HAS_UWOT", "HAS_DT",
                        "HAS_TIBBLE", "HAS_BIT64", "KERNEL_PATH") &
      sapply(all_names, function(nm) is.function(get(nm, envir = kern_env, inherits = FALSE)))
    fns <- sort(all_names[is_ok])
    return(toJSON(list(ok = TRUE, language = "r",
                       version = if (exists("ATLAS_VERSION", envir = kern_env)) kern_env$ATLAS_VERSION else "unknown",
                       functions = I(fns)), auto_unbox = TRUE))
  }

  if (fn == "create_job") {
    # args: [name, job_dir, opts_json] — job_dir injected by server.py
    name      <- if (length(args) >= 1) as.character(args[[1]]) else "unnamed"
    job_dir   <- if (length(args) >= 2) as.character(args[[2]]) else tempfile("job_", tmpdir = session_tmpdir)
    opts_json <- if (length(args) >= 3) as.character(args[[3]]) else "{}"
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
    return(toJSON(result, auto_unbox = TRUE, null = "null"))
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
    return(toJSON(result, auto_unbox = TRUE, null = "null"))
  }

  if (!exists(fn, envir = kern_env, inherits = FALSE) ||
      !is.function(get(fn, envir = kern_env, inherits = FALSE))) {
    return(toJSON(list(ok = FALSE, error = paste("Function not found:", fn), unsupported = TRUE),
                  auto_unbox = TRUE))
  }

  tryCatch(
    do.call(get(fn, envir = kern_env, inherits = FALSE), args),
    error = function(e) toJSON(list(ok = FALSE, error = conditionMessage(e)), auto_unbox = TRUE)
  )
}

# --- signal ready ---
cat('READY\n')
flush(stdout())

# --- main JSON-lines loop ---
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
