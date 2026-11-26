import { describe, it, expect } from 'vitest';
import {
  rFeaturesExpr,
  ggumapSnippet,
  numpyPythonSnippet,
  isRFrame,
  isPythonFrame,
} from '../src/webview/atlas/codeExport';
import type { ColumnInfo, PrepareOptions, UmapParams } from '../src/shared/protocol';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function col(index: number, name: string, kind: 'numeric' | 'categorical' = 'numeric'): ColumnInfo {
  return { index, name, dtype: 'float64', kind, null_frac: 0, n_unique_est: 10 };
}

const DEFAULT_UMAP: UmapParams = {
  nNeighbors: 15,
  minDist: 0.1,
  spread: 1,
  metric: 'euclidean',
  nEpochs: 200,
  seed: 42,
  repulsionStrength: 1,
  negativeSampleRate: 5,
  learningRate: 1,
};

const DEFAULT_PREPARE: PrepareOptions = {
  features: [0, 1, 2, 3, 4],
  samplePct: 100,
  standardize: true,
  pca: false,
  pcaDims: 50,
  nanPolicy: 'drop',
  seed: 42,
  maxAnchors: 100000,
  anchorBudget: 10000000,
};

// ---------------------------------------------------------------------------
// isRFrame / isPythonFrame
// ---------------------------------------------------------------------------

describe('isRFrame', () => {
  it('recognizes R frame kinds', () => {
    expect(isRFrame('r.data.frame')).toBe(true);
    expect(isRFrame('r.tibble')).toBe(true);
    expect(isRFrame('r.data.table')).toBe(true);
    expect(isRFrame('r.matrix')).toBe(true);
  });

  it('rejects Python frame kinds', () => {
    expect(isRFrame('pandas')).toBe(false);
    expect(isRFrame('polars')).toBe(false);
    expect(isRFrame('numpy')).toBe(false);
    expect(isRFrame('')).toBe(false);
  });
});

describe('isPythonFrame', () => {
  it('recognizes Python frame kinds', () => {
    expect(isPythonFrame('pandas')).toBe(true);
    expect(isPythonFrame('polars')).toBe(true);
    expect(isPythonFrame('numpy')).toBe(true);
  });

  it('rejects R frame kinds', () => {
    expect(isPythonFrame('r.data.frame')).toBe(false);
    expect(isPythonFrame('r.tibble')).toBe(false);
    expect(isPythonFrame('r.matrix')).toBe(false);
    expect(isPythonFrame('')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// rFeaturesExpr
// ---------------------------------------------------------------------------

describe('rFeaturesExpr', () => {
  it('returns where(is.numeric) for empty list', () => {
    expect(rFeaturesExpr([])).toBe('where(is.numeric)');
  });

  it('returns single name for one column', () => {
    expect(rFeaturesExpr(['bill_length'])).toBe('bill_length');
  });

  it('detects contiguous numeric suffix range', () => {
    expect(rFeaturesExpr(['x0', 'x1', 'x2', 'x3'])).toBe('x0:x3');
  });

  it('detects contiguous px range', () => {
    expect(rFeaturesExpr(['px0', 'px1', 'px2'])).toBe('px0:px2');
  });

  it('falls back to c() for non-contiguous columns without allColumns', () => {
    const expr = rFeaturesExpr(['bill_length', 'body_mass', 'flipper_length']);
    expect(expr).toBe('c(bill_length, body_mass, flipper_length)');
  });

  it('falls back to c() when columns have different prefixes', () => {
    const expr = rFeaturesExpr(['bill_length', 'body_mass0', 'body_mass1']);
    expect(expr).toBe('c(bill_length, body_mass0, body_mass1)');
  });

  it('detects contiguous range by column index (bill_length_mm:body_mass_g)', () => {
    const allCols = [
      col(0, 'bill_length_mm'),
      col(1, 'bill_depth_mm'),
      col(2, 'flipper_length_mm'),
      col(3, 'body_mass_g'),
      col(4, 'species', 'categorical'),
    ];
    // indices 0–3 are contiguous
    const expr = rFeaturesExpr(
      allCols.slice(0, 4).map((c) => c.name),
      allCols,
      [0, 1, 2, 3],
    );
    expect(expr).toBe('bill_length_mm:body_mass_g');
  });

  it('falls back to c() for scattered indices even with allColumns', () => {
    const allCols = [
      col(0, 'bill_length_mm'),
      col(1, 'bill_depth_mm'),
      col(2, 'flipper_length_mm'),
      col(3, 'body_mass_g'),
      col(4, 'year'),
    ];
    // indices 0, 2, 4 are not contiguous
    const expr = rFeaturesExpr([allCols[0].name, allCols[2].name, allCols[4].name], allCols, [0, 2, 4]);
    expect(expr).toBe('c(bill_length_mm, flipper_length_mm, year)');
  });

  it('quotes names that are not safe R identifiers', () => {
    const expr = rFeaturesExpr(['has space', 'normal']);
    expect(expr).toContain('"has space"');
  });
});

// ---------------------------------------------------------------------------
// ggumapSnippet
// ---------------------------------------------------------------------------

describe('ggumapSnippet', () => {
  const cols = [col(0, 'x0'), col(1, 'x1'), col(2, 'x2'), col(3, 'cluster', 'categorical')];

  it('contains library() calls', () => {
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.frame',
      columns: cols,
      featureIndices: [0, 1, 2],
      colorColumn: null,
      labelColumn: null,
      umap: DEFAULT_UMAP,
      prepare: DEFAULT_PREPARE,
    });
    expect(code).toContain('library(ggplot2)');
    expect(code).toContain('library(ggumap)');
  });

  it('uses contiguous range syntax for sequential columns', () => {
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.frame',
      columns: cols,
      featureIndices: [0, 1, 2],
      colorColumn: null,
      labelColumn: null,
      umap: DEFAULT_UMAP,
      prepare: DEFAULT_PREPARE,
    });
    expect(code).toContain('features = x0:x2');
  });

  it('includes color aesthetic when colorColumn is set', () => {
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.frame',
      columns: cols,
      featureIndices: [0, 1, 2],
      colorColumn: 3,
      labelColumn: null,
      umap: DEFAULT_UMAP,
      prepare: DEFAULT_PREPARE,
    });
    expect(code).toContain('colour = cluster');
  });

  it('includes stat_umap text layer when labelColumn is set', () => {
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.frame',
      columns: cols,
      featureIndices: [0, 1, 2],
      colorColumn: null,
      labelColumn: 3,
      umap: DEFAULT_UMAP,
      prepare: DEFAULT_PREPARE,
    });
    expect(code).toContain('stat_umap(');
    expect(code).toContain('geom = "text"');
    expect(code).toContain('label = cluster');
  });

  it('includes dplyr::slice_sample when sampling < 100%', () => {
    const prepare = { ...DEFAULT_PREPARE, samplePct: 50 };
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.frame',
      columns: cols,
      featureIndices: [0, 1, 2],
      colorColumn: null,
      labelColumn: null,
      umap: DEFAULT_UMAP,
      prepare,
    });
    expect(code).toContain('dplyr::slice_sample');
    expect(code).toContain('0.5000');
  });

  it('includes as.data.frame() conversion for r.matrix', () => {
    const code = ggumapSnippet({
      variable: 'mat',
      frameKind: 'r.matrix',
      columns: cols,
      featureIndices: [0, 1, 2],
      colorColumn: null,
      labelColumn: null,
      umap: DEFAULT_UMAP,
      prepare: DEFAULT_PREPARE,
    });
    expect(code).toContain('as.data.frame(mat)');
  });

  it('uses scale=TRUE when standardize is true', () => {
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.frame',
      columns: cols,
      featureIndices: [0, 1, 2],
      colorColumn: null,
      labelColumn: null,
      umap: DEFAULT_UMAP,
      prepare: DEFAULT_PREPARE,
    });
    expect(code).toContain('scale = TRUE');
  });

  it('uses scale=FALSE when standardize is false', () => {
    const prepare = { ...DEFAULT_PREPARE, standardize: false };
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.frame',
      columns: cols,
      featureIndices: [0, 1, 2],
      colorColumn: null,
      labelColumn: null,
      umap: DEFAULT_UMAP,
      prepare,
    });
    expect(code).toContain('scale = FALSE');
  });

  it('includes PCA pre-step when pca=true using cbind (works for data.table)', () => {
    const prepare = { ...DEFAULT_PREPARE, pca: true, pcaDims: 20 };
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.frame',
      columns: cols,
      featureIndices: [0, 1, 2],
      colorColumn: null,
      labelColumn: null,
      umap: DEFAULT_UMAP,
      prepare,
    });
    expect(code).toContain('prcomp(');
    expect(code).toContain('20');
    // Must use cbind, not column assignment (which breaks data.table)
    expect(code).toContain('cbind(');
    expect(code).not.toContain('[, paste0(');
  });

  it('stat_umap args are indented with 4 spaces', () => {
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.frame',
      columns: cols,
      featureIndices: [0, 1, 2],
      colorColumn: null,
      labelColumn: 3,
      umap: DEFAULT_UMAP,
      prepare: DEFAULT_PREPARE,
    });
    // The geom line inside stat_umap must have 4-space indent
    expect(code).toContain('    geom = "text",');
    expect(code).toContain('    features = ');
  });

  it('includes NaN imputation note when nanPolicy=impute', () => {
    const prepare = { ...DEFAULT_PREPARE, nanPolicy: 'impute' as const };
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.frame',
      columns: cols,
      featureIndices: [0, 1, 2],
      colorColumn: null,
      labelColumn: null,
      umap: DEFAULT_UMAP,
      prepare,
    });
    expect(code).toContain('# Note:');
    expect(code).toContain('imputation');
  });

  it('uses metric string when non-euclidean', () => {
    const umap = { ...DEFAULT_UMAP, metric: 'cosine' as const };
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.frame',
      columns: cols,
      featureIndices: [0, 1, 2],
      colorColumn: null,
      labelColumn: null,
      umap,
      prepare: DEFAULT_PREPARE,
    });
    expect(code).toContain('metric = "cosine"');
  });

  it('uses range for contiguous indices (bill_length:flipper)', () => {
    const allCols = [col(0, 'bill_length'), col(1, 'body_mass'), col(2, 'flipper')];
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.frame',
      columns: allCols,
      featureIndices: [0, 1, 2],
      colorColumn: null,
      labelColumn: null,
      umap: DEFAULT_UMAP,
      prepare: DEFAULT_PREPARE,
    });
    expect(code).toContain('features = bill_length:flipper');
  });

  it('uses c() for non-contiguous (scattered) indices', () => {
    const allCols = [
      col(0, 'bill_length'),
      col(1, 'species', 'categorical'),
      col(2, 'body_mass'),
      col(3, 'island', 'categorical'),
      col(4, 'flipper'),
    ];
    // indices 0, 2, 4 are non-contiguous
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.frame',
      columns: allCols,
      featureIndices: [0, 2, 4],
      colorColumn: null,
      labelColumn: null,
      umap: DEFAULT_UMAP,
      prepare: DEFAULT_PREPARE,
    });
    expect(code).toContain('c(bill_length, body_mass, flipper)');
  });
});

// ---------------------------------------------------------------------------
// numpyPythonSnippet
// ---------------------------------------------------------------------------

describe('numpyPythonSnippet', () => {
  it('contains umap import', () => {
    const code = numpyPythonSnippet('arr', [0, 1, 2], DEFAULT_PREPARE, DEFAULT_UMAP);
    expect(code).toContain('import umap');
    expect(code).toContain('import numpy as np');
  });

  it('slices columns by index', () => {
    const code = numpyPythonSnippet('arr', [0, 1, 2], DEFAULT_PREPARE, DEFAULT_UMAP);
    expect(code).toContain('arr[:, [0, 1, 2]]');
  });

  it('uses all columns when featureIndices is empty', () => {
    const code = numpyPythonSnippet('arr', [], DEFAULT_PREPARE, DEFAULT_UMAP);
    expect(code).toContain('arr.astype');
    expect(code).not.toContain('arr[:, [');
  });

  it('includes standardize step when standardize=true', () => {
    const code = numpyPythonSnippet('arr', [0, 1], DEFAULT_PREPARE, DEFAULT_UMAP);
    expect(code).toContain('X.mean(axis=0)');
    expect(code).toContain('X.std(axis=0)');
  });

  it('omits standardize step when standardize=false', () => {
    const prepare = { ...DEFAULT_PREPARE, standardize: false };
    const code = numpyPythonSnippet('arr', [0, 1], prepare, DEFAULT_UMAP);
    expect(code).not.toContain('X.mean(axis=0)');
  });

  it('includes sampling when samplePct < 100', () => {
    const prepare = { ...DEFAULT_PREPARE, samplePct: 25 };
    const code = numpyPythonSnippet('arr', [0, 1], prepare, DEFAULT_UMAP);
    expect(code).toContain('rng.choice');
    expect(code).toContain('0.25');
  });

  it('includes PCA when pca=true', () => {
    const prepare = { ...DEFAULT_PREPARE, pca: true, pcaDims: 10 };
    const code = numpyPythonSnippet('arr', [0, 1], prepare, DEFAULT_UMAP);
    expect(code).toContain('from sklearn.decomposition import PCA');
    expect(code).toContain('n_components=10');
  });

  it('includes n_components=3 for 3D', () => {
    const code = numpyPythonSnippet('arr', [0, 1], DEFAULT_PREPARE, DEFAULT_UMAP, 3);
    expect(code).toContain('n_components=3');
  });

  it('outputs umap.UMAP call with correct params', () => {
    const umap = { ...DEFAULT_UMAP, nNeighbors: 20, minDist: 0.05, metric: 'cosine' as const };
    const code = numpyPythonSnippet('arr', [0, 1], DEFAULT_PREPARE, umap);
    expect(code).toContain('n_neighbors=20');
    expect(code).toContain('min_dist=0.05');
    expect(code).toContain('metric="cosine"');
  });
});
