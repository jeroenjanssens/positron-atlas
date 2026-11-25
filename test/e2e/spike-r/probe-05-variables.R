#!/usr/bin/env Rscript
# probe-05-variables.R
# Tests variable resolution from globalenv and expression safety.
# Question 3.

library(tibble)
library(data.table)

cat("=== probe-05-variables.R ===\n\n")

# Simulate globalenv
df <- data.frame(x=1:5, y=c(1.1,2.2,3.3,4.4,5.5))
tb <- tibble(a=1:3, b=c("x","y","z"))
dt <- data.table(m=1:4, n=c(10,20,30,40))

cat("--- Variable resolution from globalenv ---\n")

# Simple name lookup
resolve <- function(expr_str, envir=globalenv()) {
  tryCatch(
    eval(parse(text=expr_str), envir=envir),
    error = function(e) list(error=conditionMessage(e))
  )
}

r1 <- resolve("df")
cat("  df: class=", class(r1), " nrow=", nrow(r1), "\n")

r2 <- resolve("df$x")
cat("  df$x:", r2, "\n")

r3 <- resolve('df[["y"]]')
cat('  df[["y"]]:', r3, "\n")

r4 <- resolve("tb")
cat("  tb: class=", paste(class(r4), collapse="/"), "\n")

r5 <- resolve("dt")
cat("  dt: class=", paste(class(r5), collapse="/"), "\n")

# pkg::obj expression
r6 <- resolve("base::pi")
cat("  base::pi:", r6, "\n")

# Error cases
r7 <- resolve("nonexistent_var")
cat("  nonexistent_var error:", r7$error, "\n")

r8 <- resolve("system('ls')")
cat("  system() result type:", class(r8), "\n")

cat("\n--- Safe expression grammar proposal ---\n")
# Allowed patterns:
# 1. Plain name: [A-Za-z.][A-Za-z0-9._]*
# 2. Dollar access: <name>$<name>
# 3. Double-bracket: <name>[["<string>"]] or <name>[[<int>]]
# 4. Package access: <pkg>::<name>
# 5. Combinations: df$col, pkg::df$col, df[["col"]]

# Check these against the grammar
safe_patterns <- list(
  "df",
  "my.df",
  ".hidden_var",
  "df$x",
  "tb$a",
  'df[["y"]]',
  "base::pi",
  "pkg::obj",
  "df$col$nested"  # allowed for nested list columns
)

unsafe_patterns <- list(
  "system('ls')",
  "1 + 1",
  "rm(df)",
  "df; system('ls')",
  "get('df')",
  "(function() 42)()",
  "df[1,]",           # row indexing — not needed in our grammar
  "df[df$x > 2, ]"   # logical indexing
)

is_safe_expr <- function(expr) {
  # Simple recursive grammar:
  # expr    := name | expr "$" name | expr "[[" string_or_int "]]" | name "::" name
  # name    := [A-Za-z.][A-Za-z0-9._]*
  # We use a regex to check the whole expression.
  name_re <- "[A-Za-z.][A-Za-z0-9._]*"
  safe_re <- paste0(
    "^",
    name_re, "(::", name_re, ")?",           # base::pi or just name
    "(",
      "\\$", name_re,                          # $col
      "|",
      '\\[\\["[A-Za-z0-9._]+"\\]\\]',         # [["col"]]
      "|",
      "\\[\\[[0-9]+\\]\\]",                    # [[1]]
    ")*",
    "$"
  )
  grepl(safe_re, trimws(expr))
}

cat("  Safe expressions:\n")
for (p in safe_patterns) {
  cat(sprintf("    %-30s safe=%s\n", p, is_safe_expr(p)))
}
cat("  Unsafe expressions:\n")
for (p in unsafe_patterns) {
  cat(sprintf("    %-30s safe=%s\n", p, is_safe_expr(p)))
}

cat("\n--- Resolving expressions safely ---\n")
safe_resolve <- function(expr_str, envir=globalenv()) {
  if (!is_safe_expr(expr_str)) {
    return(list(error=paste0("Expression not allowed: ", expr_str)))
  }
  tryCatch(
    eval(parse(text=expr_str), envir=envir),
    error = function(e) list(error=conditionMessage(e))
  )
}

for (e in c("df", "df$x", 'df[["y"]]', "base::pi", "system('ls')")) {
  r <- safe_resolve(e)
  if (is.list(r) && !is.null(r$error)) {
    cat(sprintf("  %-20s -> ERROR: %s\n", e, r$error))
  } else {
    cat(sprintf("  %-20s -> %s\n", e, paste(class(r), collapse="/")))
  }
}

cat("\nDONE\n")
