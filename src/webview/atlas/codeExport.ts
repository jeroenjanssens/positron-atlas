/**
 * Code generation for Export → Code.
 *
 * Python snippets (umap-learn, polars-umap, DataMapPlot) live in
 * src/webview/logic.ts; this module adds:
 *
 * - `ggumapSnippet()` — R code using ggplot2 + ggumap for the current map.
 * - `numpyPythonSnippet()` — Python code (umap-learn) for a NumPy array input.
 * - Helper `isRFrame()` / `isPythonFrame()` — classify frame kind for UI.
 */

import type { ColumnInfo, PrepareOptions, UmapParams } from '../../shared/protocol';

/** Frame kinds that belong to R sessions. */
export function isRFrame(frameKind: string): boolean {
  return ['r.data.frame', 'r.tibble', 'r.data.table', 'r.matrix'].includes(frameKind);
}

/** Frame kinds that belong to Python sessions. */
export function isPythonFrame(frameKind: string): boolean {
  return ['pandas', 'polars', 'numpy'].includes(frameKind);
}

// ---------------------------------------------------------------------------
// R feature-selector helper
// ---------------------------------------------------------------------------

/**
 * Build the `features = …` argument for geom_umap / stat_umap.
 *
 * Rules:
 * - No columns: `where(is.numeric)`
 * - Single column: `col_name`
 * - Contiguous range (feature indices are consecutive within the full columns list): `first:last`
 * - Otherwise: `c(col1, col2, …)`
 *
 * Pass `allColumns` and `featureIndices` for the contiguous-range check; without
 * them the function falls back to the old numeric-suffix heuristic.
 */
export function rFeaturesExpr(featureNames: string[], allColumns?: ColumnInfo[], featureIndices?: number[]): string {
  if (featureNames.length === 0) return 'where(is.numeric)';
  if (featureNames.length === 1) return featureNames[0];

  // Check if all names look safe as bare R identifiers.
  const safe = (n: string) => /^[A-Za-z.][A-Za-z0-9._]*$/.test(n);

  // Primary check: are the selected feature indices a contiguous run within
  // the full column list? This makes `bill_length_mm:body_mass_g` work.
  if (allColumns && featureIndices && featureIndices.length >= 2) {
    const sorted = [...featureIndices].sort((a, b) => a - b);
    let contiguous = true;
    for (let i = 1; i < sorted.length; i++) {
      if (sorted[i] !== sorted[i - 1] + 1) {
        contiguous = false;
        break;
      }
    }
    if (contiguous) {
      const first = allColumns[sorted[0]]?.name ?? featureNames[0];
      const last = allColumns[sorted[sorted.length - 1]]?.name ?? featureNames[featureNames.length - 1];
      if (safe(first) && safe(last)) {
        return `${first}:${last}`;
      }
    }
  }

  // Fallback: numeric-suffix range heuristic (x0:x9, px0:px9, …).
  const rangeMatch = (a: string, b: string): boolean => {
    const ma = /^(.*?)(\d+)$/.exec(a);
    const mb = /^(.*?)(\d+)$/.exec(b);
    if (!ma || !mb) return false;
    return ma[1] === mb[1] && parseInt(mb[2], 10) === parseInt(ma[2], 10) + 1;
  };

  let isContiguous = true;
  for (let i = 0; i < featureNames.length - 1; i++) {
    if (!rangeMatch(featureNames[i], featureNames[i + 1])) {
      isContiguous = false;
      break;
    }
  }

  if (isContiguous && safe(featureNames[0]) && safe(featureNames[featureNames.length - 1])) {
    return `${featureNames[0]}:${featureNames[featureNames.length - 1]}`;
  }

  // Fall back to c(...).
  const items = featureNames.map((n) => (safe(n) ? n : JSON.stringify(n)));
  return `c(${items.join(', ')})`;
}

// ---------------------------------------------------------------------------
// R ggumap snippet
// ---------------------------------------------------------------------------

export interface GgumapOptions {
  /** Data variable name in the R session. */
  variable: string;
  /** frameKind of the data (r.data.frame | r.tibble | r.data.table | r.matrix). */
  frameKind: string;
  /** Column infos from describe (to look up feature / color / label names). */
  columns: ColumnInfo[];
  /** Feature column indices selected in the Atlas map. */
  featureIndices: number[];
  /** Column index used for coloring (-1 = none). */
  colorColumn: number | null;
  /** Column index used for labels (-1 = none). */
  labelColumn: number | null;
  /** Current UMAP parameters. */
  umap: UmapParams;
  /** Current prepare options. */
  prepare: PrepareOptions;
}

/**
 * Generate ggplot2 + ggumap code for the current map.
 *
 * Returns a runnable R snippet as a string.
 */
export function ggumapSnippet(opts: GgumapOptions): string {
  const { variable, frameKind, columns, featureIndices, colorColumn, labelColumn, umap, prepare } = opts;

  const lines: string[] = [];

  lines.push('library(ggplot2)');
  lines.push('library(ggumap)');
  lines.push('');

  const featureNames = featureIndices.map((i) => columns[i]?.name ?? `x${i}`);
  const featuresExpr = rFeaturesExpr(featureNames, columns, featureIndices);

  const colorName = colorColumn !== null && colorColumn >= 0 ? (columns[colorColumn]?.name ?? null) : null;
  const labelName = labelColumn !== null && labelColumn >= 0 ? (columns[labelColumn]?.name ?? null) : null;

  // --- sampling pre-step ---
  let dataVar = variable;
  if (prepare.samplePct < 100) {
    const n = `round(nrow(${variable}) * ${(prepare.samplePct / 100).toFixed(4)})`;
    lines.push(`# Sample ${prepare.samplePct}% of rows`);
    lines.push(`data <- dplyr::slice_sample(${variable}, n = ${n})`);
    dataVar = 'data';
    lines.push('');
  }

  // --- matrix conversion pre-step ---
  if (frameKind === 'r.matrix') {
    if (dataVar === variable) {
      lines.push(`# Convert matrix to data.frame`);
      lines.push(`data <- as.data.frame(${variable})`);
      dataVar = 'data';
      lines.push('');
    } else {
      lines.push(`${dataVar} <- as.data.frame(${dataVar})`);
      lines.push('');
    }
  }

  // --- PCA pre-step ---
  if (prepare.pca) {
    lines.push('# PCA pre-step (Atlas used PCA before UMAP)');
    lines.push(
      `pca_result <- prcomp(as.data.frame(${dataVar})[, ${_rColSelector(featureNames)}], center = TRUE, scale. = ${prepare.standardize ? 'TRUE' : 'FALSE'})`,
    );
    lines.push(`k <- min(${prepare.pcaDims}, ncol(pca_result$x))`);
    lines.push(`${dataVar} <- cbind(${dataVar}, as.data.frame(pca_result$x[, 1:k]))`);
    lines.push(`# Then use the PC columns as features in geom_umap:`);
    lines.push(`# features = any_of(paste0("PC", 1:k))`);
    lines.push('');
  }

  // --- geom_umap parameters ---
  const umapParams: string[] = [];
  umapParams.push(`    features = ${featuresExpr}`);
  umapParams.push(`    n_neighbors = ${umap.nNeighbors}`);
  umapParams.push(`    min_dist = ${umap.minDist}`);
  if (umap.spread !== 1) {
    umapParams.push(`    spread = ${umap.spread}`);
  }
  if (umap.metric !== 'euclidean') {
    umapParams.push(`    metric = ${JSON.stringify(umap.metric)}`);
  }
  umapParams.push(`    n_epochs = ${umap.nEpochs}`);
  umapParams.push(`    scale = ${prepare.standardize ? 'TRUE' : 'FALSE'}`);
  umapParams.push(`    seed = ${umap.seed}`);

  // Unsupported settings → comments
  const unsupportedComments: string[] = [];
  if (prepare.nanPolicy === 'impute') {
    unsupportedComments.push(
      '# Note: Atlas used NaN imputation; ggumap drops rows with missing values (na.rm = TRUE).',
    );
  }
  if (unsupportedComments.length > 0) {
    lines.push(...unsupportedComments);
    lines.push('');
  }

  // --- ggplot call ---
  const aesArgs = colorName ? `colour = ${_rName(colorName)}` : '';
  const aesExpr = aesArgs ? `aes(${aesArgs})` : 'aes()';

  lines.push(`ggplot(${dataVar}, ${aesExpr}) +`);
  lines.push(`  geom_umap(`);
  lines.push(umapParams.join(',\n') + ',');
  lines.push(`    na.rm = TRUE`);
  lines.push(`  ) +`);

  // --- label layer ---
  if (labelName) {
    lines.push(`  stat_umap(`);
    lines.push(`    geom = "text",`);
    lines.push(`    aes(label = ${_rName(labelName)}),`);
    // Repeat all UMAP params so both layers share one embedding.
    for (const p of umapParams) {
      lines.push(`    ${p.trimStart()},`);
    }
    lines.push(`    na.rm = TRUE,`);
    lines.push(`    size = 3, check_overlap = TRUE, show.legend = FALSE`);
    lines.push(`  ) +`);
  }

  lines.push(`  theme_umap()`);

  return lines.join('\n') + '\n';
}

/** Format an R bare identifier or backtick-quoted name. */
function _rName(name: string): string {
  if (/^[A-Za-z.][A-Za-z0-9._]*$/.test(name)) return name;
  return '`' + name.replace(/`/g, '\\`') + '`';
}

/** R column selector for use in `df[, ...]` from an array of column names. */
function _rColSelector(names: string[]): string {
  if (names.length === 0) return 'NULL';
  const items = names.map((n) => JSON.stringify(n));
  return `c(${items.join(', ')})`;
}

// ---------------------------------------------------------------------------
// Python NumPy snippet  (umap-learn, arrays as input)
// ---------------------------------------------------------------------------

/**
 * Python code (umap-learn) for a NumPy array input.
 * Columns are `x0 … x{d-1}`.
 */
export function numpyPythonSnippet(
  variable: string,
  featureIndices: number[],
  prepare: PrepareOptions,
  p: UmapParams,
  dims: 2 | 3 = 2,
): string {
  const lines: string[] = [];
  lines.push('import numpy as np');
  lines.push('import umap');
  lines.push('');

  const nCols = featureIndices.length;
  if (nCols > 0) {
    lines.push(`# Select feature columns (indices): ${featureIndices.join(', ')}`);
    lines.push(`X = ${variable}[:, [${featureIndices.join(', ')}]].astype("float32")`);
  } else {
    lines.push(`X = ${variable}.astype("float32")`);
  }

  if (prepare.samplePct < 100) {
    lines.push('');
    lines.push(`# Sample ${prepare.samplePct}% of rows`);
    lines.push(`rng = np.random.default_rng(${prepare.seed})`);
    lines.push(`idx = np.sort(rng.choice(len(X), size=int(len(X) * ${prepare.samplePct / 100}), replace=False))`);
    lines.push(`X = X[idx]`);
  }

  lines.push('');
  lines.push('# Drop rows with NaN');
  lines.push('X = X[~np.isnan(X).any(axis=1)]');

  if (prepare.standardize) {
    lines.push('');
    lines.push('# Standardize');
    lines.push('X = (X - X.mean(axis=0)) / np.where(X.std(axis=0) > 0, X.std(axis=0), 1)');
  }

  if (prepare.pca) {
    lines.push('');
    lines.push('from sklearn.decomposition import PCA');
    lines.push(`X = PCA(n_components=${prepare.pcaDims}, random_state=${prepare.seed}).fit_transform(X)`);
  }

  lines.push('');
  lines.push('reducer = umap.UMAP(');
  if (dims === 3) lines.push('    n_components=3,');
  lines.push(`    n_neighbors=${p.nNeighbors},`);
  lines.push(`    min_dist=${p.minDist},`);
  lines.push(`    spread=${p.spread},`);
  lines.push(`    metric=${JSON.stringify(p.metric)},`);
  lines.push(`    n_epochs=${p.nEpochs},`);
  lines.push(`    random_state=${p.seed},`);
  lines.push(')');
  lines.push('embedding = reducer.fit_transform(X)');

  return lines.join('\n') + '\n';
}
