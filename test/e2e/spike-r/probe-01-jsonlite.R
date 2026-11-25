#!/usr/bin/env Rscript
# probe-01-jsonlite.R
# Tests JSON encoding/decoding for the host<->helper call convention.
# Question 1 partial (JSON safety), Question 3 (expression resolution).

library(jsonlite)

cat("=== probe-01-jsonlite.R ===\n\n")

# --- Scalar encoding ---
cat("--- Scalar encoding ---\n")
x <- "hello world"
cat("toJSON character scalar:", toJSON(x, auto_unbox=TRUE), "\n")
cat("toJSON number:", toJSON(42L, auto_unbox=TRUE), "\n")
cat("toJSON logical:", toJSON(TRUE, auto_unbox=TRUE), "\n")
cat("toJSON NULL:", toJSON(NULL), "\n")
cat("toJSON NA:", toJSON(NA_character_, auto_unbox=TRUE), "\n")

# --- JSON safety: unicode, quotes, newlines ---
cat("\n--- JSON safety ---\n")
tricky <- c(
  "hello\nworld",
  "tab\there",
  "quote\"here",
  "backslash\\here",
  "éàα中文",
  paste(rep("x", 1000), collapse="")
)
for (s in tricky) {
  enc <- toJSON(s, auto_unbox=TRUE)
  dec <- fromJSON(enc)
  ok <- identical(s, dec)
  cat(sprintf("  round-trip ok=%s  enc=%s\n", ok, substr(enc, 1, 60)))
}

# --- Large string (~10 MB) ---
cat("\n--- Large string (~10 MB) ---\n")
big <- paste(rep("abcdefghij", 1e6), collapse="")  # 10 MB
cat(sprintf("  string length: %d bytes\n", nchar(big, type="bytes")))
t0 <- proc.time()["elapsed"]
enc <- toJSON(big, auto_unbox=TRUE)
t1 <- proc.time()["elapsed"]
cat(sprintf("  toJSON time: %.3f s, encoded length: %d\n", t1-t0, nchar(enc)))
dec <- fromJSON(enc)
cat(sprintf("  round-trip ok: %s\n", identical(big, dec)))

# --- Argument encoding for the call convention ---
cat("\n--- Call convention: one JSON args array ---\n")
args_list <- list("job_123", list(n_rows=1000L, metric="euclidean"), TRUE)
payload <- toJSON(args_list, auto_unbox=TRUE)
cat("  payload:", payload, "\n")
recovered <- fromJSON(payload, simplifyVector=FALSE)
cat("  recovered[[1]]:", recovered[[1]], "\n")
cat("  recovered[[2]]$metric:", recovered[[2]]$metric, "\n")

# --- fromJSON with named and unnamed lists ---
cat("\n--- Named vs unnamed list from JSON ---\n")
named_json <- '{"ok":true,"result":42,"error":null}'
r <- fromJSON(named_json)
cat("  ok:", r$ok, " result:", r$result, " error:", is.null(r$error), "\n")

cat("\nDONE\n")
