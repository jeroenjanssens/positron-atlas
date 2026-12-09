import type { HelpEntry } from '../help';

export const HELP_DATA: Record<string, HelpEntry> = {
  // ---- Data tab ----------------------------------------------------------------

  'data.noNumeric': {
    title: 'No numeric columns',
    what: 'Atlas needs at least one numeric column to compute a UMAP layout.',
    intuition:
      'Open a DataFrame that contains numeric columns, or use "From columns" mode if the frame already has pre-computed x/y coordinates. ' +
      'Boolean and datetime columns are also accepted as numeric features.',
    when: 'You see this when every column in the DataFrame is text, categorical, or entirely empty.',
    cost: 'none',
  },

  'data.layout': {
    title: 'Layout',
    what: 'Whether the map coordinates come from UMAP or from existing columns in the DataFrame.',
    intuition:
      '"UMAP" runs the dimensionality reduction pipeline (the default). ' +
      '"From columns" skips UMAP entirely and reads pre-computed x/y (and optionally z) columns as the layout — useful when you already have UMAP, t-SNE or PCA coordinates written back to the DataFrame, or when you receive a DataMapPlot-style frame with pre-computed positions. ' +
      'In "From columns" mode there is no embedding step, so very large frames load almost instantly.',
    when: 'Use "From columns" when you have umap_x/umap_y columns already in the DataFrame (written by Atlas, umap-learn, or polars-umap), or any other pre-computed 2D/3D projection.',
    cost: 'reprepare',
  },

  'data.coordsX': {
    title: 'X column',
    what: 'The numeric or datetime column to use as the horizontal coordinate.',
    intuition:
      "Each row's value in this column becomes its x position on the map. " +
      'Rows with missing values are dropped (imputing coordinate positions is meaningless). ' +
      'Datetime columns are converted to numeric (nanoseconds since epoch) so they can be positioned on a time axis.',
    when: 'Choose the column that holds the first dimension of your pre-computed layout (e.g. umap_x, tsne_1, or PC1).',
    cost: 'reprepare',
  },

  'data.coordsY': {
    title: 'Y column',
    what: 'The numeric or datetime column to use as the vertical coordinate.',
    intuition:
      "Each row's value in this column becomes its y position on the map. " +
      'Datetime columns are converted to numeric so they can be used as an axis.',
    when: 'Choose the column that holds the second dimension of your pre-computed layout (e.g. umap_y, tsne_2, or PC2).',
    cost: 'reprepare',
  },

  'data.coordsZ': {
    title: 'Z column (optional)',
    what: 'The numeric or datetime column to use as the depth coordinate, enabling the 3D view.',
    intuition:
      'When set, the map switches to 3D (orbit, rotate, zoom). ' +
      'Leave as "None" for a flat 2D map. ' +
      'Datetime columns are converted to numeric.',
    when: 'Choose the third dimension when you have a 3D projection (e.g. umap_z or PC3), or leave as None to keep the 2D view.',
    cost: 'reprepare',
  },

  'data.features': {
    title: 'Features',
    what: 'The numeric columns used as the input to UMAP.',
    intuition:
      'Each selected column becomes one dimension of the input vector for every row. ' +
      'More columns give richer distance information but increase preparation time and anchor memory. ' +
      'Deselect free-form IDs, timestamps and highly correlated duplicates; keep the columns that capture the structure you care about.',
    when: 'When you want to focus the map on a subset of your data, or when you have many columns and want to reduce noise.',
    cost: 'reprepare',
  },

  'data.samplePct': {
    title: 'Sample rows',
    what: 'The percentage of the DataFrame rows sent to UMAP.',
    intuition:
      'Sampling at 100% uses every row; lowering it speeds up both preparation and UMAP. ' +
      'At 10%, a 10 million-row frame becomes 1 million rows, which UMAP handles in seconds in the browser. ' +
      'The sample is drawn randomly (using the Data seed for reproducibility), so rare groups may disappear entirely at very low percentages.',
    when: 'When UMAP is too slow or the frame is very large and you want a quick overview first.',
    cost: 'reprepare',
    dataMapPlot: 'n/a — DataMapPlot receives pre-computed coordinates',
  },

  'data.standardize': {
    title: 'Standardize columns (z-score)',
    what: 'Rescales each feature to mean 0 and standard deviation 1 before UMAP. Auto (the default) does this unless the columns already share one scale.',
    intuition:
      'Without standardization, a column measured in thousands (e.g. income) dominates columns measured in ones (e.g. a rating). ' +
      'Z-scoring makes all features equally weighted. ' +
      'But when the columns already share one scale (image pixels, gene expression, embeddings), z-scoring hurts: ' +
      'a border pixel that is inked in only a few images has a tiny standard deviation, so its values blow up and that noise dominates the distances. ' +
      'Auto skips standardizing when most columns span most of the same value range; the hint under this setting shows what it chose.',
    when: 'Keep Auto. Choose Always or Never to override it, for example Never when raw magnitudes carry meaning you want to preserve.',
    cost: 'reprepare',
  },

  'data.pca': {
    title: 'Apply PCA first',
    what: 'Runs PCA on the feature matrix before UMAP and passes the top components as UMAP input.',
    intuition:
      'Wide data (hundreds or thousands of features) makes UMAP slow and the anchor budget tight. ' +
      'PCA compresses the features to a smaller number of components (see PCA components) while keeping most of the variance, ' +
      'letting UMAP work faster and place many more anchors accurately. ' +
      'For image pixels (e.g. MNIST 784 columns → 50 PCA components) this is a standard pre-processing step.',
    when:
      'Whenever you have more than roughly 50 features, especially image pixel data. ' +
      'It is on by default when more than 100 feature columns are selected (the positronAtlas.pcaAutoColumns setting).',
    cost: 'reprepare',
    dataMapPlot: 'n/a — DataMapPlot receives pre-computed coordinates',
  },

  'data.pcaDims': {
    title: 'PCA components',
    what: 'How many principal components to keep when PCA is enabled.',
    intuition:
      'More components preserve more variance but slow UMAP and tighten the anchor budget. ' +
      'Typical choices: 50 for image data (retains >95% of variance for MNIST), 10–20 for tabular data, up to 200 when you need fine detail. ' +
      'The slider is capped at the number of selected features.',
    when: 'Raise it if clusters feel blurry; lower it if preparation is slow or the anchor count is limited.',
    cost: 'reprepare',
  },

  'data.anchors': {
    title: 'Anchors',
    what: 'The number of rows UMAP runs on in the browser; every other row is placed next to its nearest anchors by the kernel.',
    intuition:
      'UMAP runs only on the anchor subset (live, in your browser). ' +
      'The remaining rows are placed in the kernel: each row finds its 10 nearest anchors and is positioned at their UMAP-style weighted mean. ' +
      'More anchors give a more faithful layout for the placed rows but increase UMAP time (roughly 0.7 ms per anchor on the CPU, 0.04 ms on the GPU at 200 epochs). ' +
      'The slider maximum is set by the anchor budget (features × anchors ≤ budget) so the data fits in memory.',
    when: 'Lower it if UMAP is too slow; raise it for more accurate placement of the non-anchor rows.',
    cost: 'reprepare',
  },

  'data.missingValues': {
    title: 'Missing values',
    what: 'What to do with rows that have NaN in any selected feature.',
    intuition:
      '"Drop rows" removes those rows from the map entirely — they will not appear in the layout or in a selection. ' +
      '"Impute median" replaces each missing value with the column median, so the row is kept but placed near the median of that feature. ' +
      'Imputation is faster than rerunning after dropping and keeps rare rows visible, but may place them in misleading positions.',
    when: 'Use "Impute median" when missing values are few and random; use "Drop rows" when missingness is systematic (e.g. a whole feature block).',
    cost: 'reprepare',
  },

  'data.seed': {
    title: 'Data seed',
    what: 'The random seed for sampling and PCA; makes preparation reproducible.',
    intuition:
      'Changing the seed produces a different random sample (when sample rows < 100%) and a different PCA orientation, ' +
      'which can shift which rows become anchors and subtly change the layout. ' +
      'Two runs with the same seed and the same settings produce identical prepared data.',
    when: "Change it to verify that your map's structure is robust and not an artefact of one particular sample.",
    cost: 'reprepare',
  },

  'data.apply': {
    title: 'Reapply UMAP / Reapply layout',
    what: 'Sends the current data settings to the kernel, runs the full preparation pipeline, and restarts UMAP (or reloads the layout columns).',
    intuition:
      'Data settings are not applied automatically — click Reapply UMAP (or Reapply layout in From columns mode) when you are ready. ' +
      'The button is enabled only when the settings differ from the last applied run; it shows "UMAP up to date" (or "Layout up to date") when nothing has changed. ' +
      'After clicking, the kernel samples the frame, filters columns, handles missing values, optionally standardizes and applies PCA, ' +
      'selects the anchor rows, and returns the anchor feature matrix; then UMAP starts immediately.',
    cost: 'reprepare',
  },
};
