# positron_atlas_examples.R — bundled sample data loaders for the "Atlas: Open example" command.
#
# Each loader is called by name via load_example("id") from the extension host.
# All loaders return a data.frame; some require a download.
#
# Available examples:
#   r_synthetic  — 50,000 rows × 20 features, 8 synthetic clusters (pure base R, instant)
#   r_covtype    — Forest Cover Type, 581,012 rows × 10 features (~11 MB download)
#
# Design: each loader is a function stored in this environment.  load_example() dispatches
# to the right loader.  Loaders that download cache their data under ~/.cache/positron-atlas/.

CACHE_DIR <- file.path(path.expand("~"), ".cache", "positron-atlas", "datasets")

# ---------------------------------------------------------------------------
# Catalogue (matches the entries in extension.ts EXAMPLES)
# ---------------------------------------------------------------------------

EXAMPLES <- list(
  r_synthetic = list(
    label       = "Synthetic clusters (R)",
    description = "50,000 rows × 20 features  |  generated from base R",
    rows        = 50000L
  ),
  r_covtype = list(
    label       = "Forest Cover Type (R)",
    description = "581,012 rows × 10 features  |  ~11 MB download",
    rows        = 581012L
  )
)

# ---------------------------------------------------------------------------
# Loaders
# ---------------------------------------------------------------------------

.load_r_synthetic <- function() {
  # 50,000 points drawn from 8 isotropic Gaussian clusters in 20 dimensions.
  # Uses a fixed seed so the result is reproducible; RNG state is restored.
  set.seed(42L)
  on.exit(set.seed(NULL), add = TRUE)

  n_clusters <- 8L
  n_per      <- 6250L   # total = 50,000
  n_dims     <- 20L

  # Cluster centers: spread on a scale of 10
  centers <- matrix(stats::rnorm(n_clusters * n_dims, sd = 10), nrow = n_clusters)

  # Draw points around each center
  mats <- vector("list", n_clusters)
  for (k in seq_len(n_clusters)) {
    noise <- matrix(stats::rnorm(n_per * n_dims, sd = 1), nrow = n_per)
    mats[[k]] <- sweep(noise, 2, centers[k, ], "+")
  }
  mat <- do.call(rbind, mats)
  colnames(mat) <- paste0("x", seq_len(n_dims))

  df <- as.data.frame(mat)
  df$cluster <- rep(paste0("c", seq_len(n_clusters)), each = n_per)
  df$score   <- df$x1 * 1.5 + stats::rnorm(n_per * n_clusters, sd = 0.5)
  df
}

.load_r_covtype <- function() {
  # Forest Cover Type dataset (same source as the Python example).
  # 581,012 rows, 10 continuous features, 1 categorical label.
  # Downloads once to ~/.cache/positron-atlas/datasets/.

  url   <- "https://archive.ics.uci.edu/ml/machine-learning-databases/covtype/covtype.data.gz"
  cache <- file.path(CACHE_DIR, "covtype.data.gz")
  dir.create(CACHE_DIR, recursive = TRUE, showWarnings = FALSE)

  if (!file.exists(cache)) {
    message("Atlas: downloading Forest Cover Type (~11 MB)...")
    utils::download.file(url, destfile = cache, mode = "wb", quiet = FALSE)
  }

  col_names <- c(
    "elevation", "aspect", "slope",
    "horiz_dist_hydro", "vert_dist_hydro", "horiz_dist_road",
    "hillshade_9am", "hillshade_noon", "hillshade_3pm",
    "horiz_dist_fire",
    paste0("wilderness_", 1:4),
    paste0("soil_", 1:40),
    "cover_type"
  )

  con <- gzcon(file(cache, "rb"))
  on.exit(close(con), add = TRUE)
  df  <- utils::read.csv(con, header = FALSE, col.names = col_names)

  # Keep the 10 continuous features + the cover type label.
  continuous <- c(
    "elevation", "aspect", "slope",
    "horiz_dist_hydro", "vert_dist_hydro", "horiz_dist_road",
    "hillshade_9am", "hillshade_noon", "hillshade_3pm",
    "horiz_dist_fire"
  )
  df <- df[, c(continuous, "cover_type"), drop = FALSE]
  df$cover_type <- as.character(df$cover_type)
  df
}

# ---------------------------------------------------------------------------
# Dispatcher
# ---------------------------------------------------------------------------

load_example <- function(id) {
  id <- as.character(id)
  if (is.null(EXAMPLES[[id]])) {
    stop(paste0("Unknown example id: ", id,
                ". Available: ", paste(names(EXAMPLES), collapse = ", ")))
  }
  loader_name <- paste0(".load_", id)
  loader <- get(loader_name, envir = environment(load_example), inherits = FALSE)
  df <- loader()
  if (!is.data.frame(df)) stop("Loader must return a data.frame.")
  df
}
