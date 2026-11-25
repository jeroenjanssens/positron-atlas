#!/usr/bin/env Rscript
# probe-03-columns.R
# Tests column kinds, NA representation, rownames for data.frame/tibble/data.table.
# Question 6.

library(tibble)
library(data.table)

cat("=== probe-03-columns.R ===\n\n")

# --- Build a comprehensive data.frame ---
set.seed(42)
n <- 10

df <- data.frame(
  num_col     = c(1.5, 2.3, NA, 4.1, 5.0, 6.2, 7.8, 8.4, 9.9, 10.0),
  int_col     = c(1L, 2L, NA_integer_, 4L, 5L, 6L, 7L, 8L, 9L, 10L),
  chr_col     = c("a", "b", NA_character_, "d", "e", "f", "g", "h", "i", "j"),
  lgl_col     = c(TRUE, FALSE, NA, TRUE, FALSE, TRUE, FALSE, TRUE, FALSE, TRUE),
  fct_col     = factor(c("cat", "dog", NA, "cat", "bird", "dog", "cat", NA, "bird", "cat")),
  date_col    = as.Date(c("2024-01-01", "2024-01-02", NA, "2024-01-04", "2024-01-05",
                           "2024-01-06", "2024-01-07", "2024-01-08", "2024-01-09", "2024-01-10")),
  posixct_col = as.POSIXct(c("2024-01-01 12:00:00", "2024-01-02 13:00:00", NA,
                               "2024-01-04 14:00:00", "2024-01-05 15:00:00",
                               "2024-01-06 16:00:00", "2024-01-07 17:00:00",
                               "2024-01-08 18:00:00", "2024-01-09 19:00:00",
                               "2024-01-10 20:00:00"), tz="UTC"),
  difftime_col = as.difftime(c(1, 2, NA, 4, 5, 6, 7, 8, 9, 10), units="hours"),
  list_col    = I(list(list(x=1), list(x=2), NULL, list(x=4), list(x=5),
                       list(x=6), list(x=7), list(x=8), list(x=9), list(x=10))),
  stringsAsFactors = FALSE
)

cat("--- data.frame column classes ---\n")
for (cn in names(df)) {
  cls <- class(df[[cn]])
  typ <- typeof(df[[cn]])
  nas <- sum(is.na(df[[cn]]))
  cat(sprintf("  %-16s class=%-20s typeof=%-12s NAs=%d\n", cn, paste(cls,collapse="/"), typ, nas))
}

cat("\n--- NA values by column type ---\n")
cat("  numeric NA: is.na=", is.na(NA_real_), " typeof=", typeof(NA_real_), "\n")
cat("  integer NA: is.na=", is.na(NA_integer_), " typeof=", typeof(NA_integer_), "\n")
cat("  character NA: is.na=", is.na(NA_character_), " typeof=", typeof(NA_character_), "\n")
cat("  logical NA: is.na=", is.na(NA), " typeof=", typeof(NA), "\n")
cat("  factor NA: is.na=", is.na(factor(NA)), "\n")
cat("  Date NA: is.na=", is.na(as.Date(NA)), " underlying value:", as.numeric(as.Date(NA)), "\n")
cat("  POSIXct NA:", is.na(as.POSIXct(NA)), " underlying:", as.numeric(as.POSIXct(NA)), "\n")

cat("\n--- Rownames ---\n")
cat("  default rownames:", paste(rownames(df), collapse=","), "\n")
df_named <- df; rownames(df_named) <- paste0("row", 1:n)
cat("  custom rownames:", paste(rownames(df_named), collapse=","), "\n")
cat("  rownames are numeric chars:", all(!is.na(suppressWarnings(as.integer(rownames(df))))), "\n")

cat("\n--- Factor internals ---\n")
f <- df$fct_col
cat("  levels:", paste(levels(f), collapse=","), "\n")
cat("  as.integer:", paste(as.integer(f), collapse=","), "\n")
cat("  nlevels:", nlevels(f), "\n")

cat("\n--- Date/POSIXct numeric representations ---\n")
cat("  Date epoch:", as.numeric(as.Date("1970-01-01")), "\n")
cat("  Date 2024-01-01:", as.numeric(as.Date("2024-01-01")), "\n")
cat("  POSIXct epoch:", as.numeric(as.POSIXct("1970-01-01 00:00:00", tz="UTC")), "\n")
cat("  POSIXct tz attribute:", attr(df$posixct_col, "tzone"), "\n")
local_tz_dt <- as.POSIXct("2024-01-01 12:00:00")  # local tz
cat("  POSIXct local tz:", attr(local_tz_dt, "tzone"), "\n")
cat("  POSIXct local numeric:", as.numeric(local_tz_dt), "\n")
cat("  POSIXct UTC numeric:", as.numeric(as.POSIXct("2024-01-01 12:00:00", tz="UTC")), "\n")

cat("\n--- tibble differences ---\n")
tb <- as_tibble(df)
cat("  tibble class:", paste(class(tb), collapse="/"), "\n")
cat("  tibble inherits data.frame:", inherits(tb, "data.frame"), "\n")
cat("  column classes same as df:", all(sapply(names(tb), function(cn) {
  identical(class(tb[[cn]]), class(df[[cn]]))
})), "\n")

cat("\n--- data.table differences ---\n")
dt <- as.data.table(df[, !names(df) %in% "list_col"])  # data.table doesn't like AsIs
cat("  data.table class:", paste(class(dt), collapse="/"), "\n")
cat("  inherits data.frame:", inherits(dt, "data.frame"), "\n")
cat("  .SD access works:", is.data.frame(dt[, .SD, .SDcols=c("num_col","int_col")]), "\n")
cat("  key:", paste(key(dt), collapse=","), "\n")

cat("\n--- integer64 (bit64) availability ---\n")
has_bit64 <- requireNamespace("bit64", quietly=TRUE)
cat("  bit64 installed:", has_bit64, "\n")
if (has_bit64) {
  library(bit64)
  i64 <- as.integer64(c(1L, .Machine$integer.max, NA_integer64_))
  cat("  integer64 class:", class(i64), "\n")
  cat("  as.double:", as.double(i64), "\n")
  cat("  is.na:", is.na(i64), "\n")
}

cat("\nDONE\n")
