/**
 * Integration tests for ggumapSnippet — generates R code and runs it with Rscript.
 *
 * Each test verifies that the generated snippet produces a ggplot object via
 * ggplot_build(), which exercises the full ggumap pipeline.
 *
 * Tests are skipped when:
 * - Rscript is not available on PATH
 * - ggumap is not installed in the R library
 * - palmerpenguins is not installed (used as the test fixture)
 */

import { describe, it, expect } from 'vitest';
import { execFileSync, execSync } from 'node:child_process';
import * as os from 'node:os';
import * as path from 'node:path';
import * as fs from 'node:fs';
import { ggumapSnippet, numpyPythonSnippet } from '../src/webview/atlas/codeExport';
import type { ColumnInfo, PrepareOptions, UmapParams } from '../src/shared/protocol';

// ---------------------------------------------------------------------------
// Prerequisites
// ---------------------------------------------------------------------------

function rscriptAvailable(): boolean {
  try {
    execSync('Rscript --version', { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

function rPkgAvailable(pkg: string): boolean {
  if (!rscriptAvailable()) return false;
  try {
    execSync(`Rscript -e "if (!requireNamespace('${pkg}', quietly=TRUE)) quit(status=1)"`, {
      stdio: 'pipe',
    });
    return true;
  } catch {
    return false;
  }
}

const HAVE_RSCRIPT = rscriptAvailable();
const HAVE_GGUMAP = rPkgAvailable('ggumap');
const HAVE_PENGUINS = rPkgAvailable('palmerpenguins');

const skip = !HAVE_RSCRIPT || !HAVE_GGUMAP || !HAVE_PENGUINS;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Run an R script string with Rscript; throws on non-zero exit. Returns stdout. */
function runR(code: string): string {
  const tmp = path.join(os.tmpdir(), `atlas-ggumap-test-${Date.now()}.R`);
  fs.writeFileSync(tmp, code, 'utf8');
  try {
    return execFileSync('Rscript', ['--vanilla', tmp], { encoding: 'utf8', stdio: 'pipe' });
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

/** Wrap generated snippet with palmerpenguins setup and ggplot_build() check. */
function wrapSnippet(setup: string, generatedCode: string, buildCheck: string): string {
  return [
    'suppressPackageStartupMessages({',
    '  library(ggplot2)',
    '  library(ggumap)',
    setup.trim(),
    '})',
    '',
    generatedCode,
    '',
    buildCheck,
    'cat("ok\\n")',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Fixture columns (matches palmerpenguins::penguins numeric columns)
// ---------------------------------------------------------------------------

function col(index: number, name: string, kind: 'numeric' | 'categorical' = 'numeric'): ColumnInfo {
  return { index, name, dtype: 'float64', kind, null_frac: 0, n_unique_est: 10 };
}

// palmerpenguins::penguins columns in order:
// species(cat), island(cat), bill_length_mm(num), bill_depth_mm(num),
// flipper_length_mm(num), body_mass_g(num), sex(cat), year(num)
const PENGUIN_COLS: ColumnInfo[] = [
  col(0, 'species', 'categorical'),
  col(1, 'island', 'categorical'),
  col(2, 'bill_length_mm'),
  col(3, 'bill_depth_mm'),
  col(4, 'flipper_length_mm'),
  col(5, 'body_mass_g'),
  col(6, 'sex', 'categorical'),
  col(7, 'year'),
];

// Numeric feature indices (contiguous: 2–5)
const FEATURE_IDX = [2, 3, 4, 5];

const UMAP: UmapParams = {
  nNeighbors: 5,
  minDist: 0.1,
  spread: 1,
  metric: 'euclidean',
  nEpochs: 50,
  seed: 42,
  repulsionStrength: 1,
  negativeSampleRate: 5,
  learningRate: 1,
};

const PREPARE: PrepareOptions = {
  features: FEATURE_IDX,
  samplePct: 100,
  standardize: true,
  pca: false,
  pcaDims: 50,
  nanPolicy: 'drop',
  seed: 42,
  maxAnchors: 100000,
  anchorBudget: 10000000,
};

// Use data.frame version of penguins (drop NA for simplicity)
const PENGUINS_SETUP = '  df <- na.omit(as.data.frame(palmerpenguins::penguins))';

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe.skipIf(skip)(`ggumapSnippet R integration (ggumap=${HAVE_GGUMAP}, penguins=${HAVE_PENGUINS})`, () => {
  function run(opts: Parameters<typeof ggumapSnippet>[0]): void {
    const code = ggumapSnippet(opts);
    // Strip the library() calls the snippet adds since we do it in wrapSnippet
    const inner = code.replace(/^library\(ggplot2\)\nlibrary\(ggumap\)\n\n?/m, '');
    const script = wrapSnippet(PENGUINS_SETUP, inner, 'invisible(ggplot_build(last_plot()))');
    runR(script);
  }

  it('data.frame — plain (contiguous range features)', () => {
    expect(() =>
      run({
        variable: 'df',
        frameKind: 'r.data.frame',
        columns: PENGUIN_COLS,
        featureIndices: FEATURE_IDX,
        colorColumn: null,
        labelColumn: null,
        umap: UMAP,
        prepare: PREPARE,
      }),
    ).not.toThrow();
  });

  it('data.frame — with colour column', () => {
    expect(() =>
      run({
        variable: 'df',
        frameKind: 'r.data.frame',
        columns: PENGUIN_COLS,
        featureIndices: FEATURE_IDX,
        colorColumn: 0, // species
        labelColumn: null,
        umap: UMAP,
        prepare: PREPARE,
      }),
    ).not.toThrow();
  });

  it('data.frame — with label layer (stat_umap)', () => {
    expect(() =>
      run({
        variable: 'df',
        frameKind: 'r.data.frame',
        columns: PENGUIN_COLS,
        featureIndices: FEATURE_IDX,
        colorColumn: 0, // species
        labelColumn: 0, // species
        umap: UMAP,
        prepare: PREPARE,
      }),
    ).not.toThrow();
  });

  it('data.frame — 50% sampling (dplyr::slice_sample)', () => {
    expect(() =>
      run({
        variable: 'df',
        frameKind: 'r.data.frame',
        columns: PENGUIN_COLS,
        featureIndices: FEATURE_IDX,
        colorColumn: null,
        labelColumn: null,
        umap: UMAP,
        prepare: { ...PREPARE, samplePct: 50 },
      }),
    ).not.toThrow();
  });

  it('data.frame — PCA pre-step (cbind path)', () => {
    expect(() =>
      run({
        variable: 'df',
        frameKind: 'r.data.frame',
        columns: PENGUIN_COLS,
        featureIndices: FEATURE_IDX,
        colorColumn: null,
        labelColumn: null,
        umap: UMAP,
        prepare: { ...PREPARE, pca: true, pcaDims: 3 },
      }),
    ).not.toThrow();
  });

  it('data.frame — scattered features (c() selector)', () => {
    // Pick non-contiguous indices: bill_length_mm(2) and body_mass_g(5)
    expect(() =>
      run({
        variable: 'df',
        frameKind: 'r.data.frame',
        columns: PENGUIN_COLS,
        featureIndices: [2, 5],
        colorColumn: null,
        labelColumn: null,
        umap: UMAP,
        prepare: PREPARE,
      }),
    ).not.toThrow();
  });

  it.skipIf(!rPkgAvailable('tibble'))('tibble — plain', () => {
    const setup = `
  ${PENGUINS_SETUP.trim()}
  df <- tibble::as_tibble(df)
`.trim();
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.tibble',
      columns: PENGUIN_COLS,
      featureIndices: FEATURE_IDX,
      colorColumn: null,
      labelColumn: null,
      umap: UMAP,
      prepare: PREPARE,
    });
    const inner = code.replace(/^library\(ggplot2\)\nlibrary\(ggumap\)\n\n?/m, '');
    runR(wrapSnippet(`  ${setup}`, inner, 'invisible(ggplot_build(last_plot()))'));
  });

  it.skipIf(!rPkgAvailable('tibble'))('tibble — labels + sampling', () => {
    const setup = `
  ${PENGUINS_SETUP.trim()}
  df <- tibble::as_tibble(df)
`.trim();
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.tibble',
      columns: PENGUIN_COLS,
      featureIndices: FEATURE_IDX,
      colorColumn: 0,
      labelColumn: 0,
      umap: UMAP,
      prepare: { ...PREPARE, samplePct: 70 },
    });
    const inner = code.replace(/^library\(ggplot2\)\nlibrary\(ggumap\)\n\n?/m, '');
    runR(wrapSnippet(`  ${setup}`, inner, 'invisible(ggplot_build(last_plot()))'));
  });

  it.skipIf(!rPkgAvailable('data.table'))('data.table — PCA pre-step (cbind, no := failure)', () => {
    const setup = `
  ${PENGUINS_SETUP.trim()}
  df <- data.table::as.data.table(df)
`.trim();
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.data.table',
      columns: PENGUIN_COLS,
      featureIndices: FEATURE_IDX,
      colorColumn: null,
      labelColumn: null,
      umap: UMAP,
      prepare: { ...PREPARE, pca: true, pcaDims: 3 },
    });
    const inner = code.replace(/^library\(ggplot2\)\nlibrary\(ggumap\)\n\n?/m, '');
    runR(wrapSnippet(`  ${setup}`, inner, 'invisible(ggplot_build(last_plot()))'));
  });

  it('r.matrix — as.data.frame() conversion', () => {
    const matSetup = `
  ${PENGUINS_SETUP.trim()}
  df <- as.matrix(df[, sapply(df, is.numeric)])
`.trim();
    const matCols = PENGUIN_COLS.filter((c) => c.kind === 'numeric');
    const matIndices = matCols.map((_, i) => i);
    const code = ggumapSnippet({
      variable: 'df',
      frameKind: 'r.matrix',
      columns: matCols,
      featureIndices: matIndices,
      colorColumn: null,
      labelColumn: null,
      umap: UMAP,
      prepare: PREPARE,
    });
    const inner = code.replace(/^library\(ggplot2\)\nlibrary\(ggumap\)\n\n?/m, '');
    runR(wrapSnippet(`  ${matSetup}`, inner, 'invisible(ggplot_build(last_plot()))'));
  });
});

// ---------------------------------------------------------------------------
// Python umap-learn code generation — compile check
// ---------------------------------------------------------------------------

function uvAvailable(): boolean {
  try {
    execSync('uv --version', { stdio: 'pipe' });
    return true;
  } catch {
    return false;
  }
}

const HAVE_UV = uvAvailable();

describe.skipIf(!HAVE_UV)('numpyPythonSnippet compile check', () => {
  const DEFAULT_UMAP_PY: UmapParams = {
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
  const DEFAULT_PREPARE_PY: PrepareOptions = {
    features: [0, 1, 2],
    samplePct: 100,
    standardize: true,
    pca: false,
    pcaDims: 50,
    nanPolicy: 'drop',
    seed: 42,
    maxAnchors: 100000,
    anchorBudget: 10000000,
  };

  function checkCompiles(code: string): void {
    // Use python -c compile() to check syntax without importing umap-learn
    const pyCheck = `
import ast, sys
try:
    ast.parse(${JSON.stringify(code)})
    sys.stdout.write("ok\\n")
except SyntaxError as e:
    sys.stdout.write(f"SYNTAX ERROR: {e}\\n")
    sys.exit(1)
`;
    const tmp = path.join(os.tmpdir(), `atlas-py-test-${Date.now()}.py`);
    fs.writeFileSync(tmp, pyCheck, 'utf8');
    try {
      const root = path.resolve(__dirname, '..');
      const python = path.join(root, 'python', '.venv', 'bin', 'python');
      const interpreter = fs.existsSync(python) ? python : 'python3';
      const out = execFileSync(interpreter, ['-I', tmp], { encoding: 'utf8' });
      expect(out.trim()).toBe('ok');
    } finally {
      fs.rmSync(tmp, { force: true });
    }
  }

  it('numpy array snippet compiles (plain)', () => {
    const code = numpyPythonSnippet('arr', [0, 1, 2], DEFAULT_PREPARE_PY, DEFAULT_UMAP_PY);
    checkCompiles(code);
  });

  it('numpy array snippet compiles (sampling + PCA)', () => {
    const prepare = { ...DEFAULT_PREPARE_PY, samplePct: 50, pca: true, pcaDims: 10 };
    const code = numpyPythonSnippet('arr', [0, 1, 2], prepare, DEFAULT_UMAP_PY);
    checkCompiles(code);
  });

  it('numpy array snippet compiles (3D output)', () => {
    const code = numpyPythonSnippet('arr', [0, 1, 2], DEFAULT_PREPARE_PY, DEFAULT_UMAP_PY, 3);
    checkCompiles(code);
  });

  it('numpy array snippet compiles (all columns)', () => {
    const code = numpyPythonSnippet('arr', [], DEFAULT_PREPARE_PY, DEFAULT_UMAP_PY);
    checkCompiles(code);
  });
});
