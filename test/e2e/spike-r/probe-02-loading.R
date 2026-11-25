#!/usr/bin/env Rscript
# probe-02-loading.R
# Tests the helper loading mechanism: private env, options(), version reload.
# Question 2.

cat("=== probe-02-loading.R ===\n\n")

# --- Create a temp helper file ---
tmpfile <- tempfile(fileext=".R")
writeLines(c(
  "HELPER_VERSION <- '0.1.0'",
  "ping <- function() list(ok=TRUE, pong=TRUE, version=HELPER_VERSION)",
  "get_env <- function() environment()"
), tmpfile)
cat("Helper written to:", tmpfile, "\n\n")

# --- Load into private env using sys.source ---
cat("--- sys.source into private env ---\n")
priv <- new.env(parent=baseenv())
sys.source(tmpfile, envir=priv)
cat("  HELPER_VERSION:", priv$HELPER_VERSION, "\n")
cat("  ping() result:", paste(names(priv$ping()), collapse=","), "\n")
cat("  ls() in priv:", paste(ls(priv), collapse=", "), "\n")
cat("  'HELPER_VERSION' in globalenv:", exists("HELPER_VERSION", envir=globalenv(), inherits=FALSE), "\n")
cat("  'ping' in globalenv:", exists("ping", envir=globalenv(), inherits=FALSE), "\n")

# --- Store the env in options() ---
cat("\n--- Storing env in options() ---\n")
options(.positron_atlas_env = priv)
recovered <- getOption(".positron_atlas_env")
cat("  recovered ping()$ok:", recovered$ping()$ok, "\n")
cat("  options() shows env:", is.environment(getOption(".positron_atlas_env")), "\n")

# --- ls() in globalenv is clean ---
cat("\n--- globalenv is clean ---\n")
cat("  ls(globalenv()):", paste(ls(globalenv()), collapse=", "), "\n")

# --- Version-based reload ---
cat("\n--- Version-based reload ---\n")
# Simulate: if version changed, reload
current_version <- priv$HELPER_VERSION
new_version <- "0.2.0"
should_reload <- is.null(current_version) || current_version != new_version
cat("  should_reload (version change):", should_reload, "\n")
# Write updated helper
writeLines(c(
  "HELPER_VERSION <- '0.2.0'",
  "ping <- function() list(ok=TRUE, pong=TRUE, version=HELPER_VERSION)"
), tmpfile)
if (should_reload) {
  priv2 <- new.env(parent=baseenv())
  sys.source(tmpfile, envir=priv2)
  options(.positron_atlas_env = priv2)
  cat("  after reload version:", getOption(".positron_atlas_env")$HELPER_VERSION, "\n")
}

# --- Alternative: source(local=TRUE) ---
cat("\n--- source(local=TRUE) approach ---\n")
result_env <- local({
  source(tmpfile, local=TRUE)
  environment()
})
cat("  HELPER_VERSION in local env:", result_env$HELPER_VERSION, "\n")
cat("  'HELPER_VERSION' in globalenv:", exists("HELPER_VERSION", envir=globalenv(), inherits=FALSE), "\n")

# --- Hidden env on search path (like .GlobalEnv but hidden) ---
cat("\n--- Hidden env on search path ---\n")
# Attaching an env with a name starting with . hides it from ls() but it's searchable
pkg_env <- new.env(parent=globalenv())
pkg_env$.positron_atlas_priv <- priv
# Note: attach() with a name starting with . is hidden from ls() but NOT from search()
# We use options() as the registry instead (simpler, no search path pollution)
cat("  Using options() as registry is clean and simple.\n")
cat("  search():", paste(search(), collapse=", "), "\n")

cat("\nDONE\n")
unlink(tmpfile)
