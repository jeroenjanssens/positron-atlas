#!/usr/bin/env Rscript
# probe-06-deps.R
# Tests dependency availability and fallback options.
# Question 9.

cat("=== probe-06-deps.R ===\n\n")

packages <- c("jsonlite", "uwot", "mirai", "callr", "data.table", "tibble",
              "dplyr", "arrow", "nanoparquet", "bit64")

cat("--- Package availability ---\n")
for (pkg in packages) {
  avail <- requireNamespace(pkg, quietly=TRUE)
  if (avail) {
    ver <- tryCatch(as.character(packageVersion(pkg)), error=function(e) "?")
    cat(sprintf("  %-15s AVAILABLE  version=%s\n", pkg, ver))
  } else {
    cat(sprintf("  %-15s MISSING\n", pkg))
  }
}

cat("\n--- R base capabilities (always available) ---\n")
# These don't need extra packages:
cat("  jsonlite for JSON: required\n")
cat("  base R matrix ops: available\n")
cat("  base R writeBin (little-endian): ")
# Test writeBin little-endian
tmpf <- tempfile()
x <- as.double(c(1.5, 2.5, 3.5))
writeBin(x, tmpf, endian="little")
read_back <- readBin(tmpf, "double", n=3, endian="little")
cat("ok, round-trip:", all(x == read_back), "\n")
unlink(tmpf)

cat("  base R serialization fallback for PCA: prcomp available\n")
set.seed(1)
m <- matrix(rnorm(100*10), 100, 10)
pc <- prcomp(m, rank=2)
cat("  prcomp result dim:", dim(pc$x), "\n")

cat("\n--- uwot for UMAP ---\n")
if (requireNamespace("uwot", quietly=TRUE)) {
  library(uwot)
  cat("  uwot version:", as.character(packageVersion("uwot")), "\n")
  set.seed(42)
  m <- matrix(rnorm(500*20), 500, 20)
  t0 <- proc.time()["elapsed"]
  emb <- uwot::umap(m, n_components=2, verbose=FALSE)
  t_umap <- proc.time()["elapsed"] - t0
  cat(sprintf("  uwot::umap(500x20) -> %dx%d in %.2f s\n", nrow(emb), ncol(emb), t_umap))
} else {
  cat("  uwot not available - exact UMAP unsupported\n")
}

cat("\n--- mirai availability for async ---\n")
if (requireNamespace("mirai", quietly=TRUE)) {
  library(mirai)
  cat("  mirai version:", as.character(packageVersion("mirai")), "\n")
  daemons(1)
  m <- mirai(1+1)
  while (unresolved(m)) Sys.sleep(0.01)
  cat("  mirai works:", m[] == 2, "\n")
  daemons(0)
} else {
  cat("  mirai not available - blocking fallback needed\n")
}

cat("\n--- Minimum required set ---\n")
cat("  REQUIRED: jsonlite (JSON encode/decode)\n")
cat("  RECOMMENDED: uwot (exact UMAP), mirai (async background work)\n")
cat("  OPTIONAL: data.table, tibble (for input data types)\n")
cat("  FALLBACK: without mirai -> blocking compute with status updates\n")
cat("  FALLBACK: without uwot -> approximate PCA-based layout only\n")

cat("\nDONE\n")
