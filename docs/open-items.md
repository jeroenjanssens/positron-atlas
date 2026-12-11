# Open items

Everything known to be open after the UI plan (waves 1–4) and the Stream R architecture review,
as of 2026-12-11, main `07f9927`. Each item says where it comes from and why it's still open.
Items are grouped by kind, most important first within each group.

These items are being worked through as of 2026-12-11.

## 1. Waiting on a check

Nothing. The batched Positron end-to-end run is done; results and its leftovers are in section 7.

## 2. Features (larger, need a decision)

- **Kernel UMAP for CPU-only machines (A3).** When `navigator.gpu` is absent and polars-umap is
  installed, suggest or default to the kernel engine and raise `maxAnchorsCpu`. The browser WASM
  path caps at 25,000 anchors (≈ 74 s); polars-umap on 4 cores does 100,000 anchors in ≈ 12 s.
  Trade-off: no live animation during UMAP. Source: `docs/architecture.html` section 5 (open items),
  R1 speed review.
- **Interop with the colleague's multi-dimensional image viewer.** An "Open in viewer" action on
  the pinned card and on a lasso selection, handing the row's image reference over; possibly the
  reverse (viewer region → highlighted rows). Needs the viewer's API and an agreed hand-off format
  first. Atlas itself stays on rows and similarity (no image or nD-array viewing). Source:
  `docs/archive/roadmap-plan.md` section 15.
- **Open VSX publishing.** Deliberately later; releases attach the VSIXes to a GitHub Release only.
  Source: polish plan decisions.
- **Deliberately left out** (recorded so they aren't re-proposed without a reason): edge bundling,
  topic tree (needs a label hierarchy), hex density overview, custom HTML/CSS/JS injection, a
  hover-text template à la DataMapPlot, image bytes in a column, and dimming hidden points instead
  of removing them. Source: `docs/archive/roadmap-plan.md` sections 1 and 12.

## 3. Performance (measured, not done)

| Item | Gain | Why not done |
|---|---|---|
| Bundle code-splitting: `main.js` is 3.6 MB (986 KB gzipped) in one file | first paint and memory on large tabs | **parked**: 1.6 MB of that is inline worker strings (UMAP+WASM ~1.32 MB, clustering ~275 KB); deck.gl is needed for first paint anyway; the viewer bundle is already separate (`vite.viewer.config.mts`); a loader or CSP mistake would break the webview in Positron without the harness noticing |
| O5: avoid `atlas.anchors.slice()` before the UMAP worker transfer | 14 MB at 70k × 50, 200 MB at 1M | moot once the anchor file can be re-fetched on demand; judged not worth the added complexity now |
| R compare (O6) is only 1.1× faster at 70k × 785 and the same at 1M × 50 | — | where the remaining R time goes wasn't profiled; the vectorized version is kept because golden tests prove it identical to the old loop |

## 4. Tests and harness

- **`scenario-selection.json` takes ~8 min** on MNIST in SwiftShader. The time is in the four
  lasso drags (50–64 s each; logs show e.g. "lasso around the 1s (64.4s)"), not the UMAP runs
  (~28 s initial, ~23 s relayout). The parallel runner hides it, but it is the long tail of
  `test:harness:mnist`. Speed it up without weakening what it checks (R1 item H1).
- **`scenario-ui-colors-settle.json` went from 32 s to ~110 s** to remove a race (it now runs 2,200
  epochs to completion). Revisit if it becomes the wall-time tail of the default suite.
- **Flaky on retry, recurring:** `scenario-glow-blur.json` (2 of the last 4 full runs),
  `scenario-3d-camera-animation.json`, `scenario-ui-colors-settle.json`, `scenario-annotations.json`
and `scenario-histogram.json` (1 each). They pass on
  retry; the root cause isn't known (likely timing under load).
- **Scenarios reach into renderer privates.** `scenario-label-levels.json` and
  `scenario-grid.json` read (and label-levels writes) `a.renderer['viewState']` and call
  `a.renderer['viewChangeCallback']`; the renderer split had to add `@internal` delegating
  accessors to keep them working. Give the scenarios a public test helper (e.g. `zoomTo(zoom,
  target)`) and drop the accessors.
- **The compare golden test with NaN values is degenerate:** its selection covers every kept row,
  so every effect is 0 and the test can't catch a variance bug. Pick a selection that leaves rows
  out (`python/tests/test_compare_golden.py`, `r/tests/run.R`).
- **`test/webview-dispatch.test.ts` scans a fixed 15,000-character window** after
  `handleMessage(` for `case` labels. It fails loudly (not silently) if the switch outgrows it, but
  parsing to the end of the function would be sturdier.
- **`export_datamapplot` happy path is never exercised in CI:** datamapplot isn't installed in the
  project environment, so that contract case skips. The error path (Python) and the unsupported
  reply (R) are tested.

## 5. Code health

- **`as any`: 139 left in `src/`** (157 before Stream R). Most are deck.gl typing gaps;
  `DeckInterface` in `render/renderer.ts` is the place to extend. About a third come from the
  shape union being un-narrowed (`ShapeLayer.svelte`, `shapeInteraction.ts`), not from deck.gl gaps.
- **Size budgets** hold `atlas.svelte.ts` (1,501 lines) and `render/renderer.ts` (1,532 lines,
  budget 1,550). The next split candidates are whatever pushes either over its budget.
- **Docs images are larger:** pngquant quality went from 65–85 to 85–100 so that close legend
  colors stay distinct (e.g. `selections.png` 108 KB → 165 KB). Check the total size of
  `docs/images` after the next full regeneration.

## 6. Housekeeping

- Done 2026-12-11: archived the polish plan to `docs/archive/polish-plan.md` (all items done
  except two W4-A gaps). Removed the 40 agent worktrees and 88 merged or superseded branches.
  Kept `ui/k0` (the wave-3 design mockups, never meant to merge) and four branches from before
  the UI plan (`feature/glow-shader`, `map-quality`, `polish/final-docs`, `polish/images`).
- `CHANGELOG.md` should get an entry for the UI plan and Stream R before the 0.1.0 release.

## 7. Positron end-to-end results (2026-12-10/11, main `c0364da` → `995e2f9`)

| Check | Result |
|---|---|
| Python suite (`npm run test:e2e`) | 15 of 15 plus both restore checks pass on `07f9927` (see the note on key scenarios below) |
| R suite (`npm run test:e2e:r`) | 5 of 5 pass; restore passes when run alone |
| Keybindings, Esc priorities, Ctrl/Cmd+F (new `scenario-ui-batch-keys.json`) | pass |
| Waiting for variable, `openDataFrame` (new `scenario-ui-batch-states.json`) | pass |
| Show neighbors, Python and R (new `scenario-ui-batch-neighbors*.json`) | pass |
| Write to the DataFrame with confirmation (new `scenario-ui-batch-write.json`) | pass: clicks Cancel (nothing written), then Add Columns (columns added) in the real dialog (`window.dialogStyle: custom`) |

**Hover in the 2D single view (resolved).** The e2e hover probe reported 2–9 of 25 points with no
hover on `c0364da`. Every one of them sat under a visible control added by the UI plan (toolbar
buttons, the map quick panel, the search box), where not hovering the map is correct. The scenario
now picks probe points that no other element covers (`document.elementFromPoint`), 25 per view,
and fails if it finds fewer than 20 or if more than 40 % of the candidates are covered (the 2D
single view is at 26–28 %, from the map quick panel). Found along the way and fixed: in grid mode, hover used panel rectangles
recomputed from the container size, which go stale after a resize; it now uses deck.gl's own
viewports and rebuilds the grid views on resize.

**Still open from the e2e run:**

- `scenario-ui-batch-write.json` checks the "coordinates added" toast after Add Columns and the
  absence of a toast after Cancel. It doesn't read the columns back from the kernel.
- The key checks prime `positronAtlas.webviewFocused` with a synthetic window focus event,
  because CDP key events would otherwise go into the webview iframe instead of Positron's
  keybinding service. Real key presses with real focus were not tested.
- **Key scenarios fail intermittently in hidden mode.** In the full run on `07f9927`, all five
  scenarios that press real keys (`nav-cheatsheet`, `brush-keys`, `3d-projection-key`, `animate`,
  `grid-key`) timed out waiting for the key's effect; rerun on their own right after, all five
  passed, and `grid-key` passed with and without `window.dialogStyle: custom`. The run overlapped
  heavy disk activity (removing 40 git worktrees), which may have stalled key routing in the hidden
  window; not confirmed. If it recurs on a quiet machine, look at how CDP key events reach
  Positron's keybinding service while the window is hidden.
- The R suite's restore step failed once when the Python and R suites ran at the same time; it
  passes when run alone. Run the e2e suites one after the other.
- Setting `a.neighborState = null` directly bypasses `clearNeighbors`, so the renderer keeps
  drawing stale neighbor rings. (There is no unguarded `.indices.length` read; `HoverCard.svelte`
  uses `?.`.) The product clears neighbor state through the Esc and chip paths, which call
  `clearNeighbors`; driving `renderer.setNeighborIndices` from a setter or `$effect` would make
  direct assignment safe too.
