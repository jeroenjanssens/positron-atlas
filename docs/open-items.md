# Open items

Everything known to be open as of 2026-12-11, main `8949215`, after the open-items pass that
followed the UI plan and the Stream R review. Each item says where it comes from and why it's
still open. Items are grouped by kind, most important first within each group. What the pass
closed is listed at the end.

## 1. Waiting on a check

- **`scenario-ui-batch-neighbors-r.json` in Positron.** On 2026-12-11 a Homebrew R 4.6.2 was
  installed during the e2e run and became the R that Positron starts. It has no jsonlite (or
  uwot, ggumap), so the Atlas helper can't load and this scenario fails at startup. The R suite
  (`npm run test:e2e:r`, 5 of 5 plus restore) passed earlier the same day on the previous R. Rerun
  once the R that Positron uses has jsonlite. While R lacks ggumap, the 10 ggumap integration
  tests in vitest skip.

## 2. Features (larger, need a decision)

- **Make the kernel engine the default on CPU-only machines.** Today `positronAtlas.cpuEngine`
  defaults to `auto`, which suggests the kernel once per window session. `kernel` uses it without
  asking. Now that `anchor_umap` runs as a background job with progress and Cancel, `kernel` could
  become the default. The trade-off is no live animation and no live parameter changes. Decide
  after the e2e check above.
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

## 3. Performance (measured, parked)

| Item | Gain | Why parked |
|---|---|---|
| Bundle code-splitting: `main.js` is 3.6 MB (986 KB gzipped) in one file | first paint and memory on large tabs | 1.6 MB of it is inline worker strings (UMAP+WASM ~1.32 MB, clustering ~275 KB), deck.gl is needed for first paint anyway, and the viewer bundle is already separate (`vite.viewer.config.mts`). A loader or CSP mistake would break the webview in Positron without the harness noticing. Revisit if memory per retained tab becomes a complaint. |
| O5: avoid `atlas.anchors.slice()` before the UMAP worker transfer | 14 MB at 70k × 50, 200 MB at 1M | Only matters at 1M+ anchors, and `anchorBudget` caps it. A re-fetch from the anchor file needs an async `startUmap`, which the GPU fallback and the scenarios rely on being synchronous. |

## 4. Tests and harness

- **Flaky, not yet fixed:** `scenario-ui-overlays-progress.json` (a UMAP pause/resume race) and
  `scenario-brush-drag.json` (a race in the brush state). Both pass on retry. The runner now keeps
  the first attempt's log (`<stem>.try1.log`) next to the retry's, so the next failure leaves
  evidence.
- **`scenario-3d-camera-animation.json` still depends on wall-clock time, a little.** It now records
  the eased progress inside the camera's own animation frames and needs one intermediate value.
  It passed 5 of 5 runs under heavy parallel load, but a main-thread stall longer than the 450 ms
  transition would still skip the middle.
- **Some scenarios still read renderer internals by dot access.** `label-drag`, `ui-legend` and
  `ui` read `a.renderer.viewState.zoom` (`getViewState()` exists now); `depth-fade-restore` reads
  `.depthFadeStrength`; `3d-view-options` and `grid-3d` read `._gridCanvas`.
- **27 scenarios still compute pixel checks inline** (81 `getImageData` calls), on purpose: they
  sum brightness, diff RGBA or use per-panel grid thresholds that the shared pixel helpers don't
  cover (R2 #8).
- **The `sessionRestarted` error kind can't be produced.** The kernels always send
  `code: 'unknown_job'`, which `classifyErrorKind` maps to `dataReleased` before the
  `/Unknown job/i` branch (`src/shared/errorKind.ts`). Confirmed in Positron by
  `scenario-session-restart.json`: after a kernel restart the panel says "This map's data was
  released by the Python session. Reload to rebuild it." Decide whether that message is good
  enough for restarts; then remove the dead branch or give restarts their own code.
- **Key scenarios fail intermittently in hidden mode, also on a quiet machine.** In the full
  Python e2e run on 2026-12-11, `scenario-3d-projection-key.json` timed out waiting for the 5 key's
  effect. Run on its own right after, it passed, and so did the rest of the suite one by one. An
  earlier run had all five key scenarios fail together during heavy disk activity, so load isn't
  the cause. Look at how CDP key events reach Positron's keybinding service while the window is
  hidden. Separately, the key checks prime `positronAtlas.webviewFocused` with a synthetic focus
  event, so real key presses with real focus aren't tested.

## 5. Code health

- **`as any`: 31 left in `src/`** (139 before this pass), each with a `biome-ignore` reason.
  `noExplicitAny` is an error in `src/` and a warning in `test/` and `scripts/`, where about 120
  remain (mostly mocks).
- **Size budgets** hold `atlas.svelte.ts` (1,507 lines) and `render/renderer.ts` (1,533 lines),
  both against a budget of 1,550. The next split candidates are whatever pushes either over.
- **Docs images are 8.2 MB** (6.8 MB before the full regeneration on 2026-12-11), because every
  image script now uses pngquant quality 85–100 so that close legend colors stay distinct.
  `hero.gif` is 2.99 MB, under its 4 MB limit.
- **Number inputs in the docs images show a decimal comma** (`0,8` opacity, `0,1` min distance).
  The images take Chromium's number format from the macOS locale; the `lang="en-US"` workaround in
  `test/harness/shot.mjs` doesn't change it. The old images had it too. Try launching Chromium with
  `--lang=en-US` / `LANG=en_US.UTF-8`, or render the inputs as text, so the US-spelled docs also
  show US number formatting.

## 6. Done in the open-items pass (2026-12-11)

- Kernel UMAP for CPU-only machines (A3):
  - `anchor_umap` runs as a background job with progress and Cancel.
  - A kernel-mode run no longer starts a browser UMAP first, and it uses `maxAnchors`.
  - New `positronAtlas.cpuEngine` setting. R users see the uwot options.
- Harness speed:
  - `scenario-selection.json` 5–8 min → ~90 s: fewer lasso drag moves; every check kept.
  - `scenario-ui-colors-settle.json` ~110 s → ~31 s with no wall-clock race.
- Flakes: `glow-blur` and `3d-camera-animation` wait on hooks inside the product, not on
  timeouts, and several load-sensitive steps got longer timeouts.
- Product fixes found along the way:
  - Pause and Stop now work while UMAP is still building its neighbor graph.
  - Setting `neighborState = null` clears the rings.
  - Lasso on a 3D overlay used the wrong stride.
- `scenario-annotations.json` now really pans and zooms; before, its camera checks passed without
  moving the camera. Step `settle` now applies before asserts too.
- Scenarios use the public `zoomTo` / `getViewState`; the `@internal` renderer accessors are gone.
- Compare golden tests:
  - The NaN tests now select a strict subset and carry NaN into the comparison, in both languages.
  - A new R test covers NaN only in the selection.
- The datamapplot error path always runs. The happy path runs in its own CI job, with a uv group
  that resolves separately so dev keeps pandas 3.
- R `compare_selection` is 1.4× faster at 70k × 785 and 1.2× at 1M × 50; the profile is in
  `docs/benchmarks.md`.
- Other code health:
  - The dispatch test parses to the end of `handleMessage`.
  - The shape code has no `as any`.
- Positron e2e (2026-12-11):
  - The new kernel read-back in `scenario-ui-batch-write.json` passes: `["umap_x", "umap_y"]` after Add Columns, `[]` after Cancel.
  - `scenario-session-restart.json` and the two new kernel-engine scenarios (`scenario-cpu-engine-suggest.json`, `scenario-cpu-engine-kernel.json`) pass.
  - The Python suite and both restore checks pass, the batch keys, states and neighbors (Python) scenarios pass, and the R suite passes.
  - Found and fixed in that run: the kernel suggestion keyed on the WebGPU probe instead of on whether UMAP runs on the CPU, and kernel errors showed as "[object Object]".
- Docs:
  - The polish plan is archived (`docs/archive/polish-plan.md`), and P10 (`onStartupFinished`)
    stays.
  - The CHANGELOG covers Stream R and this pass.
