#!/usr/bin/env Rscript
# probe-04-background.R
# Tests background work: mirai daemons, callr::r_bg, transfer cost.
# Question 5. Uses mirai v2.x API (unresolved() not is_mirai_resolved()).

library(mirai)
library(callr)

cat("=== probe-04-background.R ===\n\n")

# --- mirai basic: does it work without blocking? ---
cat("--- mirai basic ---\n")
daemons(2)  # start 2 background daemons
cat("  daemons started: 2\n")

m <- mirai({
  Sys.sleep(0.1)
  list(ok=TRUE, pid=Sys.getpid(), result=1+1)
})
cat("  mirai created, unresolved:", unresolved(m), "\n")
# Poll (don't block)
t0 <- proc.time()["elapsed"]
while (unresolved(m)) Sys.sleep(0.05)
elapsed <- proc.time()["elapsed"] - t0
cat(sprintf("  resolved after %.3f s\n", elapsed))
cat("  result:", m[][["result"]], " pid:", m[][["pid"]], "\n")

# --- Console stays usable: mirai does not block ---
cat("\n--- Non-blocking check ---\n")
m2 <- mirai({ Sys.sleep(2); 42 })
cat("  while daemon works, main can compute: 2+2 =", 2+2, "\n")
cat("  m2 unresolved:", unresolved(m2), "\n")
t0 <- proc.time()["elapsed"]
while (unresolved(m2)) Sys.sleep(0.1)
cat(sprintf("  m2 resolved after %.1f s (expected ~2 s)\n", proc.time()["elapsed"] - t0))
cat("  m2 result:", m2[], "\n")

# --- Error propagation ---
cat("\n--- Error in mirai ---\n")
merr <- mirai({ stop("test error from daemon") })
while (unresolved(merr)) Sys.sleep(0.05)
cat("  error class:", class(merr[]), "\n")
cat("  is mirai_error:", is_mirai_error(merr[]), "\n")
if (is_mirai_error(merr[])) {
  cat("  error message:", conditionMessage(merr[]), "\n")
}

# --- Transfer cost: 1M x 50 double matrix ---
cat("\n--- Transfer cost: 1M x 50 matrix ---\n")
mat <- matrix(rnorm(1e6 * 50), nrow=1e6)
cat(sprintf("  matrix size: %.1f MB\n", object.size(mat) / 1e6))

# Option A: serialize via mirai (in-memory passthrough)
t0 <- proc.time()["elapsed"]
m_ser <- mirai({ nrow(.mat) }, .mat = mat)
while (unresolved(m_ser)) Sys.sleep(0.01)
t_ser <- proc.time()["elapsed"] - t0
cat(sprintf("  mirai serialization: %.3f s, nrow=%d\n", t_ser, m_ser[]))

# Option B: write to temp file and read in daemon
tmpmat <- tempfile(fileext=".bin")
t0 <- proc.time()["elapsed"]
writeBin(as.vector(mat), tmpmat, endian="little")
t_write <- proc.time()["elapsed"] - t0
cat(sprintf("  writeBin to file: %.3f s, size=%.1f MB\n", t_write, file.size(tmpmat)/1e6))

t0 <- proc.time()["elapsed"]
m_file <- mirai({
  v <- readBin(.path, "double", n=1e6*50, endian="little")
  m <- matrix(v, nrow=1e6)
  nrow(m)
}, .path = tmpmat)
while (unresolved(m_file)) Sys.sleep(0.01)
t_file <- proc.time()["elapsed"] - t0
cat(sprintf("  file read in daemon: %.3f s, nrow=%d\n", t_file, m_file[]))
unlink(tmpmat)

# --- Cancellation via stop_mirai() ---
cat("\n--- Cancellation ---\n")
m_long <- mirai({ Sys.sleep(10); 99 })
cat("  unresolved before cancel:", unresolved(m_long), "\n")
Sys.sleep(0.1)
stop_mirai(m_long)
Sys.sleep(0.3)
cat("  unresolved after stop_mirai:", unresolved(m_long), "\n")
cat("  error class after cancel:", class(m_long[]), "\n")
cat("  is_mirai_interrupt:", is_mirai_interrupt(m_long[]), "\n")

# --- Cancellation via flag file ---
cat("\n--- Flag-based cancellation ---\n")
flag <- tempfile()
m_flag <- mirai({
  for (i in 1:100) {
    if (file.exists(.flag)) break
    Sys.sleep(0.05)
  }
  list(cancelled = file.exists(.flag), iterations = i)
}, .flag = flag)
Sys.sleep(0.2)
file.create(flag)
while (unresolved(m_flag)) Sys.sleep(0.05)
r <- m_flag[]
cat("  cancelled via flag:", r$cancelled, " at iteration:", r$iterations, "\n")
unlink(flag)

# --- callr::r_bg comparison ---
cat("\n--- callr::r_bg ---\n")
t0 <- proc.time()["elapsed"]
bg <- callr::r_bg(function() { Sys.sleep(0.5); 42 })
cat("  r_bg started, alive:", bg$is_alive(), "\n")
cat("  main can compute: 1+1 =", 1+1, "\n")
bg$wait(timeout=5000)
t_bg <- proc.time()["elapsed"] - t0
cat(sprintf("  r_bg finished after %.3f s, result: %d\n", t_bg, bg$get_result()))

# --- Behavior on R session restart: daemons are killed ---
cat("\n--- Daemon cleanup info ---\n")
cat("  daemons() status:\n")
info <- status()
print(info)
daemons(0)  # clean up
cat("  daemons shut down\n")

cat("\nDONE\n")
