# Writing the Positron Atlas site

Everyone who writes a page follows this file. It's the contract that keeps about 50 pages,
written in parallel, reading as one site. (Quarto ignores files starting with `_`, so this one
is never published.)

## Readers come first

- **Lead with what most readers need.** The first paragraph of every page says what the page
  helps you do, in one or two sentences. Advanced options come later on the page, or on a linked
  page.
- **Get started uses defaults only.** No setting is changed in a quick start unless it's
  unavoidable.
- **Don't explain everything everywhere.** Guides explain how to do a task and link to the
  reference for every control they touch. The reference holds the full detail: defaults, ranges,
  costs. Don't copy defaults into guides; they drift.

## Kinds of pages

| Kind | Where | Shape |
|---|---|---|
| Tutorial | `get-started/` | a path a newcomer follows start to finish; every step works |
| Guide | `guides/` | goal → result screenshot → numbered steps → "Good to know" → related reference → next |
| Concept | `concepts/` | the question → explanation (one diagram if useful) → what it means for you → related guides |
| Reference | `reference/` | complete and terse; generated where possible (see below); alphabetical or in UI order |

Guide page skeleton:

```markdown
---
title: "Filter"
description: "Hide points by category, by a numeric range, or by both."
---

One or two sentences: what you can do and why you'd want to.

![Alt text that describes what the picture shows](/images/site/filter.png){.light-content}
![…](/images/site/filter-dark.png){.dark-content}

## Hide categories in the legend

1. Click a category in the legend.
2. …

## Good to know

- …

## Related

- [Histogram](/reference/panel-controls.qmd#control-explore-histogram)
- Next: [Time and tracks](/guides/explore/time-tracks.qmd)
```

## Voice and words

- US spelling. Plain words, short sentences, second person ("you"), present tense, active voice.
- One idea per paragraph. No marketing words (powerful, seamless, simply, just, easily, blazing).
- UI labels exactly as on screen, in **bold**: click **Open in Atlas**; set **Color by** to
  `species`. Menu paths with ›: **Explore › Color › Palette**.
- Keys use the `.kbd` span: `[Ctrl]{.kbd}+[G]{.kbd}` (macOS: `[Cmd]{.kbd}+[G]{.kbd}`). Name both
  platforms when they differ.
- Code, column names, setting ids and file names in `code`.
- Numbers: 1,000 and 0.5; units with a space: 12 s, 300 KB.
- Use the glossary terms and no synonyms (see `reference/glossary.qmd`):
  - map, point, row;
  - anchor, placement, prepare, layout, UMAP;
  - layer, overlay;
  - selection, named selection, filter, filter chip;
  - tag, brush, shape, annotation, label, track;
  - panel (the Atlas tab), sidebar, toolbar, legend, rows panel, hover card, quick panel.

## Links and anchors

Reference entries have stable anchors; link to them, never to headings that may change:

| Thing | Page | Anchor |
|---|---|---|
| Setting `positronAtlas.maxAnchors` | `/reference/settings.qmd` | `#setting-maxAnchors` (drop `positronAtlas.`; keep dots: `#setting-navigation.preset`) |
| Panel control, help id `umap.nNeighbors` | `/reference/panel-controls.qmd` | `#control-umap.nNeighbors` |
| Toolbar button or tool, help id `toolbar.lasso` | `/reference/toolbar-tools.qmd` | `#control-toolbar.lasso` |
| Keyboard action id `view.toggle3DOrtho` | `/reference/keyboard-shortcuts.qmd` | `#key-view.toggle3DOrtho` |
| Command `positronAtlas.open` | `/reference/commands.qmd` | `#cmd-positronAtlas.open` |
| Python API `color_by` | `/reference/python-api.qmd` | `#api-color_by` |
| Glossary term "anchor" | `/reference/glossary.qmd` | `#term-anchor` |

Help ids are the keys in `src/webview/help/*.ts`. Use site-absolute links (`/guides/…`) so pages can
move without breaking links. The link checker runs in CI.

## Images

- Screenshots come from harness scenarios, never by hand, except Positron's own UI (the Data
  Explorer button, Settings); list those in the page source as a comment.
- Add each screenshot to your area's manifest `site/shots/<area>.json` (format in
  `scripts/site_images.mjs`). Write scenarios as `test/harness/scenario-site-<name>.json`.
  Then run `node scripts/site_images.mjs <area>`. It writes `docs/images/site/<name>.png` (light)
  and `<name>-dark.png`.
- Show both variants with `{.light-content}` and `{.dark-content}`. Write alt text that says what
  the picture shows, not what it is ("Points colored by species in five clusters", not
  "Screenshot").
- One screenshot per guide section at most. Crop to what matters (scenario `--size` or a clip).

## Callouts

- `::: {.callout-tip}` for a shortcut or a better way.
- `::: {.callout-note}` for good-to-know context.
- `::: {.callout-warning}` only when something can lose work or data, or surprise you (writing
  to the DataFrame, long runs).

## Generated pages

Files under `reference/_generated/` are written by `scripts/site_reference.mjs`. Never edit
them by hand; edit the source (`package.json`, `src/webview/help/*.ts`, `bindings.ts`,
`api.py` docstrings) and rerun the script. A test fails when they're stale.
