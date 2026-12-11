import type { HelpEntry } from '../help';

export const HELP_UMAP: Record<string, HelpEntry> = {
  // ---- UMAP section (Map tab) --------------------------------------------------

  'umap.dims': {
    title: 'Dimensions',
    what: 'Whether UMAP embeds points into 2D or 3D space.',
    intuition:
      '2D is the default: points are placed in a flat plane that you pan and zoom. ' +
      '3D adds a depth axis — drag to rotate the cloud, Shift-drag to pan, scroll to zoom. ' +
      'The 3D view is interactive; hull outlines, labels around the map, shapes and the DataMapPlot export are only available in 2D.',
    when: 'Use 3D when you want to rotate and inspect the cloud from multiple angles or when a third dimension separates groups that overlap in 2D.',
    cost: 'rebuild',
  },

  'umap.computeMode': {
    title: 'Compute',
    what: 'Whether UMAP runs live in the browser or in the kernel.',
    intuition:
      '"Browser (live)" runs the WASM implementation on the anchor rows, animating the layout as it converges — you see it evolve in real time. ' +
      '"Kernel (polars-umap)" or "Kernel (umap-learn)" runs a full UMAP of all prepared rows in the kernel; there is no animation, ' +
      'and you click Run to start it. ' +
      '"Kernel … on anchors" is the fastest kernel option on CPU-only machines: ' +
      'polars-umap (Python) or uwot (R) lays out just the anchors in the kernel on all CPU cores (polars-umap: about 12 s for 100,000 anchors on 4 cores), ' +
      'and remaining rows are placed by nearest-anchor projection as usual. ' +
      'The browser CPU UMAP runs on one thread (about 18 s for 25,000 anchors, 74 s for 100,000), so it is capped at 25,000 anchors by default. ' +
      'The option appears when UMAP would run on the CPU (no WebGPU, or WebGPU turned off) and the matching package is installed.',
    when:
      'Use "Browser (live)" for interactive exploration. ' +
      'Use a kernel option for the most accurate layout of large frames, or when WebGPU is not available. ' +
      '"… on anchors" is the best choice on CPU-only machines: it is much faster than browser CPU UMAP and ' +
      'produces the same placement quality because projection uses the full neighbour cache.',
    cost: 'rebuild',
  },

  'umap.nNeighbors': {
    title: 'Neighbors',
    what: 'How many nearby rows each row looks at when UMAP builds its nearest-neighbor graph.',
    intuition:
      'Small values (5–15) preserve fine local detail and can split groups into tight islands; ' +
      'large values (50–200) smooth out noise and reveal broader global structure, often merging small groups. ' +
      'The default of 15 is a good balance for most datasets. ' +
      'Rebuilding the graph is the slowest step, so changes here restart UMAP from scratch.',
    when: 'Raise it when the map breaks into many small islands or you care about the overall shape; lower it when distinct groups merge into one blob.',
    cost: 'rebuild',
    dataMapPlot: 'n_neighbors',
  },

  'umap.minDist': {
    title: 'Min distance',
    what: 'The minimum distance between points in the final 2D layout.',
    intuition:
      'Low values (0–0.1) pack similar points tightly into compact clusters; ' +
      'high values (0.5–1) push points apart for a more uniform, cloud-like spread. ' +
      'This is a live parameter: you can drag the slider and watch the layout repel or compress without restarting.',
    when: 'Lower it to make cluster structure more visible; raise it to see the global distribution more evenly.',
    cost: 'live',
    dataMapPlot: 'min_dist',
  },

  'umap.spread': {
    title: 'Spread',
    what: 'The effective scale of the embedded points; works together with min distance.',
    intuition:
      'Spread sets how far apart the clusters sit from each other. ' +
      'Increasing spread while keeping min distance fixed stretches the whole map; ' +
      'the ratio min_dist / spread controls how tightly points cluster relative to the inter-cluster gaps. ' +
      'Default is 1.0; values from 0.5 to 3 cover most use cases.',
    when: 'Raise spread when clusters overlap; lower it when you want a more compact map.',
    cost: 'live',
    dataMapPlot: 'spread',
  },

  'umap.nEpochs': {
    title: 'Epochs',
    what: 'How many optimization steps UMAP runs to refine the layout.',
    intuition:
      'More epochs give a more converged, stable layout but take longer. ' +
      '200 (the default) works well for most datasets; small frames (< 1,000 rows) may converge in 50; ' +
      'large frames with complex structure may benefit from 500. ' +
      'Changing epochs restarts UMAP because the learning-rate schedule is recalculated from scratch.',
    when: 'Raise it when the layout still looks noisy after UMAP finishes; lower it for a quick preview.',
    cost: 'rebuild',
    dataMapPlot: 'n_epochs',
  },

  'umap.metric': {
    title: 'Metric',
    what: 'The distance function used to build the nearest-neighbor graph in input space.',
    intuition:
      '"Euclidean" measures straight-line distance and works well for most numeric data. ' +
      '"Cosine" measures the angle between vectors, ignoring magnitude — it is better for text embeddings, ' +
      'bag-of-words features, or any data where the direction of a vector matters more than its length.',
    when: 'Switch to Cosine for TF-IDF or word-embedding features.',
    cost: 'rebuild',
    dataMapPlot: 'metric',
  },

  'umap.seed': {
    title: 'UMAP seed',
    what: "The random seed for UMAP's initialization and stochastic optimization.",
    intuition:
      'UMAP initializes positions at random (before the first epoch) and uses random negative sampling during optimization. ' +
      'The same seed with the same data and parameters always produces the same layout. ' +
      'Click ⚄ to generate a new random seed and see an alternative layout of the same data.',
    when: 'Change it to verify that your findings are not artefacts of one random initialization.',
    cost: 'rebuild',
    dataMapPlot: 'random_state',
  },

  'umap.useGpu': {
    title: 'Use GPU (WebGPU)',
    what: 'Runs the UMAP optimization on your graphics card via WebGPU instead of the CPU.',
    intuition:
      'GPU UMAP is typically 15–20× faster than the CPU (≈ 0.04 ms vs ≈ 0.7 ms per anchor per 200 epochs). ' +
      'This checkbox appears only when WebGPU is available in your browser. ' +
      'If the GPU run fails (driver incompatibility), Atlas automatically falls back to the CPU.',
    when: 'Enable it whenever you have many anchors or many epochs and the GPU is available.',
    cost: 'rebuild',
  },

  'umap.repulsionStrength': {
    title: 'Repulsion strength',
    what: 'How hard each negative sample pushes dissimilar points apart.',
    intuition:
      'Higher values (> 1) produce more separated clusters with more empty space between them; ' +
      'lower values (< 1) make the layout more compressed and uniform. ' +
      "The default of 1 matches umap-learn's default. This is a live parameter.",
    when: 'Raise it to emphasize cluster separation; lower it for a denser, more continuous map.',
    cost: 'live',
    dataMapPlot: 'repulsion_strength',
  },

  'umap.negativeSampleRate': {
    title: 'Negative sample rate',
    what: 'How many negative (dissimilar) pairs are sampled per positive (similar) pair in each epoch.',
    intuition:
      'More negative samples push unrelated points apart more aggressively, sharpening cluster boundaries ' +
      "at the cost of slower epochs. The default of 5 (five negatives per positive) is umap-learn's default. " +
      'Values between 3 and 10 cover most use cases. This is a live parameter.',
    when: 'Raise it if clusters feel smeared together; lower it to speed up each epoch.',
    cost: 'live',
    dataMapPlot: 'negative_sample_rate',
  },

  'umap.learningRate': {
    title: 'Learning rate',
    what: 'The step size of the stochastic gradient descent optimizer.',
    intuition:
      'Higher learning rates move points more boldly each step, converging faster but potentially overshooting. ' +
      'Lower rates are more cautious and produce smoother layouts. ' +
      'The default of 1.0 matches umap-learn. ' +
      'This is a live parameter: raising it mid-run can "unstick" a layout that has converged to a poor local minimum.',
    when: 'Rarely needs changing; raise it slightly (1.5–2) if the layout looks frozen after many epochs.',
    cost: 'live',
    dataMapPlot: 'learning_rate',
  },

  'umap.restart': {
    title: 'Restart',
    what: 'Restarts UMAP from a fresh random initialization with the current parameters.',
    intuition:
      'Because UMAP is stochastic, different runs can produce different layouts of the same data. ' +
      'Restart to explore an alternative arrangement or to recover after changing a rebuild parameter.',
    cost: 'none',
  },

  'umap.pause': {
    title: 'Pause',
    what: 'Pauses the running UMAP at the end of the current epoch so you can step through the schedule.',
    intuition:
      'Once paused, the layout is frozen at that epoch. ' +
      'Use +1 and +10 to advance one or ten epochs at a time and watch the map take shape step by step. ' +
      '"Restart paused" starts a new run already paused at epoch 0 (the initial layout).',
    cost: 'none',
  },

  'umap.resume': {
    title: 'Resume',
    what: 'Continues the paused UMAP schedule to the end.',
    intuition: 'Equivalent to unpausing; the remaining epochs run at full speed.',
    cost: 'none',
  },

  'umap.step': {
    title: '+1 / +10',
    what: 'Runs one or ten more epochs of the paused UMAP schedule.',
    intuition:
      'Each step advances the layout by the specified number of epochs and then pauses again. ' +
      'Note that epoch 0 is the initial random layout — UMAP moves no points in epoch 0, ' +
      'so the first +1 step produces no visible change.',
    cost: 'none',
  },

  'umap.stop': {
    title: 'Stop / Done',
    what: 'Ends the UMAP run early and keeps the current layout.',
    intuition:
      'The layout may not be fully converged, but it is preserved for exploration and export. ' +
      'Useful when the map looks good before all epochs complete, or when you just want to pause the animation.',
    cost: 'none',
  },

  // ---- Result section (Map tab, shown only when anchors < all rows) ---------------

  'result.placeAll': {
    title: 'Place all rows',
    what: 'Runs the kernel projection that places every non-anchor row next to its nearest anchors.',
    intuition:
      'While UMAP runs only on the anchor subset, clicking this button sends the final anchor positions ' +
      'to the kernel, which finds the 10 nearest anchors for each remaining row and places it at their ' +
      'UMAP-style weighted mean position. ' +
      'The time estimate (≈ N s) is shown beside the button; for frames under about 20 seconds it runs automatically.',
    when: 'After UMAP has converged and you want to see all rows on the map — required before adding coordinates to the DataFrame.',
    cost: 'none',
  },

  'result.refine': {
    title: 'Refine placement',
    what: "After placing each row at the weighted mean of its nearest anchors, runs 30 epochs of UMAP's optimizer on the placed rows, with the anchors fixed.",
    intuition:
      'A row whose nearest anchors lie in two different clusters lands in the empty space between them, ' +
      'so the plain placement leaves a dust of points in the gaps. ' +
      'The refinement pulls each such row towards its strongest neighbors and away from other anchors, as umap-learn does in transform(), ' +
      'so it settles into one cluster. Anchors never move. ' +
      'Placement takes longer: about 0.06 ms per placed row (1 million rows ≈ 1 minute); changing it lets you place the rows again.',
    when: 'On by default. Turn it off for the fastest placement of very large frames, or to see where the plain nearest-anchor placement puts the rows.',
    cost: 'none',
  },

  'result.estimate': {
    title: 'Time estimate',
    what: 'An estimate of how long placing all rows will take, computed by the kernel.',
    intuition:
      'The estimate is based on a small probe of the actual placement speed on your machine (Rust or NumPy backend). ' +
      'If the estimate is under 20 seconds, Atlas runs placement automatically when UMAP finishes.',
    cost: 'none',
  },
};
