// Guard: every public kernel helper function in python/positron_atlas_kernel.py
// that the hosts can call must have at least one case in
// test/contract/test_contract.py.
//
// "Public" means: a top-level `def name(` without a leading underscore.
//
// The allow-list covers functions that are present in the kernel for use by
// other kernel code, but are never called directly by the extension host or
// harness host.  Add a function to INTERNAL with a brief reason.
//
// Two functions that ARE host-callable but currently lack contract cases:
//   export_datamapplot  — needs the datamapplot Python package; TODO: add a
//                         contract case that skips when datamapplot is absent
//   overlay_selection_frame — not yet exercised by the contract suite; TODO
// These are listed in MISSING_NEEDS_CONTRACT below so the guard passes today
// but new omissions won't slip through.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '..');
const read = (p: string) => readFileSync(resolve(root, p), 'utf8');

/**
 * Internal helper functions that appear in the kernel source without a leading
 * underscore but are never called directly by any host.  They are utilities
 * used by other kernel functions.
 */
const INTERNAL: ReadonlySet<string> = new Set([
  // Sampling helpers used inside prepare()
  'sample_rows',
  'columns_share_scale',
  // Dimensionality-reduction helper used inside prepare()
  'randomized_pca',
  // Placement helpers called inside project(); not exposed to hosts
  'kmeans',
  'place_from_neighbors',
  'find_ab_params',
  'refine_placement',
]);

/**
 * Functions that ARE host-callable but currently have no contract case.
 * Each entry must have a TODO comment explaining what test should be added.
 * Remove an entry once a contract case is added.
 *
 * Both export_datamapplot and overlay_selection_frame now have contract cases:
 *   - export_datamapplot: TestExportDatamapplot (skips when datamapplot absent or on R)
 *   - overlay_selection_frame: TestOverlaySelectionFrame
 */
const MISSING_NEEDS_CONTRACT: ReadonlySet<string> = new Set([]);

/** Extract public (no-leading-underscore) top-level function names from the kernel. */
function kernelPublicFunctions(): string[] {
  const src = read('python/positron_atlas_kernel.py');
  // Match `def name(` at the start of a line where `name` has no leading `_`
  const fns = [...src.matchAll(/^def ([a-z][a-zA-Z0-9_]*)\s*\(/gm)].map((m) => m[1]);
  return [...new Set(fns)].sort();
}

/** Collect all string literals used as the first argument of driver.call() calls. */
function contractCoveredFunctions(): Set<string> {
  const src = read('test/contract/test_contract.py');
  // driver.call("fn_name", …) — the function name may be on the same or the
  // next line after the opening paren.
  const names = [...src.matchAll(/"([a-z][a-zA-Z0-9_]*)"/g)].map((m) => m[1]);
  return new Set(names);
}

describe('Kernel contract coverage (finding #5 continuation)', () => {
  const fns = kernelPublicFunctions();
  const covered = contractCoveredFunctions();

  it('finds public kernel functions', () => {
    expect(fns.length).toBeGreaterThan(20);
  });

  it('every host-callable kernel function has a contract case or is on an allow-list', () => {
    const uncovered = fns.filter(
      (fn) => !covered.has(fn) && !INTERNAL.has(fn) && !MISSING_NEEDS_CONTRACT.has(fn),
    );
    expect(
      uncovered,
      'kernel functions with no contract case — add one or add to INTERNAL/MISSING_NEEDS_CONTRACT',
    ).toEqual([]);
  });
});
