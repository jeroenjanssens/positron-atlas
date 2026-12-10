# Contributing to Positron Atlas

How the code is organized, and the rules that keep it fast and easy to maintain. Start with
[`docs/architecture.html`](docs/architecture.html) (`just architecture`): it explains the three
processes, the data flow, and where every piece lives.

## Layout of the code

| Area | Where | Notes |
|---|---|---|
| Extension host (Node) | `src/extension/` | `atlasPanel.ts` is the panel class and message router; per-area handlers live in `src/extension/panel/` (projection, overlays, exports, selection, misc). `kernelBridge.ts` calls the kernel helper through `positron.runtime.evaluateCode`. |
| Messages | `src/shared/protocol.ts` | Every message between webview and host. Typed; arrays travel as `Uint8Array`. |
| Webview state | `src/webview/atlas.svelte.ts` | **State fields and one-line delegations only.** The logic lives in `src/webview/atlas/*.ts`, one module per area (hover, colors, labels, clusters, selection, projection, umap, annotations, …). Keep `atlas.svelte.ts` small. |
| Rendering | `src/webview/render/` | deck.gl renderer (2D and 3D), hit index, PNG compositing. The layer builders (`push*Layers`) live in `src/webview/render/layers/*.ts` as pure `(state) => Layer[]` functions. |
| UI | `src/webview/components/` | Svelte 5 components. The Annotate tab sections live in `src/webview/components/annotate/`. Use the shared controls in `components/controls/` (Checkbox, Select, NumberInput, Slider, Info, FontPicker) — never raw inputs. |
| Help texts | `src/webview/help.ts` and `src/webview/help/` | Every setting has an `<Info id>` and an entry in the per-tab modules under `help/`; `help.ts` re-exports them all. `test/help.test.ts` checks both directions. |
| Kernel helper (Python) | `python/positron_atlas/` → `python/positron_atlas_kernel.py` | Source split into modules (`frames`, `jobs`, `place`, `api`, `export`, …) under `python/positron_atlas/`. `npm run build:kernel` concatenates them into the single `positron_atlas_kernel.py` that is loaded by path into the user's session. **Only numpy is required.** Edit the source modules; never edit the generated file directly. |
| Kernel helper (R) | `r/positron_atlas_kernel.R` | Loaded by path into the user's R session; **jsonlite is required**. Heavy work runs via mirai (optional). Unit tests: `r/tests/run.R`. |
| Language seam | `src/extension/language/` | `index.ts` defines the `KernelLanguage` interface; `python.ts` and `r.ts` implement it; `languages.ts` registers both. Add a new language by implementing the interface and registering it. |
| Kernel contract | `test/contract/` | Language-neutral conformance suite (`test_contract.py`). `npm run test:contract` runs it with the Python driver; `npm run test:r` runs the same cases with the R driver. Any change to the helper functions must have a contract case that passes for both Python and R. |
| Rust core | `rust/` | Optional speed-up for placement and standardization (`npm run build:native`). The helper checks the functions it needs (`_NATIVE_FUNCTIONS`) and falls back to numpy otherwise. |
| HTML viewer | `src/viewer/` | The stand-alone viewer inlined into HTML exports. |
| Browser harness | `test/harness/` | Runs the real webview and kernel helper in Chromium without Positron. `host.js` is a hand-written copy of the extension host's message handling. R scenarios set `"lang": "r"` in the scenario JSON; the server starts an R subprocess (`r_driver.R`) and routes calls to it. |

## Rules

- **Look like Positron.** Positron theme tokens first, VS Code tokens as fallback (`var(--vscode-positron…, var(--vscode-…))`), codicons for icons. Check dark, light and high-contrast themes (`--theme dark|light|hc` in the harness).
- **Settings and shortcuts are native.** Settings are `contributes.configuration` entries (enums with descriptions); keyboard shortcuts are contributed commands with `when` clauses, so users change them in Positron's Settings and Keyboard Shortcuts editors.
- **Both hosts handle every message, the same way.** Each `ToHost` message type needs a `case` in `src/extension/atlasPanel.ts` and in `test/harness/host.js` (`test/host-coverage.test.ts`), and both must forward the same fields; a field only the harness forwards hides a bug in Positron.
- **Ship what you load.** Any file the extension host reads from its install folder must be included by `.vscodeignore` (`test/packaging.test.ts`).
- **Bulk data never goes through JSON.** The kernel writes little-endian binary files into the job directory and the webview fetches them; arrays to the host are bytes.
- **Fast paths stay fast.** Measure before and after changes on large frames (`python/bench*.py`, harness `test:harness:big`); record results in `docs/benchmarks.md`.
- **Tests come with the change.** Unit tests (vitest, pytest, cargo) for logic; harness scenarios for features, which **assert on what is drawn** (pixels via `a.renderer.toDataURL`, or screenshot analysis), not only on state; look at the screenshots.
- **Any change to a kernel helper function needs a contract case.** Add or update a case in `test/contract/` and verify it passes with both `npm run test:contract` (Python) and `npm run test:r` (R). This keeps both helpers in sync.
- **Edit the source modules, not the generated file.** The shipped `python/positron_atlas_kernel.py` is produced by `npm run build:kernel` from `python/positron_atlas/*.py`. Never edit the generated file directly.
- **Keep the docs current.** Update `docs/architecture.html` when processes, messages, files or dependencies change, and the README for user-visible features.
- **Scope.** Atlas shows *what is similar to what* (rows and their layout). Image and nD-array viewing belongs to other tools.

## Checks before every commit

```sh
npm run check        # TypeScript + svelte-check: 0 errors, 0 warnings
npm test             # vitest
npm run test:py      # pytest (build the Rust core first: npm run build:native)
npm run test:contract          # kernel contract tests, Python driver
npm run build
npm run test:harness           # all harness scenarios (Python) — runs in parallel, capped at 6 workers
npm run test:harness:mnist     # MNIST scenarios (download once)
npm run test:harness:r         # R harness scenarios (requires Rscript, jsonlite, mirai, uwot, data.table, tibble)
npm run test:e2e               # real Positron (ATLAS_E2E_PYTHON=.venv-e2e/bin/python); needed for host, keybinding, comm or kernel-timing changes
npm run test:e2e:r             # real Positron R scenarios (uses E2E_DIR=/tmp/pa-e2e-r CDP_PORT=9448)
```

**R-specific tests:**
```sh
npm run test:r                 # R kernel contract tests (requires Rscript + R packages)
Rscript r/tests/run.R          # R kernel unit tests (without Python/pytest)
```

To add a new scenario to a suite, append its path to the matching file in
`test/harness/suites/` (one path per line). To run a subset, use `--filter`:

```sh
node test/harness/run-suite.mjs default --filter scenario-search
node test/harness/run-suite.mjs default --jobs 2
npm run test:harness:examples  # scenario-example-*.json (needs cached datasets)
```

**Suites:**
- `default` — the main regression suite; run before every merge.
- `mnist` — MNIST and Fashion-MNIST scenarios; download once with the scenario itself.
- `r` — R harness scenarios (requires Rscript, jsonlite, mirai, uwot, data.table, tibble).
- `big` — large-dataset benchmarks.
- `examples` — `scenario-example-*.json` demos; needs datasets cached under
  `~/.cache/positron-atlas/datasets/`. Not part of `default`.

**Coverage guards (vitest):** Three `npm test` checks keep the codebase consistent:
- `test/webview-dispatch.test.ts` — every `ToWebview` type in `protocol.ts` has a
  `case` in `atlas.svelte.ts handle()` or is on the out-of-band allow-list (font
  plumbing handled by `fonts.ts`).
- `test/contract-coverage.test.ts` — every public kernel helper function has at
  least one entry in `test/contract/test_contract.py` or is on the internal
  allow-list (helpers used only within the kernel, not called by hosts).
- `test/arch-doc.test.ts` — every `ToHost`/`ToWebview` type appears in
  `docs/architecture.html` or on an allow-list. Types on the TODO allow-list need
  a docs update (see the allow-list comments for details).

The browser harness doesn't run the extension host (its `host.js` is a copy) and doesn't press real keys, so it can't catch a message the real host drops, an unregistered command, a CSP block or a kernel deadlock. Changes there need the Positron e2e (`test/e2e/`, with `clickMap` and `key` steps for real input). Positron starts hidden in the background so a run doesn't take focus; set `ATLAS_E2E_FOREGROUND=1` to watch it.

The R e2e tests use a separate Positron profile (`E2E_DIR=/tmp/pa-e2e-r`) and CDP port (9448) to avoid conflicting with the Python e2e tests when both run on the same machine. Run one suite at a time.

Use real `node_modules` and `native/` folders (`npm ci`, `npm run build:native`) — never symlinks.

## Linting and formatting

```sh
npm run lint          # Biome lint + ruff check
npm run format        # Biome format --write + ruff format
npm run format:check  # Format check without writing
```

Mass-format commits are listed in `.git-blame-ignore-revs`. Configure your local clone once to skip
them in `git blame`:

```sh
git config blame.ignoreRevsFile .git-blame-ignore-revs
```

## Commits

Small, focused commits with a clear message (what and why). No co-author or attribution trailers.
